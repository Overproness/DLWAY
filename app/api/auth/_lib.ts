/**
 * app/api/auth/_lib.ts
 */

import { NextResponse } from "next/server";
// Native binding (libuv threadpool), not the pure-JS bcryptjs — bcryptjs's
// "async" hash/compare still runs bcrypt's actual work as synchronous JS in
// chunks on the main thread, so at SALT_ROUNDS=12 it was costing ~200-500ms
// of real event-loop-blocking CPU per login/signup request. The native
// binding hands that work to libuv's threadpool instead, and produces the
// same $2a$/$2b$ hash format, so existing stored hashes keep verifying
// without any migration.
import bcrypt from "bcrypt";
import {
  findUserByEmail, findUserByEmailForLogin, findUserById, createUser,
  saveRefreshToken, deleteRefreshToken, isRefreshTokenValid,
  getUserTwoFactorInfo, getTwoFactorSecret, setTwoFactorSecret,
  enableTwoFactor, disableTwoFactor,
} from "@/lib/db-helpers";

export { findUserByEmail, findUserByEmailForLogin, findUserById, createUser,
         saveRefreshToken, deleteRefreshToken, isRefreshTokenValid,
         getUserTwoFactorInfo, getTwoFactorSecret, setTwoFactorSecret,
         enableTwoFactor, disableTwoFactor };

// ─── Types ────────────────────────────────────────────────────────────────────

export interface StoredUser {
  id:           string;
  name:         string;
  email:        string;
  passwordHash: string | null;  // null for OAuth users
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

const ACCESS_TTL_S  = 15 * 60;
const REFRESH_TTL_S = 7 * 24 * 60 * 60;

function toArrayBuffer(encoded: Uint8Array): ArrayBuffer {
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength
  ) as ArrayBuffer;
}

function b64url(buf: ArrayBuffer): string {
  return Buffer.from(buf).toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlStr(str: string): string {
  return b64url(toArrayBuffer(new TextEncoder().encode(str)));
}

// HMAC key import is pure CPU (SHA-256 setup) with no dependency on request
// state, and every access/refresh-token sign or verify — i.e. every
// authenticated request — was re-importing it from scratch. The secret is a
// fixed env var for the process lifetime, so the derived CryptoKey can be
// cached and reused instead.
const keyCache = new Map<string, Promise<CryptoKey>>();

function importKey(secret: string): Promise<CryptoKey> {
  const cached = keyCache.get(secret);
  if (cached) return cached;
  const promise = crypto.subtle.importKey(
    "raw",
    toArrayBuffer(new TextEncoder().encode(secret)),  // ← fixed
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
  keyCache.set(secret, promise);
  promise.catch(() => keyCache.delete(secret));
  return promise;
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
    toArrayBuffer(new TextEncoder().encode(`${header}.${body}`)),  // ← fixed
  );
  return `${header}.${body}.${b64url(sig)}`;
}

async function verifyJwt(token: string, secret: string): Promise<Record<string, unknown> | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const [headerB64, bodyB64, sigB64] = parts;
    const key = await importKey(secret);

    const sigBytes = Buffer.from(sigB64.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    const message  = new TextEncoder().encode(`${headerB64}.${bodyB64}`);

    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      toArrayBuffer(sigBytes),   // ← fixed
      toArrayBuffer(message),    // ← fixed
    );

    if (!valid) return null;

    const bodyJson = Buffer.from(
      bodyB64.replace(/-/g, "+").replace(/_/g, "/"),
      "base64"
    ).toString("utf-8");

    const payload = JSON.parse(bodyJson);
    if (typeof payload.exp !== "number" || payload.exp <= Date.now() / 1000 || typeof payload.sub !== "string" || !payload.sub) return null;

    return payload;
  } catch {
    return null;
  }
}

/**
 * Verify a JWT and require its `typ` claim to match exactly. Access, refresh,
 * and 2FA-challenge tokens are all `{ sub }`-shaped and (access/challenge)
 * share JWT_SECRET, so without this check any one of them would verify
 * successfully wherever another is expected — e.g. a pre-2FA challenge token
 * would work as a full access token. `typ` is the only thing that tells them
 * apart.
 */
async function verifyTypedJwt(
  token: string,
  secret: string,
  expectedTyp: string,
): Promise<Record<string, unknown> | null> {
  const payload = await verifyJwt(token, secret);
  if (!payload || payload.typ !== expectedTyp) return null;
  return payload;
}

// ─── Token pair ───────────────────────────────────────────────────────────────

interface TokenClaims {
  sub:   string;
  email: string;
  name:  string;
}

export interface IssuedTokens {
  accessToken:  string;
  refreshToken: string;
  expiresAt:    number;
}

export async function signTokens(claims: TokenClaims): Promise<IssuedTokens> {
  const [accessToken, refreshToken] = await Promise.all([
    signJwt({ ...claims, typ: "access" },  requireEnv("JWT_SECRET"),         ACCESS_TTL_S),
    signJwt({ sub: claims.sub, typ: "refresh", jti: crypto.randomUUID() }, requireEnv("JWT_REFRESH_SECRET"), REFRESH_TTL_S),
  ]);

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
  const payload = await verifyTypedJwt(token, requireEnv("JWT_SECRET"), "access");
  if (!payload) return null;
  return payload as unknown as TokenClaims & { iat: number; exp: number };
}

export async function verifyRefreshToken(
  token: string,
): Promise<{ sub: string } | null> {
  const payload = await verifyTypedJwt(token, requireEnv("JWT_REFRESH_SECRET"), "refresh");
  if (!payload) return null;
  return payload as unknown as { sub: string };
}

// ─── Cookie helper ────────────────────────────────────────────────────────────

const COOKIE_NAME = "dlway_refresh";

export function setRefreshCookie(res: NextResponse, token: string): void {
  res.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure:   process.env.NODE_ENV === "production",
    sameSite: "lax",
    path:     "/",
    maxAge:   REFRESH_TTL_S,
  });
}

/**
 * Expire the refresh cookie. Used by logout, and by any route that finds the
 * cookie it was sent can never be exchanged again (bad signature, expired,
 * revoked or rotated away, or its user is gone).
 *
 * proxy.ts only checks that the cookie *exists* — it can't validate it — and
 * uses that to bounce /login and /signup to /studio. A dead cookie left in the
 * browser therefore locks the user out of signing in: every "Sign in" click is
 * redirected straight back to the studio, where the client (which does
 * validate) shows them as signed out. The attributes must match
 * setRefreshCookie's or the browser keeps the original.
 */
export function clearRefreshCookie(res: NextResponse): void {
  res.cookies.set(COOKIE_NAME, "", {
    httpOnly: true,
    secure:   process.env.NODE_ENV === "production",
    sameSite: "lax",
    path:     "/",
    maxAge:   0,
  });
}

// ─── 2FA Challenge token ───────────────────────────────────────────────────────

const TWO_FACTOR_CHALLENGE_TTL = 5 * 60; // 5 minutes

export async function signTwoFactorChallenge(sub: string): Promise<string> {
  return signJwt({ sub, typ: "2fa_challenge" }, requireEnv("JWT_SECRET"), TWO_FACTOR_CHALLENGE_TTL);
}

export async function verifyTwoFactorChallenge(
  token: string,
): Promise<{ sub: string } | null> {
  const payload = await verifyTypedJwt(token, requireEnv("JWT_SECRET"), "2fa_challenge");
  if (!payload) return null;
  return payload as unknown as { sub: string };
}

// ─── Validation ───────────────────────────────────────────────────────────────

interface SignUpBody {
  name:     string;
  email:    string;
  password: string;
}

type ValidationResult<T> =
  | { ok: true;  data:  T }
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