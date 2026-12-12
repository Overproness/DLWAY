import { NextRequest, NextResponse, userAgent } from "next/server";
import { asksNotToBeCounted } from "@/lib/analytics/accounts";
import { later } from "@/lib/analytics/later";
import { parseShortLink } from "@/lib/analytics/sources";
import { isCrawler } from "@/lib/crawlers";
import { linkClickCount, storeCounts } from "@/lib/downloads/record";
import { clientIp, rateLimit } from "@/lib/rate-limit";

// Short links for social posts: dlway.org/go/<source>[/<campaign>[/<post>]][?to=download|studio|docs].
// The visitor is sent on to the page with the campaign tags in its address, so the visit, and any signup or download that follows, is
// credited to the post; the click itself is also counted here, by source, campaign and post only, in case the page's analytics is off.
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const link = parseShortLink(slug, req.nextUrl.searchParams.get("to"));
  if (!link) return NextResponse.redirect(new URL("/", req.url), { status: 302, headers: { "Cache-Control": "no-store" } });

  const counted = !asksNotToBeCounted(req.headers) && !userAgent(req).isBot && !isCrawler(req.headers.get("user-agent")) && rateLimit(`golink:${clientIp(req)}`, 30, 60_000);
  if (counted) later(() => storeCounts([linkClickCount(link)]));
  return NextResponse.redirect(new URL(link.location, req.url), { status: 302, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
}
