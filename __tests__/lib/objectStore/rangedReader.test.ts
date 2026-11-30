// The ranged reader: an object read in parts that comes back byte for byte, asks again for a part that failed for a reason that may pass, and stops (rather than hand over a mixture) when the
// object changed under it.

import { describe, expect, it, vi } from "vitest";
import { drain, FakeS3, patterned } from "../../helpers/fakeS3";
import { openRangedStream } from "../../../lib/objectStore/rangedReader";
import type { ObjectStoreConnection, ObjectStoreRequest } from "../../../lib/objectStore/types";

const secret = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

function setup(size = 10_500, partBytes = 1000) {
  const store = new FakeS3("data");
  const connection: ObjectStoreConnection = { id: "c1", name: "test", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: false, createdAt: 0 };
  const request: ObjectStoreRequest = { connection, secret, fetchImpl: store.fetch };
  const bytes = patterned(size);
  const object = store.put("big.bin", bytes);
  const entry = { key: "big.bin", size, etag: object.etag };
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  return { store, request, bytes, entry, partBytes, waits, sleep, open: (extra: Partial<Parameters<typeof openRangedStream>[1]> = {}) => openRangedStream(request, { entry, partBytes, sleep, ...extra }) };
}

const reads = (store: FakeS3) => store.requests.filter((r) => r.method === "GET" && r.headers.range);

describe("reading an object in parts", () => {
  it("comes back byte for byte, each part one ranged request", async () => {
    const { store, bytes, open } = setup();
    expect(await drain(open())).toEqual(bytes);
    const ranges = reads(store).map((r) => r.headers.range);
    expect(ranges).toHaveLength(11);
    expect(ranges[0]).toBe("bytes=0-999");
    expect(ranges.at(-1)).toBe("bytes=10000-10499");
  });

  it("reads an object that is exactly one part, and one that is one byte", async () => {
    const exact = setup(1000);
    expect(await drain(exact.open())).toEqual(exact.bytes);
    expect(reads(exact.store)).toHaveLength(1);
    const tiny = setup(1);
    expect(await drain(tiny.open())).toEqual(tiny.bytes);
  });

  it("opens an empty object without asking the store for anything", async () => {
    const { store, open } = setup(0);
    expect((await drain(open())).byteLength).toBe(0);
    expect(reads(store)).toHaveLength(0);
  });

  it("asks only as fast as the reader takes: a stream nobody reads is not fetched", async () => {
    const { store, open } = setup();
    open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // at most the first parts the stream's own queue holds, never the whole object
    expect(reads(store).length).toBeLessThanOrEqual(2);
  });
});

describe("a part that fails", () => {
  it("is asked for again after a dropped connection, with a wait that grows", async () => {
    const { store, bytes, waits, open } = setup();
    store.fail((r) => r.headers.range === "bytes=3000-3999", "network", 3);
    const onRetry = vi.fn();
    expect(await drain(open({ onRetry }))).toEqual(bytes);
    expect(onRetry).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(onRetry.mock.calls[0][0]).toMatchObject({ key: "big.bin", part: 4, attempt: 1 });
  });

  it("is asked for again when the store is busy (503)", async () => {
    const { store, bytes, open } = setup();
    store.fail((r) => r.headers.range === "bytes=0-999", "busy", 2);
    expect(await drain(open())).toEqual(bytes);
  });

  it("treats a blocked answer after the first part as a dropped connection, not a missing CORS rule", async () => {
    const { store, bytes, open } = setup();
    store.fail((r) => r.headers.range === "bytes=2000-2999", "cors", 1);
    expect(await drain(open())).toEqual(bytes);
  });

  it("gives up after its attempts, saying what failed and naming no signature", async () => {
    const { store, open } = setup();
    store.fail((r) => r.headers.range === "bytes=1000-1999", "busy", 99);
    const error = await drain(open({ attempts: 3 })).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 503 });
    expect((error as Error).message).not.toMatch(/X-Amz-Signature/);
    expect(reads(store).filter((r) => r.headers.range === "bytes=1000-1999")).toHaveLength(3);
  });

  it("does not ask again for a wrong key or a missing object", async () => {
    const { store, request, entry } = setup();
    store.denyWith = "Access Denied";
    const sleep = vi.fn(async () => undefined);
    const error = await drain(openRangedStream(request, { entry, partBytes: 1000, sleep })).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "forbidden" });
    expect(sleep).not.toHaveBeenCalled();
    expect(reads(store)).toHaveLength(1);
  });

  it("tries a blocked answer on the very first part only once: that is a bucket that does not allow this site", async () => {
    const { store, request, entry } = setup();
    store.allowsThisSite = false;
    const sleep = vi.fn(async () => undefined);
    const error = await drain(openRangedStream(request, { entry, partBytes: 1000, sleep })).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "cors" });
    expect(sleep).not.toHaveBeenCalled();
  });

  it("asks again for a blocked first part once the store is known to let this page read it (a dropped connection, not CORS)", async () => {
    const { store, bytes, open } = setup();
    store.fail((r) => r.headers.range === "bytes=0-999", "cors", 1);
    expect(await drain(open({ storeKnownReachable: () => true }))).toEqual(bytes);
    expect(reads(store).filter((r) => r.headers.range === "bytes=0-999")).toHaveLength(2);
  });
});

describe("an object that changed", () => {
  it("stops when a later part comes from a different version, and reads no further", async () => {
    const { store, open } = setup();
    store.onRead = (_request, n) => {
      if (n === 4) store.put("big.bin", patterned(10_500, 99), { etag: "replaced" });
    };
    const error = await drain(open()).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "changed" });
    expect((error as Error).message).toMatch(/changed while it was being read/);
    expect(reads(store).length).toBeLessThan(11);
  });

  it("stops when its size is not the one that was listed", async () => {
    const { store, request, entry } = setup();
    store.put("big.bin", patterned(2000), { etag: entry.etag });
    const error = await drain(openRangedStream(request, { entry, partBytes: 1000, sleep: async () => undefined })).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "changed" });
  });

  it("says a shrunk object is changed (the range is no longer there)", async () => {
    const { store, request } = setup();
    store.put("big.bin", patterned(50), { etag: "same" });
    const error = await drain(openRangedStream(request, { entry: { key: "big.bin", size: 10_500, etag: null }, partBytes: 1000, sleep: async () => undefined })).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "changed" });
  });
});

describe("stopping", () => {
  it("stops fetching when the reader cancels", async () => {
    const { store, open } = setup();
    const stream = open();
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    const before = reads(store).length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reads(store).length).toBe(before);
  });

  it("stops with the abort signal's reason", async () => {
    const { open } = setup();
    const controller = new AbortController();
    const stream = open({ signal: controller.signal });
    const reader = stream.getReader();
    await reader.read();
    controller.abort(new DOMException("cancelled", "AbortError"));
    const error = await (async () => {
      for (;;) if ((await reader.read()).done) return null;
    })().catch((e: unknown) => e);
    expect(error).toMatchObject({ name: "AbortError" });
  });
});

describe("a store that ignores Range", () => {
  it("is read whole when it sends the whole object, and checked against the listed size", async () => {
    const { store, bytes, open } = setup(3500);
    store.ignoresRange = true;
    expect(await drain(open())).toEqual(bytes);
  });

  it("is refused when what it sends is not the size that was listed", async () => {
    const { store, request, entry } = setup(3500);
    store.ignoresRange = true;
    store.put("big.bin", patterned(900), { etag: entry.etag });
    const error = await drain(openRangedStream(request, { entry, partBytes: 1000, sleep: async () => undefined })).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: "changed" });
  });
});
