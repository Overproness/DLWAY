import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import {
  deleteCredentialForUser,
  getCredentialForUser,
  upsertCredentialForUser,
} from "@/lib/externalCredentials/service";

export const runtime = "nodejs";

const credentialInputSchema = z.object({
  username: z.string().trim().max(120).optional(),
  secret: z.string().trim().min(1).max(200),
}).refine((input) => input.secret.startsWith("KGAT_") || !!input.username,
  { message: "A Kaggle username is required for a legacy API key.", path: ["username"] });

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const credential = await getCredentialForUser(auth.user.id, "kaggle");
    return NextResponse.json({ credential });
  } catch (err) {
    return externalServiceError(err);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const parsed = credentialInputSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid credential input");
    const credential = await upsertCredentialForUser(auth.user.id, "kaggle", parsed.data);
    return NextResponse.json({ credential }, { status: 201 });
  } catch (err) {
    return externalServiceError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const deleted = await deleteCredentialForUser(auth.user.id, "kaggle");
    if (!deleted) return notFound("No Kaggle credential to delete");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return externalServiceError(err);
  }
}
