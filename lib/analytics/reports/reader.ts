// Where the reports read from. The reports are written against this small interface, so their arithmetic is tested with an in-memory
// reader and the same code runs on MongoDB. Every read is a simple find over days, with a cap so a runaway range cannot exhaust
// memory; when a cap is hit the reader says so in `notes`, and the page shows it.

import type { AccountDayDoc, SessionDoc, SignupDoc, TallyDoc } from "../models";

export interface UserRow {
  userId: string;
  email: string;
  provider: string;
  plan: string;
  createdAt: Date;
}

export interface AnalyticsReader {
  /** Things the reader had to cut short, in words. */
  readonly notes: string[];
  sessions(from: string, to: string): Promise<SessionDoc[]>;
  tallies(from: string, to: string, names?: readonly string[]): Promise<TallyDoc[]>;
  accountDays(from: string, to: string): Promise<Pick<AccountDayDoc, "accountKey" | "day">[]>;
  signups(from: string, to: string): Promise<SignupDoc[]>;
  /** Every account, for counting signups and plans; it carries no usage. */
  users(): Promise<UserRow[]>;
  /** Visits with something in the last few minutes. */
  liveVisits(sinceMs: number): Promise<number>;
}

const SESSION_CAP = 400_000;
const TALLY_CAP = 200_000;
const USER_CAP = 200_000;

// Every report needs the whole list of accounts. Moving between admin pages would read it again each time, so it is kept for a minute.
const USERS_TTL = 60_000;
let usersMemo: { at: number; rows: Promise<UserRow[]> } | null = null;

export function mongoReader(): AnalyticsReader {
  const notes: string[] = [];
  const capped = <T>(rows: T[], cap: number, what: string): T[] => {
    if (rows.length <= cap) return rows;
    notes.push(`More than ${cap.toLocaleString()} ${what} fell in this range, so the numbers cover only the first ${cap.toLocaleString()}. Choose a shorter range.`);
    return rows.slice(0, cap);
  };
  return {
    notes,
    async sessions(from, to) {
      const { analyticsModels } = await import("../models");
      const { Session } = await analyticsModels();
      const rows = await Session.find({ day: { $gte: from, $lte: to } }, { _id: 0, expireAt: 0 }).limit(SESSION_CAP + 1).lean<SessionDoc[]>();
      return capped(rows, SESSION_CAP, "visits");
    },
    async tallies(from, to, names) {
      const { analyticsModels } = await import("../models");
      const { Tally } = await analyticsModels();
      const rows = await Tally.find({ day: { $gte: from, $lte: to }, ...(names ? { name: { $in: [...names] } } : {}) }, { _id: 0, expireAt: 0 }).limit(TALLY_CAP + 1).lean<TallyDoc[]>();
      return capped(rows, TALLY_CAP, "counts");
    },
    async accountDays(from, to) {
      const { analyticsModels } = await import("../models");
      const { AccountDay } = await analyticsModels();
      return capped(await AccountDay.find({ day: { $gte: from, $lte: to } }, { _id: 0, accountKey: 1, day: 1 }).limit(SESSION_CAP + 1).lean<{ accountKey: string; day: string }[]>(), SESSION_CAP, "active-account days");
    },
    async signups(from, to) {
      const { analyticsModels } = await import("../models");
      const { Signup } = await analyticsModels();
      return Signup.find({ day: { $gte: from, $lte: to } }, { _id: 0 }).limit(USER_CAP).lean<SignupDoc[]>();
    },
    async users() {
      if (!usersMemo || Date.now() - usersMemo.at > USERS_TTL) {
        const read = (async () => {
          const connectDB = (await import("@/lib/db")).default;
          const { User } = await import("@/lib/models");
          await connectDB();
          return User.find({}, { _id: 0, userId: 1, email: 1, provider: 1, plan: 1, createdAt: 1 }).limit(USER_CAP + 1).lean<UserRow[]>();
        })();
        usersMemo = { at: Date.now(), rows: read };
        // A failed read is not kept.
        read.catch(() => { if (usersMemo?.rows === read) usersMemo = null; });
      }
      const pending = usersMemo.rows;
      return capped(await pending, USER_CAP, "accounts");
    },
    async liveVisits(sinceMs) {
      const { analyticsModels } = await import("../models");
      const { Session } = await analyticsModels();
      return Session.countDocuments({ lastAt: { $gte: new Date(sinceMs) } });
    },
  };
}
