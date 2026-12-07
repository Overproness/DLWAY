// Opt-in: the pandas that PrepFlow's "Remote Python" target generates learns from the train rows of a split table, and resamples them, as the browser does
// (lib/ml/preprocessing/trainRows.ts). A table with a "split" column (train, val, test) is learned from on its train rows only: a mean, a category list, a set of components or
// a vocabulary worked out with the validation and test rows in it would carry what is in them into training. Two properties are checked in a real Python with pandas, numpy and
// scikit-learn (imbalanced-learn for the resamplers), over every step that learns from the rows:
//
//   1. the train rows come out the same whether the validation and test rows are in the table or not (nothing leaks from them into the fit);
//   2. for the steps whose Python agrees with the browser on a table with no split, the validation and test rows come out as the browser's too (they are transformed with what
//      the train rows taught).
//
// Skipped unless DLWAY_LIVE_PYTHON=1 (needs `python` with pandas, numpy, scikit-learn and imbalanced-learn on the PATH).
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "../../lib/ml/preprocessing/transforms";
import { getTransform } from "../../lib/ml/preprocessing/registry";
import { PYTHON_RUNTIME } from "../../lib/ml/preprocessing/pythonCodeGenerator";
import { trainRowsOf } from "../../lib/ml/preprocessing/trainRows";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";

const ENABLED = process.env.DLWAY_LIVE_PYTHON === "1";

type Cell = string | number | boolean | null;
interface Table {
  columns: string[];
  rows: Cell[][];
}
interface Outcome {
  columns?: string[];
  rows?: Cell[][];
  error?: string;
}

/** Eight train rows, two validation rows and two test rows. The validation and test rows hold values that would move every statistic if they were learned from, and categories the
 *  train rows have never seen. */
const RECORDS: Record<string, Cell>[] = [
  { id: 0, a: 1, b: 2, c: "x", t: "the cat sat", y: 0, split: "train" },
  { id: 1, a: 2, b: 1, c: "x", t: "the dog ran", y: 1, split: "train" },
  { id: 2, a: 3, b: 4, c: "y", t: "a cat ran", y: 0, split: "train" },
  { id: 3, a: 4, b: 3, c: "y", t: "the cat ran fast", y: 1, split: "train" },
  { id: 4, a: 5, b: 6, c: "z", t: "a dog sat", y: 0, split: "train" },
  { id: 5, a: null, b: 5, c: "x", t: "the dog sat", y: 1, split: "train" },
  { id: 6, a: 7, b: 8, c: "y", t: "a cat sat down", y: 1, split: "train" },
  { id: 7, a: 8, b: 7, c: "x", t: "the cat ran home", y: 0, split: "train" },
  { id: 8, a: 100, b: 90, c: "w", t: "zebra quagga okapi", y: 1, split: "val" },
  { id: 9, a: null, b: -40, c: "x", t: "the cat sat", y: 0, split: "val" },
  { id: 10, a: -50, b: 60, c: "v", t: "aardvark", y: 1, split: "test" },
  { id: 11, a: 40, b: -70, c: "y", t: "the dog ran", y: 1, split: "test" },
];

const COLUMNS = ["id", "a", "b", "c", "t", "y", "split"];
const asTable = (records: Record<string, Cell>[]): Table => ({ columns: COLUMNS, rows: records.map((r) => COLUMNS.map((c) => r[c])) });
const trainOnly = RECORDS.filter((r) => r.split === "train");

interface Case {
  id: string;
  params: Record<string, unknown>;
  /** Steps whose Python and browser results agree on a table with no split are also compared with the browser's on the split table. */
  browser?: boolean;
}

const TARGET = { _targetColumn: "y" };
const CASES: Case[] = [
  { id: "z-score-standardization", params: { columns: ["a", "b"] }, browser: true },
  { id: "min-max-scaling", params: { columns: ["a", "b"] }, browser: true },
  { id: "impute-statistic", params: { columns: ["a"], strategy: "mean" }, browser: true },
  { id: "impute-statistic", params: { columns: ["a"], strategy: "median" }, browser: true },
  { id: "impute-statistic", params: { columns: ["c"], strategy: "mode" }, browser: true },
  { id: "winsorize", params: { columns: ["a"], lowerPercentile: 0.1, upperPercentile: 0.9 }, browser: true },
  { id: "percentile-flag", params: { column: "a", cutoffs: [0.25, 0.75], labels: ["low", "mid", "high"] }, browser: true },
  { id: "outlier-flag", params: { columns: ["a"], threshold: 1 } },
  { id: "one-hot-encode", params: { columns: ["c"] }, browser: true },
  { id: "ordinal-encode", params: { columns: ["c"] }, browser: true },
  { id: "frequency-encode", params: { columns: ["c"], normalize: true }, browser: true },
  { id: "rare-label-grouping", params: { columns: ["c"], threshold: 0.15, thresholdType: "fraction", replacementLabel: "Other" }, browser: true },
  { id: "target-encode", params: { columns: ["c"], ...TARGET } },
  { id: "woe-encode", params: { columns: ["c"], ...TARGET } },
  { id: "pca", params: { columns: ["a", "b"], nComponents: 1 } },
  { id: "cluster-features", params: { columns: ["a", "b"], k: 2 } },
  { id: "tfidf-vectorize", params: { column: "t", maxFeatures: 20 } },
];

/** Each case's Python result on a table: the split table, the train rows alone, and (for the browser comparison) the table with its split column taken off. */
function runPython(cases: { stepId: string; params: Record<string, unknown>; table: Table }[]): Outcome[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dlway-fit-train-"));
  try {
    fs.writeFileSync(path.join(dir, "cases.json"), JSON.stringify(cases));
    const script = [
      PYTHON_RUNTIME.trim(),
      "cases = json.load(open('cases.json', encoding='utf-8'))",
      "def _plain(v):",
      "    if v is None or v is pd.NA or v is pd.NaT: return None",
      "    if isinstance(v, float) and v != v: return None",
      "    return v.item() if hasattr(v, 'item') else v",
      "out = []",
      "for case in cases:",
      "    frame = pd.DataFrame([dict(zip(case['table']['columns'], row)) for row in case['table']['rows']], columns=case['table']['columns'])",
      "    try:",
      "        result, _ = _apply_step(case['stepId'], [frame], case['params'], [])",
      "        out.append({'columns': [str(c) for c in result.columns], 'rows': [[_plain(v) for v in r] for r in result.itertuples(index=False)]})",
      "    except Exception as error:",
      "        out.append({'error': repr(error)[:300]})",
      "json.dump(out, open('out.json', 'w', encoding='utf-8'), allow_nan=False)",
    ].join("\n");
    fs.writeFileSync(path.join(dir, "run.py"), script, "utf-8");
    try {
      execFileSync("python", ["-I", "run.py"], { cwd: dir, stdio: "pipe", maxBuffer: 1 << 28 });
    } catch (error) {
      throw new Error(`Python failed: ${String((error as { stderr?: Buffer }).stderr ?? error).split("\n").slice(-8).join("\n")}`);
    }
    return JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const close = (a: unknown, b: unknown): boolean => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b || (a == null && b == null));
const sameRows = (a: Cell[][], b: Cell[][]): boolean => a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((v, k) => close(v, b[i][k])));

/** The browser's way: learn from the train rows (or every row of a table with no split), then transform every row. */
function browserResult(stepId: string, df: DataFrame, params: Record<string, unknown>): { columns: string[]; rows: Cell[][] } {
  const transform = getTransform(stepId)!;
  const train = trainRowsOf(df);
  const state = transform.fit(train ? train.train : df, params as never);
  const out = transform.transform(df, params as never, state).df;
  return { columns: out.columns.map((c) => c.name), rows: Array.from({ length: out.rowCount }, (_, i) => out.columns.map((c) => (c.values[i] === undefined ? null : (c.values[i] as Cell)))) };
}

describe.skipIf(!ENABLED)("PrepFlow's pandas learns from the train rows of a split table", { timeout: 300_000 }, () => {
  const jobs = CASES.flatMap((c) => [
    { stepId: c.id, params: c.params, table: asTable(RECORDS) },
    { stepId: c.id, params: c.params, table: asTable(trainOnly) },
    { stepId: c.id, params: c.params, table: { columns: COLUMNS.filter((n) => n !== "split"), rows: asTable(RECORDS).rows.map((row) => row.slice(0, COLUMNS.length - 1)) } },
  ]);
  const results = ENABLED ? runPython(jobs) : [];

  it("gives the train rows the same result with the validation and test rows in the table as without them", () => {
    CASES.forEach((c, k) => {
      const [split, alone] = [results[k * 3], results[k * 3 + 1]];
      expect(split.error, `${c.id}: ${split.error}`).toBeUndefined();
      expect(alone.error, `${c.id} (train rows alone): ${alone.error}`).toBeUndefined();
      const splitColumn = (split.columns ?? []).indexOf("split");
      const trainRows = (split.rows ?? []).filter((row) => row[splitColumn] === "train");
      expect(split.columns, `${c.id} columns`).toEqual(alone.columns);
      expect(sameRows(trainRows, alone.rows ?? []), `${c.id} ${JSON.stringify(c.params)}: the train rows changed when the validation and test rows were added\n split: ${JSON.stringify(trainRows.slice(0, 3))}\n alone: ${JSON.stringify((alone.rows ?? []).slice(0, 3))}`).toBe(true);
    });
  });

  it("learns something different from the whole table, so the property above is a real test", () => {
    // z-score on a: the mean of every row is 1.6 higher than the mean of the train rows. If the whole table were learned from, the train rows would come out different.
    const k = CASES.findIndex((c) => c.id === "z-score-standardization");
    const [split, noSplit] = [results[k * 3], results[k * 3 + 2]];
    const a = (r: { columns?: string[]; rows?: Cell[][] }) => (r.rows ?? []).slice(0, 8).map((row) => row[(r.columns ?? []).indexOf("a")]);
    expect(a(split)).not.toEqual(a(noSplit));
  });

  it("gives the validation and test rows the browser's values where the two agree on an unsplit table", () => {
    const records = RECORDS.map((r) => ({ ...r }));
    const df = dfFromRecords(records);
    const unsplit = dfFromRecords(records.map(({ split: _split, ...rest }) => rest));
    CASES.forEach((c, k) => {
      if (!c.browser) return;
      const python = results[k * 3];
      const plain = results[k * 3 + 2];
      const bPlain = browserResult(c.id, unsplit, c.params);
      // Where Python and the browser already differ on a table with no split (a different name for a column, another way of ordering categories), that is not about the split.
      const agreeOnUnsplit = plain.columns?.join("|") === bPlain.columns.join("|") && sameRows(plain.rows ?? [], bPlain.rows);
      if (!agreeOnUnsplit) return;
      const browser = browserResult(c.id, df, c.params);
      expect(python.columns, `${c.id} columns`).toEqual(browser.columns);
      expect(sameRows(python.rows ?? [], browser.rows), `${c.id} ${JSON.stringify(c.params)} on the split table\n python:  ${JSON.stringify((python.rows ?? []).slice(8))}\n browser: ${JSON.stringify(browser.rows.slice(8))}`).toBe(true);
    });
  });

  it("resamples the train rows only and leaves the validation and test rows as they were", () => {
    const names = ["random-oversample", "random-undersample", "smote", "smote-enn", "smote-tomek", "near-miss"];
    // a larger train part with a minority class, so every sampler has something to do
    const train = Array.from({ length: 40 }, (_, i) => ({ id: i, a: i < 10 ? 20 + ((i * 7) % 5) : (i * 5) % 17, b: (i * 3) % 11 + (i < 10 ? 20 : 0), y: i < 10 ? 1 : 0, split: "train" as const }));
    const rest = [
      { id: 100, a: 500, b: 5, y: 1, split: "val" as const },
      { id: 101, a: -9, b: 3, y: 0, split: "val" as const },
      { id: 102, a: 77, b: 8, y: 1, split: "test" as const },
    ];
    const columns = ["id", "a", "b", "y", "split"];
    const table: Table = { columns, rows: [...train, ...rest].map((r) => columns.map((c) => (r as Record<string, Cell>)[c])) };
    const outputs = runPython(names.map((stepId) => ({ stepId, params: { ...TARGET, k: 3, randomSeed: 7 }, table })));
    outputs.forEach((out, i) => {
      expect(out.error, `${names[i]}: ${out.error}`).toBeUndefined();
      const split = (out.columns ?? []).indexOf("split");
      const idAt = (out.columns ?? []).indexOf("id");
      const tail = (out.rows ?? []).filter((row) => row[split] !== "train");
      // the validation and test rows are the ones the table had, unchanged and in order, after the resampled train rows
      expect(tail.map((row) => row[idAt]), names[i]).toEqual([100, 101, 102]);
      expect(tail.map((row) => row[(out.columns ?? []).indexOf("a")]), names[i]).toEqual([500, -9, 77]);
      // and the train rows were evened out among themselves
      const labels = (out.rows ?? []).filter((row) => row[split] === "train").map((row) => row[(out.columns ?? []).indexOf("y")]);
      const ones = labels.filter((v) => v === 1).length;
      expect(Math.abs(ones - (labels.length - ones)), `${names[i]}: ${ones} of ${labels.length}`).toBeLessThanOrEqual(["smote-enn", "smote-tomek"].includes(names[i]) ? 6 : 0);
    });
  });
});
