/**
 * lib/2fa.ts
 *
 * TOTP (Time-based One-Time Password) utilities using otplib v13.
 * Used for authenticator-app 2FA setup and verification.
 */

import { generateSecret, generateURI, verifySync } from "otplib";
import * as qrcode from "qrcode";

// ─── Config ─────────────────────────────────────────────────────────────────────

const APP_NAME = "DLWAY";

// ─── Public API ─────────────────────────────────────────────────────────────────

/** Generate a secret key and a QR code data URL for an authenticator app. */
export async function generateTwoFactorSecret(
  email: string,
): Promise<{ secret: string; qrCodeUrl: string }> {
  const secret = generateSecret();
  const otpauth = generateURI({
    issuer: APP_NAME,
    label: email,
    secret,
  });
  const qrCodeUrl = await qrcode.toDataURL(otpauth);
  return { secret, qrCodeUrl };
}

/** Verify a TOTP code against a secret. */
export function verifyTotp(code: string, secret: string): boolean {
  try {
    const result = verifySync({ token: code, secret });
    return result.valid;
  } catch {
    return false;
  }
}

/** Generate a 6-digit email verification code. */
export function generateEmailCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

/** Generate recovery codes (8 codes, 10 chars each, alphanumeric). */
export function generateRecoveryCodes(count = 8): string[] {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I,L,O,0,1 (ambiguous)
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    let code = "";
    for (let j = 0; j < 10; j++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    codes.push(code);
  }
  return codes;
}
