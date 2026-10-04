import { NextRequest, NextResponse } from "next/server";
import { requireDatabaseUser } from "@/lib/database/auth";
import { databaseError, notFound } from "@/lib/database/http";
import { loadConnectionForUser } from "@/lib/database/service";
import { createMongoWriteLog } from "@/lib/database/write/mongoLog";

export const runtime = "nodejs";

/**
 * What pipelines did to this connection: the most recent writes (previewed, applied, failed), or — with ?writeId= — the one write with that id. The second is how a pipeline whose
 * reply was lost finds out whether the write landed before deciding anything.
 */
export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    const log = createMongoWriteLog();
    const writeId = req.nextUrl.searchParams.get("writeId");
    if (writeId) {
      const entry = await log.findWrite(connection.id, writeId);
      // Only what the person who made the write may see.
      return NextResponse.json({ write: entry && entry.userId === auth.user.id ? entry : null });
    }
    return NextResponse.json({ writes: await log.recent(auth.user.id, connection.id, 50) });
  } catch (err) {
    return databaseError(err);
  }
}
