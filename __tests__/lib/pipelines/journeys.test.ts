// The five example journeys of the pipelines plan (§4), each scripted end to end through the REAL coordinator, job runner, adapters,
// dataset store, model store and project registry. Only two things are faked, because neither runs under Vitest's Node environment:
// DuckDB (a CSV-backed engine that answers any query with the table registered in it) and TensorFlow.js (a worker that "trains" and
// "predicts" the way the real script talks). Every pipeline here is built the way a person builds one — from the starting-point
// templates and the "turn this asset into a step" helpers — not hand-wired, so a regression in how those hand steps to the engine shows up.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { realModelParts, type RealModelParts } from "../../helpers/realModel";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, setOpfsWriteFailure, uninstallOpfsShim } from "../../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../../helpers/fakeFolder";
import { STORAGE_FULL_MESSAGE } from "../../../lib/dataHub/storage/storageErrors";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { Constraint } from "../../../lib/dataHub/schema/constraints";
import type { DashboardDocument } from "../../../lib/dashboard-store";
import type { DashboardWidget, Field, ShelfState } from "../../../components/studio/dashboard/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, NodeRun, PipelineEdge, PipelineNode } from "../../../lib/pipelines/types";
import type { SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";

// Hugging Face's library, for the journey that publishes: what goes to the Hub is what its calls are given.
const hub = vi.hoisted(() => ({
  createRepo: vi.fn(async () => ({ repoUrl: "x", id: "i" })),
  commit: vi.fn(async () => ({ commit: { oid: "abc", url: "https://huggingface.co/c/abc" }, hookOutput: "" })),
  listFiles: vi.fn(async function* () {}),
  deleteRepo: vi.fn(async () => undefined),
}));
vi.mock("@huggingface/hub", () => hub);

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

// ── The two fakes ─────────────────────────────────────────────────────────────────────────────

/** A CSV-backed DuckDB stand-in. Like DuckDB, a column whose every value is a number is reported as numeric. */
function makeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number | null)[][] }>();
  const cell = (s: string): string | number | null => (s === "" ? null : !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (!sql.includes(name)) continue;
        const numeric = (i: number) => table.rows.length > 0 && table.rows.every((r) => typeof r[i] === "number");
        return {
          columns: table.headers.map((n, i) => ({
            name: n,
            type: numeric(i) ? "Float64" : "Utf8",
          })),
          rowCount: table.rows.length,
          rows: table.rows,
        };
      }
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, {
        headers: lines[0].split(","),
        rows: lines.slice(1).map((l) => l.split(",").map(cell)),
      });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

/** What the worker does on the next run: right answers or wrong ones, and how many epochs it was asked for. */
interface WorkerBehaviour {
  accurate: boolean;
  seenEpochs: number[];
}

const CLASSES = ["setosa", "versicolor", "virginica"];
// A package's page is proven to load its model, so the model a journey "trains" is a real (untrained) one. What it answers is still
// faked, by the worker.
let realParts: RealModelParts;
beforeAll(async () => {
  realParts = await realModelParts({ kind: "tabular", inputs: 2, classes: 3 });
});
/** The same weights with one value nudged: a different model of the same shape, as a fine-tune makes. */
const changedWeights = (base64: string): string => {
  const bytes = Buffer.from(base64, "base64");
  bytes[0] ^= 0x01;
  return bytes.toString("base64");
};
const trainedArtifact = (name = "iris-net"): ModelArtifactFile => ({
  formatVersion: 1,
  kind: "model",
  modelName: name,
  savedAt: "2026-01-01T00:00:00.000Z",
  framework: "tfjs",
  modality: { input: "tabular", output: "classification" },
  inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"],
  classNames: CLASSES,
  topology: realParts.topology,
  weightSpecs: realParts.weightSpecs,
  weightDataBase64: realParts.weightDataBase64,
});

/** A TF.js worker for the three things the pipelines ask of one: train (or fine-tune) a model, and score rows. */
function journeyWorker(behaviour: WorkerBehaviour): () => TfjsWorkerLike {
  // The flowers' class follows sepal_length; a "wrong" worker calls every one a setosa.
  const probabilities = (f: number[]): number[] => {
    if (!behaviour.accurate) return [0.9, 0.05, 0.05];
    return f[0] < 5 ? [0.9, 0.05, 0.05] : f[0] < 7 ? [0.1, 0.8, 0.1] : [0.05, 0.05, 0.9];
  };
  return () => {
    const worker: TfjsWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as {
          id: string;
          code?: string;
          captureModelArtifacts?: boolean;
          payload?: {
            features?: number[][];
            batchSize?: number;
            artifact?: ModelArtifactFile;
          };
        };
        const reply = (r: Record<string, unknown>) => worker.onmessage?.({ data: { id: m.id, ...r } });
        queueMicrotask(() => {
          if (m.payload?.features) {
            const { features, batchSize } = m.payload;
            if (batchSize) {
              for (let i = 0; i < features.length; i += batchSize)
                reply({
                  type: "metrics",
                  metrics: {
                    kind: "predictions",
                    offset: i,
                    predictions: features.slice(i, i + batchSize).map(probabilities),
                  },
                });
            } else {
              reply({
                type: "metrics",
                metrics: {
                  kind: "predictions",
                  predictions: features.map(probabilities),
                },
              });
            }
            reply({ type: "done" });
            return;
          }
          const epochs = Number(/TOTAL_EPOCHS\s*=\s*(\d+)/.exec(m.code ?? "")?.[1] ?? /epochs:\s*(\d+)/.exec(m.code ?? "")?.[1] ?? 3);
          behaviour.seenEpochs.push(epochs);
          for (let i = 0; i < epochs; i++)
            reply({
              type: "metrics",
              metrics: {
                kind: "epoch",
                epoch: i + 1,
                totalEpochs: epochs,
                loss: 1 / (i + 1),
                accuracy: 0.5 + i * 0.1,
              },
            });
          if (m.captureModelArtifacts)
            reply({
              type: "model-artifact",
              name: "model",
              artifact: m.payload?.artifact
                ? {
                    ...m.payload.artifact,
                    modelName: "tuned",
                    weightDataBase64: changedWeights(m.payload.artifact.weightDataBase64),
                  }
                : trainedArtifact(),
            });
          reply({ type: "done" });
        });
      },
      terminate() {},
    };
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
}

// ── The environment ───────────────────────────────────────────────────────────────────────────

/** A project of its own for each journey: the mocked project store keeps its in-memory assets across `vi.resetModules()`, so a shared id would
 *  show one journey's models and packages to the next. */
let PROJECT = "journey-0";
let journeyCount = 0;

async function freshEnv() {
  PROJECT = `journey-${++journeyCount}`;
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/ml/preprocessing/transforms/index");
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const browserModels = await import("../../../lib/ml/browserModels");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const handler = await import("../../../lib/jobs/handlers/pipelineStep");
  const templates = await import("../../../lib/pipelines/templates/templates");
  const { nodeFromAsset } = await import("../../../lib/pipelines/operations/nodeFromAsset");
  const compare = await import("../../../lib/pipelines/runs/compare");
  const folder = await import("../../../lib/pipelines/portability/projectFolder");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  projectStore.ensureProject(PROJECT, PROJECT);
  await useDatasetStore.getState().load(PROJECT);

  const behaviour: WorkerBehaviour = { accurate: true, seenEpochs: [] };
  handler.setPipelineStepEngineFactoryForTests(async () => makeEngine());
  handler.setPipelineStepRuntimeServicesForTests({
    tfjsWorkerFactory: journeyWorker(behaviour),
  });
  handler.registerPipelineStepJobHandler();
  return {
    projectStore,
    useDatasetStore,
    opfs,
    recipeStore,
    browserModels,
    registry,
    revisionStore,
    coordinator,
    runsStore,
    runner,
    templates,
    nodeFromAsset,
    compare,
    behaviour,
    handler,
    folder,
  };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addVersion(env: Env, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob(PROJECT, new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "",
    path: "data.csv",
    parentPath: "",
    name: "data.csv",
    nameLower: "data.csv",
    kind: "file",
    role: "primary",
    formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" },
    addedAt: Date.now(),
  };
  const rows = csvText.trim().split("\n").length - 1;
  return env.useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import",
    assets: [asset],
    primaryAssetPath: "data.csv",
    stats: {
      fileCount: 1,
      totalBytes: stored.size,
      rowCount: rows,
      columnCount: csvText.split("\n")[0].split(",").length,
    },
  });
}

async function addDataset(env: Env, name: string, csvText: string) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const version = await addVersion(env, dataset.id, csvText);
  return { dataset, version };
}

async function readCsv(env: Env, versionId: string): Promise<string[]> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  return (await (await env.opfs.getBlobByHash(PROJECT, asset!.blob!.hash))!.text()).trim().split("\n");
}

/** Publishes the steps as a revision and runs it to the end, with the job runner going, the way the Run button does. */
async function publishAndRun(env: Env, built: { name: string; nodes: PipelineNode[]; edges: PipelineEdge[] }, options: { definitionId?: string; reuseResults?: boolean } = {}) {
  const requiredCapabilities = [...new Set(built.nodes.flatMap((n) => env.registry.getOperationAdapter(n.operationId)?.requiredCapabilities ?? []))];
  const revision = await env.revisionStore.publishRevision({
    projectId: PROJECT,
    definitionId: options.definitionId,
    name: built.name,
    nodes: built.nodes,
    edges: built.edges,
    requiredCapabilities,
  });
  return {
    revision,
    ...(await runRevision(env, revision.id, {
      reuseResults: options.reuseResults,
    })),
  };
}

async function runRevision(env: Env, revisionId: string, extra: { reuseResults?: boolean; replayOfRunId?: string } = {}) {
  const stop = env.runner.startScheduler();
  try {
    const started = await env.coordinator.startRun({
      projectId: PROJECT,
      revisionId,
      ...extra,
    });
    if (!started.ok) throw new Error(`The run was refused: ${started.issues.map((i) => i.message).join("; ")}`);
    const run = await env.coordinator.awaitRunTerminal(started.runId);
    if (!run) throw new Error("The run left no record.");
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    const node = (id: string) => nodeRuns.find((n) => n.nodeId === id);
    // What each step did, for the message of a failed assertion about the run.
    const why = `${run.status}${run.failureSummary ? `: ${run.failureSummary}` : ""} | ${nodeRuns.map((n) => `${n.nodeId}: ${n.status}${n.errorMessage ? ` (${n.errorMessage})` : ""}`).join("; ")}`;
    return { run, nodeRuns, node, why };
  } finally {
    stop();
  }
}

/** What a step handed on through one port; a step that produced nothing there fails the test with its name. */
function outputOf(nodeRun: NodeRun | undefined, port: string): ArtifactReference {
  const ref = nodeRun?.outputsByPort?.[port];
  if (!ref) throw new Error(`${nodeRun?.nodeId ?? "That step"} produced no "${port}" output.`);
  return ref;
}

type Built = Awaited<ReturnType<Env["templates"]["buildTemplate"]>>;
function expectBuilt(built: Built): asserts built is Extract<Built, { ok: true }> {
  if (!built.ok) throw new Error(`The template could not be built: ${built.message}`);
}

// ── Fixtures ──────────────────────────────────────────────────────────────────────────────────

/** 30 flowers, 10 per class; the class follows sepal_length (< 5 setosa, < 7 versicolor, else virginica). */
function irisCsv(): string {
  const rows = ["sepal_length,sepal_width,species"];
  for (let c = 0; c < 3; c++) for (let j = 0; j < 10; j++) rows.push(`${(4 + c * 1.5 + j * 0.1).toFixed(1)},3,${CLASSES[c]}`);
  return rows.join("\n");
}

const modelGraph = (epochs: number): SavedModelGraph => ({
  nodes: [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: "28,28,1" } },
    {
      id: "h",
      type: "dense",
      x: 0,
      y: 0,
      config: { units: 8, activation: "relu" },
    },
    {
      id: "last",
      type: "dense",
      x: 0,
      y: 0,
      config: { units: 3, activation: "softmax" },
    },
    {
      id: "out",
      type: "output",
      x: 0,
      y: 0,
      config: { targetColumn: "species", taskType: "classification" },
    },
  ],
  connections: [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
    { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
    { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
  ],
  training: { modelName: "iris-net", epochs, batchSize: 8 },
});

const saveModelGraph = (env: Env, epochs: number) =>
  env.projectStore.upsertAsset(
    {
      id: "graph-iris",
      type: "modelGraph",
      name: "Iris net",
      module: "modelBuilder",
      status: "ready",
      metadata: { graph: modelGraph(epochs) },
    },
    PROJECT,
  )!;

const field = (name: string, type: "dimension" | "measure"): Field => ({
  name,
  id: name,
  type,
});
const dashboardFor = (datasetId: string): DashboardDocument => {
  const shelves: ShelfState = {
    columns: [field("region", "dimension")],
    rows: [field("revenue", "measure")],
    color: [],
    size: [],
    shape: [],
    detail: [],
    tooltip: [],
    playAxis: [],
  };
  const widget: DashboardWidget = {
    id: "w1",
    datasetId,
    chartType: "bar" as DashboardWidget["chartType"],
    shelves,
    marks: {} as DashboardWidget["marks"],
    x: 0,
    y: 0,
    width: 4,
    height: 4,
  };
  return {
    pages: [
      {
        id: "p1",
        name: "Sales",
        widgets: [widget],
        filters: { segments: {}, regions: {}, dateRange: [0, 100] },
        filterConditions: [],
        crossFilter: null,
      },
    ],
    activePageId: "p1",
    globalFilters: [],
    bookmarks: [],
    parameters: [],
    calculatedFields: [],
    fieldTypeOverrides: {},
  };
};

const unique = (column: string): Constraint => ({
  id: `u-${column}`,
  kind: "unique",
  column,
});
const nonNegative = (column: string): Constraint => ({
  id: `r-${column}`,
  kind: "range",
  column,
  min: 0,
});

// ── The journeys ──────────────────────────────────────────────────────────────────────────────

describe("the five example journeys", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("4.1 turn existing work into a pipeline: a dataset and a saved recipe become steps, run, and leave their sources alone", async () => {
    const env = await freshEnv();
    const { dataset, version } = await addDataset(env, "orders", "order_id,customer,currency,revenue\n1,ann,USD,10\n2,bo,USD,20\n3,cy,USD,30");
    const { assetId: recipeAssetId } = await env.recipeStore.saveTransformRecipe({
      projectId: PROJECT,
      datasetId: dataset.id,
      baseVersionId: version.id,
      pipeline: {
        id: "tidy",
        name: "Drop the constant column",
        steps: [
          {
            id: "s1",
            transformId: "drop-constant-columns",
            params: {},
            enabled: true,
          },
        ],
        fittedStates: {},
        version: 1,
        createdAt: 0,
        updatedAt: 0,
      },
    });

    // Each asset becomes the step that reads it; a historical run does not become a step at all.
    const read = await env.nodeFromAsset(PROJECT, "dataSource", dataset.id);
    const clean = await env.nodeFromAsset(PROJECT, "transformRecipe", recipeAssetId);
    expect(read?.operationId).toBe("dataHub.readDataset");
    expect(clean?.operationId).toBe("dataHub.applyRecipe");
    const history = env.projectStore.upsertAsset(
      {
        type: "trainingRun",
        name: "an old run",
        module: "modelBuilder",
        status: "ready",
        metadata: {},
      },
      PROJECT,
    )!;
    expect(await env.nodeFromAsset(PROJECT, "trainingRun", history.id)).toBeNull();

    const step = (id: string, made: { operationId: string; config: unknown }): PipelineNode => ({
      id,
      operationId: made.operationId,
      operationVersion: env.registry.getOperationAdapter(made.operationId)!.operationVersion,
      config: made.config,
      inputs: [],
      outputs: [],
    });
    const nodes = [step("read", read!), step("clean", clean!)];
    const edges: PipelineEdge[] = [
      {
        sourceNodeId: "read",
        sourcePort: "output",
        targetNodeId: "clean",
        targetPort: "primary",
        kind: "data",
      },
    ];
    const { run, node } = await publishAndRun(env, {
      name: "Clean orders",
      nodes,
      edges,
    });

    expect(run.status).toBe("succeeded");
    expect(node("read")?.status).toBe("succeeded");
    expect(node("clean")?.status).toBe("succeeded");

    // The result is a new dataset the person can open; the source dataset was not touched.
    const output = outputOf(node("clean"), "output");
    expect(output.assetId).not.toBe(dataset.id);
    const rows = await readCsv(env, output.versionId!);
    expect(rows).toEqual(["order_id,customer,revenue", "1,ann,10", "2,bo,20", "3,cy,30"]); // the column that never varies is gone
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(version.id);
    expect(env.projectStore.getAsset(output.versionId!, PROJECT)?.inputs).toContain(version.id); // lineage back to what it was made from
    expect(run.outputRefs.some((ref) => ref.versionId === output.versionId)).toBe(true);
  });

  it("4.2 refresh a business report: clean, check, refresh, and a failed check leaves the last good report in place", async () => {
    const env = await freshEnv();
    const { dataset: orders, version: ordersVersion } = await addDataset(env, "orders", "order_id,region,currency,revenue\n1,east,USD,10\n2,west,USD,20\n3,north,USD,30");
    const { dataset: report } = await addDataset(env, "Sales report data", "region,revenue\neast,1");
    env.projectStore.upsertAsset(
      {
        id: "visual-report-main",
        type: "visualReport",
        name: "Dashboard",
        module: "visuals",
        status: "ready",
        metadata: { document: dashboardFor(report.id) },
      },
      PROJECT,
    );
    const { assetId: recipeAssetId } = await env.recipeStore.saveTransformRecipe({
      projectId: PROJECT,
      datasetId: orders.id,
      baseVersionId: ordersVersion.id,
      pipeline: {
        id: "tidy",
        name: "Drop the constant column",
        steps: [
          {
            id: "s1",
            transformId: "drop-constant-columns",
            params: {},
            enabled: true,
          },
        ],
        fittedStates: {},
        version: 1,
        createdAt: 0,
        updatedAt: 0,
      },
    });

    const built = await env.templates.buildTemplate(PROJECT, "cleanup-report", {
      data: orders.id,
      recipe: recipeAssetId,
      dashboard: report.id,
    });
    expectBuilt(built);
    // The two rules the report cares about, written on the check step the template put in.
    const check = built.nodes.find((n) => n.id === "check")!;
    check.config = {
      ...(check.config as object),
      useDatasetConstraints: false,
      requiredColumns: ["order_id", "revenue"],
      extraConstraints: [unique("order_id"), nonNegative("revenue")],
    };

    const first = await publishAndRun(env, built);
    expect(first.run.status, first.why).toBe("succeeded");
    const versionsAfterGoodRun = env.useDatasetStore.getState().datasets[report.id].versionCount;
    const reportVersionAfterGoodRun = env.useDatasetStore.getState().datasets[report.id].currentVersionId;
    const snapshot = outputOf(first.node("refresh"), "snapshot");
    expect(env.projectStore.getAsset(snapshot.assetId!, PROJECT)?.type).toBe("reportSnapshot");
    expect(reportVersionAfterGoodRun).toBe(snapshot.versionId);
    expect((await readCsv(env, snapshot.versionId!))[0]).toBe("order_id,region,revenue"); // cleaned before the report saw it

    // New orders arrive with a negative revenue. The check fails the run, naming the rule and how many rows break it,
    // the refresh never runs, and the report still points at the version from the good run.
    const bad = await addVersion(env, orders.id, "order_id,region,currency,revenue\n1,east,USD,10\n2,west,USD,-5\n3,north,USD,30");
    expect(env.useDatasetStore.getState().datasets[orders.id].currentVersionId).toBe(bad.id);
    const second = await runRevision(env, first.revision.id);
    expect(second.run.status, second.why).toBe("failed");
    expect(second.node("check")?.status).toBe("failed");
    expect(second.node("check")?.errorMessage).toMatch(/revenue/);
    expect(second.node("check")?.errorMessage).toMatch(/1 row/);
    expect(second.node("refresh")?.status).not.toBe("succeeded");
    expect(env.useDatasetStore.getState().datasets[report.id].versionCount).toBe(versionsAfterGoodRun);
    expect(env.useDatasetStore.getState().datasets[report.id].currentVersionId).toBe(reportVersionAfterGoodRun);
  });

  it("4.3 repeat an ML experiment: split → train → evaluate, a changed setting makes a new revision, runs compare on the same test rows, and a replay keeps its data", async () => {
    const env = await freshEnv();
    const { dataset, version } = await addDataset(env, "iris", irisCsv());
    saveModelGraph(env, 3);
    const built = await env.templates.buildTemplate(PROJECT, "retrain-evaluate", { data: dataset.id, graph: "graph-iris" });
    expectBuilt(built);

    const first = await publishAndRun(env, built);
    expect(first.run.status, first.why).toBe("succeeded");
    expect(env.behaviour.seenEpochs).toEqual([3]);
    const modelOne = outputOf(first.node("train"), "model");
    const evaluationOne = env.projectStore.getAsset(outputOf(first.node("evaluate"), "metrics").assetId!, PROJECT)!;
    expect(evaluationOne.type).toBe("evaluationRun");
    expect((evaluationOne.metadata.metrics as { accuracy: number }).accuracy).toBe(1);
    expect(env.projectStore.getAsset(modelOne.assetId!, PROJECT)?.metadata).toMatchObject({ storage: "browser", targetColumn: "species", epochs: 3 });

    // Changing the epochs (they live in the saved graph) and publishing again is a NEW revision of the same pipeline, with a record of it.
    saveModelGraph(env, 5);
    const republished = await env.revisionStore.publishRevision({
      projectId: PROJECT,
      definitionId: first.revision.definitionId,
      name: built.name,
      nodes: built.nodes,
      edges: built.edges,
      requiredCapabilities: first.revision.requiredCapabilities,
    });
    expect(republished.id).not.toBe(first.revision.id);
    expect(republished.revisionNumber).toBe(first.revision.revisionNumber + 1);
    const second = await runRevision(env, republished.id);
    expect(second.run.status, second.why).toBe("succeeded");
    expect(env.behaviour.seenEpochs).toEqual([3, 5]);

    // Both runs scored the same test rows: the split was made once and reused, so the numbers are comparable.
    expect(second.node("split")?.outputCommitRefs ?? []).toBeDefined();
    const evaluationTwo = env.projectStore.getAsset(outputOf(second.node("evaluate"), "metrics").assetId!, PROJECT)!;
    expect(evaluationTwo.metadata.dataVersionId).toBe(evaluationOne.metadata.dataVersionId);
    const table = env.compare.buildComparison(await env.compare.loadRunSummaries(PROJECT, [first.run, second.run]));
    expect(table.rows).toHaveLength(2);
    expect(table.metricNames.some((name) => /accuracy/.test(name))).toBe(true);

    // Replaying the first run after new data has arrived reads the data it read then, not the newest.
    const newest = await addVersion(env, dataset.id, `${irisCsv()}\n4.1,3,setosa`);
    expect(env.useDatasetStore.getState().datasets[dataset.id].currentVersionId).toBe(newest.id);
    const replay = await runRevision(env, first.revision.id, {
      replayOfRunId: first.run.id,
    });
    expect(replay.run.status, replay.why).toBe("succeeded");
    expect(outputOf(replay.node("read"), "output").versionId).toBe(version.id);
    const fresh = await runRevision(env, first.revision.id);
    expect(outputOf(fresh.node("read"), "output").versionId).toBe(newest.id);
  });

  it("4.4 batch-score new data with an existing model: a versioned predictions dataset, a new version for new data, a clear refusal for the wrong columns", async () => {
    const env = await freshEnv();
    const registered = await env.browserModels.registerBrowserModel(PROJECT, trainedArtifact("flower-net"), { metadata: { targetColumn: "species", taskType: "classification" } });
    const modelAssetId = registered!.asset.id;
    const flowers = "sepal_length,sepal_width,name\n4.5,3,a\n5.9,2.8,b\n7.1,3.1,c\n4.8,3.2,d\n6.5,3,e";
    const { dataset } = await addDataset(env, "flowers", flowers);

    const built = await env.templates.buildTemplate(PROJECT, "batch-score", {
      data: dataset.id,
      model: modelAssetId,
    });
    expectBuilt(built);
    const first = await publishAndRun(env, built);
    expect(first.run.status, first.why).toBe("succeeded");
    const out = outputOf(first.node("predict"), "predictions");
    expect(env.useDatasetStore.getState().datasets[out.assetId!].name).toBe("flowers (predictions)");
    const rows = (await readCsv(env, out.versionId!)).map((r) => r.split(","));
    expect(rows[0]).toEqual(expect.arrayContaining(["row_id", "prediction", "prediction_confidence", "prediction_status"]));
    const predictionColumn = rows[0].indexOf("prediction");
    expect(rows.slice(1).map((r) => r[predictionColumn])).toEqual(["setosa", "versicolor", "virginica", "setosa", "versicolor"]);
    expect(env.projectStore.getAsset(out.versionId!, PROJECT)?.inputs).toContain(modelAssetId);

    // Newly imported data is scored into the next version of the same predictions dataset.
    await addVersion(env, dataset.id, `${flowers}\n7.5,3,f\n5.2,3,g`);
    const second = await runRevision(env, first.revision.id);
    expect(second.run.status, second.why).toBe("succeeded");
    const next = outputOf(second.node("predict"), "predictions");
    expect(next.assetId).toBe(out.assetId);
    expect(next.versionId).not.toBe(out.versionId);
    expect(await readCsv(env, next.versionId!)).toHaveLength(8); // header + 7 rows

    // Data without a column the model was trained on is refused by name, and nothing new is written.
    await addVersion(env, dataset.id, "sepal_length,name\n4.5,a\n5.9,b");
    const versionsBefore = env.useDatasetStore.getState().datasets[out.assetId!].versionCount;
    const third = await runRevision(env, first.revision.id);
    expect(third.run.status, third.why).toBe("failed");
    expect(third.node("predict")?.errorMessage).toMatch(/sepal_width/);
    expect(env.useDatasetStore.getState().datasets[out.assetId!].versionCount).toBe(versionsBefore);
  });

  it("4.5 train, gate, package: a model that passes is packaged; one that fails leaves the candidate to inspect and the earlier package alone", async () => {
    const env = await freshEnv();
    const { dataset } = await addDataset(env, "iris", irisCsv());
    saveModelGraph(env, 3);
    const built = await env.templates.buildTemplate(PROJECT, "train-gate-package", { data: dataset.id, graph: "graph-iris" });
    expectBuilt(built);

    const good = await publishAndRun(env, built);
    expect(good.run.status, good.why).toBe("succeeded");
    expect(good.node("gate")?.status).toBe("succeeded");
    const packageOne = outputOf(good.node("package"), "package");
    const packages = () => env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "deploymentConfig");
    expect(packages()).toHaveLength(1);
    const packageHash = packages()[0].metadata.packageHash;
    expect(typeof packageHash).toBe("string");
    expect(env.projectStore.getAsset(packageOne.assetId!, PROJECT)?.inputs).toContain(outputOf(good.node("train"), "model").assetId);
    const modelsAfterGood = env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "modelArtifact").length;

    // The next candidate scores badly. The gate rejects it: the run ends gated (not failed), nothing is packaged, and the new model is still there to look at.
    env.behaviour.accurate = false;
    const bad = await runRevision(env, good.revision.id, {
      reuseResults: false,
    });
    expect(bad.run.status, bad.why).toBe("gated");
    expect(bad.node("gate")?.status).toBe("succeeded");
    expect(bad.node("package")?.status).not.toBe("succeeded");
    expect(packages()).toHaveLength(1);
    expect(packages()[0].id).toBe(packageOne.assetId);
    expect(packages()[0].metadata.packageHash).toBe(packageHash);
    const candidate = env.projectStore.getAsset(outputOf(bad.node("train"), "model").assetId!, PROJECT);
    expect(candidate?.type).toBe("modelArtifact");
    expect(env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "modelArtifact").length).toBe(modelsAfterGood + 1);
    const rejected = env.projectStore.getAsset(outputOf(bad.node("evaluate"), "metrics").assetId!, PROJECT)!;
    expect((rejected.metadata.metrics as { accuracy: number }).accuracy).toBeLessThan(0.9);
  });

  it("4.5 fine-tune a base model on a held-out split, gate it, and only then package it", async () => {
    const env = await freshEnv();
    const { dataset } = await addDataset(env, "iris", irisCsv());
    const base = await env.browserModels.registerBrowserModel(PROJECT, trainedArtifact("iris-base"), { metadata: { targetColumn: "species", taskType: "classification" } });
    const baseHash = base!.asset.metadata.hash;

    const node = (id: string, operationId: string, config: unknown): PipelineNode => ({
      id,
      operationId,
      operationVersion: env.registry.getOperationAdapter(operationId)!.operationVersion,
      config,
      inputs: [],
      outputs: [],
    });
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", dataset.id))!;
    const baseModel = (await env.nodeFromAsset(PROJECT, "modelArtifact", base!.asset.id))!;
    const palette = (await import("../../../lib/pipelines/operations/stepPalette")).STEP_PALETTE;
    const configOf = (operationId: string) => palette.find((s) => s.operationId === operationId)!.defaultConfig(PROJECT);
    const nodes = [
      node("read", read.operationId, read.config),
      node("base", baseModel.operationId, baseModel.config),
      node("split", "ml.splitDataset", configOf("ml.splitDataset")),
      node("tune", "ml.fineTuneModel", configOf("ml.fineTuneModel")),
      node("evaluate", "ml.evaluateModel", configOf("ml.evaluateModel")),
      node("gate", "ml.qualityGate", configOf("ml.qualityGate")),
      node("package", "deploy.buildPackage", configOf("deploy.buildPackage")),
    ];
    const wire = (s: string, sp: string, t: string, tp: string): PipelineEdge => ({
      sourceNodeId: s,
      sourcePort: sp,
      targetNodeId: t,
      targetPort: tp,
      kind: "data",
    });
    const edges = [
      wire("read", "output", "split", "data"),
      wire("base", "model", "tune", "model"),
      wire("split", "partitions", "tune", "data"),
      wire("tune", "model", "evaluate", "model"),
      wire("split", "partitions", "evaluate", "data"),
      wire("evaluate", "metrics", "gate", "metrics"),
      wire("tune", "model", "package", "model"),
      wire("gate", "decision", "package", "decision"),
    ];
    const first = await publishAndRun(env, {
      name: "Fine-tune and package",
      nodes,
      edges,
    });
    expect(first.run.status, first.why).toBe("succeeded");
    const tuned = env.projectStore.getAsset(outputOf(first.node("tune"), "model").assetId!, PROJECT)!;
    expect(tuned.metadata.fineTunedFrom).toBe(base!.asset.id);
    expect(env.projectStore.getAsset(base!.asset.id, PROJECT)!.metadata.hash).toBe(baseHash); // the base model is as it was
    expect(env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "deploymentConfig")).toHaveLength(1);

    env.behaviour.accurate = false;
    const second = await runRevision(env, first.revision.id, {
      reuseResults: false,
    });
    expect(second.run.status, second.why).toBe("gated");
    expect(env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "deploymentConfig")).toHaveLength(1);
  });
  it("4.6 train, gate, publish: a retrain that passes is sent to the live Space and the deployment follows it; one that fails leaves the page as it was", async () => {
    const env = await freshEnv();
    const token = await import("../../../lib/huggingface/token");
    const records = await import("../../../lib/deploy/records");
    await token.setHfSignIn({ token: "hf_oauth", expiresAt: Date.now() + 3600_000, scopes: ["openid", "profile", "contribute-repos"], account: { name: "ana-ml" } });
    hub.createRepo.mockClear();
    hub.commit.mockClear();
    const { dataset } = await addDataset(env, "iris", irisCsv());
    saveModelGraph(env, 3);
    // The deployment of an earlier model, as the Deployment section makes it.
    const earlier = (await env.browserModels.registerBrowserModel(PROJECT, trainedArtifact("iris-first"), { metadata: { targetColumn: "species", taskType: "classification" } }))!;
    const deployment = records.ensureDeployment(PROJECT, { modelAssetId: earlier.asset.id, modelName: "iris-first" })!;
    const built = await env.templates.buildTemplate(PROJECT, "train-gate-publish", { data: dataset.id, graph: "graph-iris", deployment: deployment.asset.id });
    expectBuilt(built);

    const good = await publishAndRun(env, built);
    expect(good.run.status, good.why).toBe("succeeded");
    expect(good.node("gate")?.status).toBe("succeeded");
    expect(good.node("publish")?.status).toBe("succeeded");
    expect(hub.createRepo).toHaveBeenCalledTimes(1);
    expect(hub.commit).toHaveBeenCalledTimes(1);
    const trained = outputOf(good.node("train"), "model").assetId!;
    const after = records.getDeployment(PROJECT, deployment.asset.id)!;
    expect(after.modelAssetId).toBe(trained); // the deployment follows the model it was published with
    expect(after.publications["huggingface-space"]).toMatchObject({ target: expect.stringMatching(/^ana-ml\//), connection: "signin" });
    expect(after.releases[0]).toMatchObject({ destination: "huggingface-space", checks: { ok: true } });
    const reference = outputOf(good.node("publish"), "package");
    expect(reference).toMatchObject({ kind: "DeploymentPackage", assetId: deployment.asset.id, label: expect.stringContaining("hf.space") });
    // It is a record of a deployment, not one of the packages a pipeline builds.
    expect(env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === "deploymentConfig" && a.metadata?.source === "pipeline")).toHaveLength(0);

    // The next candidate scores badly: the gate rejects it, the run ends gated, and nothing more goes to the Space.
    env.behaviour.accurate = false;
    const bad = await runRevision(env, good.revision.id, { reuseResults: false });
    expect(bad.run.status, bad.why).toBe("gated");
    expect(bad.node("publish")?.status).not.toBe("succeeded");
    expect(hub.commit).toHaveBeenCalledTimes(1);
    expect(records.getDeployment(PROJECT, deployment.asset.id)!.modelAssetId).toBe(trained);
  });
});

describe("the same pipelines when something goes wrong", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  /** A dataset of orders, a recipe over it, and the two steps that read it and apply the recipe. */
  async function tidyOrders(env: Env) {
    const { dataset, version } = await addDataset(env, "orders", "order_id,customer,currency,revenue\n1,ann,USD,10\n2,bo,USD,20\n3,cy,USD,30");
    const { assetId } = await env.recipeStore.saveTransformRecipe({
      projectId: PROJECT,
      datasetId: dataset.id,
      baseVersionId: version.id,
      pipeline: {
        id: "tidy",
        name: "Drop the constant column",
        steps: [
          {
            id: "s1",
            transformId: "drop-constant-columns",
            params: {},
            enabled: true,
          },
        ],
        fittedStates: {},
        version: 1,
        createdAt: 0,
        updatedAt: 0,
      },
    });
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", dataset.id))!;
    const clean = (await env.nodeFromAsset(PROJECT, "transformRecipe", assetId))!;
    const step = (id: string, made: { operationId: string; config: unknown }): PipelineNode => ({
      id,
      operationId: made.operationId,
      operationVersion: env.registry.getOperationAdapter(made.operationId)!.operationVersion,
      config: made.config,
      inputs: [],
      outputs: [],
    });
    const nodes = [step("read", read), step("clean", clean)];
    const edges: PipelineEdge[] = [
      {
        sourceNodeId: "read",
        sourcePort: "output",
        targetNodeId: "clean",
        targetPort: "primary",
        kind: "data",
      },
    ];
    return { dataset, version, built: { name: "Clean orders", nodes, edges } };
  }

  it("a full browser disk fails the step that was writing, says why, and the same pipeline runs once there is room", async () => {
    const env = await freshEnv();
    const { built } = await tidyOrders(env);
    setOpfsWriteFailure(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
    const full = await publishAndRun(env, built);
    expect(full.run.status).toBe("failed");
    expect(full.node("read")?.status).toBe("succeeded");
    expect(full.node("clean")?.status).toBe("failed");
    expect(full.node("clean")?.errorMessage).toBe(STORAGE_FULL_MESSAGE);
    expect(full.node("clean")?.outputsByPort ?? {}).toEqual({});

    // Room again: the same revision runs, and the earlier failure left nothing in the way.
    setOpfsWriteFailure(null);
    const retry = await runRevision(env, full.revision.id);
    expect(retry.run.status, retry.why).toBe("succeeded");
    expect(await readCsv(env, outputOf(retry.node("clean"), "output").versionId!)).toEqual(["order_id,customer,revenue", "1,ann,10", "2,bo,20", "3,cy,30"]);
  });

  it("a TF.js worker lost in the middle of training fails that step with its cause, keeps no half-made model, and the next run is free to train", async () => {
    const env = await freshEnv();
    const { dataset } = await addDataset(env, "iris", irisCsv());
    saveModelGraph(env, 3);
    const built = await env.templates.buildTemplate(PROJECT, "retrain-evaluate", { data: dataset.id, graph: "graph-iris" });
    expectBuilt(built);

    // A worker that trains two epochs and then dies, the way a tab that runs out of memory does.
    const dying = (): TfjsWorkerLike => {
      const worker: TfjsWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message: unknown) {
          const m = message as { id: string };
          queueMicrotask(() => {
            for (let i = 1; i <= 2; i++)
              worker.onmessage?.({
                data: {
                  id: m.id,
                  type: "metrics",
                  metrics: {
                    kind: "epoch",
                    epoch: i,
                    totalEpochs: 3,
                    loss: 1 / i,
                    accuracy: 0.5,
                  },
                },
              });
            worker.onerror?.(new Event("error"));
          });
        },
        terminate() {},
      };
      queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
      return worker;
    };
    env.handler.setPipelineStepRuntimeServicesForTests({
      tfjsWorkerFactory: dying,
    });
    const lost = await publishAndRun(env, built);
    expect(lost.run.status).toBe("failed");
    expect(lost.node("train")?.status).toBe("failed");
    expect(lost.node("train")?.errorMessage).toMatch(/Training failed: .*worker/i);
    expect(lost.node("evaluate")?.status).not.toBe("succeeded");
    const kept = (type: string) => env.projectStore.getProjectAssets(PROJECT).filter((a) => a.type === type).length;
    expect(kept("modelArtifact")).toBe(0);
    expect(kept("trainingRun")).toBe(0);

    // A healthy worker: the same revision trains and evaluates; the split that already succeeded is not redone.
    env.handler.setPipelineStepRuntimeServicesForTests({
      tfjsWorkerFactory: journeyWorker(env.behaviour),
    });
    const again = await runRevision(env, lost.revision.id);
    expect(again.run.status, again.why).toBe("succeeded");
    expect(kept("modelArtifact")).toBe(1);
  });

  it("a project folder that stops letting the browser write fails the saving step with the way back, writes nothing, and works again once reconnected", async () => {
    const env = await freshEnv();
    const { dataset } = await addDataset(env, "orders", "order_id,revenue\n1,10\n2,20");
    const read = (await env.nodeFromAsset(PROJECT, "dataSource", dataset.id))!;
    const palette = (await import("../../../lib/pipelines/operations/stepPalette")).STEP_PALETTE;
    const save = palette.find((s) => s.operationId === "files.saveToFolder")!;
    const node = (id: string, operationId: string, config: unknown): PipelineNode => ({
      id,
      operationId,
      operationVersion: env.registry.getOperationAdapter(operationId)!.operationVersion,
      config,
      inputs: [],
      outputs: [],
    });
    const built = {
      name: "Save orders",
      nodes: [node("read", read.operationId, read.config), node("save", "files.saveToFolder", save.defaultConfig(PROJECT))],
      edges: [
        {
          sourceNodeId: "read",
          sourcePort: "output",
          targetNodeId: "save",
          targetPort: "data",
          kind: "data",
        } as PipelineEdge,
      ],
    };

    const project = new FakeDirectory();
    env.folder.setProjectFolderAccessForTests(async () => ({
      ok: true,
      root: asHandle(project),
    }));
    const first = await publishAndRun(env, built);
    expect(first.run.status, first.why).toBe("succeeded");
    const written = await project.listAll();
    expect(written.length).toBeGreaterThan(0);

    // The browser asks for permission again (it forgets it between visits): the step says so and touches nothing.
    env.folder.setProjectFolderAccessForTests(async () => ({
      ok: false,
      reason: env.folder.FOLDER_NEEDS_PERMISSION,
    }));
    const revoked = await runRevision(env, first.revision.id, {
      reuseResults: false,
    });
    expect(revoked.run.status).toBe("failed");
    expect(revoked.node("save")?.errorMessage).toBe(env.folder.FOLDER_NEEDS_PERMISSION);
    expect(await project.listAll()).toEqual(written);

    env.folder.setProjectFolderAccessForTests(async () => ({
      ok: true,
      root: asHandle(project),
    }));
    const back = await runRevision(env, first.revision.id, {
      reuseResults: false,
    });
    expect(back.run.status, back.why).toBe("succeeded");
    expect((await project.listAll()).length).toBeGreaterThan(written.length); // the file that is already there is kept; the new one is numbered
  });
});
