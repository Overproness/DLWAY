/**
 * app/api/auth/refresh/route.ts
 *
 * POST /api/auth/refresh
 * No body — reads the httpOnly refresh-token cookie automatically.
 *
 * - Verifies the refresh token JWT
 * - Checks it hasn't been invalidated (rotation list)
 * - Issues a new access token + rotated refresh token
 */

import { NextRequest, NextResponse } from "next/server";
import {
  verifyRefreshToken,
  signTokens,
  setRefreshCookie,
  isRefreshTokenValid,
  findUserById,
  deleteRefreshToken
} from "@/app/api/auth/_lib";

const COOKIE = "dlway_refresh";

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(COOKIE)?.value;
    console.log("Refresh token from cookie:", token ? "present" : "missing");

    if (!token) {
      return NextResponse.json({ error: "No refresh token." }, { status: 401 });
    }

    const payload = await verifyRefreshToken(token);
    console.log("verifyRefreshToken payload:", payload);

    if (!payload) {
      return NextResponse.json({ error: "Invalid or expired refresh token." }, { status: 401 });
    }

    if (!isRefreshTokenValid(token)) {
      return NextResponse.json({ error: "Refresh token already used." }, { status: 401 });
    }

    const user = await findUserById(payload.sub);
    if (!user) {
      return NextResponse.json({ error: "User not found." }, { status: 401 });
    }

    await deleteRefreshToken(token);
    const { accessToken, refreshToken, expiresAt } = await signTokens({
      sub: user.id,
      email: user.email,
      name: user.name,
    });

    const res = NextResponse.json({ accessToken, expiresAt });
    setRefreshCookie(res, refreshToken);
    return res;

  } catch (err) {
    console.error("refresh error:", err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}