import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import {
  verifyTwoFactorChallenge,
  signTokens,
  setRefreshCookie,
  findUserById,
  getTwoFactorSecret,
  getUserTwoFactorInfo,
} from "@/app/api/auth/_lib";
import { verifyTotp, generateEmailCode } from "@/lib/2fa";
import { sendTwoFactorCode } from "@/lib/email";
import { logger } from "@/lib/logger";
import { rateLimit, clientIp } from "@/lib/rate-limit";

const COOKIE = "dlway_refresh";

// A 6-digit email code / 6-digit TOTP has too small a keyspace to leave
// unlimited guesses against — cap attempts per challenge (not just per
// minute) so a fixed 5-minute-lived challenge token can't be brute forced
// even at a slow, rate-limit-evading pace. Keyed by a hash of the token
// rather than the raw value so it isn't held in memory longer than needed.
const MAX_ATTEMPTS_PER_CHALLENGE = 5;
// Matches the challenge token's own TTL (app/api/auth/_lib.ts) — no point
// counting attempts past the point the token itself stops verifying.
const TWO_FACTOR_CHALLENGE_WINDOW_MS = 5 * 60_000;

function challengeAttemptKey(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/2fa/verify" }, "2FA verification request");

    if (!rateLimit(`2fa-verify:ip:${clientIp(req)}`, 20, 60_000)) {
      return NextResponse.json(
        { error: "Too many attempts. Please try again in a minute." },
        { status: 429 },
      );
    }

    const { twoFactorToken, code } = await req.json().catch(() => ({}));

    if (!twoFactorToken || !code) {
      return NextResponse.json(
        { error: "Token and code are required." },
        { status: 400 },
      );
    }

    if (!rateLimit(challengeAttemptKey(twoFactorToken), MAX_ATTEMPTS_PER_CHALLENGE, TWO_FACTOR_CHALLENGE_WINDOW_MS)) {
      logger.warn("2FA challenge exceeded max attempts");
      return NextResponse.json(
        { error: "Too many incorrect attempts. Please sign in again." },
        { status: 429 },
      );
    }

    // Verify the challenge JWT
    const challenge = await verifyTwoFactorChallenge(twoFactorToken);
    if (!challenge) {
      return NextResponse.json(
        { error: "Invalid or expired 2FA challenge. Please sign in again." },
        { status: 401 },
      );
    }

    const userId = challenge.sub;

    // Get user's 2FA info
    const twoFactorInfo = await getUserTwoFactorInfo(userId);
    if (!twoFactorInfo?.enabled) {
      return NextResponse.json(
        { error: "2FA is not enabled for this account." },
        { status: 400 },
      );
    }

    let valid = false;

    if (twoFactorInfo.method === "authenticator") {
      const secret = await getTwoFactorSecret(userId);
      if (!secret) {
        return NextResponse.json(
          { error: "2FA configuration error." },
          { status: 500 },
        );
      }
      valid = verifyTotp(code, secret);
    } else if (twoFactorInfo.method === "email") {
      // For email 2FA, the code should match a pre-generated code stored as secret
      const secret = await getTwoFactorSecret(userId);
      valid = Boolean(secret && code === secret);
    }

    if (!valid) {
      logger.warn({ userId }, "2FA verification code invalid");
      return NextResponse.json(
        { error: "Invalid verification code." },
        { status: 401 },
      );
    }

    // Code is valid — issue tokens
    const user = await findUserById(userId);
    if (!user) {
      return NextResponse.json(
        { error: "User not found." },
        { status: 404 },
      );
    }

    const { accessToken, refreshToken, expiresAt } = await signTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
    });

    const res = NextResponse.json({ accessToken, expiresAt });
    setRefreshCookie(res, refreshToken);

    logger.info({ userId }, "2FA verified, tokens issued");

    return res;
  } catch (err) {
    logger.error({ err, route: "/api/auth/2fa/verify" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
