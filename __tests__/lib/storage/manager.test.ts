// The storage manager against a real project: datasets (one shared), a model, a pipeline with runs, a research session with a stored
// paper, a file nothing names. The scan's modules add up; every delete goes through the owning module's own function and gives back
// what the item said it would (read from the blob rows and the OPFS files afterwards); what cannot be deleted says why.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { StorageItem } from "../../../lib/storage/types";

const artifact = (name: string, marker: string): ModelArtifactFile => ({
  formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["a", "b"], classNames: ["x", "y"], topology: { marker: marker.repeat(300) }, weightSpecs: [], weightDataBase64: "",
});

let lastEnv: { projectStore: { flushPendingProjectWrites(): Promise<void>; setActiveProjectId(id: string | null): void } } | null = null;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const idb = await import("../../../lib/idb/schema");
  const idbDb = await import("../../../lib/idb/db");
  const browserModels = await import("../../../lib/ml/browserModels");
  const research = await import("../../../lib/research/repository");
  const storage = await import("../../../lib/storage");
  const env = { projectStore, useDatasetStore, opfs, idb, idbDb, browserModels, research, storage };
  lastEnv = env;
  return env;
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addVersion(env: Env, datasetId: string, content: string) {
  const stored = await env.opfs.putBlob("proj-1", new File([content], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
  const version = await env.useDatasetStore.getState().addVersion(datasetId, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 2, columnCount: 2 } });
  return { version, hash: stored.hash, size: stored.size };
}

async function seedPipeline(env: Env, runs: number, status: "succeeded" | "running" = "succeeded") {
  const db = await env.idb.openStudioDb();
  const put = (store: string, value: unknown) => env.idbDb.put(db, store, value);
  await put("pipelineDefinitions", { id: "def-1", projectId: "proj-1", name: "Weekly refresh", schemaVersion: 1, draft: null, createdAt: 1, updatedAt: 2, archived: false });
  await put("pipelineRevisions", { id: "rev-1", projectId: "proj-1", definitionId: "def-1", revisionNumber: 1, contentHash: "h", nodes: [], edges: [], dependencySnapshots: [], requiredCapabilities: [], createdAt: 1 });
  for (let i = 1; i <= runs; i++) {
    const runStatus = i === runs ? status : "succeeded";
    await put("pipelineRuns", { id: `run-${i}`, projectId: "proj-1", definitionId: "def-1", revisionId: "rev-1", triggerContext: null, resolvedInputManifest: {}, parameterValues: {}, runtimeFingerprint: "x", status: runStatus, createdAt: i, updatedAt: i, outputRefs: [] });
    await put("nodeRuns", { runId: `run-${i}`, nodeId: "n1", resolvedInputHashes: {}, status: "succeeded", attempt: 1, outputCommitRefs: [] });
    await put("runEvents", { runId: `run-${i}`, sequence: 1, kind: "started", at: i });
  }
}

async function seedResearch(env: Env) {
  const session = await env.research.createSession("proj-1", "Paper A");
  const paper = await env.opfs.putBlob("proj-1", new File(["%PDF-1.4 a stored paper ".repeat(40)], "paper.pdf", { type: "application/pdf" }));
  await env.research.saveDocument({
    schemaVersion: 1, id: "doc-1", projectId: "proj-1", hash: "a".repeat(64), blobHash: paper.hash as never, parsedHash: null, filename: "paper.pdf", source: "pdf", sourceInput: "paper.pdf",
    arxivId: null, title: "Paper", authors: [], size: paper.size, pageCount: 1, parserVersion: "1", status: "ready", diagnostics: [], createdAt: 1,
  });
  await env.research.updateSession(session, { assignments: [{ documentId: "doc-1", role: "primary", included: true, parentId: null }] });
  return { session, paper };
}

async function fixture(env: Env) {
  const orders = await env.useDatasetStore.getState().addDataset({ name: "orders", kind: "tabular", origin: "transform" });
  const copy = await env.useDatasetStore.getState().addDataset({ name: "orders-copy", kind: "tabular", origin: "transform" });
  const ordersV1 = await addVersion(env, orders.id, "id,amount\n1,aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const shared = await addVersion(env, orders.id, "id,amount\n2,bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
  const inCopy = await addVersion(env, copy.id, "id,amount\n2,bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"); // the same file as orders' newest
  const model = (await env.browserModels.registerBrowserModel("proj-1", artifact("net", "n")))!;
  const stray = await env.opfs.putBlob("proj-1", new File(["x".repeat(777)], "stray.bin"));
  await seedPipeline(env, 7);
  const { session, paper } = await seedResearch(env);
  return { orders, copy, ordersV1, shared, inCopy, model, stray, session, paper };
}

const find = (items: StorageItem[], id: string) => items.find((item) => item.id === id)!;

describe("the storage manager", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    // Closing the project lets go of its write lock, which the next test's project would otherwise queue behind.
    await lastEnv?.projectStore.flushPendingProjectWrites();
    lastEnv?.projectStore.setActiveProjectId(null);
    lastEnv = null;
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("scans a project into modules that add up, with each item's bytes and what deleting it would free", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");

    expect(report.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(report.totalBytes);
    expect(report.fileBytes).toBe(f.ordersV1.size + f.shared.size + f.model.size + f.stray.size + f.paper.size); // the shared file once
    expect(report.modules.map((m) => m.module)).toEqual(expect.arrayContaining(["dataHub", "modelBuilder", "pipelines", "research", "other"]));

    const orders = find(report.items, `dataset:${f.orders.id}`);
    const copy = find(report.items, `dataset:${f.copy.id}`);
    expect(orders.bytes).toBeGreaterThanOrEqual(f.ordersV1.size + f.shared.size);
    expect(orders.frees).toBeLessThan(orders.bytes); // the newest version's file is the copy's too
    expect(orders.frees).toBeGreaterThanOrEqual(f.ordersV1.size);
    expect(orders.sharesWith).toEqual([{ id: `dataset:${f.copy.id}`, title: "orders-copy" }]);
    expect(copy.sharesWith.map((s) => s.title)).toEqual(["orders"]);
    expect(orders.actions).toContain("removeOldVersions");

    const model = find(report.items, `asset:${f.model.asset.id}`);
    expect(model).toMatchObject({ kind: "model", module: "modelBuilder" });
    expect(model.bytes).toBeGreaterThanOrEqual(f.model.size);
    expect(model.frees).toBe(model.bytes);

    const unused = find(report.items, "unused:files");
    expect(unused.bytes).toBe(f.stray.size);
    expect(unused.hashes).toEqual([f.stray.hash]);

    const pipeline = find(report.items, "pipeline:def-1");
    expect(pipeline).toMatchObject({ kind: "pipeline", module: "pipelines", subtitle: "7 runs recorded" });
    expect(pipeline.records).toBeGreaterThan(7);
    expect(pipeline.actions).toEqual(["delete", "pruneRuns"]);

    const session = find(report.items, `research:${f.session.id}`);
    expect(session.module).toBe("research");
    expect(session.bytes).toBeGreaterThanOrEqual(f.paper.size);
    expect(session.frees).toBe(session.bytes); // its paper is read by no other session
  });

  it("does not count a dataset's own entries again as generic assets", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    expect(report.items.find((i) => i.id === `asset:${f.orders.id}`)).toBeUndefined();
    expect(report.items.find((i) => i.id === `asset:${f.shared.version.id}`)).toBeUndefined();
    expect(report.items.find((i) => i.id === `asset:${f.session.id}`)).toBeUndefined();
  });

  it("deletes a dataset through the store, frees only the files nothing else names, and leaves the copy whole", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const orders = find(report.items, `dataset:${f.orders.id}`);

    const plan = await env.storage.describeDeletion("proj-1", orders);
    expect(plan.refusal).toBeNull();
    const result = await env.storage.deleteStorageItem("proj-1", orders);

    expect(result).toEqual({ ok: true, freedBytes: f.ordersV1.size });
    expect(await env.opfs.getBlobByHash("proj-1", f.ordersV1.hash)).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", f.inCopy.hash)).not.toBeNull();
    expect((await env.storage.scanProjectStorage("proj-1")).items.find((i) => i.id === `dataset:${f.orders.id}`)).toBeUndefined();

    const afterOrders = await env.storage.scanProjectStorage("proj-1");
    const copyNow = find(afterOrders.items, `dataset:${f.copy.id}`);
    expect(copyNow.sharesWith).toEqual([]);
    expect(copyNow.frees).toBe(copyNow.bytes); // now it is the only one holding the file
    const last = await env.storage.deleteStorageItem("proj-1", copyNow);
    expect(last.freedBytes).toBe(f.inCopy.size);
  });

  it("removes old versions through compaction and keeps the current one", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const extra = await env.useDatasetStore.getState().addDataset({ name: "history", kind: "tabular", origin: "transform" });
    const versions = [];
    for (let i = 0; i < 8; i++) versions.push(await addVersion(env, extra.id, `id\n${i},${"v".repeat(40 + i)}`));
    const report = await env.storage.scanProjectStorage("proj-1");
    const item = find(report.items, `dataset:${extra.id}`);

    const plan = await env.storage.describeDeletion("proj-1", item, "removeOldVersions");
    expect(plan.refusal).toBeNull();
    expect(plan.frees).toBeGreaterThan(0);
    expect(plan.frees).toBeLessThan(item.frees);
    // It says what goes, and names each version that stays with why: the newest five, the first of them the current one.
    expect(plan.usedBy[0]).toMatch(/^4 older versions/);
    const staying = (plan.note ?? "").split("\n");
    expect(staying[0]).toBe("Staying (5):");
    expect(staying).toHaveLength(6);
    expect(staying[1]).toMatch(/^• v\d+: the table's current version; one of the newest 5$/);
    expect(staying.slice(2).every((line) => /^• v\d+: one of the newest 5$/.test(line))).toBe(true);
    const result = await env.storage.deleteStorageItem("proj-1", item, "removeOldVersions");

    expect(result.ok).toBe(true);
    expect(result.freedBytes).toBe(plan.frees);
    expect(await env.opfs.getBlobByHash("proj-1", versions[7].hash)).not.toBeNull(); // the newest stays
    expect(await env.opfs.getBlobByHash("proj-1", versions[0].hash)).toBeNull();
    expect(f.orders.id).not.toBe(extra.id);
  });

  it("deletes a model and its bytes, and tells a person what uses a dataset before it goes", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    env.projectStore.upsertAsset({ type: "visualReport", name: "Sales board", module: "visuals", status: "ready", metadata: { datasetId: f.orders.id } }, "proj-1");
    const report = await env.storage.scanProjectStorage("proj-1");

    const plan = await env.storage.describeDeletion("proj-1", find(report.items, `dataset:${f.orders.id}`));
    expect(plan.usedBy).toEqual(["used by the visual report “Sales board”"]);

    const model = find(report.items, `asset:${f.model.asset.id}`);
    const result = await env.storage.deleteStorageItem("proj-1", model);
    expect(result).toEqual({ ok: true, freedBytes: f.model.size });
    expect(await env.opfs.getBlobByHash("proj-1", f.model.hash)).toBeNull();
    expect(env.browserModels.listBrowserModels("proj-1")).toEqual([]);
  });

  it("deletes the files nothing names, and only those", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const result = await env.storage.deleteStorageItem("proj-1", find(report.items, "unused:files"));
    expect(result).toEqual({ ok: true, freedBytes: f.stray.size });
    expect(await env.opfs.getBlobByHash("proj-1", f.stray.hash)).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", f.model.hash)).not.toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", f.shared.hash)).not.toBeNull();
    expect((await env.storage.scanProjectStorage("proj-1")).items.find((i) => i.id === "unused:files")).toBeUndefined();
  });

  it("deletes a research session with the paper only it read", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const result = await env.storage.deleteStorageItem("proj-1", find(report.items, `research:${f.session.id}`));
    expect(result.ok).toBe(true);
    expect(result.freedBytes).toBe(f.paper.size);
    expect(await env.opfs.getBlobByHash("proj-1", f.paper.hash)).toBeNull();
    expect(await env.research.listSessions("proj-1")).toEqual([]);
  });

  it("deletes a pipeline with its runs, and trims a run history to the newest runs", async () => {
    const env = await freshEnv();
    await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const pipeline = find(report.items, "pipeline:def-1");

    const plan = await env.storage.describeDeletion("proj-1", pipeline, "pruneRuns");
    expect(plan.refusal).toBeNull();
    expect(plan.usedBy[0]).toContain("2 older runs");
    expect(plan.frees).toBeGreaterThan(0);
    expect((await env.storage.deleteStorageItem("proj-1", pipeline, "pruneRuns")).ok).toBe(true);
    const db = await env.idb.openStudioDb();
    expect((await env.idbDb.getAll<{ id: string }>(db, "pipelineRuns")).map((r) => r.id).sort()).toEqual(["run-3", "run-4", "run-5", "run-6", "run-7"]);

    const trimmed = (await env.storage.scanProjectStorage("proj-1")).items.find((i) => i.id === "pipeline:def-1")!;
    expect(trimmed.bytes).toBeLessThan(pipeline.bytes);
    expect(trimmed.actions).toEqual(["delete"]);

    expect((await env.storage.deleteStorageItem("proj-1", trimmed)).ok).toBe(true);
    expect(await env.idbDb.getAll(db, "pipelineRuns")).toEqual([]);
    expect(await env.idbDb.getAll(db, "pipelineDefinitions")).toEqual([]);
  });

  it("refuses to delete a pipeline that is running, and says so before anything is touched", async () => {
    const env = await freshEnv();
    await seedPipeline(env, 3, "running");
    const report = await env.storage.scanProjectStorage("proj-1");
    const pipeline = find(report.items, "pipeline:def-1");

    const plan = await env.storage.describeDeletion("proj-1", pipeline);
    expect(plan.refusal).toContain("run in progress");
    const result = await env.storage.deleteStorageItem("proj-1", pipeline);
    expect(result.ok).toBe(false);
    const db = await env.idb.openStudioDb();
    expect((await env.idbDb.getAll(db, "pipelineDefinitions")).length).toBe(1);
  });

  it("refuses what is view-only, what an item does not offer, and any change to a project that is not open", async () => {
    const env = await freshEnv();
    await fixture(env);
    env.projectStore.upsertAsset({ type: "sourceFile", name: "train.py", module: "explorer", status: "ready", metadata: {} }, "proj-1");
    const report = await env.storage.scanProjectStorage("proj-1");

    const file = report.items.find((i) => i.title === "train.py")!;
    expect(file.viewOnly).toContain("your own files");
    expect((await env.storage.describeDeletion("proj-1", file)).refusal).toContain("your own files");
    const records = report.items.find((i) => i.id === "records:project")!;
    expect((await env.storage.deleteStorageItem("proj-1", records)).ok).toBe(false);

    const model = report.items.find((i) => i.kind === "model")!;
    expect((await env.storage.describeDeletion("proj-1", model, "removeOldVersions")).refusal).toContain("cannot be done");

    env.projectStore.setActiveProjectId("proj-2");
    const elsewhere = await env.storage.describeDeletion("proj-1", model);
    expect(elsewhere.refusal).toContain("Open this project");
  });

  it("cleans up by hand what a past fault left in the old shared store, and keeps what a dataset still names", async () => {
    const env = await freshEnv();
    const flat = await import("../../../lib/dataHub/storage");
    await flat.storeBlob("dataset-kept", new File(["still used ".repeat(40)], "kept.csv", { type: "text/csv" }));
    const lost = new File(["reference lost ".repeat(60)], "lost.csv", { type: "text/csv" });
    await flat.storeBlob("dataset-lost", lost);
    env.projectStore.upsertAsset({ type: "dataset", name: "Kept", status: "ready", metadata: { blobKey: "dataset-kept" } } as never, "proj-1");
    await env.projectStore.flushPendingProjectWrites();

    const result = await env.storage.cleanUpUnusedFiles("proj-1");
    expect(result).toEqual({ removed: 1, freedBytes: lost.size, failed: 0 });
    expect((await flat.listBlobs()).map((b) => b.key)).toEqual(["dataset-kept"]);
    expect(await env.storage.cleanUpUnusedFiles("proj-1")).toEqual({ removed: 0, freedBytes: 0, failed: 0 });
  });

  it("refuses to clean up a project that is not open", async () => {
    const env = await freshEnv();
    env.projectStore.ensureProject("proj-2", "proj-2");
    await expect(env.storage.cleanUpUnusedFiles("proj-2")).rejects.toThrow(/Open this project/);
  });

  it("scans an empty project into an empty report", async () => {
    const env = await freshEnv();
    const report = await env.storage.scanProjectStorage("proj-1");
    expect(report.fileBytes).toBe(0);
    expect(report.items.filter((i) => i.kind !== "records")).toEqual([]);
    expect(report.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(report.totalBytes);
  });
});
