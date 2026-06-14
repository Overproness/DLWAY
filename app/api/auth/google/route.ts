// app/api/auth/google/route.ts
import { NextRequest, NextResponse } from "next/server";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// Init Firebase Admin (server-side verification)
if (!getApps().length) {
  initializeApp({
    credential: cert({
      projectId:      process.env.FIREBASE_PROJECT_ID,
      clientEmail:    process.env.FIREBASE_CLIENT_EMAIL,
      privateKey:     process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    }),
  });
}

export async function POST(req: NextRequest) {
  try {
    const { idToken } = await req.json();
    if (!idToken) return NextResponse.json({ error: "No token" }, { status: 400 });

    // Verify the Firebase token server-side
    const decoded = await getAuth().verifyIdToken(idToken);

    const user = await findOrCreateOAuthUser({
      email:      decoded.email!,
      name:       decoded.name ?? decoded.email!,
      provider:   "google",
      providerId: decoded.uid,
    });

    const tokens = await signTokens({ sub: user.id, email: user.email, name: user.name });
    const res = NextResponse.json({ accessToken: tokens.accessToken, expiresAt: tokens.expiresAt });
    setRefreshCookie(res, tokens.refreshToken);
    return res;

  } catch (err) {
    console.error("Google auth error:", err);
    return NextResponse.json({ error: "Authentication failed" }, { status: 401 });
  }
}