import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { User } from "@/lib/models";
import { PLANS, PlanType } from "@/lib/plans";
import connectDB from "@/lib/db";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/user/me", method: "GET" }, "Incoming request");

    const authHeader = req.headers.get("authorization");

    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7)
      : undefined;

    if (!token) {
      logger.warn({ route: "/api/user/me" }, "Missing auth token");

      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);

    if (!decoded?.sub) {
      logger.warn({ route: "/api/user/me" }, "Invalid access token");

      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await connectDB();

    const user = await User.findOne({ userId: decoded.sub });

    if (!user) {
      logger.warn({ userId: decoded.sub }, "User not found");

      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const plan = PLANS[user.plan as PlanType];

    const duration = Date.now() - start;

    logger.info(
      {
        userId: user.userId,
        plan: user.plan,
        durationMs: duration,
      },
      "User fetched successfully",
    );

    return NextResponse.json({
      id: user.userId,
      name: user.name,
      email: user.email,
      plan: user.plan,
      provider: user.provider,
      hasPassword: !!user.passwordHash,
      twoFactorEnabled: user.twoFactorEnabled,
      twoFactorMethod: user.twoFactorMethod,
      limits: plan,
      usage: user.usage,
      activity: user.activity.slice(0, 10),
      connectedServices: user.connectedServices,
    });
  } catch (err) {
    logger.error({ err, route: "/api/user/me" }, "Unexpected error");

    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}
