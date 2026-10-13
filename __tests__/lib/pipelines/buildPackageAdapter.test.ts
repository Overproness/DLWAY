// deploy.buildPackage through the real adapter with a fake TF.js worker: the model is smoke-checked,
// an approving quality-gate decision (if connected) must be for this model, and the package's files
// are stored by content hash with a manifest that identifies the whole package.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { realModelParts } from "../../helpers/realModel";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { TfjsWorkerLike } from "../../../lib/runtime/tfjsClient";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { BuildPackageAdapterConfig } from "../../../lib/pipelines/adapters/buildPackageAdapter";

/** Answers the prediction script with one message per batch, like the real one. `predict` may return "hang". */
function predictingWorker(predict: (features: number[]) => number[] | "hang") {
  const factory = (): TfjsWorkerLike => {
    const worker: TfjsWorkerLike & { terminated?: boolean } = {
      onmessage: null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as { id: string; payload: { features: number[][]; batchSize: number } };
        queueMicrotask(() => {
          const { features, batchSize } = m.payload;
          for (let i = 0; i < features.length; i += batchSize) {
            const outputs = features.slice(i, i + batchSize).map(predict);
            if (outputs.some((o) => o === "hang")) return;
            worker.onmessage?.({ data: { type: "metrics", id: m.id, metrics: { kind: "predictions", offset: i, predictions: outputs } } });
          }
          worker.onmessage?.({ data: { type: "done", id: m.id } });
        });
      },
      terminate() {
        worker.terminated = true;
      },
    };
    queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
    return worker;
  };
  return factory;
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const packages = await import("../../../lib/ml/deploymentPackages");
  const { buildPackageAdapter } = await import("../../../lib/pipelines/adapters/buildPackageAdapter");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, opfs, browserModels, packages, buildPackageAdapter };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

// The package's page is proven to load its model, so these are real (untrained) models, not made-up topologies. What each answers is
// still faked, by the worker, as before.
const shared = {
  formatVersion: 1 as const, kind: "model" as const, modelName: "flower-net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs" as const,
  modality: { input: "tabular", output: "classification" } as ModelArtifactFile["modality"], inputShape: [2],
  featureNames: ["sepal_length", "sepal_width"] as string[] | undefined, classNames: ["setosa", "versicolor", "virginica"],
};
let classifier: ModelArtifactFile;
let imageModel: ModelArtifactFile;
let textModel: ModelArtifactFile;
beforeAll(async () => {
  classifier = { ...shared, ...(await realModelParts({ kind: "tabular", inputs: 2, classes: 3 })) };
  imageModel = { ...shared, ...(await realModelParts({ kind: "image", height: 8, width: 8, channels: 1, classes: 3 })), modelName: "pixel-net", modality: { input: "image", output: "classification" }, inputShape: [8, 8, 1], featureNames: undefined };
  textModel = { ...shared, ...(await realModelParts({ kind: "text", length: 16, classes: 3 })), modelName: "word-net", modality: { input: "text", output: "classification" }, inputShape: [16], featureNames: undefined };
});

async function registerModel(env: Env, artifact: ModelArtifactFile): Promise<{ ref: ArtifactReference; assetId: string }> {
  const registered = await env.browserModels.registerBrowserModel("proj-1", artifact, { metadata: { targetColumn: "species" } });
  return { ref: { kind: "ModelArtifact", projectId: "proj-1", assetId: registered!.asset.id }, assetId: registered!.asset.id };
}

function decisionRef(env: Env, metadata: Record<string, unknown>, type: "gateDecision" | "evaluationRun" = "gateDecision"): ArtifactReference {
  const asset = env.projectStore.upsertAsset({ type, name: "decision", status: "ready", module: "modelBuilder", inputs: [], metadata }, "proj-1")!;
  return { kind: "Decision", projectId: "proj-1", assetId: asset.id };
}

const okWorker = predictingWorker(() => [0.9, 0.05, 0.05]);
const base: BuildPackageAdapterConfig = { projectId: "proj-1", targets: ["browserDemo", "modelFile"], smokeCheck: true };

function ctxFor(config: BuildPackageAdapterConfig, inputs: Record<string, ArtifactReference>, extra: Partial<ExecuteContext<BuildPackageAdapterConfig>> = {}, worker = okWorker): ExecuteContext<BuildPackageAdapterConfig> {
  return { projectId: "proj-1", definitionId: "def-1", runId: "run-1", nodeId: "node-1", attemptId: "a1", config, inputs, runtimeServices: { tfjsWorkerFactory: worker }, ...extra };
}

describe("deploy.buildPackage", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("builds the page, the model file and a manifest, stores them by hash, and registers a package asset", async () => {
    const env = await freshEnv();
    const { ref, assetId } = await registerModel(env, classifier);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }));
    expect(result.ok).toBe(true);
    const out = result.outputs.package;
    expect(out.kind).toBe("DeploymentPackage");

    const asset = env.projectStore.getAsset(out.assetId!, "proj-1")!;
    expect(asset.type).toBe("deploymentConfig");
    expect(asset.inputs).toEqual([assetId]);
    const pkg = env.packages.describePackage(asset)!;
    expect(pkg.targets).toEqual(["browserDemo", "modelFile"]);
    expect(pkg.files.map((f) => f.name)).toEqual(["flower-net-playground.html", "flower-net.dlway-model.json", "manifest.json"]);
    expect(pkg.smokeCheck?.status).toBe("passed");
    expect(out.contentHash).toBe(pkg.packageHash);

    // Every stored file reads back with the bytes it was hashed from.
    const html = await (await env.packages.readPackageFile("proj-1", pkg.files[0]))!.text();
    // The page is the deployment module's web app: its runtime, with the model (standard TF.js files) and its signature inside.
    expect(html).toContain("DLWAY.mountApp");
    expect(html).toContain('"model/model.json"');
    expect(html).toContain("sepal_length");
    expect(html).toContain("setosa");
    const manifest = JSON.parse(await (await env.packages.readPackageFile("proj-1", pkg.files[2]))!.text());
    expect(manifest.kind).toBe("dlway-deployment-package");
    expect(manifest.readiness).toBe("ready-to-use");
    expect(manifest.note).toContain("not a running endpoint");
    expect(manifest.files.map((f: { name: string }) => f.name)).toEqual(["flower-net-playground.html", "flower-net.dlway-model.json"]);
    expect(manifest.smokeCheck.status).toBe("passed");
  });

  it("packages the zip with every file", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }));
    const pkg = env.packages.describePackage(env.projectStore.getAsset(result.outputs.package.assetId!, "proj-1")!)!;
    const zip = await env.packages.buildPackageZip("proj-1", pkg);
    expect(zip).not.toBeNull();
    const { unzipSync } = await import("fflate");
    const entries = unzipSync(new Uint8Array(await zip!.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(["flower-net-playground.html", "flower-net.dlway-model.json", "manifest.json"]);
  });

  it("packages only the chosen targets", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const result = await env.buildPackageAdapter.execute(ctxFor({ ...base, targets: ["modelFile"], packageName: "My Model!" }, { model: ref }));
    const pkg = env.packages.describePackage(env.projectStore.getAsset(result.outputs.package.assetId!, "proj-1")!)!;
    expect(pkg.files.map((f) => f.name)).toEqual(["My-Model.dlway-model.json", "manifest.json"]);
  });

  it("reuses the earlier package when an identical one is rebuilt", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const first = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }));
    const second = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }));
    expect(second.outputs.package.assetId).toBe(first.outputs.package.assetId);
    expect(second.diagnostics[0]).toContain("identical package already existed");
    expect(env.packages.listPipelinePackages("proj-1")).toHaveLength(1);
  });

  it("fails without building anything when the smoke check fails", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const before = env.packages.listPipelinePackages("proj-1").length;
    const nan = predictingWorker(() => [Number.NaN, 0, 0]);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }, {}, nan));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Smoke check failed");
    expect(result.reason).toContain("No package was built");
    expect(env.packages.listPipelinePackages("proj-1")).toHaveLength(before);
  });

  it("fails on a wrong number of class scores", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }, {}, predictingWorker(() => [0.5, 0.5])));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("Expected 3 class scores, got 2");
  });

  it("skips the check when it is turned off, and says so in the package", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const nan = predictingWorker(() => [Number.NaN, 0, 0]);
    const result = await env.buildPackageAdapter.execute(ctxFor({ ...base, smokeCheck: false }, { model: ref }, {}, nan));
    expect(result.ok).toBe(true);
    const pkg = env.packages.describePackage(env.projectStore.getAsset(result.outputs.package.assetId!, "proj-1")!)!;
    expect(pkg.smokeCheck?.status).toBe("skipped");
  });

  /** Answers the blank-image script (a payload with the model and no rows) with one output row, and remembers what it was asked. */
  function blankImageWorker(answer: number[]) {
    const asked: { payload: Record<string, unknown>; code: string }[] = [];
    const factory = (): TfjsWorkerLike => {
      const worker: TfjsWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message: unknown) {
          const m = message as { id: string; code: string; payload: Record<string, unknown> };
          asked.push({ payload: m.payload, code: m.code });
          queueMicrotask(() => {
            worker.onmessage?.({ data: { type: "metrics", id: m.id, metrics: { kind: "predictions", offset: 0, predictions: [answer] } } });
            worker.onmessage?.({ data: { type: "done", id: m.id } });
          });
        },
        terminate() {},
      };
      queueMicrotask(() => worker.onmessage?.({ data: { type: "ready" } }));
      return worker;
    };
    return { factory, asked };
  }

  it("smoke-checks a model that takes image input with a blank picture of its size, and fails one that answers nonsense", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, imageModel);
    const blank = blankImageWorker([0.9, 0.05, 0.05]);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }, {}, blank.factory));
    expect(result.ok).toBe(true);
    expect(blank.asked).toHaveLength(1);
    expect(blank.asked[0].code).toContain("tf.zeros([1, ...artifact.inputShape])"); // no image files, no feature rows
    expect(blank.asked[0].payload).not.toHaveProperty("features");
    expect((blank.asked[0].payload.artifact as { inputShape: number[] }).inputShape).toEqual([8, 8, 1]);
    const pkg = env.packages.describePackage(env.projectStore.getAsset(result.outputs.package.assetId!, "proj-1")!)!;
    expect(pkg.smokeCheck?.status).toBe("passed");

    const broken = await env.buildPackageAdapter.execute(ctxFor({ ...base, packageName: "other" }, { model: ref }, {}, blankImageWorker([Number.NaN, 0, 0]).factory));
    expect(broken.ok).toBe(false);
    expect(broken.reason).toContain("Smoke check failed");
  });

  it("still refuses a smoke check it cannot run for a model that takes text input, and packages it when the check is off", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, textModel);
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref }));
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("can't smoke-check");
    const unchecked = await env.buildPackageAdapter.execute(ctxFor({ ...base, smokeCheck: false }, { model: ref }));
    expect(unchecked.ok).toBe(true);
  });

  it("accepts an approving decision for this model and records its summary", async () => {
    const env = await freshEnv();
    const { ref, assetId } = await registerModel(env, classifier);
    const decision = decisionRef(env, { approved: true, summary: "All 1 condition met.", modelAssetId: assetId });
    const result = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref, decision }));
    expect(result.ok).toBe(true);
    const asset = env.projectStore.getAsset(result.outputs.package.assetId!, "proj-1")!;
    expect(asset.inputs).toContain(decision.assetId);
    expect(asset.metadata.gateSummary).toBe("All 1 condition met.");
  });

  it("refuses a rejected decision, a decision for another model, and something that is not a decision", async () => {
    const env = await freshEnv();
    const { ref, assetId } = await registerModel(env, classifier);
    const rejected = await env.buildPackageAdapter.execute(
      ctxFor(base, { model: ref, decision: decisionRef(env, { approved: false, summary: "Accuracy 40.0%, needs >= 90.0%: not met.", modelAssetId: assetId }) }),
    );
    expect(rejected.ok).toBe(false);
    expect(rejected.reason).toContain("rejected this model");

    const other = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref, decision: decisionRef(env, { approved: true, summary: "ok", modelAssetId: "some-other-model" }) }));
    expect(other.ok).toBe(false);
    expect(other.reason).toContain("different model");

    const notGate = await env.buildPackageAdapter.execute(ctxFor(base, { model: ref, decision: decisionRef(env, { approved: true }, "evaluationRun") }));
    expect(notGate.ok).toBe(false);
    expect(notGate.reason).toContain("isn't connected to a quality gate");
  });

  it("fails clearly when the model input is missing or has no stored copy", async () => {
    const env = await freshEnv();
    const missing = await env.buildPackageAdapter.execute(ctxFor(base, {}));
    expect(missing.ok).toBe(false);
    const asset = env.projectStore.upsertAsset({ type: "modelArtifact", name: "disk-only", status: "ready", module: "modelBuilder", inputs: [], metadata: { storage: "disk" } }, "proj-1")!;
    const noCopy = await env.buildPackageAdapter.execute(ctxFor(base, { model: { kind: "ModelArtifact", projectId: "proj-1", assetId: asset.id } }));
    expect(noCopy.ok).toBe(false);
    expect(noCopy.reason).toContain("no stored copy");
  });

  it("stops when cancelled during the smoke check", async () => {
    const env = await freshEnv();
    const { ref } = await registerModel(env, classifier);
    const controller = new AbortController();
    const hang = predictingWorker(() => "hang");
    const pending = env.buildPackageAdapter.execute(ctxFor(base, { model: ref }, { cancellationSignal: controller.signal }, hang));
    setTimeout(() => controller.abort(), 20);
    const result = await pending;
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Cancelled.");
    expect(env.packages.listPipelinePackages("proj-1")).toHaveLength(0);
  });

  it("validates its settings", async () => {
    const env = await freshEnv();
    expect((await env.buildPackageAdapter.validate({ ...base, targets: [] })).ok).toBe(false);
    expect((await env.buildPackageAdapter.validate({ ...base, targets: ["modelFile", "modelFile"] })).ok).toBe(false);
    expect((await env.buildPackageAdapter.validate(base)).ok).toBe(true);
  });
});
