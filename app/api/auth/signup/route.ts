import { NextRequest, NextResponse } from "next/server";
import {
  hashPassword,
  signTokens,
  setRefreshCookie,
  validateSignUpBody,
  createUser,
  findUserByEmail
} from "@/app/api/auth/_lib";
import { logger } from "@/lib/logger";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { later } from "@/lib/analytics/later";
import { parseSourceCookie, recordSignup } from "@/lib/analytics/accounts";

export async function POST(req: NextRequest) {
  const start = Date.now();

  try {
    logger.info({ route: "/api/auth/signup" }, "Signup request received");

    if (!rateLimit(`signup:ip:${clientIp(req)}`, 10, 60_000)) {
      logger.warn("Signup rate limit exceeded");
      return NextResponse.json(
        { error: "Too many signup attempts. Please try again in a minute." },
        { status: 429 }
      );
    }

    // 1. Parse + validate body
    const body = await req.json().catch(() => null);

    const validation = validateSignUpBody(body);
    if (!validation.ok) {
      logger.warn(
        { error: validation.error },
        "Signup validation failed"
      );

      return NextResponse.json(
        { error: validation.error },
        { status: 400 }
      );
    }

    const { name, email, password } = validation.data;

    logger.info({ email }, "Signup payload validated");

    // 2. Duplicate check
    const existing = await findUserByEmail(email);

    if (existing) {
      logger.warn({ email }, "Signup blocked - email already exists");

      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    logger.info({ email }, "Email is available");

    // 3. Hash password
    const passwordHash = await hashPassword(password);
    logger.debug({ email }, "Password hashed");

    // 4. Persist user
    const id = crypto.randomUUID();

    await createUser({
      id,
      name,
      email,
      passwordHash,
    });

    logger.info(
      { userId: id, email },
      "User created successfully"
    );

    // 5. Issue tokens
    const { accessToken, refreshToken, expiresAt } =
      await signTokens({
        sub: id,
        email,
        name,
      });

    logger.debug({ userId: id }, "Tokens generated");

    // 6. Set cookie
    const res = NextResponse.json(
      { accessToken, expiresAt },
      { status: 201 }
    );

    setRefreshCookie(res, refreshToken);
    later(() => recordSignup({ userId: id, email, method: "email", source: parseSourceCookie(req.cookies.get("dlway_src")?.value) }));

    logger.info(
      {
        userId: id,
        durationMs: Date.now() - start,
      },
      "Signup completed"
    );

    return res;
  } catch (err) {
    logger.error(
      { err, route: "/api/auth/signup" },
      "Unexpected signup error"
    );

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}