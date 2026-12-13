// Opt-in: the pandas that PrepFlow's "Remote Python" target generates (lib/ml/preprocessing/pythonCodeGenerator.ts) must give the same table as the steps
// do in the browser. Runs the generated runtime's `_apply_step` in a real Python with pandas and compares it, column names and rows, with the JavaScript result,
// for the tools the Transform audit covered. Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas and numpy on the PATH).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { PYTHON_RUNTIME, planParams } from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { appendRowsByName, trainRowsOf } from "../../lib/ml/preprocessing/trainRows";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

/** What the step gives in the browser, and what the generated Python gives, as { columns, rows }. */
function both(stepId: string, df: DataFrame, params: Record<string, unknown>, jsSide?: (df: DataFrame) => DataFrame) {
  const js = jsSide ? jsSide(df) : getTransform(stepId)!.fitTransform(df, params as never).result.df;
  const jsRows = Array.from({ length: js.rowCount }, (_, i) => js.columns.map((c) => (c.values[i] === undefined ? null : c.values[i])));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-prepflow-"));
  // The params as the generated script carries them (a Custom column's formula already translated).
  const input = { columns: df.columns.map((c) => c.name), data: Object.fromEntries(df.columns.map((c) => [c.name, c.values])), stepId, params: planParams(stepId, params) };
  fs.writeFileSync(path.join(dir, "input.json"), JSON.stringify(input));
  const script = [
    PYTHON_RUNTIME.trim(),
    "payload = json.load(open('input.json', encoding='utf-8'))",
    "frame = pd.DataFrame(payload['data'], columns=payload['columns'])",
    "result, _ = _apply_step(payload['stepId'], [frame], payload['params'], [])",
    "def _plain(v):",
    "    if v is None or v is pd.NA or v is pd.NaT: return None",
    "    if isinstance(v, float) and v != v: return None",
    "    return v.item() if hasattr(v, 'item') else v",
    "rows = [[_plain(v) for v in r] for r in result.itertuples(index=False)]",
    "json.dump({'columns': [str(c) for c in result.columns], 'rows': rows}, open('out.json', 'w', encoding='utf-8'), allow_nan=False)",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "run.py"), script, "utf-8");
  try {
    execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
  } catch (error) {
    throw new Error(`${stepId} failed in Python: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-6).join("\n")}`);
  }
  const python = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as { columns: string[]; rows: unknown[][] };
  fs.rmSync(dir, { recursive: true, force: true });
  return { jsColumns: js.columns.map((c) => c.name), jsRows, python };
}

function same(stepId: string, df: DataFrame, params: Record<string, unknown>, jsSide?: (df: DataFrame) => DataFrame) {
  const { jsColumns, jsRows, python } = both(stepId, df, params, jsSide);
  expect(python.columns, `${stepId} ${JSON.stringify(params)} columns`).toEqual(jsColumns);
  expect(python.rows, `${stepId} ${JSON.stringify(params)} rows`).toEqual(jsRows);
  return { jsColumns, jsRows };
}

/** Several settings of one step through ONE Python start (a start takes seconds): each must give the table the step gives; the `refused` settings must be answered with "run this in the Browser runtime". */
function sameMany(stepId: string, df: DataFrame, settings: Record<string, unknown>[], refused: Record<string, unknown>[] = [], logs = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-prepflow-"));
  const input = { columns: df.columns.map((c) => c.name), data: Object.fromEntries(df.columns.map((c) => [c.name, c.values])), stepId, cases: [...settings, ...refused].map((p) => planParams(stepId, p)) };
  fs.writeFileSync(path.join(dir, "input.json"), JSON.stringify(input));
  const script = [
    PYTHON_RUNTIME.trim(),
    "payload = json.load(open('input.json', encoding='utf-8'))",
    "def _plain(v):",
    "    if v is None or v is pd.NA or v is pd.NaT: return None",
    "    if isinstance(v, float) and v != v: return None",
    "    return v.item() if hasattr(v, 'item') else v",
    "answers = []",
    "for params in payload['cases']:",
    "    frame = pd.DataFrame(payload['data'], columns=payload['columns'])",
    "    try:",
    "        result, log = _apply_step(payload['stepId'], [frame], params, [])",
    "        answers.append({'columns': [str(c) for c in result.columns], 'rows': [[_plain(v) for v in r] for r in result.itertuples(index=False)], 'log': log})",
    "    except NotImplementedError as error:",
    "        answers.append({'refused': str(error)})",
    "json.dump(answers, open('out.json', 'w', encoding='utf-8'), allow_nan=False)",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "run.py"), script, "utf-8");
  try {
    execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
  } catch (error) {
    throw new Error(`${stepId} failed in Python: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-6).join("\n")}`);
  }
  const answers = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as { columns?: string[]; rows?: unknown[][]; log?: string[]; refused?: string }[];
  fs.rmSync(dir, { recursive: true, force: true });
  settings.forEach((params, i) => {
    const made = getTransform(stepId)!.fitTransform(df, params as never).result;
    const js = made.df;
    const label = `${stepId} ${JSON.stringify(params)}`;
    expect(answers[i].refused, `${label} was refused`).toBeUndefined();
    if (logs) expect(answers[i].log, `${label} notes`).toEqual(made.diagnostics);
    expect(answers[i].columns, `${label} columns`).toEqual(js.columns.map((c) => c.name));
    expect(answers[i].rows, `${label} rows`).toEqual(Array.from({ length: js.rowCount }, (_, r) => js.columns.map((c) => (c.values[r] === undefined ? null : c.values[r]))));
  });
  refused.forEach((params, i) => expect(answers[settings.length + i].refused, `${stepId} ${JSON.stringify(params)} is refused`).toMatch(/Browser runtime/));
}

/** The same table with numbers held to a relative 1e-9 (a logarithm or a mean may differ in the last digit between JavaScript and NumPy). */
function close(stepId: string, df: DataFrame, params: Record<string, unknown>, jsSide?: (df: DataFrame) => DataFrame) {
  const { jsColumns, jsRows, python } = both(stepId, df, params, jsSide);
  const label = `${stepId} ${JSON.stringify(params)}`;
  expect(python.columns, `${label} columns`).toEqual(jsColumns);
  expect(python.rows.length, `${label} row count`).toBe(jsRows.length);
  python.rows.forEach((row, r) =>
    row.forEach((value, c) => {
      const expected = jsRows[r][c];
      if (typeof value === "number" && typeof expected === "number") expect(Math.abs(value - expected), `${label} row ${r} ${jsColumns[c]}: ${value} vs ${expected}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(expected)));
      else expect(value, `${label} row ${r} ${jsColumns[c]}`).toEqual(expected);
    }),
  );
  return { jsColumns, jsRows };
}

describe.skipIf(!ENABLED)("PrepFlow's pandas matches the steps", { timeout: 120_000 }, () => {
  it("Clean names: acronyms, spaces, symbols, accents, duplicates", () => {
    const df = dfFromRecords([{ customerID: 1, "Total Charges ($)": 2, HTTPServer: 3, "Größe (cm)": 4, tenure2Months: 5, "total_charges": 6, "###": 7, "a-b": 8, "a b": 9 }]);
    for (const style of ["snake_case", "camelCase", "lowercase"]) same("sanitize-column-names", df, { style });
    expect(same("sanitize-column-names", df, { style: "snake_case" }).jsColumns.slice(0, 3)).toEqual(["customer_id", "total_charges", "http_server"]);
  });

  it("Merge columns: empty cells kept or left out, removing the sources, replacing a column", () => {
    const df = dfFromRecords([{ first: "Ann", middle: null, last: "Smith", n: 1 }, { first: "Bo", middle: "J", last: "Lee", n: 2 }, { first: null, middle: "", last: "Cy", n: 3 }]);
    const params = { columns: ["first", "middle", "last"], separator: " ", resultColumnName: "full" };
    same("merge-columns", df, params);
    same("merge-columns", df, { ...params, skipEmpty: true });
    same("merge-columns", df, { ...params, skipEmpty: true, removeOriginal: true });
    same("merge-columns", df, { ...params, resultColumnName: "first", removeOriginal: true });
    same("merge-columns", dfFromRecords([{ a: 1.5, b: 2, c: "x" }]), { columns: ["a", "b", "c"], separator: "/", resultColumnName: "m" });
  });

  it("Unpivot: the rows of one original row stay together, names that clash are renamed", () => {
    const df = dfFromRecords([{ id: "a", q1: 10, q2: 20, q3: 5 }, { id: "b", q1: 30, q2: null, q3: 1 }, { id: "c", q1: 7, q2: 8, q3: 9 }]);
    same("melt", df, { idColumns: ["id"], valueColumns: ["q1", "q2", "q3"], varName: "quarter", valueName: "sales" });
    same("melt", df, { idColumns: [], valueColumns: ["q1", "q2"] });
    same("melt", df, { idColumns: ["id", "q1"], valueColumns: ["q1", "q2"], varName: "v", valueName: "n" });
    same("melt", dfFromRecords([{ value: 1, q1: 5, q2: 6 }]), { idColumns: ["value"], valueColumns: ["q1", "q2"], varName: "variable", valueName: "value" });
  });

  it("Promote header: the rows above go, headers are cleaned and numbered, numbers become numbers, a missing row changes nothing", () => {
    const messy = dfFromRecords([{ c1: "Report", c2: null, c3: null }, { c1: "note", c2: null, c3: null }, { c1: "id", c2: "score", c3: "id" }, { c1: "1", c2: "3.5", c3: "x" }, { c1: "2", c2: "4", c3: "y" }]);
    same("promote-header", messy, { rowIndex: 2 });
    same("promote-header", messy, { rowIndex: 0 });
    same("promote-header", messy, { rowIndex: 9 });
    same("promote-header", dfFromRecords([{ a: "", b: "", c: "k" }, { a: "1", b: "2", c: "z" }]), { rowIndex: 0 });
  });

  it("Remove empty rows and columns: both, one, a lower threshold, empty text counting as empty", () => {
    const df = dfFromRecords([{ a: 1, b: null, c: "", d: 4 }, { a: null, b: null, c: null, d: null }, { a: 3, b: null, c: "", d: null }]);
    same("drop-empty-records", df, { direction: "both", threshold: 1 });
    same("drop-empty-records", df, { direction: "rows", threshold: 1 });
    same("drop-empty-records", df, { direction: "columns", threshold: 1 });
    same("drop-empty-records", df, { direction: "columns", threshold: 0.6 });
    same("drop-empty-records", df, { direction: "rows", threshold: 0.5 });
  });

  it("Interpolation: the nearest known cells by row position, a tie to the earlier row, edges carried on or left empty, to the last digit", () => {
    // Gaps at the edges, runs of gaps, a single known cell, a column with no known cell, a column with no gap, and gaps with the same distance to two known cells.
    const df = dfFromRecords([
      { id: 1, a: null, b: 2, c: null, d: 7, e: 1 }, { id: 2, a: 1, b: null, c: null, d: null, e: 2 }, { id: 3, a: null, b: null, c: null, d: null, e: 3 },
      { id: 4, a: 4.5, b: 5, c: 9, d: null, e: 4 }, { id: 5, a: null, b: null, c: null, d: 2, e: 5 }, { id: 6, a: 9, b: 1.25, c: null, d: null, e: 6 },
      { id: 7, a: null, b: null, c: null, d: null, e: 7 }, { id: 8, a: 11, b: null, c: null, d: 3, e: 8 }, { id: 9, a: null, b: 0.1, c: null, d: null, e: 9 },
    ]);
    for (const method of ["linear", "quadratic"]) for (const edges of ["extrapolate", "empty"]) same("interpolate-numeric", df, { method, edges });
    for (const method of ["linear", "quadratic"]) same("interpolate-numeric", df, { method, columns: ["a", "d"], edges: "empty" });
    same("interpolate-numeric", df, {});
  });

  it("Pivot: one row label, header and value column, every summary, a fill, headers sorted as text, rows in the order a label first appears", () => {
    const df = dfFromRecords([
      { region: "East", quarter: "Q1", sales: 100.5, units: 3, note: "a", year: 2024 }, { region: "East", quarter: "Q2", sales: 200, units: 4, note: null, year: 2024 },
      { region: "West", quarter: "Q1", sales: 50.25, units: 1, note: "  ", year: 2023 }, { region: "West", quarter: "Q3", sales: null, units: null, note: "c", year: 2024 },
      { region: null, quarter: "Q1", sales: 10, units: 2, note: "d", year: 2024 }, { region: "East", quarter: "Q1", sales: 7, units: 5, note: "e", year: 2023 },
      { region: "North", quarter: null, sales: 30, units: 1, note: "f", year: 2024 }, { region: "North", quarter: "Q10", sales: -5.5, units: 0, note: "g", year: 2022 },
      { region: "South", quarter: "q1", sales: 42, units: 7, note: "h", year: 2024 }, { region: "East", quarter: "Q2", sales: 0.1, units: 2, note: "i", year: 2024 },
    ]);
    const base = { indexColumn: "region", pivotColumn: "quarter" };
    const sales = { ...base, valueColumn: "sales", aggFn: "sum" };
    sameMany("pivot", df, [
      ...["sum", "mean", "min", "max", "count", "first"].flatMap((aggFn) => ["sales", "units"].map((valueColumn) => ({ ...base, valueColumn, aggFn }))),
      ...["count", "first"].map((aggFn) => ({ ...base, valueColumn: "note", aggFn })),
      ...["", "0", " 7.5 ", "-1", "1e3", "0x10"].map((fillValue) => ({ ...sales, fillValue })),
      { ...base, valueColumn: "note", aggFn: "first", fillValue: "n/a" },
      { ...base, valueColumn: "units", aggFn: "count", fillValue: "0" },
      { indexColumn: "year", pivotColumn: "quarter", valueColumn: "sales", aggFn: "sum" },
      { indexColumn: "quarter", pivotColumn: "year", valueColumn: "sales", aggFn: "mean", fillValue: "0" },
    ],
    // What the Python runtime does not write, it says so instead of giving another table.
    [{ ...sales, extraIndexColumns: ["year"] }, { ...sales, extraValueColumns: ["units"] }, { ...sales, grandTotals: "rows" }, { ...sales, layout: "outline" }, { ...sales, includeBlank: true }]);
  }, 240_000);

  it("URL parsing: every part of a plain web address, query values, addresses a browser refuses, empty cells, columns named after the column", () => {
    const df = dfFromRecords([
      { "my link": "https://www.example.com" }, { "my link": "http://localhost:3000/path/to?utm_source=news&utm_medium=email#top" }, { "my link": null }, { "my link": "https://example.org/a/b/c?x=1&x=2&flag#frag" },
      { "my link": "HTTPS://Example.COM:443/Path" }, { "my link": "http://example.com:80" }, { "my link": "http://example.com?x=1" }, { "my link": "https://user:pw@example.com:8443/x?q=a+b&e=&f" },
      { "my link": "example.com" }, { "my link": "http://" }, { "my link": "mailto:a@b.com" }, { "my link": "ftp://files.example.com/pub/file.txt" }, { "my link": "https://example.com/?q=1#" }, { "my link": "  https://example.com/trimmed  " },
    ]);
    const all = ["hostname", "pathname", "protocol", "port", "search", "hash", "origin"];
    sameMany("url-parse", df, [
      { column: "my link", extract: all },
      { column: "my link", extract: ["hostname", "param:x", "param:utm_source", "param:q", "param:e", "param:f", "param:nothing"] },
      { column: "my link", extract: ["origin"] },
      { column: "my link" },
    ]);
  }, 240_000);

  it("IP address conversion: both directions, padded and mistyped addresses, numbers past 32 bits and negative, text read as parseInt reads it, a new column or the same one", () => {
    const df = dfFromRecords([
      { ip: "10.0.0.1", n: 167772161, t: "12abc" }, { ip: "192.168.1.255", n: 3232236031, t: " 7" }, { ip: " 8.8.8.8 ", n: 134744072, t: "+5" }, { ip: null, n: null, t: null }, { ip: "not an ip", n: 7, t: "x" },
      { ip: "255.255.255.255", n: 4294967295, t: "-1" }, { ip: "0.0.0.0", n: 0, t: "3.9" }, { ip: "1.2.3", n: 4294967296, t: "4294967296" }, { ip: "1.2.3.4.5", n: -1, t: "" }, { ip: " 1 . 2 . 3 . 4 ", n: 3.7, t: "  " },
      { ip: "999.1.1.1", n: 16777216.5, t: "007" }, { ip: "a.b.c.d", n: 1e10, t: "0x10" }, { ip: "01.002.3.4", n: -4294967297, t: "1,5" }, { ip: "256.0.0.1", n: 2, t: "9" },
    ]);
    sameMany("ip-convert", df, [
      { column: "ip", direction: "to-int" }, { column: "ip", direction: "to-int", newColumnName: "as_number" }, { column: "n", direction: "to-string" }, { column: "n", direction: "to-string", newColumnName: "address" },
      { column: "t", direction: "to-string", newColumnName: "address" }, { column: "ip" }, { column: "nope", direction: "to-int" }, { column: "ip", direction: "to-int", newColumnName: "" },
    ], [
      { column: "ip", direction: "to-int", newColumnName: "n" },
    ]);
    // addresses the runtime does not write: an empty group, a sign, an exponent, hexadecimal digits, characters outside ASCII
    for (const cell of ["1..2.3", "+1.2.3.4", "1e0.2.3.4", "0x10.1.1.1", "1e1.0.0.1", "١.٢.٣.٤"]) {
      sameMany("ip-convert", dfFromRecords([{ ip: cell }]), [], [{ column: "ip", direction: "to-int" }]);
    }
    sameMany("ip-convert", dfFromRecords([{ t: "٣" }]), [], [{ column: "t", direction: "to-string" }]);
    // a number of more than 15 digits
    sameMany("ip-convert", dfFromRecords([{ t: "1234567890123456" }, { t: "x" }]), [], [{ column: "t", direction: "to-string" }]);
  }, 240_000);

  it("Data type casting: numbers, whole numbers, true/false and text; commas, spaces, signs, exponents and hexadecimal, words for yes and no, a failed cast empty", () => {
    const records = [
      { code: "12", thousands: "1,234.50", note: "yes", amount: 10.5, qty: 3, flag: true }, { code: " 7 ", thousands: "12", note: "No", amount: 3, qty: 0, flag: false }, { code: "A-1", thousands: "0", note: " Y ", amount: null, qty: 1, flag: null },
      { code: "1,234", thousands: null, note: "maybe", amount: -2, qty: 2, flag: true }, { code: "", thousands: "abc", note: "", amount: 100, qty: null, flag: false }, { code: "1e3", thousands: "1 000", note: "1", amount: 0.1, qty: 7, flag: true },
      { code: "-2.9", thousands: "3.", note: "0.0", amount: 3.333333, qty: 1, flag: false }, { code: "  ", thousands: "-0", note: "on", amount: 7, qty: 0, flag: true }, { code: "+5", thousands: "1,2,3", note: "OFF", amount: 8, qty: 5, flag: false },
      { code: ".5", thousands: "7", note: "true", amount: 9, qty: 1, flag: true }, { code: "0x10", thousands: "0b101", note: "T", amount: 12345678901, qty: 0, flag: null }, { code: "0o17", thousands: "5", note: "f", amount: -1.5, qty: 2, flag: false },
    ];
    // true/false is a column of its own kind (dfFromRecords would turn it into text)
    const flags = records.map((r) => r.flag ?? null);
    const base = dfFromRecords(records.map((r) => Object.fromEntries(Object.entries(r).filter(([key]) => key !== "flag"))));
    const df: DataFrame = { ...base, columns: [...base.columns, { name: "flag", type: "boolean", values: flags }] };
    const to = (targetType: string, onFailure = "null") => ({ targetType, onFailure });
    sameMany("cast-type", df, [
      { columns: { code: to("int64"), thousands: to("float64"), note: to("boolean"), amount: to("string") } },
      { columns: { amount: to("int64"), qty: to("boolean"), flag: to("string"), code: to("float64") } },
      { columns: { qty: to("string"), flag: to("int64"), note: to("float64") } },
      { columns: JSON.stringify({ code: to("int64") }) },
      { columns: { nope: to("int64"), code: to("float64") } },
      { columns: {} },
      { columns: "not json" },
    ], [
      { columns: { code: to("float64", "keep_original") } },
      { columns: { code: to("time") } },
      { columns: { code: to("int64") }, rules: [{ match: "name", pattern: "c", targetType: "float64" }] },
    ]);
    // a whole number the runtime cannot hold (Infinity, past 64 bits), text outside ASCII
    for (const cell of ["Infinity", "-Infinity", "1e30", "٣"]) {
      sameMany("cast-type", dfFromRecords([{ x: cell }]), [], [{ columns: { x: to("int64") } }]);
    }
  }, 240_000);

  it("Automated Schema Discovery: the type each column's values say, as the step gives it, and its notes; a code with a leading zero stays text; a column called a date holds what is a moment and nothing else (D-66)", () => {
    // a table read from a file: every column but the two of numbers holds text (dfFromRecords would turn a text of numbers into numbers)
    const text = (name: string, values: (string | null)[]) => ({ name, type: "string" as const, values });
    const df: DataFrame = {
      rowCount: 5,
      columns: [
        text("n", ["10", "2.50", "", "-3", "0"]), text("code", ["007", "010", "123", "9", "500"]), text("tag", ["a", "b", "c", "", "d"]),
        { name: "whole", type: "int64", values: [1, 2, 3, 4, 5] }, { name: "ratio", type: "float64", values: [1.5, null, 3, 4.25, 0.1] },
        text("day", ["2024-01-05", "2024-02-29", "", "2024-12-31", "2024-03-10"]), text("moment", ["2024-01-05 10:11:12", "2024-02-29T08:30:00Z", "", "2023-12-31 23:59", "2024-03-10"]),
        text("big", ["12345678901234567890", "1", "2", "3", "4"]), text("yes", ["true", "false", "true", "false", "true"]), text("sep", ["1,234.50", "12", "0", "abc", "3."]),
        text("room", ["Room 5", "Room 6", "", "Room 7", "Room 8"]), text("words", ["5 Jan 2024", "March 5, 2021", "", "Tue, 05 Mar 2024 10:11:12 GMT", "Dec 25 2024"]),
      ],
    };
    sameMany("schema-discovery", df, [
      {},
      { overrideTypes: { code: "int64", n: "float64" } },
      { overrideTypes: { sep: "float64", tag: "string", whole: "int64" } },
      { overrideTypes: { day: "datetime", ratio: "string" } },
      { overrideTypes: JSON.stringify({ day: "datetime", ratio: "string" }) },
      { overrideTypes: { n: "boolean", yes: "boolean", whole: "boolean" } },
      // a type that is not one of those the settings offer is not given: the column is what its values say (nothing is called unknown)
      { overrideTypes: { nope: "float64", n: "unknown", tag: "unknown" } },
      { overrideTypes: "not json" },
      // numbers written as text, words, a date with a time, and the text of a date that is no date, called dates: what is no moment is empty, and the step counts them
      { overrideTypes: { n: "datetime", code: "datetime", tag: "datetime", moment: "datetime", sep: "datetime", yes: "datetime", room: "datetime", words: "datetime" } },
      { overrideTypes: { whole: "datetime", ratio: "datetime", big: "datetime" } },
      // numbers, truth values and text made text
      { overrideTypes: { whole: "string", ratio: "string", yes: "string", n: "string", day: "string" } },
      // a column of texts a browser reads as dates and the steps do not (Room 5) is left as it was, with the note; a column of month names and years is dates
      { overrideTypes: {} },
    ], [], true);
    // a text a browser reads as a date by rules of its own is decided by them (D-66: V8's reader, ported): the type the column gets is the browser's (the tables are built by hand, as a file's are: a column of
    // texts is typed as text, where dfFromRecords would call a column of "Room 5" dates)
    for (const column of [["Room 5", "Room 6"], ["5 Jan 2024", "6 Jan 2024"], ["12", "A-1"], ["1a", "1b"], ["2024-01-05", "Room 5"], ["Room 5", "x"], ["12", "A-1", "words"], ["2024-13-01", "Room 5"], ["2024-01-05", "2024-01-32"], ["Jan 5", "Feb 6"], ["Sat 5 May", "Sun 6 May"]]) {
      try {
        sameMany("schema-discovery", { rowCount: column.length, columns: [text("x", column)] }, [{}, { overrideTypes: { x: "datetime" } }], [], true);
      } catch (error) {
        throw new Error(`the column ${JSON.stringify(column)}: ${String(error)}`);
      }
    }
    // a date at the end of what a browser holds is read by the clock of the machine: the runtime does not decide it
    sameMany("schema-discovery", { rowCount: 2, columns: [text("x", ["Sep 13 275760 10:00", "Sep 13 275760 11:00"])] }, [], [{}]);
  }, 240_000);

  it("Automated Schema Discovery: a column the table holds as dates stays dates, and the numbers beside it become decimals (D-65, D-66)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-prepflow-"));
    const script = [
      PYTHON_RUNTIME.trim(),
      "frame = pd.DataFrame({'d': pd.to_datetime([1704412800000, None, 1706659200000], unit='ms'), 'n': [1, 2, 3], 't': ['2024-01-05', None, '2024-02-29']})",
      "result, log = _apply_step('schema-discovery', [frame], {}, [])",
      "epoch = pd.Timestamp('1970-01-01')",
      "json.dump({'dtypes': [str(t) for t in result.dtypes], 'moments': [None if pd.isna(v) else int((v - epoch) // pd.Timedelta(milliseconds=1)) for v in result['d']], 'text': [None if pd.isna(v) else v for v in result['t']], 'log': log}, open('out.json', 'w', encoding='utf-8'))",
    ].join("\n");
    fs.writeFileSync(path.join(dir, "run.py"), script, "utf-8");
    try {
      execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe" });
    } catch (error) {
      throw new Error(`schema-discovery failed in Python: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-6).join("\n")}`);
    }
    const python = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as { dtypes: string[]; moments: (number | null)[]; text: (string | null)[]; log: string[] };
    fs.rmSync(dir, { recursive: true, force: true });
    // the same table in the browser: the dates are moments, the text a text; the step keeps the dates, writes the whole numbers as decimals and leaves the text of days as text
    const table: DataFrame = {
      columns: [{ name: "d", type: "datetime", values: [1704412800000, null, 1706659200000] }, { name: "n", type: "int64", values: [1, 2, 3] }, { name: "t", type: "string", values: ["2024-01-05", null, "2024-02-29"] }],
      rowCount: 3,
    } as DataFrame;
    const js = getTransform("schema-discovery")!.fitTransform(table, {} as never).result.df;
    expect(js.columns.map((c) => c.type)).toEqual(["datetime", "float64", "datetime"]);
    expect(js.columns[0].values, "the dates stay the moments they were").toEqual([1704412800000, null, 1706659200000]);
    expect(python.dtypes[0], "the column of dates stays one").toMatch(/^datetime64/);
    expect(python.moments).toEqual([1704412800000, null, 1706659200000]);
    expect(python.dtypes[1], "whole numbers called decimals").toBe("float64");
    expect(python.text, "a text of days keeps what it says").toEqual(["2024-01-05", null, "2024-02-29"]);
    expect(python.log[0]).toBe("Updated types for 2 columns");
  }, 120_000);

  it("Extract text: groups, group 0, flags, numbers as text, optional groups, replacing a column", () => {
    const df = dfFromRecords([{ s: "order A-12 shipped", n: 5551234 }, { s: "no code here", n: 42 }, { s: null, n: null }, { s: "b-7 and C-9", n: 7 }]);
    same("regex-extract", df, { column: "s", pattern: "([A-Z])-(\\d+)", flags: "", groupIndex: 2, newColumnName: "num" });
    same("regex-extract", df, { column: "s", pattern: "([A-Z])-(\\d+)", flags: "i", groupIndex: 1, newColumnName: "letter" });
    same("regex-extract", df, { column: "s", pattern: "[A-Z]-\\d+", flags: "", groupIndex: 0, newColumnName: "code" });
    same("regex-extract", df, { column: "s", pattern: "([A-Z])-\\d+", flags: "g", groupIndex: 1, newColumnName: "first" });
    same("regex-extract", df, { column: "n", pattern: "^(\\d{3})", flags: "", groupIndex: 1, newColumnName: "prefix" });
    same("regex-extract", df, { column: "s", pattern: "ab(c)?", flags: "", groupIndex: 1, newColumnName: "opt" });
    same("regex-extract", df, { column: "s", pattern: "([A-Z])-\\d+", flags: "", groupIndex: 1, newColumnName: "s", removeOriginal: false });
    same("regex-extract", df, { column: "s", pattern: "([A-Z])-\\d+", flags: "", groupIndex: 1, newColumnName: "x", removeOriginal: true });
  });

  it("Date parts: read as written, every part, the weekday counted from Sunday", () => {
    const df = dfFromRecords([{ d: "2024-03-05 23:30:15", k: 1 }, { d: "2024-12-31", k: 2 }, { d: "03/05/2024", k: 3 }, { d: "2024-03-03", k: 4 }, { d: "2024-03-09 06:00:00", k: 5 }, { d: null, k: 6 }, { d: "not a date", k: 7 }]);
    same("extract-date-parts", df, { columns: ["d"], components: ["year", "month", "day", "hour", "minute", "second", "weekday", "quarter", "unix_ms", "is_weekend"] });
    same("extract-date-parts", df, { columns: ["d"], components: ["year", "month"], removeOriginal: true });
  });

  it("Fill forward and backward: each direction, a limit, chosen columns", () => {
    const df = dfFromRecords([{ a: null, b: "x" }, { a: 1, b: null }, { a: null, b: null }, { a: null, b: "y" }, { a: 5, b: null }]);
    for (const direction of ["forward", "backward", "both"]) same("fill-forward-backward", df, { direction });
    same("fill-forward-backward", df, { direction: "forward", limit: 1 });
    same("fill-forward-backward", df, { direction: "both", limit: 1 });
    same("fill-forward-backward", df, { direction: "forward", columns: ["a"] });
  });

  it("Remove constant columns: one value with empty cells aside, kept columns, a table too small to judge", () => {
    const df = dfFromRecords([{ same: "x", one: 5, vary: 1, kept: "k", allnull: null }, { same: "x", one: null, vary: 2, kept: "k", allnull: null }, { same: "x", one: 5, vary: 3, kept: "k", allnull: null }]);
    same("drop-constant-columns", df, {});
    same("drop-constant-columns", df, { ignoreColumns: ["kept", "same"] });
    same("drop-constant-columns", dfFromRecords([{ a: 1, b: "x" }]), {});
  });

  it("Checks: the same verdict as the steps, for each way a check can fail or hold", () => {
    const verdict = (stepId: string, df: DataFrame, params: Record<string, unknown>) => {
      const jsPassed = getTransform(stepId)!.fitTransform(df, params as never).result.assertionPassed !== false;
      let pythonPassed = true;
      try {
        both(stepId, df, params);
      } catch (error) {
        if (!/failed in Python/.test(String((error as Error).message))) throw error;
        pythonPassed = false;
      }
      expect(pythonPassed, `${stepId} ${JSON.stringify(params)}`).toBe(jsPassed);
    };
    const gappy = dfFromRecords([{ a: 1, b: "x" }, { a: null, b: "" }, { a: 3, b: null }]);
    verdict("assert-not-null", gappy, { columns: ["a"], failureMode: "error" });
    verdict("assert-not-null", gappy, { columns: ["b"], failureMode: "error" });
    verdict("assert-not-null", dfFromRecords([{ a: 1 }, { a: 2 }]), { failureMode: "error" });
    verdict("assert-not-null", gappy, { columns: ["a", "ghost"], failureMode: "error" });
    const numbers = dfFromRecords([{ n: 0, t: "x" }, { n: 5, t: "y" }, { n: 10, t: "z" }, { n: null, t: "w" }]);
    verdict("assert-range", numbers, { columns: ["n"], min: 0, max: 10, inclusive: true });
    verdict("assert-range", numbers, { columns: ["n"], min: 0, max: 10, inclusive: false });
    verdict("assert-range", numbers, { columns: ["n"], min: 1 });
    verdict("assert-range", numbers, { columns: ["n"], max: 9, inclusive: true });
    verdict("assert-range", numbers, { columns: ["t"], min: 0 });
    verdict("assert-range", numbers, { columns: ["ghost"], min: 0 });
    const ids = dfFromRecords([{ id: 1, k: "a", g: "x" }, { id: 2, k: "a", g: "y" }, { id: null, k: "b", g: "x" }, { id: null, k: "b", g: null }, { id: 2, k: "c", g: "x" }]);
    verdict("assert-unique", ids, { columns: ["id"], compoundKey: false });
    verdict("assert-unique", ids, { columns: ["k"], compoundKey: false });
    verdict("assert-unique", ids, { columns: ["k", "g"], compoundKey: true });
    verdict("assert-unique", ids, { columns: ["id", "k"], compoundKey: true });
    verdict("assert-unique", dfFromRecords([{ id: 1 }, { id: null }, { id: null }]), { columns: ["id"], compoundKey: false });
    verdict("assert-unique", ids, { columns: ["ghost"], compoundKey: false });
  });

  it("Keep or remove rows by position: rows are numbered from 0", () => {
    const df = dfFromRecords(Array.from({ length: 10 }, (_, i) => ({ n: i })));
    for (const action of ["keep", "remove"]) {
      same("keep-rows", df, { action, part: "top", count: 3 });
      same("keep-rows", df, { action, part: "bottom", count: 2 });
      same("keep-rows", df, { action, part: "range", start: 3, count: 4 });
      same("keep-rows", df, { action, part: "range", start: 8, count: 5 });
      same("keep-rows", df, { action, part: "alternate", start: 1, count: 2, skip: 1 });
      same("keep-rows", df, { action, part: "top", count: 0 });
    }
  });

  it("Normalize values within a delimited cell: the output delimiter, dedupe, unmapped tokens, empty and missing cells", () => {
    const df = dfFromRecords([
      { fuel: "gas, gasoline" }, { fuel: "Gasoline" }, { fuel: "DIESEL;gas" }, { fuel: "diesel,  Diesel , bio" }, { fuel: null }, { fuel: "" }, { fuel: " , ," }, { fuel: "petrol,petrol,PETROL" },
      { fuel: "a,b,,c" }, { fuel: "  GASOLINE  " }, { fuel: "x, gas, y, gasoline, x" }, { fuel: "tab\tgas" }, { fuel: "gas\u00a0,\u00a0petrol" }, { fuel: "gas,\ufeff" },
    ]);
    const mappings = [{ fromValues: ["gas", "gasoline", "petrol"], toValue: "Gasoline" }, { fromValues: ["Diesel", " bio "], toValue: "Diesel" }];
    for (const params of [
      { column: "fuel", mappings },
      { column: "fuel", mappings, outputDelimiter: " / " },
      { column: "fuel", mappings, delimiter: ";", outputDelimiter: ";" },
      { column: "fuel", mappings, unmappedBehavior: "drop_token" },
      { column: "fuel", mappings, unmappedBehavior: "drop_token", dedupe: false },
      { column: "fuel", mappings, dedupe: false, outputDelimiter: "|" },
      { column: "fuel", mappings, outputDelimiter: "" },
      { column: "fuel", mappings: [{ fromValues: ["a"], toValue: "" }, { fromValues: ["b", "A"], toValue: "B" }] },
    ]) same("normalize-delimited-tokens", df, params);
    // numbers written into the cell as the browser writes them
    same("normalize-delimited-tokens", dfFromRecords([{ fuel: 1 }, { fuel: 2.5 }, { fuel: 3 }, { fuel: null }]), { column: "fuel", mappings: [{ fromValues: ["1"], toValue: "one" }, { fromValues: ["3"], toValue: "three" }] });
  });

  it("Stopword removal: the step's own 179 words (not scikit-learn's), extra words as the field writes them, joined or as a JSON list", () => {
    const df = dfFromRecords([
      { text: "The quick brown fox jumps over the lazy dog" }, { text: "  leading and   trailing  " }, { text: null }, { text: "" }, { text: "   " }, { text: "THE AND OF" },
      { text: "It's not what you think, isn't it?" }, { text: "don't stop" }, { text: "one\ttwo\nthree\r\nfour" }, { text: "customword and other" }, { text: "Hello, World!" }, { text: "I'll be there" },
      { text: "tab\u000bvertical the" }, { text: "the\u00a0cat\u00a0a dog" }, { text: "get got very cannot" }, { text: "the café" }, { text: "the cat\u0001s" }, { text: '["the","cat"]' }, { text: "[not json the cat" },
    ]);
    for (const params of [
      { column: "text" },
      { column: "text", outputFormat: "array-json" },
      { column: "text", customStopwords: "customword, QUICK" },
      { column: "text", customStopwords: ["customword", "QUICK"], outputFormat: "array-json" },
      { column: "text", customStopwords: " , ," },
      { column: "text", customStopwords: "xyz" },
    ]) same("remove-stopwords", df, params);
  });

  // The nine steps whose Python used to differ (docs/mvs/decisions.md D-47): the splits and samplers draw from the browser's own stream, the outlier steps and the encoders
  // learn the same bounds and tallies, and hashing and the polynomial steps name and place their new columns as the browser does.
  const messyRecords = (rows: number, seed: number) => {
    let s = seed;
    const next = () => (s = (Math.imul(1103515245, s) + 12345) & 0x7fffffff) / 0x7fffffff;
    const cities = ["Köln", "Zürich", "oslo", "Zürich", "Lima", "Kyiv", "😀 town", "Oslo"];
    return (
      Array.from({ length: rows }, (_, i) => ({
        id: i + 1,
        a: i % 11 === 5 ? null : Math.round((next() - 0.5) * 2000) / 100,
        b: i % 13 === 4 ? null : Math.round(next() * 5000) / 10 + (i === 3 ? 4000 : 0),
        n: i % 9,
        city: i % 10 === 7 ? null : cities[Math.floor(next() * cities.length)],
        flag: i % 6 === 0 ? null : next() < 0.5,
        y: i % 17 === 2 ? null : next() < 0.3 ? 1 : 0,
        label: ["x", "y", "y", "z", "y", "x", "y", "y"][i % 8],
        score: i % 14 === 3 ? null : Math.round(next() * 1000) / 10,
      }))
    );
  };
  // true/false cells as a boolean column (dfFromRecords reads true and false as numbers)
  const messy = (rows: number, seed: number): DataFrame => {
    const df = dfFromRecords(messyRecords(rows, seed));
    const records = messyRecords(rows, seed);
    return { ...df, columns: df.columns.map((c) => (c.name === "flag" ? { name: "flag", type: "boolean" as const, values: records.map((r) => (r as unknown as Record<string, boolean | null>).flag) } : c)) };
  };

  it("Outlier Detection and Outlier Treatment: z-score, the small-sample rule, IQR and percentiles; flag, remove or cap", { timeout: 400_000 }, () => {
    for (const rows of [40, 9, 6]) {
      const df = messy(rows, 11 + rows);
      for (const params of [
        { method: "zscore", threshold: 1.5, mode: "flag" },
        { method: "zscore", threshold: 2, mode: "remove", columns: ["a", "b"] },
        { method: "iqr", threshold: 1.5, mode: "flag", columns: ["b", "city"] },
        { method: "iqr", threshold: 0.5, mode: "remove" },
      ]) close("outlier-flag", df, params);
      for (const params of [
        { method: "z_score", zThreshold: 1.2, action: "flag_only", columns: ["a"] },
        { method: "z_score", zThreshold: 1.2, action: "cap_values" },
        { method: "iqr", iqrMultiplier: 1, action: "remove_rows", columns: ["a", "b"] },
        { method: "iqr", iqrMultiplier: 0.3, action: "cap_values", columns: ["b"] },
        { method: "percentile_winsorize", winsorizeLowerPct: 10, winsorizeUpperPct: 90, action: "cap_values" },
        { method: "percentile_winsorize", winsorizeLowerPct: 5, winsorizeUpperPct: 95, action: "flag_only" },
        { method: "percentile_winsorize", winsorizeLowerPct: 20, winsorizeUpperPct: 80, action: "remove_rows", columns: ["a"] },
      ]) close("outlier-treatment", df, params);
    }
    // a column of one value has a spread of 1, and a small sample whose deviations are all 0 falls back to the mean
    close("outlier-flag", dfFromRecords([{ v: 5 }, { v: 5 }, { v: 5 }, { v: 5 }, { v: 9 }]), { method: "zscore", threshold: 3, mode: "flag" });
    close("outlier-flag", dfFromRecords(Array.from({ length: 12 }, () => ({ v: 0.1 }))), { method: "zscore", threshold: 3, mode: "flag" });
  });

  it("Hashing encode: the browser's hash, the new columns in the column's place, empty cells empty, accents, emoji and true/false", () => {
    const df = messy(30, 5);
    for (const params of [{ numBits: 4 }, { numBits: 5, columns: ["city"] }, { numBits: 4, columns: ["flag", "label"] }]) same("hashing-encode", df, params);
  });

  it("Polynomial features: pairs, squares, triples, interactions only, the limit, empty cells, every number column", { timeout: 400_000 }, () => {
    const df = messy(25, 3);
    for (const params of [
      { degree: 2, columns: ["a", "b"] },
      { degree: 2, columns: ["a", "b", "score"], interactionOnly: true },
      { degree: 3, columns: ["a", "b", "n"] },
      { degree: 3, columns: ["a", "b", "n"], interactionOnly: true, maxFeatures: 3 },
      { degree: 2 },
      { degree: 3, maxFeatures: 7 },
    ]) close("polynomial-features", df, { maxFeatures: 200, interactionOnly: false, ...params });
  });

  it("Target and weight-of-evidence encoding: smoothing, an empty target cell, an empty category, unseen categories, out-of-fold target means", { timeout: 400_000 }, () => {
    const df = messy(60, 9);
    for (const params of [
      { _targetColumn: "score", smoothingK: 5 },
      { _targetColumn: "b", smoothingK: 0, columns: ["city", "label"] },
      { _targetColumn: "y", smoothingK: 3, columns: ["flag", "city"] },
      { _targetColumn: "y", smoothingK: 4, folds: 3, seed: 7, columns: ["city", "label"] },
      { _targetColumn: "score", smoothingK: 2, folds: 5, columns: ["label"] },
    ]) close("target-encode", df, params);
    for (const params of [{ _targetColumn: "y" }, { _targetColumn: "y", epsilon: 0.1, columns: ["label", "city"] }, { _targetColumn: "y", epsilon: 2, columns: ["flag"] }]) close("woe-encode", df, params);
  });

  it("Random under- and over-sampling, and the dataset split: the browser's own random stream, so the same seed keeps the same rows", { timeout: 400_000 }, () => {
    const df = messy(70, 21);
    for (const params of [{ _targetColumn: "label", randomSeed: 5 }, { _targetColumn: "label", randomSeed: 99, targetRatio: 0.5 }, { _targetColumn: "y", randomSeed: -3, targetRatio: 0.25 }]) {
      same("random-undersample", df, params);
      same("random-oversample", df, params);
    }
    for (const params of [
      { randomSeed: 7 },
      { randomSeed: 123456789, trainFraction: 0.6, valFraction: 0.3 },
      { splitMode: "sequential", trainFraction: 0.8, valFraction: 0.1 },
      { splitMode: "stratified", _targetColumn: "label", randomSeed: 3 },
      { splitMode: "stratified", _targetColumn: "y", randomSeed: 11, trainFraction: 0.5, valFraction: 0.25 },
    ]) same("split-dataset", df, params);
  });

  it("A table that has been split is resampled on its train rows, the validation and test rows following unchanged", () => {
    const split = dfFromRecords(Array.from({ length: 60 }, (_, i) => ({ id: i, x: i % 7, label: i % 5 === 0 ? "rare" : "common", split: i % 10 < 6 ? "train" : i % 10 < 8 ? "val" : "test" })));
    for (const stepId of ["random-undersample", "random-oversample"]) {
      const params = { _targetColumn: "label", randomSeed: 8 };
      // what the graph does in the browser: the step on the train rows alone, then the rest as it was
      const onTrainRows = (df: DataFrame) => {
        const rows = trainRowsOf(df)!;
        return appendRowsByName(getTransform(stepId)!.fitTransform(rows.train, params as never).result.df, rows.rest);
      };
      same(stepId, split, params, onTrainRows);
    }
  });

  it("Custom column: the formula language (Yes/No words, numbers written as text, empty cells, IF, rounding, joins) gives the same cells", () => {
    const df = dfFromRecords([
      { id: 1, price: 10.5, qty: 3, plan: "Pro", note: "12" },
      { id: 2, price: 0, qty: 5, plan: "free", note: " 7 " },
      { id: 3, price: null, qty: 2, plan: "Pro", note: "n/a" },
      { id: 4, price: 99.99, qty: null, plan: null, note: "1,200" },
      { id: 5, price: 2.675, qty: 4, plan: "Team", note: "" },
    ]);
    for (const formula of ["ROUND([price] * [qty], 2)", 'IF([plan] == "Pro", "paid", "other")', "[note] * 2", '[plan] + " / " + [id]', "[price] / SUM([price])", "COUNTIF([qty] > 2)", 'IFNULL([plan], "none")']) {
      const run = same("derive-column", df, { outputName: "result", formulaExpression: formula });
      expect(run.jsColumns[run.jsColumns.length - 1]).toBe("result");
    }
    // a column that replaces another moves to the end, as in the app
    expect(same("derive-column", df, { outputName: "price", formulaExpression: "[price] * 2" }).jsColumns).toEqual(["id", "qty", "plan", "note", "price"]);
  });
});
