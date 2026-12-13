import { NextRequest, NextResponse, userAgent } from "next/server";
import { verifyRefreshToken, findUserById } from "@/app/api/auth/_lib";
import { asksNotToBeCounted, parseSourceCookie } from "@/lib/analytics/accounts";
import { later } from "@/lib/analytics/later";
import type { AccountRef } from "@/lib/analytics/exclusion";
import { isCrawler } from "@/lib/crawlers";
import { DOWNLOAD_IDS, latestDownloads, type DownloadId } from "@/lib/downloads/assets";
import { downloadCounts, downloadSourceCount, storeCounts } from "@/lib/downloads/record";
import { readReleases, RELEASES_PAGE } from "@/lib/downloads/releases";
import { clientIp, rateLimit } from "@/lib/rate-limit";

async function accountOf(req: NextRequest): Promise<AccountRef | null> {
  try {
    const cookie = req.cookies.get("dlway_refresh")?.value;
    const session = cookie ? await verifyRefreshToken(cookie) : null;
    if (!session?.sub) return null;
    const user = await findUserById(session.sub).catch(() => null);
    return { userId: session.sub, email: user?.email ?? null };
  } catch {
    return null;
  }
}

/** Sends the browser to the file of the newest release for a platform, counting that it did. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(DOWNLOAD_IDS as readonly string[]).includes(id)) return NextResponse.json({ error: "No such download." }, { status: 404 });
  const download = latestDownloads(await readReleases())[id as DownloadId];
  if (!download) return NextResponse.redirect(RELEASES_PAGE, 302);

  const counted = !asksNotToBeCounted(req.headers) && !userAgent(req).isBot && !isCrawler(req.headers.get("user-agent")) && rateLimit(`download:${clientIp(req)}`, 20, 60_000);
  if (counted) {
    const country = req.headers.get("x-vercel-ip-country") ?? req.headers.get("cf-ipcountry");
    const account = await accountOf(req);
    const source = parseSourceCookie(req.cookies.get("dlway_src")?.value);
    later(() => storeCounts([...downloadCounts({ id, version: download.version, country, signedIn: account !== null }), downloadSourceCount({ id, source })], account));
  }
  return NextResponse.redirect(download.url, { status: 302, headers: { "Cache-Control": "no-store" } });
}
