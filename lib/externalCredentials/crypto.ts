// lib/externalCredentials/crypto.ts
//
// AES-256-GCM at-rest encryption for optional, single-doc-per-user
// credentials (Kaggle username+key, Hugging Face token) — mirrors
// lib/database/crypto.ts's shape but keyed off its own env var so rotating
// one credential class's key doesn't force-invalidate the other.

import { decodeSymmetricKey, encryptString, decryptString, missingKeyError } from "@/lib/crypto/secretBox";
import type { EncryptedExternalSecretPayload, ExternalCredentialInput } from "./types";

const CURRENT_KEY_VERSION = 1;
const ALG = "aes-256-gcm" as const;
const ENV_VAR = "EXTERNAL_CREDENTIAL_ENCRYPTION_KEY";

function getEncryptionKey(): Buffer {
  const configured = process.env[ENV_VAR];
  if (!configured) throw missingKeyError(ENV_VAR);
  return decodeSymmetricKey(configured, ENV_VAR);
}

export function encryptExternalSecret(
  input: Pick<ExternalCredentialInput, "username" | "secret">,
): EncryptedExternalSecretPayload {
  const key = getEncryptionKey();
  const payload = encryptString(JSON.stringify(input), key);
  return { ...payload, alg: ALG, keyVersion: CURRENT_KEY_VERSION };
}

export function decryptExternalSecret(
  payload: EncryptedExternalSecretPayload,
): Pick<ExternalCredentialInput, "username" | "secret"> {
  const key = getEncryptionKey();
  const plaintext = decryptString(payload, key);
  return JSON.parse(plaintext) as Pick<ExternalCredentialInput, "username" | "secret">;
}

export function redactErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw
    .replace(/Basic [A-Za-z0-9+/=]+/g, "Basic ****")
    .replace(/Bearer [A-Za-z0-9._-]+/g, "Bearer ****")
    .slice(0, 500);
}
