import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { generateTwoFactorSecret } from "@/lib/2fa";
import { setTwoFactorSecret, getUserTwoFactorInfo } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/2fa/setup" }, "2FA setup request");

    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check if 2FA is already enabled
    const existing = await getUserTwoFactorInfo(decoded.sub);
    if (existing?.enabled) {
      return NextResponse.json(
        { error: "Two-factor authentication is already enabled." },
        { status: 400 },
      );
    }

    const { secret, qrCodeUrl } = await generateTwoFactorSecret(decoded.email);

    // Store the secret (not enabled yet)
    await setTwoFactorSecret(decoded.sub, secret);

    logger.info({ userId: decoded.sub }, "2FA secret generated");

    return NextResponse.json({ secret, qrCodeUrl });
  } catch (err) {
    logger.error({ err, route: "/api/auth/2fa/setup" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
