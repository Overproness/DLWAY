import { NextRequest, NextResponse } from "next/server";
import { adminFromRefreshCookie } from "@/lib/admin/access";
import { analyticsConfig } from "@/lib/analytics/server";
import { mongoReader } from "@/lib/analytics/reports/reader";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/** How many visits had something in the last five minutes: the number the Overview page refreshes. Admin only. */
export async function GET(req: NextRequest) {
  const admin = await adminFromRefreshCookie(req.cookies.get("dlway_refresh")?.value);
  if (!admin.ok) return NextResponse.json({ error: "Not found." }, { status: 404, headers });
  if (!analyticsConfig().enabled) return NextResponse.json({ live: 0 }, { headers });
  try {
    return NextResponse.json({ live: await mongoReader().liveVisits(Date.now() - 5 * 60_000) }, { headers });
  } catch {
    return NextResponse.json({ live: 0 }, { headers });
  }
}
