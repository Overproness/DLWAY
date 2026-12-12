import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { later } from "@/lib/analytics/later";
import { installCount, storeCounts } from "@/lib/downloads/record";
import { clientIp, rateLimit } from "@/lib/rate-limit";

// The desktop app's anonymous install count (DLWAY-IDE/src/application/telemetry/installPing.ts), sent only when the
// person left that choice on. The body is JSON sent as text so the app needs no cross-origin permission.
const install = z.object({
  install: z.string().uuid(),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  kind: z.enum(["install", "update"]),
  os: z.enum(["windows", "macos", "linux"]),
  arch: z.string().max(16),
  package: z.enum(["nsis", "app", "deb", "rpm", "appimage", "pacman"]),
  distro: z.string().max(32),
});

export async function POST(req: NextRequest) {
  if (!rateLimit(`install:${clientIp(req)}`, 10, 60_000)) return new NextResponse(null, { status: 429 });
  const text = await req.text().catch(() => "");
  if (text.length > 1000) return new NextResponse(null, { status: 413 });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const parsed = install.safeParse(body);
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  later(() => storeCounts([installCount(parsed.data)]));
  return new NextResponse(null, { status: 204 });
}
