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

    const user = await User.findOne({ userId: decoded.sub }).lean();

    if (!user) {
      logger.warn({ userId: decoded.sub }, "User not found");

      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const plan = PLANS[(user as any).plan as PlanType];

    const duration = Date.now() - start;

    logger.info(
      {
        userId: (user as any).userId,
        plan: (user as any).plan,
        durationMs: duration,
      },
      "User fetched successfully",
    );

    return NextResponse.json({
      id: (user as any).userId,
      name: (user as any).name,
      email: (user as any).email,
      plan: (user as any).plan,
      provider: (user as any).provider,
      hasPassword: !!(user as any).passwordHash,
      twoFactorEnabled: (user as any).twoFactorEnabled,
      twoFactorMethod: (user as any).twoFactorMethod,
      limits: plan,
      usage: {
        apiCalls: (user as any).usage?.apiCalls ?? 0,
        storageGb: (user as any).usage?.storageGb ?? 0,
        // Fall back to old field name for existing docs not yet migrated
        modelsDeployed: (user as any).usage?.modelsDeployed ?? (user as any).usage?.modelsTrained ?? 0,
      },
      activity: ((user as any).activity ?? []).slice(0, 10),
      connectedServices: (user as any).connectedServices,
    });
  } catch (err) {
    logger.error({ err, route: "/api/user/me" }, "Unexpected error");

    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}
