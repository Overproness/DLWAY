// A stand-in for the analytics database, for tests: it applies the few MongoDB update operators the ingest code uses ($setOnInsert, $min,
// $max, $inc, $addToSet, with dotted field names) to plain documents, and answers the reader's questions. That makes the whole path from
// a batch of events to a number on the admin page testable without a MongoDB.

import type { IngestPlan } from "../../lib/analytics/ingest";
import type { AccountDayDoc, SessionDoc, SignupDoc, TallyDoc } from "../../lib/analytics/models";
import type { AnalyticsReader, UserRow } from "../../lib/analytics/reports/reader";

type Doc = Record<string, unknown>;

function setPath(doc: Doc, path: string, update: (current: unknown) => unknown): void {
  const parts = path.split(".");
  let target = doc;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof target[parts[i]] !== "object" || target[parts[i]] === null) target[parts[i]] = {};
    target = target[parts[i]] as Doc;
  }
  const key = parts[parts.length - 1];
  target[key] = update(target[key]);
}

const comparable = (v: unknown): number => (v instanceof Date ? v.getTime() : typeof v === "boolean" ? Number(v) : (v as number));

/** Applies an update document to `doc` (null when the document does not exist yet, which is what an upsert starts from). */
export function applyUpdate(doc: Doc | null, filter: Doc, update: Record<string, Doc>): Doc {
  const inserting = doc === null;
  const out: Doc = doc ?? { ...filter };
  if (inserting) for (const [k, v] of Object.entries(update.$setOnInsert ?? {})) setPath(out, k, () => v);
  for (const [k, v] of Object.entries(update.$min ?? {})) setPath(out, k, (cur) => (cur === undefined || comparable(v) < comparable(cur) ? v : cur));
  for (const [k, v] of Object.entries(update.$max ?? {})) setPath(out, k, (cur) => (cur === undefined || comparable(v) > comparable(cur) ? v : cur));
  for (const [k, v] of Object.entries(update.$inc ?? {})) setPath(out, k, (cur) => ((cur as number | undefined) ?? 0) + (v as number));
  for (const [k, v] of Object.entries(update.$addToSet ?? {})) setPath(out, k, (cur) => ((cur as unknown[] | undefined)?.includes(v) ? cur : [...((cur as unknown[] | undefined) ?? []), v]));
  for (const [k, v] of Object.entries(update.$set ?? {})) setPath(out, k, () => v);
  return out;
}

export class MemoryAnalytics implements AnalyticsReader {
  notes: string[] = [];
  sessionDocs = new Map<string, SessionDoc>();
  tallyDocs = new Map<string, TallyDoc>();
  accountDayDocs: AccountDayDoc[] = [];
  signupDocs: SignupDoc[] = [];
  userRows: UserRow[] = [];

  /** What storeIngestPlan does, on plain documents. */
  store(plan: IngestPlan): void {
    const existing = this.sessionDocs.get(plan.sessionKey) ?? null;
    this.sessionDocs.set(plan.sessionKey, applyUpdate(existing as Doc | null, { sessionKey: plan.sessionKey }, plan.sessionUpdate) as unknown as SessionDoc);
    for (const t of plan.tallies) {
      const key = `${t.filter.day}|${t.filter.name}|${t.filter.module}|${t.filter.a}|${t.filter.b}`;
      this.tallyDocs.set(key, applyUpdate((this.tallyDocs.get(key) as unknown as Doc | undefined) ?? null, t.filter, t.update as unknown as Record<string, Doc>) as unknown as TallyDoc);
    }
  }

  markActive(accountKey: string, day: string): void {
    if (!this.accountDayDocs.some((d) => d.accountKey === accountKey && d.day === day)) this.accountDayDocs.push({ accountKey, day, expireAt: new Date(0) });
  }

  async sessions(from: string, to: string) {
    return [...this.sessionDocs.values()].filter((s) => s.day >= from && s.day <= to);
  }
  async tallies(from: string, to: string, names?: readonly string[]) {
    return [...this.tallyDocs.values()].filter((t) => t.day >= from && t.day <= to && (!names || names.includes(t.name)));
  }
  async accountDays(from: string, to: string) {
    return this.accountDayDocs.filter((d) => d.day >= from && d.day <= to);
  }
  async signups(from: string, to: string) {
    return this.signupDocs.filter((s) => s.day >= from && s.day <= to);
  }
  async users() {
    return this.userRows;
  }
  async liveVisits(sinceMs: number) {
    return [...this.sessionDocs.values()].filter((s) => s.lastAt.getTime() >= sinceMs).length;
  }
}
