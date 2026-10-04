import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import { createWriteBackend } from "@/lib/database/write/backends";
import { performWrite, WriteError } from "@/lib/database/write/execute";
import { createMongoWriteLog } from "@/lib/database/write/mongoLog";
import { canWriteTo, MAX_WRITE_BODY_BYTES, MAX_WRITE_ROWS, normalizeWritePolicy } from "@/lib/database/write/policy";

export const runtime = "nodejs";

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const approvalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ask") }),
  z.object({ kind: z.literal("typed"), typed: z.string().max(600) }),
  z.object({ kind: z.literal("dryrun"), fingerprint: z.string().max(128) }),
]);

const writeSchema = z.object({
  table: z.object({ schema: z.string().max(300).optional(), name: z.string().min(1).max(300) }),
  kind: z.enum(["append", "upsert", "replace"]),
  keyColumns: z.array(z.string().min(1).max(300)).max(16).optional(),
  columns: z.array(z.string().min(1).max(300)).min(1).max(500),
  rows: z.array(z.array(cell)).min(1).max(MAX_WRITE_ROWS),
  dryRun: z.boolean().default(false),
  writeId: z.string().min(1).max(200),
  approval: approvalSchema.optional(),
});

/**
 * A pipeline writing rows to a table of one of the signed-in user's saved connections. The browser never holds the database password: it sends the rows here and this
 * route, which does, enforces the connection's write policy (lib/database/write/policy.ts) — whether writing is on, which tables, how many rows, and what approval the write has
 * to come with. A write that lacks the approval gets a 409 that says which one it needs.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    // A body that says up front it is enormous is refused before it is read into memory.
    if (Number(req.headers.get("content-length") ?? 0) > MAX_WRITE_BODY_BYTES) {
      return NextResponse.json(
        { error: `A write request can be up to ${Math.round(MAX_WRITE_BODY_BYTES / 1024 / 1024)} MB. Write fewer rows or columns at a time.`, code: "too_large" },
        { status: 413 },
      );
    }
    const parsed = writeSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid write request");
    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    if (!canWriteTo(connection.engine)) return badRequest(`Writing to ${connection.engine} connections isn't supported. A pipeline can write to Postgres, MySQL and SQL Server.`);
    const backend = await createWriteBackend(connection);
    if (!backend) return badRequest(`Writing to ${connection.engine} connections isn't supported.`);

    const result = await performWrite(
      { backend, policy: normalizeWritePolicy(connection.writePolicy), log: createMongoWriteLog(), identity: { userId: auth.user.id, connectionId: connection.id } },
      parsed.data,
    );
    return NextResponse.json({ result });
  } catch (err) {
    if (err instanceof WriteError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
    return databaseError(err);
  }
}
