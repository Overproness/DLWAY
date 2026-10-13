import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";
import { getKaggleDatasetDetail } from "@/lib/kaggle/client";

export const runtime = "nodejs";
export const maxDuration = 20;

const RATE_LIMIT_PER_MINUTE = 30;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ owner: string; dataset: string }> },
) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`kaggle-detail:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded (30 requests/minute). Try again shortly." }, { status: 429 });
  }

  const { owner, dataset } = await context.params;

  try {
    const credential = await loadCredentialForUse(auth.user.id, "kaggle");
    if (!credential) return notFound("No Kaggle credential saved, add one first");

    const detail = await getKaggleDatasetDetail(
      { username: credential.username, key: credential.secret },
      owner,
      dataset,
    );
    return NextResponse.json({ dataset: detail });
  } catch (err) {
    return externalServiceError(err);
  }
}
