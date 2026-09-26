// Pure helpers for a pipeline's automatic-run trigger — kept apart from runtime/scheduler.ts so the
// library and the editor can label and build triggers without importing the run coordinator.

import { nextCronOccurrence, parseCron } from "./cron";
import type { PipelineTriggerConfig } from "./types";

/** How often an interval schedule can run, in minutes. */
export const INTERVAL_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 1, label: "Every minute" },
  { minutes: 5, label: "Every 5 minutes" },
  { minutes: 15, label: "Every 15 minutes" },
  { minutes: 30, label: "Every 30 minutes" },
  { minutes: 60, label: "Every hour" },
  { minutes: 360, label: "Every 6 hours" },
  { minutes: 1440, label: "Every day" },
];

/** The next time, at or after `from`'s next tick, that a local clock reads `atMinutes` after midnight —
 *  today if that is still ahead, otherwise tomorrow. Uses the local time zone, so a daily 08:00 stays 08:00 across daylight-saving changes. */
export function nextDailyOccurrence(atMinutes: number, from: number): number {
  const next = new Date(from);
  next.setHours(Math.floor(atMinutes / 60), atMinutes % 60, 0, 0);
  if (next.getTime() <= from) {
    next.setDate(next.getDate() + 1);
    next.setHours(Math.floor(atMinutes / 60), atMinutes % 60, 0, 0);
  }
  return next.getTime();
}

/** "08:30" for minutes after midnight, and back (null when it isn't a time). */
export function formatClock(atMinutes: number): string {
  return `${String(Math.floor(atMinutes / 60)).padStart(2, "0")}:${String(atMinutes % 60).padStart(2, "0")}`;
}
export function parseClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** A short phrase for an enabled trigger ("every hour"); null when there is none. */
export function describeTrigger(trigger: PipelineTriggerConfig | undefined): string | null {
  if (!trigger || !trigger.enabled) return null;
  if (trigger.kind === "daily") return `every day at ${formatClock(trigger.atMinutes)}`;
  if (trigger.kind === "cron") return `on schedule ${trigger.expression}`;
  if (trigger.kind === "interval") return INTERVAL_CHOICES.find((c) => c.minutes === trigger.everyMinutes)?.label.toLowerCase() ?? `every ${trigger.everyMinutes} minutes`;
  return "when a dataset gets a new version";
}

/** When enabling a cron schedule: the first run is its next occurrence. Null when the expression can't be read. */
export function initialCron(expression: string, now = Date.now()): PipelineTriggerConfig | null {
  const parsed = parseCron(expression);
  if (!parsed.ok) return null;
  return { kind: "cron", expression: expression.trim().replace(/\s+/g, " "), enabled: true, nextDueAt: nextCronOccurrence(parsed.spec, now) ?? undefined };
}

/** When enabling a daily schedule: the first run is the next time the clock reads that time. */
export function initialDaily(atMinutes: number, now = Date.now()): PipelineTriggerConfig {
  return { kind: "daily", atMinutes, enabled: true, nextDueAt: nextDailyOccurrence(atMinutes, now) };
}

/** When enabling an interval schedule: the first run is one interval away, not immediately. */
export function initialInterval(everyMinutes: number, now = Date.now()): PipelineTriggerConfig {
  return { kind: "interval", everyMinutes, enabled: true, nextDueAt: now + everyMinutes * 60_000 };
}
