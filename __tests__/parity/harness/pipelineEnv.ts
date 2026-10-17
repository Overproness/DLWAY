// A project and a pipeline environment for the parity suites that run real pipelines: the real coordinator, job runner, adapters, dataset store and project registry, on the real DuckDB-WASM engine, over GlobalMart Mini.
// The test file that uses it declares the `vi.mock("@/lib/project-store", …)` that lets a run read the active project (see p15-workflow.test.ts); everything else is here.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { MINI_CSV } from "../fixtures/globalmartMini";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { Constraint } from "../../../lib/dataHub/schema/constraints";
import type { NodeRun, PipelineEdge, PipelineNode, PipelineParameter, PipelineRun } from "../../../lib/pipelines/types";


export let PROJECT = "p-0";
let projects = 0;

export async function freshEnv() {
  PROJECT = `p-${++projects}`;
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/ml/preprocessing/transforms/index");
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const registry = await import("../../../lib/pipelines/adapters/registry");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const handler = await import("../../../lib/jobs/handlers/pipelineStep");
  const nodeFromAsset = (await import("../../../lib/pipelines/operations/nodeFromAsset")).nodeFromAsset;
  const sweep = await import("../../../lib/pipelines/runtime/sweep");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  projectStore.ensureProject(PROJECT, PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  handler.setPipelineStepEngineFactoryForTests(async () => wasmEngine());
  handler.registerPipelineStepJobHandler();
  return { projectStore, useDatasetStore, opfs, recipeStore, registry, revisionStore, coordinator, runsStore, runner, handler, nodeFromAsset, sweep };
}
export type Env = Awaited<ReturnType<typeof freshEnv>>;

export async function addVersion(env: Env, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob(PROJECT, new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
  return env.useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import",
    assets: [asset],
    primaryAssetPath: "data.csv",
    stats: { fileCount: 1, totalBytes: stored.size, rowCount: csvText.trim().split("\n").length - 1, columnCount: csvText.split("\n")[0].split(",").length },
  });
}

export async function addDataset(env: Env, name: string, csvText: string) {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const version = await addVersion(env, dataset.id, csvText);
  return { dataset, version };
}

/** The rows of an output version, as objects by column name. A step publishes a dataset as Parquet, so it is read the way the app reads it: through the engine. */
export async function rowsOf(env: Env, versionId: string): Promise<Record<string, string | number | null>[]> {
  const version = env.useDatasetStore.getState().versions[versionId];
  const asset = await env.useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath!);
  const blob = await env.opfs.getBlobByHash(PROJECT, asset!.blob!.hash);
  const engine = await wasmEngine();
  const file = `out_${versionId.replace(/[^A-Za-z0-9]/g, "")}.${asset!.formatId === "csv" ? "csv" : "parquet"}`;
  await engine.registerFile(file, blob!);
  try {
    const result = await engine.query(asset!.formatId === "csv" ? `SELECT * FROM read_csv_auto('${file}')` : `SELECT * FROM read_parquet('${file}')`);
    return result.rows.map((row) => Object.fromEntries(result.columns.map((c, i) => [c.name, row[i] as string | number | null])));
  } finally {
    await engine.dropFile(file);
  }
}

export async function publish(env: Env, built: { name: string; nodes: PipelineNode[]; edges: PipelineEdge[]; parameterSchema?: PipelineParameter[] }, definitionId?: string) {
  const requiredCapabilities = [...new Set(built.nodes.flatMap((n) => env.registry.getOperationAdapter(n.operationId)?.requiredCapabilities ?? []))];
  return env.revisionStore.publishRevision({ projectId: PROJECT, definitionId, name: built.name, nodes: built.nodes, edges: built.edges, parameterSchema: built.parameterSchema, requiredCapabilities });
}

/** Starts a run with the job runner going and waits for it to finish. */
export interface RunFinished {
  refused?: undefined;
  run: PipelineRun;
  nodeRuns: NodeRun[];
  node: (id: string) => NodeRun | undefined;
  why: string;
}
export type RunOutcome = { refused: string[] } | RunFinished;

export async function run(env: Env, revisionId: string, extra: { parameterValues?: Record<string, unknown>; reuseResults?: boolean; fromNodeId?: string } = {}): Promise<RunOutcome> {
  const stop = env.runner.startScheduler();
  try {
    const started = await env.coordinator.startRun({ projectId: PROJECT, revisionId, ...extra });
    if (!started.ok) return { refused: started.issues.map((i) => i.message) };
    const finished = await env.coordinator.awaitRunTerminal(started.runId);
    if (!finished) throw new Error("The run left no record.");
    const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
    const node = (id: string): NodeRun | undefined => nodeRuns.find((n) => n.nodeId === id);
    const why = `${finished.status}${finished.failureSummary ? `: ${finished.failureSummary}` : ""} | ${nodeRuns.map((n) => `${n.nodeId}: ${n.status}${n.errorMessage ? ` (${n.errorMessage})` : ""}`).join("; ")}`;
    return { run: finished, nodeRuns, node, why };
  } finally {
    stop();
  }
}
/** A run that was started (the tests that expect a refusal use `run` directly). */
export async function runOk(env: Env, revisionId: string, extra: Parameters<typeof run>[2] = {}): Promise<RunFinished> {
  const result = await run(env, revisionId, extra);
  if (result.refused) throw new Error(`The run was refused: ${result.refused.join("; ")}`);
  return result;
}

export const node = (id: string, made: { operationId: string; config: unknown }, extra: Partial<PipelineNode> = {}, env?: Env): PipelineNode => ({
  id,
  operationId: made.operationId,
  operationVersion: env?.registry.getOperationAdapter(made.operationId)?.operationVersion ?? 1,
  config: made.config,
  inputs: [],
  outputs: [],
  ...extra,
});
export const edge = (from: string, fromPort: string, to: string, toPort: string): PipelineEdge => ({ sourceNodeId: from, sourcePort: fromPort, targetNodeId: to, targetPort: toPort, kind: "data" });

export type Row = Record<string, string | number | null>;
export const sum = (rows: Row[], key: string) => rows.reduce((s, r) => s + Number(r[key]), 0);

/** GlobalMart Mini's orders as a dataset, a Transform recipe saved on it — Sales = qty × price × (1 − discount), the lines of one shipping mode — and the steps that read and clean. */
export async function globalmart(env: Env) {
  const { dataset, version } = await addDataset(env, "orders", MINI_CSV.orders);
  const { assetId } = await env.recipeStore.saveTransformRecipe({
    projectId: PROJECT,
    datasetId: dataset.id,
    baseVersionId: version.id,
    pipeline: {
      id: "clean-orders",
      name: "Clean orders",
      steps: [
        { id: "s1", transformId: "filter-rows", params: { conditions: [{ column: "ship_mode", operator: "eq", value: "{{ship_mode}}" }], logic: "AND", action: "keep" }, enabled: true },
        { id: "s2", transformId: "derive-column", params: { outputName: "sales", formulaExpression: "ROUND([qty] * [unit_price] * (1 - [discount]), 2)" }, enabled: true },
      ],
      parameters: [{ name: "ship_mode", type: "string", default: "Standard" }],
      fittedStates: {},
      version: 1,
      createdAt: 0,
      updatedAt: 0,
    } as never,
  });
  const read = await env.nodeFromAsset(PROJECT, "dataSource", dataset.id);
  const clean = await env.nodeFromAsset(PROJECT, "transformRecipe", assetId);
  return { dataset, version, recipeAssetId: assetId, read: read!, clean: clean! };
}


// Steps that read the dataset and clean it, then what a pipeline of the brief puts after them.
export const sqlStep = (sql: string) => ({ operationId: "data.runSql", config: { projectId: PROJECT, sql, maxRows: 1000, output: { mode: "dedicated" } } });
export const validateStep = (onViolation: "fail" | "warn", extraConstraints: Constraint[], more: Record<string, unknown> = {}) => ({ operationId: "data.validateDataset", config: { projectId: PROJECT, useDatasetConstraints: false, requiredColumns: ["order_id"], extraConstraints, onViolation, ...more } });
export const SALES_BY_SHIP_MODE = "SELECT ship_mode, ROUND(SUM(qty * unit_price * (1 - discount)), 2) AS sales, COUNT(*) AS lines FROM data GROUP BY ship_mode ORDER BY ship_mode";
