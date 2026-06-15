import { NextRequest, NextResponse } from "next/server";
import { signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import { findOrCreateOAuthUser } from "@/lib/db-helpers";
import { logger } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const start = Date.now();
  const code = req.nextUrl.searchParams.get("code");

  try {
    logger.info({ route: "/api/auth/callback/github" }, "GitHub OAuth callback received");

    if (!code) {
      logger.warn("Missing OAuth code in callback");

      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=no_code`
      );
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

    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_failed`
    );
  }
}