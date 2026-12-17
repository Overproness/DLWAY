import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { User } from "@/lib/models";
import connectDB from "@/lib/db";
import { logger } from "@/lib/logger";

/** Records that the signed-in account finished or skipped the first-run tour, so no browser shows it again. */
export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
  const decoded = token ? await verifyAccessToken(token).catch(() => null) : null;
  if (!decoded?.sub) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await connectDB();
    // Only the first time is kept.
    await User.updateOne({ userId: decoded.sub, onboardedAt: null }, { $set: { onboardedAt: new Date() } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err), route: "/api/user/onboarded" }, "could not record the tour as seen");
    return NextResponse.json({ error: "Could not be saved." }, { status: 503 });
  }
}
