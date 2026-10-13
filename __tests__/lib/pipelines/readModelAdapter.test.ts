import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ExecuteContext } from "../../../lib/pipelines/types";
import type { ReadModelAdapterConfig } from "../../../lib/pipelines/adapters/readModelAdapter";
import { generateTFJSFineTuneCode } from "../../../components/studio/builder/tfFineTuneCodeGenerator";

const artifact: ModelArtifactFile = {
  formatVersion: 1, kind: "model", modelName: "net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["a", "b"], classNames: ["x", "y"], topology: { marker: 1 }, weightSpecs: [], weightDataBase64: "",
};

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const browserModels = await import("../../../lib/ml/browserModels");
  const { readModelAdapter } = await import("../../../lib/pipelines/adapters/readModelAdapter");
  return { projectStore, browserModels, readModelAdapter };
}

const ctx = (config: ReadModelAdapterConfig): ExecuteContext<ReadModelAdapterConfig> => ({
  projectId: config.projectId, definitionId: "def-1", runId: "run-1", nodeId: "n1", attemptId: "a1", config, inputs: {},
});

describe("lib/pipelines/adapters/readModelAdapter.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("hands a registered browser model to downstream steps by content hash", async () => {
    const { browserModels, readModelAdapter } = await freshEnv();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact);
    const config = { projectId: "proj-1", modelAssetId: registered!.asset.id };

    expect((await readModelAdapter.validate(config)).ok).toBe(true);
    const result = await readModelAdapter.execute(ctx(config));
    expect(result.ok).toBe(true);
    expect(result.outputs.model).toMatchObject({ kind: "ModelArtifact", assetId: registered!.asset.id, contentHash: registered!.hash });
  });

  it("refuses a model that is gone, one saved only on disk, and one whose stored copy is missing", async () => {
    const { projectStore, readModelAdapter } = await freshEnv();
    const missing = await readModelAdapter.execute(ctx({ projectId: "proj-1", modelAssetId: "nope" }));
    expect(missing.ok).toBe(false);
    expect(missing.reason).toMatch(/no longer exists/);

    const diskOnly = projectStore.upsertAsset({ type: "modelArtifact", name: "disk-model", status: "ready", module: "fineTune", metadata: { path: "models/x.json" } }, "proj-1")!;
    const disk = await readModelAdapter.validate({ projectId: "proj-1", modelAssetId: diskOnly.id });
    expect(disk.ok).toBe(false);
    expect(disk.issues[0].message).toMatch(/saved on disk.*import it/);

    const dangling = projectStore.upsertAsset(
      { type: "modelArtifact", name: "lost", status: "ready", module: "modelBuilder", metadata: { storage: "browser", hash: "sha256-" + "0".repeat(64) } },
      "proj-1",
    )!;
    const lost = await readModelAdapter.execute(ctx({ projectId: "proj-1", modelAssetId: dangling.id }));
    expect(lost.ok).toBe(false);
    expect(lost.reason).toMatch(/missing or damaged/);
  });
});

describe("tfFineTuneCodeGenerator.ts, saved model metadata", () => {
  const base = { ...artifact, modelName: "base" };
  const dataset = { headers: ["a", "b", "y"], rows: [[1, 2, "x"]] };

  it("records feature and class names on the fine-tuned model so it can be fine-tuned or evaluated again", () => {
    const code = generateTFJSFineTuneCode(base, dataset, {
      featureNames: ["a", "b"], targetColumn: "y", classNames: ["x", "y"], epochs: 1, batchSize: 8, learningRate: 0.001, trainableLayers: 1, validationSplit: 0.2, outputModelName: "base-ft",
    });
    expect(code).toContain('await dlway.saveModel(model, "base-ft", {"input":"tabular","output":"classification"}, {"featureNames":["a","b"],"classNames":["x","y"]});');
  });

  it("records only feature names for a regression model", () => {
    const regression = { ...base, modality: { input: "tabular" as const, output: "regression" as const }, classNames: undefined };
    const code = generateTFJSFineTuneCode(regression, dataset, {
      featureNames: ["a", "b"], targetColumn: "y", epochs: 1, batchSize: 8, learningRate: 0.001, trainableLayers: 1, validationSplit: 0.2, outputModelName: "reg-ft",
    });
    expect(code).toContain('{"featureNames":["a","b"]});');
    expect(code).not.toContain("classNames\":");
  });
});
