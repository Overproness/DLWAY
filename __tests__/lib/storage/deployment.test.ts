// Deployment in the storage manager: the packages pipelines build are listed as packages (their targets, the model they came from, their
// size), count once under Deployment, and are deleted through the project's own asset removal with what it leaves alone said in words.
// Two packages built from the same model share that model's file, so deleting one frees only what the other does not name.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { StorageItem } from "../../../lib/storage/types";

const artifact: ModelArtifactFile = {
  formatVersion: 1, kind: "model", modelName: "net", savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
  modality: { input: "tabular", output: "classification" }, inputShape: [2],
  featureNames: ["a", "b"], classNames: ["x", "y"], topology: { marker: "n".repeat(300) }, weightSpecs: [], weightDataBase64: "",
};

let lastEnv: { projectStore: { flushPendingProjectWrites(): Promise<void>; setActiveProjectId(id: string | null): void } } | null = null;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats/index");
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const browserModels = await import("../../../lib/ml/browserModels");
  const storage = await import("../../../lib/storage");
  const env = { projectStore, opfs, browserModels, storage };
  lastEnv = env;
  return env;
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

/** What the "Build package" step stores: the files in the blob store, the asset naming them and the model. */
async function addPackage(env: Env, modelAssetId: string, name: string, own: string, sharedModelFile: string, smoke: "passed" | "failed" = "passed") {
  const put = async (fileName: string, role: "browserDemo" | "modelFile" | "manifest", text: string, contentType: string) => {
    const stored = await env.opfs.putBlob("proj-1", new Blob([text], { type: contentType }));
    return { name: fileName, role, hash: stored.hash, size: stored.size, contentType };
  };
  const files = [await put(`${name}-playground.html`, "browserDemo", own.repeat(200), "text/html"), await put(`${name}.dlway-model.json`, "modelFile", sharedModelFile, "application/json")];
  files.push(await put("manifest.json", "manifest", JSON.stringify({ name, files }), "application/json"));
  const asset = env.projectStore.upsertAsset({
    type: "deploymentConfig", name: `${name}, package`, status: "ready", module: "deployment", inputs: [modelAssetId],
    metadata: { source: "pipeline", packageHash: files[2].hash, packageName: name, targets: ["browserDemo", "modelFile"], files, modelAssetId, modelName: "net", smokeCheck: { status: smoke, message: "ok" }, generatedAt: 1 },
  }, "proj-1")!;
  return { asset, files };
}

async function fixture(env: Env) {
  const model = (await env.browserModels.registerBrowserModel("proj-1", artifact))!;
  const modelFile = JSON.stringify(artifact).repeat(4);
  const a = await addPackage(env, model.asset.id, "weekly", "a", modelFile);
  const b = await addPackage(env, model.asset.id, "monthly", "b", modelFile, "failed");
  return { model, a, b };
}

const find = (items: StorageItem[], id: string) => items.find((item) => item.id === id);

describe("Deployment in the storage manager", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    await lastEnv?.projectStore.flushPendingProjectWrites();
    lastEnv?.projectStore.setActiveProjectId(null);
    lastEnv = null;
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists each package under Deployment, once, with what it holds and what it was built from", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");

    const weekly = find(report.items, `package:${f.a.asset.id}`)!;
    expect(weekly).toBeDefined();
    expect(weekly.kind).toBe("package");
    expect(weekly.module).toBe("deployment");
    expect(weekly.title).toBe("weekly, package");
    expect(weekly.subtitle).toContain("browser demo + model file");
    expect(weekly.subtitle).toContain("3 files");
    expect(weekly.subtitle).toContain("built from net");
    expect(weekly.subtitle).not.toContain("check");
    expect(find(report.items, `package:${f.b.asset.id}`)!.subtitle).toContain("check failed");

    // Not listed a second time as a plain asset, and the module and the project's totals still add up.
    expect(report.items.filter((item) => item.id === `asset:${f.a.asset.id}`)).toEqual([]);
    expect(report.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(report.totalBytes);
    const deployment = report.modules.find((m) => m.module === "deployment")!;
    expect(deployment.items).toBe(2);
    const fileBytes = (files: typeof f.a.files) => files.reduce((sum, file) => sum + file.size, 0);
    expect(weekly.bytes).toBeGreaterThanOrEqual(fileBytes(f.a.files));
  });

  it("frees only what the other package does not name, and says what a delete leaves alone", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const weekly = find(report.items, `package:${f.a.asset.id}`)!;
    const monthly = find(report.items, `package:${f.b.asset.id}`)!;

    // The model file is the same content in both: shared, so a delete gives back the page and the manifest, not that file.
    expect(weekly.sharesWith.map((other) => other.id)).toContain(monthly.id);
    const own = f.a.files[0].size + f.a.files[2].size;
    expect(weekly.frees).toBeGreaterThanOrEqual(own);
    expect(weekly.frees).toBeLessThan(weekly.bytes);

    const plan = await env.storage.describeDeletion("proj-1", weekly);
    expect(plan.refusal).toBeNull();
    expect(plan.note).toMatch(/already downloaded/);
    expect(plan.note).toMatch(/model it was built from is not touched/);
  });

  it("deletes the package, keeps the model and the other package's files, and gives back the bytes it said", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const weekly = find(report.items, `package:${f.a.asset.id}`)!;

    const result = await env.storage.deleteStorageItem("proj-1", weekly);
    expect(result.ok).toBe(true);
    expect(result.freedBytes).toBeGreaterThan(0);

    expect(env.projectStore.getProjectAssets("proj-1").some((asset) => asset.id === f.a.asset.id)).toBe(false);
    expect(env.projectStore.getProjectAssets("proj-1").some((asset) => asset.id === f.model.asset.id)).toBe(true);
    expect(await env.opfs.getBlobByHash("proj-1", f.a.files[0].hash)).toBeNull(); // its own page is gone
    expect(await env.opfs.getBlobByHash("proj-1", f.a.files[1].hash)).not.toBeNull(); // the model file the other package names stays
    expect(await env.opfs.getBlobByHash("proj-1", f.b.files[0].hash)).not.toBeNull();

    const after = await env.storage.scanProjectStorage("proj-1");
    expect(find(after.items, `package:${f.a.asset.id}`)).toBeUndefined();
    expect(find(after.items, `package:${f.b.asset.id}`)!.sharesWith).toEqual([]);
  });

  it("warns, when the model is deleted, that a package was built from it", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const model = report.items.find((item) => item.kind === "model")!;
    const plan = await env.storage.describeDeletion("proj-1", model);
    expect(plan.usedBy.join(" | ")).toContain("weekly, package");
    expect(plan.usedBy.join(" | ")).toContain("monthly, package");
    expect(f.model.asset.id).toBeTruthy();
  });

  it("says so when the package is already gone", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const report = await env.storage.scanProjectStorage("proj-1");
    const weekly = find(report.items, `package:${f.a.asset.id}`)!;
    env.projectStore.removeAsset(f.a.asset.id, "proj-1");
    const result = await env.storage.deleteStorageItem("proj-1", weekly);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/already removed/);
  });
});
