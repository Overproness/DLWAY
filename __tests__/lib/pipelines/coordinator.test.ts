// The P1 exit-evidence test: "a small fixture DAG succeeds, fails, cancels, and recovers without
// duplicate outputs or active-UI dependencies." Two recipeAdapter nodes chained through one
// dataset (plan decision 5) — node2 uses primary:{policy:"latestReady"} rather than a generic
// cross-node value-passing mechanism, since recipeAdapter itself still self-resolves from its own
// config, not from ctx.inputs (the disclosed P0 seam, decision 6).
//
// lib/project-store.ts's lock-related exports (getActiveProjectId/getProjectLockState/
// subscribeProjectLock) are mocked to always report "leader" for whichever project was last
// activated. This Node version's `navigator` ships a real, native `navigator.locks` (confirmed via
// __tests__/tabLock.test.ts's own unrelated failures — its own webLocksShim conflicts with a
// getter-only native property), so lib/tabLock.ts's hasWebLocks() check is true here and it takes
// the REAL Web Locks code path — whose lock for a given name is NOT released just because
// vi.resetModules() gives the next test a fresh JS module instance (the lock lives in the native
// navigator.locks manager, outside the JS module registry entirely). Without this mock, a lock
// acquired by one test and never released would make every subsequent test using the same project
// id spuriously fail with "not-leader". ownership.test.ts already covers the mocked not-leader/
// takeover cases directly; this file's own concern is DAG execution correctness, not lock
// acquisition semantics, so sidestepping the real (and here, environment-fragile) lock entirely is
// the right call — every OTHER project-store export (initProjectStore, setActiveProjectId,
// upsertAsset, recordLineage, getProjectAssets, ...) stays real via importOriginal().

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import type { RecipeAdapterConfig } from "../../../lib/pipelines/adapters/recipeAdapter";

let mockedActiveProjectId: string | null = null;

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
import type { NodeRun, PipelineNode, PipelineRun } from "../../../lib/pipelines/types";

function csv(headers: string[], rows: (string | number)[][]): string {
  return [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
}

/** Same fake-engine convention as recipeAdapter.test.ts — DuckDB-WASM confirmed non-functional
 *  under Vitest's Node environment, so only SQL execution is faked; blob storage/retrieval and
 *  dataset/version resolution run for real. `shouldFail` simulates a genuine node-execution
 *  failure (as opposed to an admission-time validation failure). */
function makeFakeEngine(shouldFail = false): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: string[][] }>();
  function parse(text: string) {
    const lines = text.trim().split("\n");
    return { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",")) };
  }
  function findTable(sql: string) {
    for (const [name, table] of tables) if (sql.includes(name)) return table;
    return null;
  }
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      if (shouldFail) throw new Error("engine failure (simulated)");
      const table = findTable(sql);
      if (!table) return { columns: [], rowCount: 0, rows: [] };
      return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      tables.set(name, parse(await file.text()));
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  await import("../../../lib/pipelines/adapters/index"); // registers recipeAdapter
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const recipeStore = await import("../../../lib/dataHub/transform/recipeStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const revisionStore = await import("../../../lib/pipelines/definitions/revisionStore");
  const coordinator = await import("../../../lib/pipelines/runtime/coordinator");
  const recovery = await import("../../../lib/pipelines/runtime/recovery");
  const runsStore = await import("../../../lib/pipelines/runs/store");
  const runner = await import("../../../lib/jobs/runner");
  const { registerPipelineStepJobHandler, setPipelineStepEngineFactoryForTests } = await import("../../../lib/jobs/handlers/pipelineStep");
  return { projectStore, useDatasetStore, recipeStore, opfs, revisionStore, coordinator, recovery, runsStore, runner, registerPipelineStepJobHandler, setPipelineStepEngineFactoryForTests };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addCsvVersion(env: Env, projectId: string, datasetId: string, csvText: string) {
  const stored = await env.opfs.putBlob(projectId, new File([csvText], "data.csv", { type: "text/csv" }));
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
  return env.useDatasetStore.getState().addVersion(datasetId, {
    createdBy: "import",
    assets: [asset],
    primaryAssetPath: "data.csv",
    stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
  });
}

const emptyPipeline = (id: string): PreprocessingPipeline => ({ id, name: id, steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 });

async function setupTwoNodeFixture(env: Env, engine: EngineHandle) {
  await env.projectStore.initProjectStore();
  env.projectStore.setActiveProjectId("proj-1");
  await env.useDatasetStore.getState().load("proj-1");

  const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
  const vA = await addCsvVersion(env, "proj-1", dataset.id, csv(["id", "name"], [[1, "widget-A"]]));

  const { assetId: recipe1 } = await env.recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: dataset.id, baseVersionId: vA.id, pipeline: emptyPipeline("r1") });
  const { assetId: recipe2 } = await env.recipeStore.saveTransformRecipe({ projectId: "proj-1", datasetId: dataset.id, baseVersionId: vA.id, pipeline: emptyPipeline("r2") });

  const node1: PipelineNode = {
    id: "n1",
    operationId: "dataHub.applyRecipe",
    operationVersion: 2,
    config: { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "pinned", versionId: vA.id }, recipeAssetId: recipe1 } satisfies RecipeAdapterConfig,
    inputs: [],
    outputs: ["output"],
    // recipeAdapter self-resolves from `config`, not from ctx.inputs/binding — this binding exists
    // only to satisfy the validator's required-input-port heuristic (decision 6's disclosed seam).
    binding: { projectId: "proj-1", assetId: dataset.id, policy: "pinned", expectedType: "dataSource", versionId: vA.id },
  };
  const node2: PipelineNode = {
    id: "n2",
    operationId: "dataHub.applyRecipe",
    operationVersion: 2,
    config: { projectId: "proj-1", datasetId: dataset.id, primary: { policy: "latestReady" }, recipeAssetId: recipe2 } satisfies RecipeAdapterConfig,
    inputs: ["primary"],
    outputs: ["output"],
  };
  const revision = await env.revisionStore.publishRevision({
    projectId: "proj-1",
    name: "test pipeline",
    nodes: [node1, node2],
    edges: [{ sourceNodeId: "n1", sourcePort: "output", targetNodeId: "n2", targetPort: "primary", kind: "data" }],
    requiredCapabilities: ["manualExecution"],
  });

  env.registerPipelineStepJobHandler();
  env.setPipelineStepEngineFactoryForTests(async () => engine);
  const stopScheduler = env.runner.startScheduler();

  return { dataset, vA, revision, stopScheduler };
}

describe("lib/pipelines/runtime/coordinator.ts — fixture DAG", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("succeeds: both nodes run in dependency order, and the run/node statuses reflect success", async () => {
    const env = await freshEnv();
    const { revision, stopScheduler } = await setupTwoNodeFixture(env, makeFakeEngine());
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;

      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("succeeded");
      expect(run.outputRefs.length).toBeGreaterThan(0);

      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "n1")?.status).toBe("succeeded");
      expect(nodeRuns.find((n) => n.nodeId === "n2")?.status).toBe("succeeded");
    } finally {
      stopScheduler();
    }
  });

  it("fails: a node's execution failure fails that node, blocks the downstream node, and fails the run", async () => {
    const env = await freshEnv();
    const { revision, stopScheduler } = await setupTwoNodeFixture(env, makeFakeEngine(true));
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;

      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("failed");

      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "n1")?.status).toBe("failed");
      expect(nodeRuns.find((n) => n.nodeId === "n2")?.status).toBe("blocked");
    } finally {
      stopScheduler();
    }
  });

  it("fails admission before scheduling anything: a node bound to a nonexistent dataset never creates a NodeRun", async () => {
    const env = await freshEnv();
    await env.projectStore.initProjectStore();
    env.projectStore.setActiveProjectId("proj-1");
    await env.useDatasetStore.getState().load("proj-1");

    const node: PipelineNode = {
      id: "n1",
      operationId: "dataHub.applyRecipe",
      operationVersion: 2,
      config: {},
      inputs: [],
      outputs: ["output"],
      binding: { projectId: "proj-1", assetId: "nonexistent-dataset", policy: "pinned", expectedType: "dataSource", versionId: "nope" },
    };
    const revision = await env.revisionStore.publishRevision({ projectId: "proj-1", name: "broken", nodes: [node], edges: [], requiredCapabilities: ["manualExecution"] });

    const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
    expect(started.ok).toBe(false);
    if (started.ok) return;
    expect(started.issues.length).toBeGreaterThan(0);

    const runs = await env.runsStore.queryRunsByProject("proj-1");
    expect(runs.length).toBe(0); // createRun was never reached
  });

  it("cancels: no new node starts after cancelRun, and the run's terminal status is cancelled even if node1 already succeeded", async () => {
    const env = await freshEnv();
    const { revision, stopScheduler } = await setupTwoNodeFixture(env, makeFakeEngine());
    try {
      const started = await env.coordinator.startRun({ projectId: "proj-1", revisionId: revision.id });
      expect(started.ok).toBe(true);
      if (!started.ok) return;

      // Fires while node1's job is still in flight — node1's own attempt is allowed to settle
      // (already-committed effects survive cancellation); only node2 is stopped from starting.
      env.coordinator.cancelRun(started.runId);

      const run = await env.coordinator.awaitRunTerminal(started.runId);
      expect(run.status).toBe("cancelled");

      const nodeRuns = await env.runsStore.getNodeRuns(started.runId);
      expect(nodeRuns.find((n) => n.nodeId === "n2")?.status).toBe("cancelled");
    } finally {
      stopScheduler();
    }
  });

  it("recovers: a seeded interrupted run resolves via recoverInterruptedRuns without re-invoking any adapter", async () => {
    const env = await freshEnv();
    await env.projectStore.initProjectStore();
    env.projectStore.setActiveProjectId("proj-1");
    await env.useDatasetStore.getState().load("proj-1");
    const dataset = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "data_hub" });
    const versionCountBefore = dataset.versionCount;

    const run: PipelineRun = {
      id: "run-1",
      projectId: "proj-1",
      definitionId: "def-1",
      revisionId: "rev-1",
      triggerContext: {},
      resolvedInputManifest: {},
      parameterValues: {},
      runtimeFingerprint: "hash",
      status: "running",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      fencingToken: 1,
      outputRefs: [],
    };
    const nodeRuns: NodeRun[] = [
      { runId: "run-1", nodeId: "n1", resolvedInputHashes: {}, status: "running", attempt: 1, outputCommitRefs: [] },
      { runId: "run-1", nodeId: "n2", resolvedInputHashes: {}, status: "pending", attempt: 0, outputCommitRefs: [] },
    ];
    await env.runsStore.createRun(run, nodeRuns);

    await env.recovery.recoverInterruptedRuns("proj-1");

    const recoveredRun = await env.runsStore.getRun("run-1");
    expect(recoveredRun?.status).toBe("interrupted");
    const recoveredNodeRuns = await env.runsStore.getNodeRuns("run-1");
    expect(recoveredNodeRuns.find((n) => n.nodeId === "n1")?.status).toBe("needs_reconciliation");
    expect(recoveredNodeRuns.find((n) => n.nodeId === "n2")?.status).toBe("cancelled");

    // The critical "no duplicate outputs" proof: recovery never re-ran anything, so no new
    // dataset version was created.
    const datasetAfter = env.useDatasetStore.getState().datasets[dataset.id];
    expect(datasetAfter.versionCount).toBe(versionCountBefore);
  });
});
