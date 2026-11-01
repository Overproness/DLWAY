// The Web Studio's side of reading runs back: a project folder with a run in it, the project store and the browser's model store. The run becomes a
// `trainingRun` and a `modelArtifact` that the model pickers, Compare, Explain, Evaluate and Deployment already read; looking again changes nothing.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { NOW, decode, json, world } from "./runWorld";

const asDir = (fake: FakeDirectory) => fake as unknown as FileSystemDirectoryHandle;

beforeEach(() => {
  installLocalStorageShim();
  installOpfsShim();
});
afterEach(() => {
  uninstallLocalStorageShim();
  uninstallOpfsShim();
});

async function env(files?: Map<string, Uint8Array>) {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const store = await import("@/lib/project-store");
  await store.initProjectStore();
  store.setActiveProjectId("proj");
  const folderService = await import("@/lib/pipelines/portability/projectFolder");
  const imports = await import("@/lib/portable/importRuns");
  const folders = await import("@/lib/portable/runFolders");
  const models = await import("@/lib/ml/browserModels");
  const history = await import("@/lib/ml/runHistory");
  const folder = new FakeDirectory();
  for (const [path, bytes] of files ?? []) await folder.putBytes(path, bytes);
  folderService.setProjectFolderAccessForTests(async () => ({ ok: true, root: asDir(folder) }));
  // What the Web Studio holds of the design and dataset the folder was exported from.
  const dataset = store.upsertAsset({ id: "ds_test", type: "dataset", name: "table", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj")!;
  const version = store.upsertAsset({ id: "dsv_test", type: "datasetVersion", name: "table v1", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 1 } }, "proj")!;
  const design = store.upsertAsset({ id: "mg_1", type: "modelGraph", name: "Net", status: "ready", module: "modelBuilder", inputs: [dataset.id], metadata: { graph: { nodes: [], connections: [], training: {} } } }, "proj")!;
  return { store, imports, folders, models, history, folder, folderService, dataset, version, design };
}

describe("looking at a project folder for runs", () => {
  it("imports a finished run as a training record and a model, linked to its design and dataset", async () => {
    const w = await world();
    const { store, imports, models, history, dataset, version, design } = await env(w.files);
    const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(result).toMatchObject({ ok: true, known: 0 });
    if (!result.ok) return;
    expect(result.imported).toEqual([{ runId: "run_done", name: "net-model", hasModel: true, note: null, status: "completed" }]);

    const run = store.getAsset("trainingRun_portable_run_done", "proj")!;
    expect(run).toMatchObject({ type: "trainingRun", module: "modelBuilder", status: "ready", name: "net-model, training" });
    expect(run.inputs).toEqual([design.id, dataset.id, version.id]);
    expect(run.metadata).toMatchObject({
      kind: "train", modelGraphId: "mg_1", dataVersionId: "dsv_test", datasetVersionNumber: 1, runtime: "browser-tfjs", portableRunId: "run_done", portableRunPath: "dlway/runs/run_done",
      importState: "model", epochsCompleted: 3, totalEpochs: 3, modelPath: "browser:modelArtifact_portable_run_done", location: "browser",
    });
    expect(run.metadata.history).toHaveLength(3);

    const model = store.getAsset("modelArtifact_portable_run_done", "proj")!;
    expect(model).toMatchObject({ type: "modelArtifact", name: "net-model", inputs: ["trainingRun_portable_run_done"] });
    expect(model.metadata).toMatchObject({ storage: "browser", source: "run", targetColumn: "label", trainingRunId: "trainingRun_portable_run_done", modelGraphId: "mg_1", datasetAssetId: dataset.id, taskType: "classification" });
    // Every picker reads it from the browser's model store like any other model.
    expect(models.listBrowserModels("proj").map((m) => m.path)).toEqual(["browser:modelArtifact_portable_run_done"]);
    const artifact = await models.readBrowserModelArtifact("proj", "browser:modelArtifact_portable_run_done");
    expect(artifact).toMatchObject({ modelName: "net-model", classNames: ["a", "b"], featureNames: ["f0", "f1", "f2"] });

    // And the Runs tab's reader sees it as a run with a model.
    const [summary] = history.listTrainingRuns("proj");
    expect(summary).toMatchObject({ id: "trainingRun_portable_run_done", modelPath: "browser:modelArtifact_portable_run_done", epochsCompleted: 3, designName: "Net", datasetName: "table", datasetVersionNumber: 1, hasDesignSnapshot: true });
  });

  it("does nothing the second time, and does not read the run again", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    const before = store.getProjectAssets("proj").map((a) => [a.id, a.version]).sort();
    const again = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(again).toMatchObject({ ok: true, imported: [], known: 1 });
    expect(store.getProjectAssets("proj").map((a) => [a.id, a.version]).sort()).toEqual(before);
  });

  it("knows a browser run that was kept in the folder by its record, and does not import it again", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    store.upsertAsset({ type: "trainingRun", name: "mine, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", runtime: "browser-tfjs", portableRunPath: "dlway/runs/run_done" } }, "proj");
    expect(await imports.checkForNewRuns("proj", { prompt: false, now: NOW })).toMatchObject({ ok: true, imported: [], known: 1 });
    expect(store.getProjectAssets("proj").filter((a) => a.type === "trainingRun")).toHaveLength(1);
  });

  it("keeps the record of a run whose weights are damaged, says why it has no model, and does not retry", async () => {
    const w = await world();
    const bytes = w.files.get("dlway/runs/run_done/weights.safetensors")!;
    w.files.set("dlway/runs/run_done/weights.safetensors", bytes.map((b, i) => (i === bytes.length - 1 ? b ^ 1 : b)));
    const { store, imports, models } = await env(w.files);
    const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    if (!result.ok) throw new Error(result.reason);
    expect(result.imported[0]).toMatchObject({ hasModel: false, note: expect.stringContaining("changed or damaged") });
    const run = store.getAsset("trainingRun_portable_run_done", "proj")!;
    expect(run.metadata).toMatchObject({ importState: "record", modelNote: expect.stringContaining("changed or damaged") });
    expect(run.metadata.modelPath).toBeUndefined();
    expect(models.listBrowserModels("proj")).toEqual([]);
    expect(await imports.checkForNewRuns("proj", { prompt: false, now: NOW })).toMatchObject({ imported: [], known: 1 });
  });

  it("records a failed run as failed", async () => {
    const w = await world();
    const record = JSON.parse(decode(w.files.get("dlway/runs/run_done/run.json")!));
    Object.assign(record, { status: "failed", error: { code: "OUT_OF_MEMORY", message: "CUDA out of memory" } });
    record.artifacts.weights = null;
    w.files.set("dlway/runs/run_done/run.json", json(record));
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset("trainingRun_portable_run_done", "proj")).toMatchObject({ status: "failed", metadata: { runStatus: "failed", runError: { code: "OUT_OF_MEMORY" } } });
  });

  it("reports the runs that are not finished, for the Runs tab to show", async () => {
    const w = await world();
    w.files.set("dlway/runs/run_going/events.jsonl", new TextEncoder().encode('{"kind":"epoch","t":1,"epoch":2,"totalEpochs":6,"loss":0.5}\n'));
    const { imports, folders } = await env(w.files);
    const soon = await imports.checkForNewRuns("proj", { prompt: false });
    if (!soon.ok) throw new Error(soon.reason);
    expect(soon.waiting.map((r) => [r.id, r.state]).sort()).toEqual([["run_going", "running"], ["run_prepared", "prepared"]]);
    expect(folders.getRunFolders("proj")).toMatchObject({ checking: false, message: null, waiting: soon.waiting });

    // Ten minutes later nobody has written to it.
    const later = await imports.checkForNewRuns("proj", { prompt: false, now: Date.now() + 10 * 60_000 });
    if (!later.ok) throw new Error(later.reason);
    expect(later.waiting.find((r) => r.id === "run_going")).toMatchObject({ state: "incomplete", progress: { epoch: 2, totalEpochs: 6 } });
  });

  it("says nothing when the project has no folder or no portable project in it, and something when dlway.json is broken", async () => {
    const { imports, folders, folderService } = await env();
    expect(await imports.checkForNewRuns("proj", { prompt: false })).toMatchObject({ ok: false, quiet: true, reason: expect.stringContaining("no dlway.json") });

    folderService.setProjectFolderAccessForTests(async () => ({ ok: false, reason: "No project folder is connected." }));
    expect(await imports.checkForNewRuns("proj", { prompt: false })).toMatchObject({ ok: false, quiet: true, reason: "No project folder is connected." });

    const broken = new FakeDirectory();
    await broken.put("dlway.json", "{oops");
    folderService.setProjectFolderAccessForTests(async () => ({ ok: true, root: asDir(broken) }));
    expect(await imports.checkForNewRuns("proj", { prompt: false })).toMatchObject({ ok: false, quiet: false, reason: expect.stringContaining("not valid JSON") });
    expect(folders.getRunFolders("proj").message).toContain("not valid JSON");
  });

  it("looks once when asked twice at the same time", async () => {
    const w = await world();
    const { imports, store } = await env(w.files);
    const [a, b] = await Promise.all([imports.checkForNewRuns("proj", { prompt: false, now: NOW }), imports.checkForNewRuns("proj", { prompt: false, now: NOW })]);
    expect(a).toBe(b);
    expect(store.getProjectAssets("proj").filter((x) => x.type === "modelArtifact")).toHaveLength(1);
  });
});
