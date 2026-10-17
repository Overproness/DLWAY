// files.saveToFolder through the real adapter, dataset store, blob store and export bundles, with an in-memory
// stand-in for the project folder. The promises: what is saved is exactly what the step was given; nothing is
// written when it can't all be built; a file that is there is kept unless the step says to replace it; the
// path can't leave the folder; and every way it can fail says why.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { asHandle, FakeDirectory } from "../../helpers/fakeFolder";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { SaveFilesAdapterConfig } from "../../../lib/pipelines/adapters/saveFilesAdapter";

function tableEngine(headers: string[], rows: (string | number)[][]): EngineHandle {
  return {
    query: async (): Promise<EngineQueryResult> => ({ columns: headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: rows.length, rows }),
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async () => {},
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
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const bundles = await import("../../../lib/ml/exportBundles");
  const browserModels = await import("../../../lib/ml/browserModels");
  const folder = await import("../../../lib/pipelines/portability/projectFolder");
  const { saveFilesAdapter } = await import("../../../lib/pipelines/adapters/saveFilesAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  const project = new FakeDirectory();
  folder.setProjectFolderAccessForTests(async () => ({ ok: true, root: asHandle(project) }));
  return { projectStore, useDatasetStore, opfs, bundles, browserModels, folder, saveFilesAdapter, project };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, options: { name?: string; text?: string; fileName?: string; formatId?: string } = {}): Promise<ArtifactReference> {
  const { name = "reviews", text = "text,label\nx,y\n", fileName = "data.csv", formatId = "csv" } = options;
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([text], fileName, { type: "text/plain" }));
  const asset: DatasetAsset = {
    treeId: "", path: fileName, parentPath: "", name: fileName, nameLower: fileName, kind: "file", role: "primary", formatId,
    blob: { hash: stored.hash, size: stored.size, contentType: "text/plain" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: fileName, stats: { fileCount: 1, totalBytes: stored.size, rowCount: 1, columnCount: 2 },
  });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

async function addBundle(env: Env, files: { name: string; text: string }[], name = "Fine-tune script: bert"): Promise<ArtifactReference> {
  const stored = await env.bundles.storeBundleFiles("proj-1", files.map((f) => ({ ...f, contentType: "text/plain" })));
  const asset = env.projectStore.upsertAsset({ type: "exportBundle", name, status: "ready", module: "fineTune", inputs: [], metadata: { kind: "fineTuneScript", files: stored } }, "proj-1")!;
  return { kind: "FileSet", projectId: "proj-1", assetId: asset.id };
}

const artifact = (name = "iris-net"): ModelArtifactFile => ({
  formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-09-25T10:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [4], featureNames: ["a", "b", "c", "d"], classNames: ["x", "y"],
  topology: { layers: [] }, weightSpecs: [], weightDataBase64: "AAAA",
});

async function addModel(env: Env, name = "iris-net"): Promise<ArtifactReference> {
  const registered = await env.browserModels.registerBrowserModel("proj-1", artifact(name));
  return { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id };
}

function addMetrics(env: Env, name = "iris-net, test evaluation"): ArtifactReference {
  const asset = env.projectStore.upsertAsset(
    { type: "evaluationRun", name, status: "ready", module: "modelBuilder", inputs: [], metadata: { metrics: { kind: "classification", accuracy: 0.9 }, partition: "test", taskType: "classification" } },
    "proj-1",
  )!;
  return { kind: "MetricSet", projectId: "proj-1", assetId: asset.id };
}

const config = (patch: Partial<SaveFilesAdapterConfig> = {}): SaveFilesAdapterConfig => ({ projectId: "proj-1", folder: "exports", onExisting: "rename", dataFormat: "original", ...patch });

function ctxFor(c: SaveFilesAdapterConfig, inputs: Record<string, ArtifactReference>, engine?: EngineHandle): ExecuteContext<SaveFilesAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: c, inputs, runtimeServices: engine ? { engine } : {} };
}

describe("files.saveToFolder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("saves a dataset exactly as it is stored, named after the dataset and its version", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, { text: "text,label\nhello,positive\n" });
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { data }));
    expect(result.ok).toBe(true);
    const files = await env.project.listAll();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^exports\/reviews-v\d+\.csv$/);
    expect(await env.project.read(files[0])).toBe("text,label\nhello,positive\n");
    expect(result.note).toMatch(/^Saved 1 file to exports\/ in the project folder: reviews-v\d+\.csv\.$/);
    expect(result.outputs).toEqual({}); // a step that leaves DLWAY has nothing to hand on
  });

  it("converts a dataset to CSV when asked, unless it already is one", async () => {
    const env = await freshEnv();
    const json = await addDataset(env, { name: "orders", text: "[]", fileName: "orders.json", formatId: "json" });
    const converted = await env.saveFilesAdapter.execute(ctxFor(config({ dataFormat: "csv" }), { data: json }, tableEngine(["id", "note"], [[1, "a, b"], [2, "c"]])));
    expect(converted.ok).toBe(true);
    const csvPath = (await env.project.listAll()).find((p) => p.startsWith("exports/orders-v"))!;
    expect(csvPath.endsWith(".csv")).toBe(true);
    expect(await env.project.read(csvPath)).toBe('id,note\n1,"a, b"\n2,c\n');

    // Already CSV: the file itself is saved, no engine needed.
    const csv = await addDataset(env, { name: "plain", text: "a,b\n1,2\n" });
    const same = await env.saveFilesAdapter.execute(ctxFor(config({ dataFormat: "csv" }), { data: csv }));
    expect(same.ok).toBe(true);
    const plainPath = (await env.project.listAll()).find((p) => p.startsWith("exports/plain-v"))!;
    expect(await env.project.read(plainPath)).toBe("a,b\n1,2\n");
  });

  it("saves an export's files together in a folder named after the export", async () => {
    const env = await freshEnv();
    const files = await addBundle(env, [
      { name: "finetune.py", text: "print('train')\n" },
      { name: "dataset.csv", text: "x,y\n1,2\n" },
    ]);
    const result = await env.saveFilesAdapter.execute(ctxFor(config({ folder: "exports/weekly" }), { files }));
    expect(result.ok).toBe(true);
    expect(await env.project.listAll()).toEqual(["exports/weekly/Fine-tune script_ bert/dataset.csv", "exports/weekly/Fine-tune script_ bert/finetune.py"]);
    expect(await env.project.read("exports/weekly/Fine-tune script_ bert/finetune.py")).toBe("print('train')\n");
  });

  it("saves a trained model as a model file that reads back as the same artifact", async () => {
    const env = await freshEnv();
    const model = await addModel(env, "iris-net");
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { model }));
    expect(result.ok).toBe(true);
    expect(await env.project.listAll()).toEqual(["exports/iris-net.dlway-model.json"]);
    expect(JSON.parse((await env.project.read("exports/iris-net.dlway-model.json"))!)).toEqual(artifact("iris-net"));
  });

  it("saves an evaluation's metrics as readable JSON", async () => {
    const env = await freshEnv();
    const metrics = addMetrics(env);
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics }));
    expect(result.ok).toBe(true);
    const saved = JSON.parse((await env.project.read("exports/iris-net, test evaluation.metrics.json"))!);
    expect(saved).toMatchObject({ name: "iris-net, test evaluation", partition: "test", taskType: "classification", metrics: { accuracy: 0.9 } });
  });

  it("saves several things in one run", async () => {
    const env = await freshEnv();
    const model = await addModel(env, "iris-net");
    const metrics = addMetrics(env, "eval");
    const data = await addDataset(env);
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { data, model, metrics }));
    expect(result.ok).toBe(true);
    const files = await env.project.listAll();
    expect(files.map((f) => f.replace(/-v\d+/, "-vN"))).toEqual(["exports/eval.metrics.json", "exports/iris-net.dlway-model.json", "exports/reviews-vN.csv"]);
    expect(result.note).toContain("Saved 3 files to exports/");
  });

  it("gives two files that end up with the same name different names, whatever the setting", async () => {
    const env = await freshEnv();
    // "a:b.txt" can't be a file name, so it becomes "a_b.txt" — the same as the file beside it.
    const files = await addBundle(env, [{ name: "a:b.txt", text: "first" }, { name: "a_b.txt", text: "second" }], "Export");
    const result = await env.saveFilesAdapter.execute(ctxFor(config({ onExisting: "replace" }), { files }));
    expect(result.ok).toBe(true);
    expect(await env.project.listAll()).toEqual(["exports/Export/a_b (2).txt", "exports/Export/a_b.txt"]);
    expect(await env.project.read("exports/Export/a_b.txt")).toBe("first"); // neither overwrote the other
    expect(await env.project.read("exports/Export/a_b (2).txt")).toBe("second");
  });

  it("keeps a file that is already there, and numbers the new one, or replaces it when told to", async () => {
    const env = await freshEnv();
    const metrics = addMetrics(env, "eval");
    await env.project.put("exports/eval.metrics.json", "the person's own file");

    const kept = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics }));
    expect(kept.ok).toBe(true);
    expect(await env.project.read("exports/eval.metrics.json")).toBe("the person's own file");
    expect(await env.project.read("exports/eval.metrics (2).json")).toContain('"accuracy": 0.9');
    expect(kept.diagnostics).toEqual(["exports/eval.metrics (2).json (an existing file was kept)"]);

    const replaced = await env.saveFilesAdapter.execute(ctxFor(config({ onExisting: "replace" }), { metrics }));
    expect(replaced.ok).toBe(true);
    expect(await env.project.read("exports/eval.metrics.json")).toContain('"accuracy": 0.9');
    expect(replaced.diagnostics).toEqual(["exports/eval.metrics.json (replaced the existing file)"]);
    expect(replaced.note).toBe("Saved 1 file to exports/ in the project folder: eval.metrics.json. Overwrote 1 existing file.");
    expect(kept.note).not.toContain("Overwrote");
  });

  it("says why when there is no project folder, and writes nothing", async () => {
    const env = await freshEnv();
    env.folder.setProjectFolderAccessForTests(async () => ({ ok: false, reason: env.folder.NO_FOLDER_OPEN }));
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics: addMetrics(env) }));
    expect(result).toMatchObject({ ok: false, reason: env.folder.NO_FOLDER_OPEN });
    expect(await env.project.listAll()).toEqual([]);
  });

  it("writes nothing at all when one of the things can't be read, and names it", async () => {
    const env = await freshEnv();
    // An export whose file is no longer in browser storage.
    const gone = env.projectStore.upsertAsset(
      { type: "exportBundle", name: "Old export", status: "ready", module: "fineTune", inputs: [], metadata: { kind: "fineTuneScript", files: [{ name: "a.txt", hash: "0".repeat(64), size: 1, contentType: "text/plain" }] } },
      "proj-1",
    )!;
    const files: ArtifactReference = { kind: "FileSet", projectId: "proj-1", assetId: gone.id };
    const metrics = addMetrics(env);
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics, files }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("a.txt is missing from this browser's storage");
    expect(await env.project.listAll()).toEqual([]); // the metrics were not written either
  });

  it("stops at a failed write, says which files were already saved, and doesn't claim success", async () => {
    const env = await freshEnv();
    const first = addMetrics(env, "first");
    const model = await addModel(env, "second");
    // A model is written before metrics, so the metrics file is the one that fails.
    env.project.failures.set("first.metrics.json", "throw");
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics: first, model }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Could not save "first.metrics.json" to the project folder: The disk is full.');
    expect(result.reason).toContain("1 of 2 files were saved before it stopped: exports/second.dlway-model.json");
    expect(result.diagnostics).toEqual(["exports/second.dlway-model.json"]);
  });

  it("does not say a file was saved when it landed short", async () => {
    const env = await freshEnv();
    env.project.failures.set("cut.metrics.json", "short");
    const result = await env.saveFilesAdapter.execute(ctxFor(config(), { metrics: addMetrics(env, "cut") }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("was written incompletely");
  });

  it("refuses a folder that leaves the project folder, at run time as well as when checked", async () => {
    const env = await freshEnv();
    const metrics = addMetrics(env);
    for (const folder of ["../outside", ".git", "C:\\Users", ""]) {
      const result = await env.saveFilesAdapter.execute(ctxFor(config({ folder }), { metrics }));
      expect(result.ok).toBe(false);
      expect((await env.saveFilesAdapter.validate(config({ folder }))).ok).toBe(false);
    }
    expect(await env.project.listAll()).toEqual([]);
  });

  it("is only valid with something connected, and with sensible settings", async () => {
    const env = await freshEnv();
    expect((await env.saveFilesAdapter.validate(config(), { connectedInputPorts: [] })).issues[0].message).toContain("Connect something to save");
    expect((await env.saveFilesAdapter.validate(config(), { connectedInputPorts: ["metrics"] })).ok).toBe(true);
    expect((await env.saveFilesAdapter.validate({ ...config(), onExisting: "delete" as never })).ok).toBe(false);
    expect((await env.saveFilesAdapter.validate({ ...config(), dataFormat: "orc" as never })).ok).toBe(false); // ORC is not written
  });

  it("needs a query engine only to convert a dataset to CSV", async () => {
    const env = await freshEnv();
    const uses = env.saveFilesAdapter.usesEngine as (config: unknown) => boolean;
    expect(uses(config({ dataFormat: "csv" }))).toBe(true);
    expect(uses(config({ dataFormat: "original" }))).toBe(false);
  });
});
