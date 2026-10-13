import { NextRequest, NextResponse } from "next/server";
import { verifyAccessToken } from "@/app/api/auth/_lib";
import { connectOAuthService } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";

/**
 * Connects a third-party OAuth service to an already-authenticated account.
 * For Google: expects { provider: "google", idToken: "..." }
 * Firebase Admin SDK verifies the token before linking.
 */

import type { App } from "firebase-admin/app";

let _firebaseApp: App | null = null;

async function getAuth() {
  if (!_firebaseApp) {
    const { cert, getApps, initializeApp } = await import("firebase-admin/app");
    const { getAuth } = await import("firebase-admin/auth");
    const apps = getApps();
    const app: App =
      apps.length > 0
        ? apps[0]
        : initializeApp({
            credential: cert({
              projectId: process.env.FIREBASE_PROJECT_ID!,
              clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
              privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
            }),
          });
    _firebaseApp = app;
    return getAuth(app);
  }
  const { getAuth } = await import("firebase-admin/auth");
  return getAuth(_firebaseApp);
}

export async function POST(req: NextRequest) {
  try {
    logger.info({ route: "/api/auth/connect-service" }, "Connect service request");

    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;

    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const decoded = await verifyAccessToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { provider, idToken } = await req.json().catch(() => ({}));

    if (provider !== "google" || !idToken) {
      return NextResponse.json(
        { error: "Provider and idToken are required." },
        { status: 400 },
      );
    }

    try {
      const auth = await getAuth();
      const verified = await auth.verifyIdToken(idToken as string);
      const email = verified.email;

      if (!email) {
        return NextResponse.json(
          { error: "Could not verify Google identity." },
          { status: 400 },
        );
      }

      await connectOAuthService(decoded.sub, "google", { email });

      logger.info({ userId: decoded.sub, email }, "Google service connected");

      return NextResponse.json({ ok: true, email });
    } catch (verifyErr) {
      logger.error({ err: verifyErr }, "Google token verification failed");
      return NextResponse.json(
        { error: "Failed to verify Google token." },
        { status: 400 },
      );
    }
  } catch (err) {
    logger.error({ err, route: "/api/auth/connect-service" }, "Unexpected error");
    return NextResponse.json(
      { error: "Internal server error." },
      { status: 500 },
    );
  }
}
