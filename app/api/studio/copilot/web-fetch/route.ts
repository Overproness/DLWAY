import { NextRequest } from "next/server";
import { JSDOM } from "jsdom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { requireUser } from "@/lib/api-auth";
import { assertSafeExternalUrl } from "@/lib/net/ssrf-guard";
import { rateLimit } from "@/lib/rate-limit";

// CORS-safe fetch proxy for the web_fetch tool (copilot-agent-plan.md Phase 1.3).
// No API key involved — this is a utility proxy, not an LLM call.

export const runtime = "nodejs";
export const maxDuration = 30;

const DEFAULT_MAX_BYTES = 100 * 1024;
const HARD_MAX_BYTES = 500 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const RATE_LIMIT_PER_MINUTE = 10;
const MAX_REDIRECTS = 5;

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });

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

/**
 * Fetches `url` while re-validating every redirect hop against the SSRF
 * guard. `fetch(..., { redirect: "follow" })` only validates the URL you
 * hand it, not the hops it silently follows afterward — an attacker's HTTPS
 * server could 302 to a private address and sail through a one-time check.
 * Following redirects manually keeps every hop covered.
 */
async function fetchValidated(startUrl: URL): Promise<Response> {
  let current = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current.toString(), {
      headers: { Accept: "text/html,text/plain,application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const isRedirect = res.status >= 300 && res.status < 400;
    const location = res.headers.get("location");
    if (!isRedirect || !location) return res;

    const next = new URL(location, current);
    const validated = await assertSafeExternalUrl(next.toString());
    if (!validated.ok) {
      throw new Error(`Redirect to a disallowed URL: ${validated.error}`);
    }
    current = validated.url;
  }
  throw new Error("Too many redirects");
}

/**
 * Reads a response body up to `maxBytes` and stops, instead of buffering the
 * whole thing via arrayBuffer() first and truncating afterward — a
 * multi-hundred-MB (or unbounded) upstream body used to be downloaded in
 * full before the maxBytes cap was ever applied, so a hostile or oversized
 * URL could exhaust lambda memory/bandwidth and the 30s time budget even
 * though only ~100KB was ever going to be used.
 */
async function readUpToLimit(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!response.body) {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > maxBytes
      ? { bytes: buf.slice(0, maxBytes), truncated: true }
      : { bytes: buf, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, truncated };
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`web-fetch:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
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

  const validated = await assertSafeExternalUrl(body.url.trim());
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await fetchValidated(validated.url);
  } catch (err) {
    const message = err instanceof Error && err.name === "TimeoutError" ? "Request timed out" : (err instanceof Error ? err.message : "Fetch failed");
    return Response.json({ error: message }, { status: 502 });
  }

  if (!upstream.ok) {
    return Response.json({ error: `Upstream returned ${upstream.status}` }, { status: 502 });
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const { bytes: rawBytes, truncated } = await readUpToLimit(upstream, maxBytes);
  const rawText = new TextDecoder().decode(rawBytes);

  let content: string;
  if (contentType.includes("text/html")) {
    content = htmlToMarkdown(rawText, upstream.url || validated.url.toString());
  } else {
    content = rawText;
  }
  if (truncated) {
    content += `\n\n[...truncated at ${maxBytes} bytes...]`;
  }

  return Response.json({ url: upstream.url || validated.url.toString(), contentType, content, truncated });
}
