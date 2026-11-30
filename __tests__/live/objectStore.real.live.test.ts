// The bucket client against a REAL cloud bucket (Amazon S3 or Cloudflare R2): what no stand-in can prove. That the store accepts this signer's links and headers, that a listing of more
// than 1,000 keys pages, that keys which need encoding come back as they went in, that a big object written in parts reads back byte for byte in ranged parts, that a wrong region
// and a wrong secret are told apart, and what an archived object does.
//
// Skipped unless DLWAY_REAL_S3_BUCKET and two keys limited to that bucket are set: DLWAY_REAL_S3_READ_KEY / _READ_SECRET (read only: what the app is tested with) and
// DLWAY_REAL_S3_WRITE_KEY / _WRITE_SECRET (puts the test files in and deletes them again). DLWAY_REAL_S3_REGION is the bucket's region ("auto" on R2); DLWAY_REAL_S3_ENDPOINT is
// empty for Amazon S3 and the account's address on R2. Everything is written under one folder named for the run and deleted at the end. Use a throwaway bucket.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteObject, headObject, listAll, listObjects, objectUrl, openObject, putObject, testRead } from "../../lib/objectStore/s3Client";
import { openRangedStream } from "../../lib/objectStore/rangedReader";
import { sha256Hex, signRequest } from "../../lib/objectStore/sigv4";
import { isArchived, ObjectStoreError, type ObjectStoreConnection, type ObjectStoreRequest } from "../../lib/objectStore/types";
import { drain, patterned } from "../helpers/fakeS3";

const env = process.env;
const bucket = env.DLWAY_REAL_S3_BUCKET ?? "";
const ready = Boolean(bucket && env.DLWAY_REAL_S3_READ_KEY && env.DLWAY_REAL_S3_READ_SECRET && env.DLWAY_REAL_S3_WRITE_KEY && env.DLWAY_REAL_S3_WRITE_SECRET);
const run = ready ? describe : describe.skip;
const endpoint = env.DLWAY_REAL_S3_ENDPOINT?.trim() || undefined;
const region = env.DLWAY_REAL_S3_REGION?.trim() || (endpoint ? "auto" : "us-east-1");
const isAws = !endpoint;
const awsOnly = isAws ? it : it.skip;

const connection = (overrides: Partial<ObjectStoreConnection> = {}): ObjectStoreConnection => ({
  id: "real",
  name: "real",
  provider: "s3",
  ...(endpoint ? { endpoint, pathStyle: true } : {}),
  region,
  bucket,
  allowWrites: false,
  createdAt: 0,
  ...overrides,
});
const reader = (overrides: Partial<ObjectStoreConnection> = {}, secret = env.DLWAY_REAL_S3_READ_SECRET ?? ""): ObjectStoreRequest => ({
  connection: connection(overrides),
  secret: { accessKeyId: env.DLWAY_REAL_S3_READ_KEY ?? "", secretAccessKey: secret },
});
const writer = (): ObjectStoreRequest => ({
  connection: connection({ allowWrites: true }),
  secret: { accessKeyId: env.DLWAY_REAL_S3_WRITE_KEY ?? "", secretAccessKey: env.DLWAY_REAL_S3_WRITE_SECRET ?? "" },
});

const secrets = [env.DLWAY_REAL_S3_READ_SECRET, env.DLWAY_REAL_S3_WRITE_SECRET].filter((s): s is string => Boolean(s));
const expectNoSecret = (value: unknown) => {
  const text = value instanceof Error ? `${value.message}\n${value.stack ?? ""}` : JSON.stringify(value);
  for (const secret of secrets) expect(text.includes(secret)).toBe(false);
};
const failureOf = async (promise: Promise<unknown>): Promise<ObjectStoreError> => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ObjectStoreError);
  expectNoSecret(error);
  return error as ObjectStoreError;
};

async function pool<T>(items: readonly T[], size: number, work: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) await work(items[next++]);
    }),
  );
}

const prefix = `dlway-live-${Date.now()}/`;
const MANY = 1_050;
const manyKeys = Array.from({ length: MANY }, (_, i) => `${prefix}many/row-${String(i).padStart(4, "0")}.csv`);
const oddNames = ["a b.csv", "é+ü.csv", "plus+and&amp=1.csv", "percent%20literal.csv", "hash#question?.csv", "tilde~(1)!*'.csv", "日本語/データ.csv", "emoji 📈.csv"];
const oddKeys = oddNames.map((name) => `${prefix}odd/${name}`);
const salesKeys = [`${prefix}sales/summary.csv`, `${prefix}sales/2025/q1.csv`, `${prefix}sales/2025/q2.csv`];
const archivedKey = `${prefix}archived/old.csv`;
/** A Blob of bytes (copied into a plain ArrayBuffer, which is what Blob's type asks for). */
const blobOf = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]);
const smallBytes = patterned(100_000, 7);
const smallKey = `${prefix}bin/small.bin`;
/** Whether the archived object could be made: an organisation's policy may forbid the archive classes (seen on a managed AWS account). */
let archivedMade = false;

/** An object in the archive class, which only Amazon has. Our putObject has no storage class (a pipeline never archives), so this signs the PUT itself. */
async function putArchived(key: string, text: string): Promise<void> {
  const body = new TextEncoder().encode(text);
  const request = writer();
  const url = objectUrl(request.connection, key);
  const signed = await signRequest({ method: "PUT", url, headers: { "x-amz-storage-class": "GLACIER" }, payloadHash: await sha256Hex(body), region, credentials: { accessKeyId: env.DLWAY_REAL_S3_WRITE_KEY ?? "", secretAccessKey: env.DLWAY_REAL_S3_WRITE_SECRET ?? "" } });
  const response = await fetch(url, { method: "PUT", headers: signed.headers, body });
  if (!response.ok) throw new Error(`could not put the archived object: ${response.status} ${(await response.text()).slice(0, 200)}`);
}

run("a real cloud bucket", () => {
  beforeAll(async () => {
    const started = Date.now();
    await pool(manyKeys, 32, (key) => putObject(writer(), key, new Blob([`id\n${key.slice(-8, -4)}\n`], { type: "text/csv" })));
    await pool(oddKeys, 8, (key) => putObject(writer(), key, new Blob([`name\n${key.slice(prefix.length)}\n`], { type: "text/csv" })));
    await pool(salesKeys, 3, (key) => putObject(writer(), key, new Blob([`region,amount\nnorth,${key.length}\n`], { type: "text/csv" })));
    await putObject(writer(), smallKey, blobOf(smallBytes));
    if (isAws) {
      archivedMade = await putArchived(archivedKey, "id\n1\n").then(
        () => true,
        (error: unknown) => (console.log(`no archived object (${String(error).slice(0, 160)})`), false),
      );
    }
    console.log(`seeded ${MANY + oddKeys.length + salesKeys.length + 2} objects under ${prefix} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }, 600_000);

  afterAll(async () => {
    const left = await listAll(writer(), prefix);
    await pool(left.objects, 32, (o) => deleteObject(writer(), o.key));
    expect((await listAll(writer(), prefix)).objects).toHaveLength(0);
  }, 600_000);

  it("lets the read key in", async () => {
    const result = await testRead(reader());
    expect(result).toMatchObject({ ok: true });
    expectNoSecret(result);
  });

  it("lets the write key put and the read key see, and refuses the read key a put", async () => {
    const key = `${prefix}write/one.csv`;
    const body = new Blob(["a,b\n1,2\n"], { type: "text/csv" });
    expect(await putObject(writer(), key, body)).toMatchObject({ size: body.size, parts: 1 });
    expect(await headObject(reader(), key)).toMatchObject({ size: body.size });
    const refused = await failureOf(putObject(reader({ allowWrites: true }), `${prefix}write/refused.csv`, body));
    expect(refused.kind).toBe("forbidden");
    expect(await headObject(reader(), `${prefix}write/refused.csv`)).toBeNull();
  });

  it("lists one folder: its files and the folders directly under it", async () => {
    const top = await listObjects(reader(), { prefix, delimiter: "/" });
    expect(top.objects).toEqual([]);
    expect(top.folders.sort()).toEqual([`${prefix}archived/`, `${prefix}bin/`, `${prefix}many/`, `${prefix}odd/`, `${prefix}sales/`, `${prefix}write/`].filter((f) => archivedMade || !f.endsWith("archived/")).sort());
    const sales = await listObjects(reader(), { prefix: `${prefix}sales/`, delimiter: "/" });
    expect(sales.objects.map((o) => o.key)).toEqual([`${prefix}sales/summary.csv`]);
    expect(sales.folders).toEqual([`${prefix}sales/2025/`]);
  });

  it("gives back keys that need encoding exactly as they were written, and reads each one", async () => {
    const listed = await listAll(reader(), `${prefix}odd/`);
    expect(listed.objects.map((o) => o.key).sort()).toEqual([...oddKeys].sort());
    const folder = await listObjects(reader(), { prefix: `${prefix}odd/`, delimiter: "/" });
    expect(folder.folders).toEqual([`${prefix}odd/日本語/`]);
    for (const key of oddKeys) {
      const response = await openObject(reader(), key);
      expect(await response.text()).toBe(`name\n${key.slice(prefix.length)}\n`);
    }
  }, 120_000);

  it("pages through a listing of more than 1,000 keys", async () => {
    const first = await listObjects(reader(), { prefix: `${prefix}many/` });
    expect(first.objects).toHaveLength(1000);
    expect(first.nextToken).toBeTruthy();
    const second = await listObjects(reader(), { prefix: `${prefix}many/`, continuationToken: first.nextToken! });
    expect(second.objects).toHaveLength(MANY - 1000);
    expect(second.nextToken).toBeNull();

    const pages: number[] = [];
    const all = await listAll(reader(), `${prefix}many/`, { onPage: (count) => pages.push(count) });
    expect(all.truncated).toBe(false);
    expect(all.objects.map((o) => o.key)).toEqual(manyKeys);
    expect(pages).toEqual([1000, MANY]);
    expect(await listAll(reader(), `${prefix}many/`, { limit: 600 })).toMatchObject({ truncated: true });
  }, 120_000);

  it("reads a byte range", async () => {
    const response = await openObject(reader(), smallKey, { range: { start: 1000, end: 1999 } });
    expect(response.status).toBe(206);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(smallBytes.slice(1000, 2000));
  });

  it("writes a big file in parts, and reads it back in ranged parts, byte for byte", async () => {
    const size = 64 * 1024 * 1024 + 2 * 1024 * 1024 + 4321; // just over the single-request limit: five parts of 16 MiB
    const bytes = patterned(size, 3);
    const key = `${prefix}bin/big.bin`;
    const written = await putObject(writer(), key, blobOf(bytes));
    expect(written).toMatchObject({ size, parts: 5 });

    const [entry] = (await listObjects(reader(), { prefix: key })).objects;
    expect(entry).toMatchObject({ key, size });
    expect(entry.etag).toMatch(/-5$/); // a multipart object's ETag is not an MD5 of it

    let ranged = 0;
    const counting: typeof fetch = (input, init) => {
      if (new Headers(init?.headers).get("range")) ranged++;
      return fetch(input, init);
    };
    const back = await drain(openRangedStream({ ...reader(), fetchImpl: counting }, { entry }));
    expect(ranged).toBe(Math.ceil(size / (8 * 1024 * 1024)));
    expect(back.byteLength).toBe(size);
    expect(Buffer.from(back).equals(Buffer.from(bytes))).toBe(true);
  }, 900_000);

  it("stops when the object is replaced between two parts", async () => {
    const key = `${prefix}bin/replaced.bin`;
    await putObject(writer(), key, blobOf(patterned(3 * 1024 * 1024, 11)));
    const [entry] = (await listObjects(reader(), { prefix: key })).objects;
    const stream = openRangedStream(reader(), { entry, partBytes: 1024 * 1024, attempts: 1 }).getReader();
    expect((await stream.read()).value?.byteLength).toBe(1024 * 1024);
    await putObject(writer(), key, blobOf(patterned(3 * 1024 * 1024, 12)));
    const error = await failureOf(
      (async () => {
        for (;;) if ((await stream.read()).done) break;
      })(),
    );
    expect(error.kind).toBe("changed");
  }, 120_000);

  awsOnly("tells a connection signed for the wrong region which region the bucket is in", async () => {
    const wrong = region === "us-east-1" ? "eu-west-1" : "us-east-1";
    const result = await testRead(reader({ region: wrong }));
    expect(result).toMatchObject({ ok: false, hint: { region } });
    expectNoSecret(result);
  });

  it("refuses a wrong secret, says so, and keeps both secrets out of what it says", async () => {
    const wrongSecret = `${(env.DLWAY_REAL_S3_READ_SECRET ?? "x").slice(0, -4)}AAAA`;
    const result = await testRead(reader({}, wrongSecret));
    expect(result).toMatchObject({ ok: false, kind: "auth" });
    expectNoSecret(result);
    expect(JSON.stringify(result).includes(wrongSecret)).toBe(false);
  });

  it("refuses a create-only put onto a name that is taken, in one request and in parts (the store honours If-None-Match)", async () => {
    const { putObject: put, headObject: head } = await import("../../lib/objectStore/write");
    const key = `${prefix}write/create-only.csv`;
    await put(writer(), key, new Blob(["first\n"]), { createOnly: true });
    const refused = await put(writer(), key, new Blob(["second\n"]), { createOnly: true }).catch((e: unknown) => e);
    expect(refused).toMatchObject({ kind: "exists" });
    expect(await head(reader(), key)).toMatchObject({ size: 6 });
    // a big one: the parts are sent, and the store refuses to put them together over the taken name
    const big = `${prefix}write/create-only.bin`;
    await put(writer(), big, new Blob(["x"]), { createOnly: true });
    const refusedBig = await put(writer(), big, blobOf(patterned(64 * 1024 * 1024 + 1024, 4)), { createOnly: true }).catch((e: unknown) => e);
    expect(refusedBig).toMatchObject({ kind: "exists" });
    expect(await head(reader(), big)).toMatchObject({ size: 1 });
  }, 900_000);

  it("says a missing object is not found", async () => {
    expect((await failureOf(openObject(reader(), `${prefix}no-such-object.csv`))).kind).toBe("not-found");
  });

  awsOnly("lists an archived object as archived, and says why it cannot be read", async (task) => {
    if (!archivedMade) return task.skip();
    const [entry] = (await listObjects(reader(), { prefix: archivedKey })).objects;
    expect(entry.storageClass).toBe("GLACIER");
    expect(isArchived(entry)).toBe(true);
    const error = await failureOf(openObject(reader(), archivedKey));
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/restore/i);
  });
});

// W8: what a pipeline step or an export writes carries metadata naming the write, the step and its bytes, and the same write run again is reconciled, not sent twice. Its own folder,
// deleted at the end; run alone with -t "reconciling".
run("reconciling writes on a real bucket", () => {
  const folder = `dlway-live-reconcile-${Date.now()}/`;
  afterAll(async () => {
    const left = await listAll(writer(), folder);
    await pool(left.objects, 8, (o) => deleteObject(writer(), o.key));
    expect((await listAll(writer(), folder)).objects).toHaveLength(0);
  }, 120_000);

  it("writes the step's metadata with a file, in one request and in parts; the read key reads it back; a new run is reconciled even with no record in the browser", async () => {
    const { headObject: head } = await import("../../lib/objectStore/write");
    const { resetStudioDbHandle } = await import("../../lib/idb/schema");
    const { hashBlob } = await import("../../lib/dataHub/storage/hash");
    const records = await import("../../lib/objectStore/writeRecord");
    let puts = 0;
    const counting: typeof fetch = (input, init) => {
      if (init?.method === "PUT") puts++;
      return fetch(input, init);
    };
    const w = { ...writer(), fetchImpl: counting };
    const step = (runId: string) => ({ kind: "pipeline" as const, definitionId: "def-live", nodeId: "save", runId });
    const small = new Blob(["a,b\n1,2\n"], { type: "text/csv" });
    const big = blobOf(patterned(64 * 1024 * 1024 + 1024 * 1024 + 99, 21)); // in five parts: the metadata goes with CreateMultipartUpload
    const plans = (runId: string) => [
      { projectId: "live", source: step(runId), connectionName: "real", key: `${folder}sales.csv`, body: small, onExisting: "fail" as const },
      { projectId: "live", source: step(runId), connectionName: "real", key: `${folder}big.bin`, body: big, onExisting: "fail" as const },
    ];

    for (const plan of plans("run-1")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "written" });
    const sentFirst = puts;
    expect(sentFirst).toBeGreaterThanOrEqual(6); // one, and five parts
    for (const plan of plans("run-1")) {
      const there = await head(reader(), plan.key);
      expect(there?.metadata).toEqual({ "dlway-write": "run-1:save", "dlway-step": "def-live/save", "dlway-run": "run-1", "dlway-sha256": await hashBlob(plan.body) });
    }

    // another browser (no record of what was sent): the objects' own metadata says this step put these bytes there
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    resetStudioDbHandle();
    expect(await records.listWrites("live")).toHaveLength(0);
    for (const plan of plans("run-2")) expect(await records.sendFile(w, plan)).toMatchObject({ outcome: "reconciled", earlier: "run-1:save", key: plan.key });
    expect(puts).toBe(sentFirst);

    // other bytes under the step's name, still set to stop: refused, nothing written over
    const changed = { ...plans("run-3")[0], body: new Blob(["a,b\n9,9\n"]) };
    expect(await records.sendFile(w, changed).catch((e: unknown) => e)).toMatchObject({ kind: "exists" });
    expect(puts).toBe(sentFirst);
    expect((await head(reader(), changed.key))?.metadata?.["dlway-run"]).toBe("run-1");
  }, 900_000);
});
