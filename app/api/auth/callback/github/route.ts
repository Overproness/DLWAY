import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";
import { later } from "@/lib/analytics/later";
import { parseSourceCookie, recordSignup } from "@/lib/analytics/accounts";
import { GITHUB_OAUTH_STATE_COOKIE } from "../../githubState";

function clearStateCookie(res: NextResponse) {
  res.cookies.set(GITHUB_OAUTH_STATE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export async function GET(req: NextRequest) {
  const start = Date.now();
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const expectedState = req.cookies.get(GITHUB_OAUTH_STATE_COOKIE)?.value;

  try {
    logger.info({ route: "/api/auth/callback/github" }, "GitHub OAuth callback received");

    if (!expectedState || !state || !safeEqual(state, expectedState)) {
      logger.warn("GitHub OAuth state mismatch, possible CSRF, rejecting callback");
      const res = NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_state_mismatch`
      );
      clearStateCookie(res);
      return res;
    }

    if (!code) {
      logger.warn("Missing OAuth code in callback");

      const res = NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=no_code`
      );
      clearStateCookie(res);
      return res;
    }

    logger.debug("OAuth code received, exchanging token");

    // 1. Exchange code for access token
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenData?.access_token) {
      logger.error({ tokenData }, "GitHub did not return access token");

      throw new Error("No access token");
    }

    logger.info("GitHub access token received");

    // 2. Fetch GitHub profile
    const [profileRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      }),
      fetch("https://api.github.com/user/emails", {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
        },
      }),
    ]);

    const profile = await profileRes.json();
    const emails = await emailsRes.json();

    logger.info(
      {
        githubId: profile.id,
        login: profile.login,
      },
      "GitHub profile fetched"
    );

    const primaryEmail = emails.find(
      (e: any) => e.primary && e.verified
    )?.email;

    if (!primaryEmail) {
      logger.warn({ githubId: profile.id }, "No verified email found");

      throw new Error("No verified email from GitHub");
    }

    logger.info(
      { email: primaryEmail },
      "Primary email resolved"
    );

    // 3. Find or create user
    const user = await findOrCreateOAuthUser({
      email: primaryEmail,
      name: profile.name || profile.login,
      provider: "github",
      providerId: String(profile.id),
    });

    logger.info(
      { userId: user.id, email: user.email },
      "OAuth user resolved"
    );

    // 4. Issue tokens
    const tokens = await signTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
    });

    logger.debug({ userId: user.id }, "JWT tokens issued");

    const res = NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/studio`
    );

    setRefreshCookie(res, tokens.refreshToken);

    res.cookies.set("dlway_access", tokens.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 15 * 60,
    });

    clearStateCookie(res);
    if (user.created) later(() => recordSignup({ userId: user.id, email: user.email, method: "github", source: parseSourceCookie(req.cookies.get("dlway_src")?.value) }));

    logger.info(
      {
        userId: user.id,
        durationMs: Date.now() - start,
        provider: "github",
      },
      "GitHub OAuth login completed"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/callback/github" },
      "GitHub OAuth callback failed"
    );

    const res = NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_failed`
    );
    clearStateCookie(res);
    return res;
  }
}