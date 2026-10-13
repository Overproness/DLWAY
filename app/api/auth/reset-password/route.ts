import { NextRequest, NextResponse } from "next/server";
import { consumePasswordResetToken, setUserPassword, deleteAllRefreshTokensForUser } from "@/lib/db-helpers";
import { hashPassword } from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/reset-password" }, "Password reset attempt");

    const { token, password } = await req.json().catch(() => ({}));

    if (!token || typeof token !== "string" || !password || typeof password !== "string") {
      return NextResponse.json(
        { error: "Token and password are required." },
        { status: 400 },
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters." },
        { status: 400 },
      );
    }

    const userId = await consumePasswordResetToken(token);

    if (!userId) {
      logger.warn("Invalid or expired reset token");
      return NextResponse.json(
        { error: "This reset link is invalid or has expired." },
        { status: 400 },
      );
    }

    const passwordHash = await hashPassword(password);
    await setUserPassword(userId, passwordHash);

    // A password reset is often a response to a compromised account — leaving
    // existing sessions alive would let an attacker who already has a
    // refresh token keep using it after the "legitimate" owner resets.
    await deleteAllRefreshTokensForUser(userId);

    logger.info({ userId }, "Password reset successful, sessions revoked");

    return NextResponse.json({
      ok: true,
      message: "Password has been reset. You can now sign in.",
    });
  } catch (err) {
    logger.error({ err, route: "/api/auth/reset-password" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
