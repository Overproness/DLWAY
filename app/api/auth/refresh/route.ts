import { NextRequest, NextResponse } from "next/server";
import {
  verifyRefreshToken,
  signTokens,
  setRefreshCookie,
  isRefreshTokenValid,
  findUserById,
  deleteRefreshToken,
} from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";

const COOKIE = "dlway_refresh";

/**
 * In-memory lock to prevent racing refresh requests
 */
const refreshLocks = new Map<string, Promise<NextResponse>>();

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

    return refreshLocks.get(token)!;
  }

  const refreshPromise = handleRefresh(token, start);
  refreshLocks.set(token, refreshPromise);

  try {
    return await refreshPromise;
  } finally {
    refreshLocks.delete(token);
  }
}

/**
 * Actual refresh logic
 */
async function handleRefresh(token: string, start: number): Promise<NextResponse> {
  try {
    logger.debug({ tokenHint: token.slice(0, 10) }, "Processing refresh token");

    // 1. Verify JWT
    const payload = await verifyRefreshToken(token);

    if (!payload) {
      logger.warn("Invalid or expired refresh token");

      return NextResponse.json(
        { error: "Invalid or expired refresh token." },
        { status: 401 }
      );
    }

    logger.info({ userId: payload.sub }, "Refresh token verified");

    // 2. DB check (rotation validation)
    const valid = await isRefreshTokenValid(token);

    if (!valid) {
      logger.warn({ userId: payload.sub }, "Refresh token already used");

      return NextResponse.json(
        { error: "Refresh token already used." },
        { status: 401 }
      );
    }

    // 3. Fetch user
    const user = await findUserById(payload.sub);

    if (!user) {
      logger.warn({ userId: payload.sub }, "User not found during refresh");

      return NextResponse.json(
        { error: "User not found." },
        { status: 401 }
      );
    }

    // 4. Rotate token
    await deleteRefreshToken(token);

    logger.info({ userId: user.id }, "Old refresh token revoked");

    const { accessToken, refreshToken, expiresAt } =
      await signTokens({
        sub: user.id,
        email: user.email,
        name: user.name,
      });

    logger.debug({ userId: user.id }, "New tokens generated");

    // 5. Response
    const res = NextResponse.json({
      accessToken,
      expiresAt,
    });

    setRefreshCookie(res, refreshToken);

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