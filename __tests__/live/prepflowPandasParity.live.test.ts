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

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

/** What the step gives in the browser, and what the generated Python gives, as { columns, rows }. */
function both(stepId: string, df: DataFrame, params: Record<string, unknown>) {
  const js = getTransform(stepId)!.fitTransform(df, params as never).result.df;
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

function same(stepId: string, df: DataFrame, params: Record<string, unknown>) {
  const { jsColumns, jsRows, python } = both(stepId, df, params);
  expect(python.columns, `${stepId} ${JSON.stringify(params)} columns`).toEqual(jsColumns);
  expect(python.rows, `${stepId} ${JSON.stringify(params)} rows`).toEqual(jsRows);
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
