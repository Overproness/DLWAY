import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { User } from "@/lib/models";
import { PLANS, PlanType } from "@/lib/plans";
import connectDB from "@/lib/db";
import { logger } from "@/lib/logger";
import { accountOnboarded } from "@/lib/onboarding";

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

    // Project only what this route returns (and $slice activity server-side
    // instead of fetching the whole array — e.g. twoFactorSecret — just to
    // throw it away in JS).
    const user = await User.findOne({ userId: decoded.sub })
      .select({
        userId: 1, name: 1, email: 1, plan: 1, provider: 1, passwordHash: 1,
        twoFactorEnabled: 1, twoFactorMethod: 1, usage: 1, connectedServices: 1, onboardedAt: 1, createdAt: 1,
        activity: { $slice: 10 },
      })
      .lean();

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
      activity: (user as any).activity ?? [],
      connectedServices: (user as any).connectedServices,
      onboarded: accountOnboarded(user as { onboardedAt?: Date | null; createdAt?: Date }),
    });
  } catch (err) {
    logger.error({ err, route: "/api/user/me" }, "Unexpected error");

    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}
