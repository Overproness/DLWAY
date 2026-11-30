// Writing to a bucket (W8). The plan's bar: an export round-trips — exported, then imported from the same folder, with the same content hash — on all three providers. Also: a connection
// must allow writing, and where; by default a taken name stops the export with nothing written; a put is create-only, so a file that appears meanwhile is refused, not replaced; big
// files go in parts (S3 multipart, Azure blocks, Google's resumable upload). Real dataset store and storage shims; in-memory stores.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeS3, patterned } from "../../helpers/fakeS3";
import { FakeAzure, FakeGcs } from "../../helpers/fakeCloud";
import type { ObjectStoreConnection, StoredSecret } from "../../../lib/objectStore/types";

const PROJECT = "proj-export";
const S3_KEY = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("../../../lib/dataHub/ingestFolderDataset");
  const { runBucketImport } = await import("../../../lib/objectStore/importJob");
  const exporter = await import("../../../lib/objectStore/exportJob");
  const write = await import("../../../lib/objectStore/write");
  const connections = await import("../../../lib/objectStore/connections");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  return { useDatasetStore, ingestFolderAsDataset, runBucketImport, exporter, write, connections };
}
const ctx = () => ({ job: {} as never, signal: new AbortController().signal, report: () => undefined, log: () => undefined });

type Store = FakeS3 | FakeAzure | FakeGcs;
const providers: { name: string; make: () => { store: Store; connection: ObjectStoreConnection; secret: StoredSecret } }[] = [
  {
    name: "S3",
    make: () => {
      const store = new FakeS3("data");
      return { store, connection: { id: "w", name: "Out", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: true, createdAt: 0 }, secret: S3_KEY };
    },
  },
  {
    name: "Azure",
    make: () => {
      const store = new FakeAzure("data");
      store.sasPermissions = "rlcw";
      return { store, connection: { id: "w", name: "Out", provider: "azure", endpoint: store.endpoint, region: "auto", bucket: "data", allowWrites: true, createdAt: 0 }, secret: { kind: "sas", sas: "sv=2022-11-02&sp=rlcw&se=2099-01-01T00:00:00Z&sig=goodsig" } };
    },
  },
  {
    name: "Google",
    make: () => {
      const store = new FakeGcs("data");
      return { store, connection: { id: "w", name: "Out", provider: "gcs", region: "auto", bucket: "data", allowWrites: true, createdAt: 0 }, secret: { kind: "token", token: "ya29.good-token", givenAt: Date.now() } };
    },
  },
];

describe("exporting to a bucket", () => {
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

  for (const provider of providers) {
    it(`${provider.name}: round-trips — exported, then imported from the same folder, with the same content hashes`, async () => {
      const env = await fresh();
      const { store, connection, secret } = provider.make();
      await env.connections.saveConnection(connection, secret, { remember: true });
      const original = await env.ingestFolderAsDataset(PROJECT, "shapes", [
        { file: new File(["a,b\n1,2\n"], "labels.csv"), relativePath: "labels.csv" },
        { file: new File([patterned(5000, 1) as BlobPart], "a.png"), relativePath: "images/a.png" },
        { file: new File([patterned(7000, 2) as BlobPart], "b.png"), relativePath: "images/b.png" },
      ]);
      const deps = { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() };
      const result = await env.exporter.runBucketExport(ctx() as never, { bucketExport: true, connectionId: "w", datasetIds: [original.datasetId], folder: "exports/run1", format: "original", onExisting: "fail" }, deps);
      expect(result.written.map((w) => w.key).sort()).toEqual(["exports/run1/shapes/images/a.png", "exports/run1/shapes/images/b.png", "exports/run1/shapes/labels.csv"]);

      // imported back from that folder
      const listing = await (await import("../../../lib/objectStore/client")).listAll({ connection, secret, fetchImpl: store.fetch }, "exports/run1/shapes/");
      const back = await env.runBucketImport(
        ctx() as never,
        { bucketImport: true, mode: "import", connectionId: "w", datasetName: "shapes again", prefix: "exports/run1/shapes/", objects: listing.objects },
        { projectId: PROJECT, addFile: vi.fn(), ingestFolder: env.ingestFolderAsDataset, fetchImpl: store.fetch, sleep: async () => undefined },
      );
      const state = env.useDatasetStore.getState();
      const hashes = async (datasetId: string) => {
        const version = state.versions[state.datasets[datasetId].currentVersionId];
        return Object.fromEntries((await state.listAllAssets(version.treeId)).filter((a) => a.kind === "file").map((a) => [a.path, a.blob!.hash]));
      };
      expect(await hashes(back.datasetId)).toEqual(await hashes(original.datasetId));
    }, 60_000);

    it(`${provider.name}: by default stops at a taken name having written nothing, and a put is create-only`, async () => {
      const env = await fresh();
      const { store, connection, secret } = provider.make();
      await env.connections.saveConnection(connection, secret, { remember: true });
      store.put("out/b.csv", "already here");
      const two = await env.ingestFolderAsDataset(PROJECT, "pair", [
        { file: new File(["x\n1\n"], "a.csv"), relativePath: "a.csv" },
        { file: new File(["x\n2\n"], "b.csv"), relativePath: "b.csv" },
      ]);
      const deps = { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() };
      const input = { bucketExport: true as const, connectionId: "w", datasetIds: [two.datasetId], folder: "out", format: "original" as const, onExisting: "fail" as const };
      // the dataset's own folder is "pair": make the clash land there
      store.put("out/pair/b.csv", "already here");
      await expect(env.exporter.runBucketExport(ctx() as never, input, deps)).rejects.toThrow(/already in .*Nothing was written/);
      expect(store.objects.has("out/pair/a.csv")).toBe(false);
      expect(new TextDecoder().decode(store.objects.get("out/pair/b.csv")!.bytes)).toBe("already here");

      // numbered: the taken one is kept, the new one gets a new name
      const renamed = await env.exporter.runBucketExport(ctx() as never, { ...input, onExisting: "rename" }, deps);
      expect(renamed.written.map((w) => w.key).sort()).toEqual(["out/pair/a.csv", "out/pair/b (2).csv"]);
      expect(new TextDecoder().decode(store.objects.get("out/pair/b.csv")!.bytes)).toBe("already here");

      // create-only at the store: a put onto a taken name is refused
      const request = { connection, secret, fetchImpl: store.fetch };
      const refused = await env.write.putObject(request, "out/pair/a.csv", new Blob(["new"]), { createOnly: true }).catch((e: unknown) => e);
      expect(refused).toMatchObject({ kind: "exists" });
      expect(new TextDecoder().decode(store.objects.get("out/pair/a.csv")!.bytes)).toBe("x\n1\n");
      // replace, only when asked
      await env.write.putObject(request, "out/pair/a.csv", new Blob(["new"]));
      expect(new TextDecoder().decode(store.objects.get("out/pair/a.csv")!.bytes)).toBe("new");
    }, 60_000);

    it(`${provider.name}: puts a big file in parts, whole`, async () => {
      const env = await fresh();
      const { store, connection, secret } = provider.make();
      const big = patterned(64 * 1024 * 1024 + 3 * 1024 * 1024 + 17, 9);
      const request = { connection, secret, fetchImpl: store.fetch };
      const sent = await env.write.putObject(request, "big/file.bin", new Blob([big as BlobPart]), { createOnly: true });
      expect(sent.parts).toBeGreaterThan(1);
      expect(sent.size).toBe(big.byteLength);
      expect(Buffer.from(store.objects.get("big/file.bin")!.bytes).equals(Buffer.from(big))).toBe(true);
      expect(await env.write.headObject(request, "big/file.bin")).toMatchObject({ size: big.byteLength });
      expect(await env.write.headObject(request, "big/none.bin")).toBeNull();
    }, 120_000);
  }

  it("refuses a connection that is not set to allow writing, and a folder outside the one it allows", async () => {
    const env = await fresh();
    const { store, connection, secret } = providers[0].make();
    const deps = { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() };
    const input = { bucketExport: true as const, connectionId: "w", datasetIds: ["x"], folder: "elsewhere", format: "original" as const, onExisting: "fail" as const };
    await env.connections.saveConnection({ ...connection, allowWrites: false }, secret, { remember: true });
    await expect(env.exporter.runBucketExport(ctx() as never, input, deps)).rejects.toThrow(/not set to allow writing/);
    await env.connections.saveConnection({ ...connection, allowWrites: true, writePrefix: "exports" }, null, { remember: true });
    await expect(env.exporter.runBucketExport(ctx() as never, input, deps)).rejects.toThrow(/only allows writing under “exports\/”/);
    expect(store.requests.filter((r) => r.method !== "GET" && r.method !== "HEAD")).toHaveLength(0);
  });

  it("an export that stopped part-way, run again, sends only what is missing: what it already wrote is reconciled, not a clash", async () => {
    const env = await fresh();
    const { store, connection, secret } = providers[0].make();
    await env.connections.saveConnection(connection, secret, { remember: true });
    const two = await env.ingestFolderAsDataset(PROJECT, "pair", [
      { file: new File(["x\n1\n"], "a.csv"), relativePath: "a.csv" },
      { file: new File(["x\n2\n"], "b.csv"), relativePath: "b.csv" },
    ]);
    const input = { bucketExport: true as const, connectionId: "w", datasetIds: [two.datasetId], folder: "out", format: "original" as const, onExisting: "fail" as const };
    // the network drops while the second file is sent
    const flaky: typeof fetch = async (url, init) => {
      if ((init?.method ?? "GET") === "PUT" && String(url).includes("b.csv")) throw new TypeError("Failed to fetch");
      return store.fetch(url, init);
    };
    const first = await env.exporter.runBucketExport(ctx() as never, input, { projectId: PROJECT, fetchImpl: flaky, toParquet: vi.fn(), toBundle: vi.fn() }).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(Error);
    expect((first as Error).message).toMatch(/1 file was written before it stopped: out\/pair\/a.csv\. Exporting again does not write them again/);
    expect([...store.objects.keys()].sort()).toEqual(["out/pair/a.csv"]);

    // again, still "stop at a taken name": a.csv is this export's own, so it is not a clash and is not sent again
    const putsBefore = store.requests.filter((r) => r.method === "PUT").length;
    const logs: string[] = [];
    const again = await env.exporter.runBucketExport({ ...ctx(), log: (_: string, line: string) => logs.push(line) } as never, input, { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() });
    expect(again.written).toEqual([
      { key: "out/pair/a.csv", bytes: 4, replaced: false, reconciled: true },
      { key: "out/pair/b.csv", bytes: 4, replaced: false },
    ]);
    expect(store.requests.filter((r) => r.method === "PUT").length - putsBefore).toBe(1);
    expect(logs.join(" ")).toContain("Wrote 1 file (4 bytes) to data/out. 1 file was already there from an earlier export with the same content, not written again.");
    // and once more: nothing to send at all
    const logs2: string[] = [];
    await env.exporter.runBucketExport({ ...ctx(), log: (_: string, line: string) => logs2.push(line) } as never, input, { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() });
    expect(logs2.join(" ")).toContain("Nothing new to write to data/out: 2 files were already there from an earlier export with the same content, not written again.");

    // a file under one of its names that the export did not write is still a clash
    store.put("out/pair/a.csv", "changed by someone");
    await expect(env.exporter.runBucketExport(ctx() as never, input, { projectId: PROJECT, fetchImpl: store.fetch, toParquet: vi.fn(), toBundle: vi.fn() })).rejects.toThrow(/out\/pair\/a.csv is already in/);
  }, 60_000);

  it("writes a table as Parquet, and several datasets as one bundle, through what it is given", async () => {
    const env = await fresh();
    const { store, connection, secret } = providers[0].make();
    await env.connections.saveConnection(connection, secret, { remember: true });
    const table = await env.useDatasetStore.getState().addDataset({ name: "sales.csv", kind: "tabular", origin: "data_hub" });
    const toParquet = vi.fn(async () => new Blob(["PAR1"]));
    const toBundle = vi.fn(async () => ({ name: "2-datasets.dlway", blob: new Blob(["PK"]) }));
    const deps = { projectId: PROJECT, fetchImpl: store.fetch, toParquet, toBundle };
    // a dataset with no primary file is not a table
    await expect(env.exporter.runBucketExport(ctx() as never, { bucketExport: true, connectionId: "w", datasetIds: [table.id], folder: "p", format: "parquet", onExisting: "fail" }, deps)).rejects.toThrow(/Nothing to write/);
    const bundled = await env.exporter.runBucketExport(ctx() as never, { bucketExport: true, connectionId: "w", datasetIds: [table.id, "other"], folder: "b", format: "bundle", onExisting: "fail" }, deps);
    expect(bundled.written.map((w) => w.key)).toEqual(["b/2-datasets.dlway"]);
    expect(toBundle).toHaveBeenCalledWith([table.id, "other"]);
  });
});
