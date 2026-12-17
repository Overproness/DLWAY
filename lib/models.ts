import mongoose, { Schema, Document } from "mongoose";
import type { PlanType } from "./plans";

export interface IUser extends Document {
  userId: string;
  name: string;
  email: string;
  passwordHash: string | null;
  passwordSetAt: Date | null;
  provider: string;
  providerId: string | null;
  plan: PlanType;
  twoFactorEnabled: boolean;
  twoFactorMethod: "authenticator" | "email" | null;
  twoFactorSecret: string | null;
  usage: {
    apiCalls: number;
    storageGb: number;
    modelsDeployed: number;
    usageResetAt: Date;
  };
  activity: {
    action: string;
    at: Date;
  }[];
  connectedServices: {
    github?: { username: string; connectedAt: Date };
    google?: { email: string; connectedAt: Date };
  };
  stripeCustomerId?: string | null;
  subscriptionId?: string | null;
  subscriptionStatus?: "active" | "canceled" | "past_due" | "incomplete" | null;
  /** When the person finished or skipped the Studio's first-run tour, so it is not shown again on another browser or after signing in again. */
  onboardedAt?: Date | null;
  createdAt: Date;
}

export type DatabaseEngine =
  | "postgres"
  | "mysql"
  | "mongodb"
  | "redshift"
  | "snowflake"
  | "bigquery"
  | "mssql"
  | "http"
  | "vector"
  // A SQLite file on the person's computer: DLWAY Desktop only. The server cannot read the file and refuses it.
  | "sqlite";

export interface IDatabaseConnection extends Document {
  connectionId: string;
  userId: string;
  name: string;
  engine: DatabaseEngine;
  adminMode: boolean;
  /** How pipelines may write to this connection (lib/database/write/policy.ts); absent on older documents, which means "off". */
  writePolicy?: { mode: string; tables: string[]; maxRows: number } | null;
  config: Record<string, unknown>;
  encryptedSecrets: {
    alg: string;
    keyVersion: number;
    iv: string;
    tag: string;
    ciphertext: string;
  };
  schemaCache?: Record<string, unknown> | null;
  lastTestedAt?: Date | null;
  lastTestStatus?: "ok" | "failed" | null;
  lastTestMessage?: string | null;
  /** Server-to-database round trip of the last successful test; null when it failed. */
  lastTestLatencyMs?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>({
  userId:       { type: String, required: true, unique: true },
  name:         { type: String, required: true },
  email:        { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, default: null },
  passwordSetAt:{ type: Date, default: null },
  provider:     { type: String, default: "email" },
  providerId:   { type: String, default: null },
  plan:         { type: String, enum: ["free", "pro", "max"], default: "free" },
  twoFactorEnabled:  { type: Boolean, default: false },
  twoFactorMethod:   { type: String, enum: ["authenticator", "email", null], default: null },
  twoFactorSecret:   { type: String, default: null },
  usage: {
    apiCalls:      { type: Number, default: 0 },
    storageGb:     { type: Number, default: 0 },
    modelsDeployed: { type: Number, default: 0 },
    usageResetAt:  { type: Date, default: () => new Date() },
  },
  activity: [{
    action: String,
    at:     { type: Date, default: () => new Date() },
  }],
  connectedServices: {
    github: {
      username:    String,
      connectedAt: Date,
    },
    google: {
      email:       String,
      connectedAt: Date,
    },
  },
  stripeCustomerId:     { type: String, default: null },
  subscriptionId:       { type: String, default: null },
  subscriptionStatus:   { type: String, enum: ["active", "canceled", "past_due", "incomplete", null], default: null },
  onboardedAt:          { type: Date, default: null },
}, { timestamps: true });

// getUserByStripeCustomerId (lib/db-helpers.ts) is queried on every
// customer.subscription.* webhook — without this it's a full collection scan.
// Sparse because most users never have a Stripe customer id.
UserSchema.index({ stripeCustomerId: 1 }, { sparse: true });
// The admin list of accounts sorts and filters by signup time.
UserSchema.index({ createdAt: -1 });

export const User =
  mongoose.models.User ?? mongoose.model<IUser>("User", UserSchema);

// `expireAfterSeconds` is an *index* option, not a schema option — passing it
// as the second arg to `new Schema(...)` (as this used to) is silently
// ignored by Mongoose, so no TTL index was ever created and these two
// collections grew forever (one doc per login / per password-reset request).
// It has to be declared via an explicit `.index()` call on the field Mongo
// should expire against.
const RefreshTokenSchema = new Schema({
  rotatedTo: { type: String },
  retryUntil: { type: Date },
  replacement: { type: Schema.Types.Mixed },
  token:     { type: String, required: true, unique: true },
  userId:    { type: String, required: true },
  expiresAt: { type: Date,   required: true },
});
RefreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
// Powers deleteAllRefreshTokensForUser (revoke-all-sessions after a password
// reset) — without this it's a full collection scan.
RefreshTokenSchema.index({ userId: 1 });

export const RefreshToken =
  mongoose.models.RefreshToken ?? mongoose.model("RefreshToken", RefreshTokenSchema);

const PasswordResetTokenSchema = new Schema({
  token:     { type: String, required: true, unique: true },
  userId:    { type: String, required: true },
  expiresAt: { type: Date,   required: true },
});
PasswordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const PasswordResetToken =
  mongoose.models.PasswordResetToken ??
  mongoose.model("PasswordResetToken", PasswordResetTokenSchema);

const DatabaseConnectionSchema = new Schema<IDatabaseConnection>(
  {
    connectionId: { type: String, required: true, unique: true, index: true },
    userId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    engine: {
      type: String,
      required: true,
      enum: ["postgres", "mysql", "mongodb", "redshift", "snowflake", "bigquery", "mssql", "http", "vector"],
    },
    adminMode: { type: Boolean, default: false },
    writePolicy: { type: Schema.Types.Mixed, default: null },
    config: { type: Schema.Types.Mixed, default: {} },
    encryptedSecrets: {
      alg: { type: String, required: true },
      keyVersion: { type: Number, required: true },
      iv: { type: String, required: true },
      tag: { type: String, required: true },
      ciphertext: { type: String, required: true },
    },
    schemaCache: { type: Schema.Types.Mixed, default: null },
    lastTestedAt: { type: Date, default: null },
    lastTestStatus: { type: String, enum: ["ok", "failed", null], default: null },
    lastTestMessage: { type: String, default: null },
    lastTestLatencyMs: { type: Number, default: null },
  },
  { timestamps: true },
);

DatabaseConnectionSchema.index({ userId: 1, updatedAt: -1 });

export const DatabaseConnection =
  mongoose.models.DatabaseConnection ??
  mongoose.model<IDatabaseConnection>(
    "DatabaseConnection",
    DatabaseConnectionSchema,
  );

// What pipelines did to a database: every previewed, applied and failed write (lib/database/write/log.ts). Applied writes are unique per
// (connection, write id) so a replay finds its answer instead of writing twice; dry runs are kept for the time a preview stays good.
export interface IDatabaseWriteLog extends Document {
  userId: string;
  connectionId: string;
  writeId: string | null;
  dryRun: boolean;
  table: string;
  kind: string;
  mode: string;
  approval: string;
  fingerprint: string;
  rows: number;
  status: "started" | "applied" | "dryrun" | "failed";
  counts?: Record<string, number> | null;
  error?: string | null;
  createdAt: Date;
  finishedAt?: Date | null;
}

const DatabaseWriteLogSchema = new Schema<IDatabaseWriteLog>({
  userId: { type: String, required: true },
  connectionId: { type: String, required: true },
  writeId: { type: String, default: null },
  dryRun: { type: Boolean, required: true },
  table: { type: String, required: true },
  kind: { type: String, required: true },
  mode: { type: String, required: true },
  approval: { type: String, required: true },
  fingerprint: { type: String, required: true },
  rows: { type: Number, required: true },
  status: { type: String, required: true, enum: ["started", "applied", "dryrun", "failed"] },
  counts: { type: Schema.Types.Mixed, default: null },
  error: { type: String, default: null },
  createdAt: { type: Date, required: true },
  finishedAt: { type: Date, default: null },
});
DatabaseWriteLogSchema.index({ connectionId: 1, writeId: 1 }, { unique: true, partialFilterExpression: { dryRun: false } });
DatabaseWriteLogSchema.index({ userId: 1, connectionId: 1, createdAt: -1 });
DatabaseWriteLogSchema.index({ userId: 1, connectionId: 1, fingerprint: 1, dryRun: 1 });
// Ninety days of history is plenty to audit a pipeline; the log is not an archive.
DatabaseWriteLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const DatabaseWriteLog =
  mongoose.models.DatabaseWriteLog ??
  mongoose.model<IDatabaseWriteLog>("DatabaseWriteLog", DatabaseWriteLogSchema);

// Single-doc-per-user credential for optional third-party integrations
// (Kaggle dataset import, Hugging Face gated-model access) — a materially
// simpler shape than IDatabaseConnection (many-per-user, named, engine-typed
// connections), so one model with a `service` discriminator covers both
// instead of two near-duplicate collections.
export type ExternalCredentialServiceType = "kaggle" | "huggingface";

export interface IExternalServiceCredential extends Document {
  userId: string;
  service: ExternalCredentialServiceType;
  encryptedSecret: {
    alg: string;
    keyVersion: number;
    iv: string;
    tag: string;
    ciphertext: string;
  };
  lastTestedAt?: Date | null;
  lastTestStatus?: "ok" | "failed" | null;
  lastTestMessage?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const ExternalServiceCredentialSchema = new Schema<IExternalServiceCredential>(
  {
    userId: { type: String, required: true },
    service: { type: String, required: true, enum: ["kaggle", "huggingface"] },
    encryptedSecret: {
      alg: { type: String, required: true },
      keyVersion: { type: Number, required: true },
      iv: { type: String, required: true },
      tag: { type: String, required: true },
      ciphertext: { type: String, required: true },
    },
    lastTestedAt: { type: Date, default: null },
    lastTestStatus: { type: String, enum: ["ok", "failed", null], default: null },
    lastTestMessage: { type: String, default: null },
  },
  { timestamps: true },
);

ExternalServiceCredentialSchema.index({ userId: 1, service: 1 }, { unique: true });

export const ExternalServiceCredential =
  mongoose.models.ExternalServiceCredential ??
  mongoose.model<IExternalServiceCredential>(
    "ExternalServiceCredential",
    ExternalServiceCredentialSchema,
  );

// Records Stripe webhook event IDs we've already applied, so a retried
// delivery (Stripe retries on anything but a 2xx, and the same event can
// legitimately be delivered more than once) doesn't double-apply a plan
// change. The unique index on eventId is what actually enforces
// "first writer wins" under concurrent delivery — see app/api/stripe/webhook.
const ProcessedWebhookEventSchema = new Schema({
  eventId: { type: String, required: true, unique: true },
  processedAt: { type: Date, default: () => new Date() },
});
// See the RefreshToken/PasswordResetToken comment above — this must be a
// real index, not a (silently ignored) Schema option.
ProcessedWebhookEventSchema.index({ processedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const ProcessedWebhookEvent =
  mongoose.models.ProcessedWebhookEvent ??
  mongoose.model("ProcessedWebhookEvent", ProcessedWebhookEventSchema);
