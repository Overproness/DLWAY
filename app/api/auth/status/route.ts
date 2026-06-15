import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info(
      { route: "/api/auth/status", method: "GET" },
      "Auth status check",
    );

    const hasRefresh = req.cookies.has("dlway_refresh");

    logger.info(
      {
        authenticated: hasRefresh,
        durationMs: Date.now() - start,
      },
      "Auth status resolved",
    );

    return NextResponse.json({ authenticated: hasRefresh });
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/status" },
      "Auth status check failed",
    );

    return NextResponse.json({ authenticated: false }, { status: 500 });
  }
}
