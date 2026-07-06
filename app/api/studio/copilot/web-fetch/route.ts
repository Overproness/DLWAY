import { NextRequest } from "next/server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";

// CORS-safe fetch proxy for the web_fetch tool (copilot-agent-plan.md Phase 1.3).
// No API key involved — this is a utility proxy, not an LLM call.

export const runtime = "nodejs";
export const maxDuration = 30;

const DEFAULT_MAX_BYTES = 100 * 1024;
const HARD_MAX_BYTES = 500 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const RATE_LIMIT_PER_MINUTE = 10;

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });

// Best-effort in-memory rate limiter. Resets on cold start — acceptable for
// a utility proxy where the worst case is a slightly generous limit.
const requestLog = new Map<string, number[]>();

function rateLimit(key: string): boolean {
  const now = Date.now();
  const recent = (requestLog.get(key) ?? []).filter((ts) => now - ts < 60_000);
  recent.push(now);
  requestLog.set(key, recent);
  return recent.length <= RATE_LIMIT_PER_MINUTE;
}

function clientKey(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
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

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1") return true;
  if (normalized.startsWith("fe80:")) return true; // link-local
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local
  if (normalized.startsWith("::ffff:")) return isPrivateIPv4(normalized.slice(7));
  return false;
}

function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true; // unrecognized — fail closed
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "metadata.google.internal"]);

async function validateUrl(raw: string): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "Invalid URL" };
  }
  if (url.protocol !== "https:") {
    return { ok: false, error: "Only https:// URLs are allowed" };
  }
  if (url.username || url.password) {
    return { ok: false, error: "URLs with embedded credentials are not allowed" };
  }
  const hostname = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) {
    return { ok: false, error: "This host is not allowed" };
  }
  const directIpVersion = isIP(hostname);
  if (directIpVersion && isPrivateAddress(hostname)) {
    return { ok: false, error: "Requests to private/internal addresses are not allowed" };
  }
  if (!directIpVersion) {
    try {
      const { address } = await lookup(hostname);
      if (isPrivateAddress(address)) {
        return { ok: false, error: "This host resolves to a private/internal address" };
      }
    } catch {
      return { ok: false, error: "Could not resolve host" };
    }
  }
  return { ok: true, url };
}

function htmlToMarkdown(html: string, baseUrl: string): string {
  try {
    const dom = new JSDOM(html, { url: baseUrl });
    const reader = new Readability(dom.window.document);
    const article = reader.parse();
    if (article?.content) {
      return `# ${article.title ?? ""}\n\n${turndown.turndown(article.content)}`.trim();
    }
    return turndown.turndown(html);
  } catch {
    return turndown.turndown(html);
  }
}

export async function POST(request: NextRequest) {
  if (!rateLimit(clientKey(request))) {
    return Response.json({ error: "Rate limit exceeded (10 requests/minute). Try again shortly." }, { status: 429 });
  }

  let body: { url?: string; maxBytes?: number };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Malformed JSON body" }, { status: 400 });
  }

  if (typeof body.url !== "string" || !body.url.trim()) {
    return Response.json({ error: "Missing url" }, { status: 400 });
  }
  const maxBytes = Math.min(HARD_MAX_BYTES, Math.max(1024, body.maxBytes ?? DEFAULT_MAX_BYTES));

  const validated = await validateUrl(body.url.trim());
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(validated.url.toString(), {
      headers: { Accept: "text/html,text/plain,application/json" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error && err.name === "TimeoutError" ? "Request timed out" : "Fetch failed";
    return Response.json({ error: message }, { status: 502 });
  }

  if (!upstream.ok) {
    return Response.json({ error: `Upstream returned ${upstream.status}` }, { status: 502 });
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const rawBuffer = await upstream.arrayBuffer();
  const truncated = rawBuffer.byteLength > maxBytes;
  const rawText = new TextDecoder().decode(
    truncated ? rawBuffer.slice(0, maxBytes) : rawBuffer,
  );

  let content: string;
  if (contentType.includes("text/html")) {
    content = htmlToMarkdown(rawText, validated.url.toString());
  } else {
    content = rawText;
  }
  if (truncated) {
    content += `\n\n[...truncated at ${maxBytes} bytes...]`;
  }

  return Response.json({ url: validated.url.toString(), contentType, content, truncated });
}
