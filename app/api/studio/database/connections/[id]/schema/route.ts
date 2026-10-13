import { NextRequest, NextResponse } from "next/server";
import { getDatabaseAdapter } from "@/lib/database/adapters";
import { requireDatabaseUser } from "@/lib/database/auth";
import { databaseError, notFound } from "@/lib/database/http";
import {
  loadConnectionForUser,
  saveConnectionSchemaCache,
} from "@/lib/database/service";

export const runtime = "nodejs";

async function loadSchema(req: NextRequest, id: string) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;

  const connection = await loadConnectionForUser(auth.user.id, id);
  if (!connection) return notFound();

  const refresh = req.nextUrl.searchParams.get("refresh") === "true";
  if (!refresh && connection.schemaCache) {
    return NextResponse.json({ schema: connection.schemaCache, cached: true });
  }

  const adapter = getDatabaseAdapter(connection.engine);
  const schema = await adapter.listSchemas({ connection });
  await saveConnectionSchemaCache(auth.user.id, id, schema);
  return NextResponse.json({ schema, cached: false });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    return await loadSchema(req, id);
  } catch (err) {
    return databaseError(err);
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  try {
    return await loadSchema(req, id);
  } catch (err) {
    return databaseError(err);
  }
}
