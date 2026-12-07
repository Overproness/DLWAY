// The Web Studio's side of reading runs back: a project folder with a run in it, the project store and the browser's model store. The run becomes a
// `trainingRun` and a `modelArtifact` that the model pickers, Compare, Explain, Evaluate and Deployment already read; looking again changes nothing.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import type { ModelGraph } from "@/components/studio/builder/types";
import { NOW, decode, graph, json, world } from "./runWorld";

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
    expect(result.imported).toEqual([{ runId: "run_done", name: "net-model", hasModel: true, note: null, status: "completed", scoring: { ok: true, message: expect.stringMatching(/^Scored on /) } }]);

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

  it("imports a run of a design with a layer the browser has no TF.js layer for as a record with no model, and says only its ONNX file can be deployed", async () => {
    // The run's design has a Mish layer between its two Dense layers: it has no weights, so the model the browser trained and the one PyTorch would are the same size, but there is no TF.js layer for it.
    const withMish: ModelGraph = {
      nodes: [...graph.nodes, { id: "m", type: "mish", x: 0, y: 0, config: getDefaultConfig("mish") }],
      connections: [...graph.connections.filter((c) => c.id !== "c1"), { id: "c1a", fromNode: "n1", fromPort: 0, toNode: "m", toPort: 0 }, { id: "c1b", fromNode: "m", fromPort: 0, toNode: "n2", toPort: 0 }],
    };
    const w = await world({ exported: withMish });
    const { store, imports, history } = await env(w.files);
    const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    if (!result.ok) throw new Error(result.reason);
    expect(result.imported[0]).toMatchObject({ runId: "run_done", hasModel: false, note: expect.stringContaining("Trains on PyTorch; deploys as ONNX.") });
    expect(result.imported[0].note).not.toMatch(/\.$/);
    expect(store.getAsset("trainingRun_portable_run_done", "proj")!.metadata).toMatchObject({ importState: "record", onnxOnly: true });
    expect(history.listTrainingRuns("proj")[0]).toMatchObject({ modelPath: null, onnxOnly: true, modelNote: expect.stringContaining("no TF.js model") });
    expect(store.getProjectAssets("proj").filter((a) => a.type === "modelArtifact")).toEqual([]);
  });

  it("keeps the runner's score on the test rows", async () => {
    const w = await world();
    const path = "dlway/runs/run_done/run.json";
    const record = JSON.parse(decode(w.files.get(path)!));
    w.files.set(path, json({ ...record, metrics: { ...record.metrics, testLoss: 0.25, testAccuracy: 0.875 } }));
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset("trainingRun_portable_run_done", "proj")!.metadata.metrics).toMatchObject({ testLoss: 0.25, testAccuracy: 0.875 });
  });

  it("scores the imported model on the folder's own rows and split, so Compare lists it, and the numbers are the model's own", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    const evaluations = store.getProjectAssets("proj").filter((a) => a.type === "evaluationRun");
    expect(evaluations.length, "train and validation at least").toBeGreaterThanOrEqual(2);

    // The rows and the split as the folder holds them, read here independently of the code under test.
    const { parquetReadObjects } = await import("hyparquet");
    const bytes = w.files.get("dlway/datasets/table/v1/data.parquet")!;
    const rows = (await parquetReadObjects({ file: { byteLength: bytes.byteLength, slice: (a: number, b?: number) => bytes.buffer.slice(bytes.byteOffset + a, bytes.byteOffset + (b ?? bytes.byteLength)) as ArrayBuffer } })) as Record<string, unknown>[];
    const tf = await import("@tensorflow/tfjs");
    const { deserializeModelArtifact } = await import("@/lib/ml/modelArtifact");
    const model = await deserializeModelArtifact(w.artifact);
    const classes = ["a", "b"];
    const names: Record<string, string> = { train: "train", validation: "val", test: "test" };
    for (const part of ["train", "val", "test"]) {
      const mine = rows.filter((r) => names[String(r.__split)] === part);
      const asset = evaluations.find((a) => a.metadata.partition === part);
      if (mine.length === 0) {
        expect(asset, `no ${part} rows, so no ${part} evaluation`).toBeUndefined();
        continue;
      }
      expect(asset, `${part} evaluation`).toBeDefined();
      const out = (model.predict(tf.tensor2d(mine.map((r) => [r.f0, r.f1, r.f2] as number[]))) as import("@tensorflow/tfjs").Tensor).arraySync() as number[][];
      const correct = mine.filter((r, i) => classes[out[i].indexOf(Math.max(...out[i]))] === r.label).length;
      expect(asset!.metadata).toMatchObject({ source: "modelBuilder", partition: part, taskType: "classification", targetColumn: "label", modelAssetId: "modelArtifact_portable_run_done", partitionBasis: "split column", rows: { scored: mine.length } });
      expect((asset!.metadata.metrics as { accuracy: number }).accuracy).toBeCloseTo(correct / mine.length, 12);
      expect(asset!.inputs).toContain("modelArtifact_portable_run_done");
    }

    // Compare builds its tables from exactly these records, and lists the imported model among the others, by name.
    const { buildModelTables } = await import("@/lib/ml/modelResults");
    const tables = buildModelTables(store.getAssetsByType("evaluationRun", "proj"), store.getAssetsByType("modelArtifact", "proj"));
    expect([...new Set(tables.results.map((r) => r.model))]).toEqual(["net-model"]);
    const validation = evaluations.find((a) => a.metadata.partition === "val")!;
    expect(tables.results.find((r) => r.split === "validation" && r.class === "all" && r.metric === "Accuracy")?.value).toBe((validation.metadata.metrics as { accuracy: number }).accuracy);
  });

  it("leaves an import unscored, with the reason, when the data cannot be read: the run stays imported", async () => {
    const w = await world();
    const bytes = w.files.get("dlway/datasets/table/v1/data.parquet")!;
    w.files.set("dlway/datasets/table/v1/data.parquet", bytes.map((b, i) => (i === 20 ? b ^ 1 : b)));
    const { store, imports } = await env(w.files);
    const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    if (!result.ok) throw new Error(result.reason);
    expect(result.imported[0]).toMatchObject({ hasModel: true, scoring: { ok: false, message: expect.stringContaining("changed or damaged") } });
    expect(store.getProjectAssets("proj").filter((a) => a.type === "evaluationRun")).toEqual([]);
    expect(store.getAsset("modelArtifact_portable_run_done", "proj")).not.toBeNull();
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

describe("removing a run that came from the folder", () => {
  it("removes its record, its model and its scores, and looking again does not bring it back", async () => {
    const w = await world();
    const { store, imports, folders, models } = await env(w.files);
    const { removeFolderRun } = await import("@/lib/portable/removeRun");
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getProjectAssets("proj").filter((a) => a.type === "evaluationRun").length).toBeGreaterThan(0);

    expect(await removeFolderRun("proj", "trainingRun_portable_run_done")).toBe(true);
    expect(store.getAsset("trainingRun_portable_run_done", "proj")).toBeNull();
    expect(store.getAsset("modelArtifact_portable_run_done", "proj")).toBeNull();
    expect(store.getProjectAssets("proj").filter((a) => a.type === "evaluationRun")).toEqual([]);
    expect(models.listBrowserModels("proj")).toEqual([]);

    const again = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(again).toMatchObject({ ok: true, imported: [], known: 0, dismissed: 1 });
    expect(folders.getRunFolders("proj").dismissed).toBe(1);
    expect(store.getProjectAssets("proj").filter((a) => a.type === "trainingRun")).toEqual([]);
  });

  it("brings the runs back when asked: they are imported and scored again", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    const { removeFolderRun } = await import("@/lib/portable/removeRun");
    const { undismissRuns, dismissedRunIds } = await import("@/lib/portable/dismissed");
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    await removeFolderRun("proj", "trainingRun_portable_run_done");
    expect([...dismissedRunIds("proj")]).toEqual(["run_done"]);
    expect(undismissRuns("proj")).toBe(1);
    expect(dismissedRunIds("proj").size).toBe(0);
    const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(result).toMatchObject({ ok: true, dismissed: 0, imported: [{ runId: "run_done", hasModel: true, scoring: { ok: true } }] });
    expect(store.getAsset("modelArtifact_portable_run_done", "proj")).not.toBeNull();
  });

  it("remembers a run removed any other way too (the Storage view's delete), including a record kept before runs had an id", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    const { dismissedRunIds } = await import("@/lib/portable/dismissed");
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.removeAsset("trainingRun_portable_run_done", "proj")).toBe(true);
    expect([...dismissedRunIds("proj")]).toEqual(["run_done"]);

    const old = store.upsertAsset({ type: "trainingRun", name: "old, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train", portableRunPath: "dlway/runs/run_older" } }, "proj")!;
    store.removeAsset(old.id, "proj");
    expect([...dismissedRunIds("proj")].sort()).toEqual(["run_done", "run_older"]);
  });

  it("leaves a run that was not read from a folder alone", async () => {
    const { store } = await env();
    const { removeFolderRun } = await import("@/lib/portable/removeRun");
    const { dismissedRunIds } = await import("@/lib/portable/dismissed");
    const mine = store.upsertAsset({ type: "trainingRun", name: "mine, training", status: "ready", module: "modelBuilder", inputs: [], metadata: { kind: "train" } }, "proj")!;
    expect(await removeFolderRun("proj", mine.id)).toBe(false);
    expect(store.getAsset(mine.id, "proj")).not.toBeNull();
    store.removeAsset(mine.id, "proj");
    expect(dismissedRunIds("proj").size).toBe(0);
  });
});
