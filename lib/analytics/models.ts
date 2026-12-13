// DLWAY's own analytics store: a separate database (dlway_analytics) on the same cluster, or on another one (ANALYTICS_MONGODB_URI),
// so a busy day of events can never crowd the accounts. Records are small and expire on their own (TTL indexes).
//
//   sessions       one document per visit: counters and times, no events. Kept 13 months.
//   tallies        one per day, event, module and two short details: clicks, errors, what people got done, AI requests and tools (with
//                  their tokens, seconds and failures added up). Kept 90 days (400 for what people got done and AI use).
//   account_days   one per account per day it was active, under a keyed hash of the account id. Kept 25 months.
//   signups        where a signup came from (the account itself is the User record). Kept.
//
// Nothing here holds an IP address, a user-agent text, a raw browser id or a raw account id.

import mongoose, { Schema, type Connection, type Model } from "mongoose";

declare global {
  var _analyticsConnection: Promise<Connection> | undefined;
}

export const ANALYTICS_DB_NAME = "dlway_analytics";

export function analyticsMongoUri(env: Record<string, string | undefined> = process.env): string | null {
  return env.ANALYTICS_MONGODB_URI?.trim() || env.MONGODB_URI?.trim() || null;
}

/** The analytics connection, opened once per process. Rejects (and is retried next time) when the database cannot be reached. */
export function analyticsConnection(): Promise<Connection> {
  if (!global._analyticsConnection) {
    const uri = analyticsMongoUri();
    if (!uri) return Promise.reject(new Error("No database is configured for analytics (set MONGODB_URI or ANALYTICS_MONGODB_URI)."));
    global._analyticsConnection = mongoose
      .createConnection(uri, { dbName: ANALYTICS_DB_NAME, serverSelectionTimeoutMS: 8000 })
      .asPromise()
      .catch((error) => {
        global._analyticsConnection = undefined;
        throw error;
      });
  }
  return global._analyticsConnection;
}

export interface SessionDoc {
  sessionKey: string;
  visitorKey: string;
  day: string;
  firstAt: Date;
  lastAt: Date;
  entryModule?: string;
  entryPage?: string;
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  /** utm_content: which post or placement a tagged link was in. */
  utmContent?: string;
  country?: string;
  device?: string;
  browser?: string;
  os?: string;
  signedIn: number;
  events: number;
  views: number;
  /** Page views by module, and by website page. */
  viewsBy?: Record<string, number>;
  pages?: Record<string, number>;
  /** Active seconds by module. */
  seconds?: Record<string, number>;
  expireAt: Date;
}

export interface TallyDoc {
  day: string;
  name: string;
  module: string;
  a: string;
  b: string;
  count: number;
  /** Browser keys that had this happen (errors only). */
  visitors?: string[];
  /** AI events only: the day's totals. */
  inputTokens?: number;
  outputTokens?: number;
  seconds?: number;
  failed?: number;
  expireAt: Date;
}

export interface AccountDayDoc {
  accountKey: string;
  day: string;
  expireAt: Date;
}

export interface SignupDoc {
  accountKey: string;
  at: Date;
  day: string;
  method: string;
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
}

const sessionSchema = new Schema<SessionDoc>(
  {
    sessionKey: { type: String, required: true },
    visitorKey: { type: String, required: true },
    day: { type: String, required: true },
    firstAt: { type: Date, required: true },
    lastAt: { type: Date, required: true },
    entryModule: String,
    entryPage: String,
    ref: String,
    utmSource: String,
    utmMedium: String,
    utmCampaign: String,
    utmContent: String,
    country: String,
    device: String,
    browser: String,
    os: String,
    signedIn: { type: Number, default: 0 },
    events: { type: Number, default: 0 },
    views: { type: Number, default: 0 },
    viewsBy: { type: Schema.Types.Mixed },
    pages: { type: Schema.Types.Mixed },
    seconds: { type: Schema.Types.Mixed },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);
sessionSchema.index({ sessionKey: 1 }, { unique: true });
sessionSchema.index({ day: 1 });
sessionSchema.index({ lastAt: -1 });
sessionSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

const tallySchema = new Schema<TallyDoc>(
  {
    day: { type: String, required: true },
    name: { type: String, required: true },
    module: { type: String, required: true },
    a: { type: String, default: "" },
    b: { type: String, default: "" },
    count: { type: Number, default: 0 },
    visitors: [String],
    inputTokens: Number,
    outputTokens: Number,
    seconds: Number,
    failed: Number,
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);
tallySchema.index({ day: 1, name: 1, module: 1, a: 1, b: 1 }, { unique: true });
tallySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

const accountDaySchema = new Schema<AccountDayDoc>(
  { accountKey: { type: String, required: true }, day: { type: String, required: true }, expireAt: { type: Date, required: true } },
  { versionKey: false },
);
accountDaySchema.index({ day: 1, accountKey: 1 }, { unique: true });
accountDaySchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });

const signupSchema = new Schema<SignupDoc>(
  { accountKey: { type: String, required: true }, at: { type: Date, required: true }, day: { type: String, required: true }, method: { type: String, required: true }, ref: String, utmSource: String, utmMedium: String, utmCampaign: String, utmContent: String },
  { versionKey: false },
);
signupSchema.index({ accountKey: 1 }, { unique: true });
signupSchema.index({ day: 1 });

function model<T>(connection: Connection, name: string, schema: Schema<T>): Model<T> {
  return (connection.models[name] as Model<T> | undefined) ?? connection.model<T>(name, schema);
}

export async function analyticsModels() {
  const connection = await analyticsConnection();
  return {
    Session: model<SessionDoc>(connection, "AnalyticsSession", sessionSchema),
    Tally: model<TallyDoc>(connection, "AnalyticsTally", tallySchema),
    AccountDay: model<AccountDayDoc>(connection, "AnalyticsAccountDay", accountDaySchema),
    Signup: model<SignupDoc>(connection, "AnalyticsSignup", signupSchema),
  };
}
