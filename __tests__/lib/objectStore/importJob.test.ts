// The bucket import job, end to end: a fake bucket, the real OPFS and IndexedDB shims, the real dataset store and the real folder ingest. What is checked is what a person would find: a
// dataset with the folder layout of what they picked, where it came from, no key anywhere it should not be, and nothing half-made when something goes wrong.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, setOpfsWriteFailure, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeS3, patterned } from "../../helpers/fakeS3";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";
import type { BucketImportJobInput, BucketImportObject } from "../../../lib/objectStore/importJob";

const PROJECT = "proj-bucket";
const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("../../../lib/dataHub/ingestFolderDataset");
  const { runBucketImport } = await import("../../../lib/objectStore/importJob");
  const connections = await import("../../../lib/objectStore/connections");
  const { openStudioDb } = await import("../../../lib/idb/schema");
  const { get: idbGet, getAll } = await import("../../../lib/idb/db");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  return { projectStore, useDatasetStore, ingestFolderAsDataset, runBucketImport, connections, openStudioDb, idbGet, getAll };
}

const connectionFor = (store: FakeS3, extra: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({ id: "conn-1", name: "Lake", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: store.bucket, allowWrites: false, createdAt: 1, ...extra });
const objectsOf = (store: FakeS3, keys: string[]): BucketImportObject[] =>
  keys.map((key) => {
    const o = store.objects.get(key)!;
    return { key, size: o.bytes.byteLength, etag: o.etag, lastModified: o.lastModified };
  });

function makeCtx(signal = new AbortController().signal) {
  const reports: Record<string, unknown>[] = [];
  const logs: string[] = [];
  return { ctx: { job: {} as never, signal, report: (p: Record<string, unknown>) => void reports.push(p), log: (_level: string, message: string) => void logs.push(message) }, reports, logs };
}

describe("importing from a bucket", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    setOpfsWriteFailure(null);
    const { setActiveProjectId } = await import("../../../lib/project-store");
    setActiveProjectId(null);
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("turns a folder of the bucket into one dataset that keeps its layout, and records where it came from", async () => {
    const { useDatasetStore, ingestFolderAsDataset, runBucketImport, connections, openStudioDb, idbGet } = await fresh();
    const store = new FakeS3();
    store.put("coco/annotations/instances.json", '{"images":[]}');
    store.put("coco/images/a.jpg", patterned(300, 1));
    store.put("coco/images/b.jpg", patterned(400, 2));
    store.put("elsewhere/not-picked.csv", "x");
    await connections.saveConnection(connectionFor(store), SECRET, { remember: true });

    const keys = ["coco/annotations/instances.json", "coco/images/a.jpg", "coco/images/b.jpg"];
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "coco", prefix: "coco/", objects: objectsOf(store, keys) };
    const { ctx, reports, logs } = makeCtx();
    const addFile = vi.fn();
    const streamed: string[] = [];
    const watched: typeof ingestFolderAsDataset = (projectId, name, files, ...rest) => {
      for (const f of files) {
        const original = f.file.stream.bind(f.file);
        f.file.stream = () => (streamed.push(f.relativePath), original());
      }
      return ingestFolderAsDataset(projectId, name, files, ...rest);
    };
    const result = await runBucketImport(ctx as never, input, { projectId: PROJECT, addFile, ingestFolder: watched, fetchImpl: store.fetch, sleep: async () => undefined });

    expect(addFile).not.toHaveBeenCalled();
    const state = useDatasetStore.getState();
    const dataset = state.datasets[result.datasetId];
    expect(dataset).toMatchObject({ name: "coco", origin: "cloud_storage" });
    const version = state.versions[dataset.currentVersionId];
    expect(version.stats.fileCount).toBe(3);
    expect(version.bucketRef).toMatchObject({ provider: "s3", connectionId: "conn-1", connectionName: "Lake", bucket: "data", endpoint: store.endpoint, region: "us-east-1", prefix: "coco/", mode: "import" });
    expect(version.bucketRef!.objects.map((o) => o.path).sort()).toEqual(["annotations/instances.json", "images/a.jpg", "images/b.jpg"]);
    expect(version.bucketRef!.objects.find((o) => o.key === "coco/images/a.jpg")).toMatchObject({ size: 300, etag: store.objects.get("coco/images/a.jpg")!.etag, hash: expect.any(String) });

    // the dataset's own file tree has the folder layout of what was picked, and the bytes are what the bucket held
    expect((await state.listChildren(version.treeId, "annotations")).map((a) => a.path)).toEqual(["annotations/instances.json"]);
    const images = await state.listChildren(version.treeId, "images");
    expect(images.map((a) => a.path).sort()).toEqual(["images/a.jpg", "images/b.jpg"]);
    expect(images.find((a) => a.path === "images/a.jpg")!.blob).toMatchObject({ size: 300, hash: version.bucketRef!.objects.find((o) => o.key === "coco/images/a.jpg")!.hash });
    const db = await openStudioDb();
    const row = await idbGet<{ refCount: number }>(db, "blobs", [PROJECT, version.bucketRef!.objects[1].hash!]);
    expect(row?.refCount).toBe(1); // the dataset's reference; the download's was dropped
    // the library step took each downloaded blob as it was: no file was read through again to be stored a second time
    expect(streamed).toEqual([]);

    // nothing but the bucket was asked, and no key or link reached what the job reports
    expect(new Set(store.requests.map((r) => r.url.host))).toEqual(new Set(["store.test"]));
    const said = JSON.stringify({ reports, logs, input });
    for (const leaked of [SECRET.secretAccessKey, SECRET.accessKeyId, "X-Amz", "Signature"]) expect(said).not.toContain(leaked);
    expect(logs.at(-1)).toMatch(/Imported 3 files from data/);
  });

  it("sends one picked file through the normal single-file import, named for itself", async () => {
    const { runBucketImport, connections, ingestFolderAsDataset, useDatasetStore } = await fresh();
    const store = new FakeS3();
    store.put("deep/er/sales.csv", "id,amount\n1,10\n2,20\n");
    await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
    let received: File | null = null;
    const addFile = vi.fn(async (file: File) => {
      received = file;
      const made = await ingestFolderAsDataset(PROJECT, file.name, [{ file, relativePath: file.name }]);
      return { id: made.datasetId };
    });
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "sales", prefix: "deep/er/", objects: objectsOf(store, ["deep/er/sales.csv"]) };
    const { ctx } = makeCtx();
    const result = await runBucketImport(ctx as never, input, { projectId: PROJECT, addFile, ingestFolder: vi.fn(), fetchImpl: store.fetch });
    expect(addFile).toHaveBeenCalledTimes(1);
    expect(received!.name).toBe("sales.csv");
    expect(await received!.text()).toBe("id,amount\n1,10\n2,20\n");
    const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[result.datasetId].currentVersionId];
    expect(version.bucketRef?.objects).toHaveLength(1);
    expect(useDatasetStore.getState().datasets[result.datasetId].origin).toBe("cloud_storage");
  });

  it("reads a public bucket with nothing signed", async () => {
    const { runBucketImport, connections, ingestFolderAsDataset } = await fresh();
    const store = new FakeS3();
    store.put("open/a.csv", "1");
    store.put("open/b.csv", "2");
    await connections.saveConnection(connectionFor(store, { anonymous: true }), null, { remember: true });
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "open", prefix: "open/", objects: objectsOf(store, ["open/a.csv", "open/b.csv"]) };
    await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch });
    expect(store.requests.every((r) => ![...r.url.searchParams.keys()].some((k) => k.startsWith("X-Amz")))).toBe(true);
  });

  it("fetches small files several at a time, never more than six", async () => {
    const { runBucketImport, connections, ingestFolderAsDataset } = await fresh();
    const store = new FakeS3();
    store.readDelayMs = 15;
    const keys = Array.from({ length: 14 }, (_, i) => `many/${String(i).padStart(2, "0")}.csv`);
    for (const [i, key] of keys.entries()) store.put(key, `row-${i}\n`);
    await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "many", prefix: "many/", objects: objectsOf(store, keys) };
    await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch });
    expect(store.maxInFlight).toBeGreaterThan(1);
    expect(store.maxInFlight).toBeLessThanOrEqual(6);
  });

  it("rides out a dropped connection on one small file among many, once the bucket has answered (seen at scale on a real bucket)", async () => {
    const { runBucketImport, connections, ingestFolderAsDataset, useDatasetStore } = await fresh();
    const store = new FakeS3();
    const keys = Array.from({ length: 30 }, (_, i) => `many/${String(i).padStart(2, "0")}.csv`);
    for (const [i, key] of keys.entries()) store.put(key, `row-${i}\n`);
    // a browser reports a dropped connection as it reports a missing CORS rule
    store.fail((r) => r.url.pathname.endsWith("/many/20.csv"), "cors", 1);
    await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "many", prefix: "many/", objects: objectsOf(store, keys) };
    const { ctx, logs } = makeCtx();
    const result = await runBucketImport(ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch, sleep: async () => undefined });
    const state = useDatasetStore.getState();
    expect(state.versions[state.datasets[result.datasetId].currentVersionId].stats.fileCount).toBe(30);
    expect(logs.some((l) => /many\/20\.csv failed .*trying again/.test(l))).toBe(true);
  });

  it("reads a big object in parts and one big object at a time", async () => {
    const { runBucketImport, connections, ingestFolderAsDataset, useDatasetStore } = await fresh();
    const store = new FakeS3();
    const big = patterned(33 * 1024 * 1024 + 7, 5); // over the 32 MiB that counts as big
    store.put("big/a.bin", big);
    store.put("big/b.bin", patterned(33 * 1024 * 1024, 6));
    store.readDelayMs = 2;
    await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
    const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "big", prefix: "big/", objects: objectsOf(store, ["big/a.bin", "big/b.bin"]) };
    const result = await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch });
    expect(store.maxInFlight).toBe(1); // the two big ones took turns
    expect(store.requests.filter((r) => r.headers.range && r.url.pathname.endsWith("a.bin")).length).toBeGreaterThanOrEqual(5); // 8 MiB parts
    const version = useDatasetStore.getState().versions[useDatasetStore.getState().datasets[result.datasetId].currentVersionId];
    expect(version.stats.totalBytes).toBe(big.byteLength + 33 * 1024 * 1024);
  }, 120_000);

  describe("when something goes wrong", () => {
    it("leaves no half-made dataset when a file cannot be read, and gives back what it had downloaded", async () => {
      const { useDatasetStore, runBucketImport, connections, ingestFolderAsDataset, openStudioDb, getAll } = await fresh();
      const store = new FakeS3();
      store.put("p/a.csv", "aaa");
      store.put("p/b.csv", "bbb");
      await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
      const objects = objectsOf(store, ["p/a.csv", "p/b.csv"]);
      store.objects.delete("p/b.csv"); // gone from the bucket since it was listed
      store.readDelayFor = (key) => (key === "p/b.csv" ? 80 : 0); // so that a.csv has been stored by the time b.csv fails
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "p", prefix: "p/", objects };
      const error = await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: "not-found" });
      expect(Object.keys(useDatasetStore.getState().datasets)).toHaveLength(0);
      // what was downloaded before the failure is given back: no blob is left holding a reference for a dataset that does not exist
      const db = await openStudioDb();
      const blobs = await getAll<{ refCount: number }>(db, "blobs");
      expect(blobs).toHaveLength(1);
      expect(blobs[0].refCount).toBe(0);
    });

    it("stops when the object was replaced since it was listed", async () => {
      const { useDatasetStore, runBucketImport, connections, ingestFolderAsDataset } = await fresh();
      const store = new FakeS3();
      store.put("p/a.csv", "aaa");
      await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
      const objects = objectsOf(store, ["p/a.csv"]);
      store.put("p/a.csv", "aaa-new-version", { etag: "replaced" });
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "p", prefix: "p/", objects };
      const error = await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: "changed" });
      expect(Object.keys(useDatasetStore.getState().datasets)).toHaveLength(0);
    });

    it("stops cleanly when cancelled part-way", async () => {
      const { useDatasetStore, runBucketImport, connections, ingestFolderAsDataset } = await fresh();
      const store = new FakeS3();
      store.readDelayMs = 20;
      const keys = Array.from({ length: 12 }, (_, i) => `c/${i}.csv`);
      for (const key of keys) store.put(key, `x-${key}`);
      await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
      const controller = new AbortController();
      store.onRead = (_r, n) => {
        if (n === 4) controller.abort(new DOMException("cancelled", "AbortError"));
      };
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "c", prefix: "c/", objects: objectsOf(store, keys) };
      const error = await runBucketImport(makeCtx(controller.signal).ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e);
      expect(error).toMatchObject({ name: "AbortError" });
      expect(Object.keys(useDatasetStore.getState().datasets)).toHaveLength(0);
      expect(store.requests.length).toBeLessThan(12);
    });

    it("says the browser is out of room when storage is full", async () => {
      const { useDatasetStore, runBucketImport, connections, ingestFolderAsDataset } = await fresh();
      const store = new FakeS3();
      store.put("s/a.csv", "aaa");
      await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
      setOpfsWriteFailure(new DOMException("quota", "QuotaExceededError"));
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "s", prefix: "s/", objects: objectsOf(store, ["s/a.csv"]) };
      const error = (await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/run out of storage space/);
      expect(Object.keys(useDatasetStore.getState().datasets)).toHaveLength(0);
    });

    it("asks for the key again when this browser does not hold it", async () => {
      const { runBucketImport, connections, ingestFolderAsDataset } = await fresh();
      const store = new FakeS3();
      store.put("k/a.csv", "aaa");
      await connections.saveConnection(connectionFor(store), null, { remember: true }); // a connection with no key: another device, or one that was not remembered
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "k", prefix: "k/", objects: objectsOf(store, ["k/a.csv"]) };
      const error = (await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/not kept in this browser/);
      expect(store.requests).toHaveLength(0);
    });

    it("says so when the connection is gone", async () => {
      const { runBucketImport, ingestFolderAsDataset } = await fresh();
      const input: BucketImportJobInput = { bucketImport: true, mode: "import", connectionId: "nope", datasetName: "k", prefix: "", objects: [{ key: "a", size: 1, etag: null, lastModified: null }] };
      const error = (await runBucketImport(makeCtx().ctx as never, input, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset }).catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/no longer in this browser/);
    });

    it("refuses files in an archive storage class before reading anything", async () => {
      const { runBucketImport, connections, ingestFolderAsDataset } = await fresh();
      const store = new FakeS3();
      store.put("a/cold.csv", "x", { storageClass: "DEEP_ARCHIVE" });
      await connections.saveConnection(connectionFor(store), SECRET, { remember: true });
      const objects = [{ ...objectsOf(store, ["a/cold.csv"])[0], storageClass: "DEEP_ARCHIVE" }];
      const error = (await runBucketImport(makeCtx().ctx as never, { bucketImport: true, mode: "import", connectionId: "conn-1", datasetName: "a", prefix: "a/", objects }, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset, fetchImpl: store.fetch }).catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/archive storage class/);
      expect(store.requests).toHaveLength(0);
    });

    it("asks for nothing when nothing was picked", async () => {
      const { runBucketImport, ingestFolderAsDataset } = await fresh();
      const error = (await runBucketImport(makeCtx().ctx as never, { bucketImport: true, mode: "import", connectionId: "x", datasetName: "n", prefix: "", objects: [] }, { projectId: PROJECT, addFile: vi.fn(), ingestFolder: ingestFolderAsDataset }).catch((e: unknown) => e)) as Error;
      expect(error.message).toMatch(/Pick at least one file/);
    });
  });
});
