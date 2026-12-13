// Opt-in: steps that run in the data engine keep what they learned as the pipeline keeps it (lib/dataHub/transform/fitOnEngine.ts). On a REAL DuckDB (DLWAY_LIVE_DUCKDB=wasm) a split
// table goes through PipelineRunner.fitTransform in memory (train rows) and PipelineRunner.transform (validation and test rows), and through fitStepsOnEngine / applyStepsOnEngine in the
// engine. The `fittedStates` must be the same (what each step learned, as the step in memory writes it) and so must be the rows of all three partitions, whichever of the two applied them.
import { describe, it, expect } from "vitest";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import "../../lib/ml/preprocessing/transforms";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import { applyStepsOnEngine, fitStepsOnEngine } from "../../lib/dataHub/transform/fitOnEngine";
import { fitSplitOnEngine, splitPartitions } from "../../lib/pipelines/ml/preprocessingOnEngine";
import { concatFrames, selectRows } from "../../lib/pipelines/ml/preprocessingSupport";
import type { CellValue, DataFrame, PipelineStep, PreprocessingPipeline } from "../../lib/ml/preprocessing/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

const lit = (v: CellValue): string => (v === null ? "NULL" : typeof v === "string" ? `'${v.replace(/'/g, "''")}'` : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));

//                  id  n     big            x      price   tag    flag   k  blank split
const ROWS: CellValue[][] = [
  [1, null, null, null, null, null, null, 5, null, "train"],
  [2, 4, 10, 1.5, 9.99, "a", true, 5, null, "train"],
  [3, 7, 20, 2.25, 10.5, "b", false, 5, null, "train"],
  [4, null, 30, null, null, "b", true, 5, null, "val"],
  [5, 7, null, 4.125, 11.25, "a", null, 5, null, "train"],
  [6, -3, 50, -0.5, 0.01, "c", false, 5, null, "test"],
  [7, null, null, null, null, null, null, 5, null, "train"],
  [8, null, null, null, null, "d", null, 5, null, "val"],
  [9, 100, 60, 9, 5, "a", true, 5, null, "test"],
  [10, 12, 90, 8.75, 100, "e", true, 5, null, "train"],
  [11, 5, 100, 0, 3.5, "a", true, 5, null, "train"],
  [12, 7, 110, 12.5, 7, "f", false, 5, null, "val"],
  [13, 7, null, 1e6, 123456.78, "g", true, 5, null, "train"],
  [14, 20, 130, -2.5, null, null, false, 5, null, "test"],
  [15, null, 140, 3.375, 2.5, "h", null, 5, null, "train"],
  [16, 7, 150, 1.5, 9.99, "z", false, 5, null, "val"],
  [17, 9, 160, 6.5, 4.25, "a", true, 5, null, "train"],
  [18, 8, 170, 7.25, 8.5, "b", false, 5, null, "train"],
];

async function makeTable(engine: EngineHandle): Promise<string> {
  const name = `fs_${Math.random().toString(36).slice(2)}`;
  await engine.query(`CREATE TABLE ${name} (id INTEGER, n INTEGER, big BIGINT, x DOUBLE, price DECIMAL(12,2), tag VARCHAR, flag BOOLEAN, k INTEGER, blank DOUBLE, split VARCHAR)`);
  await engine.query(`INSERT INTO ${name} VALUES ${ROWS.map((r) => `(${r.map(lit).join(", ")})`).join(", ")}`);
  return name;
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (typeof a === "number" || typeof b === "number" || typeof a === "bigint" || typeof b === "bigint") {
    const [x, y] = [Number(a), Number(b)];
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || !Number.isFinite(y)) return Object.is(x, y);
    return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  }
  return a === b;
};

/** Two fitted states are the same: numbers to 1e-9, the lists a step builds from the order it saw rows in (the rare labels) as sets. */
function sameState(a: unknown, b: unknown, path = ""): string | null {
  if (Array.isArray(a) && Array.isArray(b)) {
    const [x, y] = path.endsWith("rareLabels") || /rareLabels\./.test(path) ? [[...a].sort(), [...b].sort()] : [a, b];
    if (x.length !== y.length) return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
    for (let i = 0; i < x.length; i++) {
      const found = sameState(x[i], y[i], `${path}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const [ka, kb] = [Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined).sort(), Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined).sort()];
    if (JSON.stringify(ka) !== JSON.stringify(kb)) return `${path}: keys ${JSON.stringify(ka)} vs ${JSON.stringify(kb)}`;
    for (const k of ka) {
      const found = sameState((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (found) return found;
    }
    return null;
  }
  return same(a, b) ? null : `${path}: ${String(a)} vs ${String(b)}`;
}

const pipelineOf = (steps: PipelineStep[]): PreprocessingPipeline => ({ id: "p", name: "p", steps, fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });
let n = 0;
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: `s${n++}`, transformId, enabled: true, params });

const partition = (table: string, which: string): string => `SELECT * EXCLUDE (split) FROM ${table} WHERE split = '${which}'`;

function frameDiff(label: string, sql: { columns: { name: string }[]; rows: unknown[][] }, js: DataFrame): void {
  expect(sql.columns.map((c) => c.name), `${label}: columns`).toEqual(js.columns.map((c) => c.name));
  expect(sql.rows.length, `${label}: rows`).toBe(js.rowCount);
  js.columns.forEach((c, i) => c.values.forEach((v, r) => expect(same(sql.rows[r][i], v), `${label}: ${c.name} row ${r}: SQL ${String(sql.rows[r][i])} vs JS ${String(v)}`).toBe(true)));
}

async function check(engine: EngineHandle, table: string, label: string, steps: PipelineStep[]): Promise<void> {
  const pipeline = pipelineOf(steps);
  const frames: Record<string, DataFrame> = {};
  for (const part of ["train", "val", "test"]) frames[part] = engineResultToDataFrame(await engine.query(partition(table, part)));
  // in memory
  const fitted = await PipelineRunner.fitTransform(pipeline, frames.train, { strict: true });
  expect(fitted.failedStepId, `${label}: in memory`).toBeUndefined();
  // in the engine
  const run = await fitStepsOnEngine(engine, steps, partition(table, "train"));
  if (!run.ok) throw new Error(`${label}: ${run.failure.label} ${run.failure.reason}`);
  for (const s of steps) {
    const [mine, theirs] = [run.fittedStates[s.id], fitted.pipeline.fittedStates[s.id]];
    expect(mine, `${label}: state of ${s.transformId}`).toBeDefined();
    expect(mine.transformId).toBe(s.transformId);
    const found = sameState(mine.state, theirs.state);
    expect(found, `${label}: state of ${s.transformId}: ${found}`).toBeNull();
  }
  frameDiff(`${label}: train`, await engine.query(run.sql), fitted.df);
  // the held-out rows: the engine's apply with what it learned, and the same states applied in memory
  for (const part of ["val", "test"]) {
    const inMemory = await PipelineRunner.transform(fitted.pipeline, frames[part], { strict: true });
    expect(inMemory.failedStepId, `${label}: ${part} in memory`).toBeUndefined();
    const applied = await applyStepsOnEngine(engine, steps, run.fittedStates, partition(table, part));
    if (!applied.ok) throw new Error(`${label}: ${part}: ${applied.failure.label} ${applied.failure.reason}`);
    frameDiff(`${label}: ${part}`, await engine.query(applied.sql), inMemory.df);
  }
}

describe.skipIf(!DUCKDB_ENABLED)("steps that run in the engine keep what they learned", { timeout: 300_000 }, () => {
  it("each step that learns: the same state and the same rows as in memory, on train, validation and test", async () => {
    const engine = await realEngine();
    const table = await makeTable(engine);
    const cases: [string, PipelineStep[]][] = [
      ["z-score", [step("z-score-standardization", {})]],
      ["z-score chosen, no centering", [step("z-score-standardization", { columns: ["x", "big"], withMean: false })]],
      ["z-score with a constant and an empty column", [step("z-score-standardization", { columns: ["k", "blank", "x"] })]],
      ["min-max", [step("min-max-scaling", { columns: ["x", "big"], targetMin: -1, targetMax: 1 })]],
      ["min-max constant", [step("min-max-scaling", { columns: ["k", "blank", "n"], targetMin: 3, targetMax: 3 })]],
      ["winsorize", [step("winsorize", { lowerPercentile: 0.1, upperPercentile: 0.9 })]],
      ["percentile flag", [step("percentile-flag", { column: "x", cutoffs: [0.25, 0.5, 0.75], labels: ["a", "b", "c", "d"] })]],
      ["percentile flag, no numbers", [step("percentile-flag", { column: "blank" })]],
      ["impute mean", [step("impute-statistic", { strategy: "mean" })]],
      ["impute median", [step("impute-statistic", { strategy: "median", columns: ["x", "price"] })]],
      ["impute mode", [step("impute-statistic", { strategy: "mode", columns: ["n", "tag", "flag"] })]],
      ["impute per column", [step("impute-statistic", { columnStrategies: { n: "median", x: "mean", tag: "mode", flag: "mode", blank: "mean" } })]],
      ["ordinal", [step("ordinal-encode", { columns: ["tag"], unknownValue: 99 })]],
      ["ordinal in a given order", [step("ordinal-encode", { columns: ["tag"], ordered: { tag: ["z", "h", "a", "c"] } })]],
      ["frequency shares", [step("frequency-encode", { normalize: true })]],
      ["frequency counts", [step("frequency-encode", { columns: ["tag"] })]],
      ["one-hot", [step("one-hot-encode", { columns: ["tag", "flag"] })]],
      ["one-hot, first dropped", [step("one-hot-encode", { columns: ["tag"], dropFirst: true })]],
      ["rare labels, a count", [step("rare-label-grouping", { columns: ["tag"], threshold: 2, thresholdType: "count" })]],
      ["rare labels, a share", [step("rare-label-grouping", { columns: ["tag"], threshold: 0.2, thresholdType: "fraction", replacementLabel: "rest" })]],
    ];
    for (const [label, steps] of cases) await check(engine, table, label, steps);
  });

  it("a run of several steps, with steps that learn nothing between them", async () => {
    const engine = await realEngine();
    const table = await makeTable(engine);
    await check(engine, table, "impute, scale, encode", [
      step("impute-statistic", { strategy: "mean", columns: ["x", "price"] }),
      step("z-score-standardization", { columns: ["x", "price"] }),
      step("rare-label-grouping", { columns: ["tag"], threshold: 2, thresholdType: "count" }),
      step("one-hot-encode", { columns: ["tag"] }),
    ]);
    await check(engine, table, "drop columns around a scaler", [
      step("column-select", { action: "remove", columns: ["blank"], by: "names" }),
      step("min-max-scaling", { columns: ["x"] }),
      step("rename-column", { renames: [{ oldName: "x", newName: "x_scaled" }] }),
    ]);
  });

  it("a step that learns and says nothing of it, a resampler and a step in memory are refused, with the step named", async () => {
    const engine = await realEngine();
    const table = await makeTable(engine);
    const train = partition(table, "train");
    const refused = async (steps: PipelineStep[], text: RegExp, from = train) => {
      const run = await fitStepsOnEngine(engine, steps, from);
      expect(run.ok).toBe(false);
      if (!run.ok) expect(`${run.failure.label} ${run.failure.reason}`).toMatch(text);
    };
    // a text the step reads as a number and the engine does not (a hexadecimal) makes Automated Schema Discovery a step that stays in memory: its cast is held to the step's own values
    const hexTrain = `SELECT *, CASE WHEN id % 2 = 0 THEN '0x10' ELSE '7' END AS hexn FROM (${train}) AS hex_source`;
    await refused([step("z-score-standardization", {}), step("schema-discovery", { overrideTypes: { hexn: "float64" } })], /schema/i, hexTrain);
    await refused([step("smote", {})], /resampler|runs in the page|smote/i);
  });

  it("a split table fitted in one go: the rows come out train, validation, test with the split word last, as the fit step in memory writes them", async () => {
    const engine = await realEngine();
    const table = await makeTable(engine);
    const steps = [step("impute-statistic", { strategy: "mean", columns: ["x", "price"] }), step("z-score-standardization", { columns: ["x", "price"] }), step("one-hot-encode", { columns: ["tag"] })];
    const cut = await splitPartitions(engine, table);
    if (!cut.ok) throw new Error(cut.message);
    expect(cut.parts.counts).toEqual({ train: 11, val: 4, test: 3 });
    const run = await fitSplitOnEngine(engine, steps, cut.parts);
    if (!run.ok) throw new Error(run.message ?? `${run.failure.label} ${run.failure.reason}`);
    // in memory, as fitPreprocessingAdapter does it
    const whole = engineResultToDataFrame(await engine.query(`SELECT * FROM ${table}`));
    const split = whole.columns.find((c) => c.name === "split")!.values;
    const at = (word: string) => split.flatMap((v, i) => (v === word ? [i] : []));
    const fitted = await PipelineRunner.fitTransform(pipelineOf(steps), selectRows(whole, at("train"), ["split"]), { strict: true });
    const withSplit = (df: DataFrame, word: string): DataFrame => ({ ...df, columns: [...df.columns, { name: "split", type: "string", values: new Array(df.rowCount).fill(word) }] });
    const frames = [withSplit(fitted.df, "train")];
    for (const word of ["val", "test"]) frames.push(withSplit((await PipelineRunner.transform(fitted.pipeline, selectRows(whole, at(word), ["split"]), { strict: true })).df, word));
    const stacked = concatFrames(frames);
    if (!stacked.ok) throw new Error(stacked.message);
    frameDiff("one go", await engine.query(run.output.sql), stacked.df);
    expect(run.output.outputColumns).toEqual(fitted.df.columns.map((c) => c.name));
    expect(run.output.inputColumns.map((c) => c.name)).toEqual(["id", "n", "big", "x", "price", "tag", "flag", "k", "blank"]);
  });

  it("a split column that cannot be cut is refused with the in-memory step's words", async () => {
    const engine = await realEngine();
    const table = await makeTable(engine);
    await engine.query(`UPDATE ${table} SET split = 'other' WHERE id = 3`);
    const odd = await splitPartitions(engine, table);
    expect(odd).toEqual({ ok: false, message: '1 row(s) have a "split" value other than train, val or test.' });
    const plain = `fs_plain_${Math.random().toString(36).slice(2)}`;
    await engine.query(`CREATE TABLE ${plain} AS SELECT id, x FROM ${table}`);
    expect(await splitPartitions(engine, plain)).toEqual({ ok: false, message: 'The data has no "split" column, connect this step to a Split Dataset step.' });
    await engine.query(`UPDATE ${table} SET split = 'val' WHERE split = 'train' OR split = 'other'`);
    expect(await splitPartitions(engine, table)).toEqual({ ok: false, message: 'The "split" column has no "train" rows to fit on.' });
  });
});
