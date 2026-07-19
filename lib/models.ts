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
  | "vector";

export interface IDatabaseConnection extends Document {
  connectionId: string;
  userId: string;
  name: string;
  engine: DatabaseEngine;
  adminMode: boolean;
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
}, { timestamps: true });

export const User =
  mongoose.models.User ?? mongoose.model<IUser>("User", UserSchema);

export const RefreshToken =
  mongoose.models.RefreshToken ??
  mongoose.model(
    "RefreshToken",
    new Schema(
      {
        token:     { type: String, required: true, unique: true },
        userId:    { type: String, required: true },
        expiresAt: { type: Date,   required: true },
      },
      { expireAfterSeconds: 0 },
    ),
  );

export const PasswordResetToken =
  mongoose.models.PasswordResetToken ??
  mongoose.model(
    "PasswordResetToken",
    new Schema(
      {
        token:     { type: String, required: true, unique: true },
        userId:    { type: String, required: true },
        expiresAt: { type: Date,   required: true },
      },
      { expireAfterSeconds: 0 },
    ),
  );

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

// Records Stripe webhook event IDs we've already applied, so a retried
// delivery (Stripe retries on anything but a 2xx, and the same event can
// legitimately be delivered more than once) doesn't double-apply a plan
// change. The unique index on eventId is what actually enforces
// "first writer wins" under concurrent delivery — see app/api/stripe/webhook.
export const ProcessedWebhookEvent =
  mongoose.models.ProcessedWebhookEvent ??
  mongoose.model(
    "ProcessedWebhookEvent",
    new Schema(
      {
        eventId: { type: String, required: true, unique: true },
        processedAt: { type: Date, default: () => new Date() },
      },
      { expireAfterSeconds: 60 * 60 * 24 * 30 },
    ),
  );
