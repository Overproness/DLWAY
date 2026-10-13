import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, externalServiceError } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";

// Hugging Face Hub's model search API is fully public/unauthenticated — this
// proxy exists to rate-limit our own users and to optionally attach a saved
// HF token (for gated-model visibility), not because of a CORS restriction
// like Kaggle's. See lib/ml/huggingFacePipeline.ts for the (main-thread,
// unrelated) inference path this feeds model IDs into.

export const runtime = "nodejs";
export const maxDuration = 15;

const RATE_LIMIT_PER_MINUTE = 30;
const HF_API_BASE = "https://huggingface.co/api/models";

export interface HFModelSummary {
  modelId: string;
  pipelineTag: string | null;
  downloads: number;
  likes: number;
  lastModified: string | null;
  tags: string[];
  gated: boolean | string;
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`hf-search:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded (30 requests/minute). Try again shortly." }, { status: 429 });
  }

  const query = req.nextUrl.searchParams.get("q")?.trim();
  if (!query) return badRequest("Missing query parameter 'q'");
  const limit = Math.min(30, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? "20") || 20));

  try {
    const credential = await loadCredentialForUse(auth.user.id, "huggingface").catch(() => null);
    const params = new URLSearchParams({
      search: query,
      limit: String(limit),
      full: "false",
    });
    const res = await fetch(`${HF_API_BASE}?${params.toString()}`, {
      headers: {
        Accept: "application/json",
        ...(credential?.secret ? { Authorization: `Bearer ${credential.secret}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      return NextResponse.json({ error: `Hugging Face API returned ${res.status}` }, { status: 502 });
    }
    const raw = (await res.json()) as Record<string, unknown>[];
    const models: HFModelSummary[] = raw.map((m) => ({
      modelId: String(m.id ?? m.modelId ?? ""),
      pipelineTag: (m.pipeline_tag as string | null) ?? null,
      downloads: Number(m.downloads ?? 0),
      likes: Number(m.likes ?? 0),
      lastModified: (m.lastModified as string | null) ?? null,
      tags: Array.isArray(m.tags) ? (m.tags as string[]) : [],
      gated: (m.gated as boolean | string) ?? false,
    }));
    return NextResponse.json({ models });
  } catch (err) {
    return externalServiceError(err);
  }
}
