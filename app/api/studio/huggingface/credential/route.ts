import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import {
  deleteCredentialForUser,
  getCredentialForUser,
  upsertCredentialForUser,
} from "@/lib/externalCredentials/service";

// Optional — Hugging Face's public model search/inference needs no auth at
// all. A saved token here only widens visibility to gated/private models
// (see app/api/studio/huggingface/models/{search,detail}/route.ts, which
// attach it as a Bearer token when present).

export const runtime = "nodejs";

const credentialInputSchema = z.object({
  secret: z.string().min(1).max(300),
});

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const credential = await getCredentialForUser(auth.user.id, "huggingface");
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
    const credential = await upsertCredentialForUser(auth.user.id, "huggingface", { secret: parsed.data.secret });
    return NextResponse.json({ credential }, { status: 201 });
  } catch (err) {
    return externalServiceError(err);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const deleted = await deleteCredentialForUser(auth.user.id, "huggingface");
    if (!deleted) return notFound("No Hugging Face credential to delete");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return externalServiceError(err);
  }
}
