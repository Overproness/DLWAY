// Days for the admin panel: every record carries the day in ONE reporting time zone, so "today" and "yesterday" in the panel are the
// team's own calendar days, and a visit at 1 a.m. is not counted in the wrong day. Days are written YYYY-MM-DD and compare as text.

const DAY_MS = 86_400_000;

export function validTimeZone(zone: string | undefined | null): string {
  if (!zone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day, YYYY-MM-DD, that a moment (milliseconds since 1970) falls on in a time zone. */
export function dayOf(ms: number, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f.format(new Date(ms));
}

const toUtcMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);

export function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(toUtcMs(value));
}

export function addDays(day: string, n: number): string {
  return new Date(toUtcMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / DAY_MS);
}

/** Every day from `from` to `to`, inclusive. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 4000; d = addDays(d, 1)) out.push(d);
  return out;
}

/** The Monday of the week a day falls in. */
export function weekStart(day: string): string {
  const dow = new Date(toUtcMs(day)).getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}
