// Reading a bucket: the listing (folders, files, pages, keys that need decoding), a ranged read, a public bucket with no key, and what each failure says. The store is FakeS3, a bucket
// in memory that can be made to refuse, drop out or send no CORS permission.

import { describe, expect, it } from "vitest";
import { FakeS3, patterned } from "../../helpers/fakeS3";
import { listAll, listObjects, openObject, testRead } from "../../../lib/objectStore/s3Client";
import { ObjectStoreError, type ObjectStoreConnection, type ObjectStoreRequest } from "../../../lib/objectStore/types";

const secret = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

function setup(overrides: Partial<ObjectStoreConnection> = {}) {
  const store = new FakeS3("data");
  const connection: ObjectStoreConnection = { id: "c1", name: "test", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: false, createdAt: 0, ...overrides };
  const request: ObjectStoreRequest = { connection, secret: overrides.anonymous ? null : secret, fetchImpl: store.fetch };
  return { store, connection, request };
}

describe("listing a bucket", () => {
  it("lists one folder: its files, and the folders directly under it", async () => {
    const { store, request } = setup();
    store.put("readme.txt", "hi");
    store.put("train/a.csv", "a,b\n1,2\n");
    store.put("train/deep/b.csv", "x");
    store.put("test/c.csv", "y");
    const top = await listObjects(request, { delimiter: "/" });
    expect(top.folders.sort()).toEqual(["test/", "train/"]);
    expect(top.objects.map((o) => o.key)).toEqual(["readme.txt"]);
    const train = await listObjects(request, { prefix: "train/", delimiter: "/" });
    expect(train.folders).toEqual(["train/deep/"]);
    expect(train.objects).toEqual([expect.objectContaining({ key: "train/a.csv", size: 8 })]);
  });

  it("gives size, tag and date, with the tag unquoted", async () => {
    const { store, request } = setup();
    store.put("a.bin", patterned(10), { etag: "abc123-4", lastModified: "2026-01-02T03:04:05.000Z" });
    const [entry] = (await listObjects(request)).objects;
    expect(entry).toMatchObject({ key: "a.bin", size: 10, etag: "abc123-4", lastModified: "2026-01-02T03:04:05.000Z", storageClass: "STANDARD" });
  });

  it("decodes keys with spaces, plus signs, accents and symbols", async () => {
    const { store, request } = setup();
    const keys = ["reports/2026 Q1/é (final)!.csv", "a+b/c d.txt", "日本語/データ.csv", "x&y/<z>.txt"];
    for (const key of keys) store.put(key, "1");
    const listed = (await listAll(request, "")).objects.map((o) => o.key).sort();
    expect(listed).toEqual([...keys].sort());
  });

  it("decodes nothing when the store ignores encoding-type", async () => {
    const { store, request } = setup();
    store.ignoresEncodingType = true;
    store.put("a b+c.csv", "1");
    expect((await listObjects(request)).objects.map((o) => o.key)).toEqual(["a b+c.csv"]);
  });

  it("follows pages, with a continuation token that needs encoding", async () => {
    const { store, request } = setup();
    for (let i = 0; i < 25; i++) store.put(`f/${String(i).padStart(3, "0")}.csv`, "1");
    const first = await listObjects(request, { prefix: "f/", maxKeys: 10 });
    expect(first.objects).toHaveLength(10);
    expect(first.nextToken).toBeTruthy();
    const second = await listObjects(request, { prefix: "f/", maxKeys: 10, continuationToken: first.nextToken! });
    expect(second.objects[0].key).toBe("f/010.csv");
    const all = await listAll(request, "f/");
    expect(all).toMatchObject({ truncated: false });
    expect(all.objects).toHaveLength(25);
  });

  it("stops at a limit and says so", async () => {
    const { store, request } = setup();
    for (let i = 0; i < 30; i++) store.put(`k${i}`, "1");
    const found = await listAll(request, "", { limit: 12 });
    expect(found.truncated).toBe(true);
    expect(found.objects).toHaveLength(12);
  });

  it("leaves out folder markers and keeps the storage class", async () => {
    const { store, request } = setup();
    store.put("folder/", "");
    store.put("folder/a.csv", "1");
    store.put("cold.csv", "1", { storageClass: "GLACIER" });
    const listed = (await listObjects(request)).objects;
    expect(listed.map((o) => o.key).sort()).toEqual(["cold.csv", "folder/a.csv"]);
    expect(listed.find((o) => o.key === "cold.csv")?.storageClass).toBe("GLACIER");
  });

  it("lists nothing for an empty prefix", async () => {
    const { request } = setup();
    expect(await listObjects(request, { prefix: "nothing/" })).toEqual({ folders: [], objects: [], nextToken: null });
  });

  it("says so when the address is not a bucket", async () => {
    const { request } = setup();
    const error = await listObjects({ ...request, fetchImpl: (async () => new Response("<html>hello</html>", { status: 200 })) as typeof fetch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ObjectStoreError);
    expect((error as Error).message).toMatch(/did not answer with a listing/);
  });
});

describe("signed links and public buckets", () => {
  it("reads with a signed link: no header of its own, the signature in the address", async () => {
    const { store, request } = setup();
    store.put("a.csv", "1");
    await listObjects(request);
    const sent = store.requests.at(-1)!;
    expect(sent.url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(sent.url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(Object.keys(sent.headers)).not.toContain("authorization");
    expect(Object.keys(sent.headers).filter((h) => h.startsWith("x-amz"))).toEqual([]);
  });

  it("reads a public bucket with nothing signed at all", async () => {
    const { store, request } = setup({ anonymous: true });
    store.put("a.csv", "1");
    expect((await listObjects(request)).objects).toHaveLength(1);
    const sent = store.requests.at(-1)!;
    expect([...sent.url.searchParams.keys()].filter((k) => k.startsWith("X-Amz"))).toEqual([]);
    expect(Object.keys(sent.headers)).not.toContain("authorization");
  });

  it("asks for a range of an object and gets that range", async () => {
    const { store, request } = setup();
    const bytes = patterned(100);
    store.put("a.bin", bytes);
    const response = await openObject(request, "a.bin", { range: { start: 10, end: 19 } });
    expect(response.status).toBe(206);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(10, 20));
    expect(store.requests.at(-1)!.headers.range).toBe("bytes=10-19");
  });
});

describe("what a failure says", () => {
  it("tells a bucket that does not allow this site from one that cannot be reached", async () => {
    const blocked = setup();
    blocked.store.allowsThisSite = false;
    const cors = await listObjects(blocked.request).catch((e: unknown) => e);
    expect(cors).toMatchObject({ kind: "cors" });
    expect((cors as Error).message).toMatch(/GET and HEAD/);
    expect((cors as Error).message).not.toMatch(/PUT/);

    const down = setup();
    down.store.reachable = false;
    expect(await listObjects(down.request).catch((e: unknown) => e)).toMatchObject({ kind: "network" });
  });

  it("asks for the write methods too when the connection is one a pipeline writes to", async () => {
    const { store, request } = setup({ allowWrites: true });
    store.allowsThisSite = false;
    const error = (await listObjects(request).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/PUT/);
  });

  it("names a wrong key, a key that may not look, a missing bucket and a missing file", async () => {
    const denied = setup();
    denied.store.denyWith = "Access Denied";
    expect(await listObjects(denied.request).catch((e: unknown) => e)).toMatchObject({ kind: "forbidden" });

    const missing = setup({ bucket: "nope" });
    expect(await listObjects(missing.request).catch((e: unknown) => e)).toMatchObject({ kind: "not-found" });

    const { request } = setup();
    expect(await openObject(request, "absent.csv").catch((e: unknown) => e)).toMatchObject({ kind: "not-found" });
  });

  it("says an object encrypted with its owner's own key (SSE-C) cannot be read here", async () => {
    // Amazon's answer to a GET of an SSE-C object without the key
    const fetchImpl = (async () =>
      new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidRequest</Code><Message>The object was stored using a form of Server Side Encryption. The correct parameters must be provided to retrieve the object.</Message></Error>`, { status: 400 })) as typeof fetch;
    const { request } = setup();
    const error = (await openObject({ ...request, fetchImpl }, "secret.csv").catch((e: unknown) => e)) as ObjectStoreError;
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/SSE-C/);
  });

  it("says an archived object has to be restored before it can be read", async () => {
    // Amazon's answer to a GET of a Glacier object that has not been restored
    const fetchImpl = (async () =>
      new Response(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidObjectState</Code><Message>The operation is not valid for the object's storage class</Message><StorageClass>GLACIER</StorageClass></Error>`, { status: 403 })) as typeof fetch;
    const { request } = setup();
    const error = (await openObject({ ...request, fetchImpl }, "old.csv").catch((e: unknown) => e)) as ObjectStoreError;
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/archive storage class .*restore it/);
  });

  it("recognises a clock that is off, and the region a bucket is really in", async () => {
    const skewed = setup();
    skewed.store.denyWith = "Request has expired";
    expect(await listObjects(skewed.request).catch((e: unknown) => e)).toMatchObject({ kind: "clock" });

    const region = setup();
    region.store.wrongRegion = "eu-central-1";
    const error = (await listObjects(region.request).catch((e: unknown) => e)) as ObjectStoreError;
    expect(error.kind).toBe("auth");
    expect(error.hint).toEqual({ region: "eu-central-1" });
  });

  it("never puts a signature, a key or a signed link in what it says", async () => {
    const { store, request } = setup();
    // a store that echoes the signed address back in its message, as some do
    store.denyWith = "Request to https://store.test/data/?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIDEXAMPLE%2F20261123%2Fus-east-1%2Fs3%2Faws4_request was refused";
    const error = (await listObjects(request).catch((e: unknown) => e)) as Error;
    for (const leaked of ["deadbeef", "X-Amz-Signature", "X-Amz-Credential", secret.secretAccessKey, "AKIDEXAMPLE"]) expect(error.message).not.toContain(leaked);
    store.denyWith = null;
    store.reachable = false;
    const net = (await listObjects(request).catch((e: unknown) => e)) as Error;
    expect(net.message).not.toMatch(/X-Amz|Signature=/);
  });
});

describe("trying a connection to read", () => {
  it("is fine with a key that may look, and with a public bucket", async () => {
    const keyed = setup();
    expect(await testRead(keyed.request)).toMatchObject({ ok: true });
    const open = setup({ anonymous: true });
    const result = await testRead(open.request);
    expect(result).toMatchObject({ ok: true });
    expect((result as { detail: string }).detail).toMatch(/without a key/);
  });

  it("tries the folder that was pasted, so a key limited to one folder passes", async () => {
    const { store, request } = setup();
    store.put("shared/a.csv", "1");
    await testRead(request, { prefix: "shared/" });
    expect(store.requests.at(-1)!.url.searchParams.get("prefix")).toBe("shared/");
  });

  it("hands back the region the store named", async () => {
    const { store, request } = setup();
    store.wrongRegion = "ap-south-1";
    const result = await testRead(request);
    expect(result).toMatchObject({ ok: false, kind: "auth", hint: { region: "ap-south-1" } });
  });
});
