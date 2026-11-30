// The capsule (M4, Phase 1): made from a run that really trained (the generated script, TensorFlow.js on the CPU), hashed so that a run done again has the same hash and a different
// run does not, kept honest about what it could not record, and readable for runs made before capsules existed.

import { describe, expect, it } from "vitest";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { memoryBlobs } from "../../lib/repro/capsule/blobs";
import { finishFor, startFor } from "../../lib/repro/capsule/builder";
import { parameterCount, weightsHashOf } from "../../lib/repro/capsule/capture";
import { capsuleHash, capsuleIsIntact } from "../../lib/repro/capsule/hash";
import { legacyCapsule } from "../../lib/repro/capsule/legacy";
import { capsuleOfRun } from "../../lib/repro/capsule/read";
import { capsuleSchema, type Capsule } from "../../lib/repro/capsule/schema";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";
import { blobHashesIn } from "../../lib/storage/usage";

const rows = Array.from({ length: 60 }, (_, i) => ({ a: (i % 7) / 7, b: (i % 5) / 5 + (i % 2) * 0.3, label: i % 2 === 0 ? "yes" : "no", split: i % 6 === 0 ? "val" : "train" }));
const headers = ["a", "b", "label", "split"];
const dataset: BoundDataset = { name: "toy", headers, rows: rows.map((r) => [r.a, r.b, r.label, r.split]), records: rows };
const nodes: BuilderNodeData[] = [
  { id: "in1", type: "input", x: 0, y: 0, config: { shape: 2 } },
  { id: "n1", type: "dense", x: 0, y: 0, config: { units: 6, activation: "relu" } },
  { id: "n2", type: "dropout", x: 0, y: 0, config: { p: 0.3 } },
  { id: "n3", type: "dense", x: 0, y: 0, config: { units: 2, activation: "softmax" } },
  { id: "out1", type: "output", x: 0, y: 0, config: { targetColumn: "label", taskType: "classification" } },
];
const connections: Connection[] = ["in1", "n1", "n2", "n3", "out1"].slice(1).map((to, i) => ({ id: `c${i}`, fromNode: ["in1", "n1", "n2", "n3", "out1"][i], fromPort: 0, toNode: to, toPort: 0 }));
const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(headers)};\nconst dataName = "toy";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

/** A real run of the generated script with the seed, and the capsule that run makes. */
async function trainAndCapture(seed: number, options: { runId?: string; at?: number; datasetName?: string } = {}) {
  const training = { epochs: 3, batchSize: 8, shuffle: true, modelName: "toy-net", runSeed: seed };
  const code = generateTFJSCode(nodes, connections, dataset, { epochs: 3, batchSize: 8, shuffle: true, seed });
  const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
  client.spawn();
  await client.waitUntilReady();
  let artifact: { weightDataBase64: string; weightSpecs: unknown } | null = null;
  let runInfo: Record<string, unknown> = {};
  const epochs: { epoch: number; loss: number; accuracy: number; valLoss: number; valAccuracy: number }[] = [];
  await client.run({ code: preamble + code, captureModelArtifacts: true }, {
    onRunInfo: (info) => (runInfo = { ...runInfo, ...info }),
    onMetrics: (metrics) => {
      const m = metrics as { kind?: string; epoch: number; loss: number; accuracy: number; valLoss: number; valAccuracy: number };
      if (m.kind === "epoch") epochs.push({ epoch: m.epoch, loss: m.loss, accuracy: m.accuracy, valLoss: m.valLoss, valAccuracy: m.valAccuracy });
    },
    onModelArtifact: ({ artifact: kept }) => (artifact = kept as typeof artifact),
  });
  client.terminate();

  const start = await startFor({
    code,
    filename: "generated_model.js",
    modelGraphId: "mg_1",
    nodes,
    connections,
    training,
    dataset: { datasetId: "ds_1", versionId: "dsv_1", versionNumber: 2, name: options.datasetName ?? "toy", headers, records: rows },
  });
  const blobs = memoryBlobs();
  const capsule = await finishFor({
    start,
    runId: options.runId ?? "trainingRun_a",
    projectId: "proj_1",
    startedAt: options.at ?? 1000,
    finishedAt: (options.at ?? 1000) + 500,
    epochs,
    runInfo,
    browser: { brands: "Test 1", platform: "Test OS", deviceMemoryGB: 8, cores: 4, gpu: null },
    model: { assetId: "model_1", path: "browser:model_1", artifact },
    blobs,
  });
  return { capsule, blobs, start, runInfo, epochs, artifact: artifact! };
}

describe("a capsule from a real seeded run", () => {
  it("holds the script, the design, the data's hash, the seed, the environment the worker reported and the results, and parses as a capsule", async () => {
    const { capsule, blobs, start, epochs } = await trainAndCapture(1234);
    expect(capsuleSchema.safeParse(capsule).success).toBe(true);
    expect(capsule.capsuleVersion).toBe(1);
    expect(capsule.run).toMatchObject({ kind: "builder-tfjs", status: "completed", verifyOf: null, id: "trainingRun_a" });
    expect(capsule.training).toMatchObject({ seed: 1234, seeded: true });
    expect(capsule.environment.tfjs).toMatchObject({ version: expect.stringMatching(/^4\./), backend: expect.any(String) });
    expect(capsule.data).toMatchObject({ name: "toy", rows: 60, features: ["a", "b"], target: "label", classes: ["no", "yes"], split: { method: "column" } });
    expect(capsule.data!.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(capsule.design).toMatchObject({ modelGraphId: "mg_1", layers: 3 });
    expect(capsule.design!.parameters).toBe(2 * 6 + 6 + 6 * 2 + 2);
    expect(capsule.artifacts.model!.weightsHash).toMatch(/^sha256:/);
    expect(capsule.results.history).toHaveLength(3);
    // the model's answers on the ten held-out rows are kept as a file of their own, and count as the run's in the storage manager
    expect(capsule.results.predictions).toMatchObject({ rows: 10 });
    expect(JSON.parse((await blobs.get(capsule.results.predictions!.blob))!)).toHaveLength(10);
    const hex = capsule.results.predictions!.blob.slice("sha256:".length);
    expect(blobHashesIn(JSON.stringify({ capsule }))).toEqual(expect.arrayContaining([`sha256-${hex}`, `sha256-${capsule.code!.blob.slice(7)}`]));
    expect(capsule.results.metrics.loss).toBeCloseTo(epochs[2].loss, 10);
    // the script is kept, by its hash, and is the script that ran
    expect(capsule.code!.hash).toBe(start.codeHash);
    expect(await blobs.get(capsule.code!.blob)).toBe(start.codeText);
    expect(start.codeText).toContain("dlway.seedRandom(1234)");
    // what it could not record, it says
    expect(capsule.notRecorded.map((n) => n.field)).toContain("project.git");
    expect(capsule.notRecorded.map((n) => n.field)).toContain("environment.gpu");
    expect(await capsuleIsIntact(capsule)).toBe(true);
  }, 60000);

  it("has the same hash when the same run is done again, whatever its id and times", async () => {
    const first = await trainAndCapture(1234, { runId: "trainingRun_a", at: 1000 });
    const again = await trainAndCapture(1234, { runId: "trainingRun_z", at: 99999 });
    expect(again.capsule.run.id).not.toBe(first.capsule.run.id);
    expect(again.capsule.artifacts.model!.weightsHash).toBe(first.capsule.artifacts.model!.weightsHash);
    expect(again.capsule.hash).toBe(first.capsule.hash);
  }, 120000);

  it("has another hash for another seed, and for other data", async () => {
    const base = await trainAndCapture(1234);
    const other = await trainAndCapture(4321);
    expect(other.capsule.hash).not.toBe(base.capsule.hash);
    expect(other.capsule.artifacts.model!.weightsHash).not.toBe(base.capsule.artifacts.model!.weightsHash);
    const changed = { ...base.start, data: { ...base.start.data!, contentHash: `sha256:${"1".repeat(64)}` } };
    const edited = { ...base.capsule, data: changed.data };
    expect(await capsuleHash(edited)).not.toBe(base.capsule.hash);
  }, 120000);

  it("is no longer intact when a number in it is changed afterwards", async () => {
    const { capsule } = await trainAndCapture(7);
    const tampered: Capsule = { ...capsule, results: { ...capsule.results, metrics: { ...capsule.results.metrics, loss: 0 } } };
    expect(await capsuleIsIntact(tampered)).toBe(false);
  }, 60000);

  it("says a run was not seeded when the worker did not confirm the seed", async () => {
    const { start, epochs, artifact } = await trainAndCapture(5);
    const capsule = await finishFor({ start, runId: "r", projectId: "p", startedAt: 1, finishedAt: 2, epochs, runInfo: null, browser: null, model: { assetId: null, path: null, artifact }, blobs: memoryBlobs() });
    expect(capsule.training.seeded).toBe(false);
    expect(capsule.environment.tfjs).toBeNull();
    expect(capsule.notRecorded.map((n) => n.field)).toEqual(expect.arrayContaining(["environment.tfjs", "training.seeded"]));
  }, 60000);
});

describe("pieces", () => {
  it("hashes the weights' bytes, and counts what the shapes hold", async () => {
    expect(await weightsHashOf({ weightDataBase64: "AAECAw==" })).toBe(await weightsHashOf({ weightDataBase64: "AAECAw==" }));
    expect(await weightsHashOf({ weightDataBase64: "AAECAw==" })).not.toBe(await weightsHashOf({ weightDataBase64: "AAECBA==" }));
    expect(await weightsHashOf({})).toBeNull();
    expect(parameterCount([{ shape: [2, 6] }, { shape: [6] }])).toBe(18);
    expect(parameterCount([{ shape: [2, 6] }, {}])).toBeNull();
  });
});

describe("a run made before capsules", () => {
  const asset = {
    id: "trainingRun_old",
    createdAt: 5_000_000,
    metadata: {
      kind: "train",
      engine: "tfjs",
      modelGraphId: "mg_1",
      datasetAssetId: "ds_1",
      dataVersionId: "dsv_1",
      datasetVersionNumber: 3,
      design: { nodes, connections, training: { epochs: 3, batchSize: 8, seed: 11 } },
      hyperparams: { epochs: 3, batchSize: 8, seed: 11 },
      history: [{ epoch: 1, loss: 0.7, accuracy: 0.5 }, { epoch: 2, loss: 0.6, accuracy: 0.6 }],
      metrics: { loss: 0.6, accuracy: 0.6 },
      modelPath: "browser:model_old",
      modelAssetId: "model_old",
      ranAt: 5_000_000,
      durationMs: 4000,
    },
  };

  it("gets a version 0 capsule from what it kept, which lists what it lacks", async () => {
    const capsule = await legacyCapsule(asset, "proj_1");
    expect(capsuleSchema.safeParse(capsule).success).toBe(true);
    expect(capsule.capsuleVersion).toBe(0);
    expect(capsule.code).toBeNull();
    expect(capsule.data).toMatchObject({ versionId: "dsv_1", versionNumber: 3, contentHash: null });
    expect(capsule.training).toMatchObject({ seed: 11, seeded: false });
    expect(capsule.results.history).toHaveLength(2);
    expect(capsule.run.startedAt).toBe(5_000_000 - 4000);
    expect(capsule.notRecorded.map((n) => n.field)).toEqual(expect.arrayContaining(["code", "data.contentHash", "environment", "artifacts.model.weightsHash"]));
    expect(await capsuleIsIntact(capsule)).toBe(true);
  });

  it("is what a reader gets for it, marked as not recorded by the run itself; a recorded capsule is read as it was written", async () => {
    const old = await capsuleOfRun(asset, "proj_1");
    expect(old).toMatchObject({ recorded: false, intact: true });
    const recorded = (await trainAndCapture(3)).capsule;
    const read = await capsuleOfRun({ id: "trainingRun_a", metadata: { kind: "train", capsule: recorded } }, "proj_1");
    expect(read).toMatchObject({ recorded: true, intact: true });
    expect(read!.capsule.hash).toBe(recorded.hash);
    expect(await capsuleOfRun({ id: "x", metadata: { kind: "other" } }, "proj_1")).toBeNull();
  }, 60000);
});
