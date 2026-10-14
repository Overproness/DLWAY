// Tools that read a table in order: the Lorenz curve and Gini coefficient of an amount (how unequally it is spread), the Kaplan–Meier survival curve of time to an event, and sessionization (a gap in time
// between a user's events starts a new session).

import type { CellValue, DataFrame } from "../../types";
import { toMs } from "../../../../formula/textDate";
import { toNumber } from "../../../../formula/values";
import { kaplanMeier, lorenz, medianSurvival } from "../../../../stats/survival";
import { column, find, isNumeric, names, num, numbers, present, stateless, table, text } from "./analysisTools";

const truthy = (v: CellValue): boolean | null => {
  if (v === null || v === "") return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  const t = v.trim().toLowerCase();
  if (["true", "yes", "y", "1", "event", "died", "churned"].includes(t)) return true;
  if (["false", "no", "n", "0", "censored", "alive", "active"].includes(t)) return false;
  return null;
};

stateless({
  id: "lorenz-curve",
  name: "Lorenz Curve",
  description: "How unequally an amount is spread: the share held by the smallest 10%, 20%… of the rows (the Lorenz curve) and the Gini coefficient (0 is equal, near 1 is one row holds it all). Customers by sales, incomes, costs.",
  paramsSchema: {
    properties: {
      valueColumn: { type: "columns", label: "Amount", columnRole: "input", minColumns: 1, maxColumns: 1, acceptedColumnTypes: ["float64", "int64"] },
      output: { type: "select", label: "Result", enum: ["curve", "summary"], default: "curve", options: [{ value: "curve", label: "The curve", hint: "One row per row of the table, smallest first" }, { value: "summary", label: "Summary", hint: "One row: the Gini coefficient, the share of the top 10% and the bottom 50%" }] },
    },
  },
  validateParams: (p) => (names(p.valueColumn).length || text(p.valueColumn) ? null : "Pick the column that holds the amount."),
  transform(df, p) {
    const name = Array.isArray(p.valueColumn) ? text(p.valueColumn[0]) : text(p.valueColumn);
    const col = find(df, name);
    const xs = present(numbers(col));
    if (xs.some((x) => x < 0)) throw new Error("The Lorenz curve needs amounts that are not negative.");
    if (xs.length === 0) throw new Error("There are no numbers in the column.");
    const l = lorenz(xs);
    if (text(p.output, "curve") === "summary") {
      const sorted = [...xs].sort((a, b) => a - b);
      const total = sorted.reduce((a, b) => a + b, 0);
      const shareOf = (from: number, to: number): number => (total === 0 ? 0 : sorted.slice(Math.round(from * sorted.length), Math.round(to * sorted.length)).reduce((a, b) => a + b, 0) / total);
      return { df: table([column("rows", "int64", [xs.length]), column("total", "float64", [total]), column("gini", "float64", [l.gini]), column("top_10_share", "float64", [shareOf(0.9, 1)]), column("bottom_50_share", "float64", [shareOf(0, 0.5)])]), diagnostics: [`Gini ${l.gini.toFixed(4)}`] };
    }
    const sorted = [...xs].sort((a, b) => a - b);
    return {
      df: table([
        column("rank", "int64", sorted.map((_, i) => i + 1)),
        column("amount", "float64", sorted),
        column("cumulative_population", "float64", l.points.slice(1).map((q) => q.population)),
        column("cumulative_share", "float64", l.points.slice(1).map((q) => q.share)),
        column("equality_line", "float64", l.points.slice(1).map((q) => q.population)),
      ]),
      diagnostics: [`Gini ${l.gini.toFixed(4)}`],
    };
  },
});

stateless({
  id: "kaplan-meier",
  name: "Survival Curve",
  description: "Kaplan–Meier: the chance of getting past each time without the event (a second order, a failure, a cancellation), when some of the rows have not had the event by the time they were last seen. One row per time with the survivors, the standard error and a 95% interval.",
  paramsSchema: {
    properties: {
      durationColumn: { type: "columns", label: "Time until the event (or until last seen)", columnRole: "input", minColumns: 1, maxColumns: 1, acceptedColumnTypes: ["float64", "int64"] },
      eventColumn: { type: "columns", label: "Event happened (true / 1) or not seen yet (false / 0)", columnRole: "input", minColumns: 1, maxColumns: 1 },
      groupColumn: { type: "columns", label: "A curve for each (optional)", columnRole: "input", minColumns: 0, maxColumns: 1 },
    },
  },
  validateParams: (p) => (names(p.durationColumn).length && names(p.eventColumn).length ? null : "Pick the time column and the event column."),
  transform(df, p) {
    const dur = numbers(find(df, names(p.durationColumn)[0]));
    const ev = find(df, names(p.eventColumn)[0]).values.map(truthy);
    const groupName = names(p.groupColumn)[0];
    const groupValues = groupName ? find(df, groupName).values : df.columns[0].values.map(() => null);
    const groups = [...new Set(groupValues.map((v) => (v === null ? "(blank)" : String(v))))];
    const rows: { group: string; time: number; atRisk: number; events: number; censored: number; survival: number; se: number; lower: number; upper: number }[] = [];
    const diagnostics: string[] = [];
    for (const g of groups) {
      const idx = dur.map((_, i) => i).filter((i) => (groupName ? (groupValues[i] === null ? "(blank)" : String(groupValues[i])) === g : true) && dur[i] !== null && ev[i] !== null);
      if (idx.length === 0) continue;
      const curve = kaplanMeier(idx.map((i) => dur[i] as number), idx.map((i) => ev[i] as boolean));
      for (const q of curve) rows.push({ group: g, time: q.time, atRisk: q.atRisk, events: q.events, censored: q.censored, survival: q.survival, se: q.standardError, lower: q.lower, upper: q.upper });
      const med = medianSurvival(curve);
      diagnostics.push(`${groupName ? `${g}: ` : ""}${idx.length} rows, median survival ${med === null ? "not reached" : med}`);
    }
    const cols = [
      ...(groupName ? [column(groupName, "string", rows.map((r) => r.group))] : []),
      column("time", "float64", rows.map((r) => r.time)),
      column("at_risk", "int64", rows.map((r) => r.atRisk)),
      column("events", "int64", rows.map((r) => r.events)),
      column("censored", "int64", rows.map((r) => r.censored)),
      column("survival", "float64", rows.map((r) => r.survival)),
      column("std_error", "float64", rows.map((r) => r.se)),
      column("ci_lower", "float64", rows.map((r) => r.lower)),
      column("ci_upper", "float64", rows.map((r) => r.upper)),
    ];
    return { df: table(cols), diagnostics };
  },
});

stateless({
  id: "sessionize",
  name: "Sessionize",
  description: "Group events into sessions: when the gap since the same user's previous event is longer than the limit, a new session starts. Adds the session number, the event's place in it and the gap.",
  paramsSchema: {
    properties: {
      userColumns: { type: "columns", label: "Who (a session belongs to one of these)", columnRole: "input", minColumns: 0, maxColumns: 4 },
      timeColumn: { type: "columns", label: "When", columnRole: "input", minColumns: 1, maxColumns: 1 },
      gap: { type: "number", label: "A gap longer than this starts a new session", default: 30 },
      unit: { type: "select", label: "Gap and numeric times are in", enum: ["seconds", "minutes", "hours"], default: "minutes", options: [{ value: "seconds", label: "Seconds" }, { value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }] },
      sessionColumn: { type: "string", label: "Session column name", default: "session_id", allowNewColumn: true },
    },
  },
  validateParams: (p) => (names(p.timeColumn).length ? (num(p.gap, 30) > 0 ? null : "The gap has to be above 0.") : "Pick the column that says when."),
  transform(df, p) {
    const unit = text(p.unit, "minutes");
    const perUnit = unit === "seconds" ? 1 : unit === "hours" ? 3600 : 60;
    const gapSeconds = num(p.gap, 30) * perUnit;
    const timeCol = find(df, names(p.timeColumn)[0]);
    // A time is seconds: a date or date-time as the calendar says; a plain number is in the unit chosen (milliseconds for a database date column).
    const seconds: (number | null)[] = timeCol.values.map((v) => {
      if (v === null || v === "") return null;
      if (typeof v === "number") return timeCol.type === "datetime" ? v / 1000 : v * perUnit;
      const ms = toMs(v);
      if (ms !== null) return ms / 1000;
      const n = toNumber(v);
      return n === null ? null : n * perUnit;
    });
    const users = names(p.userColumns).map((n) => find(df, n));
    const keyOf = (i: number): string => JSON.stringify(users.map((u) => u.values[i]));
    const byUser = new Map<string, number[]>();
    seconds.forEach((s, i) => {
      if (s === null) return;
      const k = keyOf(i);
      const list = byUser.get(k);
      if (list) list.push(i);
      else byUser.set(k, [i]);
    });
    const session: (number | null)[] = df.columns[0] ? df.columns[0].values.map(() => null) : [];
    const position: (number | null)[] = session.slice();
    const sinceLast: (number | null)[] = session.slice();
    const sessionStart: (string | null)[] = session.map(() => null);
    for (const idx of byUser.values()) {
      idx.sort((a, b) => (seconds[a] as number) - (seconds[b] as number) || a - b);
      let current = 0;
      let inSession = 0;
      let startedAt = 0;
      idx.forEach((row, k) => {
        const gap = k === 0 ? null : (seconds[row] as number) - (seconds[idx[k - 1]] as number);
        if (k === 0 || (gap as number) > gapSeconds) {
          current++;
          inSession = 0;
          startedAt = seconds[row] as number;
        }
        inSession++;
        session[row] = current;
        position[row] = inSession;
        sinceLast[row] = gap === null ? null : gap / perUnit;
        sessionStart[row] = new Date(startedAt * 1000).toISOString().replace("T", " ").slice(0, 19);
      });
    }
    const name = text(p.sessionColumn, "session_id") || "session_id";
    const total = [...byUser.values()].reduce((n, idx) => n + new Set(idx.map((i) => session[i])).size, 0);
    const out: DataFrame = {
      rowCount: df.rowCount,
      columns: [
        ...df.columns,
        column(name, "int64", session),
        column("event_in_session", "int64", position),
        column(`${unit}_since_previous`, "float64", sinceLast),
      ],
    };
    return { df: out, diagnostics: [`${total} session${total === 1 ? "" : "s"} for ${byUser.size} ${users.length ? "user" : "stream"}${byUser.size === 1 ? "" : "s"}`] };
  },
});
void isNumeric;
