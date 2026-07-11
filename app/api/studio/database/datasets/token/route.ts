import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import {
  createServerDatasetId,
  issueDatabaseDatasetToken,
} from "@/lib/database/tokens";
import type { DatabaseDatasetBinding } from "@/lib/database/types";

export const runtime = "nodejs";

const tableRefSchema = z.object({
  engine: z.enum(["postgres", "mysql", "mongodb", "redshift", "snowflake", "bigquery", "mssql", "http", "vector"]),
  kind: z.enum(["table", "view", "collection"]),
  database: z.string().optional(),
  schema: z.string().optional(),
  name: z.string().min(1),
  displayName: z.string().optional(),
});

const tokenSchema = z.object({
  connectionId: z.string().min(1),
  tableRef: tableRefSchema,
  rowCountEstimate: z.number().nullable().optional(),
  previewLimit: z.number().optional(),
});

function displayName(tableRef: z.infer<typeof tableRefSchema>) {
  return tableRef.displayName || [tableRef.database, tableRef.schema, tableRef.name].filter(Boolean).join(".");
}

export async function POST(req: NextRequest) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;

  try {
    const parsed = tokenSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid dataset token request");
    const connection = await loadConnectionForUser(auth.user.id, parsed.data.connectionId);
    if (!connection) return notFound();
    if (connection.engine !== parsed.data.tableRef.engine) {
      return badRequest("Table engine does not match connection engine.");
    }
    const serverDatasetId = createServerDatasetId(
      connection.id,
      displayName(parsed.data.tableRef),
    );
    const binding: DatabaseDatasetBinding = {
      sourceKind: "databaseQuery",
      connectionId: connection.id,
      serverDatasetId,
      tableRef: parsed.data.tableRef,
      queryBacked: true,
      rowCountEstimate: parsed.data.rowCountEstimate ?? null,
      previewLimit: Math.max(1, Math.min(1000, parsed.data.previewLimit || 200)),
      createdAt: Date.now(),
    };
    const token = issueDatabaseDatasetToken({
      sub: auth.user.id,
      connectionId: connection.id,
      tableRef: parsed.data.tableRef,
      serverDatasetId,
    });
    return NextResponse.json({ binding, token, expiresInMs: 15 * 60 * 1000 });
  } catch (err) {
    return databaseError(err);
  }
}
