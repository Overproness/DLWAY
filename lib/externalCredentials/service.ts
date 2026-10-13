import connectDB from "@/lib/db";
import { ExternalServiceCredential } from "@/lib/models";
import type { IExternalServiceCredential } from "@/lib/models";
import { decryptExternalSecret, encryptExternalSecret } from "./crypto";
import type {
  ExternalCredentialInput,
  ExternalCredentialPublic,
  ExternalCredentialService,
  LoadedExternalCredential,
  EncryptedExternalSecretPayload,
} from "./types";

function publicCredential(
  doc: IExternalServiceCredential,
): ExternalCredentialPublic {
  return {
    service: doc.service,
    // The plaintext username never round-trips to the client outside of this
    // summary — it's non-secret (Kaggle usernames are public), unlike the API
    // key/token, which stays server-side.
    username: decryptExternalSecret(
      doc.encryptedSecret as EncryptedExternalSecretPayload,
    ).username ?? null,
    hasCredential: true,
    lastTestedAt: doc.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: doc.lastTestStatus ?? null,
    lastTestMessage: doc.lastTestMessage ?? null,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function getCredentialForUser(
  userId: string,
  service: ExternalCredentialService,
): Promise<ExternalCredentialPublic | null> {
  await connectDB();
  const doc = (await ExternalServiceCredential.findOne({
    userId,
    service,
  })) as IExternalServiceCredential | null;
  if (!doc) return null;
  return publicCredential(doc);
}

export async function upsertCredentialForUser(
  userId: string,
  service: ExternalCredentialService,
  input: ExternalCredentialInput,
): Promise<ExternalCredentialPublic> {
  await connectDB();
  const encryptedSecret = encryptExternalSecret(input);
  const doc = (await ExternalServiceCredential.findOneAndUpdate(
    { userId, service },
    {
      $set: {
        encryptedSecret,
        lastTestedAt: null,
        lastTestStatus: null,
        lastTestMessage: null,
      },
    },
    { new: true, upsert: true },
  )) as IExternalServiceCredential;
  return publicCredential(doc);
}

export async function deleteCredentialForUser(
  userId: string,
  service: ExternalCredentialService,
): Promise<boolean> {
  await connectDB();
  const result = await ExternalServiceCredential.deleteOne({ userId, service });
  return result.deletedCount === 1;
}

/** The only place a credential's secret is decrypted — server-side use only, never returned to a client. */
export async function loadCredentialForUse(
  userId: string,
  service: ExternalCredentialService,
): Promise<LoadedExternalCredential | null> {
  await connectDB();
  const doc = (await ExternalServiceCredential.findOne({
    userId,
    service,
  })) as IExternalServiceCredential | null;
  if (!doc) return null;
  const decrypted = decryptExternalSecret(
    doc.encryptedSecret as EncryptedExternalSecretPayload,
  );
  return {
    service,
    username: decrypted.username ?? null,
    secret: decrypted.secret,
  };
}

export async function saveCredentialTestResult(
  userId: string,
  service: ExternalCredentialService,
  status: "ok" | "failed",
  message: string,
): Promise<void> {
  await connectDB();
  await ExternalServiceCredential.updateOne(
    { userId, service },
    {
      $set: {
        lastTestedAt: new Date(),
        lastTestStatus: status,
        lastTestMessage: message.slice(0, 500),
      },
    },
  );
}
