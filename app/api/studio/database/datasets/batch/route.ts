import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { rowsToArrowIPC, databaseRowsToJson } from "@/lib/database/arrow";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import { clampBatchLimit, normalizeOffset } from "@/lib/database/security";
import { verifyDatabaseDatasetToken } from "@/lib/database/tokens";

export const runtime = "nodejs";

const batchSchema = z.object({
  token: z.string().min(1),
  limit: z.number().optional(),
  offset: z.number().optional(),
  format: z.enum(["json", "arrow"]).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = batchSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid batch request");
    const payload = verifyDatabaseDatasetToken(parsed.data.token);
    if (!payload) return NextResponse.json({ error: "Dataset token expired or invalid" }, { status: 401 });
    const connection = await loadConnectionForUser(payload.sub, payload.connectionId);
    if (!connection) return notFound();
    const adapter = getDatabaseAdapter(connection.engine);
    const result = await adapter.queryBatch(
      { connection },
      payload.tableRef,
      {
        limit: clampBatchLimit(parsed.data.limit),
        offset: normalizeOffset(parsed.data.offset),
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




