/**
 * lib/auth.ts
 * Custom JWT auth — no third-party auth provider.
 * Signs/verifies tokens entirely in your API routes.
 *
 * Requires env vars:
 *   JWT_SECRET         – ≥32-char random string (sign/verify access tokens)
 *   JWT_REFRESH_SECRET – ≥32-char random string (sign/verify refresh tokens)
 *
 * Token strategy:
 *   Access token  – short-lived (15 min), stored in memory (account-store)
 *   Refresh token – long-lived (7 days), stored in httpOnly cookie
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export interface JWTPayload {
  sub: string;        // user id
  email: string;
  name: string;
  iat: number;        // issued at  (unix seconds)
  exp: number;        // expires at (unix seconds)
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;  // unix ms — when the access token expires
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

// ─── Helpers (browser-safe) ───────────────────────────────────────────────────

/** Decode the payload of a JWT without verifying the signature. */
export function decodeToken(token: string): JWTPayload | null {
  try {
    const [, payloadB64] = token.split(".");
    const base64 = payloadB64.replace(/-/g, "+").replace(/_/g, "/");
    let json: string;
    if (typeof atob === "function") {
      json = atob(base64);
    } else {
      json = Buffer.from(base64, "base64").toString("utf-8");
    }
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Return true if the token's exp is in the past (or within `bufferMs`). */
export function isTokenExpired(token: string, bufferMs = 30_000): boolean {
  const payload = decodeToken(token);
  if (!payload) return true;
  return payload.exp * 1000 - bufferMs < Date.now();
}

/** Extract the user object from an access token (no network needed). */
export function userFromToken(token: string): AuthUser | null {
  const payload = decodeToken(token);
  if (!payload) return null;
  return { id: payload.sub, email: payload.email, name: payload.name };
}

// ─── API wrappers (calls your Next.js route handlers) ────────────────────────

const API = "/api/auth";

async function post<T>(path: string, body: object): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",   // send/receive httpOnly cookies for refresh token
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "Request failed");
  return data as T;
}

/** Register a new user. Returns tokens on success. */
export async function signUp(
  name: string,
  email: string,
  password: string
): Promise<AuthTokens> {
  return post<AuthTokens>("/signup", { name, email, password });
}

/** Authenticate an existing user. Returns tokens on success. */
export async function signIn(
  email: string,
  password: string
): Promise<AuthTokens & { requiresTwoFactor?: boolean; twoFactorToken?: string; method?: string }> {
  return post<AuthTokens & { requiresTwoFactor?: boolean; twoFactorToken?: string; method?: string }>("/login", { email, password });
}

/** Submit a 2FA verification code. Returns tokens on success. */
export async function verifyTwoFactor(
  twoFactorToken: string,
  code: string
): Promise<AuthTokens> {
  return post<AuthTokens>("/2fa/verify", { twoFactorToken, code });
}

/** Request a password reset email. */
export async function forgotPassword(email: string): Promise<{ ok: boolean; message: string }> {
  return post("/forgot-password", { email });
}

/** Reset password with a token. */
export async function resetPassword(token: string, password: string): Promise<{ ok: boolean; message: string }> {
  return post("/reset-password", { token, password });
}

/**
 * Exchange the refresh token (sent automatically via cookie) for a fresh
 * access token. Call this when the access token is about to expire.
 */
export async function refreshAccessToken(): Promise<AuthTokens> {
  return post<AuthTokens>("/refresh", {});
}

/**
 * Invalidate the refresh token on the server and clear the httpOnly cookie.
 * Always resolves — swallow errors so UI never gets stuck.
 */
export async function signOut(): Promise<void> {
  try {
    await post("/logout", {});
  } catch {
    // best-effort — the store will clear local state regardless
  }
}