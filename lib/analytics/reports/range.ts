// The span of days a report covers, and the span before it for comparing. Days are in the reporting time zone (see ../day.ts).

import { addDays, daysBetween, eachDay, isDay } from "../day";

export type RangeId = "today" | "7d" | "30d" | "90d" | "12m" | "custom";

export const RANGE_CHOICES: readonly { id: Exclude<RangeId, "custom">; label: string; days: number }[] = [
  { id: "today", label: "Today", days: 1 },
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
  { id: "12m", label: "12 months", days: 365 },
];

export const MAX_RANGE_DAYS = 400;

export interface DayRange {
  id: RangeId;
  from: string;
  to: string;
  days: number;
  label: string;
}

export interface Ranges {
  today: string;
  current: DayRange;
  /** The span of equal length just before `current`; null when comparing is off. */
  previous: DayRange | null;
  /** Said when the asked-for span could not be used and another was chosen. */
  note?: string;
}

const make = (id: RangeId, from: string, to: string, label: string): DayRange => ({ id, from, to, days: daysBetween(from, to) + 1, label });

export function resolveRange(params: { range?: string; from?: string; to?: string; compare?: string }, today: string): Ranges {
  let current: DayRange | null = null;
  let note: string | undefined;
  const choice = RANGE_CHOICES.find((c) => c.id === params.range);
  if (choice) current = make(choice.id, addDays(today, 1 - choice.days), today, choice.label);
  else if (params.range === "custom") {
    const { from, to } = params;
    if (from && to && isDay(from) && isDay(to) && from <= to && to <= today && daysBetween(from, to) < MAX_RANGE_DAYS) current = make("custom", from, to, `${from} to ${to}`);
    else note = `That date range cannot be used (it must run from an earlier day to a later one, no later than today, and cover at most ${MAX_RANGE_DAYS} days), so the last 30 days are shown.`;
  }
  const chosen = current ?? make("30d", addDays(today, -29), today, "30 days");
  const previous = params.compare === "0" ? null : make(chosen.id, addDays(chosen.from, -chosen.days), addDays(chosen.from, -1), "the period before");
  return { today, current: chosen, previous, ...(note ? { note } : {}) };
}

export const daysOf = (range: DayRange): string[] => eachDay(range.from, range.to);

/** The change from before to now, as a fraction of before (0.25 = up 25%); null when there is nothing to compare with. */
export function change(now: number, before: number | null | undefined): number | null {
  if (before === null || before === undefined || before === 0) return null;
  return (now - before) / before;
}
