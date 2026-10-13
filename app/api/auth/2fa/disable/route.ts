import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { disableTwoFactor } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";
import { captureServerEvent } from "@/lib/posthog-events";

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/2fa/disable" }, "2FA disable request");

    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await disableTwoFactor(decoded.sub);

    logger.info({ userId: decoded.sub }, "2FA disabled");
    await captureServerEvent({
      distinctId: decoded.sub,
      event: "two_factor_disabled",
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    logger.error({ err, route: "/api/auth/2fa/disable" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
