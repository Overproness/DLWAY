// lib/crypto/secretBox.ts
//
// Generic AES-256-GCM string encryption, keyed by an env-var-supplied key.
// Extracted from lib/database/crypto.ts (which encrypts DB connection
// secrets) so other at-rest secrets — e.g. 2FA TOTP seeds — get the same
// treatment instead of being stored as plaintext strings.

import crypto from "crypto";

const ALG = "aes-256-gcm" as const;

export interface EncryptedPayload {
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ciphertext: string;
}

/** The error for a key that is not set. Says how to make one, because the person reading it is the one running the server. */
export function missingKeyError(envVarName: string): Error {
  return new Error(`Missing env var: ${envVarName}. Set it to 32 random bytes in .env.local (for example the output of "openssl rand -hex 32") and restart the server.`);
}

export function decodeSymmetricKey(raw: string, envVarName: string): Buffer {
  const trimmed = raw.trim();
  if (/^[a-f0-9]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  try {
    const base64 = Buffer.from(trimmed, "base64");
    if (base64.length === 32) return base64;
  } catch {}
  const utf8 = Buffer.from(trimmed, "utf8");
  if (utf8.length === 32) return utf8;
  throw new Error(`${envVarName} must be 32 bytes, base64, or 64 hex characters.`);
}

export function encryptString(plain: string, key: Buffer): EncryptedPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plain, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: ALG,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function decryptString(payload: EncryptedPayload, key: Buffer): string {
  if (payload.alg !== ALG) throw new Error(`Unsupported secret algorithm: ${payload.alg}`);
  const decipher = crypto.createDecipheriv(ALG, key, Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
