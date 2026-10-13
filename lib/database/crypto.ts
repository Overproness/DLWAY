import type { DatabaseConnectionSecret, EncryptedSecretPayload } from "./types";
import { decodeSymmetricKey, encryptString, decryptString, missingKeyError } from "@/lib/crypto/secretBox";

const CURRENT_KEY_VERSION = 1;
const ALG = "aes-256-gcm" as const;
const ENV_VAR = "DB_CONNECTION_ENCRYPTION_KEY";

function getEncryptionKey(): Buffer {
  const configured = process.env[ENV_VAR];
  if (!configured) throw missingKeyError(ENV_VAR);
  return decodeSymmetricKey(configured, ENV_VAR);
}

export function encryptDatabaseSecrets(
  secrets: DatabaseConnectionSecret,
): EncryptedSecretPayload {
  const key = getEncryptionKey();
  const payload = encryptString(JSON.stringify(secrets || {}), key);
  return { ...payload, alg: ALG, keyVersion: CURRENT_KEY_VERSION };
}

export function decryptDatabaseSecrets(
  payload: EncryptedSecretPayload,
): DatabaseConnectionSecret {
  const key = getEncryptionKey();
  const plaintext = decryptString(payload, key);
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
