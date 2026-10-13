import { NextRequest } from "next/server";
import { JSDOM } from "jsdom";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";

// Zero-cost web search proxy backing the web_search tool (Phase 2). Scrapes
// DuckDuckGo's no-JS HTML results page — no API key, no billing, but the
// markup isn't a stable contract, so parsing failures degrade to an empty
// result list rather than throwing.

export const runtime = "nodejs";
export const maxDuration = 15;

const RATE_LIMIT_PER_MINUTE = 10;

function resolveDdgRedirect(href: string): string {
  try {
    const url = new URL(href, "https://duckduckgo.com");
    const target = url.searchParams.get("uddg");
    return target ? decodeURIComponent(target) : href;
  } catch {
    return href;
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireUser(request);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`web-search:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return Response.json({ error: "Rate limit exceeded (10 requests/minute). Try again shortly." }, { status: 429 });
  }

  let body: { query?: string; max_results?: number };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Malformed JSON body" }, { status: 400 });
  }
  const query = body.query?.trim();
  if (!query) return Response.json({ error: "Missing query" }, { status: 400 });
  const maxResults = Math.min(10, Math.max(1, body.max_results ?? 5));

  let html: string;
  try {
    const upstream = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; DLWAY-Copilot/1.0)" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!upstream.ok) return Response.json({ error: `Search upstream returned ${upstream.status}` }, { status: 502 });
    html = await upstream.text();
  } catch {
    return Response.json({ error: "Search request failed or timed out" }, { status: 502 });
  }

  const results: Array<{ title: string; url: string; snippet: string }> = [];
  try {
    const dom = new JSDOM(html);
    const anchors = dom.window.document.querySelectorAll("a.result__a");
    for (const anchor of anchors) {
      if (results.length >= maxResults) break;
      const title = anchor.textContent?.trim();
      const href = anchor.getAttribute("href");
      if (!title || !href) continue;
      const container = anchor.closest(".result, .web-result");
      const snippet = container?.querySelector(".result__snippet")?.textContent?.trim() ?? "";
      results.push({ title, url: resolveDdgRedirect(href), snippet });
    }
  } catch {
    // fall through with whatever results were collected (possibly none)
  }

  return Response.json({ query, results });
}
