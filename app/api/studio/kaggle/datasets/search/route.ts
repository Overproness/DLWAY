import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";
import { searchKaggleDatasets } from "@/lib/kaggle/client";

export const runtime = "nodejs";
export const maxDuration = 20;

const RATE_LIMIT_PER_MINUTE = 20;

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`kaggle-search:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded (20 requests/minute). Try again shortly." }, { status: 429 });
  }

  const query = req.nextUrl.searchParams.get("q")?.trim();
  if (!query) return badRequest("Missing query parameter 'q'");
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page") ?? "1") || 1);

  try {
    const credential = await loadCredentialForUse(auth.user.id, "kaggle");
    if (!credential) return notFound("No Kaggle credential saved, add one first");

    const datasets = await searchKaggleDatasets(
      { username: credential.username, key: credential.secret },
      query,
      page,
    );
    return NextResponse.json({ datasets });
  } catch (err) {
    return externalServiceError(err);
  }
}
