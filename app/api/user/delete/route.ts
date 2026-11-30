import { NextRequest, NextResponse } from "next/server";
import { clearRefreshCookie, verifyAccessToken, verifyPassword } from "@/app/api/auth/_lib";
import { checkDeletion, defaultAccountStores, deleteAccountData, type DeletableUser } from "@/lib/account/deleteAccount";
import connectDB from "@/lib/db";
import { firebaseAdminAuth, firebaseAdminConfigured } from "@/lib/firebase-admin";
import { logger } from "@/lib/logger";
import { User } from "@/lib/models";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/** Deletes the signed-in account and everything the server keeps under it (lib/account/deleteAccount.ts). The person confirms with their
 *  email address, and their password when the account has one. */
export async function POST(req: NextRequest) {
  try {
    if (!rateLimit(`account-delete:ip:${clientIp(req)}`, 5, 10 * 60_000)) {
      return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
    }
    const header = req.headers.get("authorization");
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    const claims = token ? await verifyAccessToken(token) : null;
    if (!claims?.sub) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    await connectDB();
    const user = (await User.findOne({ userId: claims.sub })
      .select({ userId: 1, email: 1, passwordHash: 1, provider: 1, providerId: 1, subscriptionStatus: 1 })
      .lean()) as DeletableUser | null;
    if (!user) return NextResponse.json({ error: "This account no longer exists." }, { status: 404 });

    const body = (await req.json().catch(() => ({}))) as { confirm?: unknown; password?: unknown };
    const { AiMembership } = await import("@/lib/ai/server-models");
    const ownsOrganization = !!(await AiMembership.exists({ userId: user.userId, role: "owner" }));
    const check = checkDeletion(user, body, ownsOrganization);
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });
    if (user.passwordHash && !(await verifyPassword(String(body.password), user.passwordHash))) {
      return NextResponse.json({ error: "That password is not right." }, { status: 403 });
    }

    const { failed } = await deleteAccountData(user.userId, await defaultAccountStores(user.userId));
    if (failed.length > 0) {
      logger.error({ userId: user.userId, failed }, "account deletion did not finish");
      return NextResponse.json({ error: "Not everything could be deleted just now, so your account is still there. Please try again in a few minutes, or write to support@dlway.org." }, { status: 503 });
    }

    // Google keeps a record that this Google account signed in to DLWAY's Firebase project; remove it too, when we can.
    if (user.provider === "google" && user.providerId && firebaseAdminConfigured()) {
      await firebaseAdminAuth()
        .deleteUser(user.providerId)
        .catch((err: unknown) => logger.warn({ userId: user.userId, err: err instanceof Error ? err.message : String(err) }, "account deleted, but its Firebase sign-in record was not"));
    }

    logger.info({ userId: user.userId }, "account deleted");
    const res = NextResponse.json({ ok: true });
    clearRefreshCookie(res);
    res.cookies.set("dlway_access", "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
    return res;
  } catch (err) {
    logger.error({ err, route: "/api/user/delete" }, "Unexpected error");
    return NextResponse.json({ error: "Something went wrong on our side. Your account has not been deleted." }, { status: 500 });
  }
}
