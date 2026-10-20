import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { batchSchema } from "@/lib/analytics/events";
import { analyticsConfig, analyticsEnabledFor, forwardToPostHog } from "@/lib/analytics/server";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getServerAiPolicy, installationPolicy } from "@/lib/ai/server-policy";
import { readNetworkPolicyCookie } from "@/lib/ai/network-cookie";
import { AI_NETWORK_COOKIE } from "@/lib/ai/network-policy";

/** The signed-in account behind the request, if the browser sent a valid access token. */
async function accountOf(req: NextRequest) {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (!token) return null;
  try {
    const claims = await verifyAccessToken(token);
    return claims?.sub ? { userId: claims.sub, email: (claims as { email?: string }).email ?? null } : null;
  } catch {
    return null;
  }
}

async function policyAllowsAnalytics(req: NextRequest, account: Awaited<ReturnType<typeof accountOf>>): Promise<boolean> {
  try {
    if (installationPolicy().mode !== "normal") return false;
    const boundary = readNetworkPolicyCookie(req.cookies.get(AI_NETWORK_COOKIE)?.value);
    if (boundary && boundary.mode !== "normal") return false;
    return !account || (await getServerAiPolicy(account.userId)).mode === "normal";
  } catch { return false; }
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
  if (!config.apiKey) return new NextResponse(null, { status: 204 });
  if (!rateLimit(`analytics:ip:${clientIp(req)}`, 60, 60_000)) return new NextResponse(null, { status: 429 });

  const account = await accountOf(req);
  if (!await policyAllowsAnalytics(req, account)) return new NextResponse(null, { status: 204 });
  const parsed = batchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 400 });

  // A request with a token is checked against the exclusion list again, in case the browser's own check was stale.
  if (!analyticsEnabledFor(config, account)) return new NextResponse(null, { status: 204 });

  await forwardToPostHog(config, parsed.data, req.headers.get("x-vercel-ip-country") ?? req.headers.get("cf-ipcountry"));
  return new NextResponse(null, { status: 204 });
}
