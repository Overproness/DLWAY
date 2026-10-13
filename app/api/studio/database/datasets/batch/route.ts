import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { rowsToArrowIPC, databaseRowsToJson } from "@/lib/database/arrow";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import { clampBatchLimit, normalizeOffset } from "@/lib/database/security";
import { verifyDatabaseDatasetToken } from "@/lib/database/tokens";

export const runtime = "nodejs";

const KEY_PAGING_ENGINES = new Set<string>(["postgres", "redshift", "mysql", "mssql", "mongodb"]);

const pagingValue = z.union([z.string().max(500), z.number().finite()]);
const keyValues = z.array(pagingValue).min(1).max(8);

const batchSchema = z.object({
  token: z.string().min(1),
  limit: z.number().optional(),
  offset: z.number().optional(),
  format: z.enum(["json", "arrow"]).optional(),
  /** Read in key order and resume after a key, instead of by offset (which loses or repeats rows when the table is written to meanwhile). */
  keyset: z
    .object({
      columns: z.array(z.string().min(1).max(200)).min(1).max(8).optional(),
      after: keyValues.optional(),
      upTo: keyValues.optional(),
    })
    .optional(),
  /** Only rows whose growing column is at least `since` — an incremental extract. */
  incremental: z.object({ column: z.string().min(1).max(200), since: pagingValue.optional() }).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = batchSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid batch request");
    const payload = verifyDatabaseDatasetToken(parsed.data.token);
    if (!payload) return NextResponse.json({ error: "Dataset token expired or invalid" }, { status: 401 });
    const connection = await loadConnectionForUser(payload.sub, payload.connectionId);
    if (!connection) return notFound();
    // Only these engines read in key order (SQL tables by key, MongoDB by _id); an engine that ignored the filter would hand back everything as if it were what changed.
    if (parsed.data.incremental && !KEY_PAGING_ENGINES.has(connection.engine)) {
      return badRequest(`Reading only the rows that changed isn't supported for ${connection.engine} connections yet, read the whole table instead.`);
    }
    const adapter = getDatabaseAdapter(connection.engine);
    const result = await adapter.queryBatch(
      { connection },
      payload.tableRef,
      {
        limit: clampBatchLimit(parsed.data.limit),
        offset: normalizeOffset(parsed.data.offset),
        keyset: parsed.data.keyset,
        incremental: parsed.data.incremental,
      },
    );
    if (parsed.data.format === "arrow") {
      const body = await rowsToArrowIPC(result);
      const arrowBuffer = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
      return new NextResponse(arrowBuffer, {
        headers: {
          "Content-Type": "application/vnd.apache.arrow.stream",
          "X-DLWAY-Row-Count": String(result.rows.length),
          "X-DLWAY-Next-Offset": String(result.nextOffset ?? ""),
        },
      });
    }
    return NextResponse.json(databaseRowsToJson(result));
  } catch (err) {
    return databaseError(err);
  }
}




