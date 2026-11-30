// Azure Blob Storage, read with a SAS or as a public container: the listing (folders, files, pages, names that need escaping, the Archive tier), ranged reads, and what each failure says.
// The store is FakeAzure, shaped on Azure's real answers.

import { describe, expect, it } from "vitest";
import { FakeAzure } from "../../helpers/fakeCloud";
import { drain, patterned } from "../../helpers/fakeS3";
import { accountName, azureUrl, listAll, listObjects, objectLink, openObject, sasProblem, testRead } from "../../../lib/objectStore/azureClient";
import * as client from "../../../lib/objectStore/client";
import { openRangedStream } from "../../../lib/objectStore/rangedReader";
import { isArchived, ObjectStoreError, type ObjectStoreConnection, type ObjectStoreRequest } from "../../../lib/objectStore/types";

const SAS = "sv=2022-11-02&ss=b&srt=co&sp=rl&se=2099-01-01T00:00:00Z&st=2026-01-01T00:00:00Z&spr=https&sig=goodsig";

function setup(options: { sas?: string | null; publicContainer?: boolean } = {}) {
  const store = new FakeAzure("data");
  store.publicContainer = !!options.publicContainer;
  const connection: ObjectStoreConnection = { id: "az", name: "az", provider: "azure", endpoint: store.endpoint, region: "auto", bucket: "data", allowWrites: false, createdAt: 0, ...(options.sas === null ? { anonymous: true } : {}) };
  const request: ObjectStoreRequest = { connection, secret: options.sas === null ? null : { kind: "sas", sas: options.sas ?? SAS }, fetchImpl: store.fetch };
  return { store, connection, request };
}

const failure = async (promise: Promise<unknown>) => (await promise.catch((e: unknown) => e)) as ObjectStoreError;

describe("listing a container", () => {
  it("lists one folder: its blobs and the folders directly under it, with size, tag, date and tier", async () => {
    const { store, request } = setup();
    store.put("readme.txt", "hi", { etag: "0x8D7BAA64729D940", lastModified: "2020-02-26T10:26:01.000Z" });
    store.put("train/a.csv", "a,b\n1,2\n");
    store.put("train/deep/b.csv", "x");
    store.put("cold/old.csv", "y", { tier: "Archive" });
    const top = await listObjects(request, { delimiter: "/" });
    expect(top.folders.sort()).toEqual(["cold/", "train/"]);
    expect(top.objects).toEqual([{ key: "readme.txt", size: 2, etag: "0x8D7BAA64729D940", lastModified: "2020-02-26T10:26:01.000Z", storageClass: "Hot" }]);
    const cold = await listObjects(request, { prefix: "cold/", delimiter: "/" });
    expect(isArchived(cold.objects[0])).toBe(true);
  });

  it("sends the service version and the SAS, and nothing else that could sign", async () => {
    const { store, request } = setup();
    store.put("a.csv", "x");
    await listObjects(request);
    const [sent] = store.requests;
    expect(sent.headers["x-ms-version"]).toBe("2021-08-06");
    expect(sent.url.searchParams.get("sig")).toBe("goodsig");
    expect(sent.url.searchParams.get("restype")).toBe("container");
    expect(sent.headers.authorization).toBeUndefined();
    // a SAS link is the same address every time: never answered from the browser's cache
    expect(store.requests.every((r) => r.cache === "no-store")).toBe(true);
  });

  it("gives back names that need escaping exactly as they are, and leaves folder markers out", async () => {
    const { store, request } = setup();
    const names = ["a b.csv", "é+ü & <x>.csv", "100% \"done\".csv", "日本語/データ.csv"];
    for (const name of names) store.put(`odd/${name}`, name);
    store.put("odd/", "");
    const all = await listAll(request, "odd/");
    expect(all.objects.map((o) => o.key).sort()).toEqual(names.map((n) => `odd/${n}`).sort());
    for (const name of names) expect(await (await openObject(request, `odd/${name}`)).text()).toBe(name);
  });

  it("pages through a listing with Azure's markers", async () => {
    const { store, request } = setup();
    for (let i = 0; i < 12; i++) store.put(`many/${String(i).padStart(2, "0")}.csv`, String(i));
    const first = await listObjects(request, { prefix: "many/", maxKeys: 5 });
    expect(first.objects).toHaveLength(5);
    expect(first.nextToken).toBeTruthy();
    const pages: number[] = [];
    const all = await client.listAll(request, "many/", { onPage: (n) => pages.push(n) });
    expect(all.objects).toHaveLength(12);
    expect(await listAll(request, "many/", { limit: 7 })).toMatchObject({ truncated: true });
  });
});

describe("reading a blob", () => {
  it("reads a byte range, and a big blob in parts, byte for byte", async () => {
    const { store, request } = setup();
    const bytes = patterned(100_000, 5);
    store.put("big.bin", bytes);
    const part = await openObject(request, "big.bin", { range: { start: 10, end: 19 } });
    expect(part.status).toBe(206);
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(10, 20));
    const [entry] = (await listObjects(request, { prefix: "big.bin" })).objects;
    const back = await drain(openRangedStream(request, { entry, partBytes: 16_384 }));
    expect(back).toEqual(bytes);
  });

  it("notices a blob replaced between two parts", async () => {
    const { store, request } = setup();
    store.put("swap.bin", patterned(50_000, 1));
    const [entry] = (await listObjects(request, { prefix: "swap.bin" })).objects;
    const reader = openRangedStream(request, { entry, partBytes: 10_000, attempts: 1 }).getReader();
    await reader.read();
    store.put("swap.bin", patterned(50_000, 2));
    const error = await failure((async () => {
      for (;;) if ((await reader.read()).done) break;
    })());
    expect(error.kind).toBe("changed");
  });

  it("hands a reader a link with the SAS, for query in place", () => {
    const { request } = setup();
    expect(objectLink(request, "a b/c.parquet")).toBe(`https://acct.blob.core.windows.net/data/a%20b/c.parquet?${SAS}`);
  });
});

describe("a public container", () => {
  it("is read with no SAS at all", async () => {
    const { store, request } = setup({ sas: null, publicContainer: true });
    store.put("open.csv", "x");
    expect((await listObjects(request)).objects.map((o) => o.key)).toEqual(["open.csv"]);
    expect(store.requests.every((r) => !r.url.searchParams.has("sig"))).toBe(true);
  });

  it("says a private container needs a SAS (Azure will not say whether it exists)", async () => {
    const { request } = setup({ sas: null, publicContainer: false });
    const error = await failure(listObjects(request));
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/not public \(or does not exist\): add a SAS/);
  });
});

describe("what a failure says", () => {
  it("names a wrong SAS, one without the permission, a missing container and an archived blob, and never shows the SAS", async () => {
    const wrong = setup({ sas: SAS.replace("goodsig", "badsig") });
    const auth = await failure(listObjects(wrong.request));
    expect(auth.kind).toBe("auth");
    expect(auth.message).not.toMatch(/badsig|sig=|se=2099/);

    const readOnly = setup();
    readOnly.store.sasPermissions = "r";
    expect((await failure(listObjects(readOnly.request))).kind).toBe("forbidden");

    const missing = setup();
    missing.connection.bucket = "nope";
    expect((await failure(listObjects(missing.request))).kind).toBe("not-found");

    const cold = setup();
    cold.store.put("old.csv", "x", { tier: "Archive" });
    const archived = await failure(openObject(cold.request, "old.csv"));
    expect(archived.kind).toBe("forbidden");
    expect(archived.message).toMatch(/Archive tier; rehydrate/);
  });

  it("says when the account forbids reading without a key", async () => {
    const { store, request } = setup({ sas: null });
    store.noPublicAccess = true;
    const error = await failure(listObjects(request));
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/does not allow reading without a key/);
  });

  it("tells a storage account that does not allow this site from one that cannot be reached", async () => {
    const blocked = setup();
    blocked.store.allowsThisSite = false;
    const cors = await failure(listObjects(blocked.request));
    expect(cors.kind).toBe("cors");
    expect(cors.message).toMatch(/storage account has to allow this site/);
    const down = setup();
    down.store.reachable = false;
    expect((await failure(listObjects(down.request))).kind).toBe("network");
  });
});

describe("checking a SAS before it is sent", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  it("names an expired SAS, one for a single blob, one without list or read, and text that is not a SAS", () => {
    expect(sasProblem("sv=2022-11-02&sp=rl&se=2026-11-01T00:00:00Z&sig=x", now)).toMatch(/expired on/);
    expect(sasProblem("sv=2022-11-02&sr=b&sp=r&sig=x", now)).toMatch(/single blob/);
    expect(sasProblem("sv=2022-11-02&sr=c&sp=r&sig=x", now)).toMatch(/lacks the List permission/);
    expect(sasProblem("sv=2022-11-02&sr=c&sp=w&sig=x", now)).toMatch(/Read and List permissions/);
    expect(sasProblem("hello", now)).toMatch(/not a SAS/);
    expect(sasProblem(SAS, now)).toBeNull();
    expect(sasProblem(`?${SAS}`, now)).toBeNull();
  });

  it("does not ask Azure about a SAS it already knows has expired", async () => {
    const { store, request } = setup({ sas: "sv=2022-11-02&sp=rl&se=2020-01-01T00:00:00Z&sig=goodsig" });
    expect(await testRead(request)).toMatchObject({ ok: false, kind: "auth" });
    expect(store.requests).toHaveLength(0);
    expect(await testRead(setup().request)).toMatchObject({ ok: true });
  });
});

describe("addresses", () => {
  it("names the account from its address, Azure's or an emulator's, and builds blob addresses", () => {
    const base: ObjectStoreConnection = { id: "x", name: "x", provider: "azure", region: "auto", bucket: "c", allowWrites: false, createdAt: 0 };
    expect(accountName({ ...base, endpoint: "https://mystore.blob.core.windows.net" })).toBe("mystore");
    expect(accountName({ ...base, endpoint: "http://127.0.0.1:10000/devstoreaccount1" })).toBe("devstoreaccount1");
    expect(azureUrl({ ...base, endpoint: "http://127.0.0.1:10000/devstoreaccount1/" }, "a/b c.csv")).toBe("http://127.0.0.1:10000/devstoreaccount1/c/a/b%20c.csv");
    expect(() => azureUrl(base, null)).toThrow(/storage account address/);
  });
});
