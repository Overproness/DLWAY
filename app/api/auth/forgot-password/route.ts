import { NextRequest, NextResponse } from "next/server";
import { findUserByEmail, createPasswordResetToken } from "@/lib/db-helpers";
import { sendPasswordResetEmail } from "@/lib/email";
import { logger } from "@/lib/logger";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/forgot-password" }, "Password reset request");

    const { email } = await req.json().catch(() => ({}));

    if (!email || typeof email !== "string") {
      return NextResponse.json(
        { error: "Email is required." },
        { status: 400 },
      );
    }

    // Always return success to prevent email enumeration
    const user = await findUserByEmail(email);

    if (user) {
      const token = await createPasswordResetToken(user.id);
      const resetUrl = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
      await sendPasswordResetEmail(email, resetUrl);

      logger.info({ email }, "Password reset email sent");
    } else {
      logger.info({ email }, "Password reset requested for unknown email (silently ignored)");
    }

    return NextResponse.json({
      ok: true,
      message: "If an account exists with that email, a reset link has been sent.",
    });
  } catch (err) {
    logger.error({ err, route: "/api/auth/forgot-password" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
