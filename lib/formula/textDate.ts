// The text and date and time functions of the formula language. Plain functions of their arguments, so the engine (components/studio/dashboard/
// calculatedFields.ts) can mix them into its table and tests can call them directly.
//
// Dates are written and read as text: "2021-03-05" for a date, "2021-03-05 10:11:12" for a date with a time. That keeps them sortable and means a date
// column that arrived as text works without a conversion step. They are worked out as plain calendar dates, with no time zone: what the cell says is
// what is used, so a date does not move a day because of where the viewer is.

import { isBlank, toNumber } from "./values";

type Fn = (args: unknown[]) => unknown;

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const whole = (v: unknown): number | null => {
  const n = toNumber(v);
  return n === null ? null : Math.trunc(n);
};

// ---- dates -------------------------------------------------------------------------------------------------------------------------------

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, width = 2): string => String(Math.trunc(Math.abs(n))).padStart(width, "0");

/** A point in time as milliseconds since 1970 on the calendar clock (no time zone). */
type Ms = number;

/** Reads a date from text, a Date, or a stored timestamp. Null when it is not one. Year-first text ("2021-03-05", with an optional time) is read as written;
 *  "3/5/2021" is read month first, as in the US. */
export function toMs(value: unknown): Ms | null {
  if (isBlank(value)) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : Date.UTC(value.getFullYear(), value.getMonth(), value.getDate(), value.getHours(), value.getMinutes(), value.getSeconds());
  if (typeof value === "number") return null;
  const s = String(value).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (m) return build(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) return build(+m[3], +m[1], +m[2], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return null;
}

/** A calendar date that really exists (no 31 February), or null. */
function build(y: number, mo: number, d: number, h: number, mi: number, s: number): Ms | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(ms);
  return check.getUTCMonth() === mo - 1 && check.getUTCDate() === d ? ms : null;
}

const fields = (ms: Ms) => {
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), wd: d.getUTCDay() };
};

/** Whether a moment can be written as a date: the text form has four digits for the year, so a year from 1 to 9999. Anything else (DATEADD by 6 million years) is empty. */
const writable = (ms: Ms): boolean => Number.isFinite(ms) && fields(ms).y >= 1 && fields(ms).y <= 9999;

/** The text a date is written as: the date alone when it has no time of day. */
export function msToText(ms: Ms, withTime = false): string {
  const f = fields(ms);
  const date = `${pad(f.y, 4)}-${pad(f.mo)}-${pad(f.d)}`;
  return withTime || f.h || f.mi || f.s ? `${date} ${pad(f.h)}:${pad(f.mi)}:${pad(f.s)}` : date;
}

const hasTime = (value: unknown): boolean => typeof value === "string" && /[T\s]\d{1,2}:\d{2}/.test(value.trim());

/** ISO week number (weeks start on Monday; week 1 holds the year's first Thursday). */
export function isoWeek(ms: Ms): number {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
}

const daysInMonth = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate();

/** Adds whole months, stopping at the end of a shorter month: 31 January plus one month is 28 (or 29) February. */
function addMonths(ms: Ms, months: number): Ms {
  const f = fields(ms);
  const total = f.y * 12 + (f.mo - 1) + months;
  const y = Math.floor(total / 12);
  const mo = (((total % 12) + 12) % 12) + 1;
  return Date.UTC(y, mo - 1, Math.min(f.d, daysInMonth(y, mo)), f.h, f.mi, f.s);
}

const UNIT_ALIASES: Record<string, string> = { d: "day", days: "day", w: "week", weeks: "week", m: "month", months: "month", q: "quarter", quarters: "quarter", y: "year", years: "year", yy: "year", yyyy: "year", h: "hour", hours: "hour", n: "minute", minutes: "minute", minute: "minute", s: "second", seconds: "second" };
const unitOf = (v: unknown, fallback = "day"): string => {
  const u = text(v).trim().toLowerCase();
  return u === "" ? fallback : (UNIT_ALIASES[u] ?? u);
};

function dateAdd(ms: Ms, n: number, unit: string): Ms | null {
  switch (unit) {
    case "day":
      return ms + n * 86_400_000;
    case "week":
      return ms + n * 7 * 86_400_000;
    case "month":
      return addMonths(ms, n);
    case "quarter":
      return addMonths(ms, n * 3);
    case "year":
      return addMonths(ms, n * 12);
    case "hour":
      return ms + n * 3_600_000;
    case "minute":
      return ms + n * 60_000;
    case "second":
      return ms + n * 1000;
    default:
      return null;
  }
}

/** Whole units from `a` to `b`, counting only completed ones (a month from 15 January to 14 February is not complete). Negative when b is before a. */
function dateDiff(a: Ms, b: Ms, unit: string): number | null {
  const sign = b < a ? -1 : 1;
  const [from, to] = sign === 1 ? [a, b] : [b, a];
  switch (unit) {
    case "second":
      return sign * Math.floor((to - from) / 1000);
    case "minute":
      return sign * Math.floor((to - from) / 60_000);
    case "hour":
      return sign * Math.floor((to - from) / 3_600_000);
    case "day":
      return sign * Math.floor((to - from) / 86_400_000);
    case "week":
      return sign * Math.floor((to - from) / (7 * 86_400_000));
    case "month":
    case "quarter":
    case "year": {
      const f = fields(from);
      const t = fields(to);
      let months = (t.y - f.y) * 12 + (t.mo - f.mo);
      // The last month counts only once the end has reached the same day and time of the month as the start (a short month's last day counts as reaching it).
      if (addMonths(from, months) > to) months -= 1;
      return sign * Math.trunc(unit === "month" ? months : unit === "quarter" ? months / 3 : months / 12);
    }
    default:
      return null;
  }
}

function dateTrunc(ms: Ms, unit: string): Ms | null {
  const f = fields(ms);
  switch (unit) {
    case "year":
      return Date.UTC(f.y, 0, 1);
    case "quarter":
      return Date.UTC(f.y, Math.floor((f.mo - 1) / 3) * 3, 1);
    case "month":
      return Date.UTC(f.y, f.mo - 1, 1);
    case "week":
      return Date.UTC(f.y, f.mo - 1, f.d - ((f.wd + 6) % 7));
    case "day":
      return Date.UTC(f.y, f.mo - 1, f.d);
    case "hour":
      return Date.UTC(f.y, f.mo - 1, f.d, f.h);
    case "minute":
      return Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi);
    case "second":
      return ms;
    default:
      return null;
  }
}

const part = (pick: (f: ReturnType<typeof fields>, ms: Ms) => number | string): Fn => (a) => {
  const ms = toMs(a[0]);
  return ms === null ? null : pick(fields(ms), ms);
};

const now = (): Ms => {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
};

export const DATE_FUNCTIONS: Record<string, Fn> = {
  TODAY: () => msToText(dateTrunc(now(), "day") as number),
  NOW: () => msToText(now(), true),
  DATE: (a) => {
    const y = whole(a[0]);
    const mo = whole(a[1]);
    const d = whole(a[2]);
    if (y === null || mo === null || d === null) return null;
    // Rolls over like Excel: month 14 is February of next year, day 0 is the last day of the month before.
    const ms = Date.UTC(y, mo - 1, d);
    return writable(ms) ? msToText(ms) : null;
  },
  DATEVALUE: (a) => {
    const ms = toMs(a[0]);
    return ms === null ? null : msToText(dateTrunc(ms, "day") as number);
  },
  YEAR: part((f) => f.y),
  QUARTER: part((f) => Math.ceil(f.mo / 3)),
  MONTH: part((f) => f.mo),
  MONTHNAME: part((f) => MONTHS[f.mo - 1]),
  DAY: part((f) => f.d),
  HOUR: part((f) => f.h),
  MINUTE: part((f) => f.mi),
  SECOND: part((f) => f.s),
  WEEKNUM: part((_f, ms) => isoWeek(ms)),
  // 1 is Sunday and 7 Saturday, as in Excel; WEEKDAY(date, 2) counts Monday as 1.
  WEEKDAY: (a) => {
    const ms = toMs(a[0]);
    if (ms === null) return null;
    const wd = fields(ms).wd;
    return toNumber(a[1]) === 2 ? ((wd + 6) % 7) + 1 : wd + 1;
  },
  DAYNAME: part((f) => DAYS[f.wd]),
  DATEADD: (a) => {
    const ms = toMs(a[0]);
    const n = toNumber(a[1]);
    if (ms === null || n === null) return null;
    const moved = dateAdd(ms, n, unitOf(a[2]));
    return moved === null || !writable(moved) ? null : msToText(moved, hasTime(a[0]));
  },
  DATEDIFF: (a) => {
    const start = toMs(a[0]);
    const end = toMs(a[1]);
    if (start === null || end === null) return null;
    return dateDiff(start, end, unitOf(a[2]));
  },
  EOMONTH: (a) => {
    const ms = toMs(a[0]);
    if (ms === null) return null;
    const moved = addMonths(ms, whole(a[1]) ?? 0);
    if (!writable(moved)) return null;
    const f = fields(moved);
    return msToText(Date.UTC(f.y, f.mo - 1, daysInMonth(f.y, f.mo)));
  },
  DATETRUNC: (a) => {
    const ms = toMs(a[0]);
    if (ms === null) return null;
    const unit = unitOf(a[1]);
    const cut = dateTrunc(ms, unit);
    return cut === null ? null : msToText(cut, ["hour", "minute", "second"].includes(unit));
  },
};

// ---- text --------------------------------------------------------------------------------------------------------------------------------

/** The characters of some text, an emoji counting as one (the length and the positions of every text function count these, as the database does). */
const characters = (s: string): string[] => Array.from(s);

/** Where `needle` first occurs in `hay` at or after the 1-based character `start`, counted in characters from 1; null when it does not. Looking for nothing finds the place it starts. */
function positionOf(hay: string, needle: string, start: number): number | null {
  const chars = characters(hay);
  const skip = Math.min(Math.max(0, start - 1), chars.length);
  const at = hay.indexOf(needle, chars.slice(0, skip).join("").length);
  return at < 0 ? null : characters(hay.slice(0, at)).length + 1;
}

/** The longest padding a text function will add. */
const MAX_PAD = 1_000_000;

/** `value` padded with copies of `fill` (cut to fit) up to `length` characters, on the left or the right; as it is when it is that long already. */
function padded(value: string, length: number, fill: string, left: boolean): string {
  const missing = Math.min(length, MAX_PAD) - characters(value).length;
  if (!(missing > 0)) return value;
  const unit = characters(fill);
  const padding = Array.from({ length: missing }, (_, i) => unit[i % unit.length]).join("");
  return left ? padding + value : value + padding;
}

/** Cuts text at the `instance`th occurrence of a delimiter (counted from the end when negative); the part before or after it. */
function around(source: string, delimiter: string, instance: number, side: "before" | "after"): string | null {
  if (delimiter === "" || instance === 0) return null;
  const positions: number[] = [];
  for (let at = source.indexOf(delimiter); at >= 0; at = source.indexOf(delimiter, at + delimiter.length)) positions.push(at);
  const chosen = instance > 0 ? positions[instance - 1] : positions[positions.length + instance];
  if (chosen === undefined) return null;
  return side === "before" ? source.slice(0, chosen) : source.slice(chosen + delimiter.length);
}

/** A regular expression from text, or null when it is not one (a bad pattern gives an empty cell rather than stopping the formula). */
function regex(pattern: unknown, flags = ""): RegExp | null {
  try {
    return new RegExp(text(pattern), flags);
  } catch {
    return null;
  }
}

/** The number formats TEXT understands: 0 and # digits, a thousands comma, a decimal point, a trailing %, and any text around them. */
function formatNumber(n: number, pattern: string): string {
  const match = /^([^0#,.]*)([#0,]*)(?:\.([0#]*))?(%?)(.*)$/.exec(pattern);
  if (!match) return String(n);
  const [, prefix, intPart, decPart = "", percent, suffix] = match;
  const value = percent ? n * 100 : n;
  const decimals = decPart.length;
  const fixed = Math.abs(value).toFixed(decimals);
  let [integer, fraction = ""] = fixed.split(".");
  // # leaves out trailing zeros of the fraction.
  const optional = (decPart.match(/#+$/) ?? [""])[0].length;
  for (let i = 0; i < optional && fraction.endsWith("0"); i++) fraction = fraction.slice(0, -1);
  const minInt = (intPart.match(/0/g) ?? []).length;
  integer = integer.padStart(minInt, "0");
  if (intPart.includes(",")) integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${value < 0 && Number(fixed) !== 0 ? "-" : ""}${prefix}${integer}${fraction ? `.${fraction}` : ""}${percent}${suffix}`;
}

/** The date formats TEXT understands: yyyy yy mmmm mmm mm m dddd ddd dd d hh mi ss (and "mm" right after hh or before ss means minutes). */
function formatDate(ms: Ms, pattern: string): string {
  const f = fields(ms);
  const tokens = /yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|[^ymdhs]+/gi;
  const parts = pattern.match(tokens) ?? [];
  return parts
    .map((token, i) => {
      const t = token.toLowerCase();
      const around = (offset: number) => (parts[i + offset] ?? "").toLowerCase();
      const isMinute = (t === "mm" || t === "m") && (around(-2) === "hh" || around(-2) === "h" || around(2) === "ss" || around(2) === "s") && (around(-1) === ":" || around(1) === ":");
      if (isMinute) return t === "mm" ? pad(f.mi) : String(f.mi);
      switch (t) {
        case "yyyy":
          return pad(f.y, 4);
        case "yy":
          return pad(f.y % 100);
        case "mmmm":
          return MONTHS[f.mo - 1];
        case "mmm":
          return MONTHS[f.mo - 1].slice(0, 3);
        case "mm":
          return pad(f.mo);
        case "m":
          return String(f.mo);
        case "dddd":
          return DAYS[f.wd];
        case "ddd":
          return DAYS[f.wd].slice(0, 3);
        case "dd":
          return pad(f.d);
        case "d":
          return String(f.d);
        case "hh":
          return pad(f.h);
        case "h":
          return String(f.h);
        case "ss":
          return pad(f.s);
        case "s":
          return String(f.s);
        default:
          return token;
      }
    })
    .join("");
}

export const TEXT_FUNCTIONS: Record<string, Fn> = {
  PROPER: (a) => text(a[0]).toLowerCase().replace(/(^|[^\p{L}\p{N}'])(\p{L})/gu, (_m, lead: string, letter: string) => lead + letter.toUpperCase()),
  // Removes characters that do not print: control characters and the zero-width ones that arrive with pasted text.
  CLEAN: (a) => text(a[0]).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200d\ufeff]/g, ""),
  TEXT: (a) => {
    const pattern = text(a[1]);
    if (pattern === "") return text(a[0]);
    if (/[ymdhs]/i.test(pattern.replace(/"[^"]*"/g, "")) && !/^[^ymdhs]*[0#]/i.test(pattern)) {
      const ms = toMs(a[0]);
      return ms === null ? "" : formatDate(ms, pattern);
    }
    const n = toNumber(a[0]);
    return n === null ? text(a[0]) : formatNumber(n, pattern);
  },
  // Text as a number: thousands commas, a currency sign and a trailing % are allowed ("12%" is 0.12).
  VALUE: (a) => {
    const raw = text(a[0]).trim();
    if (raw === "") return null;
    const percent = raw.endsWith("%");
    const cleaned = raw.replace(/[,\s$€£¥₹]/g, "").replace(/%$/, "");
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null;
    const n = percent ? Number(cleaned) / 100 : Number(cleaned);
    // "1e999" is shaped like a number but is not one that fits: it is empty, as everywhere else.
    return Number.isFinite(n) ? n : null;
  },
  // 1-based position of the text, or empty when it is not there. FIND tells capitals apart; SEARCH does not.
  FIND: (a) => positionOf(text(a[1]), text(a[0]), whole(a[2]) ?? 1),
  SEARCH: (a) => positionOf(text(a[1]).toLowerCase(), text(a[0]).toLowerCase(), whole(a[2]) ?? 1),
  TEXTBEFORE: (a) => around(text(a[0]), text(a[1]), whole(a[2]) ?? 1, "before"),
  TEXTAFTER: (a) => around(text(a[0]), text(a[1]), whole(a[2]) ?? 1, "after"),
  TEXTBETWEEN: (a) => {
    const after = around(text(a[0]), text(a[1]), 1, "after");
    return after === null ? null : around(after, text(a[2]), 1, "before");
  },
  // SPLIT(text, delimiter, n): the nth piece, counting from 1; empty when there are fewer pieces.
  SPLIT: (a) => {
    const delimiter = text(a[1]);
    const n = whole(a[2]) ?? 1;
    if (delimiter === "") return n === 1 ? text(a[0]) : null;
    const pieces = text(a[0]).split(delimiter);
    return pieces[n - 1] ?? null;
  },
  // TEXTJOIN(delimiter, ignoreEmpty, text1, text2, ...)
  TEXTJOIN: (a) => {
    const ignoreEmpty = a[1] === true || /^(true|yes|1)$/i.test(text(a[1]));
    const pieces = a.slice(2).filter((v) => !(ignoreEmpty && isBlank(v))).map(text);
    return pieces.join(text(a[0]));
  },
  REPT: (a) => {
    const n = whole(a[1]);
    return n === null || n < 0 ? null : text(a[0]).repeat(Math.min(n, 10_000));
  },
  PADLEFT: (a) => {
    const length = whole(a[1]);
    return length === null ? null : padded(text(a[0]), length, text(a[2] ?? " ") || " ", true);
  },
  PADRIGHT: (a) => {
    const length = whole(a[1]);
    return length === null ? null : padded(text(a[0]), length, text(a[2] ?? " ") || " ", false);
  },
  EXACT: (a) => text(a[0]) === text(a[1]),
  REGEXMATCH: (a) => {
    const re = regex(a[1]);
    return re === null ? null : re.test(text(a[0]));
  },
  // The first match, or its first group when the pattern has one; empty when nothing matches.
  REGEXEXTRACT: (a) => {
    const re = regex(a[1]);
    if (re === null) return null;
    const m = re.exec(text(a[0]));
    return m === null ? null : (m[1] ?? m[0]);
  },
  REGEXREPLACE: (a) => {
    const re = regex(a[1], "g");
    return re === null ? null : text(a[0]).replace(re, text(a[2]));
  },
};
