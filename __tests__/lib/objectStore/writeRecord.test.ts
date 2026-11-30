// Writes to a bucket are reconciled, not repeated (W8). Each object carries metadata naming the write, the writer and a hash of its bytes, on all three providers; the project keeps a
// record of every write, made before the bytes are sent. A writer that already put the same bytes there (an earlier run that stopped part-way, a run started again, an output that did
// not change) leaves the file as it is; a file someone else wrote, or other bytes, meets the writer's own rule. In-memory stores.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeS3 } from "../../helpers/fakeS3";
import { FakeAzure, FakeGcs } from "../../helpers/fakeCloud";
import { hashBlob } from "../../../lib/dataHub/storage/hash";
import type { ObjectStoreConnection, ObjectStoreRequest, StoredSecret } from "../../../lib/objectStore/types";

const S3_KEY = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
let records: typeof import("../../../lib/objectStore/writeRecord");
let write: typeof import("../../../lib/objectStore/write");

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  records = await import("../../../lib/objectStore/writeRecord");
  write = await import("../../../lib/objectStore/write");
});

type Store = FakeS3 | FakeAzure | FakeGcs;
const providers: { name: string; make: () => { store: Store; request: ObjectStoreRequest } }[] = [
  {
    name: "S3",
    make: () => {
      const store = new FakeS3("data");
      return { store, request: { connection: { id: "c", name: "Out", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: true, createdAt: 0 }, secret: S3_KEY, fetchImpl: store.fetch } };
    },
  },
  {
    name: "Azure",
    make: () => {
      const store = new FakeAzure("data");
      store.sasPermissions = "rlcw";
      const connection: ObjectStoreConnection = { id: "c", name: "Out", provider: "azure", endpoint: store.endpoint, region: "auto", bucket: "data", allowWrites: true, createdAt: 0 };
      return { store, request: { connection, secret: { kind: "sas", sas: "sv=1&sp=rlcw&se=2099-01-01T00:00:00Z&sig=goodsig" } as StoredSecret, fetchImpl: store.fetch } };
    },
  },
  {
    name: "Google",
    make: () => {
      const store = new FakeGcs("data");
      const connection: ObjectStoreConnection = { id: "c", name: "Out", provider: "gcs", region: "auto", bucket: "data", allowWrites: true, createdAt: 0 };
      return { store, request: { connection, secret: { kind: "token", token: "ya29.good-token", givenAt: Date.now() } as StoredSecret, fetchImpl: store.fetch } };
    },
  },
];

const step = (runId: string, nodeId = "save") => ({ kind: "pipeline" as const, definitionId: "def-1", nodeId, runId });
const plan = (runId: string, body: Blob, onExisting: "rename" | "replace" | "fail" = "rename", nodeId = "save") => ({ projectId: "p1", source: step(runId, nodeId), connectionName: "Out", key: "out/sales.csv", body, onExisting });
const puts = (store: Store) => store.requests.filter((r) => r.method === "PUT" || (r.method === "POST" && !r.url.search.includes("uploads"))).length;

for (const provider of providers) {
  describe(`${provider.name}`, () => {
    it("writes the object with metadata naming the write, the writer and its bytes, and reads it back", async () => {
      const { request } = provider.make();
      const body = new Blob(["a,b\n1,2\n"]);
      const out = await records.sendFile(request, plan("run-1", body));
      expect(out).toMatchObject({ key: "out/sales.csv", outcome: "written" });
      const head = await write.headObject(request, "out/sales.csv");
      expect(head?.metadata).toMatchObject({ "dlway-write": "run-1:save", "dlway-step": "def-1/save", "dlway-run": "run-1", "dlway-sha256": await hashBlob(body) });
      const [entry] = await records.listWrites("p1");
      expect(entry).toMatchObject({ writeId: "run-1:save", key: "out/sales.csv", status: "written", size: body.size, connectionName: "Out" });
    });

    it("does not send again what the same step already put there with the same bytes: a new run is reconciled", async () => {
      const { store, request } = provider.make();
      const body = new Blob(["a,b\n1,2\n"]);
      await records.sendFile(request, plan("run-1", body));
      const before = puts(store);
      const again = await records.sendFile(request, plan("run-2", body));
      expect(again).toMatchObject({ key: "out/sales.csv", outcome: "reconciled", earlier: "run-1:save" });
      expect(puts(store)).toBe(before);
      expect(store.objects.size).toBe(1); // no numbered copy
    });

    it("treats other bytes, another step's file, and someone else's file by the writer's own rule", async () => {
      const { store, request } = provider.make();
      await records.sendFile(request, plan("run-1", new Blob(["a,b\n1,2\n"])));
      // other bytes from the same step: numbered
      expect(await records.sendFile(request, plan("run-2", new Blob(["a,b\n3,4\n"])))).toMatchObject({ key: "out/sales (2).csv", outcome: "renamed" });
      // the same bytes from another step: not that step's file, so numbered
      expect(await records.sendFile(request, plan("run-3", new Blob(["a,b\n1,2\n"]), "rename", "other"))).toMatchObject({ outcome: "renamed" });
      // someone else's file under the name, with nothing to say it is ours: the rule (stop)
      store.put("out/theirs.csv", "x");
      const theirs = await records.sendFile(request, { ...plan("run-4", new Blob(["x"]), "fail"), key: "out/theirs.csv" }).catch((e: unknown) => e);
      expect(theirs).toMatchObject({ kind: "exists" });
    });
  });
}

describe("when the store hides its metadata (an S3 CORS rule that does not expose it)", () => {
  it("the project's record says what this step wrote, and a run cut off mid-send is reconciled and marked done", async () => {
    const { store, request } = providers[0].make();
    (store as FakeS3).exposesMetadata = false;
    const body = new Blob(["id\n1\n"]);
    // the bytes land, but the run is cut off before it hears back
    let cut = true;
    const flaky: typeof fetch = async (input, init) => {
      const response = await store.fetch(input, init);
      if (cut && (init?.method ?? "GET") === "PUT") {
        cut = false;
        throw new TypeError("Failed to fetch");
      }
      return response;
    };
    const failed = await records.sendFile({ ...request, fetchImpl: flaky }, plan("run-1", body)).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(Error);
    expect((await records.listWrites("p1"))[0]).toMatchObject({ status: "sending", key: "out/sales.csv" });
    expect(await records.writesOfStep("p1", "run-1", "save")).toHaveLength(1);

    const again = await records.sendFile(request, plan("run-2", body));
    expect(again).toMatchObject({ outcome: "reconciled", earlier: "run-1:save" });
    expect((await records.listWrites("p1"))[0]).toMatchObject({ status: "written" });
    expect(store.objects.size).toBe(1);
  });

  it("someone else's file with the same bytes and no record is not taken for this step's", async () => {
    const { store, request } = providers[0].make();
    (store as FakeS3).exposesMetadata = false;
    store.put("out/sales.csv", "id\n1\n");
    expect(await records.sendFile(request, plan("run-1", new Blob(["id\n1\n"])))).toMatchObject({ outcome: "renamed", key: "out/sales (2).csv" });
  });

  it("a step set to replace reconciles only under the name itself, not a numbered copy", async () => {
    const { store, request } = providers[0].make();
    const body = new Blob(["id\n1\n"]);
    store.put("out/sales.csv", "someone else's");
    await records.sendFile(request, plan("run-1", body, "rename")); // went to "out/sales (2).csv"
    const replaced = await records.sendFile(request, plan("run-2", body, "replace"));
    expect(replaced).toMatchObject({ key: "out/sales.csv", outcome: "replaced" });
  });
});

describe("the record", () => {
  it("keeps the newest writes only, up to its limit", async () => {
    const { request } = providers[0].make();
    for (let i = 0; i < 3; i++) await records.sendFile(request, { ...plan(`run-${i}`, new Blob([`v${i}`])), key: `out/f${i}.csv` });
    const list = await records.listWrites("p1");
    expect(list.map((w) => w.key)).toEqual(["out/f0.csv", "out/f1.csv", "out/f2.csv"]);
    // a full record: the oldest entry goes when a new write is made
    const { put } = await import("../../../lib/idb/db");
    const { openStudioDb } = await import("../../../lib/idb/schema");
    const filler = Array.from({ length: records.WRITE_RECORD_LIMIT }, (_, i) => ({ ...list[0], writeId: `old-${i}:save`, key: `old/${i}.csv` }));
    await put(await openStudioDb(), "kv", { key: "objectStore.writes.p1", value: filler });
    await records.sendFile(request, { ...plan("run-new", new Blob(["new"])), key: "out/new.csv" });
    const after = await records.listWrites("p1");
    expect(after).toHaveLength(records.WRITE_RECORD_LIMIT);
    expect(after[0].key).toBe("old/1.csv");
    expect(after.at(-1)).toMatchObject({ key: "out/new.csv", status: "written" });
  });
});
