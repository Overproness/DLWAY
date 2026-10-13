import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError, notFound } from "@/lib/database/http";
import type { DatabaseConnectionInput } from "@/lib/database/types";
import {
  deleteConnectionForUser,
  updateConnectionForUser,
} from "@/lib/database/service";

export const runtime = "nodejs";

const updateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  adminMode: z.boolean().optional(),
  writePolicy: z
    .object({
      mode: z.enum(["off", "ask", "typed", "dryrun", "auto"]),
      tables: z.array(z.string().max(300)).max(50).default([]),
      maxRows: z.number().int().min(1).max(200_000).default(20_000),
    })
    .optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  secrets: z.record(z.string(), z.unknown()).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid connection update");
    const connection = await updateConnectionForUser(auth.user.id, id, parsed.data as Partial<DatabaseConnectionInput>);
    if (!connection) return notFound();
    return NextResponse.json({ connection });
  } catch (err) {
    return databaseError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;

  try {
    const deleted = await deleteConnectionForUser(auth.user.id, id);
    if (!deleted) return notFound();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return databaseError(err);
  }
}

