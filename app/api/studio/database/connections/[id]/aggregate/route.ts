import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";

export const runtime = "nodejs";

const tableRefSchema = z.object({
  engine: z.enum(["postgres", "mysql", "mongodb", "redshift", "snowflake", "bigquery", "mssql", "http", "vector"]),
  kind: z.enum(["table", "view", "collection"]),
  database: z.string().optional(),
  schema: z.string().optional(),
  name: z.string().min(1),
  displayName: z.string().optional(),
});

const aggregateSchema = z.object({
  tableRef: tableRefSchema,
  groupBy: z.string().min(1),
  measures: z
    .array(
      z.object({
        field: z.string().min(1),
        agg: z.enum(["sum", "avg", "count", "min", "max"]),
      }),
    )
    .min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const parsed = aggregateSchema.safeParse(await req.json());
    if (!parsed.success)
      return badRequest(parsed.error.issues[0]?.message || "Invalid aggregate request");

    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    if (parsed.data.tableRef.engine !== connection.engine) {
      return badRequest("Table engine does not match connection engine.");
    }

    const adapter = getDatabaseAdapter(connection.engine);
    const result = await adapter.aggregate(
      { connection },
      parsed.data.tableRef,
      { groupBy: parsed.data.groupBy, measures: parsed.data.measures },
    );

    return NextResponse.json({
      rows: result.rows,
      totalRows: result.totalGroups,
    });
  } catch (err) {
    return databaseError(err);
  }
}