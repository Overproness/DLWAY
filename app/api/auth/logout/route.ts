import { NextRequest, NextResponse } from "next/server";
import { deleteRefreshToken } from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";

const COOKIE = "dlway_refresh";

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/auth/logout" }, "Logout request received");

    const token = req.cookies.get(COOKIE)?.value;

    if (token) {
      logger.info("Refresh token found, invalidating session");

      await deleteRefreshToken(token);

      logger.info("Refresh token deleted from store");
    } else {
      logger.warn("Logout called without refresh token");
    }

    const res = NextResponse.json({ ok: true });

    res.cookies.set(COOKIE, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    logger.info(
      {
        durationMs: Date.now() - start,
      },
      "Logout completed successfully"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/logout" },
      "Unexpected logout error"
    );

    return NextResponse.json(
      { ok: false },
      { status: 500 }
    );
  }
}