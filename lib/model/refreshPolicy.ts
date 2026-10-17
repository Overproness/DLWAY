// Refreshing a big table in parts. The table is cut by a date column into days, months or years; a policy says how far back it is kept and how far back it is read again on every refresh. A refresh then reads only the recent
// parts again, leaves the older ones as they were (they are archived), adds the part that has just begun and drops the ones that have fallen out of the window — so a table of years is brought up to date by reading weeks.
// The parts are cut in UTC. This plans the refresh and carries it out against a source that can be asked for a range of dates; the pipeline's "replace partitions" step (data.replacePartitions) writes what it returns.
import type { RefreshPolicyDef } from "./types";

export interface Partition {
  /** 2024-06 (month), 2024-06-15 (day), 2024 (year). */
  key: string;
  /** From (inclusive) and to (exclusive), as milliseconds. */
  from: number;
  to: number;
}

export interface RefreshPlan {
  /** Parts read again: the recent ones, and any part in the window that has no data yet. */
  refresh: Partition[];
  /** Parts in the window that are left as they are. */
  archive: Partition[];
  /** Parts that fell out of the window: removed. */
  drop: string[];
}

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

function startOf(grain: RefreshPolicyDef["grain"], at: number): Date {
  const d = new Date(at);
  if (grain === "year") return new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  if (grain === "month") return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

function step(grain: RefreshPolicyDef["grain"], from: Date, by: number): Date {
  if (grain === "year") return new Date(Date.UTC(from.getUTCFullYear() + by, 0, 1));
  if (grain === "month") return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + by, 1));
  return new Date(from.getTime() + by * 86_400_000);
}

export function partitionKey(grain: RefreshPolicyDef["grain"], from: Date): string {
  return grain === "year" ? pad(from.getUTCFullYear(), 4) : grain === "month" ? `${pad(from.getUTCFullYear(), 4)}-${pad(from.getUTCMonth() + 1)}` : `${pad(from.getUTCFullYear(), 4)}-${pad(from.getUTCMonth() + 1)}-${pad(from.getUTCDate())}`;
}

/** The parts of the window at a moment, oldest first: the current part and the ones before it, `keep` in all. */
export function windowAt(policy: Pick<RefreshPolicyDef, "grain" | "keep">, now: number): Partition[] {
  const current = startOf(policy.grain, now);
  const out: Partition[] = [];
  for (let back = Math.max(1, policy.keep) - 1; back >= 0; back--) {
    const from = step(policy.grain, current, -back);
    out.push({ key: partitionKey(policy.grain, from), from: from.getTime(), to: step(policy.grain, from, 1).getTime() });
  }
  return out;
}

/** What a refresh at a moment does, given the parts the table holds now. */
export function planRefresh(policy: Pick<RefreshPolicyDef, "grain" | "keep" | "refresh" | "completeOnly">, now: number, existing: readonly string[]): RefreshPlan {
  const window = windowAt(policy, now);
  const have = new Set(existing);
  const recent = new Set(window.slice(Math.max(0, window.length - Math.max(1, policy.refresh))).map((p) => p.key));
  const currentKey = window[window.length - 1].key;
  const refresh: Partition[] = [];
  const archive: Partition[] = [];
  for (const part of window) {
    const wanted = (recent.has(part.key) && !(policy.completeOnly && part.key === currentKey)) || !have.has(part.key);
    (wanted ? refresh : archive).push(part);
  }
  const inWindow = new Set(window.map((p) => p.key));
  return { refresh, archive, drop: [...have].filter((k) => !inWindow.has(k)).sort() };
}

export interface RefreshOutcome<Row> {
  /** The parts the table holds after, by key. */
  parts: Map<string, Row[]>;
  /** The ranges that were asked of the source, in order. */
  fetched: Partition[];
  plan: RefreshPlan;
}

/** Carries a refresh out: asks the source for each part that is read again, keeps the archived ones, and drops the expired. */
export async function refreshByPolicy<Row>(
  policy: Pick<RefreshPolicyDef, "grain" | "keep" | "refresh" | "completeOnly">,
  now: number,
  existing: ReadonlyMap<string, Row[]>,
  fetchRange: (range: { from: number; to: number; key: string }) => Promise<Row[]>,
): Promise<RefreshOutcome<Row>> {
  const plan = planRefresh(policy, now, [...existing.keys()]);
  const parts = new Map<string, Row[]>();
  for (const part of plan.archive) parts.set(part.key, existing.get(part.key) ?? []);
  const fetched: Partition[] = [];
  for (const part of plan.refresh) {
    parts.set(part.key, await fetchRange({ from: part.from, to: part.to, key: part.key }));
    fetched.push(part);
  }
  return { parts: new Map([...parts].sort(([a], [b]) => (a < b ? -1 : 1))), fetched, plan };
}

/** The rows of all the parts, oldest part first. */
export function rowsOfParts<Row>(parts: ReadonlyMap<string, Row[]>): Row[] {
  return [...parts.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([, rows]) => rows);
}

/** What is wrong with a policy, or null. */
export function refreshPolicyProblem(policy: Partial<RefreshPolicyDef>): string | null {
  if (!policy.table) return "Name the table to refresh in parts.";
  if (!policy.column) return "Name the date column the parts are cut by.";
  if (!["day", "month", "year"].includes(policy.grain ?? "")) return "The parts are days, months or years.";
  if (!Number.isInteger(policy.keep) || (policy.keep ?? 0) < 1) return "Keep at least one part.";
  if (!Number.isInteger(policy.refresh) || (policy.refresh ?? 0) < 1) return "Read at least one part again on every refresh.";
  if ((policy.refresh ?? 0) > (policy.keep ?? 0)) return "A refresh can't read more parts than the table keeps.";
  return null;
}
