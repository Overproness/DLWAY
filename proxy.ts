import { NextRequest, NextResponse } from "next/server";

const PROTECTED = ["/studio"];
const AUTH_ROUTES = ["/login", "/signup"];

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasRefreshToken = req.cookies.has("dlway_refresh");

  if (AUTH_ROUTES.some((r) => pathname.startsWith(r))) {
    if (hasRefreshToken) {
      return NextResponse.redirect(new URL("/studio", req.url));
    }
  }

  if (PROTECTED.some((r) => pathname.startsWith(r))) {
    if (!hasRefreshToken) {
      return NextResponse.redirect(new URL("/login", req.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/studio/:path*", "/login", "/signup"],
};