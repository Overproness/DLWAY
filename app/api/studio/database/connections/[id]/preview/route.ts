import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { rowsToArrowIPC, databaseRowsToJson } from "@/lib/database/arrow";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import { clampPreviewLimit, normalizeOffset } from "@/lib/database/security";

export const runtime = "nodejs";

const tableRefSchema = z.object({
  engine: z.enum(["postgres", "mysql", "mongodb", "redshift", "snowflake", "bigquery", "mssql", "http", "vector"]),
  kind: z.enum(["table", "view", "collection"]),
  database: z.string().optional(),
  schema: z.string().optional(),
  name: z.string().min(1),
  displayName: z.string().optional(),
});

const previewSchema = z.object({
  tableRef: tableRefSchema,
  limit: z.number().optional(),
  offset: z.number().optional(),
  format: z.enum(["json", "arrow"]).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const parsed = previewSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid preview request");
    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    if (parsed.data.tableRef.engine !== connection.engine) {
      return badRequest("Table engine does not match connection engine.");
    }
    const adapter = getDatabaseAdapter(connection.engine);
    const result = await adapter.preview(
      { connection },
      parsed.data.tableRef,
      {
        limit: clampPreviewLimit(parsed.data.limit),
        offset: normalizeOffset(parsed.data.offset),
      },
    );
    const format = parsed.data.format || req.nextUrl.searchParams.get("format") || "json";
    if (format === "arrow") {
      const body = await rowsToArrowIPC(result);
      const arrowBuffer = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
      return new NextResponse(arrowBuffer, {
        headers: {
          "Content-Type": "application/vnd.apache.arrow.stream",
          "X-DLWAY-Row-Count": String(result.rows.length),
        },
      });
    }
    return NextResponse.json(databaseRowsToJson(result));
  } catch (err) {
    return databaseError(err);
  }
}




