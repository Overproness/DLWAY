// ml.fineTuneModel through the real adapter with a fake DuckDB engine and a fake TF.js worker that
// answers the way the generated script does (per-epoch metrics, then the saved model artifact).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { EngineHandle, EngineQueryResult } from "../../../lib/dataHub/engine/types";
import type { DatasetAsset } from "../../../lib/dataHub/model/types";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { FineTuneModelAdapterConfig } from "../../../lib/pipelines/adapters/fineTuneModelAdapter";
import { generateTFJSFineTuneCode } from "../../../components/studio/builder/tfFineTuneCodeGenerator";

function makeFakeEngine(): EngineHandle {
  const tables = new Map<string, { headers: string[]; rows: (string | number | null)[][] }>();
  const cell = (s: string): string | number | null => (s === "" ? null : !Number.isNaN(Number(s)) ? Number(s) : s);
  return {
    query: async (sql: string): Promise<EngineQueryResult> => {
      for (const [name, table] of tables) {
        if (sql.includes(name)) return { columns: table.headers.map((n) => ({ name: n, type: "Utf8" })), rowCount: table.rows.length, rows: table.rows };
      }
      return { columns: [], rowCount: 0, rows: [] };
    },
    queryArrow: async () => ({ columns: [], rowCount: 0 }),
    registerFile: async (name, file) => {
      const lines = (await file.text()).trim().split("\n");
      tables.set(name, { headers: lines[0].split(","), rows: lines.slice(1).map((l) => l.split(",").map(cell)) });
    },
    registerFileURL: async () => {},
    readFile: async () => new Uint8Array(),
    dropFile: async () => {},
    close: async () => {},
  };
}

type Reply = Record<string, unknown>;
interface FakeWorker extends TfjsWorkerLike {
  runs: Record<string, unknown>[];
  terminated: boolean;
}

function fakeWorkerFactory(onRun: (message: Record<string, unknown>) => Reply[] | "hang") {
  const workers: FakeWorker[] = [];
  const factory = () => {
    const worker: FakeWorker = {
      runs: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as Record<string, unknown>;
        worker.runs.push(m);
        const replies = onRun(m);
        if (replies === "hang") return;
        queueMicrotask(() => replies.forEach((reply) => worker.onmessage?.({ data: { id: m.id, ...reply } })));
      },
      terminate() {
        worker.terminated = true;
      },
    };
    workers.push(worker);
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return { factory, workers };
}

const flower = (name: string, extra: Partial<ModelArtifactFile> = {}): ModelArtifactFile => ({
  formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"], classNames: ["setosa", "versicolor", "virginica"], topology: { m: 1 }, weightSpecs: [], weightDataBase64: "AAAA",
  ...extra,
});

/** A worker that "fine-tunes": reports epochs then saves a changed copy of the payload's artifact. */
function tuningWorker(epochs = 3) {
  return (message: Record<string, unknown>): Reply[] => {
    const payload = message.payload as { artifact: ModelArtifactFile };
    return [
      ...Array.from({ length: epochs }, (_, i) => ({ type: "metrics", metrics: { kind: "fineTune", epoch: i + 1, totalEpochs: epochs, loss: 1 / (i + 1), accuracy: 0.5 + i * 0.1 } })),
      ...(message.captureModelArtifacts ? [{ type: "model-artifact", name: "tuned", artifact: { ...payload.artifact, modelName: "tuned", weightDataBase64: "BBBB" } }] : []),
      { type: "done" },
    ];
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const recipes = await import("../../../lib/ml/fineTuneRecipes");
  const { fineTuneModelAdapter } = await import("../../../lib/pipelines/adapters/fineTuneModelAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { projectStore, useDatasetStore, opfs, browserModels, recipes, fineTuneModelAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** 12 train, 6 val, 6 test rows; the class follows sepal_length. */
function partitionedCsv(mutate: (rows: string[][]) => void = () => {}): string {
  const names = ["setosa", "versicolor", "virginica"];
  const rows: string[][] = [];
  const splits = [...Array(12).fill("train"), ...Array(6).fill("val"), ...Array(6).fill("test")];
  splits.forEach((split, i) => rows.push([(4 + (i % 3) * 1.5 + (i % 4) * 0.1).toFixed(1), "3", names[i % 3], split]));
  mutate(rows);
  return ["sepal_length,sepal_width,species,split", ...rows.map((r) => r.join(","))].join("\n");
}

async function addPartitions(env: Env, csvText: string): Promise<ArtifactReference> {
  const dataset = await env.useDatasetStore.getState().addDataset({ name: "iris (split)", kind: "tabular", origin: "data_hub" });
  const stored = await env.opfs.putBlob("proj-1", new File([csvText], "data.csv", { type: "text/csv" }));
  const asset: DatasetAsset = {
    treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now(),
  };
  const version = await env.useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "import", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 24, columnCount: 4 },
  });
  return { kind: "DatasetPartitions", projectId: "proj-1", assetId: dataset.id, versionId: version.id };
}

async function registerBase(env: Env, artifact = flower("flower-net"), metadata: Record<string, unknown> = { targetColumn: "species", taskType: "classification" }) {
  const registered = await env.browserModels.registerBrowserModel("proj-1", artifact, { metadata });
  return { ref: { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id } as ArtifactReference, asset: registered!.asset };
}

const base: FineTuneModelAdapterConfig = { projectId: "proj-1", epochs: 3, batchSize: 8, learningRate: 0.0005, trainableLayers: 1 };

function ctxFor(config: FineTuneModelAdapterConfig, inputs: Record<string, ArtifactReference>, worker = fakeWorkerFactory(tuningWorker()).factory, extra: Partial<ExecuteContext<FineTuneModelAdapterConfig>> = {}): ExecuteContext<FineTuneModelAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { engine: makeFakeEngine(), tfjsWorkerFactory: worker }, ...extra };
}

describe("ml.fineTuneModel", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("fine-tunes on the train rows, validates on the val rows, and stores a NEW model without touching the base", async () => {
    const env = await freshEnv();
    const { ref, asset: baseAsset } = await registerBase(env);
    const baseHash = baseAsset.metadata.hash;
    const data = await addPartitions(env, partitionedCsv());
    const worker = fakeWorkerFactory(tuningWorker(3));

    const result = await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, worker.factory));
    expect(result.ok).toBe(true);
    const out = result.outputs.model;
    expect(out.assetId).not.toBe(baseAsset.id);

    // The worker got the base model and the right rows, not inlined in the script.
    const run = worker.workers[0].runs[0] as { code: string; payload: { artifact: ModelArtifactFile; rows: unknown[]; valRows: unknown[] }; captureModelArtifacts: boolean };
    expect(run.payload.artifact.modelName).toBe("flower-net");
    expect(run.payload.rows).toHaveLength(12);
    expect(run.payload.valRows).toHaveLength(6);
    expect(run.captureModelArtifacts).toBe(true);
    expect(run.code).toContain("dlway.loadModelArtifact(dlway.payload.artifact)");
    expect(run.code).toContain("const rows = dlway.payload.rows;");
    expect(run.code).not.toContain("TOPOLOGY");
    expect(run.code).toContain("epochs: TOTAL_EPOCHS");
    expect(run.code).toContain("tf.train.adam(0.0005)");
    expect(run.code).toContain("FREEZE_COUNT");

    // A new model asset carries the lineage; the base model is unchanged.
    const tuned = env.projectStore.getAsset(out.assetId!, "proj-1")!;
    expect(tuned.metadata.fineTunedFrom).toBe(baseAsset.id);
    expect(tuned.metadata.targetColumn).toBe("species");
    expect(tuned.metadata.hash).not.toBe(baseHash);
    expect(env.projectStore.getAsset(baseAsset.id, "proj-1")!.metadata.hash).toBe(baseHash);

    const trainingRun = env.projectStore.getProjectAssets("proj-1").find((a) => a.type === "trainingRun")!;
    expect(trainingRun.metadata.kind).toBe("fineTune");
    expect(trainingRun.metadata.baseModelAssetId).toBe(baseAsset.id);
    expect(trainingRun.inputs).toEqual(expect.arrayContaining([baseAsset.id, data.versionId]));
    expect(trainingRun.metadata.rows).toMatchObject({ train: 12, val: 6 });
    expect(trainingRun.metadata.hyperparams).toEqual({ epochs: 3, batchSize: 8, learningRate: 0.0005, trainableLayers: 1 });
    expect(tuned.inputs).toContain(baseAsset.id);
  });

  it("reports the epochs as progress", async () => {
    const env = await freshEnv();
    const { ref } = await registerBase(env);
    const data = await addPartitions(env, partitionedCsv());
    const progress: string[] = [];
    await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, fakeWorkerFactory(tuningWorker(3)).factory, { onProgress: (_f, message) => void (message && progress.push(message)) }));
    expect(progress.some((m) => m.startsWith("Epoch 3/3"))).toBe(true);
  });

  it("leaves out rows with no target or a class the model doesn't know, and says so", async () => {
    const env = await freshEnv();
    const { ref } = await registerBase(env);
    const data = await addPartitions(env, partitionedCsv((rows) => { rows[0][2] = ""; rows[1][2] = "unicorn"; }));
    const worker = fakeWorkerFactory(tuningWorker());
    const logs: string[] = [];
    const result = await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, worker.factory, { onLog: (_l, m) => void logs.push(m) }));
    expect(result.ok).toBe(true);
    const run = worker.workers[0].runs[0] as { payload: { rows: unknown[] } };
    expect(run.payload.rows).toHaveLength(10);
    expect(logs.some((m) => m.includes("no \"species\" value"))).toBe(true);
    expect(logs.some((m) => m.includes("no class for"))).toBe(true);
  });

  it("fine-tunes a regression model on numeric targets", async () => {
    const env = await freshEnv();
    const regressor = flower("price-net", { modality: { input: "tabular", output: "regression" }, classNames: undefined });
    const { ref } = await registerBase(env, regressor, { targetColumn: "price", taskType: "regression" });
    const data = await addPartitions(env, "sepal_length,sepal_width,price,split\n1,2,10,train\n2,2,20,train\n3,2,30,val\n4,2,40,test");
    const worker = fakeWorkerFactory(tuningWorker());
    const result = await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, worker.factory));
    expect(result.ok).toBe(true);
    const run = worker.workers[0].runs[0] as { code: string };
    expect(run.code).not.toContain("CLASS_NAMES");
    expect(run.code).toContain("meanSquaredError");
  });

  it("fails clearly on the problems it can see before training", async () => {
    const env = await freshEnv();
    const { ref } = await registerBase(env);
    const noSplit = await addPartitions(env, "sepal_length,sepal_width,species\n1,2,setosa");
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data: noSplit }))).reason).toContain('no "split" column');

    const noTrain = await addPartitions(env, "sepal_length,sepal_width,species,split\n1,2,setosa,test");
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data: noTrain }))).reason).toContain('no usable "train" rows');

    const noFeature = await addPartitions(env, "sepal_length,species,split\n1,setosa,train");
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data: noFeature }))).reason).toContain("sepal_width");

    const text = await addPartitions(env, "sepal_length,sepal_width,species,split\nabc,2,setosa,train");
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data: text }))).reason).toContain("isn't numeric");

    const noTarget = await addPartitions(env, "sepal_length,sepal_width,split\n1,2,train");
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data: noTarget }))).reason).toContain('no "species" column');
  });

  it("refuses a base model it can't fine-tune", async () => {
    const env = await freshEnv();
    const data = await addPartitions(env, partitionedCsv());
    const image = await registerBase(env, flower("pixels", { modality: { input: "image", output: "classification" }, inputShape: [8, 8, 1], featureNames: undefined }));
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: image.ref, data }))).reason).toContain("tabular models only");

    const anonymous = await registerBase(env, flower("anon", { featureNames: undefined }), { targetColumn: "species" });
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: anonymous.ref, data }))).reason).toContain("doesn't record which columns");

    const noTarget = await registerBase(env, flower("no-target"), {});
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: noTarget.ref, data }))).reason).toContain("doesn't record what it predicts");
    const withTarget = await env.fineTuneModelAdapter.execute(ctxFor({ ...base, targetColumn: "species" }, { model: noTarget.ref, data }));
    expect(withTarget.ok).toBe(true);

    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { data }))).ok).toBe(false);
  });

  it("fails when the script errors or never saves a model, and stops when cancelled", async () => {
    const env = await freshEnv();
    const { ref } = await registerBase(env);
    const data = await addPartitions(env, partitionedCsv());

    const crashing = fakeWorkerFactory(() => [{ type: "run-error", text: "Error: Input shape mismatch" }, { type: "done" }]);
    const failed = await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, crashing.factory));
    expect(failed.ok).toBe(false);
    expect(failed.reason).toContain("Fine-tuning failed");

    const silent = fakeWorkerFactory(() => [{ type: "done" }]);
    expect((await env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, silent.factory))).reason).toContain("without producing a model");

    const hang = fakeWorkerFactory(() => "hang");
    const controller = new AbortController();
    const pending = env.fineTuneModelAdapter.execute(ctxFor(base, { model: ref, data }, hang.factory, { cancellationSignal: controller.signal }));
    // Cancel once the worker exists: a fixed delay races the step's own preparation on a loaded machine.
    const cancelSoon = setInterval(() => {
      if (hang.workers.length === 0) return;
      clearInterval(cancelSoon);
      controller.abort();
    }, 5);
    const cancelled = await pending;
    expect(cancelled.reason).toBe("Cancelled.");
    expect(hang.workers[0].terminated).toBe(true);
    // A failed or cancelled run leaves no fine-tuned model behind.
    expect(env.projectStore.getProjectAssets("proj-1").filter((a) => a.type === "modelArtifact")).toHaveLength(1);
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    const v = (patch: Partial<FineTuneModelAdapterConfig>) => env.fineTuneModelAdapter.validate({ ...base, ...patch });
    expect((await v({})).ok).toBe(true);
    expect((await v({ epochs: 0 })).ok).toBe(false);
    expect((await v({ learningRate: 0 })).ok).toBe(false);
    expect((await v({ learningRate: 2 })).ok).toBe(false);
    expect((await v({ trainableLayers: -1 })).ok).toBe(false);
    expect((await v({ batchSize: 1.5 })).ok).toBe(false);
  });
});

describe("fine-tune recipes", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("saves settings under a name, reuses an identical save, and never overwrites a different one", async () => {
    const env = await freshEnv();
    const settings = { epochs: 5, batchSize: 16, learningRate: 0.01, trainableLayers: 2 };
    const first = env.recipes.saveFineTuneRecipe("proj-1", "  gentle  ", settings)!;
    expect(first.name).toBe("gentle");
    expect(first.type).toBe("fineTuneRecipe");
    expect(env.recipes.saveFineTuneRecipe("proj-1", "gentle", settings)!.id).toBe(first.id);
    const changed = env.recipes.saveFineTuneRecipe("proj-1", "gentle", { ...settings, epochs: 9 })!;
    expect(changed.id).not.toBe(first.id);
    expect(env.recipes.listFineTuneRecipes("proj-1")).toHaveLength(2);
    expect(env.recipes.saveFineTuneRecipe("proj-1", "   ", settings)).toBeNull();
  });

  it("reads settings back and describes them, and rejects an asset that isn't a usable recipe", async () => {
    const env = await freshEnv();
    const recipe = env.recipes.saveFineTuneRecipe("proj-1", "head only", { epochs: 4, batchSize: 8, learningRate: 0.001, trainableLayers: 1, targetColumn: "species" })!;
    const settings = env.recipes.readFineTuneRecipe("proj-1", recipe.id)!;
    expect(settings).toMatchObject({ epochs: 4, trainableLayers: 1, targetColumn: "species" });
    expect(env.recipes.describeRecipe(settings)).toBe("4 epochs · lr 0.001 · batch 8 · trains last 1 layer");
    expect(env.recipes.describeRecipe({ ...settings, trainableLayers: 0 })).toContain("trains all layers");

    const broken = env.projectStore.upsertAsset({ type: "fineTuneRecipe", name: "broken", status: "ready", module: "fineTune", inputs: [], metadata: { settings: { epochs: "many" } } }, "proj-1")!;
    expect(env.recipes.readFineTuneRecipe("proj-1", broken.id)).toBeNull();
    expect(env.recipes.readFineTuneRecipe("proj-1", "nope")).toBeNull();
  });
});

describe("generateTFJSFineTuneCode", () => {
  const artifact = flower("flower-net");
  const options = { featureNames: ["a", "b"], targetColumn: "y", classNames: ["p", "q", "r"], epochs: 2, batchSize: 4, learningRate: 0.01, trainableLayers: 0, validationSplit: 0.2, outputModelName: "out" };

  it("keeps embedding the model and rows, with a validation split, when not reading from a payload", () => {
    const code = generateTFJSFineTuneCode(artifact, { headers: ["a", "b", "y"], rows: [[1, 2, "p"]] }, options);
    expect(code).toContain("const TOPOLOGY");
    expect(code).toContain("validationSplit: 0.2");
    expect(code).not.toContain("dlway.payload");
  });

  it("encodes a one-unit binary model's target as a single 0/1 column instead of a one-hot row", () => {
    const code = generateTFJSFineTuneCode(artifact, { headers: [], rows: [] }, { ...options, classNames: ["no", "yes"] });
    expect(code).toContain("OUTPUT_UNITS");
    expect(code).toContain("if (OUTPUT_UNITS === 1) return tf.tensor2d(indices.map((i) => [i]));");
    expect(code).toContain("tf.oneHot");
  });

  it("reads everything from the payload, with the val rows as validation data, when asked", () => {
    const code = generateTFJSFineTuneCode(artifact, { headers: [], rows: [] }, { ...options, fromPayload: true });
    expect(code).toContain("dlway.loadModelArtifact(dlway.payload.artifact)");
    expect(code).toContain("const rows = dlway.payload.rows;");
    expect(code).toContain("const valRows = dlway.payload.valRows || [];");
    expect(code).toContain("validationData: valData ? [valData.xs, valData.ys] : undefined,");
    expect(code).not.toContain("validationSplit");
    expect(code).not.toContain("TOPOLOGY");
  });

  it("fits every output of a model with several against its own column, each with its own loss, and saves the heads", () => {
    const heads = [
      { name: "kind", targetColumn: "y", taskType: "classification" as const, classNames: ["p", "q", "r"] },
      { name: "size", targetColumn: "z", taskType: "regression" as const },
      { name: "big", targetColumn: "w", taskType: "binary" as const, classNames: ["no", "yes"] },
    ];
    const code = generateTFJSFineTuneCode(artifact, { headers: [], rows: [] }, { ...options, heads, fromPayload: true });
    expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();
    expect(code).toContain('loss: { "kind": "categoricalCrossentropy", "size": "meanSquaredError", "big": "binaryCrossentropy" }');
    expect(code).toContain("const HEADS = ");
    expect(code).not.toContain("TARGET_COLUMN");
    expect(code).not.toContain("CLASS_NAMES");
    expect(code).toContain("ys[head.name] = tf.tensor2d(list.map((r) => [Number(r[head.targetColumn]) || 0]));");
    expect(code).toContain("Object.values(ys).forEach((t) => t.dispose());");
    expect(code).toContain("if (valData) { valData.xs.dispose(); Object.values(valData.ys).forEach((t) => t.dispose()); }");
    expect(code).toMatch(/dlway\.saveModel\(model, "out", [^\n]*"heads":\[\{"name":"kind"/);
  });

  it("does not change what a single-output model generates when no heads are given, or only one", () => {
    const plain = generateTFJSFineTuneCode(artifact, { headers: [], rows: [] }, { ...options, fromPayload: true });
    const one = generateTFJSFineTuneCode(artifact, { headers: [], rows: [] }, { ...options, fromPayload: true, heads: [{ name: "y", targetColumn: "y", taskType: "classification", classNames: ["p", "q", "r"] }] });
    expect(one).toBe(plain);
    expect(plain).toContain('loss: "categoricalCrossentropy"');
  });
});
