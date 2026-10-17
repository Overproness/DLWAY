// A model trained behind a real pipeline's preparation, found again from nothing but the project's records, and deployed. The chain is the one a person builds: a raw table is read, split, a PrepFlow
// workflow is fitted on the training rows (Fit preprocessing), a model is trained on the prepared rows and evaluated on the prepared test rows, and Deployment is opened on that model. Nothing in
// Deployment is told where the preparation is: it follows the lineage (model → training run → prepared version → fitted preprocessing → the raw version it was fitted on), asks for the data's own
// columns, and then scores the bundle on the raw test rows and compares the score with the one the Evaluate step recorded.
//
// What is faked, because neither runs under Vitest's Node environment: DuckDB (a CSV-backed stand-in, as in journeys.test.ts) and the TF.js worker, which here TRAINS AND PREDICTS FOR REAL with TF.js on the
// CPU backend. The adapters, the stores, the coordinator, the job runner and the Deployment code are the real ones.
//
// With DLWAY_LIVE_DUCKDB=wasm the stand-in is left out too: every read and write of a table goes through DuckDB-WASM, the engine the Studio runs in the browser (see
// __tests__/helpers/duckdbNodeEngine.ts), so the SQL Deployment sends for the held-out rows is run by the real thing.
//
//   DLWAY_LIVE_DUCKDB=wasm npx vitest run __tests__/deploy/heldOutLineage.test.ts

import "fake-indexeddb/auto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import * as tf from "@tensorflow/tfjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { Edge } from "@xyflow/react";
import type { EngineHandle, EngineQueryResult } from "../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../lib/dataHub/model/types";
import type { PrepFlowNode } from "../../lib/ml/preprocessing/graph/types";
import { deserializeModelArtifact, serializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../lib/runtime/tfjsClient";
import type { PipelineEdge, PipelineNode } from "../../lib/pipelines/types";
import type { SavedModelGraph } from "../../lib/pipelines/ml/trainingPlan";
import { DUCKDB_ENABLED, realEngine } from "../helpers/duckdbNodeEngine";

let mockedActiveProjectId: string | null = null;
vi.mock("@/lib/account-store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/account-store")>()), bumpCounter: vi.fn(), logActivity: vi.fn() }));
vi.mock("@/lib/project-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return {
    ...actual,
    setActiveProjectId: (id: string | null) => {
      mockedActiveProjectId = id;
      actual.setActiveProjectId(id);
    },
    getActiveProjectId: () => mockedActiveProjectId,
    getProjectLockState: () => "leader" as const,
    subscribeProjectLock: () => () => {},
  };
});

// ── DuckDB, stood in for ────────────────────────────────────────────────────────────────────────

/** A CSV-backed stand-in: answers any query with the table registered under a name the query mentions. A column of only numbers is numeric, as in DuckDB. */
function makeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number | null)[][] }>();
  const cell = (s: string): string | number | null => (s === "" ? null : !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (!sql.includes(name)) continue;
        const numeric = (i: number) => table.rows.length > 0 && table.rows.every((r) => typeof r[i] === "number");
        return { columns: table.headers.map((n, i) => ({ name: n, type: numeric(i) ? "Float64" : "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      }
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

// ── The TF.js worker, which trains and predicts for real ─────────────────────────────────────────

const TARGET = "churned";
const CLASSES = ["leaves", "stays"];

/** Trains a small network on the rows the Train step hands the worker (the prepared rows, each with its split), and keeps the artifact a run keeps. */
async function trainOn(records: Record<string, string | number>[], headers: string[]): Promise<ModelArtifactFile> {
  tf.randomUniform([1]).dispose();
  const features = headers.filter((h) => h !== TARGET && h !== "split");
  const train = records.filter((r) => r.split === "train");
  const xs = tf.tensor2d(train.map((r) => features.map((f) => Number(r[f]))));
  const ys = tf.tensor2d(train.map((r) => [r[TARGET] === CLASSES[1] ? 1 : 0]));
  const model = tf.sequential({ layers: [tf.layers.dense({ units: 12, activation: "relu", inputShape: [features.length] }), tf.layers.dense({ units: 1, activation: "sigmoid" })] });
  model.compile({ optimizer: tf.train.adam(0.05), loss: "binaryCrossentropy" });
  await model.fit(xs, ys, { epochs: 150, batchSize: train.length, verbose: 0 });
  try {
    return await serializeModelArtifact(model, { modelName: "churn-net", kind: "model", modality: { input: "tabular", output: "classification" }, featureNames: features, classNames: CLASSES });
  } finally {
    xs.dispose();
    ys.dispose();
    model.dispose();
  }
}

function realWorker(): () => TfjsWorkerLike {
  return () => {
    const worker: TfjsWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: string; payload?: { features?: number[][]; batchSize?: number; artifact?: ModelArtifactFile; hubData?: Record<string, string | number>[]; dataHeaders?: string[] } };
        const reply = (r: Record<string, unknown>) => worker.onmessage?.({ data: { id: m.id, ...r } });
        void (async () => {
          try {
            if (m.payload?.features && m.payload.artifact) {
              const model = await deserializeModelArtifact(m.payload.artifact);
              const out = model.predict(tf.tensor2d(m.payload.features)) as tf.Tensor;
              reply({ type: "metrics", metrics: { kind: "predictions", offset: 0, predictions: (await out.array()) as number[][] } });
              model.dispose();
              out.dispose();
            } else {
              reply({ type: "model-artifact", name: "model", artifact: await trainOn(m.payload?.hubData ?? [], m.payload?.dataHeaders ?? []) });
            }
            reply({ type: "done" });
          } catch (error) {
            reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
          }
        })();
      },
      terminate() {},
    };
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
}

// ── The environment ──────────────────────────────────────────────────────────────────────────────

let PROJECT = "lineage-0";
let count = 0;

async function freshEnv() {
  PROJECT = `lineage-${++count}`;
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../lib/ml/preprocessing/transforms/index");
  await import("../../lib/dataHub/formats/index");
  await import("../../lib/pipelines/adapters/index");
  const projectStore = await import("../../lib/project-store");
  const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../lib/ml/browserModels");
  const registry = await import("../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../lib/pipelines/runs/store");
  const runner = await import("../../lib/jobs/runner");
  const handler = await import("../../lib/jobs/handlers/pipelineStep");
  const templates = await import("../../lib/pipelines/templates/templates");
  const { serializeGraph } = await import("../../lib/ml/preprocessing/graph/graphSerialization");
  const fittedStore = await import("../../lib/ml/fittedPreprocessing");
  const records = await import("../../lib/deploy/records");
  const build = await import("../../lib/deploy/buildDeployment");
  const lineage = await import("../../lib/deploy/prep/find");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  projectStore.ensureProject(PROJECT, PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  handler.setPipelineStepEngineFactoryForTests(async () => (DUCKDB_ENABLED ? realEngine() : makeEngine()));
  handler.setPipelineStepRuntimeServicesForTests({ tfjsWorkerFactory: realWorker() });
  handler.registerPipelineStepJobHandler();
  return { projectStore, useDatasetStore, opfs, browserModels, registry, revisionStore, coordinator, runsStore, runner, templates, serializeGraph, fittedStore, records, build, lineage };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, name: string, csvText: string) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob(PROJECT, new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv",
    stats: { fileCount: 1, totalBytes: stored.size, rowCount: csvText.trim().split("\n").length - 1, columnCount: csvText.split("\n")[0].split(",").length },
  });
  return dataset;
}

async function run(env: Env, built: { name: string; nodes: PipelineNode[]; edges: PipelineEdge[] }) {
  const requiredCapabilities = [...new Set(built.nodes.flatMap((n) => env.registry.getOperationAdapter(n.operationId)?.requiredCapabilities ?? []))];
  const revision = await env.revisionStore.publishRevision({ projectId: PROJECT, name: built.name, nodes: built.nodes, edges: built.edges, requiredCapabilities });
  const stop = env.runner.startScheduler();
  try {
    const started = await env.coordinator.startRun({ projectId: PROJECT, revisionId: revision.id });
    if (!started.ok) throw new Error(`The run was refused: ${started.issues.map((i) => i.message).join("; ")}`);
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    if (!finished) throw new Error("The run left no record.");
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    const why = `${finished.status}${finished.failureSummary ? `: ${finished.failureSummary}` : ""} | ${nodeRuns.map((n) => `${n.nodeId}: ${n.status}${n.errorMessage ? ` (${n.errorMessage})` : ""}`).join("; ")}`;
    return { run: finished, node: (id: string) => nodeRuns.find((n) => n.nodeId === id), why };
  } finally {
    stop();
  }
}

// ── The data and the preparation ─────────────────────────────────────────────────────────────────

/** 400 customers. Churn follows income for the free plan and age for everyone, so the prepared numbers carry it. */
function customersCsv(): string {
  const rows = ["age,income,plan,churned"];
  for (let i = 0; i < 400; i++) {
    const age = 20 + ((i * 7) % 50);
    const income = 20000 + ((i * 7919) % 1000) * 100;
    const plan = ["free", "pro", "team"][(i * 5 + (i >> 3)) % 3];
    rows.push(`${age},${income},${plan},${(plan === "free" && income < 60000) || age > 62 ? "leaves" : "stays"}`);
  }
  return rows.join("\n");
}

const stepNode = (id: string, transformId: string, params: Record<string, unknown>): PrepFlowNode => ({ id, type: "default", position: { x: 200, y: 0 }, data: { kind: "step", transformId, enabled: true, status: "configured", params } });

function savePrepFlow(env: Env) {
  const steps = [stepNode("z", "z-score-standardization", { columns: ["age", "income"] }), stepNode("oh", "one-hot-encode", { columns: ["plan"], handleUnknown: "all-zeros", dropFirst: false })];
  const nodes: PrepFlowNode[] = [{ id: "src", type: "default", position: { x: 0, y: 0 }, data: { kind: "source", datasetId: "ds-any", datasetName: "customers" } }, ...steps];
  const edges: Edge[] = steps.map((s, i) => ({ id: `e${i}`, source: i === 0 ? "src" : steps[i - 1].id, target: s.id }));
  return env.projectStore.upsertAsset(
    { type: "prepFlow", name: "Customer preparation", module: "prepFlow", status: "ready", metadata: { graph: { ...env.serializeGraph(nodes, edges), outputNodeId: "oh", targetColumns: [TARGET] } } },
    PROJECT,
  )!;
}

const modelGraph = (): SavedModelGraph => ({
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "5" } },
    { id: "h", type: "dense", x: 0, y: 0, config: { units: 12, activation: "relu" } },
    { id: "last", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
    { id: "out", type: "output", x: 0, y: 0, config: { targetColumn: TARGET, taskType: "classification" } },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
    { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
    { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { modelName: "churn-net", epochs: 3, batchSize: 16 },
});

/** The whole chain, run through the real coordinator: read → split → fit preprocessing → train → evaluate. */
async function trainedBehindPreparation(env: Env) {
  const dataset = await addDataset(env, "customers", customersCsv());
  const prepFlow = savePrepFlow(env);
  env.projectStore.upsertAsset({ id: "graph-churn", type: "modelGraph", name: "Churn net", module: "modelBuilder", status: "ready", metadata: { graph: modelGraph() } }, PROJECT);
  const built = await env.templates.buildTemplate(PROJECT, "retrain-evaluate", { data: dataset.id, graph: "graph-churn" });
  if (!built.ok) throw new Error(built.message);
  // The preparation goes between the split and the model: Fit preprocessing fits on the training rows and prepares the rest with those numbers.
  const fit: PipelineNode = { id: "fit", operationId: "ml.fitPreprocessing", operationVersion: 1, config: { projectId: PROJECT, prepFlowAssetId: prepFlow.id }, inputs: [], outputs: [] };
  const through = (edge: PipelineEdge): PipelineEdge => ({ ...edge, sourceNodeId: "fit", sourcePort: "output" });
  const edges = [
    ...built.edges.filter((e) => e.sourceNodeId !== "split"),
    { sourceNodeId: "split", sourcePort: "partitions", targetNodeId: "fit", targetPort: "data", kind: "data" } as PipelineEdge,
    ...built.edges.filter((e) => e.sourceNodeId === "split").map(through),
  ];
  const ran = await run(env, { name: built.name, nodes: [...built.nodes, fit], edges });
  expect(ran.run.status, ran.why).toBe("succeeded");
  const model = ran.node("train")!.outputsByPort!.model;
  const evaluation = ran.node("evaluate")!.outputsByPort!.metrics;
  return { dataset, prepFlow, ran, modelId: model.assetId!, evaluationId: evaluation.assetId! };
}

const runtimeDir = join(process.cwd(), "public", "deploy-runtime");
const readRuntime = async (path: string) => new Uint8Array(await readFile(join(runtimeDir, path)));

describe("a model trained behind a pipeline's preparation, deployed from nothing but the project's records", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function deploy(env: Env, modelId: string, corrections?: { inputs: "features" }) {
    const model = env.projectStore.getAsset(modelId, PROJECT)!;
    const artifact = (await env.browserModels.readBrowserModelArtifact(PROJECT, env.browserModels.browserModelPath(modelId)))!;
    const deployment = env.records.ensureDeployment(PROJECT, { modelAssetId: modelId, modelName: model.name })!;
    if (corrections) env.records.saveCorrections(PROJECT, deployment.asset.id, corrections);
    const built = await env.build.buildDeployable({
      projectId: PROJECT,
      deployment: env.records.getDeployment(PROJECT, deployment.asset.id)!,
      modelAssetId: modelId,
      artifact,
      readRuntime,
      tf: tf as never,
      onnx: "skip",
      engine: DUCKDB_ENABLED ? await realEngine() : makeEngine(),
    });
    return { built, artifact };
  }

  it("finds the preparation by following the lineage, and the page asks for the data's own columns", { timeout: 120_000 }, async () => {
    const env = await freshEnv();
    const { modelId, ran } = await trainedBehindPreparation(env);
    expect(ran.node("fit")!.status).toBe("succeeded");

    // The model a pipeline trained does not name its data; the lineage does.
    const model = env.projectStore.getAsset(modelId, PROJECT)!;
    expect(model.metadata.dataVersionId).toBeUndefined();
    const prepared = ran.node("fit")!.outputsByPort!.output;
    const { trainedOn } = await import("../../lib/deploy/lineage");
    expect(trainedOn(PROJECT, modelId)).toEqual({ versionId: prepared.versionId, datasetId: prepared.assetId });
    const artifact = (await env.browserModels.readBrowserModelArtifact(PROJECT, env.browserModels.browserModelPath(modelId)))!;
    const found = await env.lineage.findPrep(PROJECT, modelId, artifact);
    expect(found).not.toBeNull();
    expect(found!.name).toMatch(/Customer preparation, fitted/);
    expect(found!.rawVersionId).toBeTruthy();
    expect(found!.source.pipeline.steps.map((s) => s.transformId)).toEqual(["z-score-standardization", "one-hot-encode"]);

    const { built } = await deploy(env, modelId);
    if (!built.ok) throw new Error(built.reason);
    const input = built.resolved.signature.input;
    if (input.kind !== "tabular") throw new Error("a table");
    // DuckDB reads whole numbers as integers; the stand-in reads every number as a decimal. Either way they are numbers, and the plan a category.
    expect(input.fields.map((f) => f.name)).toEqual(["age", "income", "plan"]);
    expect(input.fields.map((f) => f.type)).toEqual([expect.stringMatching(/^(number|integer)$/), expect.stringMatching(/^(number|integer)$/), "category"]);
    expect(input.fields.find((f) => f.name === "plan")?.options).toEqual(["free", "pro", "team"]);
    expect(input.prep?.output).toEqual(["age", "income", "plan_free", "plan_pro", "plan_team"]);
  });

  it("scores the bundle on the raw test rows and finds the score the Evaluate step recorded", { timeout: 120_000 }, async () => {
    const env = await freshEnv();
    const { modelId, evaluationId } = await trainedBehindPreparation(env);
    const recorded = env.projectStore.getAsset(evaluationId, PROJECT)!.metadata.metrics as { accuracy: number };
    expect(recorded.accuracy).toBeGreaterThan(0.8); // a model that learned something, or the comparison says nothing

    const { built } = await deploy(env, modelId);
    if (!built.ok) throw new Error(built.reason);
    const check = built.report.results.find((r) => r.id === "heldOut");
    expect(check, JSON.stringify(built.report.results.map((r) => [r.id, r.status, r.message]))).toBeDefined();
    expect(check!.status, check!.message).toBe("passed");
    expect(check!.message).toMatch(/entered as the data's own values/);
    expect(check!.message).toMatch(new RegExp(`against ${(recorded.accuracy * 100).toFixed(1)}% recorded`));
    // The same rows, through the program and the model: the same predictions as the pipeline's, to the row.
    const accuracy = Number(/accuracy ([\d.]+)%/.exec(check!.message)![1]);
    expect(accuracy).toBeCloseTo(recorded.accuracy * 100, 1);
  });

  it("scores a page that takes the prepared numbers on the prepared test rows", { timeout: 120_000 }, async () => {
    const env = await freshEnv();
    const { modelId } = await trainedBehindPreparation(env);
    const { built } = await deploy(env, modelId, { inputs: "features" });
    if (!built.ok) throw new Error(built.reason);
    const input = built.resolved.signature.input;
    expect(input.kind === "tabular" && input.fields.map((f) => f.name)).toEqual(["age", "income", "plan_free", "plan_pro", "plan_team"]);
    const check = built.report.results.find((r) => r.id === "heldOut")!;
    expect(check.status, check.message).toBe("passed");
    expect(check.message).toMatch(/as the numbers the model reads/);
  });

  it("warns when the preparation in the bundle is not the one the model was trained behind, which no other check can see", { timeout: 120_000 }, async () => {
    const env = await freshEnv();
    const { modelId } = await trainedBehindPreparation(env);

    // Replace the fitted preprocessing with one fitted on other numbers (income measured in another unit): the program written from it agrees with it perfectly, so "raw values give the
    // preprocessing's numbers" passes, and the bundle is wrong all the same.
    const asset = env.projectStore.getProjectAssets(PROJECT).find((a) => a.type === "fittedPreprocessing")!;
    const file = (await env.fittedStore.loadFittedPreprocessing(PROJECT, asset.metadata.hash as string))!;
    const z = file.pipeline.fittedStates["z"].state as { params: Record<string, { mean: number; std: number }> };
    z.params.income = { mean: z.params.income.mean + 4 * z.params.income.std, std: z.params.income.std };
    z.params.age = { mean: z.params.age.mean - 3 * z.params.age.std, std: z.params.age.std };
    const saved = await env.fittedStore.saveFittedPreprocessing(PROJECT, file);
    env.projectStore.upsertAsset({ ...asset, metadata: { hash: saved.hash } }, PROJECT);

    const { built } = await deploy(env, modelId);
    if (!built.ok) throw new Error(built.reason);
    expect(built.report.results.find((r) => r.id === "prep")?.status).toBe("passed");
    const check = built.report.results.find((r) => r.id === "heldOut")!;
    expect(check.status, check.message).toBe("warning");
    expect(check.message).toMatch(/Lower by [\d.]+ points/);
    // A warning does not stop a build: the person decides.
    expect(built.report.ok).toBe(true);
  });

  it("says why it was skipped when the model was never evaluated", { timeout: 120_000 }, async () => {
    const env = await freshEnv();
    const { modelId } = await trainedBehindPreparation(env);
    // The step scores every partition it is asked for; take all of its records away.
    for (const record of env.projectStore.getProjectAssets(PROJECT).filter((x) => x.type === "evaluationRun")) env.projectStore.removeAsset(record.id, PROJECT);
    const { built } = await deploy(env, modelId);
    if (!built.ok) throw new Error(built.reason);
    const check = built.report.results.find((r) => r.id === "heldOut")!;
    expect(check.status).toBe("skipped");
    expect(check.message).toMatch(/No evaluation of this model on held-out rows is recorded/);
  });
});
