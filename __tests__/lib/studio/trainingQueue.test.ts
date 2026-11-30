// Runs waiting their turn: two models on two versions of a dataset, asked for together, trained one
// after the other, each kept against the version it read.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { getDefaultConfig } from "../../../components/studio/builder/layerRegistry";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

const node = (id: string, type: string, config: Record<string, string | number> = {}) => ({ id, type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string) => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });
const design = (modelName: string) => ({
  nodes: [
    node("in", "input", { shape: "2" }),
    node("d", "dense", { units: 2, activation: "softmax" }),
    node("out", "output", { targetColumn: "species", taskType: "classification", lossFn: "categorical_crossentropy" }),
  ],
  connections: [link("in", "d"), link("d", "out")],
  training: { modelName, checkpointFrequency: 0, resume: false, epochs: 3, batchSize: 4, shuffle: true, earlyStoppingEnabled: false, earlyStoppingPatience: 3, startFrom: null },
});

function artifact(name: string): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [2],
    featureNames: ["a", "b"], classNames: ["x", "y"], topology: {}, weightSpecs: [], weightDataBase64: "",
  };
}

const rowsV1 = [["1", "2", "x"], ["2", "3", "y"], ["3", "4", "x"], ["4", "5", "y"]];
const rowsV2 = [...rowsV1, ["5", "6", "x"], ["6", "7", "y"]];

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const storage = await import("../../../lib/dataHub/storage");
  const runConsole = await import("../../../lib/studio/runConsole");
  const saving = await import("../../../lib/ml/modelSaving");
  const queue = await import("../../../lib/studio/trainingQueue");
  queue.setKeptGraceMsForTests(60);
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-2", "Second");
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");

  const blob = (rows: string[][]) => new File([JSON.stringify({ headers: ["a", "b", "species"], rows })], "x", { type: "application/json" });
  await storage.storeBlob("blob-1", blob(rowsV1));
  await storage.storeBlob("blob-2", blob(rowsV2));
  const asset = (key: string) => ({ treeId: "", path: "iris.csv", parentPath: "", name: "iris.csv", nameLower: "iris.csv", kind: "file" as const, role: "primary" as const, formatId: "csv", blob: { hash: `legacy-${key}`, size: 10 }, addedAt: Date.now() });
  const version = (key: string, rows: number) => ({ createdBy: "import" as const, assets: [asset(key)], primaryAssetPath: "iris.csv", stats: { fileCount: 1, totalBytes: 10, rowCount: rows, columnCount: 3 } });
  const dataset = await useDatasetStore.getState().addDataset({ name: "Iris", kind: "tabular", origin: "data_hub", initialVersion: version("blob-1", 4) });
  const v1 = useDatasetStore.getState().versions[dataset.currentVersionId];
  const v2 = await useDatasetStore.getState().addVersion(dataset.id, version("blob-2", 6));
  const graph = projectStore.upsertAsset({ type: "modelGraph", name: "iris-net", status: "ready", module: "modelBuilder", inputs: [], metadata: { graph: design("iris-net") } }, "proj-1")!;

  // The Code editor, as far as the queue can tell: it takes a run when idle, and ends it when told to.
  runConsole.publishRunConsole({ mounted: true, tfjs: "ready", python: "ready" });
  const handed: { filename: string; code: string; dataset: { records: Record<string, unknown>[] }; context: { projectId: string; datasetVersionId: string | null } }[] = [];
  window.addEventListener(runConsole.RUN_GENERATED_EVENT, (event) => {
    const detail = (event as CustomEvent).detail as { code: string; filename: string; dataset: { records: Record<string, unknown>[] }; extras?: { context?: { projectId: string; datasetVersionId: string | null } } };
    if (runConsole.getRunConsole().running) return; // "A run is already in progress."
    runConsole.beginRun("tfjs", `node ${detail.filename}`, detail.extras?.context?.projectId ?? projectStore.getActiveProjectId());
    handed.push({ filename: detail.filename, code: detail.code, dataset: detail.dataset, context: detail.extras!.context! });
  });
  /** Ends the run the editor has, keeping its model unless told otherwise. */
  const finish = async (how: { keep?: boolean; lines?: string[]; modelName?: string } = {}) => {
    const current = handed[handed.length - 1];
    const { keep = true, lines = [], modelName = "iris-net" } = how;
    if (keep) {
      await saving.keepTrainedModel(artifact(modelName), {
        filename: current.filename,
        datasetName: "Iris",
        run: { runId: runConsole.getRunConsole().runId, startedAt: Date.now() - 1000, epochs: [{ epoch: 1, totalEpochs: 1, loss: 0.5, accuracy: 0.8 }] },
        context: current.context as never,
      });
    }
    runConsole.publishRunConsole({ running: false, lines: [...runConsole.getRunConsole().lines, ...lines] });
  };
  const entry = (v: typeof v1, number: number, modelName: string, overrides: Record<string, unknown> = {}) => ({
    projectId: "proj-1", label: `${modelName} on v${number}`, modelName, modelGraphId: graph.id, design: { ...design(modelName) }, datasetId: dataset.id, datasetName: "Iris",
    versionId: v.id, versionNumber: number, currentVersionNumber: 2, ...overrides,
  });
  return { projectStore, runConsole, saving, queue, dataset, v1, v2, graph, handed, finish, entry };
}

const settle = () => vi.waitFor(() => undefined, { timeout: 50, interval: 10 });

describe("lib/studio/trainingQueue.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("waits for a pipeline step that holds TensorFlow.js (the scoring of the run before) instead of failing with the runner's refusal", async () => {
    const { queue, handed, finish, entry, v1, v2 } = await freshEnv();
    const { tryAcquireTfjs } = await import("../../../lib/runtime/tfjsLease");
    queue.enqueueTraining(entry(v1, 1, "iris-net-v1"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    queue.enqueueTraining(entry(v2, 2, "iris-net"));
    // the first run ends, and a pipeline step takes TensorFlow.js to score its model before the queue gets to the second
    const lease = tryAcquireTfjs("pipeline", "Scoring a trained model");
    expect(lease.ok).toBe(true);
    await finish({ modelName: "iris-net-v1" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    // the second waits: it was not handed to the runner, and it has not failed
    expect(handed).toHaveLength(1);
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["starting"]);
    if (lease.ok) lease.release();
    await vi.waitFor(() => expect(handed).toHaveLength(2));
    expect(handed[1].code).toContain("iris-net");
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["running"]);
    await finish({ modelName: "iris-net" });
    await vi.waitFor(() => expect(queue.getTrainingQueue()).toHaveLength(0));
  });

  it("goes back to the queue, not to failed, when the runner refuses a run in the moment between asking and starting", async () => {
    const { queue, handed, finish, entry, v1 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "iris-net"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    // the runner's own refusal, as the Code editor reports it
    await finish({ keep: false, lines: ["[error] a pipeline (Scoring a trained model) is using TensorFlow.js right now — try again when it finishes. Running both at once would fight over the GPU's memory."] });
    await vi.waitFor(() => expect(handed).toHaveLength(2));
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["running"]);
    await finish({ modelName: "iris-net" });
    await vi.waitFor(() => expect(queue.getTrainingQueue()).toHaveLength(0));
  });

  it("trains two models on two versions one after the other, each kept against the version it read", async () => {
    const { projectStore, queue, handed, finish, entry, v1, v2 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "iris-net-v1"));
    queue.enqueueTraining(entry(v2, 2, "iris-net"));

    // The first goes to the runner at once; the second waits, not yet started.
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["running", "queued"]);
    expect(handed[0].dataset.records).toHaveLength(4);
    expect(handed[0].code).toContain("iris-net-v1");

    await finish({ modelName: "iris-net-v1" });
    await vi.waitFor(() => expect(handed).toHaveLength(2));
    expect(handed[1].dataset.records).toHaveLength(6);
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["running"]);

    await finish({ modelName: "iris-net" });
    await vi.waitFor(() => expect(queue.getTrainingQueue()).toHaveLength(0));

    const runs = projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "trainingRun");
    expect(runs.map((run) => run.metadata.dataVersionId).sort()).toEqual([v1.id, v2.id].sort());
    expect(runs.find((run) => run.metadata.dataVersionId === v1.id)!.metadata.datasetVersionNumber).toBe(1);
    expect(projectStore.getProjectAssets("proj-1").filter((asset) => asset.type === "modelArtifact")).toHaveLength(2);
  });

  it("waits for a run it did not start, then takes its turn", async () => {
    const { runConsole, queue, handed, entry, v1 } = await freshEnv();
    runConsole.beginRun("tfjs", "node somebody-elses.js", "proj-1"); // the person pressed Train themselves
    queue.enqueueTraining(entry(v1, 1, "iris-net-v1"));
    await settle();
    expect(handed).toHaveLength(0);
    expect(queue.getTrainingQueue()[0].status).toBe("queued");

    runConsole.publishRunConsole({ running: false });
    await vi.waitFor(() => expect(handed).toHaveLength(1));
  });

  it("holds an entry for another project until that project is open", async () => {
    const { queue, handed, entry, v1 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "elsewhere", { projectId: "proj-2" }));
    await settle();
    expect(handed).toHaveLength(0);
    expect(queue.getTrainingQueue()[0]).toMatchObject({ projectId: "proj-2", status: "queued" });
  });

  it("takes a waiting entry out when asked, and a run that has begun is not affected", async () => {
    const { runConsole, queue, handed, entry, v1, v2 } = await freshEnv();
    runConsole.beginRun("tfjs", "node busy.js", "proj-1");
    const first = queue.enqueueTraining(entry(v1, 1, "a"));
    const second = queue.enqueueTraining(entry(v2, 2, "b"));
    expect(queue.cancelQueuedTraining(first.id)).toBe(true);
    expect(queue.getTrainingQueue().map((e) => e.id)).toEqual([second.id]);
    expect(queue.cancelQueuedTraining("nope")).toBe(false);

    runConsole.publishRunConsole({ running: false });
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    expect(handed[0].dataset.records).toHaveLength(6); // only the one that was left
    expect(queue.cancelQueuedTraining(second.id)).toBe(false); // it is running now; Stop is the run's own button
  });

  it("says why an entry could not start, and lets it be dismissed", async () => {
    const { queue, handed, entry, v1 } = await freshEnv();
    const added = queue.enqueueTraining(entry(v1, 1, "gone", { versionId: "dsv_missing", versionNumber: 9 }));
    await vi.waitFor(() => expect(queue.getTrainingQueue()[0].status).toBe("failed"));
    expect(handed).toHaveLength(0);
    expect(queue.getTrainingQueue()[0].reason).toMatch(/Iris v9 could not be read/);
    expect(queue.dismissQueuedTraining(added.id)).toBe(true);
    expect(queue.getTrainingQueue()).toHaveLength(0);
  });

  it("goes on to the next entry after one fails, naming the error the run printed", async () => {
    const { queue, handed, finish, entry, v1, v2 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "breaks"));
    queue.enqueueTraining(entry(v2, 2, "fine"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    await finish({ keep: false, lines: ["[error] Out of memory"] });

    await vi.waitFor(() => expect(handed).toHaveLength(2));
    expect(queue.getTrainingQueue().map((e) => [e.status, e.reason])).toEqual([["failed", "[error] Out of memory"], ["running", undefined]]);
  });

  it("calls a run the person stopped stopped, not failed", async () => {
    const { queue, handed, finish, entry, v1 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "halted"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    await finish({ keep: false, lines: ["[error] Stopped by user."] });
    await vi.waitFor(() => expect(queue.getTrainingQueue()[0].status).toBe("cancelled"));
  });

  it("clears a project's waiting entries but leaves the run that is going", async () => {
    const { queue, handed, entry, v1, v2 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "going"));
    queue.enqueueTraining(entry(v2, 2, "waiting"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    expect(queue.clearTrainingQueue("proj-1")).toBe(1);
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["running"]);
  });

  it("keeps the waiting runs across a reload, listed as held, and starts none of them until the person says go", async () => {
    const { runConsole, queue, handed, entry, v1, v2 } = await freshEnv();
    runConsole.beginRun("tfjs", "node busy.js", "proj-1"); // the runner is busy, so both runs wait
    queue.enqueueTraining(entry(v1, 1, "iris-net-v1"));
    queue.enqueueTraining(entry(v2, 2, "iris-net"));
    queue.enqueueTraining(entry(v2, 2, "elsewhere", { projectId: "proj-2" }));
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["queued", "queued", "queued"]);

    // The page is closed and opened again: nothing is in memory but what was written down.
    queue.resetTrainingQueueForTests();
    runConsole.publishRunConsole({ running: false });
    expect(queue.getTrainingQueue().map((e) => [e.modelName, e.status])).toEqual([["iris-net-v1", "held"], ["iris-net", "held"], ["elsewhere", "held"]]);
    expect(queue.heldTrainingFor(queue.getTrainingQueue(), "proj-1")).toHaveLength(2);

    // The runner is free and the project is open, and still nothing starts by itself.
    queue.pumpTrainingQueue();
    await settle();
    expect(handed).toHaveLength(0);

    // The person says go: this project's runs join the queue and train in the order they were asked for. The other project's stay held.
    expect(queue.startHeldTraining("proj-1")).toBe(2);
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    expect(handed[0].code).toContain("iris-net-v1");
    expect(handed[0].dataset.records).toHaveLength(4);
    expect(queue.getTrainingQueue().map((e) => [e.modelName, e.status])).toEqual([["iris-net-v1", "running"], ["iris-net", "queued"], ["elsewhere", "held"]]);
  });

  it("drops the held runs when the person says no, and they do not come back", async () => {
    const { runConsole, queue, entry, v1 } = await freshEnv();
    runConsole.beginRun("tfjs", "node busy.js", "proj-1");
    queue.enqueueTraining(entry(v1, 1, "iris-net-v1"));
    queue.resetTrainingQueueForTests();
    expect(queue.heldTrainingFor(queue.getTrainingQueue(), "proj-1")).toHaveLength(1);
    expect(queue.discardHeldTraining("proj-1")).toBe(1);
    expect(queue.getTrainingQueue()).toEqual([]);
    queue.resetTrainingQueueForTests();
    expect(queue.getTrainingQueue()).toEqual([]);
  });

  it("does not keep a run that was going, or one that failed or was stopped: only what is still to do", async () => {
    const { queue, handed, finish, entry, v1, v2 } = await freshEnv();
    queue.enqueueTraining(entry(v1, 1, "stopped-one"));
    await vi.waitFor(() => expect(handed).toHaveLength(1));
    await finish({ keep: false, lines: ["[error] Stopped by user."] });
    await vi.waitFor(() => expect(queue.getTrainingQueue()[0].status).toBe("cancelled"));
    queue.enqueueTraining(entry(v2, 2, "going-one"));
    await vi.waitFor(() => expect(handed).toHaveLength(2));
    expect(queue.getTrainingQueue().map((e) => e.status)).toEqual(["cancelled", "running"]);

    queue.resetTrainingQueueForTests();
    expect(queue.getTrainingQueue()).toEqual([]);
  });

  it("takes a held run out when asked, and clearing a project's waiting runs clears its held ones too", async () => {
    const { runConsole, queue, entry, v1, v2 } = await freshEnv();
    runConsole.beginRun("tfjs", "node busy.js", "proj-1");
    queue.enqueueTraining(entry(v1, 1, "one"));
    queue.enqueueTraining(entry(v2, 2, "two"));
    queue.resetTrainingQueueForTests();
    const [first] = queue.getTrainingQueue();
    expect(queue.cancelQueuedTraining(first.id)).toBe(true);
    expect(queue.clearTrainingQueue("proj-1")).toBe(1);
    expect(queue.getTrainingQueue()).toEqual([]);
  });

  it("is not thrown by a browser with no storage, or by what it holds being unreadable", async () => {
    const { queue, entry, v1 } = await freshEnv();
    queue.resetTrainingQueueForTests(null);
    expect(() => queue.enqueueTraining(entry(v1, 1, "nowhere to write"))).not.toThrow();
    queue.resetTrainingQueueForTests({ getItem: () => "{ not json", setItem: () => { throw new Error("full"); }, removeItem: () => undefined });
    expect(queue.getTrainingQueue()).toEqual([]);
  });
});
