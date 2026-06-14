    /**
 * app/api/auth/signup/route.ts
 *
 * POST /api/auth/signup
 * Body: { name, email, password }
 *
 * - Validates input
 * - Checks for duplicate email
 * - Hashes password with bcrypt
 * - Issues access token (JWT, 15 min) + refresh token (JWT, 7 days, httpOnly cookie)
 *
 * Storage: uses a simple in-memory Map for now — swap `userDb` and
 * `refreshTokenDb` for your real database (Prisma, Drizzle, etc.).
 */

import { NextRequest, NextResponse } from "next/server";
import {
  hashPassword,
  signTokens,
  setRefreshCookie,
  validateSignUpBody,
  createUser,
  findUserByEmail
} from "@/app/api/auth/_lib";

export async function POST(req: NextRequest) {
  // 1. Parse + validate body
  const body = await req.json().catch(() => null);
  const validation = validateSignUpBody(body);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const { name, email, password } = validation.data;

  // 2. Duplicate check
  const existing = await findUserByEmail(email);
  if (existing) {
    return NextResponse.json(
      { error: "An account with this email already exists." },
      { status: 409 }
    );
  }

  // 3. Hash password
  const passwordHash = await hashPassword(password);

  // 4. Persist user (replace with your DB call)
  const id = crypto.randomUUID();
  const user = await createUser({ name, email, passwordHash });

  // 5. Issue tokens
  const { accessToken, refreshToken, expiresAt } = await signTokens({
    sub: id,
    email,
    name,
  });

  // 6. Set refresh token as httpOnly cookie + return access token
  const res = NextResponse.json({ accessToken, expiresAt }, { status: 201 });
  setRefreshCookie(res, refreshToken);
  return res;
}