import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { redactErrorMessage } from "@/lib/externalCredentials/crypto";
import { loadCredentialForUse, saveCredentialTestResult } from "@/lib/externalCredentials/service";
import { verifyKaggleCredential } from "@/lib/kaggle/client";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  try {
    const credential = await loadCredentialForUse(auth.user.id, "kaggle");
    if (!credential) return notFound("No Kaggle credential saved");

    try {
      await verifyKaggleCredential({ username: credential.username, key: credential.secret });
      await saveCredentialTestResult(auth.user.id, "kaggle", "ok", "Credentials verified");
      return NextResponse.json({ ok: true, message: "Credentials verified" });
    } catch (err) {
      const message = redactErrorMessage(err);
      await saveCredentialTestResult(auth.user.id, "kaggle", "failed", message);
      return NextResponse.json({ ok: false, error: message }, { status: 400 });
    }
  } catch (err) {
    return externalServiceError(err);
  }
}
