import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken, hashPassword } from "@/app/api/auth/_lib";
import { setUserPassword } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/set-password" }, "Set password request");

    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { password } = await req.json().catch(() => ({}));

    if (!password || typeof password !== "string" || password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters." },
        { status: 400 },
      );
    }

    const passwordHash = await hashPassword(password);
    await setUserPassword(decoded.sub, passwordHash);

    logger.info({ userId: decoded.sub }, "Password set for OAuth user");

    return NextResponse.json({
      ok: true,
      message: "Password has been set. You can now sign in with email and password.",
    });
  } catch (err) {
    logger.error({ err, route: "/api/auth/set-password" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
