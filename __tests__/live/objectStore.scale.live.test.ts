// The plan's W4 "done when" for the bucket download, measured outside a browser (the read path is the same code the browser runs; storage is the in-memory OPFS shim, so the measure is
// of the reader, not the browser's disk):
//  - a 2 GiB object streams through the ranged reader with memory that stays flat (one part of 8 MiB in flight), against a real S3 server (s3rver, DLWAY_LIVE_S3_URL);
//  - a dropped connection mid-read (every request failing for a few seconds) is ridden out, and the bytes come back whole;
//  - a folder of 20,000 files on a real bucket (DLWAY_REAL_S3_*, with DLWAY_LIVE_SCALE=1) is listed and every file read, six at a time as the job does; 2,000 of them go through
//    the download job into a dataset (the tests' in-memory IndexedDB is too slow to take all 20,000 in reasonable time); the folder is deleted again.
// Each part is skipped unless its servers are given. Slow by design: minutes, not seconds.

import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import { openRangedStream } from "../../lib/objectStore/rangedReader";
import type { ObjectStoreRequest } from "../../lib/objectStore/types";

const require = createRequire(import.meta.url);
const env = process.env;

/** The same pseudo-random bytes every time, 16 MiB at a time, so the object need not be held whole to be checked. */
function chunk(index: number, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let x = (index + 1) * 2654435761;
  for (let i = 0; i < size; i += 4) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x & 0xff;
    out[i + 1] = (x >>> 8) & 0xff;
    out[i + 2] = (x >>> 16) & 0xff;
    out[i + 3] = (x >>> 24) & 0xff;
  }
  return out;
}

const big = env.DLWAY_LIVE_S3_URL ? describe : describe.skip;
big("a 2 GiB object, against a real S3 server", () => {
  const CHUNK = 16 * 1024 * 1024;
  const CHUNKS = 128; // 2 GiB
  const key = `scale-${Date.now()}/two-gib.bin`;
  const { S3Client, CreateMultipartUploadCommand, UploadPartCommand, CompleteMultipartUploadCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
  const s3 = new S3Client({ endpoint: env.DLWAY_LIVE_S3_URL, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId: "S3RVER", secretAccessKey: "S3RVER" }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  const Bucket = env.DLWAY_LIVE_S3_BUCKET ?? "dlway-test";
  let expected = "";
  const request = (fetchImpl?: typeof fetch): ObjectStoreRequest => ({
    connection: { id: "s", name: "s", provider: "s3", endpoint: env.DLWAY_LIVE_S3_URL, region: "us-east-1", bucket: Bucket, allowWrites: false, createdAt: 0 },
    secret: { accessKeyId: "S3RVER", secretAccessKey: "S3RVER" },
    ...(fetchImpl ? { fetchImpl } : {}),
  });

  beforeAll(async () => {
    const hash = createHash("sha256");
    const { UploadId } = await s3.send(new CreateMultipartUploadCommand({ Bucket, Key: key }));
    const parts = [];
    for (let i = 0; i < CHUNKS; i++) {
      const body = chunk(i, CHUNK);
      hash.update(body);
      const { ETag } = await s3.send(new UploadPartCommand({ Bucket, Key: key, UploadId, PartNumber: i + 1, Body: body }));
      parts.push({ ETag, PartNumber: i + 1 });
    }
    await s3.send(new CompleteMultipartUploadCommand({ Bucket, Key: key, UploadId, MultipartUpload: { Parts: parts } }));
    expected = hash.digest("hex");
  }, 1_800_000);
  afterAll(async () => {
    await s3.send(new DeleteObjectCommand({ Bucket, Key: key })).catch(() => undefined);
  });

  async function readAll(fetchImpl?: typeof fetch) {
    const { listObjects } = await import("../../lib/objectStore/s3Client");
    const [entry] = (await listObjects(request(), { prefix: key })).objects;
    expect(entry.size).toBe(CHUNK * CHUNKS);
    const hash = createHash("sha256");
    const base = process.memoryUsage().rss;
    let peak = 0;
    const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss - base)), 50);
    const retries: number[] = [];
    let bytes = 0;
    const started = Date.now();
    try {
      const reader = openRangedStream(request(fetchImpl), { entry, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 1000))), onRetry: ({ part }) => retries.push(part) }).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        bytes += value.byteLength;
      }
    } finally {
      clearInterval(sampler);
    }
    return { bytes, digest: hash.digest("hex"), peakMiB: peak / 1048576, seconds: (Date.now() - started) / 1000, retries };
  }

  it("streams through with flat memory, byte for byte", async () => {
    const result = await readAll();
    console.log(`2 GiB read: ${result.seconds.toFixed(1)} s, peak memory growth ${result.peakMiB.toFixed(0)} MiB`);
    expect(result.bytes).toBe(CHUNK * CHUNKS);
    expect(result.digest).toBe(expected);
    // one 8 MiB part in flight, plus the runtime's own buffers: far from the 2 GiB the object is
    expect(result.peakMiB).toBeLessThan(256);
  }, 1_800_000);

  it("rides out a connection that drops for a few seconds in the middle, and the bytes still come back whole", async () => {
    let calls = 0;
    let downUntil = 0;
    const flaky: typeof fetch = async (input, init) => {
      calls++;
      if (calls === 60) downUntil = Date.now() + 4000; // a pulled cable, about a quarter of the way through
      if (Date.now() < downUntil) throw new TypeError("fetch failed");
      return fetch(input, init);
    };
    const result = await readAll(flaky);
    console.log(`2 GiB read with a 4 s drop: ${result.seconds.toFixed(1)} s, ${result.retries.length} retries (parts ${[...new Set(result.retries)].join(", ")})`);
    expect(result.retries.length).toBeGreaterThan(0);
    expect(new Set(result.retries).size).toBe(1); // the one part that was in flight, asked again; nothing before it
    expect(result.digest).toBe(expected);
  }, 1_800_000);
});

const many = env.DLWAY_REAL_S3_BUCKET && env.DLWAY_LIVE_SCALE ? describe : describe.skip;
many("a folder of 20,000 files, against a real bucket", () => {
  // DLWAY_LIVE_SCALE_COUNT runs it smaller (a multiple of 1,000 and at least 2,000), for a quicker check of the job
  const COUNT = Number(env.DLWAY_LIVE_SCALE_COUNT ?? 20_000);
  // DLWAY_LIVE_SCALE_PREFIX reuses a folder an interrupted run already filled (it is deleted at the end either way)
  const reuse = env.DLWAY_LIVE_SCALE_PREFIX?.trim();
  const prefix = reuse ? (reuse.endsWith("/") ? reuse : `${reuse}/`) : `dlway-scale-${Date.now()}/`;
  const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require("@aws-sdk/client-s3");
  const s3 = new S3Client({ region: env.DLWAY_REAL_S3_REGION, credentials: { accessKeyId: env.DLWAY_REAL_S3_WRITE_KEY, secretAccessKey: env.DLWAY_REAL_S3_WRITE_SECRET } });
  const Bucket = env.DLWAY_REAL_S3_BUCKET;
  const keys = Array.from({ length: COUNT }, (_, i) => `${prefix}class-${i % 10}/img-${String(i).padStart(5, "0")}.txt`);

  beforeAll(async () => {
    let next = reuse ? keys.length : 0;
    await Promise.all(Array.from({ length: 64 }, async () => {
      while (next < keys.length) {
        const key = keys[next++];
        await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: key.slice(-9, -4) }));
      }
    }));
    installLocalStorageShim();
    installOpfsShim();
  }, 1_800_000);
  afterAll(async () => {
    for (;;) {
      const page = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix }));
      const objects = (page.Contents ?? []).map((o: { Key: string }) => ({ Key: o.Key }));
      if (!objects.length) break;
      await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: objects, Quiet: true } }));
    }
    uninstallOpfsShim();
    uninstallLocalStorageShim();
  }, 1_800_000);

  it("lists all of them page by page, and reads every one six at a time, as the download job does", async () => {
    const [client, { openRangedStream: open }] = await Promise.all([import("../../lib/objectStore/client"), import("../../lib/objectStore/rangedReader")]);
    const request: ObjectStoreRequest = { connection: { id: "real", name: "real", provider: "s3", region: env.DLWAY_REAL_S3_REGION ?? "us-east-1", bucket: Bucket!, allowWrites: false, createdAt: 0 }, secret: { accessKeyId: env.DLWAY_REAL_S3_READ_KEY!, secretAccessKey: env.DLWAY_REAL_S3_READ_SECRET! } };
    const pages: number[] = [];
    const t0 = Date.now();
    const listed = await client.listAll(request, prefix, { onPage: (n) => pages.push(n) });
    const listSeconds = (Date.now() - t0) / 1000;
    expect(listed.objects).toHaveLength(COUNT);
    expect(pages).toHaveLength(Math.ceil(COUNT / 1000));

    const t1 = Date.now();
    let next = 0;
    let bytes = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (next < listed.objects.length) {
        const entry = listed.objects[next++];
        const reader = open(request, { entry }).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
        }
      }
    }));
    const readSeconds = (Date.now() - t1) / 1000;
    console.log(`${COUNT.toLocaleString()} files: listed in ${listSeconds.toFixed(1)} s (${pages.length} pages of 1,000); read in ${readSeconds.toFixed(1)} s six at a time (${(COUNT / readSeconds).toFixed(0)} files a second)`);
    expect(bytes).toBe(listed.objects.reduce((n, o) => n + o.size, 0));
  }, 3_600_000);

  it("imports 2,000 of them through the download job as one dataset that keeps the class folders", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../lib/project-store");
    const { useDatasetStore } = await import("../../lib/dataHub/store/datasetStore");
    const { ingestFolderAsDataset } = await import("../../lib/dataHub/ingestFolderDataset");
    const { runBucketImport } = await import("../../lib/objectStore/importJob");
    const connections = await import("../../lib/objectStore/connections");
    const client = await import("../../lib/objectStore/client");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-scale");
    await useDatasetStore.getState().load("proj-scale");
    await connections.saveConnection({ id: "real", name: "real", provider: "s3", region: env.DLWAY_REAL_S3_REGION ?? "us-east-1", bucket: Bucket!, allowWrites: false, createdAt: 0 }, { accessKeyId: env.DLWAY_REAL_S3_READ_KEY!, secretAccessKey: env.DLWAY_REAL_S3_READ_SECRET! }, { remember: true });
    const subset = (await client.listAll({ connection: (await connections.getConnection("real"))!, secret: await connections.getSecret("real") }, `${prefix}`, { limit: 2000 })).objects;
    const t1 = Date.now();
    const result = await runBucketImport(
      { job: {} as never, signal: new AbortController().signal, report: () => undefined, log: () => undefined } as never,
      { bucketImport: true, mode: "import", connectionId: "real", datasetName: "scale", prefix, objects: subset },
      { projectId: "proj-scale", addFile: vi.fn(), ingestFolder: ingestFolderAsDataset },
    );
    const state = useDatasetStore.getState();
    const version = state.versions[state.datasets[result.datasetId].currentVersionId];
    console.log(`2,000 files imported through the job in ${((Date.now() - t1) / 1000).toFixed(1)} s (storage is the in-memory test shim)`);
    expect(version.stats.fileCount).toBe(2000);
    expect((await state.listChildren(version.treeId, "class-0")).length).toBeGreaterThan(0);
    expect(version.bucketRef?.objects).toHaveLength(2000);
    projectStore.setActiveProjectId(null);
  }, 3_600_000);
});
