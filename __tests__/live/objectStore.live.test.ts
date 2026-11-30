// The bucket client against a real S3 server that verifies Signature Version 4 (s3rver, run by D:\dlway-qa-tools\s3test\server.cjs; any S3-compatible store works). Skipped unless
// DLWAY_LIVE_S3_URL is set (for example http://127.0.0.1:4569), with DLWAY_LIVE_S3_BUCKET (default dlway-test) and DLWAY_LIVE_S3_KEY / DLWAY_LIVE_S3_SECRET (default S3RVER / S3RVER).
// What it proves that the AWS worked examples cannot: that a store accepts what this signer sends, for a single put, a put in parts, a head, a delete and a refused key.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { deleteObject, headObject, listAll, listObjects, openObject, putObject, testConnection, testRead } from "../../lib/objectStore/s3Client";
import { openRangedStream } from "../../lib/objectStore/rangedReader";
import { ObjectStoreError, type ObjectListing, type ObjectStoreConnection, type ObjectStoreRequest } from "../../lib/objectStore/types";

const url = process.env.DLWAY_LIVE_S3_URL;
const run = url ? describe : describe.skip;

const connection = (): ObjectStoreConnection => ({
  id: "live",
  name: "live",
  provider: "s3",
  endpoint: url,
  region: "us-east-1",
  bucket: process.env.DLWAY_LIVE_S3_BUCKET ?? "dlway-test",
  allowWrites: true,
  createdAt: 0,
});
const request = (secret = process.env.DLWAY_LIVE_S3_SECRET ?? "S3RVER"): ObjectStoreRequest => ({
  connection: connection(),
  secret: { accessKeyId: process.env.DLWAY_LIVE_S3_KEY ?? "S3RVER", secretAccessKey: secret },
});

run("the bucket client, against a real S3 server", () => {
  it("accepts the connection, and never puts the secret in what it says", async () => {
    expect(await testConnection(request())).toMatchObject({ ok: true });
    const wrong = await testConnection(request("not-the-secret"));
    // (s3rver checks V2 signatures only, so a wrong V4 secret is not refused by it; a strict store is covered by sigv4.crosscheck.test.ts)
    expect(JSON.stringify(wrong)).not.toContain("not-the-secret");
  });

  it("puts a file in one request, finds it, and says how big it is", async () => {
    const body = new Blob(["a,b\n1,2\n3,4\n"], { type: "text/csv" });
    const key = `live/one-${Date.now()}.csv`;
    const result = await putObject(request(), key, body);
    expect(result).toMatchObject({ size: body.size, parts: 1 });
    expect(await headObject(request(), key)).toMatchObject({ size: body.size });
    await deleteObject(request(), key);
    expect(await headObject(request(), key)).toBeNull();
  });

  it("writes a key that needs encoding", async () => {
    const key = `live/a b/é (1)!*.txt`;
    await putObject(request(), key, new Blob(["x"]));
    expect(await headObject(request(), key)).toMatchObject({ size: 1 });
    await deleteObject(request(), key);
  });

  it("puts a big file in parts, and the store holds all of it", async () => {
    const size = 36 * 1024 * 1024 + 123; // two full parts of 16 MiB and a rest
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 4096) bytes[i] = (i / 4096) % 251;
    const key = `live/big-${Date.now()}.bin`;
    const progress: number[] = [];
    // the single-request limit is 64 MiB; force parts by sending more than it
    const huge = new Blob([bytes, bytes]);
    const result = await putObject(request(), key, huge, { onProgress: (sent) => progress.push(sent) });
    expect(result.parts).toBe(5);
    expect(result.size).toBe(huge.size);
    expect(await headObject(request(), key)).toMatchObject({ size: huge.size });
    expect(progress.at(-1)).toBe(huge.size);
    await deleteObject(request(), key);
  }, 120_000);

  it("says a missing bucket is not found, and keeps the key out of the message", async () => {
    const bad = request();
    bad.connection = { ...bad.connection, bucket: "no-such-bucket" };
    const error = await putObject(bad, "x.txt", new Blob(["x"])).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ObjectStoreError);
    expect((error as ObjectStoreError).kind).toBe("not-found");
    expect(String((error as Error).message)).not.toContain(process.env.DLWAY_LIVE_S3_SECRET ?? "S3RVER".repeat(2));
  });
});

run("reading, against a real S3 server", () => {
  const prefix = `live-read-${Date.now()}/`;
  const bytes = new Uint8Array(100_000).map((_, i) => (i * 7 + (i >> 8)) & 0xff);
  const keys = [`${prefix}a.csv`, `${prefix}sub/b b.csv`, `${prefix}sub/é+c.csv`, `${prefix}sub/deep/d.bin`];

  it("lists a folder, its subfolders and keys that need decoding, with a signed link", async () => {
    await putObject(request(), keys[0], new Blob(["id\n1\n"]));
    await putObject(request(), keys[1], new Blob(["id\n2\n"]));
    await putObject(request(), keys[2], new Blob(["id\n3\n"]));
    await putObject(request(), keys[3], new Blob([bytes]));
    const top = await listObjects(request(), { prefix, delimiter: "/" });
    expect(top.objects.map((o) => o.key)).toEqual([keys[0]]);
    expect(top.folders).toEqual([`${prefix}sub/`]);
    const all = await listAll(request(), prefix);
    expect(all.objects.map((o) => o.key).sort()).toEqual([...keys].sort());
    expect(all.objects.find((o) => o.key === keys[3])?.size).toBe(bytes.byteLength);
  });

  it("pages through a listing", async (task) => {
    let page: ObjectListing;
    try {
      page = await listObjects(request(), { prefix, maxKeys: 2 });
    } catch (error) {
      // s3rver makes its continuation tokens with DES, which the OpenSSL of a current Node no longer has, so every truncated v2 listing is an InternalError there. A real store is
      // not affected, and paging is checked against the in-memory store in s3Client.read.test.ts.
      if (error instanceof Error && /InternalError/.test(error.message)) return task.skip();
      throw error;
    }
    expect(page.objects).toHaveLength(2);
    expect(page.nextToken).toBeTruthy();
    const rest = await listObjects(request(), { prefix, maxKeys: 10, continuationToken: page.nextToken! });
    expect(page.objects.length + rest.objects.length).toBe(keys.length);
  });

  it("reads a range, and a big object in parts, byte for byte", async () => {
    const response = await openObject(request(), keys[3], { range: { start: 10, end: 19 } });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(10, 20));
    const [entry] = (await listObjects(request(), { prefix: keys[3] })).objects;
    const reader = openRangedStream(request(), { entry, partBytes: 16_384 }).getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    expect(chunks).toHaveLength(7); // 100,000 bytes in parts of 16,384
    const joined = new Uint8Array(bytes.byteLength);
    let at = 0;
    for (const c of chunks) {
      joined.set(c, at);
      at += c.byteLength;
    }
    expect(at).toBe(bytes.byteLength);
    expect(joined).toEqual(bytes);
  });

  it("tries a connection to read, and names a missing bucket", async () => {
    expect(await testRead(request())).toMatchObject({ ok: true });
    const missing = request();
    missing.connection = { ...missing.connection, bucket: "no-such-bucket" };
    expect(await testRead(missing)).toMatchObject({ ok: false, kind: "not-found" });
  });

  it("writes a step's metadata with a file, in one request and in parts, reads it back, and a new run is reconciled from it alone (W8)", async () => {
    const write = await import("../../lib/objectStore/write");
    const { resetStudioDbHandle } = await import("../../lib/idb/schema");
    const { hashBlob } = await import("../../lib/dataHub/storage/hash");
    const records = await import("../../lib/objectStore/writeRecord");
    let puts = 0;
    const counting: typeof fetch = (input, init) => {
      if (init?.method === "PUT") puts++;
      return fetch(input, init);
    };
    const w = { ...request(), fetchImpl: counting };
    const folder = `live/meta-${Date.now()}`;
    const step = (runId: string) => ({ kind: "pipeline" as const, definitionId: "def-live", nodeId: "save", runId });
    const big = new Blob([new Uint8Array(64 * 1024 * 1024 + 1024 * 1024 + 5).map((_, i) => (i * 11) & 0xff)]);
    const plans = (runId: string) => [
      { projectId: "live", source: step(runId), connectionName: "live", key: `${folder}/sales.csv`, body: new Blob(["a,b\n1,2\n"], { type: "text/csv" }), onExisting: "fail" as const },
      { projectId: "live", source: step(runId), connectionName: "live", key: `${folder}/big.bin`, body: big, onExisting: "fail" as const },
    ];
    for (const plan of plans("run-1")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "written" });
    const sentFirst = puts;
    expect(sentFirst).toBe(6); // one, and five parts (the metadata goes with the request that starts them)
    for (const plan of plans("run-1")) expect((await write.headObject(request(), plan.key))?.metadata).toEqual({ "dlway-write": "run-1:save", "dlway-step": "def-live/save", "dlway-run": "run-1", "dlway-sha256": await hashBlob(plan.body) });

    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
    for (const plan of plans("run-2")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "reconciled", earlier: "run-1:save" });
    expect(puts).toBe(sentFirst);
    for (const plan of plans("run-2")) await deleteObject(request(), plan.key);
  }, 300_000);

  it("cleans up", async () => {
    for (const key of keys) await deleteObject(request(), key);
    expect((await listAll(request(), prefix)).objects).toHaveLength(0);
  });
});
