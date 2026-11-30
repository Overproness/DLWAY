// Opt-in: Process signals on a REAL DuckDB (DuckDB-WASM, the engine the tab runs). A recording of several sessions kept as pieces is filtered a session at a time, and the result is checked
// against running the same flow over the whole table in memory: cutting by session must change nothing. Skipped unless DLWAY_LIVE_DUCKDB is set — see __tests__/helpers/duckdbNodeEngine.ts.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { Recording } from "../../lib/dataHub/streaming/recording";
import { RecordingPieces } from "../../lib/dataHub/streaming/recordingPieces";
import { useDatasetStore } from "../../lib/dataHub/store/datasetStore";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import { runGraph } from "../../lib/ml/preprocessing/graph/graphRunner";
import { serializeGraph, deserializeGraph } from "../../lib/ml/preprocessing/graph/graphSerialization";
import type { NodeResult, PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { processSignalsAdapter } from "../../lib/pipelines/adapters/processSignalsAdapter";
import { registerDatasetVersionTable } from "../../lib/pipelines/assets/registerDatasetVersionTable";
import * as projectStore from "../../lib/project-store";

const PROJECT = "live-signals";
const enc = new TextEncoder();

/** A 5 Hz wave with 40 Hz noise on it, sampled at 100 Hz. */
function recording(count: number, phase: number): Recording {
  const r = new Recording({ session: "s", format: "auto", time: { source: "rate", declaredRateHz: 100 } });
  let text = "";
  for (let i = 0; i < count; i++) text += `x:${(Math.sin(2 * Math.PI * 5 * (i / 100) + phase) + 0.5 * Math.sin(2 * Math.PI * 40 * (i / 100))).toFixed(5)}\n`;
  const bytes = enc.encode(text);
  for (let i = 0; i < bytes.length; i += 80) r.push(bytes.slice(i, i + 80), 3_000_000 + i);
  return r;
}

const source = (id: string, datasetId: string): PrepFlowNode => ({ id, type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId, datasetName: "recording" } });
const step = (id: string, transformId: string, params: Record<string, unknown>): PrepFlowNode => ({ id, type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId, params, enabled: true, status: "configured" } });
const edge = (a: string, b: string): Edge => ({ id: `${a}-${b}`, source: a, target: b });

describe.skipIf(!DUCKDB_ENABLED)("Process signals on a real DuckDB", { timeout: 240_000 }, () => {
  beforeAll(async () => {
    installLocalStorageShim();
    installOpfsShim();
    await projectStore.initProjectStore();
    projectStore.ensureProject(PROJECT, PROJECT);
    projectStore.setActiveProjectId(PROJECT);
    await useDatasetStore.getState().load(PROJECT);
  });
  afterAll(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("gives the same numbers as running the flow over the whole table, one session at a time", async () => {
    const engine = await realEngine();
    // Three sessions of different lengths in one table kept as pieces.
    const first = await new RecordingPieces({ projectId: PROJECT, datasetName: "Rig", session: "mon" }, { engine }).finish(recording(600, 0));
    await new RecordingPieces({ projectId: PROJECT, datasetName: "x", appendToDatasetId: first.datasetId, session: "tue" }, { engine }).finish(recording(800, 1));
    const third = await new RecordingPieces({ projectId: PROJECT, datasetName: "x", appendToDatasetId: first.datasetId, session: "wed" }, { engine }).finish(recording(700, 2));

    const nodes = [
      source("src", first.datasetId),
      step("lp", "signal-filter", { columns: ["x"], kind: "lowpass", order: 4, cutoffHz: 20, zeroPhase: true, output: "replace" }),
      step("sm", "signal-smooth", { columns: ["x"], method: "moving_average", windowSamples: 5, polyorder: 2, output: "replace" }),
    ];
    const edges = [edge("src", "lp"), edge("lp", "sm")];
    const flow = projectStore.upsertAsset({ type: "prepFlow", name: "Clean the rig", module: "prepFlow", status: "ready", metadata: { graph: { ...serializeGraph(nodes, edges), outputNodeId: "sm" } } }, PROJECT)!;

    const result = await processSignalsAdapter.execute({
      projectId: PROJECT,
      definitionId: "def-live",
      runId: "run-live",
      nodeId: "n-live",
      attemptId: "a-live",
      config: { projectId: PROJECT, prepFlowAssetId: flow.id, maxSessionRows: 100_000 },
      inputs: { data: { kind: "Dataset", projectId: PROJECT, assetId: third.datasetId, versionId: third.versionId } },
      runtimeServices: { engine },
    });
    expect(result.ok, result.reason).toBe(true);
    expect(result.diagnostics[0]).toMatch(/Processed 3 sessions \(2,097 samples\)/);

    const store = useDatasetStore.getState();
    const outSql = await registerDatasetVersionTable(PROJECT, store.versions[result.outputs.output.versionId!], engine, "live-signals-out");
    const out = engineResultToDataFrame(await engine.query(`SELECT session, seq, x FROM ${outSql} ORDER BY session, seq`));
    // The first line of each recording is dropped (a port can open mid-line): 599 + 799 + 699 samples.
    expect(out.rowCount).toBe(2097);

    // The same flow over the whole table at once.
    const inSql = await registerDatasetVersionTable(PROJECT, store.versions[third.versionId], engine, "live-signals-in");
    const whole = engineResultToDataFrame(await engine.query(`SELECT * FROM ${inSql}`));
    const graph = deserializeGraph(serializeGraph(nodes, edges))!;
    const results: Record<string, NodeResult> = { src: { status: "ok", df: whole, log: [] } };
    await runGraph(graph.nodes, graph.edges, results, { onNodeResult: (id, r) => void (results[id] = r), onNodeStatus: () => {} });
    const done = results.sm;
    expect(done.status).toBe("ok");
    if (done.status !== "ok") return;
    const col = (df: typeof whole, name: string) => df.columns.find((c) => c.name === name)!.values as (number | string)[];
    const expected = new Map<string, number>();
    col(done.df, "seq").forEach((seq, i) => expected.set(`${col(done.df, "session")[i]}|${seq}`, col(done.df, "x")[i] as number));
    expect(expected.size).toBe(2097);
    let worst = 0;
    col(out, "seq").forEach((seq, i) => {
      const want = expected.get(`${col(out, "session")[i]}|${seq}`);
      expect(want).toBeDefined();
      worst = Math.max(worst, Math.abs((col(out, "x")[i] as number) - want!));
    });
    expect(worst).toBeLessThan(1e-9);
    // And it did something: the 40 Hz noise is gone from what came out.
    const raw = engineResultToDataFrame(await engine.query(`SELECT stddev(x) FROM ${inSql}`));
    const cleaned = engineResultToDataFrame(await engine.query(`SELECT stddev(x) FROM ${outSql}`));
    expect(Number(cleaned.columns[0].values[0])).toBeLessThan(Number(raw.columns[0].values[0]) * 0.85);
    await engine.close();
  });

  it("stops and says which session is too long, rather than running out of memory", async () => {
    const engine = await realEngine();
    const made = await new RecordingPieces({ projectId: PROJECT, datasetName: "Long one", session: "huge" }, { engine }).finish(recording(1500, 0));
    const nodes = [source("src", made.datasetId), step("sm", "signal-smooth", { columns: ["x"], method: "moving_average", windowSamples: 5, polyorder: 2, output: "replace" })];
    const flow = projectStore.upsertAsset({ type: "prepFlow", name: "Smooth", module: "prepFlow", status: "ready", metadata: { graph: { ...serializeGraph(nodes, [edge("src", "sm")]), outputNodeId: "sm" } } }, PROJECT)!;
    const run = (limit: number, n: string) =>
      processSignalsAdapter.execute({
        projectId: PROJECT, definitionId: `def-${n}`, runId: `run-${n}`, nodeId: `n-${n}`, attemptId: `a-${n}`,
        config: { projectId: PROJECT, prepFlowAssetId: flow.id, maxSessionRows: limit },
        inputs: { data: { kind: "Dataset", projectId: PROJECT, assetId: made.datasetId, versionId: made.versionId } },
        runtimeServices: { engine },
      });
    const over = await run(1000, "over");
    expect(over.ok).toBe(false);
    expect(over.reason).toMatch(/"huge" has 1,499 samples/);
    expect((await run(2000, "fine")).ok).toBe(true);
    await engine.close();
  });
});
