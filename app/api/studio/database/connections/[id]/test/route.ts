import { NextRequest, NextResponse } from "next/server";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { requireDatabaseUser } from "@/lib/database/auth";
import { databaseError, notFound } from "@/lib/database/http";
import {
  loadConnectionForUser,
  saveConnectionTestResult,
} from "@/lib/database/service";
import { redactErrorMessage } from "@/lib/database/crypto";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const connection = await loadConnectionForUser(auth.user.id, id);
    if (!connection) return notFound();
    const adapter = getDatabaseAdapter(connection.engine);
    try {
      // Times only the adapter round trip — secret decryption and the Mongo load above are excluded.
      const startedAt = performance.now();
      const result = await adapter.test({ connection });
      const latencyMs = Math.round(performance.now() - startedAt);
      await saveConnectionTestResult(auth.user.id, id, "ok", result.message, latencyMs);
      return NextResponse.json({ ok: true, message: result.message, latencyMs });
    } catch (err) {
      const message = redactErrorMessage(err);
      await saveConnectionTestResult(auth.user.id, id, "failed", message);
      return NextResponse.json({ ok: false, error: message }, { status: 400 });
    }
  } catch (err) {
    return databaseError(err);
  }
}
