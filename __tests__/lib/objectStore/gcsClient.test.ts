// Google Cloud Storage's JSON interface, read with a pasted access token or as a public bucket: the listing (folders, files, pages), ranged reads, the link handed to a reader, and what
// each failure says. The store is FakeGcs, shaped on Google's real answers.

import { describe, expect, it } from "vitest";
import { FakeGcs } from "../../helpers/fakeCloud";
import { drain, patterned } from "../../helpers/fakeS3";
import { gcsMediaUrl, listAll, listObjects, objectLink, openObject, testRead, tokenLikelyExpired } from "../../../lib/objectStore/gcsClient";
import { openRangedStream } from "../../../lib/objectStore/rangedReader";
import type { ObjectStoreConnection, ObjectStoreError, ObjectStoreRequest } from "../../../lib/objectStore/types";

const TOKEN = "ya29.good-token";

function setup(options: { token?: string | null; publicBucket?: boolean } = {}) {
  const store = new FakeGcs("data");
  store.publicBucket = !!options.publicBucket;
  const connection: ObjectStoreConnection = { id: "g", name: "g", provider: "gcs", region: "auto", bucket: "data", allowWrites: false, createdAt: 0, ...(options.token === null ? { anonymous: true } : {}) };
  const request: ObjectStoreRequest = { connection, secret: options.token === null ? null : { kind: "token", token: options.token ?? TOKEN, givenAt: Date.now() }, fetchImpl: store.fetch };
  return { store, connection, request };
}

const failure = async (promise: Promise<unknown>) => (await promise.catch((e: unknown) => e)) as ObjectStoreError;

describe("listing a bucket", () => {
  it("lists one folder: its files and the folders directly under it, and leaves folder markers out", async () => {
    const { store, request } = setup();
    store.put("readme.txt", "hi", { etag: "CIri/NW9wdYCEAE=" });
    store.put("train/a.csv", "a,b\n1,2\n");
    store.put("train/", "");
    store.put("test/b.csv", "x");
    const top = await listObjects(request, { delimiter: "/" });
    expect(top.folders.sort()).toEqual(["test/", "train/"]);
    expect(top.objects).toEqual([{ key: "readme.txt", size: 2, etag: "CIri/NW9wdYCEAE=", lastModified: "2026-11-20T10:00:00.000Z", storageClass: "STANDARD" }]);
    const train = await listObjects(request, { prefix: "train/", delimiter: "/" });
    expect(train.objects.map((o) => o.key)).toEqual(["train/a.csv"]);
  });

  it("signs in with the token in a header, never in the listing's address", async () => {
    const { store, request } = setup();
    store.put("a.csv", "x");
    await listObjects(request);
    const [sent] = store.requests;
    expect(sent.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent.url.search).not.toContain(TOKEN);
    expect(sent.cache).toBe("no-store");
  });

  it("pages through a listing", async () => {
    const { store, request } = setup();
    for (let i = 0; i < 11; i++) store.put(`many/${String(i).padStart(2, "0")}.csv`, String(i));
    const first = await listObjects(request, { prefix: "many/", maxKeys: 4 });
    expect(first.objects).toHaveLength(4);
    expect(first.nextToken).toBeTruthy();
    expect((await listAll(request, "many/")).objects).toHaveLength(11);
  });

  it("reads a public bucket with no token at all", async () => {
    const { store, request } = setup({ token: null, publicBucket: true });
    store.put("open.csv", "x");
    expect((await listObjects(request)).objects).toHaveLength(1);
    expect(store.requests.every((r) => !r.headers.authorization)).toBe(true);
  });
});

describe("reading an object", () => {
  it("reads a range from the download address, and a big object in parts", async () => {
    const { store, request } = setup();
    const bytes = patterned(70_000, 9);
    store.put("dir/big file.bin", bytes);
    const part = await openObject(request, "dir/big file.bin", { range: { start: 100, end: 199 } });
    expect(part.status).toBe(206);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(100, 200));
    expect(store.requests.at(-1)!.url.pathname).toBe("/download/storage/v1/b/data/o/dir%2Fbig%20file.bin");
    const [entry] = (await listObjects(request, { prefix: "dir/" })).objects;
    expect(await drain(openRangedStream(request, { entry, partBytes: 16_384 }))).toEqual(bytes);
  });

  it("hands a reader a link that carries the token as Google's access_token, and a public link with none", () => {
    expect(objectLink(setup().request, "a/b.parquet")).toBe(`${gcsMediaUrl(setup().connection, "a/b.parquet")}&access_token=${encodeURIComponent(TOKEN)}`);
    expect(objectLink(setup({ token: null }).request, "a/b.parquet")).toBe("https://storage.googleapis.com/download/storage/v1/b/data/o/a%2Fb.parquet?alt=media");
  });

  it("a reader that sends the token in the link is let in", async () => {
    const { store, request } = setup();
    store.put("x.csv", "hello");
    const response = await store.fetch(objectLink(request, "x.csv"));
    expect(await response.text()).toBe("hello");
  });
});

describe("what a failure says", () => {
  it("says an expired token should be replaced, and never shows it", async () => {
    const { request } = setup({ token: "ya29.expired-token" });
    const error = await failure(listObjects(request));
    expect(error.kind).toBe("auth");
    expect(error.message).toMatch(/expired .* gcloud auth print-access-token/);
    expect(error.message).not.toContain("ya29.expired-token");
  });

  it("says a private bucket needs a token when read as public", async () => {
    const { request } = setup({ token: null, publicBucket: false });
    const error = await failure(listObjects(request));
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/not public/);
  });

  it("names a requester-pays bucket and a missing one", async () => {
    const pays = setup();
    pays.store.requesterPays = true;
    const error = await failure(listObjects(pays.request));
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/requester-pays/);
    const missing = setup();
    missing.connection.bucket = "nope";
    expect((await failure(listObjects(missing.request))).kind).toBe("not-found");
  });

  it("knows when a pasted token is past its hour", () => {
    expect(tokenLikelyExpired(0, 59 * 60_000)).toBe(false);
    expect(tokenLikelyExpired(0, 61 * 60_000)).toBe(true);
  });

  it("tries a connection by listing one name", async () => {
    const { store, request } = setup();
    store.put("a.csv", "x");
    expect(await testRead(request)).toMatchObject({ ok: true });
    expect(await testRead(setup({ token: "ya29.nope" }).request)).toMatchObject({ ok: false, kind: "auth" });
  });
});
