import { NextRequest, NextResponse } from "next/server";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";
import { later } from "@/lib/analytics/later";
import { parseSourceCookie, recordSignup } from "@/lib/analytics/accounts";

import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function firebaseAdminAuth() {
  if (!getApps().length) {
    const privateKey = process.env.FIREBASE_PRIVATE_KEY
      ?.replace(/^"|"$/g, "")
      ?.replace(/\\n/g, "\n");
    if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_CLIENT_EMAIL || !privateKey) {
      throw new Error("Firebase Admin credentials are not configured.");
    }
    initializeApp({ credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }) });
  }
  return getAuth();
}

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/auth/google" }, "Google OAuth login started");

    const body = await req.json().catch(() => null);

    if (typeof body?.idToken !== "string" || !body.idToken) {
      logger.warn("Missing Firebase ID token");

      return NextResponse.json(
        { error: "No token" },
        { status: 400 }
      );
    }

    logger.debug("Firebase ID token received");

    const decoded = await firebaseAdminAuth().verifyIdToken(body.idToken);

    if (!decoded.email) {
      logger.warn({ uid: decoded.uid }, "Google token missing email");

      return NextResponse.json(
        { error: "No email on token" },
        { status: 400 }
      );
    }

    // findOrCreateOAuthUser links to any existing account with this email —
    // without this check, an unverified email on the Firebase project (e.g.
    // an email/password sign-up nobody confirmed) could log straight into
    // someone else's existing password-protected account.
    if (!decoded.email_verified || decoded.firebase.sign_in_provider !== "google.com") {
      logger.warn({ uid: decoded.uid, email: decoded.email }, "Google token email not verified");

      return NextResponse.json(
        { error: "Email is not verified with this provider." },
        { status: 400 }
      );
    }

    logger.info(
      {
        provider: "google",
        uid: decoded.uid,
        email: decoded.email,
      },
      "Firebase token verified"
    );

    const user = await findOrCreateOAuthUser({
      email: decoded.email,
      name: decoded.name ?? decoded.email,
      provider: "google",
      providerId: decoded.uid,
    });

    logger.info(
      { userId: user.id, email: user.email },
      "OAuth user resolved (find or create)"
    );

    const tokens = await signTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
    });

    logger.debug({ userId: user.id }, "JWT tokens issued");

    const res = NextResponse.json({ accessToken: tokens.accessToken, expiresAt: tokens.expiresAt });

    setRefreshCookie(res, tokens.refreshToken);
    if (user.created) later(() => recordSignup({ userId: user.id, email: user.email, method: "google", source: parseSourceCookie(req.cookies.get("dlway_src")?.value) }));

    logger.info(
      {
        userId: user.id,
        durationMs: Date.now() - start,
        redirect: "/studio",
      },
      "Google OAuth login completed"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/google" },
      "Google OAuth login failed"
    );

    return NextResponse.json({ error: "Google sign-in failed. Please try again or use email sign-in." }, { status: 500 });
  }
}
