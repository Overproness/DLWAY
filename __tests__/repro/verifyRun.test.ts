// Verify, end to end up to the queue: a seeded Builder run is kept with its capsule; a second run of the script the first one kept is judged against it and the verdict is written on the
// first run's record; the model of the second is marked as a verification's. Real TensorFlow.js training (CPU), the real project store and blob store (with fake storage under them).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";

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
const ids = ["in1", "n1", "n2", "n3", "out1"];
const connections: Connection[] = ids.slice(1).map((to, i) => ({ id: `c${i}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 }));
const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(headers)};\nconst dataName = "toy";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const saving = await import("../../lib/ml/modelSaving");
  const context = await import("../../lib/ml/runContext");
  const builder = await import("../../lib/repro/capsule/builder");
  const blobs = await import("../../lib/repro/capsule/blobs");
  const read = await import("../../lib/repro/capsule/read");
  const verify = await import("../../lib/repro/verify/run");
  const record = await import("../../lib/repro/verify/record");
  const browserModels = await import("../../lib/ml/browserModels");
  const dataAsset = projectStore.upsertAsset({ type: "dataset", name: "toy.csv", status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  const graph = projectStore.upsertAsset({ type: "modelGraph", name: "toy-net", status: "ready", module: "modelBuilder", inputs: [dataAsset.id], metadata: { graph: { nodes, connections, training: { modelName: "toy-net" } } } }, "proj-1")!;
  return { projectStore, saving, context, builder, blobs, read, verify, record, browserModels, dataAsset, graph };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** Trains `code` for real and keeps the model the way the editor does, with the capsule the Builder began it with. */
async function runAndKeep(env: Env, options: { code: string; seed: number | null; verifyOf?: string; runNumber: number }) {
  const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
  client.spawn();
  await client.waitUntilReady();
  let artifact: unknown = null;
  let runInfo: Record<string, unknown> = {};
  const epochs: { epoch: number; totalEpochs: number; loss: number; accuracy: number; valLoss: number; valAccuracy: number }[] = [];
  await client.run({ code: preamble + options.code, captureModelArtifacts: true }, {
    onRunInfo: (info) => (runInfo = { ...runInfo, ...info }),
    onMetrics: (metrics) => {
      const m = metrics as { kind?: string; epoch: number; totalEpochs: number; loss: number; accuracy: number; valLoss: number; valAccuracy: number };
      if (m.kind === "epoch") epochs.push({ epoch: m.epoch, totalEpochs: m.totalEpochs, loss: m.loss, accuracy: m.accuracy, valLoss: m.valLoss, valAccuracy: m.valAccuracy });
    },
    onModelArtifact: ({ artifact: kept }) => (artifact = kept),
  });
  client.terminate();
  const training = { epochs: 3, batchSize: 8, shuffle: true, modelName: "toy-net", ...(options.seed !== null ? { runSeed: options.seed } : null) };
  const start = await env.builder.startFor({
    code: options.code,
    filename: "generated_model.js",
    modelGraphId: env.graph.id,
    nodes,
    connections,
    training,
    dataset: { datasetId: env.dataAsset.id, versionId: null, versionNumber: null, name: "toy", headers, records: rows },
    verifyOf: options.verifyOf ?? null,
  });
  const context = env.context.builderRunContext({ modelGraphId: env.graph.id, design: { nodes, connections, training }, datasetId: env.dataAsset.id, datasetName: "toy", datasetVersionId: null, datasetVersionNumber: null, capsule: start });
  const model = await env.saving.keepTrainedModel(artifact, { filename: "generated_model.js", datasetName: "toy", context, run: { runId: options.runNumber, startedAt: Date.now() - 1000, epochs, runInfo } });
  const runAsset = env.projectStore.getProjectAssets("proj-1").find((asset) => asset.type === "trainingRun" && asset.metadata.modelAssetId === model!.id)!;
  return { model: model!, runAsset };
}

const code = (seed?: number) => generateTFJSCode(nodes, connections, dataset, { epochs: 3, batchSize: 8, shuffle: true, ...(seed !== undefined ? { seed } : null) });

describe("a kept run and its capsule", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("keeps a capsule on the run's record: seeded, with the script in the blob store and the weights hashed", async () => {
    const env = await freshEnv();
    const { runAsset, model } = await runAndKeep(env, { code: code(1234), seed: 1234, runNumber: 1 });
    const read = await env.read.capsuleOfRun(runAsset, "proj-1");
    expect(read).toMatchObject({ recorded: true, intact: true });
    const { capsule } = read!;
    expect(capsule.training).toMatchObject({ seed: 1234, seeded: true });
    expect(capsule.artifacts.model).toMatchObject({ assetId: model.id, path: `browser:${model.id}` });
    expect(capsule.artifacts.model!.weightsHash).toMatch(/^sha256:/);
    expect(capsule.run.id).toBe(runAsset.id);
    const text = await env.blobs.projectBlobs("proj-1").get(capsule.code!.blob);
    expect(text).toBe(code(1234));
  }, 60000);

  it("verifies as Identical when the script the run kept is run again, and writes the verdict on the original run", async () => {
    const env = await freshEnv();
    const original = await runAndKeep(env, { code: code(99), seed: 99, runNumber: 1 });
    const plan = await env.verify.prepareVerification("proj-1", original.runAsset.id);
    expect(plan!.preconditions.script).toBe("stored");
    expect(plan!.preconditions.checks.find((c) => c.id === "code")!.state).toBe("ok");
    expect(plan!.code).toBe(code(99));

    const repeated = await runAndKeep(env, { code: plan!.code!, seed: 99, verifyOf: original.runAsset.id, runNumber: 2 });
    const kept = env.projectStore.getAsset(original.runAsset.id, "proj-1")!;
    const records = env.record.verificationsOf(kept.metadata);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ verdict: "identical", repeatedRunId: repeated.runAsset.id, causes: [] });
    expect(records[0].originalHash).toBe(records[0].repeatedHash);
    // the model a verification makes is marked, so a model list can leave it out
    expect(repeated.model.metadata).toMatchObject({ role: "verification", verifyOf: original.runAsset.id });
    expect(original.model.metadata.role).toBeUndefined();
    expect(env.browserModels.listBrowserModels("proj-1").map((entry) => entry.assetId)).toEqual([original.model.id]);
    expect(env.browserModels.listBrowserModels("proj-1", { includeVerification: true }).map((entry) => entry.assetId).sort()).toEqual([original.model.id, repeated.model.id].sort());
    expect(env.projectStore.getAsset(repeated.runAsset.id, "proj-1")!.metadata.verifyOf).toBe(original.runAsset.id);
  }, 120000);

  it("verifies as Not reproduced for a run that was not seeded, and says why", async () => {
    const env = await freshEnv();
    const original = await runAndKeep(env, { code: code(), seed: null, runNumber: 1 });
    const plan = await env.verify.prepareVerification("proj-1", original.runAsset.id);
    expect(plan!.preconditions.checks.find((c) => c.id === "seed")!.state).toBe("note");
    await runAndKeep(env, { code: plan!.code!, seed: null, verifyOf: original.runAsset.id, runNumber: 2 });
    const [record] = env.record.verificationsOf(env.projectStore.getAsset(original.runAsset.id, "proj-1")!.metadata);
    expect(record.verdict).not.toBe("identical");
    expect(record.tolerance.name).toBe("similar-only");
    if (record.verdict === "not-reproduced") expect(record.causes).toContain("The original run was not seeded, so no later run can give its numbers exactly.");
  }, 120000);

  it("verifies as Not reproduced when the script that ran again is another seed's, and names no invented cause", async () => {
    const env = await freshEnv();
    const original = await runAndKeep(env, { code: code(5), seed: 5, runNumber: 1 });
    await runAndKeep(env, { code: code(6), seed: 5, verifyOf: original.runAsset.id, runNumber: 2 });
    const [record] = env.record.verificationsOf(env.projectStore.getAsset(original.runAsset.id, "proj-1")!.metadata);
    expect(record.verdict).toBe("not-reproduced");
    expect(record.causes.join(" ")).toContain("script");
  }, 120000);

  it("makes a capsule of a run made before capsules, on demand, from what the run kept", async () => {
    const env = await freshEnv();
    const old = env.projectStore.upsertAsset({ type: "trainingRun", name: "old, training", status: "ready", module: "modelBuilder", inputs: [env.graph.id], metadata: { kind: "train", engine: "tfjs", modelGraphId: env.graph.id, hyperparams: { epochs: 3 }, history: [{ epoch: 1, loss: 0.5 }], metrics: { loss: 0.5 }, ranAt: 1000, design: { nodes, connections, training: { modelName: "toy-net" } } } }, "proj-1")!;
    const read = await env.read.capsuleOfRun(old, "proj-1");
    expect(read).toMatchObject({ recorded: false });
    expect(read!.capsule.capsuleVersion).toBe(0);
    const plan = await env.verify.prepareVerification("proj-1", old.id);
    expect(plan!.preconditions.script).toBe("today");
    expect(plan!.preconditions.expected.name).toBe("similar-only");
  }, 60000);
});
