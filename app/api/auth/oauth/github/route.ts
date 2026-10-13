import { NextResponse } from "next/server";
import crypto from "crypto";
import { logger } from "@/lib/logger";
import { GITHUB_OAUTH_STATE_COOKIE } from "../../githubState";

export async function GET() {
  try {
    logger.info(
      { provider: "github", route: "/api/auth/github" },
      "OAuth redirect initiated",
    );

    // CSRF protection for the OAuth flow: without a state param tied to the
    // browser that started the flow, an attacker can initiate their own
    // GitHub authorization, capture the resulting code, and hand it to a
    // victim (login CSRF) — the victim's session ends up authenticated as
    // the attacker's linked account. Random state in an httpOnly cookie,
    // checked against the callback's `state` query param, closes that.
    const state = crypto.randomBytes(24).toString("base64url");

    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID!,
      redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      scope: "user:email",
      state,
    });

    const url = `https://github.com/login/oauth/authorize?${params}`;

    logger.debug(
      {
        redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      },
      "Redirecting to GitHub OAuth",
    );

    const res = NextResponse.redirect(url);
    res.cookies.set(GITHUB_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 10 * 60,
    });
    return res;
  } catch (err) {
    logger.error({ err, route: "/api/auth/github" }, "OAuth redirect failed");

    return NextResponse.json(
      { error: "OAuth initialization failed" },
      { status: 500 },
    );
  }
}
