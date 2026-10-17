import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { runNativeQuery } from "@/lib/database/adapters/native";
import { MAX_INIT_STATEMENTS, MAX_SQL_CHARS, NativeSqlError, isNativeEngine } from "@/lib/database/nativeSql";
import { loadConnectionForUser } from "@/lib/database/service";

export const runtime = "nodejs";

const bodySchema = z.object({
  sql: z.string().min(1).max(MAX_SQL_CHARS),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  initSql: z.array(z.string().max(1000)).max(MAX_INIT_STATEMENTS).optional(),
  limit: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
});

/** Runs a native SQL query on one of the person's connections: one read statement, parameters bound by the driver, a read-only transaction where the engine has one, a time limit and a row cap. */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  try {
    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid query request");
    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    if (!isNativeEngine(connection.engine)) return badRequest(`SQL cannot be run on ${connection.engine} connections.`);
    const result = await runNativeQuery({ connection }, connection.engine, parsed.data);
    return NextResponse.json({ headers: result.headers, rows: result.rows, columns: result.columns, truncated: result.truncated, elapsedMs: result.elapsedMs, limit: result.limit, sent: result.sent });
  } catch (error) {
    if (error instanceof NativeSqlError) return badRequest(error.message);
    return databaseError(error);
  }
}
