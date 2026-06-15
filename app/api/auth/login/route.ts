import { NextRequest, NextResponse } from "next/server";
import {
  verifyPassword,
  signTokens,
  setRefreshCookie,
  findUserByEmail,
  signTwoFactorChallenge,
  getUserTwoFactorInfo,
  getTwoFactorSecret,
  setTwoFactorSecret,
} from "../_lib";
import { logger } from "@/lib/logger";
import { generateEmailCode } from "@/lib/2fa";
import { sendTwoFactorCode } from "@/lib/email";

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/auth/login" }, "Login attempt received");

    const body = await req.json().catch(() => null);

    const email = body?.email?.toString().trim();
    const password = body?.password?.toString();

    if (!email || !password) {
      logger.warn({ email: !!email }, "Login validation failed");

      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    logger.info({ email }, "Login request validated");

    const user = await findUserByEmail(email);

    const INVALID = "Invalid email or password.";

    if (!user) {
      logger.warn({ email, reason: "user_not_found" }, "Login failed");

      return NextResponse.json({ error: INVALID }, { status: 401 });
    }

    if (!user.passwordHash) {
      logger.warn({ email, reason: "oauth_account" }, "Login blocked");

      return NextResponse.json({ error: INVALID }, { status: 401 });
    }

    const valid = await verifyPassword(password, user.passwordHash);

    if (!valid) {
      logger.warn({ email, userId: user.id, reason: "invalid_password" }, "Login failed");

      return NextResponse.json({ error: INVALID }, { status: 401 });
    }

    logger.info({ email, userId: user.id }, "Credentials verified");

    // Check if 2FA is enabled for this user
    const twoFactorInfo = await getUserTwoFactorInfo(user.id);

    if (twoFactorInfo?.enabled) {
      logger.info({ userId: user.id, method: twoFactorInfo.method }, "2FA required");

      const challengeToken = await signTwoFactorChallenge(user.id);

      // If email 2FA, generate + send the code now
      if (twoFactorInfo.method === "email") {
        const code = generateEmailCode();
        await setTwoFactorSecret(user.id, code); // store code temporarily as "secret"
        await sendTwoFactorCode(user.email, code);
      }

      return NextResponse.json({
        requiresTwoFactor: true,
        twoFactorToken: challengeToken,
        method: twoFactorInfo.method,
      });
    }

    // No 2FA — issue tokens directly
    const { accessToken, refreshToken, expiresAt } = await signTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
    });

    const res = NextResponse.json({
      accessToken,
      expiresAt,
    });

    setRefreshCookie(res, refreshToken);

    logger.info(
      {
        userId: user.id,
        email,
        durationMs: Date.now() - start,
      },
      "Login successful"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/login" },
      "Unexpected login error"
    );

    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 }
    );
  }
}