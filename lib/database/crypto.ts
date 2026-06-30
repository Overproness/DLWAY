import crypto from "crypto";
import type { DatabaseConnectionSecret, EncryptedSecretPayload } from "./types";

const CURRENT_KEY_VERSION = 1;
const ALG = "aes-256-gcm" as const;

function decodeKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (/^[a-f0-9]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  try {
    const base64 = Buffer.from(trimmed, "base64");
    if (base64.length === 32) return base64;
  } catch {}
  const utf8 = Buffer.from(trimmed, "utf8");
  if (utf8.length === 32) return utf8;
  throw new Error(
    "DB_CONNECTION_ENCRYPTION_KEY must be 32 bytes, base64, or 64 hex characters.",
  );
}

function getEncryptionKey(): Buffer {
  const configured = process.env.DB_CONNECTION_ENCRYPTION_KEY;
  if (!configured) {
    throw new Error("Missing env var: DB_CONNECTION_ENCRYPTION_KEY");
  }
  return decodeKey(configured);
}

export function encryptDatabaseSecrets(
  secrets: DatabaseConnectionSecret,
): EncryptedSecretPayload {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, key, iv);
  const plaintext = Buffer.from(JSON.stringify(secrets || {}), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    alg: ALG,
    keyVersion: CURRENT_KEY_VERSION,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

export function decryptDatabaseSecrets(
  payload: EncryptedSecretPayload,
): DatabaseConnectionSecret {
  if (payload.alg !== ALG) throw new Error(`Unsupported secret algorithm: ${payload.alg}`);
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    ALG,
    key,
    Buffer.from(payload.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
  return JSON.parse(plaintext) as DatabaseConnectionSecret;
}

export function redactSecretText(value: unknown): string {
  if (!value) return "";
  const text = String(value);
  if (text.length <= 4) return "****";
  return `${text.slice(0, 2)}****${text.slice(-2)}`;
}

export function redactErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/password=([^\s&;]+)/gi, "password=****")
    .replace(/pwd=([^\s&;]+)/gi, "pwd=****")
    .replace(/mongodb(\+srv)?:\/\/([^:]+):([^@]+)@/gi, "mongodb$1://$2:****@")
    .slice(0, 500);
}
