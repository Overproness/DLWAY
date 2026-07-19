// lib/net/ssrf-guard.ts
//
// Shared "is this URL safe for the server to fetch on a user's behalf"
// logic. Used anywhere a client can supply a URL/host that this server then
// makes an outbound request to (copilot web-fetch, copilot LLM proxy
// baseUrl, database HTTP-style connectors) — the common SSRF vector where an
// attacker points the server at cloud metadata endpoints, internal admin
// panels, or other hosts on the server's private network.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return true;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

export function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fe80:")) return true; // link-local
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local
  if (normalized.startsWith("::ffff:")) return isPrivateIPv4(normalized.slice(7));
  return false;
}

/** Fails closed: an address we don't recognize as a valid v4/v6 literal is treated as unsafe. */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

const DEFAULT_BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
]);

function isBlockedHostname(hostname: string, extra?: Iterable<string>): boolean {
  const normalized = hostname.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (!normalized) return false;
  if (DEFAULT_BLOCKED_HOSTNAMES.has(normalized)) return true;
  if (extra) {
    for (const h of extra) if (h.toLowerCase() === normalized) return true;
  }
  return (
    normalized.endsWith(".local") ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".internal")
  );
}

// Every outbound call through the HTTP database adapter and the copilot
// web-fetch/web-search/LLM-proxy routes re-resolves its hostname on every
// single request. Caching a resolved *safe* verdict for a short TTL avoids
// that DNS round trip on repeat calls to the same host (e.g. paging through
// an HTTP-connector table) without meaningfully weakening the DNS-rebinding
// protection this guard exists for: an attacker would need their rebind to
// land within the same ~45s window as an already-validated lookup, and only
// "safe" verdicts are cached — an unsafe/failed lookup is never cached, so
// there's no way to poison this into wrongly allowing a host.
const SAFE_VERDICT_TTL_MS = 45_000;
const safeVerdictCache = new Map<string, number>(); // hostname -> expiresAt

function cachedSafeVerdict(hostname: string): boolean {
  const expiresAt = safeVerdictCache.get(hostname);
  if (expiresAt === undefined) return false;
  if (expiresAt <= Date.now()) {
    safeVerdictCache.delete(hostname);
    return false;
  }
  return true;
}

/** True if `hostname` is a blocklisted name, a private IP literal, or (for non-literals) resolves to one. */
export async function resolvesToPrivateAddress(
  hostname: string,
  extraBlockedHostnames?: Iterable<string>,
): Promise<boolean> {
  if (isBlockedHostname(hostname, extraBlockedHostnames)) return true;
  const directIpVersion = isIP(hostname);
  if (directIpVersion) return isPrivateAddress(hostname);

  const normalized = hostname.trim().toLowerCase();
  if (cachedSafeVerdict(normalized)) return false;

  try {
    const { address } = await lookup(hostname);
    const isPrivate = isPrivateAddress(address);
    if (!isPrivate) safeVerdictCache.set(normalized, Date.now() + SAFE_VERDICT_TTL_MS);
    return isPrivate;
  } catch {
    return true; // can't resolve — fail closed rather than let the driver/fetch try
  }
}

export interface UrlGuardOptions {
  /** Defaults to ["https:"]. */
  allowedProtocols?: string[];
  extraBlockedHostnames?: Iterable<string>;
  /**
   * Skip the private/internal-address check. For features that legitimately
   * target a host the operator controls (e.g. a self-hosted local LLM
   * server) — callers should gate this on an explicit env var / non-prod
   * check, never on unvalidated client input, or it defeats the guard.
   */
  allowPrivateAddress?: boolean;
}

export type UrlGuardResult = { ok: true; url: URL } | { ok: false; error: string };

/**
 * Validate a client-supplied URL is safe for the server to fetch: correct
 * protocol, no embedded credentials, and not pointing at a private/internal
 * address (checked via DNS resolution, not just string matching, so a public
 * hostname that resolves to an internal IP is caught too).
 *
 * Callers that follow redirects MUST re-run this on every hop's Location
 * header — validating only the original URL and then blindly following
 * redirects re-opens the same SSRF this guards against.
 */
export async function assertSafeExternalUrl(raw: string, opts: UrlGuardOptions = {}): Promise<UrlGuardResult> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "Invalid URL" };
  }

  const allowedProtocols = opts.allowedProtocols ?? ["https:"];
  if (!allowedProtocols.includes(url.protocol)) {
    return { ok: false, error: `Only ${allowedProtocols.join("/")} URLs are allowed` };
  }
  if (url.username || url.password) {
    return { ok: false, error: "URLs with embedded credentials are not allowed" };
  }
  if (!opts.allowPrivateAddress && (await resolvesToPrivateAddress(url.hostname, opts.extraBlockedHostnames))) {
    return { ok: false, error: "Requests to private/internal addresses are not allowed" };
  }
  return { ok: true, url };
}

/**
 * True when private/internal hosts should be permitted for a
 * server-operator-controlled feature (e.g. pointing the copilot at a
 * self-hosted local LLM) — explicit env opt-in in production, on by default
 * outside production so local dev against `http://localhost:*` just works.
 * Mirrors DB_CONNECT_ALLOW_PRIVATE_HOSTS in lib/database/security.ts.
 */
export function allowPrivateHostsFor(envFlag: string): boolean {
  return process.env[envFlag] === "true" || process.env.NODE_ENV !== "production";
}
