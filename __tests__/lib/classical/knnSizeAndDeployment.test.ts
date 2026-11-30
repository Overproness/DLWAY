// A k-nearest-neighbours model keeps its training rows, so its size is said when it is saved and capped with the reason; and a classical model is not packaged, with the reason,
// instead of being called damaged.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { churnRows, node, runClassicalScript } from "../../helpers/classicalHarness";
import { buildClassicalModelFile, KNN_MODEL_CAP_BYTES } from "../../../lib/ml/classical/file";
import type { ArtifactReference, ExecuteContext } from "../../../lib/pipelines/types";
import type { BuildPackageAdapterConfig } from "../../../lib/pipelines/adapters/buildPackageAdapter";

const data = churnRows(240).map((r) => ({ tenure: r.tenure, charges: r.charges, calls: r.calls, Churn: r.Churn }));

describe("a saved k-nearest-neighbours model", () => {
  const knn = runClassicalScript([node("knn", { k: 5 })], data, "Churn", { seed: 3 });
  const forest = runClassicalScript([node("random_forest", { numTrees: 5, maxDepth: 3 })], data, "Churn", { seed: 3 });
  const meta = { name: "m", targetColumn: "Churn", trainRows: 144 };

  it("says how big it is and that it keeps its training rows", () => {
    const built = buildClassicalModelFile(knn.payload, meta);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.note).toMatch(/keeps its \d+ training rows, so it takes [\d.]+ (KB|MB) \(up to 50 MB can be saved\)/);
  });

  it("says nothing about size for a model that does not keep its data", () => {
    const built = buildClassicalModelFile(forest.payload, meta);
    expect(built.ok).toBe(true);
    if (built.ok) expect(built.note).toBeUndefined();
  });

  it("is not saved above the cap, and the message says why and what to do", () => {
    const built = buildClassicalModelFile(knn.payload, { ...meta, capBytes: 1024 });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.message).toMatch(/keeps every one of its training rows/);
    expect(built.message).toMatch(/above the 1 KB a saved model may take/);
    expect(built.message).toMatch(/fewer rows/);
    expect(KNN_MODEL_CAP_BYTES).toBe(50 * 1024 * 1024);
  });
});

describe("deploying a classical model", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function freshEnv() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    projectStore.ensureProject("proj-1", "proj-1");
    const run = await import("../../../lib/ml/runEvaluation");
    const register = await import("../../../lib/ml/classical/register");
    const { buildPackageAdapter } = await import("../../../lib/pipelines/adapters/buildPackageAdapter");
    return { projectStore, run, register, buildPackageAdapter };
  }

  it("is refused by the package step with the reason, not called damaged", async () => {
    const env = await freshEnv();
    const script = runClassicalScript([node("knn", { k: 5 })], data, "Churn", { seed: 3 });
    const recorded = await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn knn" });
    expect(recorded.ok).toBe(true);
    // The run's message carries the size of the kept rows.
    expect(recorded.message).toMatch(/keeps its \d+ training rows/);
    const config: BuildPackageAdapterConfig = { projectId: "proj-1", targets: ["modelFile"], smokeCheck: false };
    const inputs: Record<string, ArtifactReference> = { model: { kind: "ModelArtifact", projectId: "proj-1", assetId: recorded.model!.id } };
    const ctx: ExecuteContext<BuildPackageAdapterConfig> = { projectId: "proj-1", definitionId: "d", runId: "r", nodeId: "n", attemptId: "a", config, inputs, runtimeServices: {} };
    const result = await env.buildPackageAdapter.execute(ctx);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/"Churn knn" is a knn model\. Pipeline packages, publish steps and the Copilot cover neural networks and Hugging Face models for now\. Deploy it as a web page/);
    expect(result.reason).not.toMatch(/damaged/);
  });

  it("is listed for the Deployment screen's note, with the reason", async () => {
    const env = await freshEnv();
    const script = runClassicalScript([node("random_forest", { numTrees: 5, maxDepth: 3 })], data, "Churn", { seed: 3 });
    await env.run.recordClassicalRun({ projectId: "proj-1", payload: script.payload, records: data, name: "Churn forest" });
    const listed = env.register.listClassicalModelAssets("proj-1");
    expect(listed.map((a) => a.name)).toEqual(["Churn forest"]);
    expect(env.register.classicalDeploymentRefusal("Churn forest", listed[0].metadata.algorithm)).toMatch(/random forest classifier model/);
    expect(env.register.classicalDeploymentRefusal("x")).toMatch(/classical-ML model/);
  });
});
