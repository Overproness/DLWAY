import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";

export async function GET() {
  try {
    logger.info(
      { provider: "github", route: "/api/auth/github" },
      "OAuth redirect initiated",
    );

    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID!,
      redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      scope: "user:email",
    });

    const url = `https://github.com/login/oauth/authorize?${params}`;

    logger.debug(
      {
        redirect_uri: `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/callback/github`,
      },
      "Redirecting to GitHub OAuth",
    );

    return NextResponse.redirect(url);
  } catch (err) {
    logger.error({ err, route: "/api/auth/github" }, "OAuth redirect failed");

    return NextResponse.json(
      { error: "OAuth initialization failed" },
      { status: 500 },
    );
  }
}
