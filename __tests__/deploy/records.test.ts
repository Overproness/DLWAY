// Deployments and their releases, kept in a project: files by content hash with one reference each, so that a release shared
// nothing breaks when another is dropped, and an identical rebuild is the release that already exists.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { ReleaseRecord } from "@/lib/deploy/records";
import { runChecks } from "@/lib/deploy/checks/run";
import { builtBundle } from "./helpers";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("@/lib/project-store");
  const opfs = await import("@/lib/dataHub/storage/opfs");
  const records = await import("@/lib/deploy/records");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  projectStore.ensureProject("proj-1", "proj-1");
  return { projectStore, opfs, records };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const build = async (kind: "binary" | "softmax") => {
  const { artifact, bundle } = await builtBundle(kind);
  const checks = await runChecks({ bundle, tf, findings: [] });
  return { artifact, bundle, checks };
};

/** A model asset to deploy, so the deployment has something to be derived from. */
const modelAsset = (env: Env, name: string) =>
  env.projectStore.upsertAsset({ type: "modelArtifact", name, status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;

describe("lib/deploy/records.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("makes one deployment per model, derived from the model's asset, and finds it again", async () => {
    const env = await freshEnv();
    const model = modelAsset(env, "flower-net");
    const first = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "flower-net" })!;
    const again = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "flower-net", name: "ignored: it already exists" })!;
    expect(again.asset.id).toBe(first.asset.id);
    expect(first).toMatchObject({ name: "flower-net", modelAssetId: model.id, releases: [], corrections: {} });
    expect(first.asset).toMatchObject({ type: "deploymentConfig", module: "deployment", status: "draft", inputs: [model.id] });
    expect(env.projectStore.getAsset(model.id, "proj-1")!.outputs).toContain(first.asset.id);
    expect(env.records.listDeployments("proj-1").map((d) => d.asset.id)).toEqual([first.asset.id]);
    expect(env.records.findDeploymentForModel("proj-1", model.id)?.asset.id).toBe(first.asset.id);
    expect(env.records.findDeploymentForModel("proj-1", "nothing")).toBeNull();
  });

  it("is not mistaken for a pipeline package, and does not mistake one for itself", async () => {
    const env = await freshEnv();
    const model = modelAsset(env, "m");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    const packages = await import("@/lib/ml/deploymentPackages");
    expect(packages.isPipelinePackageAsset(deployment.asset)).toBe(false);
    const pkg = env.projectStore.upsertAsset({ type: "deploymentConfig", name: "p", status: "ready", module: "deployment", inputs: [], metadata: { source: "pipeline", packageHash: "x", files: [] } }, "proj-1")!;
    expect(env.records.isDeploymentAsset(pkg)).toBe(false);
    expect(env.records.listDeployments("proj-1")).toHaveLength(1);
  });

  it("stores a built bundle as a release, reads its files back byte for byte, and marks the deployment ready", async () => {
    const env = await freshEnv();
    const { bundle, checks } = await build("binary");
    const model = modelAsset(env, "m");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    const release = (await env.records.saveRelease("proj-1", deployment.asset.id, bundle, checks, { modelHash: "sha256-abc" }))!;

    expect(release).toMatchObject({ bundleHash: bundle.hash, destination: "build", modelHash: "sha256-abc", runtimeVersion: bundle.manifest.runtime.version, checks: { ok: true, summary: "4 checks passed." } });
    expect(release.files.map((f) => f.path)).toEqual(bundle.files.map((f) => f.path));
    // The blob store names a file by its plain SHA-256 (for files this size), which is what the test below looks files up by.
    expect(release.files.map((f) => f.hash)).toEqual(await Promise.all(bundle.files.map((f) => hashOf(f.bytes))));
    expect(release.totalBytes).toBe(bundle.files.reduce((sum, f) => sum + f.bytes.length, 0));

    const read = (await env.records.readReleaseFiles("proj-1", release))!;
    expect(read.map((f) => f.path)).toEqual(bundle.files.map((f) => f.path));
    read.forEach((file, i) => expect(Array.from(file.bytes)).toEqual(Array.from(bundle.files[i].bytes)));
    expect(env.records.getDeployment("proj-1", deployment.asset.id)).toMatchObject({ asset: { status: "ready" }, releases: [{ id: release.id }] });
  });

  it("leaves a deployment a draft when its checks did not pass, and still keeps the release for inspection", async () => {
    const env = await freshEnv();
    const { bundle } = await build("binary");
    const model = modelAsset(env, "m");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    const failing = { results: [], ok: false, summary: "Loads in the runtime: it did not." };
    const release = (await env.records.saveRelease("proj-1", deployment.asset.id, bundle, failing))!;
    expect(release.checks).toEqual({ ok: false, summary: "Loads in the runtime: it did not." });
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.asset.status).toBe("draft");
  });

  it("does not store an identical bundle twice", async () => {
    const env = await freshEnv();
    const { bundle, checks } = await build("binary");
    const model = modelAsset(env, "m");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: model.id, modelName: "m" })!;
    const first = (await env.records.saveRelease("proj-1", deployment.asset.id, bundle, checks))!;
    const second = (await env.records.saveRelease("proj-1", deployment.asset.id, bundle, checks))!;
    expect(second.id).toBe(first.id);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.releases).toHaveLength(1);
    // One reference per file, not two: dropping the one release lets the collection take every file.
    await env.records.dropRelease("proj-1", deployment.asset.id, first.id);
    await env.opfs.gcProject("proj-1");
    for (const file of first.files) expect(await env.opfs.getBlobByHash("proj-1", file.hash)).toBeNull();
  });

  it("shares files between releases, and drops one without breaking the other", async () => {
    const env = await freshEnv();
    const a = await build("binary");
    const b = await build("softmax");
    const deploymentA = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "a").id, modelName: "a" })!;
    const deploymentB = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "b").id, modelName: "b" })!;
    const releaseA = (await env.records.saveRelease("proj-1", deploymentA.asset.id, a.bundle, a.checks))!;
    const releaseB = (await env.records.saveRelease("proj-1", deploymentB.asset.id, b.bundle, b.checks))!;

    const runtimeA = releaseA.files.find((f) => f.path === "runtime/dlway-runtime.js")!;
    const runtimeB = releaseB.files.find((f) => f.path === "runtime/dlway-runtime.js")!;
    expect(runtimeA.hash).toBe(runtimeB.hash); // the same runtime file, stored once

    await env.records.dropRelease("proj-1", deploymentA.asset.id, releaseA.id);
    await env.opfs.gcProject("proj-1");
    expect(await env.opfs.getBlobByHash("proj-1", runtimeB.hash)).not.toBeNull(); // still needed by B
    const stillThere = (await env.records.readReleaseFiles("proj-1", releaseB))!;
    expect(stillThere).toHaveLength(b.bundle.files.length);
    const ownToA = releaseA.files.find((f) => f.path === "model/group1-shard1of1.bin")!;
    expect(await env.opfs.getBlobByHash("proj-1", ownToA.hash)).toBeNull(); // only A used it
  });

  it("reads a release as missing when one of its files is gone", async () => {
    const env = await freshEnv();
    const { bundle, checks } = await build("binary");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "m").id, modelName: "m" })!;
    const release = (await env.records.saveRelease("proj-1", deployment.asset.id, bundle, checks))!;
    await env.opfs.clearBlobReferences("proj-1", release.files[3].hash);
    await env.opfs.gcProject("proj-1");
    expect(await env.records.readReleaseFiles("proj-1", release)).toBeNull();
  });

  it("gives back the references already taken when storing a file fails part way", async () => {
    const env = await freshEnv();
    const { bundle, checks } = await build("binary");
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "m").id, modelName: "m" })!;
    const real = env.opfs.putBlob;
    let calls = 0;
    const spy = vi.spyOn(env.opfs, "putBlob").mockImplementation(async (...args: Parameters<typeof real>) => {
      if (++calls === 4) throw new Error("The disk is full.");
      return real(...args);
    });
    await expect(env.records.saveRelease("proj-1", deployment.asset.id, bundle, checks)).rejects.toThrow("The disk is full.");
    spy.mockRestore();
    await env.opfs.gcProject("proj-1");
    // Nothing the failed release stored is left behind, and the deployment has no release.
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.releases).toEqual([]);
    for (const file of bundle.files.slice(0, 3)) expect(await env.opfs.getBlobByHash("proj-1", await hashOf(file.bytes))).toBeNull();
  });

  it("keeps what a person edited about the signature", async () => {
    const env = await freshEnv();
    const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "m").id, modelName: "m" })!;
    expect(env.records.saveCorrections("proj-1", deployment.asset.id, { classNames: ["no", "yes"], modality: { output: "classification" } })).toBe(true);
    expect(env.records.getDeployment("proj-1", deployment.asset.id)!.corrections).toEqual({ classNames: ["no", "yes"], modality: { output: "classification" } });
    expect(env.records.saveCorrections("proj-1", "missing", {})).toBe(false);
  });
});

/** The blob store's hash of some bytes (a single chunk: plain SHA-256). */
async function hashOf(bytes: Uint8Array): Promise<string> {
  const { sha256 } = await import("@/lib/deploy/bundle/files");
  return sha256(bytes);
}

describe("trimming", () => {
  const release = (id: string, destination: ReleaseRecord["destination"], builtAt: number): ReleaseRecord => ({
    id, bundleHash: id, runtimeVersion: "v", modelHash: null, builtAt, destination, checks: { ok: true, summary: "" }, files: [], totalBytes: 0,
  });

  it("keeps the latest unpublished build and, for each destination, the current release and the one before it", async () => {
    const { releasesToTrim } = await import("@/lib/deploy/records");
    const all = [
      release("b1", "build", 1), release("b2", "build", 2), release("b3", "build", 3),
      release("h1", "huggingface-space", 4), release("h2", "huggingface-space", 5), release("h3", "huggingface-space", 6),
      release("g1", "github-pages", 7),
    ];
    expect(releasesToTrim(all).map((r) => r.id).sort()).toEqual(["b1", "b2", "h1"]);
  });

  it("drops nothing a policy asks to keep, and the policy can be changed", async () => {
    const { releasesToTrim } = await import("@/lib/deploy/records");
    const all = [release("b1", "build", 1), release("b2", "build", 2), release("b3", "build", 3)];
    expect(releasesToTrim(all, { publishedPerDestination: 2, unpublishedBuilds: 3 })).toEqual([]);
    expect(releasesToTrim(all, { publishedPerDestination: 2, unpublishedBuilds: 0 }).map((r) => r.id).sort()).toEqual(["b1", "b2", "b3"]);
    expect(releasesToTrim([])).toEqual([]);
  });

  it("drops the older builds of a deployment from storage, and keeps the newest readable", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    installLocalStorageShim();
    installOpfsShim();
    try {
      const env = await freshEnv();
      const a = await build("binary");
      const b = await build("softmax");
      const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "m").id, modelName: "m" })!;
      const older = (await env.records.saveRelease("proj-1", deployment.asset.id, a.bundle, a.checks))!;
      await new Promise((r) => setTimeout(r, 5));
      const newer = (await env.records.saveRelease("proj-1", deployment.asset.id, b.bundle, b.checks))!;
      const dropped = await env.records.trimReleases("proj-1", deployment.asset.id);
      expect(dropped.map((r) => r.id)).toEqual([older.id]);
      expect(env.records.getDeployment("proj-1", deployment.asset.id)!.releases.map((r) => r.id)).toEqual([newer.id]);
      await env.opfs.gcProject("proj-1");
      expect(await env.records.readReleaseFiles("proj-1", newer)).not.toBeNull();
      expect(await env.opfs.getBlobByHash("proj-1", older.files.find((f) => f.path === "model/group1-shard1of1.bin")!.hash)).toBeNull();
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });

  it("removes a deployment with everything it held", async () => {
    installLocalStorageShim();
    installOpfsShim();
    try {
      const env = await freshEnv();
      const a = await build("binary");
      const deployment = env.records.ensureDeployment("proj-1", { modelAssetId: modelAsset(env, "m").id, modelName: "m" })!;
      const release = (await env.records.saveRelease("proj-1", deployment.asset.id, a.bundle, a.checks))!;
      expect(await env.records.removeDeployment("proj-1", deployment.asset.id)).toBe(true);
      await env.opfs.gcProject("proj-1");
      expect(env.records.listDeployments("proj-1")).toEqual([]);
      expect(await env.opfs.getBlobByHash("proj-1", release.files[0].hash)).toBeNull();
      expect(await env.records.removeDeployment("proj-1", deployment.asset.id)).toBe(false);
    } finally {
      uninstallLocalStorageShim();
      uninstallOpfsShim();
    }
  });
});
