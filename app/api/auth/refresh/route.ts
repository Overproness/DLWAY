import { rotateRefresh } from "@/lib/refresh-rotation";
import { NextRequest, NextResponse } from "next/server";
import {
  verifyRefreshToken,
  setRefreshCookie,
  isRefreshTokenValid,
  findUserById,
  clearRefreshCookie,
} from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";
import { later } from "@/lib/analytics/later";
import { asksNotToBeCounted, recordAccountActive } from "@/lib/analytics/accounts";

const COOKIE = "dlway_refresh";

/**
 * In-memory lock to prevent racing refresh requests
 */
const refreshLocks = new Map<string, Promise<NextResponse>>();

/**
 * 401 for a refresh token that can never be exchanged again. The cookie is
 * expired in the same response: proxy.ts treats the mere presence of the
 * cookie as "signed in" and bounces /login to /studio, so leaving a dead one
 * behind traps the user — Sign in just loops back to a signed-out studio until
 * they clear their site data by hand. Only definitive rejections go through
 * here; a 500 (DB hiccup) keeps the cookie, since the session may be fine.
 */
function rejectDeadToken(error: string): NextResponse {
  const res = NextResponse.json({ error }, { status: 401 });
  clearRefreshCookie(res);
  return res;
}

export async function POST(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value;
  const start = Date.now();

  logger.info({ route: "/api/auth/refresh" }, "Refresh request received");

  if (!token) {
    logger.warn("Missing refresh token in cookies");

    return NextResponse.json(
      { error: "No refresh token." },
      { status: 401 }
    );
  }

  // Lock reuse (race condition protection)
  if (refreshLocks.has(token)) {
    logger.warn("Duplicate refresh request detected (using existing lock)");

    return (await refreshLocks.get(token)!).clone();
  }

  const refreshPromise = handleRefresh(token, start, asksNotToBeCounted(req.headers));
  refreshLocks.set(token, refreshPromise);

  try {
    return (await refreshPromise).clone();
  } finally {
    refreshLocks.delete(token);
  }
}

/**
 * Actual refresh logic
 */
async function handleRefresh(token: string, start: number, optedOut: boolean): Promise<NextResponse> {
  try {
    logger.debug({ tokenHint: token.slice(0, 10) }, "Processing refresh token");

    // 1. Verify JWT
    const payload = await verifyRefreshToken(token);

    if (!payload) {
      logger.warn("Invalid or expired refresh token");

      return rejectDeadToken("Invalid or expired refresh token.");
    }

    logger.info({ userId: payload.sub }, "Refresh token verified");

    // 2. DB check (rotation validation)
    const valid = await isRefreshTokenValid(token);

    if (!valid) {
      logger.warn({ userId: payload.sub }, "Refresh token already used");

      return rejectDeadToken("Refresh token already used.");
    }

    // 3. Fetch user
    const user = await findUserById(payload.sub);

    if (!user) {
      logger.warn({ userId: payload.sub }, "User not found during refresh");

      return rejectDeadToken("User not found.");
    }

    // 4. Rotate token
    const tokens =
      await rotateRefresh(token, {
        sub: user.id,
        email: user.email,
        name: user.name,
      });

    if (!tokens) return rejectDeadToken("Session expired. Please sign in again.");
    const { accessToken, refreshToken, expiresAt } = tokens;
    logger.debug({ userId: user.id }, "New tokens generated");

    // 5. Response
    const res = NextResponse.json({
      accessToken,
      expiresAt,
    });

    setRefreshCookie(res, refreshToken);
    later(() => recordAccountActive({ userId: user.id, email: user.email, optedOut }));

    logger.info(
      {
        userId: user.id,
        durationMs: Date.now() - start,
      },
      "Refresh completed successfully"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/refresh" },
      "Unexpected refresh error"
    );

    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 }
    );
  }
}