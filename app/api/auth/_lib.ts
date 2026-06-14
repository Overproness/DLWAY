/**
 * app/api/auth/_lib.ts
 *
 * Internal helpers shared across all auth route handlers.
 * This file is NOT a route — the underscore prefix prevents Next.js from
 * treating it as a handler.
 */

import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import {
  findUserByEmail, findUserById, createUser,
  saveRefreshToken, deleteRefreshToken, isRefreshTokenValid,
} from "@/lib/db-helpers";

export { findUserByEmail, findUserById, createUser,
         saveRefreshToken, deleteRefreshToken, isRefreshTokenValid };

// ─── In-memory stores (replace with Prisma / Drizzle / etc.) ─────────────────

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
}

// ─── Environment ──────────────────────────────────────────────────────────────

function requireEnv(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`Missing env var: ${key}`);
  return v;
}

// ─── bcrypt ───────────────────────────────────────────────────────────────────

const SALT_ROUNDS = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// ─── JWT (Web Crypto) ─────────────────────────────────────────────────────────

const ACCESS_TTL_S  = 15 * 60;           // 15 minutes
const REFRESH_TTL_S = 7 * 24 * 60 * 60;  // 7 days

function b64url(buf: ArrayBuffer): string {
  return Buffer.from(buf).toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlStr(str: string): string {
  const encoded = new TextEncoder().encode(str);
  return b64url(encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength
  ) as ArrayBuffer);
}

async function importKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret).buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signJwt(payload: object, secret: string, ttlSeconds: number): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const header = b64urlStr(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body   = b64urlStr(JSON.stringify(fullPayload));
  const key    = await importKey(secret);
  const sig    = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${header}.${body}`).buffer as ArrayBuffer,
  );
  return `${header}.${body}.${b64url(sig)}`;
}

async function verifyJwt(token: string, secret: string): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) {
      console.error("❌ Invalid token parts:", parts.length);
      return null;
    }

    const [headerB64, bodyB64, sigB64] = parts;

    const key = await importKey(secret);

    const sigBytes = Buffer.from(
      sigB64.replace(/-/g, "+").replace(/_/g, "/"),
      "base64"
    );

    const message = new TextEncoder().encode(`${headerB64}.${bodyB64}`);

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength),
      message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength)
    );

    if (!valid) return null;

    const bodyJson = Buffer.from(bodyB64.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
    const payload = JSON.parse(bodyJson);
    if (payload.exp < Date.now() / 1000) {
      return null;
    }
    return payload;
  } catch (err) {
    return null;
  }
}

// ─── Token pair ───────────────────────────────────────────────────────────────

interface TokenClaims {
  sub: string;
  email: string;
  name: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // unix ms
}

export async function signTokens(claims: TokenClaims): Promise<IssuedTokens> {
  const [accessToken, refreshToken] = await Promise.all([
    signJwt(claims, requireEnv("JWT_SECRET"), ACCESS_TTL_S),
    signJwt({ sub: claims.sub }, requireEnv("JWT_REFRESH_SECRET"), REFRESH_TTL_S),
  ]);

  const refreshSecret = requireEnv("JWT_REFRESH_SECRET");

  await saveRefreshToken(refreshToken, claims.sub);

  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + ACCESS_TTL_S * 1000,
  };
}

export async function verifyAccessToken(
  token: string,
): Promise<(TokenClaims & { iat: number; exp: number }) | null> {
  const payload = await verifyJwt(token, requireEnv("JWT_SECRET"));
  if (!payload) return null;
  return payload as unknown as TokenClaims & { iat: number; exp: number };
}

export async function verifyRefreshToken(
  token: string,
): Promise<{ sub: string } | null> {
  const payload = await verifyJwt(token, requireEnv("JWT_REFRESH_SECRET"));
  if (!payload) return null;
  return payload as unknown as { sub: string };
}
// ─── Cookie helper ────────────────────────────────────────────────────────────

const COOKIE_NAME = "dlway_refresh";

export function setRefreshCookie(res: NextResponse, token: string): void {
  res.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: REFRESH_TTL_S,
  });
}

// ─── Validation ───────────────────────────────────────────────────────────────

interface SignUpBody {
  name: string;
  email: string;
  password: string;
}

type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };


  export function validateSignUpBody(body: unknown): ValidationResult<SignUpBody> {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Invalid request body." };
  }

  const { name, email, password } = body as Record<string, unknown>;

  if (typeof name !== "string" || name.trim().length < 2) {
    return { ok: false, error: "Name must be at least 2 characters." };
  }

  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "A valid email is required." };
  }

  if (typeof password !== "string" || password.length < 8) {
    return { ok: false, error: "Password must be at least 8 characters." };
  }

  return { ok: true, data: { name: name.trim(), email: email.trim(), password } };
}