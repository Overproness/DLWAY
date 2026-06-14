/**
 * app/api/auth/login/route.ts
 *
 * POST /api/auth/login
 * Body: { email, password }
 *
 * - Looks up user by email
 * - Verifies bcrypt hash
 * - Issues fresh access + refresh tokens
 */

import { NextRequest, NextResponse } from "next/server";
import {
  verifyPassword,
  signTokens,
  setRefreshCookie,
  findUserByEmail,
} from "../_lib";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);

  const email = body?.email?.toString().trim();
  const password = body?.password?.toString();

  if (!email || !password) {
    return NextResponse.json(
      { error: "Email and password are required." },
      { status: 400 }
    );
  }

  // Find user (replace with your DB query)
  const user = await findUserByEmail(email);


  // Use the same error message for "not found" and "wrong password"
  // to avoid leaking which emails are registered.
  const INVALID = "Invalid email or password.";



  if (!user) {
    return NextResponse.json({ error: INVALID }, { status: 401 });
  }

  // After finding the user, add this check:
  if (!user.passwordHash) {
    // This account was created via OAuth — no password set
    return NextResponse.json({ error: INVALID }, { status: 401 });
  }


  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return NextResponse.json({ error: INVALID }, { status: 401 });
  }

  // Issue tokens
  const { accessToken, refreshToken, expiresAt } = await signTokens({
    sub: user.id,
    email: user.email,
    name: user.name,
  });

  const res = NextResponse.json({ accessToken, expiresAt });
  setRefreshCookie(res, refreshToken);
  return res;
}