import { NextRequest, NextResponse } from "next/server";
import { adminFromRefreshCookie } from "@/lib/admin/access";
import { parsePeopleFilter, readAllPeople } from "@/lib/admin/people";
import { analyticsConfig } from "@/lib/analytics/server";
import { toCsv } from "@/lib/analytics/reports/csv";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** The admin list of accounts, filtered as on the page, as a CSV file. Anyone but an admin gets the answer a missing page gives. */
export async function GET(req: NextRequest) {
  const admin = await adminFromRefreshCookie(req.cookies.get("dlway_refresh")?.value);
  if (!admin.ok) return NextResponse.json({ error: "Not found." }, { status: 404, headers: NO_STORE });
  const filter = parsePeopleFilter(Object.fromEntries(req.nextUrl.searchParams.entries()));
  const config = analyticsConfig();
  try {
    const rows = await readAllPeople(filter, config.timeZone, [...config.excluded, ...config.admins]);
    logger.info({ route: "/api/admin/people", admin: admin.id, rows: rows.length }, "admin accounts export");
    const csv = toCsv(
      ["account_id", "name", "email", "signed_up_with", "plan", "subscription", "two_factor", "signed_up_at", "team"],
      rows.map((p) => [p.userId, p.name, p.email, p.provider, p.plan, p.subscription ?? "", p.twoFactor ? "on" : "off", p.createdAt, p.team ? "yes" : "no"]),
    );
    const day = new Date().toISOString().slice(0, 10);
    return new NextResponse(csv, { headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="dlway-accounts-${day}.csv"` } });
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "admin accounts export failed");
    return NextResponse.json({ error: "The accounts could not be read from the database." }, { status: 502, headers: NO_STORE });
  }
}
