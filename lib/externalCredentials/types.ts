import type { EncryptedPayload } from "@/lib/crypto/secretBox";

/**
 * Third-party services DLWAY can hold a per-user credential for, beyond the
 * many-per-user live database connections (lib/database/). Kaggle requires
 * HTTP Basic auth (username + API key) on essentially every endpoint,
 * including search; Hugging Face's public model search needs no auth at all,
 * so its credential is entirely optional (only needed for gated models).
 */
export type ExternalCredentialService = "kaggle" | "huggingface";

export interface ExternalCredentialInput {
  /** Kaggle: account username. Hugging Face: unused (token-only). */
  username?: string;
  /** Kaggle: API key. Hugging Face: access token. */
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
