import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";

export const runtime = "nodejs";
export const maxDuration = 15;

const RATE_LIMIT_PER_MINUTE = 30;

export interface HFModelDetail {
  modelId: string;
  pipelineTag: string | null;
  downloads: number;
  likes: number;
  tags: string[];
  gated: boolean | string;
  siblings: { fileName: string }[];
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`hf-detail:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded (30 requests/minute). Try again shortly." }, { status: 429 });
  }

  const modelId = req.nextUrl.searchParams.get("modelId")?.trim();
  if (!modelId) return badRequest("Missing query parameter 'modelId'");

  try {
    const credential = await loadCredentialForUse(auth.user.id, "huggingface").catch(() => null);
    const res = await fetch(`https://huggingface.co/api/models/${modelId}`, {
      headers: {
        Accept: "application/json",
        ...(credential?.secret ? { Authorization: `Bearer ${credential.secret}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404) return notFound("Model not found");
    if (!res.ok) {
      return NextResponse.json({ error: `Hugging Face API returned ${res.status}` }, { status: 502 });
    }
    const raw = (await res.json()) as Record<string, unknown>;
    const detail: HFModelDetail = {
      modelId: String(raw.id ?? modelId),
      pipelineTag: (raw.pipeline_tag as string | null) ?? null,
      downloads: Number(raw.downloads ?? 0),
      likes: Number(raw.likes ?? 0),
      tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
      gated: (raw.gated as boolean | string) ?? false,
      siblings: Array.isArray(raw.siblings)
        ? (raw.siblings as Record<string, unknown>[]).map((s) => ({ fileName: String(s.rfilename ?? "") }))
        : [],
    };
    return NextResponse.json({ model: detail });
  } catch (err) {
    return externalServiceError(err);
  }
}
