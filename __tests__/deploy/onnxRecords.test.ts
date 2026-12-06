// What a deployment remembers about how its model runs and how its weights are stored, and the deployment of an ONNX file that was brought in: the file kept once in the project's blob
// store, found again by its hash, its builds kept as releases like any other deployment's, and the file given back when the deployment is removed.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { readOnnxFile } from "@/lib/deploy/import/onnxReader";
import { tableModel } from "./onnxFiles";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const records = await import("@/lib/deploy/records");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, records };
}

describe("how a deployment's model runs and how its weights are stored", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("starts on TensorFlow.js in the browser, ONNX Runtime in Python where it can, and 32-bit weights", async () => {
    const { records, projectStore } = await freshEnv();
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "m", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const made = records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    expect(made.format).toEqual({ web: "tfjs", python: "auto", weights: "float32", webgpu: false });
  });

  it("keeps what is chosen, a part at a time, read back whole", async () => {
    const { records, projectStore } = await freshEnv();
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "m", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const id = records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!.asset.id;
    expect(records.saveSettings("proj-1", id, { format: { web: "onnx" } })).toBe(true);
    expect(records.getDeployment("proj-1", id)!.format).toEqual({ web: "onnx", python: "auto", weights: "float32", webgpu: false });
    records.saveSettings("proj-1", id, { format: { weights: "uint8", python: "keras" } });
    expect(records.getDeployment("proj-1", id)!.format).toEqual({ web: "onnx", python: "keras", weights: "uint8", webgpu: false });
    records.saveSettings("proj-1", id, { format: { webgpu: true } });
    expect(records.getDeployment("proj-1", id)!.format).toEqual({ web: "onnx", python: "keras", weights: "uint8", webgpu: true });
    // Other settings do not undo it.
    records.saveSettings("proj-1", id, { targets: ["webApp", "gradio"] });
    expect(records.getDeployment("proj-1", id)!.format.weights).toBe("uint8");
  });

  it("reads what it is given as nothing it does not know: an unknown choice is the default", async () => {
    const { records } = await freshEnv();
    expect(records.readFormat({ web: "pickle", python: 3, weights: "float64" })).toEqual(records.DEFAULT_FORMAT);
    expect(records.readFormat(null)).toEqual(records.DEFAULT_FORMAT);
    expect(records.readFormat({ web: "onnx", weights: "float16" })).toEqual({ web: "onnx", python: "auto", weights: "float16", webgpu: false });
  });
});

describe("the deployment of an ONNX file brought in", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is made once for a file, holds the file and what was read of it and no model, and is found by the file's hash", async () => {
    const { records } = await freshEnv();
    const bytes = tableModel("softmax");
    const info = readOnnxFile(bytes);
    const first = (await records.ensureOnnxDeployment("proj-1", { fileName: "scores.onnx", bytes, info }))!;
    expect(first).toMatchObject({ name: "scores", modelAssetId: "", modelName: "scores.onnx", releases: [] });
    expect(first.onnx).toMatchObject({ fileName: "scores.onnx", size: bytes.length, info: { producer: "sklearn-onnx", opset: 17 } });
    expect(first.onnx!.hash).toMatch(/^[0-9a-f]{64}$|^sha256-/);
    expect(first.asset).toMatchObject({ type: "deploymentConfig", module: "deployment", status: "draft", inputs: [] });
    // The same bytes under another name are the same deployment.
    const again = (await records.ensureOnnxDeployment("proj-1", { fileName: "renamed.onnx", bytes, info }))!;
    expect(again.asset.id).toBe(first.asset.id);
    expect(records.listDeployments("proj-1")).toHaveLength(1);
    expect(records.findOnnxDeployment("proj-1", first.onnx!.hash)?.asset.id).toBe(first.asset.id);
    expect(records.findOnnxDeployment("proj-1", "nothing")).toBeNull();
    // Another file is another deployment.
    const other = (await records.ensureOnnxDeployment("proj-1", { fileName: "raw.onnx", bytes: tableModel("raw"), info: readOnnxFile(tableModel("raw")) }))!;
    expect(other.asset.id).not.toBe(first.asset.id);
    expect(records.listDeployments("proj-1")).toHaveLength(2);
  });

  it("gives the file back as it was kept, and gives its reference back when the deployment is removed", async () => {
    const { records } = await freshEnv();
    const bytes = tableModel("softmax");
    const made = (await records.ensureOnnxDeployment("proj-1", { fileName: "scores.onnx", bytes, info: readOnnxFile(bytes) }))!;
    const back = await records.readOnnxFileBytes("proj-1", made.onnx!);
    expect(back).toEqual(bytes);
    expect(await records.removeDeployment("proj-1", made.asset.id)).toBe(true);
    expect(records.listDeployments("proj-1")).toHaveLength(0);
  });

  it("remembers the native run that exported the file, and takes the run on for a file that was brought in by hand first", async () => {
    const { records } = await freshEnv();
    const bytes = tableModel("softmax");
    const info = readOnnxFile(bytes);
    const byHand = (await records.ensureOnnxDeployment("proj-1", { fileName: "scores.onnx", bytes, info }))!;
    expect(byHand.onnx!.runAssetId).toBeUndefined();
    // The run's own copy of the very same file: one deployment, now held to the run's answers.
    const fromRun = (await records.ensureOnnxDeployment("proj-1", { fileName: "model.onnx", bytes, info, name: "net, run", runAssetId: "trainingRun_portable_run_1" }))!;
    expect(fromRun.asset.id).toBe(byHand.asset.id);
    expect(fromRun.onnx!.runAssetId).toBe("trainingRun_portable_run_1");
    expect(records.getDeployment("proj-1", byHand.asset.id)!.onnx!.runAssetId).toBe("trainingRun_portable_run_1");
    expect(records.listDeployments("proj-1")).toHaveLength(1);
    // A file the run made first keeps the run it came from, and a second run with the same bytes does not take it over.
    const other = tableModel("raw");
    const first = (await records.ensureOnnxDeployment("proj-1", { fileName: "model.onnx", bytes: other, info: readOnnxFile(other), runAssetId: "trainingRun_a", corrections: { classNames: ["x", "y", "z"] } }))!;
    expect(first.onnx!.runAssetId).toBe("trainingRun_a");
    expect(first.corrections).toMatchObject({ classNames: ["x", "y", "z"] });
    const second = (await records.ensureOnnxDeployment("proj-1", { fileName: "model.onnx", bytes: other, info: readOnnxFile(other), runAssetId: "trainingRun_b" }))!;
    expect(second.asset.id).toBe(first.asset.id);
    expect(second.onnx!.runAssetId).toBe("trainingRun_a");
  });

  it("is not a trained model's deployment and not a Hugging Face one", async () => {
    const { records } = await freshEnv();
    const bytes = tableModel("sigmoid");
    const made = (await records.ensureOnnxDeployment("proj-1", { fileName: "scores.onnx", bytes, info: readOnnxFile(bytes) }))!;
    expect(made.hub).toBeUndefined();
    expect(records.findDeploymentForModel("proj-1", "")).toBeNull();
    expect(made.format).toEqual(records.DEFAULT_FORMAT);
  });
});
