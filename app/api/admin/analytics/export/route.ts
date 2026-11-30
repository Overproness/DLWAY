import { NextRequest, NextResponse } from "next/server";
import { adminFromRefreshCookie } from "@/lib/admin/access";
import { adminContext, paramsOf } from "@/lib/admin/context";
import { exportTable, isExportName, tableToCsv } from "@/lib/admin/exports";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const notFound = () => NextResponse.json({ error: "Not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });

/** One table of the admin panel as a CSV file. Only for an admin; everyone else gets the same answer a missing page would give. */
export async function GET(req: NextRequest) {
  const admin = await adminFromRefreshCookie(req.cookies.get("dlway_refresh")?.value);
  if (!admin.ok) return notFound();
  const url = req.nextUrl.searchParams;
  const report = url.get("report");
  if (!isExportName(report)) return NextResponse.json({ error: "Unknown report." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const context = adminContext(paramsOf(Object.fromEntries(url.entries())));
  if (!context.ok) return NextResponse.json({ error: context.reason }, { status: 503, headers: { "Cache-Control": "no-store" } });
  try {
    const table = await exportTable(report, context.ctx);
    logger.info({ route: "/api/admin/analytics/export", admin: admin.id, report }, "admin export");
    return new NextResponse(tableToCsv(table), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${table.filename}"`, "Cache-Control": "no-store" },
    });
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error), report }, "admin export failed");
    return NextResponse.json({ error: "The numbers could not be read from the database." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
