import { after, NextRequest, NextResponse, userAgent } from "next/server";
import { verifyAccessToken, verifyRefreshToken, findUserById } from "@/app/api/auth/_lib";
import { batchSchema } from "@/lib/analytics/events";
import { analyticsConfig, analyticsEnabledFor } from "@/lib/analytics/server";
import { buildIngestPlan, storeIngestPlan } from "@/lib/analytics/ingest";
import { analyticsKey } from "@/lib/analytics/keys";
import { dayOf } from "@/lib/analytics/day";
import type { AccountRef } from "@/lib/analytics/exclusion";
import { isCrawler } from "@/lib/crawlers";
import { logger } from "@/lib/logger";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getServerAiPolicy, installationPolicy } from "@/lib/ai/server-policy";
import { readNetworkPolicyCookie } from "@/lib/ai/network-cookie";
import { AI_NETWORK_COOKIE } from "@/lib/ai/network-policy";

const emails = new Map<string, { email: string | null; at: number }>();

/** The signed-in account behind the request: a valid access token, or else a validly signed session cookie (which a closing page's
 *  beacon carries but cannot attach a header to). The server decides this; the browser's own claim is never used. */
async function accountOf(req: NextRequest): Promise<AccountRef | null> {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  try {
    if (token) {
      const claims = await verifyAccessToken(token);
      if (claims?.sub) return { userId: claims.sub, email: (claims as { email?: string }).email ?? null };
    }
    const cookie = req.cookies.get("dlway_refresh")?.value;
    const session = cookie ? await verifyRefreshToken(cookie) : null;
    const sub = session?.sub;
    if (!sub) return null;
    // A cookie names the account but not its address, which the exclusion list may be written in: look it up, and remember it for a while.
    const known = emails.get(sub);
    if (known && Date.now() - known.at < 10 * 60_000) return { userId: sub, email: known.email };
    const user = await findUserById(sub).catch(() => null);
    if (emails.size > 5000) emails.clear();
    emails.set(sub, { email: user?.email ?? null, at: Date.now() });
    return { userId: sub, email: user?.email ?? null };
  } catch {
    return null;
  }
}

async function policyAllowsAnalytics(req: NextRequest, account: AccountRef | null): Promise<boolean> {
  try {
    if (installationPolicy().mode !== "normal") return false;
    const boundary = readNetworkPolicyCookie(req.cookies.get(AI_NETWORK_COOKIE)?.value);
    if (boundary && boundary.mode !== "normal") return false;
    return !account?.userId || (await getServerAiPolicy(account.userId)).mode === "normal";
  } catch { return false; }
}

/** The page that sent it must be this site: a made-up request from another origin is dropped. A request with no Origin header is let through. */
function fromThisSite(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const host = new URL(origin).host;
    const own = [req.headers.get("x-forwarded-host"), req.headers.get("host"), req.nextUrl.host];
    const app = process.env.NEXT_PUBLIC_APP_URL ? new URL(process.env.NEXT_PUBLIC_APP_URL).host : null;
    return own.includes(host) || host === app;
  } catch {
    return false;
  }
}

// A browser that sends far more than a person could do in a day is cut off, whatever it sends.
const DAILY_CAP = 4000;
const perVisitor = new Map<string, number>();

function overDailyCap(visitorKey: string, day: string, adding: number): boolean {
  const key = `${visitorKey}|${day}`;
  if (perVisitor.size > 50_000) perVisitor.clear();
  const total = (perVisitor.get(key) ?? 0) + adding;
  perVisitor.set(key, total);
  return total > DAILY_CAP;
}

/** Whether this browser should send usage information at all. */
export async function GET(req: NextRequest) {
  const account = await accountOf(req);
  const enabled = analyticsEnabledFor(analyticsConfig(), account) && await policyAllowsAnalytics(req, account);
  return NextResponse.json({ enabled }, { headers: { "Cache-Control": "no-store" } });
}

/** A few usage events. Always answers quickly and quietly: analytics must never get in a person's way. */
export async function POST(req: NextRequest) {
  const config = analyticsConfig();
  if (!config.enabled || !config.secret) return new NextResponse(null, { status: 204 });
  if (!rateLimit(`analytics:ip:${clientIp(req)}`, 60, 60_000)) return new NextResponse(null, { status: 429 });
  if (!fromThisSite(req)) return new NextResponse(null, { status: 204 });
  const agent = userAgent(req);
  if (agent.isBot || isCrawler(req.headers.get("user-agent"))) return new NextResponse(null, { status: 204 });

  const account = await accountOf(req);
  if (!await policyAllowsAnalytics(req, account)) return new NextResponse(null, { status: 204 });
  const parsed = batchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 400 });

  // A request with a token or cookie is checked against the exclusion lists again, in case the browser's own check was stale.
  if (!analyticsEnabledFor(config, account)) return new NextResponse(null, { status: 204 });

  const now = Date.now();
  if (overDailyCap(analyticsKey(config.secret, "visitor", parsed.data.anonId), dayOf(now, config.timeZone), parsed.data.events.length)) return new NextResponse(null, { status: 204 });
  const plan = buildIngestPlan(parsed.data, {
    secret: config.secret,
    timeZone: config.timeZone,
    now,
    country: req.headers.get("x-vercel-ip-country") ?? req.headers.get("cf-ipcountry"),
    device: agent.device.type ?? "desktop",
    browser: agent.browser.name ?? null,
    os: agent.os.name ?? null,
    signedIn: account !== null,
  });
  if (!plan) return new NextResponse(null, { status: 204 });

  // The answer does not wait for the database.
  const write = () => storeIngestPlan(plan).catch((error) => logger.warn({ err: error instanceof Error ? error.message : String(error) }, "analytics: could not store a batch"));
  try {
    after(write);
  } catch {
    void write();
  }
  return new NextResponse(null, { status: 204 });
}
