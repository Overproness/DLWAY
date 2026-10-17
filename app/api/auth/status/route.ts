import { NextRequest, NextResponse } from "next/server";
import { verifyRefreshToken, isRefreshTokenValid, clearRefreshCookie } from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";

/**
 * "Not authenticated" for a cookie that is present but dead. Expires the cookie
 * so proxy.ts (which only checks it exists) stops bouncing /login to /studio —
 * see clearRefreshCookie. A missing cookie needs no clearing, and a thrown
 * error below deliberately doesn't clear it (a DB hiccup isn't a dead session).
 */
function staleSession(): NextResponse {
  const res = NextResponse.json({ authenticated: false });
  clearRefreshCookie(res);
  return res;
}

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
      return staleSession();
    }

    // Verify it's still in the DB (not rotated/reused)
    const valid = await isRefreshTokenValid(token);
    if (!valid) {
      return staleSession();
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
