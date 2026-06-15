// app/api/auth/google/route.ts
import { NextRequest, NextResponse } from "next/server";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

if (!getApps().length) {
  const privateKey = process.env.FIREBASE_PRIVATE_KEY
    ?.replace(/^"|"$/g, "")
    ?.replace(/\\n/g, "\n");

  if (!process.env.FIREBASE_PROJECT_ID)   throw new Error("Missing FIREBASE_PROJECT_ID");
  if (!process.env.FIREBASE_CLIENT_EMAIL) throw new Error("Missing FIREBASE_CLIENT_EMAIL");
  if (!privateKey)                        throw new Error("Missing FIREBASE_PRIVATE_KEY");

  initializeApp({
    credential: cert({
      projectId:   process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey,
    }),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body?.idToken) {
      return NextResponse.json({ error: "No token" }, { status: 400 });
    }

    const decoded = await getAuth().verifyIdToken(body.idToken);
    if (!decoded.email) {
      return NextResponse.json({ error: "No email on token" }, { status: 400 });
    }

    const user = await findOrCreateOAuthUser({
      email:      decoded.email,
      name:       decoded.name ?? decoded.email,
      provider:   "google",
      providerId: decoded.uid,
    });

    const tokens = await signTokens({ sub: user.id, email: user.email, name: user.name });
    
    // Redirect to studio instead of returning JSON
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
    return res;

  } catch (err) {
    console.error("Google auth error:", err instanceof Error ? err.message : err);
    const res = NextResponse.redirect(
      new URL("/login?error=auth_failed", process.env.NEXT_PUBLIC_APP_URL)
    );
    return res;
  }
}