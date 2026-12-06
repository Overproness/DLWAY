// The ONNX file a native run exported (docs/native-port/19 E): kept in the project's storage when the run is read back, only when it is the file run.json hashed, and found again from
// the run or from its model, so Deployment can build from the very file PyTorch made. Also what a deployed copy of that file is held to: the answers the run's own model gave.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDirectory } from "../helpers/fakeFolder";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { sha256 } from "@/lib/portable/hash";
import { readOnnxFile } from "@/lib/deploy/import/onnxReader";
import { tableModel } from "../deploy/onnxFiles";
import { NOW, decode, json, world } from "./runWorld";

const asDir = (fake: FakeDirectory) => fake as unknown as FileSystemDirectoryHandle;
const RUN = "dlway/runs/run_done";
const RUN_ASSET = "trainingRun_portable_run_done";
const MODEL_ASSET = "modelArtifact_portable_run_done";

beforeEach(() => {
  installLocalStorageShim();
  installOpfsShim();
});
afterEach(() => {
  uninstallLocalStorageShim();
  uninstallOpfsShim();
});

/** The world's run, with `model.onnx` written beside its weights and run.json saying so (as the runner's `--onnx` does). */
async function withOnnx(options: { bytes?: Uint8Array; hashOf?: Uint8Array; path?: string; write?: boolean } = {}) {
  const w = await world();
  // Two scores, one for each class the world's design names.
  const bytes = options.bytes ?? tableModel("softmax", 2);
  const path = options.path ?? `${RUN}/model.onnx`;
  if (options.write !== false) w.files.set(path, bytes);
  const record = JSON.parse(decode(w.files.get(`${RUN}/run.json`)!));
  record.artifacts.onnx = { path, sha256: `sha256:${await sha256(options.hashOf ?? bytes)}` };
  w.files.set(`${RUN}/run.json`, json(record));
  return { ...w, bytes };
}

async function env(files: Map<string, Uint8Array>) {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const store = await import("@/lib/project-store");
  await store.initProjectStore();
  store.setActiveProjectId("proj");
  const folderService = await import("@/lib/pipelines/portability/projectFolder");
  const imports = await import("@/lib/portable/importRuns");
  const native = await import("@/lib/deploy/native");
  const records = await import("@/lib/deploy/records");
  const folder = new FakeDirectory();
  for (const [path, bytes] of files) await folder.putBytes(path, bytes);
  folderService.setProjectFolderAccessForTests(async () => ({ ok: true, root: asDir(folder) }));
  const dataset = store.upsertAsset({ id: "ds_test", type: "dataset", name: "table", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj")!;
  store.upsertAsset({ id: "dsv_test", type: "datasetVersion", name: "table v1", status: "ready", module: "dataHub", inputs: [dataset.id], metadata: { datasetId: dataset.id, versionNumber: 1 } }, "proj");
  store.upsertAsset({ id: "mg_1", type: "modelGraph", name: "Net", status: "ready", module: "modelBuilder", inputs: [dataset.id], metadata: { graph: { nodes: [], connections: [], training: {} } } }, "proj");
  return { store, imports, native, records, folder };
}

describe("keeping the ONNX file a run exported", () => {
  it("keeps the file run.json hashed, notes it on the run's record, and gives the very bytes back", async () => {
    const w = await withOnnx();
    const { store, imports, records } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    const note = store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx as { fileName: string; hash: string; size: number; info: unknown };
    // The file does not say what its classes are called: the design the run was made from does.
    expect(note).toMatchObject({ fileName: "model.onnx", size: w.bytes.length, info: readOnnxFile(w.bytes), classNames: ["a", "b"] });
    expect(note.hash).toMatch(/^[0-9a-f]{64}$|^sha256-/);
    const back = await records.readOnnxFileBytes("proj", { fileName: note.fileName, hash: note.hash, size: note.size, info: note.info as never });
    expect(back).toEqual(w.bytes);
  });

  it("leaves a file that was changed after the run wrote it, one that is gone, and a path that leaves the run's folder", async () => {
    for (const options of [{ hashOf: tableModel("raw") }, { write: false }, { path: "dlway/datasets/model.onnx" }]) {
      const w = await withOnnx(options);
      const { store, imports } = await env(w.files);
      const result = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
      expect(result.ok, JSON.stringify(options)).toBe(true);
      // The run itself is imported all the same.
      expect(store.getAsset(RUN_ASSET, "proj"), JSON.stringify(options)).not.toBeNull();
      expect(store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx, JSON.stringify(options)).toBeUndefined();
    }
  });

  it("names no classes when the file gives a score for a different number of them", async () => {
    const w = await withOnnx({ bytes: tableModel("softmax", 3) });
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    const note = store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx as Record<string, unknown>;
    expect(note.size).toBe(w.bytes.length);
    expect(note.classNames).toBeUndefined();
  });

  it("takes the class names from the data version when the design was exported again after the run", async () => {
    const w = await withOnnx();
    // The design in the folder is no longer the one the run hashed; the data the run read is.
    const index = JSON.parse(decode(w.files.get("dlway.json")!));
    index.designs[0].irHash = `sha256:${"0".repeat(64)}`;
    w.files.set("dlway.json", json(index));
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    const manifest = JSON.parse(decode(w.files.get(index.datasets[0].versions[0].path + "/manifest.json")!));
    expect(manifest.classes).toEqual(["a", "b"]);
    expect((store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx as { classNames?: string[] }).classNames).toEqual(["a", "b"]);
  });

  it("notes a file that cannot be used, so the folder is not read for it again at every look", async () => {
    const w = await withOnnx({ hashOf: tableModel("raw") });
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset(RUN_ASSET, "proj")!.metadata).toMatchObject({ portableOnnxUnusable: true });
    const before = store.getAsset(RUN_ASSET, "proj")!.version;
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset(RUN_ASSET, "proj")!.version).toBe(before);
  });

  it("keeps the file of a run that was imported before files were kept, at the next look at the folder", async () => {
    // The run as an earlier Studio imported it: its record has no file noted (here, run.json said the run wrote none yet).
    const w = await world();
    const { store, imports, folder } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx).toBeUndefined();
    // The file and its line in run.json are in the folder at the next look.
    const bytes = tableModel("softmax", 2);
    const record = JSON.parse(decode(w.files.get(`${RUN}/run.json`)!));
    record.artifacts.onnx = { path: `${RUN}/model.onnx`, sha256: `sha256:${await sha256(bytes)}` };
    await folder.putBytes(`${RUN}/model.onnx`, bytes);
    await folder.putBytes(`${RUN}/run.json`, json(record));
    const again = await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(again).toMatchObject({ ok: true, known: 1 });
    expect(store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx).toMatchObject({ fileName: "model.onnx", size: bytes.length, classNames: ["a", "b"] });
  });

  it("keeps nothing for a run that wrote no ONNX file", async () => {
    const w = await world();
    const { store, imports } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    expect(store.getAsset(RUN_ASSET, "proj")!.metadata.portableOnnx).toBeUndefined();
  });
});

describe("finding what a run exported", () => {
  it("lists the native runs that have a file, newest first, and finds the file from the model of the run", async () => {
    const w = await withOnnx();
    const { store, imports, native } = await env(w.files);
    await imports.checkForNewRuns("proj", { prompt: false, now: NOW });
    // The world's run was made by the browser: only a native run's file is offered as "exported by PyTorch".
    expect(native.runsWithOnnx("proj")).toEqual([]);
    const run = store.getAsset(RUN_ASSET, "proj")!;
    store.upsertAsset({ ...run, metadata: { runtime: "native-pytorch" } }, "proj");
    const [found] = native.runsWithOnnx("proj");
    expect(found).toMatchObject({ runAssetId: RUN_ASSET, runName: "net-model, training", fileName: "model.onnx", size: w.bytes.length, classNames: ["a", "b"] });
    expect(native.onnxOfModel("proj", MODEL_ASSET)?.runAssetId).toBe(RUN_ASSET);
    expect(native.onnxOfModel("proj", "modelArtifact_other")).toBeNull();
    // A record that is not a file note is ignored.
    store.upsertAsset({ ...store.getAsset(RUN_ASSET, "proj")!, metadata: { portableOnnx: { hash: 3 } } }, "proj");
    expect(native.runsWithOnnx("proj")).toEqual([]);
  });
});

describe("what a deployed copy is held to", () => {
  const samples = { shape: [4], inputs: [[0, 1, 2, 3]], outputs: [[0.2, 0.3, 0.5]] };

  it("is the answers the run's own model gave, read from the run's record", async () => {
    const { native } = await env(new Map());
    expect(native.recordedAnswersFrom(null)).toBeNull();
    expect(native.recordedAnswersFrom({ runtime: "native-pytorch" })).toBeNull();
    expect(native.recordedAnswersFrom({ runtime: "native-pytorch", nativeSamples: { shape: [4], inputs: [], outputs: [] } })).toBeNull();
    expect(native.recordedAnswersFrom({ runtime: "native-pytorch", nativeSamples: { shape: [4], inputs: [[1]], outputs: [] } })).toBeNull();
    const full = native.recordedAnswersFrom({ runtime: "native-pytorch", nativeSamples: samples })!;
    expect(full).toMatchObject({ ...samples, runtime: "native-pytorch", blocking: true, tolerance: { abs: 2e-3, rel: 1e-2 } });
  });

  it("is only reported, with a wider tolerance, when the weights are cut to fewer bits", async () => {
    const { native } = await env(new Map());
    const cut = native.recordedAnswersFrom({ runtime: "native-pytorch", nativeSamples: samples }, "uint8")!;
    expect(cut).toMatchObject({ blocking: false, tolerance: { abs: 5e-2, rel: 5e-2 } });
  });
});
