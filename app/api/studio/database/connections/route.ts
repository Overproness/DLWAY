import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireDatabaseUser } from "@/lib/database/auth";
import { badRequest, databaseError } from "@/lib/database/http";
import type { DatabaseConnectionInput } from "@/lib/database/types";
import {
  createConnectionForUser,
  listConnectionsForUser,
} from "@/lib/database/service";

export const runtime = "nodejs";

const engineSchema = z.enum([
  "postgres",
  "mysql",
  "mongodb",
  "redshift",
  "snowflake",
  "bigquery",
  "mssql",
  "http",
  "vector",
]);

const connectionInputSchema = z.object({
  name: z.string().min(1).max(120),
  engine: engineSchema,
  adminMode: z.boolean().optional(),
  writePolicy: z
    .object({
      mode: z.enum(["off", "ask", "typed", "dryrun", "auto"]),
      tables: z.array(z.string().max(300)).max(50).default([]),
      maxRows: z.number().int().min(1).max(200_000).default(20_000),
    })
    .optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  secrets: z.record(z.string(), z.unknown()).default({}),
});

export async function GET(req: NextRequest) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;

  try {
    const connections = await listConnectionsForUser(auth.user.id);
    return NextResponse.json({ connections });
  } catch (err) {
    return databaseError(err);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireDatabaseUser(req);
  if (!auth.ok) return auth.response;

  try {
    const parsed = connectionInputSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid connection input");
    const connection = await createConnectionForUser(auth.user.id, parsed.data as DatabaseConnectionInput);
    return NextResponse.json({ connection }, { status: 201 });
  } catch (err) {
    return databaseError(err);
  }
}

