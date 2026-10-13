import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";
import { downloadKaggleDatasetArchive } from "@/lib/kaggle/client";

export const runtime = "nodejs";
export const maxDuration = 60;

const RATE_LIMIT_PER_MINUTE = 10;
const MAX_DOWNLOAD_BYTES = 150 * 1024 * 1024; // 150 MB

const downloadInputSchema = z.object({
  ownerSlug: z.string().min(1),
  datasetSlug: z.string().min(1),
});

/** Rejects the stream past MAX_DOWNLOAD_BYTES instead of buffering the whole archive in memory
 *  first — a truncated zip would be corrupt anyway, so this aborts rather than silently clipping. */
function capStream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let seen = 0;
  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > MAX_DOWNLOAD_BYTES) {
        controller.error(new Error(`Dataset exceeds the ${MAX_DOWNLOAD_BYTES / (1024 * 1024)}MB import limit`));
        return;
      }
      controller.enqueue(chunk);
    },
  });
  return body.pipeThrough(transform);
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;

  if (!rateLimit(`kaggle-download:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded (10 requests/minute). Try again shortly." }, { status: 429 });
  }

  try {
    const parsed = downloadInputSchema.safeParse(await req.json());
    if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid download request");
    const { ownerSlug, datasetSlug } = parsed.data;

    const credential = await loadCredentialForUse(auth.user.id, "kaggle");
    if (!credential) return notFound("No Kaggle credential saved, add one first");

    const upstream = await downloadKaggleDatasetArchive(
      { username: credential.username, key: credential.secret },
      ownerSlug,
      datasetSlug,
    );

    const declaredLength = Number(upstream.headers.get("content-length") ?? "0");
    if (declaredLength > MAX_DOWNLOAD_BYTES) {
      return NextResponse.json(
        { error: `Dataset (${Math.round(declaredLength / (1024 * 1024))}MB) exceeds the ${MAX_DOWNLOAD_BYTES / (1024 * 1024)}MB import limit` },
        { status: 413 },
      );
    }
    if (!upstream.body) return externalServiceError(new Error("Kaggle returned an empty response body"));

    return new NextResponse(capStream(upstream.body), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${datasetSlug}.zip"`,
      },
    });
  } catch (err) {
    return externalServiceError(err);
  }
}
