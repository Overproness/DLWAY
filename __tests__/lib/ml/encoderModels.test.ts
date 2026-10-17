// A model that is a head on a pretrained encoder, everywhere it can turn up: the places that cannot run one say so and why, the registry
// records its encoder, and the package step checks it with a vector of the encoder's size. (Reading an input through the encoder is the
// runtime's, and is tested with it in __tests__/deploy/encoded.test.ts.)

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { tf } from "../../helpers/tfNodeWorker";
import { resolveModelHead } from "../../../lib/ml/modelHeads";
import { serializeModelArtifact, type ModelArtifactFile, type ModelEncoderRef } from "../../../lib/ml/modelArtifact";
import { planFineTune } from "../../../lib/fineTune/plan";
import type { ModelRegistryEntry } from "../../../lib/ml/modelRegistry";

const ENCODER: ModelEncoderRef = { kind: "text", modelId: "test/fake-encoder", dtype: "q8", pooling: "mean", normalize: true, dimension: 3 };

/** A head that says "good" for a vector that leans to the first number and "bad" for one that leans to the second. */
async function headArtifact(encoder: ModelEncoderRef = ENCODER): Promise<{ artifact: ModelArtifactFile; model: tf.LayersModel }> {
  const model = tf.sequential();
  model.add(tf.layers.dense({ units: 2, activation: "softmax", inputShape: [encoder.dimension] }));
  model.setWeights([tf.tensor2d([[4, -4], [-4, 4], [0, 0]]), tf.tensor1d([0, 0])]);
  const artifact = await serializeModelArtifact(model, { modelName: "review-head", kind: "model", modality: { input: encoder.kind, output: "classification" }, classNames: ["good", "bad"], encoder });
  return { artifact, model };
}

describe("the places that cannot run an encoder model say so", () => {
  it("Evaluate, Batch predict and Explain refuse it, naming the encoder and pointing to Deployment", async () => {
    const { artifact } = await headArtifact();
    const resolved = resolveModelHead({ artifact, metadata: {}, modelName: "review-head" });
    expect(resolved.ok).toBe(false);
    expect(resolved.ok === false && resolved.message).toContain("head on the encoder test/fake-encoder");
    expect(resolved.ok === false && resolved.message).toContain("Use it in Deployment");
  });

  it("Fine-Tune does not continue it, and says how to tune a head again", async () => {
    const { artifact } = await headArtifact();
    const entry: ModelRegistryEntry = { name: "review-head", path: "browser:m1", kind: "model", modality: artifact.modality, framework: "tfjs", savedAt: artifact.savedAt, sizeBytes: 1, storage: "browser", assetId: "m1", encoder: ENCODER };
    const plan = planFineTune({ base: { source: "project", entry, artifact }, dataset: null });
    expect(plan.method).toBe("unsupported");
    expect(plan.ready).toBe(false);
    expect(plan.reason).toContain("head on the encoder test/fake-encoder");
    expect(plan.reason).toContain("choose the encoder under Hugging Face Hub");
    // Known from the registry alone, before the file is read.
    expect(planFineTune({ base: { source: "project", entry, artifact: null }, dataset: null }).method).toBe("unsupported");
  });
});

describe("the registry records the encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists a browser model with its encoder, from the artifact, whoever registered it", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    const browserModels = await import("../../../lib/ml/browserModels");
    const { artifact } = await headArtifact();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact);
    expect(registered!.asset.metadata.encoder).toEqual(ENCODER);
    expect(browserModels.listBrowserModels("proj-1")[0].encoder).toEqual(ENCODER);

    const plain = await browserModels.registerBrowserModel("proj-1", { ...artifact, modelName: "plain", encoder: undefined });
    expect(plain!.asset.metadata.encoder).toBeUndefined();
    expect(browserModels.listBrowserModels("proj-1").find((m) => m.name === "plain")!.encoder).toBeUndefined();
    projectStore.setActiveProjectId(null);
  });
});

describe("the package step's smoke check", () => {
  it("checks a head with an all-zero vector of the encoder's size, and a text model with no encoder not at all", async () => {
    const { smokeInput } = await import("../../../lib/ml/packageSmokeCheck");
    const { artifact } = await headArtifact();
    expect(smokeInput(artifact)).toEqual([0, 0, 0]);
    expect(smokeInput({ ...artifact, encoder: undefined })).toBeNull();
  });
});
