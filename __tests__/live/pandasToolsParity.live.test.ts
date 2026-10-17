// Opt-in: the Python the Transform window's code view shows for the other tools (lib/dataHub/transform/codegen/pandasTools.ts) must give the same table as the steps do in the app.
// Each case runs the generated script in a real Python with pandas over a CSV of awkward values and compares column names and every cell with the JavaScript result. Skipped unless
// DLWAY_LIVE_PYTHON=1 (needs `python` with pandas and numpy on the PATH).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { compilePandasSteps } from "../../lib/dataHub/transform/codegen/pandas";
import type { ColumnType, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";
const q = (v: unknown) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

type Cell = string | number | boolean | null;
const table = (columns: Record<string, Cell[]>, types: Record<string, ColumnType> = {}): DataFrame => {
  const names = Object.keys(columns);
  const rowCount = columns[names[0]].length;
  return {
    rowCount,
    columns: names.map((name) => {
      const values = columns[name];
      const present = values.filter((v) => v !== null);
      const type: ColumnType = types[name] ?? (present.length > 0 && present.every((v) => typeof v === "number") ? (present.every((v) => Number.isInteger(v)) && present.length === values.length ? "int64" : "float64") : present.length > 0 && present.every((v) => typeof v === "boolean") ? "boolean" : "string");
      return { name, type, values };
    }),
  };
};

const csvOf = (df: DataFrame) => [df.columns.map((c) => q(c.name)).join(","), ...Array.from({ length: df.rowCount }, (_, i) => df.columns.map((c) => q(c.values[i])).join(","))].join("\n") + "\n";

async function both(df: DataFrame, steps: PipelineStep[], second: Record<string, DataFrame> = {}) {
  const pipeline: PreprocessingPipeline = { id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
  const secondaryInputs: Record<string, DataFrame[]> = {};
  for (const s of steps) {
    const id = (s.params as { secondaryDatasetId?: string }).secondaryDatasetId;
    if (id && second[id]) secondaryInputs[s.id] = [second[id]];
  }
  const run = await PipelineRunner.fitTransform(pipeline, df, { secondaryInputs });
  const js = run.df;
  const generated = compilePandasSteps(steps);
  expect(generated.blockedAtStepId, "the code view stopped before a step").toBeNull();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-pandas-tools-"));
  fs.writeFileSync(path.join(dir, "data.csv"), csvOf(df));
  for (const [id, table] of Object.entries(second)) fs.writeFileSync(path.join(dir, `${id}.csv`), csvOf(table));
  const dump = [
    "import json",
    "def _plain(v):",
    "    if v is None or v is pd.NA or v is pd.NaT: return None",
    "    if isinstance(v, float) and v != v: return None",
    "    if isinstance(v, str) and v == '': return None  # a CSV cannot tell an empty text from a missing cell",
    "    return v.item() if hasattr(v, 'item') else v",
    "json.dump({'columns': [str(c) for c in df.columns], 'rows': [[_plain(v) for v in r] for r in df.itertuples(index=False)]}, open('out.json', 'w'), allow_nan=False)",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "run.py"), `${generated.code}\n${dump}\n`);
  let stdout = "";
  try {
    stdout = execFileSync("python", ["-I", "-X", "utf8", "run.py"], { cwd: dir, stdio: "pipe" }).toString("utf8");
  } catch (error) {
    throw new Error(`Python failed: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-8).join("\n")}\n${generated.code!.split("\n").slice(-6).join("\n")}`);
  }
  const python = JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) as { columns: string[]; rows: unknown[][] };
  fs.rmSync(dir, { recursive: true, force: true });
  const jsRows = Array.from({ length: js.rowCount }, (_, i) => js.columns.map((c) => (c.values[i] === undefined || c.values[i] === "" ? null : c.values[i])));
  return { jsColumns: js.columns.map((c) => c.name), jsRows, python, stdout, log: run.log };
}

async function same(df: DataFrame, steps: PipelineStep[], label: string, tolerance = 0, second: Record<string, DataFrame> = {}) {
  const { jsColumns, jsRows, python } = await both(df, steps, second);
  expect(python.columns, `${label}: columns`).toEqual(jsColumns);
  expect(python.rows.length, `${label}: rows`).toBe(jsRows.length);
  jsRows.forEach((row, r) =>
    row.forEach((expected, c) => {
      const actual = python.rows[r][c];
      const equal = typeof expected === "number" && typeof actual === "number" && tolerance > 0 ? Math.abs(expected - actual) <= tolerance * Math.max(1, Math.abs(expected)) : actual === expected;
      if (!equal) throw new Error(`${label}: column "${jsColumns[c]}" row ${r}: JavaScript ${JSON.stringify(expected)}, Python ${JSON.stringify(actual)}`);
    }),
  );
}

const step = (transformId: string, params: Record<string, unknown>, id = transformId): PipelineStep => ({ id, transformId, params, enabled: true });

const people = () =>
  table({
    id: [1, 2, 3, 4, 5, 6, 7, 8],
    name: ["Ann", "Bob", "Ann", null, "Cy", "Bob", "Ann", "Dee"],
    team: ["red", "red", "blue", "blue", "red", null, "blue", "red"],
    score: [10.5, 8, 10.5, null, 3.25, 8, 10.5, -2],
    note: ["12", " 7 ", "1,200", "abc", null, "3.5", "12", ""],
  });

describe.skipIf(!ENABLED)("the Python code view matches the steps, tool by tool", { timeout: 300_000 }, () => {
  it("group by keeping every row: each row gets its group's result, a result named like a column replaces it", async () => {
    const df = table({ g: ["a", "a", "b", null, "a", "b", "c", null], flag: [true, false, true, null, true, false, null, false], qty: [10.5, null, 4, 7.25, 2, null, null, 1.5], tag: ["x", "y", null, "z", "x", "y", null, "z"] });
    for (const fn of ["count", "count_distinct", "sum", "avg", "min", "max", "median", "std_dev", "first", "last"]) {
      for (const groupBy of [["g"], ["g", "flag"]]) await same(df, [step("aggregate-group-by", { groupByColumns: groupBy, aggregations: [{ column: "qty", function: fn, outputName: "out" }], keepAllRows: true })], `${fn} of qty by ${groupBy.join(", ")}, every row kept`, 1e-9);
    }
    for (const fn of ["count", "count_distinct", "first", "last"]) await same(df, [step("aggregate-group-by", { groupByColumns: ["g"], aggregations: [{ column: "tag", function: fn, outputName: "out" }], keepAllRows: true })], `${fn} of tag, every row kept`);
    await same(df, [step("aggregate-group-by", { groupByColumns: ["g"], aggregations: [{ column: "qty", function: "sum", outputName: "total" }, { column: "qty", function: "avg", outputName: "qty" }], keepAllRows: true })], "two results, one replacing qty", 1e-9);
  });

  it("row tools: reverse, keep or remove by position, keep duplicates, count, drop empty and constant", async () => {
    await same(people(), [step("reverse-rows", {})], "reverse");
    for (const action of ["keep", "remove"]) {
      for (const [part, count, start, skip] of [["top", 3, 0, 1], ["bottom", 2, 0, 1], ["range", 3, 2, 1], ["alternate", 2, 1, 1], ["alternate", 1, 0, 2], ["top", 0, 0, 1], ["top", 50, 0, 1], ["range", 4, 6, 1]] as const) {
        await same(people(), [step("keep-rows", { action, part, count, start, skip })], `keep-rows ${action} ${part} ${count} ${start} ${skip}`);
      }
    }
    for (const columns of [[], ["name"], ["name", "team"], ["nope"]]) for (const keep of ["all", "extra"]) await same(people(), [step("keep-duplicates", { columns, keep })], `keep-duplicates ${columns} ${keep}`);
    await same(people(), [step("count-rows", { outputName: "How many" })], "count");
    const empty = table({ a: [1, null, null, 2], b: [null, null, null, null], c: ["x", null, null, "y"], d: [null, null, null, 5], e: [1, 2, 3, 4] });
    for (const direction of ["rows", "columns", "both"]) for (const threshold of [1, 0.5, 0.75]) await same(empty, [step("drop-empty-records", { direction, threshold })], `drop-empty ${direction} ${threshold}`);
    const constant = table({ k: [1, 1, 1, 1], v: [1, 2, 3, 4], e: [null, null, null, null], s: ["a", "a", null, "a"], keepme: [7, 7, 7, 7] });
    await same(constant, [step("drop-constant-columns", { ignoreColumns: ["keepme"] })], "drop-constant");
    await same(constant, [step("drop-constant-columns", {})], "drop-constant none ignored");
  });

  it("column tools: duplicate, index", async () => {
    await same(people(), [step("duplicate-column", { column: "name" })], "duplicate");
    await same(people(), [step("duplicate-column", { column: ["team"], outputName: "id" })], "duplicate with a taken name");
    await same(people(), [step("duplicate-column", { column: "missing" })], "duplicate of a column that is not there");
    for (const position of ["start", "end"]) await same(people(), [step("index-column", { outputName: "n", start: 1, step: 1, position })], `index ${position}`);
    await same(people(), [step("index-column", { outputName: "id", start: 0.5, step: 0.25, position: "end" })], "index replacing a column, with decimals");
    await same(people(), [step("index-column", {})], "index with the defaults");
  });

  it("fill down and up, with limits and chosen columns", async () => {
    const gaps = table({ a: [1, null, null, 4, null, null, null, 8], b: ["x", null, "y", null, null, "z", null, null], c: [null, null, 3, null, 5, null, null, null] });
    for (const direction of ["forward", "backward", "both"]) for (const limit of [0, 1, 2]) await same(gaps, [step("fill-forward-backward", { direction, limit })], `fill ${direction} ${limit}`);
    await same(gaps, [step("fill-forward-backward", { direction: "forward", columns: ["b"] })], "fill one column");
  });

  it("shape: transpose, headers as first row and back", async () => {
    const small = table({ k: ["a", "b", "a", "c"], x: [1, 2, 3, 4], y: [10.5, null, 30, 40] });
    await same(small, [step("transpose", {})], "transpose");
    await same(small, [step("transpose", { firstColumnAsHeaders: true })], "transpose with the first column as headers");
    await same(small, [step("demote-header", {})], "demote");
    const headed = table({ c1: ["id", "1", "2", "3"], c2: ["name", "Ann", "Bob", null], c3: ["", "x", "y", "z"], c4: ["id", "9", "8", "7"] }, { c1: "string", c2: "string", c3: "string", c4: "string" });
    await same(headed, [step("promote-header", { rowIndex: 0 })], "promote 0");
    await same(headed, [step("promote-header", { rowIndex: 1 })], "promote 1");
    await same(headed, [step("promote-header", { rowIndex: 9 })], "promote past the end");
    await same(headed, [step("promote-header", { rowIndex: 0 }), step("demote-header", {})], "promote then demote");
  });

  it("values: round, arithmetic, find and replace", async () => {
    const numbers = table({ a: [1.005, 2.675, -1.005, 0.5, -0.5, 1234.5678, 1e-7, 4.5e-7, null, 2.5, -2.5, 99.99, 0], b: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], t: ["1.005", " 2.5 ", "abc", "1,234.567", null, "", "-7.77", "0.5", "x1", "3", "4", "5", "6"] }, { t: "string" });
    for (const mode of ["nearest", "up", "down"]) for (const decimals of [0, 1, 2, 3, 7]) await same(numbers, [step("round-numbers", { columns: [], decimals, mode })], `round ${mode} ${decimals}`);
    await same(numbers, [step("round-numbers", { columns: ["t"], decimals: 1, mode: "nearest" })], "round a text column");
    for (const [operation, value] of [["add", 2.5], ["subtract", 1], ["multiply", 0.1], ["divide", 4], ["divide", 0], ["power", 2], ["modulo", 3], ["modulo", 0], ["percent-of", 8], ["abs", 0], ["negate", 0], ["sqrt", 0]] as const) {
      for (const outputMode of ["replace", "new"]) await same(numbers, [step("column-math", { columns: ["a", "t"], operation, value, outputMode })], `math ${operation} ${value} ${outputMode}`, operation === "power" ? 1e-12 : 0);
    }
    const words = table({ w: ["Hello World", "hello", "HELLO there", null, "no match", "he.llo", "Hello"], n: [1, 22, 3, 4, 5, 22, 7] });
    for (const [find, replaceWith, matchCase, wholeCell] of [["hello", "Bye", false, false], ["hello", "Bye", true, false], ["Hello", "X", true, true], ["hello", "", false, false], [".", "!", false, false], ["22", "2", false, false], ["2", "9", false, false]] as const) {
      for (const columns of [[], ["w"], ["w", "n"]]) await same(words, [step("find-replace", { columns, find, replaceWith, matchCase, wholeCell })], `find ${find} -> ${replaceWith} ${matchCase} ${wholeCell} ${columns}`);
    }
  });

  it("derived columns: rank, running total, percent of total", async () => {
    const sales = table({ team: ["a", "b", "a", "b", "a", null, "b", "a"], amount: ["10", "20", "10", null, "5.5", "7", "20", "abc"] }, { amount: "string" });
    for (const ties of ["competition", "dense", "sequence"]) for (const direction of ["desc", "asc"]) for (const groupBy of [[], ["team"]]) await same(sales, [step("rank-column", { column: "amount", direction, ties, groupBy })], `rank ${ties} ${direction} ${groupBy}`);
    for (const groupBy of [[], ["team"]]) {
      await same(sales, [step("running-total", { column: "amount", groupBy })], `running total ${groupBy}`);
      for (const asPercent of [true, false]) await same(sales, [step("percent-of-total", { column: "amount", groupBy, asPercent })], `percent ${groupBy} ${asPercent}`, 1e-12);
    }
    await same(sales, [step("rank-column", { column: "amount", outputName: "amount" })], "rank with a taken name");
  });

  it("conditional column: every operator, a number or text, and a column that already exists", async () => {
    const df = table({ name: ["Ann", "bob", null, "Cy", "annabel", "", "Dee"], n: [1, 22, 3, null, 5, 22, 7], tag: ["x", "y", "x", "y", "x", null, "y"] });
    for (const [column, operator, value] of [["name", "eq", "Ann"], ["name", "neq", "bob"], ["n", "gt", "4"], ["n", "gte", "5"], ["n", "lt", "5"], ["n", "lte", "5"], ["name", "contains", "AN"], ["name", "starts_with", "an"], ["name", "ends_with", "e"], ["name", "is_null", ""], ["name", "is_not_null", ""], ["n", "eq", "22"]] as const) {
      for (const [thenValue, elseValue] of [["yes", "no"], ["1", "0"], ["flag", ""], ["2.5", "x"]]) {
        await same(df, [step("conditional-column", { outputName: "result", column, operator, value, thenValue, elseValue })], `conditional ${column} ${operator} ${value} -> ${thenValue}/${elseValue}`);
      }
    }
    await same(df, [step("conditional-column", { outputName: "tag", column: "n", operator: "gt", value: "4", thenValue: "big", elseValue: "" })], "conditional over an existing column");
    await same(df, [step("conditional-column", { outputName: "result", column: "n", operator: "gt", value: "4", thenValue: "big", elseValue: "" }, "a"), step("conditional-column", { outputName: "result", column: "n", operator: "lt", value: "3", thenValue: "small", elseValue: "" }, "b")], "two conditional steps on one column");
  });

  it("text tools: split, merge, extract with a pattern, clean names, hash, format", async () => {
    const df = table({ full: ["Ann Lee", "Bob", "  Cy  Dee ", null, "Al Bo Cy Di", ""], code: ["AB-123", "xy-9", "AB123", null, "cd-45", "zz"], first: ["Ann", null, "Cy", "Di", "", "Al"], last: ["Lee", "Smith", null, "Ox", "Ho", "Po"] });
    for (const delimiter of [" ", "-", ",", ""]) await same(df, [step("split-column", { column: "full", mode: "delimiter", delimiter, resultColumnNames: ["a", "b", "c"] })], `split by "${delimiter}"`);
    await same(df, [step("split-column", { column: "code", mode: "regex", regex: "^([A-Za-z]+)-?(\\d+)$", resultColumnNames: ["letters", "digits"] })], "split by a pattern");
    await same(df, [step("split-column", { column: "code", mode: "fixedPositions", positions: "2, 4", resultColumnNames: ["p1", "p2", "p3"] })], "split at positions");
    for (const occurrence of ["first", "last", "each"]) for (const delimiter of [" ", "-", "AB"]) await same(df, [step("split-column", { column: "full", mode: "delimiter", delimiter, occurrence, resultColumnNames: ["a", "b"] })], `split at ${occurrence} "${delimiter}"`);
    for (const size of [1, 2, 3, 10]) await same(df, [step("split-column", { column: "code", mode: "everyN", size, resultColumnNames: ["p1", "p2", "p3", "p4"] })], `split every ${size} characters`);
    for (const mode of ["delimiter", "everyN", "fixedPositions"]) await same(df, [step("split-column", { column: "code", mode, delimiter: "-", size: 2, positions: "2, 4", occurrence: "first", into: "rows", resultColumnNames: ["piece"] })], `split ${mode} into rows`);
    await same(df, [step("split-column", { column: "full", mode: "delimiter", delimiter: " ", into: "rows", resultColumnNames: ["word"] })], "split a sentence into rows");
    for (const skipEmpty of [true, false]) for (const removeOriginal of [true, false]) {
      await same(df, [step("merge-columns", { columns: ["first", "last"], separator: " ", resultColumnName: "name", skipEmpty, removeOriginal })], `merge ${skipEmpty} ${removeOriginal}`);
      await same(df, [step("merge-columns", { columns: ["first", "last", "code"], separator: "|", resultColumnName: "first", skipEmpty, removeOriginal })], `merge into an existing name ${skipEmpty} ${removeOriginal}`);
    }
    for (const [pattern, flags, groupIndex] of [["([a-z]+)-(\\d+)", "i", 2], ["([a-z]+)", "", 1], ["\\d+", "i", 0], ["(?<n>\\d+)", "i", 1], ["^ab", "i", 0], ["(\\w+)$", "", 1], ["a(x)?", "i", 1]] as const) {
      for (const removeOriginal of [false, true]) await same(df, [step("regex-extract", { column: "code", pattern, flags, groupIndex, newColumnName: "got", removeOriginal })], `extract ${pattern} ${flags} ${groupIndex} ${removeOriginal}`);
    }
    const odd = table({ customerID: [1], "Total Charges ($)": [2], HTTPServer: [3], "Größe (cm)": [4], tenure2Months: [5], total_charges: [6], "###": [7], "a-b": [8], "a b": [9], "ÀB Cd": [10], XMLHttpRequest2: [11] });
    for (const style of ["snake_case", "camelCase", "lowercase"]) await same(odd, [step("sanitize-column-names", { style })], `clean names ${style}`);
    // a CSV cannot tell an empty text from a missing cell, and the tool hashes the one and not the other, so the table has no empty text here
    await same(table({ a: ["Ann", null, "Bo"], b: [1, 2.5, null] }), [step("hash-column", { columns: ["a", "b", "missing"] })], "hash");
    await same(df, [step("format-column", { column: "code", formatKind: "text" })], "format leaves the values alone");
  });

  it("reshape: unpivot and pivot", async () => {
    const wide = table({ id: [1, 2, 3], region: ["n", "s", null], q1: [10, 20, null], q2: ["11.5", "x", "30"], q3: [1, 2, 3] }, { q2: "string" });
    await same(wide, [step("melt", { idColumns: ["id", "region"], valueColumns: ["q1", "q2", "q3"], varName: "quarter", valueName: "amount" })], "melt");
    await same(wide, [step("melt", { idColumns: ["id", "q1"], valueColumns: ["q1", "q2"], varName: "id", valueName: "id" })], "melt with names that are taken");
    await same(wide, [step("melt", { idColumns: [], valueColumns: ["nope"] })], "melt of nothing");
    await same(wide, [step("melt", { idColumns: ["id", "region"], valueColumns: [] })], "melt every other column");
    await same(wide, [step("melt", { idColumns: ["id"], valueColumns: [], varName: "which", valueName: "what" })], "melt every other column, named");
    const long = table({ who: ["a", "a", "b", "b", "b", "c", null], what: ["x", "y", "x", "x", "y", "z", "x"], n: ["1", "2", "3", "4,5", "abc", null, "6"] }, { n: "string" });
    for (const aggFn of ["first", "sum", "mean", "count", "min", "max"]) await same(long, [step("pivot", { indexColumn: "who", pivotColumn: "what", valueColumn: "n", aggFn })], `pivot ${aggFn}`);
  });

  it("checks pass the table through and say what they found", async () => {
    const df = table({ id: [1, 2, 2, 4, null], v: [1.5, 20, -3, 7, 99], t: ["a", "b", null, "d", "e"] });
    const messages = async (stepId: string, params: Record<string, unknown>) => {
      const pipeline = [step(stepId, params)];
      const run = await both(df, pipeline);
      expect(run.python.rows).toEqual(run.jsRows);
      const js = (await import("../../lib/ml/preprocessing/registry")).getTransform(stepId)!.fitTransform(df, params as never).result.diagnostics;
      expect(run.stdout.trim().split(/\r?\n/), `${stepId} ${JSON.stringify(params)}`).toEqual(js);
    };
    for (const columns of [[], ["id"], ["t", "id"], ["missing"]]) await messages("assert-not-null", { columns, failureMode: "warn" });
    for (const [min, max, inclusive] of [[0, 10, true], [1.5, undefined, true], [1.5, undefined, false], [undefined, 99, false], [-3, 99, true]] as const) {
      for (const columns of [[], ["v"], ["t"], ["id", "v"], ["missing"]]) await messages("assert-range", { columns, min, max, inclusive });
    }
    for (const compoundKey of [false, true]) for (const columns of [[], ["id"], ["t", "id"], ["id", "missing"]]) await messages("assert-unique", { columns, compoundKey });
  });

  it("combine: join and append with a second table", async () => {
    const left = table({ k: ["a", "b", "c", "c", null, "e"], v: [1, 2, 3, 4, 5, 6], shared: ["l1", "l2", "l3", "l4", "l5", "l6"] });
    const right = table({ k: ["c", "a", "a", "z", "e", ""], w: [10, 20, 21, 30, 40, 50], shared: ["r1", "r2", "r3", "r4", "r5", "r6"] });
    for (const joinType of ["inner", "left", "right", "outer", "anti_left", "anti_right"]) {
      for (const columnConflictResolution of ["suffix_both", "prefer_left", "prefer_right", "manual"]) {
        await same(left, [step("join", { secondaryDatasetId: "right", keyPairs: [{ left: "k", right: "k" }], joinType, columnConflictResolution, manualRenames: { shared_right: "from_right" }, fuzzyMatch: false })], `join ${joinType} ${columnConflictResolution}`, 0, { right });
      }
    }
    const more = table({ k: ["q", "r"], v: ["7.5", "x"], extra: ["m", "n"] }, { v: "string" });
    for (const columnAlignment of ["by_name", "by_position"]) for (const schemaMismatchStrategy of ["fill_null", "error", "coerce_type"]) {
      await same(left, [step("union", { secondaryDatasetId: "more", columnAlignment, schemaMismatchStrategy, columnMappings: {} })], `union ${columnAlignment} ${schemaMismatchStrategy}`, 0, { more });
    }
    await same(left, [step("union", { secondaryDatasetId: "more", columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: { "1": { extra: "shared", v: null } } })], "union with a column mapping", 0, { more });
  });

  it("bin: by size, by number, every label style, numbers written as text", async () => {
    const df = table({ tenure: [0, 5, 6, 14, 71, null, 3, 12, 12, 40], price: [0.5, 1.25, -3.5, 99.99, 0, 10, null, 7.7, 7.7, 100], note: ["1", " 7 ", "1,200", "abc", null, "3.5", "12", "", "0.1", "-4"] }, { note: "string" });
    for (const columns of [["tenure"], ["price"], ["note"], ["tenure", "price"], []]) {
      for (const binSize of [6, 0.5, 2.5, 7]) {
        for (const start of [null, 0, -2.5]) {
          for (const [returnType, labelStyle] of [["integer", "range"], ["label", "range"], ["label", "to"], ["label", "start"], ["label", "numbered"]] as const) {
            for (const outputMode of ["new", "replace"] as const) {
              if ((binSize + (start ?? 1) * 3 + columns.length + returnType.length + labelStyle.length) % 4 !== 0) continue; // a fixed fifth of the grid keeps the run short
              await same(df, [step("bin", { method: "size", binSize, start, columns, returnType, labelStyle, outputMode })], `bin size ${binSize} ${start} ${columns} ${returnType} ${labelStyle} ${outputMode}`);
            }
          }
        }
      }
      for (const method of ["equiwidth", "equidepth"]) for (const bins of [2, 3, 5]) for (const [returnType, labelStyle] of [["integer", "range"], ["label", "range"], ["label", "to"], ["label", "start"], ["label", "numbered"]] as const) {
        for (const labels of [undefined, ["lo", "mid", "hi"]]) {
          if (labels && bins !== 3) continue;
          await same(df, [step("bin", { method, bins, columns, returnType, labelStyle, outputMode: "new", labels })], `bin ${method} ${bins} ${columns} ${returnType} ${labelStyle} ${labels}`);
          if (method === "equidepth") await same(df, [step("bin", { method, bins, columns, returnType, labelStyle, outputMode: "new", labels, ties: "split" })], `bin ${method} ${bins} ${columns} ${returnType} ${labelStyle} ${labels}, ties split`);
        }
      }
    }
  });

  it("dates: parts of a date and the time between dates", async () => {
    const dates = table({
      start: ["2021-03-05", "2021-03-05 10:11:12", "3/5/2021", "2020-02-29", "2021-02-29", "", null, "2021-12-31T23:59:59Z", "abc", "2024-02-29 00:00:00", "1999-12-31", "March 5, 2021", "Mar 5 2021 10:00", "2021-03-05T10:11:12+05:30"],
      stop: ["2021-03-06", "2022-03-05", "3/4/2021", "2021-02-28", "2021-03-01", "2021-03-05", "2021-03-05", "2022-01-01", "2021-03-05", "2025-02-28", "2000-01-01 12:00", "2021-04-01", "2021-03-05 11:00", "2021-03-06"],
    });
    const everything = ["year", "month", "day", "hour", "minute", "second", "weekday", "quarter", "unix_ms", "is_weekend", "month_name", "week", "weekday_name"];
    for (const removeOriginal of [false, true]) {
      await same(dates, [step("extract-date-parts", { columns: ["start"], components: everything, removeOriginal })], `date parts ${removeOriginal}`);
      await same(dates, [step("extract-date-parts", { columns: ["start", "stop"], components: ["year", "month"], removeOriginal })], `date parts of two columns ${removeOriginal}`);
    }
    await same(dates, [step("extract-date-parts", { components: ["year"] })], "date parts with no date column");
    for (const unit of ["day", "week", "month", "quarter", "year", "hour", "minute"]) {
      await same(dates, [step("date-difference", { startColumn: "start", endColumn: "stop", unit })], `time between ${unit}`);
      await same(dates, [step("date-difference", { startColumn: ["stop"], endColumn: ["start"], unit, outputName: "gap" })], `time between, backward, named, ${unit}`);
    }
    for (const unit of ["month", "quarter", "year"]) await same(dates, [step("date-difference", { startColumn: "start", endColumn: "stop", unit, monthCount: "calendar" })], `time between, calendar boundaries, ${unit}`);
    await same(dates, [step("date-difference", { startColumn: "missing", endColumn: "stop", unit: "day" })], "time between with a column that is not there");
  });

  it("errors: cells that do not read as a number, a date or a true/false", async () => {
    const df = table({
      v: ["10", "abc", null, "7,5x", "1,200", " 3.5 ", "1e3", "0x10", "-7", ""],
      w: ["2021-01-01", "2021-02-30", "", "nope", "3/5/2021", "March 5, 2021", null, "13/45/2021", "2021-03-05 10:11:12", "12"],
      f: ["Yes", "maybe", null, "n", "TRUE", "x", "1.0", "off", "2", "0"],
      id: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    }, { v: "string", w: "string", f: "string" });
    for (const [columns, as] of [[["v"], "number"], [["w"], "date"], [["f"], "boolean"], [["v", "w"], "number"], [["w", "nope"], "date"]] as const) {
      await same(df, [step("remove-errors", { columns, as })], `remove errors ${columns} as ${as}`);
      for (const replaceWith of ["", "0", "n/a", "true"]) await same(df, [step("replace-errors", { columns, as, replaceWith })], `replace errors ${columns} as ${as} with "${replaceWith}"`);
    }
  });

  it("edited cells: found by their id or their position, applied only while the cell still holds what was edited", async () => {
    const edit = (column: string, row: number, from: unknown, to: unknown, key?: { column: string; value: unknown }) => ({ column, row, ...(key ? { key } : {}), from, to });
    const id = (n: number) => ({ column: "id", value: n });
    const sets: [string, Record<string, unknown>[]][] = [
      ["by id", [edit("name", 0, "Ann", "Anne", id(1)), edit("score", 1, 8, 9.5, id(2)), edit("team", 4, "red", null, id(5))]],
      ["by position", [edit("name", 2, "Ann", "Annie"), edit("score", 7, -2, 0)]],
      ["a blank cell filled and a cell emptied", [edit("name", 3, null, "Dee", id(4)), edit("score", 3, null, 4, id(4)), edit("note", 7, "", "n/a", id(8)), edit("name", 5, "Bob", null, id(6))]],
      ["the cell changed meanwhile", [edit("name", 0, "Zed", "Anne", id(1)), edit("score", 0, 10, 11, id(1))]],
      ["a row or a column that is gone", [edit("name", 0, "Ann", "A", id(99)), edit("nope", 0, "x", "y", id(1)), edit("name", 40, "Ann", "A")]],
      ["two edits of one cell, the second finding the first's result by id", [edit("name", 0, "Ann", "Anne", id(1)), edit("name", 0, "Anne", "Annabel", id(1))]],
      ["a number written into a text column and text into a number", [edit("note", 0, "12", 5, id(1)), edit("score", 1, 8, "lots", id(2))]],
      ["an edit of the id itself, then one by the old id", [edit("id", 1, 2, 20, id(2)), edit("name", 1, "Bob", "Rob", id(2))]],
    ];
    for (const [label, edits] of sets) await same(people(), [step("edit-cells", { edits })], `edited cells: ${label}`);
    await same(people(), [step("edit-cells", { edits: [] })], "no edits");
  });

  it("the column menu's filters: does not contain, top and bottom n, above and below average, and dates", async () => {
    const df = table({
      t: ["50%", "50% off", "a_b", "AB", "ab", "", null, "100", "Ünï", "x%y"],
      n: [3, 3, 10, null, 7.5, 7.5, -2, 0, 3, 100],
      s: ["12", " 7 ", "1,200", "abc", "1e3", "", null, "3.5", "-4", "12"],
      d: ["2024-03-05", "2024-03-05 12:30:00", "3/5/2024", "March 5, 2024", "2024/03/06", "2024-02-30", "", null, "1969-12-31", "2023-12-31T23:59:59Z"],
      id: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    }, { t: "string", n: "float64", s: "string", d: "string" });
    const filter = (conditions: Record<string, unknown>[], logic = "AND") => [step("filter-rows", { conditions, logic })];
    for (const operator of ["contains", "not_contains", "starts_with", "ends_with"]) for (const value of ["%", "a_", "50%", "ab", "", "x"]) await same(df, filter([{ column: "t", operator, value }]), `${operator} "${value}"`);
    for (const column of ["n", "s"]) {
      for (const operator of ["top_n", "bottom_n"]) for (const value of ["1", "2", "3", "50", "0", "abc"]) await same(df, filter([{ column, operator, value }]), `${operator} ${value} of ${column}`);
      for (const operator of ["above_average", "below_average"]) await same(df, filter([{ column, operator }]), `${operator} of ${column}`);
    }
    await same(table({ v: Array.from({ length: 40 }, () => 0.1) }), filter([{ column: "v", operator: "above_average" }]), "equal numbers have none above their own average");
    const dates: Record<string, unknown>[][] = [
      [{ column: "d", operator: "date_before", value: "2024-03-05" }],
      [{ column: "d", operator: "date_after", value: "2024-03-05" }],
      [{ column: "d", operator: "date_between", value: "2024-03-05", valueTo: "2024-03-06" }],
      [{ column: "d", operator: "date_between", value: "2024-03-06", valueTo: "2024-03-05" }],
      [{ column: "d", operator: "date_in", values: ["2024"] }],
      [{ column: "d", operator: "date_in", values: ["2024-03", "1969-12-31", "nope"] }],
      [{ column: "d", operator: "date_in", values: ["2023-12-31"] }],
      [{ column: "d", operator: "date_in", values: ["2024-03"], includeBlank: true }],
      [{ column: "d", operator: "date_in", values: [], includeBlank: true }],
      [{ column: "d", operator: "date_after", value: "2024-02-30" }],
    ];
    for (const conditions of dates) await same(df, filter(conditions), JSON.stringify(conditions));
    for (const logic of ["AND", "OR"]) {
      const remove = (conditions: Record<string, unknown>[]) => [step("filter-rows", { conditions, logic, action: "remove" })];
      await same(df, remove([{ column: "n", operator: "gt", value: "4" }, { column: "t", operator: "contains", value: "a" }]), `remove the rows that match, ${logic}`);
      await same(df, remove([{ column: "n", operator: "top_n", value: "3" }, { column: "t", operator: "not_contains", value: "a" }]), `remove the rows that match a column-wide condition, ${logic}`);
      await same(df, filter([{ column: "n", operator: "top_n", value: "3" }, { column: "t", operator: "not_contains", value: "a" }], logic), `a column-wide and a per-row condition, ${logic}`);
      await same(df, filter([{ column: "d", operator: "date_after", value: "2024-01-01" }, { column: "n", operator: "above_average" }], logic), `a date and an average condition, ${logic}`);
    }
  });
});
