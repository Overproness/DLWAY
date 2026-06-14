/**
 * app/api/auth/logout/route.ts
 *
 * POST /api/auth/logout
 *
 * - Invalidates the refresh token so it can't be reused
 * - Clears the httpOnly cookie
 */

import { NextRequest, NextResponse } from "next/server";
import { deleteRefreshToken } from "@/app/api/auth/_lib";

const COOKIE = "dlway_refresh";

export async function POST(req: NextRequest) {
  const token = req.cookies.get(COOKIE)?.value;

  if (token) {
    await deleteRefreshToken(token);
  }

  const res = NextResponse.json({ ok: true });

  // Clear the cookie by setting it to expire in the past
  res.cookies.set(COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  return res;
}