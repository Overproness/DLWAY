// The "Tune neural network" step end to end: Split -> Tune (the real search, the real generated training code, a stand-in for the TF.js worker that reads the settings
// out of the code and reports a validation loss per epoch). The DuckDB engine is a fake; everything else is what a browser run does.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows } from "../../helpers/classicalHarness";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number)[][] }>();
  const cell = (s: string): string | number => (s !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(cell)) });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

/** A stand-in for the TF.js worker: reads the hidden layer's units, the optimizer's learning rate, the dropout rate and the epochs out of the code the generator wrote, and reports a
 *  validation loss per epoch that is lowest at 64 units, learning rate 0.01 and dropout 0.2. */
function fakeWorker(record: { codes: string[]; payloads: unknown[]; terminated: number }, delayMs = 0): () => TfjsWorkerLike {
  return () => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const w = {
      onmessage: null as ((e: { data: unknown }) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: string; code: string; payload: unknown };
        record.codes.push(m.code);
        record.payloads.push(m.payload);
        const units = Number(/dense\(\{ units: (\d+), activation: 'relu'/.exec(m.code)?.[1] ?? 16);
        const lr = Number(/tf\.train\.adam\(([\d.e-]+)/.exec(m.code)?.[1] ?? 0.01);
        const rate = Number(/dropout\(\{ rate: ([\d.]+)/.exec(m.code)?.[1] ?? 0.2);
        const epochs = Number(/const TOTAL_EPOCHS = (\d+)/.exec(m.code)?.[1] ?? 5);
        const floor = 0.3 + Math.abs(Math.log2(units / 64)) * 0.05 + Math.abs(Math.log10(lr / 0.01)) * 0.1 + Math.abs(rate - 0.2);
        const send = (data: unknown) => w.onmessage?.({ data: { id: m.id, ...(data as object) } });
        for (let e = 1; e <= epochs; e++) {
          const emit = () => send({ type: "metrics", metrics: { kind: "epoch", epoch: e, totalEpochs: epochs, loss: floor + 1 / e, valLoss: floor + 1.5 / e, valAccuracy: 1 - floor / 2 } });
          if (delayMs === 0) queueMicrotask(emit);
          else timers.push(setTimeout(emit, e * delayMs));
        }
        // Like the generated code, a training that is given test rows evaluates them once at the end and reports it.
        const testRows = ((m.payload as { hubData?: { split?: string }[] } | undefined)?.hubData ?? []).filter((r) => r.split === "test").length;
        if (testRows > 0) {
          const emitTest = () => send({ type: "metrics", metrics: { kind: "test", rows: testRows, loss: floor + 0.5, accuracy: 1 - floor / 2 - 0.05 } });
          if (delayMs === 0) queueMicrotask(emitTest);
          else timers.push(setTimeout(emitTest, (epochs + 0.5) * delayMs));
        }
        const done = () => send({ type: "done" });
        if (delayMs === 0) queueMicrotask(done);
        else timers.push(setTimeout(done, (epochs + 1) * delayMs));
      },
      terminate() {
        record.terminated++;
        timers.forEach(clearTimeout);
      },
    };
    queueMicrotask(() => w.onmessage?.({ data: { type: "ready" } }));
    return w as never;
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { splitDatasetAdapter } = await import("../../../lib/pipelines/adapters/splitDatasetAdapter");
  const { tuneNeuralAdapter } = await import("../../../lib/pipelines/adapters/tuneNeuralAdapter");
  const { getOperationAdapter } = await import("../../../lib/pipelines/adapters/registry");
  await import("../../../lib/pipelines/adapters/index");
  const { STEP_PALETTE } = await import("../../../lib/pipelines/operations/stepPalette");
  const { operationLabel } = await import("../../../lib/pipelines/operations/operationInfo");
  const { summarizeNode } = await import("../../../components/studio/pipelines/editor/nodeSummary");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, splitDatasetAdapter, tuneNeuralAdapter, getOperationAdapter, STEP_PALETTE, operationLabel, summarizeNode };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const rows = churnRows(240).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));
const csvText = (() => {
  const headers = Object.keys(rows[0]);
  return [headers.join(","), ...rows.map((r) => headers.map((h) => String(r[h as keyof typeof r])).join(","))].join("\n");
})();

async function addCsvVersion(env: Env, datasetId: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  return env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: rows.length, columnCount: 4 } });
}

type Record_ = { codes: string[]; payloads: unknown[]; terminated: number };
const newRecord = (): Record_ => ({ codes: [], payloads: [], terminated: 0 });

function ctxFor<T>(config: T, inputs: Record<string, ArtifactReference>, record: Record_, extra: Partial<ExecuteContext<T>> = {}, delayMs = 0): ExecuteContext<T> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: fakeWorker(record, delayMs) }, ...extra };
}

const networkGraph = (task: "classification" | "regression" = "classification"): SavedModelGraph => ({
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "3" } },
    { id: "d1", type: "dense", x: 0, y: 0, config: { units: 16, activation: "relu" } },
    { id: "dr", type: "dropout", x: 0, y: 0, config: { p: 0.2 } },
    { id: "d2", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: "Churn", taskType: task } },
    { id: "opt", type: "adam", x: 0, y: 0, config: { lr: 0.01 } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "d1", toPort: 0 },
    { id: "c2", fromNode: "d1", fromPort: 0, toNode: "dr", toPort: 0 },
    { id: "c3", fromNode: "dr", fromPort: 0, toNode: "d2", toPort: 0 },
    { id: "c4", fromNode: "d2", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { epochs: 7, batchSize: 64 },
});

describe("the Tune neural network step", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function setup(env: Env, graph: SavedModelGraph, splitExtra: Record<string, unknown> = {}) {
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "churn", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id);
    const input: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
    const split = await env.splitDatasetAdapter.execute(
      ctxFor({ projectId: "proj-1", trainFraction: 0.6, valFraction: 0.2, splitMode: "stratified" as const, randomSeed: 3, stratifyColumn: "Churn", ...splitExtra }, { data: input }, newRecord()),
    );
    const graphAsset = env.projectStore.upsertAsset({ type: "modelGraph", name: "Churn net", module: "modelBuilder", status: "ready", metadata: { graph } }, "proj-1")!;
    return { partitions: split.outputs.partitions as ArtifactReference, graphAsset };
  }

  const config = (graphAsset: { id: string }, extra: Record<string, unknown> = {}) => ({ projectId: "proj-1", modelGraphAssetId: graphAsset.id, method: "random" as const, trials: 6, seed: 2, ...extra });

  it("is offered in the step palette with sensible defaults, is registered, and has a name and a summary", async () => {
    const env = await freshEnv();
    const step = env.STEP_PALETTE.find((s) => s.operationId === "ml.tuneNeural")!;
    expect(step.label).toBe("Tune neural network");
    expect(step.defaultConfig("proj-1")).toMatchObject({ projectId: "proj-1", modelGraphAssetId: "", method: "tpe", trials: 12, stopPoorTrials: "median", seed: 1 });
    expect(env.operationLabel("ml.tuneNeural")).toBe("Tune Neural Network");
    expect(env.getOperationAdapter("ml.tuneNeural")).toBeTruthy();
    const lines = env.summarizeNode({ operationId: "ml.tuneNeural", config: { ...(step.defaultConfig("proj-1") as object), modelGraphAssetId: "" } } as never);
    expect(lines.join(" ")).toMatch(/Bayesian search, 12 trials, poor trials stopped early/);
  });

  it("runs a search with the real generated code, writes the study as an asset of the run, and says what it found", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, networkGraph());
    const record = newRecord();
    const progress: string[] = [];
    const result = await env.tuneNeuralAdapter.execute(ctxFor(config(graphAsset, { stopPoorTrials: "off" }), { data: partitions }, record, { onProgress: (_f, m) => progress.push(m ?? "") }));
    expect(result.ok).toBe(true);
    expect(result.outputs.study).toMatchObject({ kind: "MetricSet", producedByOperationId: "ml.tuneNeural" });
    const study = env.projectStore.getAsset((result.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect(study.type).toBe("tuningStudy");
    expect(study.metadata).toMatchObject({ engine: "neural", method: "random", metric: "val_loss", direction: "minimize", seed: 2, source: "pipeline", pipelineRunId: "run-1", nodeId: "node-1", targetColumn: "Churn" });
    expect((study.metadata.trials as unknown[]).length).toBe(6);
    expect(study.inputs).toContain(graphAsset.id);
    // The network as it is now is trained first (the number to beat), then one training per trial, then the best settings once more to be scored on the test rows.
    expect(record.codes).toHaveLength(8);
    // No trial is given the test rows: only the last training, the one that scores the best settings, is.
    const testRowsGiven = record.payloads.map((p) => (p as { hubData: { split: string }[] }).hubData.filter((r) => r.split === "test").length);
    expect(testRowsGiven.slice(0, 7).every((n) => n === 0)).toBe(true);
    expect(testRowsGiven[7]).toBeGreaterThan(0);
    expect(study.metadata.testScore).toMatchObject({ rows: testRowsGiven[7] });
    expect(result.diagnostics.join(" ")).toMatch(/Scored once on the \d+ test rows \(none of them used to choose\): validation loss/);
    expect(result.diagnostics.join(" ")).toMatch(/Tried 6 settings of the network \(random\)/);
    expect(result.diagnostics.join(" ")).toMatch(/Best validation loss .*the network as it is now scores/);
    expect(result.diagnostics.join(" ")).toMatch(/Best settings: /);
    expect(progress.some((m) => /Trial 6 of 6/.test(m))).toBe(true);
  }, 60_000);

  it("is deterministic for a seed: the same settings are tried and score the same", async () => {
    const env = await freshEnv();
    const first = await setup(env, networkGraph());
    const a = await env.tuneNeuralAdapter.execute(ctxFor(config(first.graphAsset, { stopPoorTrials: "off" }), { data: first.partitions }, newRecord()));
    expect(a.ok).toBe(true);
    const studyA = env.projectStore.getAsset((a.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    const b = await env.tuneNeuralAdapter.execute(ctxFor(config(first.graphAsset, { stopPoorTrials: "off" }), { data: first.partitions }, newRecord(), { runId: "run-2", nodeId: "node-2" }));
    const studyB = env.projectStore.getAsset((b.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    const pairs = (s: typeof studyA) => (s.metadata.trials as { params: unknown; value: number }[]).map((t) => [t.params, t.value]);
    expect(pairs(studyB)).toEqual(pairs(studyA));
  }, 120_000);

  it("stops poor trials early when asked, by either rule, and never when turned off", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, networkGraph());
    for (const rule of ["median", "halving"] as const) {
      const record = newRecord();
      const result = await env.tuneNeuralAdapter.execute(ctxFor(config(graphAsset, { trials: 24, stopPoorTrials: rule }), { data: partitions }, record, {}, 1));
      expect(result.ok).toBe(true);
      const study = env.projectStore.getAsset((result.outputs.study as ArtifactReference).assetId!, "proj-1")!;
      const trials = study.metadata.trials as { state: string; value: number | null }[];
      expect(trials.some((t) => t.state === "pruned")).toBe(true);
      expect(result.diagnostics.join(" ")).toMatch(/stopped early/);
      expect(record.terminated).toBeGreaterThan(0);
    }
    const off = await env.tuneNeuralAdapter.execute(ctxFor(config(graphAsset, { trials: 12, stopPoorTrials: "off" }), { data: partitions }, newRecord(), {}, 1));
    const offStudy = env.projectStore.getAsset((off.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect((offStudy.metadata.trials as { state: string }[]).some((t) => t.state === "pruned")).toBe(false);
    expect(off.diagnostics.join(" ")).not.toMatch(/stopped early/);
  }, 180_000);

  it("scores by validation accuracy when told to, higher being better", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, networkGraph());
    const result = await env.tuneNeuralAdapter.execute(ctxFor(config(graphAsset, { metric: "val_accuracy", trials: 4, stopPoorTrials: "off" }), { data: partitions }, newRecord()));
    expect(result.ok).toBe(true);
    const study = env.projectStore.getAsset((result.outputs.study as ArtifactReference).assetId!, "proj-1")!;
    expect(study.metadata).toMatchObject({ metric: "val_accuracy", direction: "maximize" });
    expect(result.diagnostics.join(" ")).toMatch(/Best validation accuracy/);
  }, 60_000);

  it("refuses what it cannot tune, with the reason", async () => {
    const env = await freshEnv();
    const valid = env.projectStore.upsertAsset({ type: "modelGraph", name: "Churn net", module: "modelBuilder", status: "ready", metadata: { graph: networkGraph() } }, "proj-1")!;
    expect((await env.tuneNeuralAdapter.validate(config(valid))).ok).toBe(true);
    const classical = env.projectStore.upsertAsset({ type: "modelGraph", name: "knn", module: "modelBuilder", status: "ready", metadata: { graph: { nodes: [{ id: "k", type: "knn", x: 0, y: 0, config: { k: 5 } }], connections: [] } } }, "proj-1")!;
    expect((await env.tuneNeuralAdapter.validate(config(classical))).issues[0].message).toMatch(/classical-ML node/);
    const noOutput = env.projectStore.upsertAsset({ type: "modelGraph", name: "bare", module: "modelBuilder", status: "ready", metadata: { graph: { nodes: [{ id: "d", type: "dense", x: 0, y: 0, config: {} }], connections: [] } } }, "proj-1")!;
    expect((await env.tuneNeuralAdapter.validate(config(noOutput))).ok).toBe(false);
    expect((await env.tuneNeuralAdapter.validate({ ...config(valid), trials: 0 })).ok).toBe(false);
    expect((await env.tuneNeuralAdapter.validate({ ...config(valid), modelGraphAssetId: "gone" })).issues[0].message).toMatch(/no saved graph/);
    const regression = env.projectStore.upsertAsset({ type: "modelGraph", name: "reg", module: "modelBuilder", status: "ready", metadata: { graph: networkGraph("regression") } }, "proj-1")!;
    expect((await env.tuneNeuralAdapter.validate(config(regression, { metric: "val_accuracy" }))).issues[0].message).toMatch(/predicts a number.*validation loss/);
  });

  it("says when the data has no split, no train rows or no validation rows", async () => {
    const env = await freshEnv();
    const graph = env.projectStore.upsertAsset({ type: "modelGraph", name: "Churn net", module: "modelBuilder", status: "ready", metadata: { graph: networkGraph() } }, "proj-1")!;
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "unsplit", kind: "tabular", origin: "data_hub" });
    const version = await addCsvVersion(env, dataset.id);
    const unsplit: ArtifactReference = { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
    const result = await env.tuneNeuralAdapter.execute(ctxFor(config(graph), { data: unsplit }, newRecord()));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no "split" column/);
    const noValidation = await setup(env, networkGraph(), { trainFraction: 0.8, valFraction: 0 });
    const result2 = await env.tuneNeuralAdapter.execute(ctxFor(config(noValidation.graphAsset), { data: noValidation.partitions }, newRecord()));
    expect(result2.ok).toBe(false);
    expect(result2.reason).toMatch(/no "val" rows/);
  });

  it("stops when cancelled", async () => {
    const env = await freshEnv();
    const { partitions, graphAsset } = await setup(env, networkGraph());
    const controller = new AbortController();
    controller.abort();
    const result = await env.tuneNeuralAdapter.execute(ctxFor(config(graphAsset), { data: partitions }, newRecord(), { cancellationSignal: controller.signal }));
    expect(result.ok).toBe(false);
  });
});
