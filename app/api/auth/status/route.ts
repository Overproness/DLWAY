import { NextRequest, NextResponse } from "next/server";
import { verifyRefreshToken, isRefreshTokenValid } from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info(
      { route: "/api/auth/status", method: "GET" },
      "Auth status check",
    );

    const token = req.cookies.get("dlway_refresh")?.value;

    if (!token) {
      return NextResponse.json({ authenticated: false });
    }

    // Verify JWT signature + expiry
    const payload = await verifyRefreshToken(token);
    if (!payload) {
      return NextResponse.json({ authenticated: false });
    }

    // Verify it's still in the DB (not rotated/reused)
    const valid = await isRefreshTokenValid(token);
    if (!valid) {
      return NextResponse.json({ authenticated: false });
    }

    logger.info(
      {
        userId: payload.sub,
        authenticated: true,
        durationMs: Date.now() - start,
      },
      "Auth status resolved",
    );

    return NextResponse.json({ authenticated: true });
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/status" },
      "Auth status check failed",
    );

    return NextResponse.json({ authenticated: false }, { status: 500 });
  }
}
