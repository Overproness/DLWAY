// One small CSV from a bucket is fetched before it is imported, so it gets the parse options step a dropped file gets. What is checked: which picks get the step, that the file arrives
// whole and named for itself, and that it carries where it came from (with its content hash) for the dataset it becomes.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeS3 } from "../../helpers/fakeS3";
import { hashBlob } from "../../../lib/dataHub/storage/hash";
import type { BucketImportJobInput } from "../../../lib/objectStore/importJob";
import type { ObjectStoreConnection } from "../../../lib/objectStore/types";

const SECRET = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
let review: typeof import("../../../lib/objectStore/reviewDownload");
let connections: typeof import("../../../lib/objectStore/connections");

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  review = await import("../../../lib/objectStore/reviewDownload");
  connections = await import("../../../lib/objectStore/connections");
});

const input = (objects: { key: string; size: number }[]): BucketImportJobInput => ({ bucketImport: true, mode: "import", connectionId: "c1", datasetName: "x", prefix: "", objects: objects.map((o) => ({ ...o, etag: "e", lastModified: "2026-11-20T10:00:00.000Z" })) });

describe("which picks are reviewed first", () => {
  it("one CSV, TSV or PSV up to 64 MiB; not two files, not Parquet, not a big one", () => {
    expect(review.wantsParseStep(input([{ key: "a/sales.csv", size: 1000 }]))).toBe(true);
    expect(review.wantsParseStep(input([{ key: "a/sales.TSV", size: 1000 }]))).toBe(true);
    expect(review.wantsParseStep(input([{ key: "a/x.psv", size: review.PARSE_STEP_MAX_BYTES }]))).toBe(true);
    expect(review.wantsParseStep(input([{ key: "a/x.csv", size: review.PARSE_STEP_MAX_BYTES + 1 }]))).toBe(false);
    expect(review.wantsParseStep(input([{ key: "a/x.parquet", size: 10 }]))).toBe(false);
    expect(review.wantsParseStep(input([{ key: "a.csv", size: 1 }, { key: "b.csv", size: 1 }]))).toBe(false);
  });
});

describe("fetching it", () => {
  it("brings the file whole, named for itself, marked with the bucket it came from", async () => {
    const store = new FakeS3("data");
    const text = "region;amount\nnorth;10\nsouth;20\n";
    const object = store.put("exports/2026/sales.csv", text, { etag: "abc123" });
    const connection: ObjectStoreConnection = { id: "c1", name: "Exports", provider: "s3", endpoint: store.endpoint, region: "us-east-1", bucket: "data", allowWrites: false, createdAt: 0 };
    await connections.saveConnection(connection, SECRET, { remember: true });
    const pick = { ...input([]), objects: [{ key: object.key, size: object.bytes.byteLength, etag: "abc123", lastModified: object.lastModified }] };
    const { file, bucketRef } = await review.downloadForReview(pick, { fetchImpl: store.fetch });
    expect(file.name).toBe("sales.csv");
    expect(await file.text()).toBe(text);
    expect(bucketRef).toMatchObject({ provider: "s3", connectionId: "c1", connectionName: "Exports", bucket: "data", prefix: "exports/2026/", mode: "import" });
    expect(bucketRef.objects).toEqual([{ key: object.key, size: text.length, etag: "abc123", lastModified: object.lastModified, path: "sales.csv", hash: await hashBlob(file) }]);
    // read as a ranged request, signed in its address (no key in a header)
    const read = store.requests.find((r) => r.url.pathname.endsWith("sales.csv"))!;
    expect(read.headers.range).toBe(`bytes=0-${text.length - 1}`);
    expect(read.headers.authorization).toBeUndefined();
  });

  it("says when the connection's key is not in this browser", async () => {
    const connection: ObjectStoreConnection = { id: "c1", name: "Exports", provider: "s3", region: "us-east-1", bucket: "data", allowWrites: false, createdAt: 0 };
    await connections.saveConnection(connection, null, { remember: true });
    await expect(review.downloadForReview(input([{ key: "a.csv", size: 3 }]))).rejects.toThrow(/not kept in this browser/);
  });
});
