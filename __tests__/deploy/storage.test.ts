// Deployment's bundles in the Projects storage manager: one item per release, the shared runtime counted once, a delete through the one
// safe call (which gives back exactly what the release took), what the delete says it leaves alone, and the size check before a build.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { runChecks } from "@/lib/deploy/checks/run";
import type { StorageItem } from "@/lib/storage/types";
import { builtBundle } from "./helpers";

// These build bundles, and one of them compiles TypeScript: with the whole suite running at once they take longer than the default five seconds.
vi.setConfig({ testTimeout: 60_000 });

let lastEnv: { projectStore: { flushPendingProjectWrites(): Promise<void>; setActiveProjectId(id: string | null): void } } | null = null;

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("@/lib/dataHub/formats/index");
  const projectStore = await import("@/lib/project-store");
  await projectStore.initProjectStore();
  projectStore.ensureProject("proj-1", "proj-1");
  projectStore.setActiveProjectId("proj-1");
  const opfs = await import("@/lib/dataHub/storage/opfs");
  const records = await import("@/lib/deploy/records");
  const deployStorage = await import("@/lib/deploy/storage");
  const storage = await import("@/lib/storage");
  const env = { projectStore, opfs, records, deployStorage, storage };
  lastEnv = env;
  return env;
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const find = (items: StorageItem[], id: string) => items.find((item) => item.id === id);
const bundleItems = (items: StorageItem[]) => items.filter((item) => item.kind === "bundle");

/** Two deployments (a binary and a three-class model), the first built twice. Both bundles carry the same runtime files. */
async function fixture(env: Env) {
  const a = await builtBundle("binary");
  const b = await builtBundle("softmax");
  const checks = async (bundle: typeof a.bundle) => runChecks({ bundle, tf, findings: [] });
  const modelA = env.projectStore.upsertAsset({ type: "modelArtifact", name: "a-net", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
  const modelB = env.projectStore.upsertAsset({ type: "modelArtifact", name: "b-net", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
  const depA = env.records.ensureDeployment("proj-1", { modelAssetId: modelA.id, modelName: "a-net" })!;
  const depB = env.records.ensureDeployment("proj-1", { modelAssetId: modelB.id, modelName: "b-net" })!;
  const release = async (dep: typeof depA, x: typeof a, destination: "build" | "huggingface-space" = "build") => (await env.records.saveRelease("proj-1", dep.asset.id, x.bundle, await checks(x.bundle), { destination }))!;
  return { a, b, modelA, modelB, depA, depB, release };
}

describe("Deployment's bundles in the storage manager", () => {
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

  it("lists each release of a deployment under Deployment, once, with its role, and does not list the deployment a second time", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const build = await f.release(f.depA, f.a);
    const published = await f.release(f.depA, f.a, "huggingface-space");
    const report = await env.storage.scanProjectStorage("proj-1");

    const buildItem = find(report.items, `release:${f.depA.asset.id}:${build.id}`)!;
    const publishedItem = find(report.items, `release:${f.depA.asset.id}:${published.id}`)!;
    expect(buildItem).toMatchObject({ kind: "bundle", module: "deployment", title: "a-net" });
    expect(buildItem.subtitle).toContain("Unpublished build");
    expect(publishedItem.subtitle).toContain("Current release");
    expect(publishedItem.subtitle).toContain("Hugging Face Space");
    expect(publishedItem.subtitle).toContain(`${published.files.length} files`);
    expect(buildItem.target).toEqual({ view: "deploy", assetId: f.depA.asset.id });
    expect(buildItem.actions).toEqual(["delete"]);
    // The deployment's record is claimed by its releases, not listed again as a plain asset.
    expect(report.items.filter((item) => item.id === `asset:${f.depA.asset.id}`)).toEqual([]);
    // The modules still add up to the project's total.
    expect(report.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(report.totalBytes);
  });

  it("names a roll-back release by its place among those sent to the same destination", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const old = await f.release(f.depA, f.a, "huggingface-space");
    await new Promise((r) => setTimeout(r, 5));
    const newer = await f.release(f.depA, f.b, "huggingface-space");
    const deployment = env.records.getDeployment("proj-1", f.depA.asset.id)!;
    expect(env.deployStorage.roleOf(deployment.releases, newer)).toBe("Current release");
    expect(env.deployStorage.roleOf(deployment.releases, old)).toBe("Previous release");
  });

  it("counts the runtime every bundle carries once, and frees only what no other release names", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const a = await f.release(f.depA, f.a);
    const b = await f.release(f.depB, f.b);
    const report = await env.storage.scanProjectStorage("proj-1");
    const itemA = find(report.items, `release:${f.depA.asset.id}:${a.id}`)!;
    const itemB = find(report.items, `release:${f.depB.asset.id}:${b.id}`)!;

    expect(itemA.sharesWith.map((s) => s.id)).toContain(itemB.id);
    const runtimeBytes = a.files.find((file) => file.path === "runtime/dlway-runtime.js")!.size;
    expect(itemA.bytes - itemA.frees).toBeGreaterThanOrEqual(runtimeBytes); // the shared runtime stays when A goes
    expect(itemA.frees).toBeGreaterThan(0);
    // One runtime in the project, not two.
    const deployment = report.modules.find((m) => m.module === "deployment")!;
    expect(deployment.bytes).toBeLessThan(itemA.bytes + itemB.bytes);
  });

  it("deletes a release through the one safe call: its own files go, the other release's stay, the record is updated and the model is untouched", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const a = await f.release(f.depA, f.a);
    const b = await f.release(f.depB, f.b);
    const report = await env.storage.scanProjectStorage("proj-1");
    const itemA = find(report.items, `release:${f.depA.asset.id}:${a.id}`)!;

    const result = await env.storage.deleteStorageItem("proj-1", itemA);
    expect(result.ok).toBe(true);
    expect(result.freedBytes).toBeGreaterThan(0);

    expect(env.records.getDeployment("proj-1", f.depA.asset.id)!.releases).toEqual([]);
    expect(env.projectStore.getAsset(f.modelA.id, "proj-1")).toBeTruthy();
    const ownWeights = a.files.find((file) => file.path === "model/group1-shard1of1.bin")!;
    expect(await env.opfs.getBlobByHash("proj-1", ownWeights.hash)).toBeNull();
    // The other deployment's release still reads back whole, runtime included.
    expect(await env.records.readReleaseFiles("proj-1", b)).not.toBeNull();
    const after = await env.storage.scanProjectStorage("proj-1");
    expect(find(after.items, `release:${f.depB.asset.id}:${b.id}`)!.sharesWith).toEqual([]);
  });

  it("lists a deployment with no release yet as the plain record it is, and shows it again when its last release is deleted", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const before = await env.storage.scanProjectStorage("proj-1");
    expect(find(before.items, `asset:${f.depA.asset.id}`)).toBeDefined();
    expect(bundleItems(before.items)).toEqual([]);

    const release = await f.release(f.depA, f.a);
    const during = await env.storage.scanProjectStorage("proj-1");
    expect(find(during.items, `asset:${f.depA.asset.id}`)).toBeUndefined();
    await env.storage.deleteStorageItem("proj-1", find(during.items, `release:${f.depA.asset.id}:${release.id}`)!);
    const after = await env.storage.scanProjectStorage("proj-1");
    expect(find(after.items, `asset:${f.depA.asset.id}`)).toBeDefined();
  });

  it("says what a delete leaves alone: a published site, or the model", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const build = await f.release(f.depA, f.a);
    const published = await f.release(f.depA, f.a, "huggingface-space");
    const report = await env.storage.scanProjectStorage("proj-1");
    const buildPlan = await env.storage.describeDeletion("proj-1", find(report.items, `release:${f.depA.asset.id}:${build.id}`)!);
    const publishedPlan = await env.storage.describeDeletion("proj-1", find(report.items, `release:${f.depA.asset.id}:${published.id}`)!);
    expect(buildPlan.refusal).toBeNull();
    expect(buildPlan.note).toMatch(/Build the deployment again to get this back/);
    expect(publishedPlan.note).toMatch(/published from this release does not use this browser's copy/);
    expect(publishedPlan.note).toMatch(/model it was built from is not touched/);
  });

  it("refuses a release that was already removed, in words", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    const release = await f.release(f.depA, f.a);
    const report = await env.storage.scanProjectStorage("proj-1");
    const item = find(report.items, `release:${f.depA.asset.id}:${release.id}`)!;
    await env.records.dropRelease("proj-1", f.depA.asset.id, release.id);
    const result = await env.storage.deleteStorageItem("proj-1", item);
    expect(result).toMatchObject({ ok: false, message: "This release was already removed." });
  });
});

describe("room for a build", () => {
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

  /** The browser's own answer about its storage, which the in-memory shim lets a test set. */
  const browserSays = (usage: number, quota: number) => {
    Object.defineProperty(globalThis.navigator, "storage", { configurable: true, value: { ...(globalThis.navigator.storage as object), estimate: async () => ({ usage, quota }), persisted: async () => false } });
  };

  it("estimates a build from the model's weights: binary files, the runtime and page, and a single file's text copy", async () => {
    const env = await freshEnv();
    expect(env.deployStorage.estimateBuildBytes(0)).toBe(80 * 1024);
    expect(env.deployStorage.estimateBuildBytes(1_000_000)).toBe(Math.ceil(2_400_000 + 80 * 1024));
  });

  it("says yes when there is room, and does not scan the project to say so", async () => {
    const env = await freshEnv();
    browserSays(10_000_000, 1_000_000_000);
    const room = await env.deployStorage.roomForBuild("proj-1", 5_000_000);
    expect(room).toMatchObject({ ok: true, needed: 5_000_000, couldFree: [] });
    expect(room.usagePercent).toBeCloseTo(1, 5);
  });

  it("gives a browser that does not report its storage the benefit of the doubt", async () => {
    const env = await freshEnv();
    browserSays(0, 0);
    expect(await env.deployStorage.roomForBuild("proj-1", 9e12)).toMatchObject({ ok: true, free: 0 });
  });

  it("says no when there is not room, and what would make room: unpublished builds first, then the previous release", async () => {
    const env = await freshEnv();
    const f = await fixture(env);
    await f.release(f.depA, f.a, "huggingface-space");
    await new Promise((r) => setTimeout(r, 5));
    await f.release(f.depA, f.b, "huggingface-space");
    await f.release(f.depB, f.b); // an unpublished build of the other deployment
    browserSays(990_000, 1_000_000);

    const room = await env.deployStorage.roomForBuild("proj-1", 500_000);
    expect(room.ok).toBe(false);
    expect(room).toMatchObject({ needed: 500_000, free: 10_000 });
    expect(room.usagePercent).toBeCloseTo(99, 5);
    expect(room.couldFree.length).toBeGreaterThanOrEqual(2);
    expect(room.couldFree[0].subtitle).toMatch(/^Unpublished build/);
    expect(room.couldFree[1].subtitle).toMatch(/^Previous release/);
    expect(room.couldFree.every((item) => item.frees > 0)).toBe(true);
    // The current release is the last thing it would ever offer.
    expect(room.couldFree.at(-1)!.subtitle).not.toMatch(/^Unpublished/);
  });
});
