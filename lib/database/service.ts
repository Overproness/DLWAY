import crypto from "crypto";
import connectDB from "@/lib/db";
import { DatabaseConnection } from "@/lib/models";
import type { IDatabaseConnection } from "@/lib/models";
import { decryptDatabaseSecrets, encryptDatabaseSecrets } from "./crypto";
import { evictPool } from "./pool";
import { normalizeWritePolicy } from "./write/policy";
import { assertInternalDatabase } from "@/lib/ai/server-network";
import type { DatabaseConnectionConfig, DatabaseConnectionInput, DatabaseConnectionPublic, EncryptedSecretPayload, LoadedDatabaseConnection, SchemaSnapshot } from "./types";

function sanitizeConfig(config: DatabaseConnectionConfig): DatabaseConnectionConfig {
  const rest = { ...(config || {}) } as DatabaseConnectionConfig & { allowPrivateHost?: boolean };
  delete rest.connectionString;
  // Never trust a client-supplied override of the SSRF guard — whether to
  // allow private/internal hosts is an operator (env var) decision only.
  // See lib/database/security.ts's assertConnectionHostAllowed.
  delete rest.allowPrivateHost;
  return rest;
}

export function publicConnection(doc: IDatabaseConnection): DatabaseConnectionPublic {
  return {
    id: doc.connectionId,
    name: doc.name,
    engine: doc.engine,
    adminMode: doc.adminMode,
    writePolicy: normalizeWritePolicy(doc.writePolicy),
    config: sanitizeConfig(doc.config as DatabaseConnectionConfig),
    schemaCache: (doc.schemaCache as SchemaSnapshot | null | undefined) ?? null,
    lastTestedAt: doc.lastTestedAt?.toISOString() ?? null,
    lastTestStatus: doc.lastTestStatus ?? null,
    lastTestMessage: doc.lastTestMessage ?? null,
    lastTestLatencyMs: doc.lastTestLatencyMs ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listConnectionsForUser(userId: string): Promise<DatabaseConnectionPublic[]> {
  await connectDB();
  // publicConnection() never reads encryptedSecrets — excluding it (the
  // largest field on the doc) and using .lean() (skip Mongoose document
  // hydration for docs we only ever read from) cuts real work on what's
  // typically the "list all my connections" landing-page query.
  const docs = await DatabaseConnection.find({ userId }).select("-encryptedSecrets").sort({ updatedAt: -1 }).lean<IDatabaseConnection[]>();
  return docs.map((doc) => publicConnection(doc));
}

export async function createConnectionForUser(userId: string, input: DatabaseConnectionInput): Promise<DatabaseConnectionPublic> {
  await connectDB();
  const secrets = {
    ...(input.secrets || {}),
    ...(input.config.connectionString ? { connectionString: input.config.connectionString } : {}),
  };
  const doc = await DatabaseConnection.create({
    connectionId: crypto.randomUUID(),
    userId,
    name: input.name.trim(),
    engine: input.engine,
    adminMode: input.adminMode === true,
    writePolicy: normalizeWritePolicy(input.writePolicy),
    config: sanitizeConfig(input.config || {}),
    encryptedSecrets: encryptDatabaseSecrets(secrets),
  });
  return publicConnection(doc as IDatabaseConnection);
}

export async function updateConnectionForUser(userId: string, connectionId: string, input: Partial<DatabaseConnectionInput>): Promise<DatabaseConnectionPublic | null> {
  await connectDB();
  const doc = (await DatabaseConnection.findOne({ userId, connectionId })) as IDatabaseConnection | null;
  if (!doc) return null;
  if (typeof input.name === "string" && input.name.trim()) doc.name = input.name.trim();
  if (typeof input.adminMode === "boolean") doc.adminMode = input.adminMode;
  // A policy is replaced whole, not merged: what the person sees on screen is what is saved.
  if (input.writePolicy) doc.writePolicy = normalizeWritePolicy(input.writePolicy);
  // Only a change to where or how the connection connects makes what was learned about it stale.
  let connectionChanged = false;
  if (input.config) {
    connectionChanged = true;
    doc.config = sanitizeConfig({ ...(doc.config as DatabaseConnectionConfig), ...input.config }) as Record<string, unknown>;
  }
  const nextSecrets = {
    ...(input.secrets || {}),
    ...(input.config?.connectionString ? { connectionString: input.config.connectionString } : {}),
  };
  if (Object.keys(nextSecrets).length > 0) {
    connectionChanged = true;
    const previous = decryptDatabaseSecrets(doc.encryptedSecrets as EncryptedSecretPayload);
    doc.encryptedSecrets = encryptDatabaseSecrets({ ...previous, ...nextSecrets });
  }
  if (connectionChanged) doc.schemaCache = null;
  await doc.save();
  // Config/secrets may have just changed (new host, rotated password, ...) —
  // forget any pooled connection so the next query opens a fresh one instead
  // of reusing stale credentials/host.
  if (connectionChanged) await evictPool(connectionId);
  return publicConnection(doc);
}

export async function deleteConnectionForUser(userId: string, connectionId: string): Promise<boolean> {
  await connectDB();
  const result = await DatabaseConnection.deleteOne({ userId, connectionId });
  await evictPool(connectionId);
  return result.deletedCount === 1;
}

export async function loadConnectionForUser(userId: string, connectionId: string): Promise<LoadedDatabaseConnection | null> {
  await connectDB();
  const doc = (await DatabaseConnection.findOne({ userId, connectionId })) as IDatabaseConnection | null;
  if (!doc) return null;
  const secrets = decryptDatabaseSecrets(doc.encryptedSecrets as EncryptedSecretPayload);
  await assertInternalDatabase(userId, doc.engine, doc.config as DatabaseConnectionConfig, secrets.connectionString);
  return {
    ...publicConnection(doc),
    userId: doc.userId,
    secrets,
  };
}

export async function saveConnectionSchemaCache(userId: string, connectionId: string, schema: SchemaSnapshot) {
  await connectDB();
  await DatabaseConnection.updateOne({ userId, connectionId }, { $set: { schemaCache: schema, updatedAt: new Date() } });
}

export async function saveConnectionTestResult(userId: string, connectionId: string, status: "ok" | "failed", message: string, latencyMs: number | null = null) {
  await connectDB();
  await DatabaseConnection.updateOne(
    { userId, connectionId },
    {
      $set: {
        lastTestedAt: new Date(),
        lastTestStatus: status,
        lastTestMessage: message.slice(0, 500),
        lastTestLatencyMs: status === "ok" && latencyMs !== null ? Math.round(latencyMs) : null,
      },
    },
  );
}
