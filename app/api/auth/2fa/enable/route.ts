import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { verifyTotp, generateRecoveryCodes, generateEmailCode } from "@/lib/2fa";
import { enableTwoFactor, getTwoFactorSecret } from "@/lib/db-helpers";
import { sendTwoFactorCode } from "@/lib/email";
import { logger } from "@/lib/logger";
import { captureServerEvent } from "@/lib/posthog-events";

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/2fa/enable" }, "2FA enable request");

    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { code, method } = await req.json().catch(() => ({}));

    if (!code || typeof code !== "string") {
      return NextResponse.json(
        { error: "Verification code is required." },
        { status: 400 },
      );
    }

    if (method !== "authenticator" && method !== "email") {
      return NextResponse.json(
        { error: "Method must be 'authenticator' or 'email'." },
        { status: 400 },
      );
    }

    const secret = await getTwoFactorSecret(decoded.sub);
    if (!secret) {
      return NextResponse.json(
        { error: "No 2FA setup in progress. Request a setup first." },
        { status: 400 },
      );
    }

    // Verify the code
    let valid = false;
    if (method === "authenticator") {
      valid = verifyTotp(code, secret);
    } else {
      // For email method, the secret is the generated email code
      valid = code === secret;
    }

    if (!valid) {
      logger.warn({ userId: decoded.sub, method }, "2FA code verification failed");
      return NextResponse.json(
        { error: "Invalid verification code. Please try again." },
        { status: 400 },
      );
    }

    // Enable 2FA
    await enableTwoFactor(decoded.sub, method);

    const recoveryCodes = generateRecoveryCodes();

    logger.info({ userId: decoded.sub, method }, "2FA enabled successfully");
    await captureServerEvent({
      distinctId: decoded.sub,
      event: "two_factor_enabled",
      properties: { method },
    });

    return NextResponse.json({
      ok: true,
      recoveryCodes,
    });
  } catch (err) {
    logger.error({ err, route: "/api/auth/2fa/enable" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
