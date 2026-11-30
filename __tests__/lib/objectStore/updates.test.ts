// Keeping a bucket dataset current (W7): what a check finds (added under a folder taken whole, changed, removed), and a pull that makes the next version downloading only what changed.
// The plan's bar: "changing one file out of a thousand downloads one file". Real dataset store, IndexedDB and OPFS shims, an in-memory bucket.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeS3 } from "../../helpers/fakeS3";
import { diffBucket, describeDiff, hasChanges } from "../../../lib/objectStore/updates";
import type { BucketObjectRef } from "../../../lib/dataHub/model/types";
import type { BucketImportJobInput } from "../../../lib/objectStore/importJob";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";

const PROJECT = "proj-pull";
const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const rec = (key: string, size: number, etag: string, path = key): BucketObjectRef => ({ key, size, etag, lastModified: null, path });
const entry = (key: string, size: number, etag: string) => ({ key, size, etag, lastModified: null });

describe("what a check finds", () => {
  it("names changed and removed files, and new ones only inside a folder that was taken whole", () => {
    const ref = { prefix: "lake/", folders: ["lake/images/"], objects: [rec("lake/images/a.jpg", 10, "e1", "images/a.jpg"), rec("lake/images/b.jpg", 10, "e2", "images/b.jpg"), rec("lake/notes.csv", 5, "e3", "notes.csv")] };
    const listed = [entry("lake/images/a.jpg", 10, "e1"), entry("lake/images/b.jpg", 12, "e9"), entry("lake/images/c.jpg", 7, "e4"), entry("lake/other.csv", 3, "e5")];
    const diff = diffBucket(ref, listed);
    expect(diff.changed.map((o) => o.path)).toEqual(["images/b.jpg"]);
    expect(diff.added.map((o) => o.path)).toEqual(["images/c.jpg"]);
    expect(diff.removed.map((o) => o.key)).toEqual(["lake/notes.csv"]);
    expect(diff.unchanged.map((o) => o.key)).toEqual(["lake/images/a.jpg"]);
    expect(diff.bytesToFetch).toBe(19);
    expect(describeDiff(diff)).toBe("1 changed, 1 new, 1 removed in the bucket since this version.");
    // lake/other.csv sits next to files picked one by one, not in a folder taken whole: it is not "added"
    expect(diff.added.some((o) => o.key === "lake/other.csv")).toBe(false);
  });

  it("says up to date when nothing moved, and counts a size change without an ETag", () => {
    const ref = { prefix: "", objects: [rec("a.csv", 5, ""), rec("b.csv", 5, "x")] };
    expect(hasChanges(diffBucket(ref, [entry("a.csv", 5, "zzz"), entry("b.csv", 5, "x")]))).toBe(false);
    expect(diffBucket(ref, [entry("a.csv", 6, ""), entry("b.csv", 5, "x")]).changed).toHaveLength(1);
    expect(describeDiff(diffBucket(ref, [entry("a.csv", 5, ""), entry("b.csv", 5, "x")]))).toBe("Up to date with the bucket.");
  });
});

describe("pulling changes as the next version", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    const { setActiveProjectId } = await import("../../../lib/project-store");
    setActiveProjectId(null);
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  async function fresh() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
    const { ingestFolderAsDataset } = await import("../../../lib/dataHub/ingestFolderDataset");
    const { runBucketImport } = await import("../../../lib/objectStore/importJob");
    const updates = await import("../../../lib/objectStore/updates");
    const connections = await import("../../../lib/objectStore/connections");
    const { getBlobByHash } = await import("../../../lib/dataHub/storage/opfs");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId(PROJECT);
    await useDatasetStore.getState().load(PROJECT);
    return { useDatasetStore, ingestFolderAsDataset, runBucketImport, updates, connections, getBlobByHash };
  }
  const ctx = () => ({ job: {} as never, signal: new AbortController().signal, report: () => undefined, log: () => undefined });
  const connectionFor = (store: FakeS3): ObjectStoreConnection => ({ id: "conn-1", name: "Lake", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: store.bucket, allowWrites: false, createdAt: 1 });

  it("changing one file out of a thousand downloads that one file; a new one is added, a removed one dropped", async () => {
    const env = await fresh();
    const store = new FakeS3();
    const keys = Array.from({ length: 1000 }, (_, i) => `lake/rows/r${String(i).padStart(4, "0")}.csv`);
    for (const key of keys) store.put(key, `id\n${key.slice(-8, -4)}\n`);
    await env.connections.saveConnection(connectionFor(store), SECRET, { remember: true });
    const input: BucketImportJobInput = {
      bucketImport: true,
      mode: "import",
      connectionId: "conn-1",
      datasetName: "rows",
      prefix: "lake/",
      folders: ["lake/rows/"],
      objects: keys.map((key) => ({ key, size: store.objects.get(key)!.bytes.byteLength, etag: store.objects.get(key)!.etag, lastModified: store.objects.get(key)!.lastModified })),
    };
    const { datasetId } = await env.runBucketImport(ctx() as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: env.ingestFolderAsDataset, fetchImpl: store.fetch, sleep: async () => undefined });
    const first = env.useDatasetStore.getState().versions[env.useDatasetStore.getState().datasets[datasetId].currentVersionId];
    expect(first.bucketRef?.folders).toEqual(["lake/rows/"]);

    store.put("lake/rows/r0500.csv", "id\nCHANGED\n", { etag: "new-etag" });
    store.put("lake/rows/r9999.csv", "id\nNEW\n");
    store.objects.delete("lake/rows/r0001.csv");

    const diff = await env.updates.checkBucket(first.bucketRef!, { fetchImpl: store.fetch });
    expect(diff.changed.map((o) => o.key)).toEqual(["lake/rows/r0500.csv"]);
    expect(diff.added.map((o) => o.key)).toEqual(["lake/rows/r9999.csv"]);
    expect(diff.removed.map((o) => o.key)).toEqual(["lake/rows/r0001.csv"]);

    store.requests.length = 0;
    const pulled = await env.updates.runBucketPull(ctx() as never, { bucketPull: true, datasetId, versionId: first.id }, { projectId: PROJECT, fetchImpl: store.fetch, sleep: async () => undefined });
    const reads = store.requests.filter((r) => r.url.pathname.includes("/lake/rows/r"));
    expect(reads.map((r) => decodeURIComponent(r.url.pathname)).sort()).toEqual(["/data/lake/rows/r0500.csv", "/data/lake/rows/r9999.csv"]);

    const state = env.useDatasetStore.getState();
    const next = state.versions[state.datasets[datasetId].currentVersionId];
    expect(next.id).toBe(pulled.versionId);
    expect(next).toMatchObject({ createdBy: "sync", versionNumber: 2, parentVersionId: first.id });
    expect(next.label).toMatch(/1 changed, 1 added, 1 removed/);
    const assets = await state.listAllAssets(next.treeId);
    const files = assets.filter((a) => a.kind === "file");
    expect(files).toHaveLength(1000);
    expect(files.some((a) => a.path === "rows/r0001.csv")).toBe(false);
    const changedAsset = files.find((a) => a.path === "rows/r0500.csv")!;
    expect(await (await env.getBlobByHash(PROJECT, changedAsset.blob!.hash))!.text()).toBe("id\nCHANGED\n");
    const before = (await state.listAllAssets(first.treeId)).find((a) => a.path === "rows/r0002.csv")!;
    expect(files.find((a) => a.path === "rows/r0002.csv")!.blob!.hash).toBe(before.blob!.hash); // kept, not downloaded again

    // the dataset now records the bucket as it is
    expect(next.bucketRef?.objects).toHaveLength(1000);
    expect(next.bucketRef?.objects.find((o) => o.key === "lake/rows/r0500.csv")).toMatchObject({ etag: "new-etag", hash: changedAsset.blob!.hash });
    expect(env.updates.hasChanges(await env.updates.checkBucket(next.bucketRef!, { fetchImpl: store.fetch }))).toBe(false);
  }, 120_000);

  it("refuses to pull onto a version that is no longer the current one", async () => {
    const env = await fresh();
    await expect(env.updates.runBucketPull(ctx() as never, { bucketPull: true, datasetId: "nope", versionId: "v" }, { projectId: PROJECT })).rejects.toThrow(/no longer here/);
  });
});
