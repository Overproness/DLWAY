// lib/rate-limit.ts
//
// Best-effort in-memory rate limiting. State is per-process: it resets on
// cold start and isn't shared across serverless instances, so it's not a
// substitute for a distributed limiter (e.g. Upstash/Redis) at scale — but it
// closes the "zero rate limiting at all" gap on auth/proxy routes today
// without introducing a new infra dependency.

import type { NextRequest } from "next/server";

interface Bucket {
  hits: number[];
}

const buckets = new Map<string, Bucket>();

// Periodically forget buckets nobody has touched in a while so this map
// doesn't grow without bound in a long-lived process.
const STALE_MS = 10 * 60_000;
let lastSweep = Date.now();
function sweepIfDue(now: number) {
  if (now - lastSweep < STALE_MS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    const newest = bucket.hits[bucket.hits.length - 1] ?? 0;
    if (now - newest > STALE_MS) buckets.delete(key);
  }
}

/**
 * Returns true if `key` is still within `limit` hits per `windowMs`,
 * recording this call as one of those hits either way.
 */
export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  sweepIfDue(now);
  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((ts) => now - ts < windowMs);
  bucket.hits.push(now);
  buckets.set(key, bucket);
  return bucket.hits.length <= limit;
}

/** Best-effort client IP from the standard proxy header, spoofable by design of the header itself. */
export function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}
