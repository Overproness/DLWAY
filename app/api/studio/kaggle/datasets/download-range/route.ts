import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { badRequest, externalServiceError, notFound } from "@/lib/externalCredentials/http";
import { loadCredentialForUse } from "@/lib/externalCredentials/service";
import { downloadKaggleDatasetRange, parseByteRange } from "@/lib/kaggle/client";

// One part of a dataset's zip archive, for a browser that downloads it in parts (lib/kaggle/downloadDataset.ts, lib/net/downloads). Unlike the whole-archive route beside it
// it has no size cap: a part is at most MAX_RANGE_BYTES and one request, so the time limit bounds a part, not the dataset, and a dropped download resumes at its last part.

export const runtime = "nodejs";
export const maxDuration = 60;

/** A part is fetched, held in a response and sent within the time limit of one request. */
export const MAX_RANGE_BYTES = 16 * 1024 * 1024;
/** A 1 GB dataset in 8 MB parts is 128 requests; this leaves room for retries and a second tab. */
const RATE_LIMIT_PER_MINUTE = 240;

const slug = z.string().min(1).max(200).regex(/^[\w.-]+$/, "That is not a valid Kaggle name.");
const querySchema = z.object({ ownerSlug: slug, datasetSlug: slug });

export async function GET(req: NextRequest) {
  const auth = await requireUser(req);
  if (!auth.ok) return auth.response;
  if (!rateLimit(`kaggle-range:${auth.user.id}`, RATE_LIMIT_PER_MINUTE, 60_000)) {
    return NextResponse.json({ error: "Too many download requests at once. Try again shortly." }, { status: 429, headers: { "Retry-After": "10" } });
  }

  const parsed = querySchema.safeParse({ ownerSlug: req.nextUrl.searchParams.get("ownerSlug"), datasetSlug: req.nextUrl.searchParams.get("datasetSlug") });
  if (!parsed.success) return badRequest(parsed.error.issues[0]?.message || "Invalid download request");
  const range = parseByteRange(req.headers.get("range"), MAX_RANGE_BYTES);
  if (!range) return badRequest(`Send one range of at most ${MAX_RANGE_BYTES / (1024 * 1024)} MB, for example Range: bytes=0-8388607.`);

  try {
    const credential = await loadCredentialForUse(auth.user.id, "kaggle");
    if (!credential) return notFound("No Kaggle credential saved, add one first");
    const upstream = await downloadKaggleDatasetRange({ username: credential.username, key: credential.secret }, parsed.data.ownerSlug, parsed.data.datasetSlug, range);

    if (upstream.status === 416) return new NextResponse(null, { status: 416, headers: { "Content-Range": upstream.headers.get("content-range") ?? "bytes */*" } });
    if (upstream.status !== 206 || !upstream.body) {
      // Kaggle (or its storage) did not honour the range and is sending the whole archive. It is not passed on: that is the unbounded stream this route exists to avoid. The
      // browser is told, with a code it can read, and falls back to the whole-archive route.
      await upstream.body?.cancel().catch(() => {});
      return NextResponse.json({ error: "Kaggle did not serve this dataset in parts.", code: "range-unsupported" }, { status: 422 });
    }
    const headers: Record<string, string> = { "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes" };
    for (const name of ["content-range", "content-length", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) headers[name] = value;
    }
    return new NextResponse(upstream.body, { status: 206, headers });
  } catch (err) {
    // A rejected credential or a missing dataset is the person's to fix, not a reason to retry; anything else is the service's.
    const message = err instanceof Error ? err.message : String(err);
    if (/rejected these credentials/i.test(message)) return NextResponse.json({ error: message }, { status: 401 });
    if (/not found/i.test(message)) return notFound(message);
    return externalServiceError(err, 502);
  }
}
