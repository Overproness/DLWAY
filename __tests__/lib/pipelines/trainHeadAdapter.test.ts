// ml.trainHead: the step that trains a classifier on text (or pictures) through a pretrained encoder. A stand-in encoder (vectors that separate the classes) and TensorFlow.js on the CPU train
// the head for real, on the real DuckDB-WASM engine and the real stores; what is checked is what the step does with a dataset version: the rows it uses (the data's own train / val column, or a
// hold-out), what it refuses and says, what it records, and that the model it makes carries the encoder and the column it reads, which is what Evaluate, Batch predict and Deployment need.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { wasmEngine } from "../../helpers/duckdbWasmNodeEngine";
import { tfScriptWorkerFactory } from "../../helpers/tfNodeWorker";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import { clearEncoderCaches, type EncoderRuntime, type RuntimeFactory } from "../../../lib/ml/encoders";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { TrainHeadAdapterConfig } from "../../../lib/pipelines/adapters/trainHeadAdapter";
import { encoderInputColumn } from "../../../lib/ml/modelHeads";

let engine: EngineHandle;

/** Four numbers per text: a strong sign for each of "good" and "bad", and a little noise from the letters, so the classes separate but no two vectors are the same. */
function fakeEncoder(options: { fail?: string } = {}): RuntimeFactory {
  const vectorOf = (text: string): number[] => {
    const sum = [...text].reduce((total, ch) => total + ch.charCodeAt(0), 0);
    const raw = [/great|good|love/.test(text) ? 1 : 0, /awful|bad|hate/.test(text) ? 1 : 0, /okay|fine/.test(text) ? 1 : 0, 0].map((v, i) => v + ((sum * (i + 3)) % 17) / 170);
    const length = Math.hypot(...raw);
    return raw.map((v) => v / length);
  };
  return async () => {
    if (options.fail) throw new Error(options.fail);
    const runtime: EncoderRuntime = { async run(inputs) { return { data: inputs.flatMap((input) => vectorOf(String(input))), dims: [inputs.length, 4] }; }, probe: async () => "probe" };
    return runtime;
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const { trainHeadAdapter } = await import("../../../lib/pipelines/adapters/trainHeadAdapter");
  const { loadModelArtifact } = await import("../../../lib/ml/modelArtifactStore");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, trainHeadAdapter, loadModelArtifact };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

async function addDataset(env: Env, csv: string, name = "reviews"): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name, kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
  const rows = csv.trim().split("\n").length - 1;
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, { createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: rows, columnCount: csv.split("\n")[0].split(",").length } });
  return { kind: "Dataset", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

/** `n` reviews each of two classes, with a split column when asked. */
function reviews(n: number, withSplit: boolean): string {
  const lines = [withSplit ? "review,sentiment,split" : "review,sentiment"];
  for (let i = 0; i < n; i++) {
    const split = i % 5 === 0 ? "val" : "train";
    lines.push(`great thing number ${i},good${withSplit ? `,${split}` : ""}`);
    lines.push(`awful thing number ${i},bad${withSplit ? `,${split}` : ""}`);
  }
  return `${lines.join("\n")}\n`;
}

const config = (extra: Partial<TrainHeadAdapterConfig> = {}): TrainHeadAdapterConfig => ({ projectId: "proj-1", encoderModelId: "test/fake-encoder", encoderKind: "text", inputColumn: "review", labelColumn: "sentiment", epochs: 25, ...extra });
const ctxFor = (c: TrainHeadAdapterConfig, data: ArtifactReference, services: Record<string, unknown> = {}): ExecuteContext<TrainHeadAdapterConfig> => ({
  projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config: c, inputs: { data },
  runtimeServices: { engine, tfjsWorkerFactory: tfScriptWorkerFactory(), encoderRuntimeFactory: fakeEncoder(), ...services },
});

describe("ml.trainHead", () => {
  beforeEach(async () => {
    installLocalStorageShim();
    installOpfsShim();
    engine = await wasmEngine();
  });
  afterEach(async () => {
    clearEncoderCaches();
    await engine.close();
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("trains on the data's own train / val rows, and makes a model that names its encoder, its column and its classes", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, reviews(40, true));
    const result = await env.trainHeadAdapter.execute(ctxFor(config(), data));
    expect(result.reason).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.diagnostics[0]).toMatch(/Trained "sentiment from review" on test\/fake-encoder for \d+ epoch\(s\): 64 train row\(s\), 16 validation row\(s\), 2 classes; on the validation rows 100\.0% right, against 50\.0% for always guessing/);

    const model = result.outputs.model;
    expect(model).toMatchObject({ kind: "ModelArtifact", producedByOperationId: "ml.trainHead", label: "text model on test/fake-encoder" });
    const asset = env.projectStore.getAsset(model.assetId!, "proj-1")!;
    expect(asset.metadata).toMatchObject({ targetColumn: "sentiment", inputColumn: "review", taskType: "classification", classNames: ["bad", "good"], method: "head", encoder: { kind: "text", modelId: "test/fake-encoder", dimension: 4 } });
    const artifact = (await env.loadModelArtifact("proj-1", asset.metadata.hash as string))!;
    expect(artifact.encoder).toMatchObject({ modelId: "test/fake-encoder", dimension: 4 });
    expect(artifact.classNames).toEqual(["bad", "good"]);
    // what Evaluate and Batch predict need to read the column this model reads
    expect(encoderInputColumn(artifact.encoder!, asset.metadata)).toBe("review");

    const run = env.projectStore.getAssetsByType("trainingRun", "proj-1")[0];
    expect(run.metadata).toMatchObject({ source: "pipeline", method: "head", pipelineRunId: "run-1", nodeId: "node-1", inputColumn: "review", rows: { train: 64, val: 16, split: "given" } });
    expect(run.inputs).toContain(data.versionId);
    expect(asset.inputs).toContain(run.id);
  }, 60_000);

  it("holds rows out at random from every class when the data has no split column", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, reviews(30, false));
    const result = await env.trainHeadAdapter.execute(ctxFor(config(), data));
    expect(result.ok).toBe(true);
    const run = env.projectStore.getAssetsByType("trainingRun", "proj-1")[0];
    expect(run.metadata.rows).toMatchObject({ split: "held-out" });
    expect((run.metadata.rows as { train: number; val: number }).train + (run.metadata.rows as { train: number; val: number }).val).toBe(60);
  }, 60_000);

  it("is checked before it runs, and refuses what the Fine-Tune screen would refuse, in the same words", async () => {
    const env = await freshEnv();
    expect((await env.trainHeadAdapter.validate(config({ encoderModelId: "not a model id" }))).issues[0].message).toContain("Hugging Face model id");
    expect((await env.trainHeadAdapter.validate(config({ inputColumn: "" }))).ok).toBe(false);
    const data = await addDataset(env, reviews(20, true));

    const noColumn = await env.trainHeadAdapter.execute(ctxFor(config({ inputColumn: "nope" }), data));
    expect(noColumn.ok).toBe(false);
    expect(noColumn.reason).toContain("Choose the column that holds the text.");

    const same = await env.trainHeadAdapter.execute(ctxFor(config({ labelColumn: "review" }), data));
    expect(same.reason).toContain("the same column");

    const wrongKind = await env.trainHeadAdapter.execute(ctxFor(config({ encoderKind: "image", encoderModelId: "Xenova/dinov2-small" }), data));
    expect(wrongKind.reason).toContain("dataset of pictures");

    const oneClass = await addDataset(env, "review,sentiment\ngreat one,good\ngreat two,good\ngreat three,good\n", "one class");
    expect((await env.trainHeadAdapter.execute(ctxFor(config(), oneClass))).reason).toContain("Every usable row has the label");
  }, 60_000);

  it("says the encoder could not be loaded, with what to do, and leaves no model behind", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, reviews(20, true));
    const result = await env.trainHeadAdapter.execute(ctxFor(config(), data, { encoderRuntimeFactory: fakeEncoder({ fail: "Failed to fetch model.onnx" }) }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("The encoder “test/fake-encoder” could not be loaded: Failed to fetch model.onnx");
    expect(result.reason).toContain("Check the connection");
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(0);
  }, 60_000);

  it("stops when it is cancelled, and registers nothing", async () => {
    const env = await freshEnv();
    const data = await addDataset(env, reviews(20, true));
    const controller = new AbortController();
    controller.abort();
    const result = await env.trainHeadAdapter.execute({ ...ctxFor(config(), data), cancellationSignal: controller.signal });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Cancelled.");
    expect(env.projectStore.getAssetsByType("modelArtifact", "proj-1")).toHaveLength(0);
  }, 60_000);

  it("is a step that can be retried when the worker fails to start, and is not cached", async () => {
    const env = await freshEnv();
    expect(env.trainHeadAdapter).toMatchObject({ operationId: "ml.trainHead", sideEffects: "writes-artifact", capabilities: { retries: true, cancellation: true, deterministicCaching: false } });
    expect(env.trainHeadAdapter.cacheResult).toBeFalsy();
  });
});
