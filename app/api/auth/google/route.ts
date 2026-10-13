import { NextRequest, NextResponse } from "next/server";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";

import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

if (!getApps().length) {
  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ?.replace(/^"|"$/g, "")
    ?.replace(/\\n/g, "\n");

  if (!process.env.FIREBASE_PROJECT_ID)
    throw new Error("Missing FIREBASE_PROJECT_ID");

  if (!process.env.FIREBASE_CLIENT_EMAIL)
    throw new Error("Missing FIREBASE_CLIENT_EMAIL");

  if (!privateKey)
    throw new Error("Missing FIREBASE_PRIVATE_KEY");

  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
  });
}

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/auth/google" }, "Google OAuth login started");

    const body = await req.json().catch(() => null);

    if (!body?.idToken) {
      logger.warn("Missing Firebase ID token");

      return NextResponse.json(
        { error: "No token" },
        { status: 400 }
      );
    }

    logger.debug("Firebase ID token received");

    const decoded = await getAuth().verifyIdToken(body.idToken);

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
    if (!decoded.email_verified) {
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

    const res = NextResponse.redirect(
      new URL("/studio", process.env.NEXT_PUBLIC_APP_URL)
    );

    res.cookies.set("dlway_access", tokens.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 15 * 60,
    });

    setRefreshCookie(res, tokens.refreshToken);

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

    const res = NextResponse.redirect(
      new URL("/login?error=auth_failed", process.env.NEXT_PUBLIC_APP_URL)
    );

    return res;
  }
}