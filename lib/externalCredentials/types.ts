import type { EncryptedPayload } from "@/lib/crypto/secretBox";

/**
 * Third-party services DLWAY can hold a per-user credential for, beyond the
 * many-per-user live database connections (lib/database/). Kaggle accepts
 * Bearer tokens or legacy HTTP Basic auth (username + API key),
 * including search; Hugging Face's public model search needs no auth at all,
 * so its credential is entirely optional (only needed for gated models).
 */
export type ExternalCredentialService = "kaggle" | "huggingface";

export interface ExternalCredentialInput {
  /** Kaggle legacy keys: account username. Token credentials: optional. */
  username?: string;
  /** Kaggle: API token or legacy key. Hugging Face: access token. */
  secret: string;
}

export interface ExternalCredentialPublic {
  service: ExternalCredentialService;
  username: string | null;
  hasCredential: boolean;
  lastTestedAt: string | null;
  lastTestStatus: "ok" | "failed" | null;
  lastTestMessage: string | null;
  updatedAt: string;
}

export interface LoadedExternalCredential {
  service: ExternalCredentialService;
  username: string | null;
  secret: string;
}

export interface EncryptedExternalSecretPayload extends EncryptedPayload {
  keyVersion: number;
}
