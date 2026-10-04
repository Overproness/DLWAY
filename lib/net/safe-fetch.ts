import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { isIP, type LookupFunction } from "node:net";
import { isPrivateAddress } from "./ssrf-guard";
import { AIError } from "@/lib/ai/errors";

/** Resolve every address, reject private networks, and pin the validated address at connection time. */
export async function safeFetch(raw: string, options: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; maxBytes: number; redirectHosts?: string[]; allowPrivate?: boolean; redirects?: number }): Promise<Response> {
  const url = new URL(raw);
  if ((!options.allowPrivate && url.protocol !== "https:") || !["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new AIError("UNSAFE_ENDPOINT", "Endpoint requires HTTPS and must not contain credentials.");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || (!options.allowPrivate && addresses.some(a => isPrivateAddress(a.address)))) throw new AIError("UNSAFE_ENDPOINT", "Endpoint resolves to a private or invalid network address.");
  const pinned = addresses[0];
  const pinnedLookup: LookupFunction = (_host, lookupOptions, callback) => { if (lookupOptions.all) callback(null, [{ address: pinned.address, family: pinned.family }]); else callback(null, pinned.address, pinned.family); };
  const response = await new Promise<Response>((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, { method: options.method ?? "GET", headers: options.headers, lookup: pinnedLookup, signal: options.signal }, res => {
      const declared = Number(res.headers["content-length"] ?? 0);
      if (declared > options.maxBytes) { res.destroy(); reject(new AIError("RESPONSE_TOO_LARGE", "Upstream response exceeded the size limit.")); return; }
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > options.maxBytes) { res.destroy(); reject(new AIError("RESPONSE_TOO_LARGE", "Upstream response exceeded the size limit.")); } else chunks.push(chunk); });
      res.on("error", () => reject(new AIError("NETWORK_FAILED", "Upstream connection failed.", true, 502)));
      res.on("end", () => { try { const headers = new Headers(); for (const [key, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value); const status = res.statusCode ?? 502; resolve(new Response([204,205,304].includes(status) ? null : new Uint8Array(Buffer.concat(chunks)), { status, headers })); } catch { reject(new AIError('INVALID_RESPONSE', 'Invalid upstream response.', false, 502)); } });
    });
    request.on("error", () => reject(new AIError(options.signal?.aborted ? "CANCELLED" : "NETWORK_FAILED", options.signal?.aborted ? "Request cancelled or timed out." : "Upstream connection failed.", !options.signal?.aborted, 502)));
    if (options.body) request.write(options.body); request.end();
  });
  if (response.status >= 300 && response.status < 400) {
    const next = new URL(response.headers.get("location") ?? "", url);
    if (!options.redirectHosts?.includes(next.hostname) || (options.redirects ?? 0) >= 3) throw new AIError("REDIRECT_REJECTED", "Unexpected upstream redirect.");
    // Redirects never forward credentials or POST bodies.
    return safeFetch(next.href, { ...options, method: "GET", body: undefined, headers: { "User-Agent": options.headers?.["User-Agent"] ?? "DLWAY Research" }, redirects: (options.redirects ?? 0) + 1 });
  }
  return response;
}
