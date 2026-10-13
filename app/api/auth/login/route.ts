import { NextRequest, NextResponse } from "next/server";
import {
  verifyPassword,
  signTokens,
  setRefreshCookie,
  findUserByEmailForLogin,
  signTwoFactorChallenge,
  setTwoFactorSecret,
} from "../_lib";
import { logger } from "@/lib/logger";
import { generateEmailCode } from "@/lib/2fa";
import { sendTwoFactorCode } from "@/lib/email";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { posthogLog } from "@/lib/posthog-logs";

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

    // Two limits: a generous per-IP ceiling (shared IPs/NAT) and a tighter
    // per-account ceiling so a single targeted credential-stuffing attempt
    // gets throttled even if it's spread across many source IPs.
    if (!rateLimit(`login:ip:${clientIp(req)}`, 20, 60_000) || !rateLimit(`login:email:${email.toLowerCase()}`, 8, 60_000)) {
      logger.warn({ email }, "Login rate limit exceeded");
      return NextResponse.json(
        { error: "Too many login attempts. Please try again in a minute." },
        { status: 429 }
      );
    }

    logger.info({ email }, "Login request validated");

    // One query for credentials + 2FA status — this used to be two
    // sequential User.findOne() calls for the same document.
    const user = await findUserByEmailForLogin(email);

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

    if (user.twoFactorEnabled) {
      logger.info({ userId: user.id, method: user.twoFactorMethod }, "2FA required");

      const challengeToken = await signTwoFactorChallenge(user.id);

      // If email 2FA, generate + send the code now
      if (user.twoFactorMethod === "email") {
        const code = generateEmailCode();
        await setTwoFactorSecret(user.id, code); // store code temporarily as "secret"
        await sendTwoFactorCode(user.email, code);
      }

      posthogLog.info("Authentication requires two-factor verification", {
        authentication_flow: "password",
        two_factor_method: user.twoFactorMethod!,
      });

      return NextResponse.json({
        requiresTwoFactor: true,
        twoFactorToken: challengeToken,
        method: user.twoFactorMethod,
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

    posthogLog.info("Authentication completed", {
      authentication_flow: "password",
      two_factor_required: false,
    });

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