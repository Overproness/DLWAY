// Query in place (W6): linking Parquet files in a bucket as a dataset (nothing copied), and handing them to the data engine by the route the P0 spike chose for each case — DuckDB's own
// S3 mode for private S3-style files (with the regional endpoint, set again when another connection is read), a plain link for public, Google and Azure files — after checking the
// files are still what was linked. The engine here records what it is told; the real engine's ranged reads were measured in the browser (29 Nov 2026).

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { FakeS3 } from "../../helpers/fakeS3";
import { FakeAzure, FakeGcs } from "../../helpers/fakeCloud";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { RemoteParquetRef } from "../../../lib/dataHub/model/types";
import type { BucketImportJobInput } from "../../../lib/objectStore/importJob";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";

const PROJECT = "proj-live";
const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

function recordingEngine() {
  const queries: string[] = [];
  const registered: { name: string; url: string }[] = [];
  const engine = {
    query: async (sql: string) => {
      queries.push(sql);
      return { columns: [], rowCount: 0, rows: [] };
    },
    registerFileURL: async (name: string, url: string) => void registered.push({ name, url }),
  } as unknown as EngineHandle;
  return { engine, queries, registered };
}

async function fresh() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const connections = await import("../../../lib/objectStore/connections");
  const link = await import("../../../lib/objectStore/linkJob");
  const remote = await import("../../../lib/dataHub/engine/registerRemote");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId(PROJECT);
  await useDatasetStore.getState().load(PROJECT);
  return { useDatasetStore, connections, link, remote };
}
const ctx = () => ({ job: {} as never, signal: new AbortController().signal, report: () => undefined, log: () => undefined });

describe("query in place", () => {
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

  const s3Connection = (store: FakeS3, extra: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({ id: "c-s3", name: "Lake", provider: "s3", region: "ap-southeast-2", bucket: store.bucket, allowWrites: false, createdAt: 1, ...extra });
  const pick = (store: { objects: Map<string, { bytes: Uint8Array; etag: string; lastModified: string }> }, keys: string[], connectionId: string, prefix = "sales/"): BucketImportJobInput => ({
    bucketImport: true,
    mode: "live",
    connectionId,
    datasetName: "sales",
    prefix,
    folders: [prefix],
    objects: keys.map((key) => ({ key, size: store.objects.get(key)!.bytes.byteLength, etag: store.objects.get(key)!.etag, lastModified: store.objects.get(key)!.lastModified })),
  });

  it("links Parquet files without copying them, and reads private S3 files in DuckDB's S3 mode with the regional endpoint", async () => {
    const env = await fresh();
    const store = new FakeS3();
    const keys = ["sales/year=2025/month=1/a.parquet", "sales/year=2025/month=2/b.parquet"];
    for (const key of keys) store.put(key, "PAR1....PAR1");
    // the fake answers on its own address; the connection names Amazon itself, so the listing goes through the fake's fetch
    await env.connections.saveConnection(s3Connection(store), SECRET, { remember: true, keepSecret: true });
    const { datasetId } = await env.link.runBucketLink(ctx() as never, pick(store, keys, "c-s3"), { fetchImpl: store.fetch, countRows: async () => 42 });

    const state = env.useDatasetStore.getState();
    const version = state.versions[state.datasets[datasetId].currentVersionId];
    expect(version.stats).toMatchObject({ fileCount: 2, rowCount: 42 });
    expect(version.bucketRef).toMatchObject({ mode: "live", prefix: "sales/", folders: ["sales/"] });
    const [asset] = await state.listAllAssets(version.treeId);
    expect(asset).toMatchObject({ formatId: "parquet", blob: null, rowCount: 42 });
    expect(asset.remote).toMatchObject({ provider: "s3", connectionId: "c-s3", requiresToken: true });
    expect(asset.remote!.files.map((f) => f.url)).toEqual(keys.map((k) => `https://data.s3.ap-southeast-2.amazonaws.com/${k.split("/").map(encodeURIComponent).join("/")}`));
    expect(JSON.stringify(asset)).not.toMatch(/X-Amz|Signature|wJalr/);
    expect(store.requests.filter((r) => !r.url.searchParams.has("list-type"))).toHaveLength(0); // nothing was read, only listed

    const { engine, queries, registered } = recordingEngine();
    const sql = await env.remote.registerRemote(engine, asset.remote!, "t", { fetchImpl: store.fetch });
    expect(registered).toHaveLength(0);
    expect(sql).toBe(`read_parquet(['s3://data/sales/year=2025/month=1/a.parquet', 's3://data/sales/year=2025/month=2/b.parquet'], union_by_name = true, hive_partitioning = true)`);
    expect(queries).toEqual([
      "SET GLOBAL s3_region = 'ap-southeast-2'",
      "SET GLOBAL s3_endpoint = 's3.ap-southeast-2.amazonaws.com'",
      `SET GLOBAL s3_access_key_id = '${SECRET.accessKeyId}'`,
      `SET GLOBAL s3_secret_access_key = '${SECRET.secretAccessKey}'`,
      "SET GLOBAL s3_session_token = ''",
    ]);
    // the same connection again: the settings are already there
    await env.remote.registerRemote(engine, asset.remote!, "t2", { fetchImpl: store.fetch });
    expect(queries).toHaveLength(5);
  });

  it("refuses private S3 in place when the key was kept only to sign, and says what to do", async () => {
    const env = await fresh();
    const store = new FakeS3();
    store.put("sales/a.parquet", "PAR1");
    await env.connections.saveConnection(s3Connection(store), SECRET, { remember: true });
    const { datasetId } = await env.link.runBucketLink(ctx() as never, pick(store, ["sales/a.parquet"], "c-s3"), { fetchImpl: store.fetch });
    const state = env.useDatasetStore.getState();
    const [asset] = await state.listAllAssets(state.versions[state.datasets[datasetId].currentVersionId].treeId);
    const { engine, queries } = recordingEngine();
    await expect(env.remote.registerRemote(engine, asset.remote!, "t", { fetchImpl: store.fetch })).rejects.toThrow(/Allow query in place/);
    expect(queries).toHaveLength(0);
  });

  it("stops a read when a file changed in the bucket since it was linked", async () => {
    const env = await fresh();
    const store = new FakeS3();
    store.put("sales/a.parquet", "PAR1");
    store.put("sales/b.parquet", "PAR1");
    await env.connections.saveConnection(s3Connection(store), SECRET, { remember: true, keepSecret: true });
    const { datasetId } = await env.link.runBucketLink(ctx() as never, pick(store, ["sales/a.parquet", "sales/b.parquet"], "c-s3"), { fetchImpl: store.fetch });
    const state = env.useDatasetStore.getState();
    const [asset] = await state.listAllAssets(state.versions[state.datasets[datasetId].currentVersionId].treeId);
    store.put("sales/a.parquet", "PAR1-new-PAR1", { etag: "other" });
    store.objects.delete("sales/b.parquet");
    const { engine } = recordingEngine();
    await expect(env.remote.registerRemote(engine, asset.remote!, "t", { fetchImpl: store.fetch })).rejects.toThrow(/changed since this dataset was linked: 1 changed \(sales\/a\.parquet\), 1 gone \(sales\/b\.parquet\)/);
  });

  it("hands public, Azure and Google files to the engine as plain links with what lets them in, keeping Hive folders in the names", async () => {
    const env = await fresh();
    const s3 = new FakeS3("open");
    s3.put("p/x.parquet", "PAR1");
    await env.connections.saveConnection({ id: "pub", name: "Open", provider: "s3", region: "us-east-1", bucket: "open", anonymous: true, allowWrites: false, createdAt: 1 }, null, { remember: true });
    const pub: RemoteParquetRef = { provider: "s3", key: "k", connectionId: "pub", requiresToken: false, files: [{ url: "https://open.s3.us-east-1.amazonaws.com/p/x.parquet", size: 4, objectKey: "p/x.parquet", etag: s3.objects.get("p/x.parquet")!.etag, path: "x.parquet" }] };
    const a = recordingEngine();
    expect(await env.remote.registerRemote(a.engine, pub, "pub", { fetchImpl: s3.fetch })).toBe("read_parquet(['pub-0.parquet'], union_by_name = true)");
    expect(a.registered[0].url).toBe("https://open.s3.us-east-1.amazonaws.com/p/x.parquet");
    expect(a.queries).toHaveLength(0);

    const azure = new FakeAzure("data");
    azure.put("t/year=2025/a.parquet", "PAR1");
    await env.connections.saveConnection({ id: "az", name: "Az", provider: "azure", endpoint: azure.endpoint, region: "auto", bucket: "data", allowWrites: false, createdAt: 1 }, { kind: "sas", sas: "sv=2022-11-02&sp=rl&se=2099-01-01T00:00:00Z&sig=goodsig" }, { remember: true });
    const az: RemoteParquetRef = { provider: "azure", key: "k2", connectionId: "az", requiresToken: true, files: [{ url: `${azure.endpoint}/data/t/year=2025/a.parquet`, size: 4, objectKey: "t/year=2025/a.parquet", etag: azure.objects.get("t/year=2025/a.parquet")!.etag, path: "year=2025/a.parquet" }] };
    const b = recordingEngine();
    expect(await env.remote.registerRemote(b.engine, az, "az", { fetchImpl: azure.fetch })).toBe("read_parquet(['az/year=2025/a.parquet'], union_by_name = true, hive_partitioning = true)");
    expect(b.registered[0].url).toBe(`${azure.endpoint}/data/t/year%3D2025/a.parquet?sv=2022-11-02&sp=rl&se=2099-01-01T00:00:00Z&sig=goodsig`);

    const gcs = new FakeGcs("data");
    gcs.put("g/a.parquet", "PAR1");
    await env.connections.saveConnection({ id: "g", name: "G", provider: "gcs", region: "auto", bucket: "data", allowWrites: false, createdAt: 1 }, { kind: "token", token: "ya29.good-token", givenAt: Date.now() }, { remember: true });
    const g: RemoteParquetRef = { provider: "gcs", key: "k3", connectionId: "g", requiresToken: true, files: [{ url: "https://storage.googleapis.com/download/storage/v1/b/data/o/g%2Fa.parquet?alt=media", size: 4, objectKey: "g/a.parquet", etag: gcs.objects.get("g/a.parquet")!.etag, path: "a.parquet" }] };
    const c = recordingEngine();
    await env.remote.registerRemote(c.engine, g, "g", { fetchImpl: gcs.fetch });
    expect(c.registered[0].url).toBe("https://storage.googleapis.com/download/storage/v1/b/data/o/g%2Fa.parquet?alt=media&access_token=ya29.good-token");
  });

  it("only Parquet can be linked", async () => {
    const env = await fresh();
    expect(env.link.canQueryInPlace([{ key: "a.parquet" }, { key: "b.PARQUET" }])).toBe(true);
    expect(env.link.canQueryInPlace([{ key: "a.parquet" }, { key: "b.csv" }])).toBe(false);
    expect(env.link.canQueryInPlace([{ key: "a.parquet", storageClass: "GLACIER" }])).toBe(false);
    expect(env.link.canQueryInPlace([])).toBe(false);
  });
});
