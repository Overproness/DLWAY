import { NextRequest, NextResponse } from "next/server";
import { findUserByEmail, createUser, signTokens, setRefreshCookie } from "@/app/api/auth/_lib";
import {findOrCreateOAuthUser} from "@/lib/db-helpers";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  if (!code) return NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/login?error=no_code`);

  try {
    // 1. Exchange code for access token
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id:     process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri:  `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      }),
    });
    const { access_token } = await tokenRes.json();
    if (!access_token) throw new Error("No access token");

    // 2. Fetch GitHub profile
    const [profileRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${access_token}` },
      }),
      fetch("https://api.github.com/user/emails", {
        headers: { Authorization: `Bearer ${access_token}` },
      }),
    ]);
    const profile = await profileRes.json();
    const emails: { email: string; primary: boolean; verified: boolean }[] = await emailsRes.json();
    const primaryEmail = emails.find(e => e.primary && e.verified)?.email;
    if (!primaryEmail) throw new Error("No verified email from GitHub");

    // 3. Find or create user
    const user = await findOrCreateOAuthUser({
      email:      primaryEmail,
      name:       profile.name || profile.login,
      provider:   "github",
      providerId: String(profile.id),
    });

    // 4. Issue tokens (same as email login)
    const tokens = await signTokens({ sub: user.id, email: user.email, name: user.name });
    const res = NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard`);
    setRefreshCookie(res, tokens.refreshToken);
    res.cookies.set("dlway_access", tokens.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 15 * 60,
    });
    return res;

  } catch (err) {
    console.error("GitHub OAuth error:", err);
    return NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_failed`);
  }
}