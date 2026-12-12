// The Model Builder's graph trained on a table the engine holds, over every row, past the in-memory limit (200,000 rows): on the real DuckDB-WASM engine and real TensorFlow.js
// (CPU). The engine writes the shuffled, split table; the code the Builder generates asks for each page (dlway.pull) and `pull` answers it from the engine.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { tfScriptWorkerFactory } from "../../helpers/tfNodeWorker";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import { prepareWholeTableRun, type WholeTableRun } from "../../../lib/ml/wholeTableRun";
import { runInTfjsWorker } from "../../../lib/pipelines/ml/tfjsRun";
import type { BuilderNodeData, Connection } from "../../../components/studio/builder/BuilderCanvas";

const ROWS = 250_000;
let engine: EngineHandle;

const nodes: BuilderNodeData[] = [
  { id: "in", type: "input", x: 0, y: 0, config: { shape: "2" } },
  { id: "h", type: "dense", x: 0, y: 0, config: { units: 16, activation: "relu" } },
  { id: "last", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
  { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "band", taskType: "classification" } },
] as BuilderNodeData[];
const connections: Connection[] = [
  { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
  { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
  { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
] as Connection[];

/** 250,000 rows SORTED by their class: two numbers in [0, 1), and the class says whether they add up to more than 1. */
async function sortedTable(name: string, extra = "") {
  await engine.query(`DROP TABLE IF EXISTS ${name}`);
  await engine.query(
    `CREATE TABLE ${name} AS SELECT x1, x2, band${extra} FROM (SELECT range AS n, (range * 37 % 1000) / 1000.0 AS x1, (range * 91 % 1000) / 1000.0 AS x2, ` +
      `CASE WHEN (range * 37 % 1000) / 1000.0 + (range * 91 % 1000) / 1000.0 > 1 THEN 'high' ELSE 'low' END AS band FROM range(${ROWS})) ORDER BY band, n`,
  );
}

const input = (headers: string[], over: Partial<Parameters<typeof prepareWholeTableRun>[0]> = {}): Parameters<typeof prepareWholeTableRun>[0] => ({
  table: { engine, reader: "bands" },
  name: "bands",
  headers,
  nodes,
  connections,
  options: { modelName: "band-net", epochs: 6, batchSize: 500, shuffle: true },
  ...over,
});

describe("training the Model Builder's graph on a whole table", () => {
  beforeEach(async () => {
    engine = await wasmEngine();
  });
  afterEach(async () => {
    await engine.close();
  });

  it("writes the shuffled split in the engine, trains a page at a time and learns", async () => {
    await sortedTable("bands");
    const stages: string[] = [];
    const run = await prepareWholeTableRun(input(["x1", "x2", "band"], { splitSeed: 7, onStage: (label) => stages.push(label) }));
    expect(run.ok).toBe(true);
    const ready = run as WholeTableRun;
    // 80% train and 20% validation, every class cut the same way, over every row
    expect(ready.totalRows).toBe(ROWS);
    expect(ready.usableRows).toBe(ROWS);
    expect(ready.counts.train + ready.counts.val + ready.counts.test).toBe(ROWS);
    expect(ready.counts.val).toBeGreaterThan(49_900);
    expect(ready.counts.val).toBeLessThan(50_100);
    expect(ready.featureNames).toEqual(["x1", "x2"]);
    expect(ready.code).toContain("dlway.pull");
    expect(ready.code).not.toMatch(/hubData[.\[]/);
    expect(stages).toContain("Writing the rows shuffled");
    expect(ready.notes.join(" ")).toContain("from every class of band");

    // The table came in sorted by class; the pages are fair samples: the first page of the training rows holds both
    const first = (await ready.pull({ kind: "page", split: "train", offset: 0, limit: 2000 })).value as { rows: number; targets: Float32Array[] };
    expect(first.rows).toBe(2000);
    expect(new Set(first.targets[0]).size).toBe(2);
    // a page is never more than the page size, whatever is asked
    const big = (await ready.pull({ kind: "page", split: "train", offset: 0, limit: 1_000_000 })).value as { rows: number };
    expect(big.rows).toBe(20_000);

    const epochs: { epoch: number; valAccuracy?: number; accuracy?: number }[] = [];
    const saved: Parameters<typeof tfScriptWorkerFactory>[0] = [];
    await runInTfjsWorker({
      code: ready.code,
      captureModelArtifacts: true,
      workerFactory: tfScriptWorkerFactory(saved),
      onPull: ready.pull,
      onMetrics: (metrics) => {
        const m = metrics as { kind?: string; epoch: number; valAccuracy?: number; accuracy?: number };
        if (m.kind === "epoch") epochs.push(m);
      },
    });
    expect(epochs).toHaveLength(6);
    expect(epochs[5].valAccuracy ?? 0).toBeGreaterThan(0.9);
    expect(saved[0].meta.featureNames).toEqual(["x1", "x2"]);
    expect(saved[0].meta.classNames).toEqual(["high", "low"]);

    // the same seed holds out the same rows
    const again = (await prepareWholeTableRun(input(["x1", "x2", "band"], { splitSeed: 7 }))) as WholeTableRun;
    const a = (await ready.pull({ kind: "page", split: "val", offset: 0, limit: 500 })).value as { features: Float32Array };
    const b = (await again.pull({ kind: "page", split: "val", offset: 0, limit: 500 })).value as { features: Float32Array };
    expect(Array.from(b.features)).toEqual(Array.from(a.features));
    await again.cleanup();

    // and what the run wrote in the engine is gone once it is cleaned up
    await ready.cleanup();
    await expect(ready.pull({ kind: "page", split: "train", offset: 0, limit: 10 })).rejects.toThrow();
  }, 600_000);

  it("keeps the table's own split column", async () => {
    await sortedTable("bands", ", CASE WHEN n % 10 = 0 THEN 'test' WHEN n % 5 = 0 THEN 'val' ELSE 'train' END AS split");
    const run = (await prepareWholeTableRun(input(["x1", "x2", "band", "split"]))) as WholeTableRun;
    expect(run.ok).toBe(true);
    expect(run.counts).toEqual({ train: 200_000, val: 25_000, test: 25_000 });
    expect(run.notes.join(" ")).toContain("own “split” column");
    expect(run.code).toContain("Test evaluation");
    await run.cleanup();
  }, 300_000);

  it("refuses what cannot be trained a page at a time, and says why", async () => {
    await sortedTable("bands", ", CAST(DATE '2024-01-01' + CAST(n % 300 AS INTEGER) AS DATE) AS day, 't' || CAST(n % 7 AS VARCHAR) AS note");
    const headers = ["x1", "x2", "band", "day", "note"];
    const classical = await prepareWholeTableRun(input(headers, { nodes: [{ id: "lr", type: "logistic_regression", x: 0, y: 0, config: {} }, nodes[3]] as BuilderNodeData[], connections: [] }));
    expect(classical.ok ? "" : classical.error).toContain("classical model");
    const noTarget = await prepareWholeTableRun(input(headers, { nodes: nodes.map((n) => (n.type === "output" ? { ...n, config: {} } : n)) as BuilderNodeData[] }));
    expect(noTarget.ok ? "" : noTarget.error).toContain("Choose the target column");
    const noColumn = await prepareWholeTableRun(input(headers, { nodes: nodes.map((n) => (n.type === "output" ? { ...n, config: { targetColumn: "missing", taskType: "classification" } } : n)) as BuilderNodeData[] }));
    expect(noColumn.ok ? "" : noColumn.error).toContain("no column “missing”");
    // a date among the features, then text
    const date = await prepareWholeTableRun(input(headers));
    expect(date.ok ? "" : date.error).toContain("“day” is a DATE column");
    const text = await prepareWholeTableRun(input(["x1", "x2", "band", "note"]));
    expect(text.ok ? "" : text.error).toContain("isn't numeric");
    // nothing is left in the engine by a refusal
    const left = (await engine.query(`SELECT count(*) FROM duckdb_tables() WHERE table_name LIKE '__dlway_train_%'`)).rows[0][0];
    expect(Number(left)).toBe(0);
  }, 300_000);
});
