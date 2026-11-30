import { describe, expect, it } from "vitest";
import { folderOf, parseLocation } from "../../../lib/objectStore/parseLocation";

describe("a pasted bucket address", () => {
  const table: [string, Record<string, unknown> | null][] = [
    ["s3://my-data", { provider: "s3", bucket: "my-data", prefix: "" }],
    ["s3://my-data/exports/2026/", { provider: "s3", bucket: "my-data", prefix: "exports/2026/", store: "Amazon S3" }],
    ["s3://my-data/exports/a%20b.csv", { provider: "s3", bucket: "my-data", prefix: "exports/a b.csv" }],
    ["  s3://my-data/x  ", { provider: "s3", bucket: "my-data", prefix: "x" }],
    ["https://my-data.s3.amazonaws.com/exports/", { provider: "s3", bucket: "my-data", prefix: "exports/" }],
    ["https://my-data.s3.us-west-2.amazonaws.com/a/b.csv", { provider: "s3", bucket: "my-data", region: "us-west-2", prefix: "a/b.csv" }],
    ["https://my.dotted.bucket.s3.eu-west-1.amazonaws.com/", { provider: "s3", bucket: "my.dotted.bucket", region: "eu-west-1" }],
    ["https://my-data.s3-eu-west-1.amazonaws.com/x", { provider: "s3", bucket: "my-data", region: "eu-west-1" }],
    ["https://s3.amazonaws.com/my-data/x/", { provider: "s3", bucket: "my-data", prefix: "x/" }],
    ["https://s3.ap-south-1.amazonaws.com/my-data/x/", { provider: "s3", bucket: "my-data", region: "ap-south-1", prefix: "x/" }],
    ["https://0123456789abcdef.r2.cloudflarestorage.com/lake/raw/", { provider: "s3", bucket: "lake", prefix: "raw/", endpoint: "https://0123456789abcdef.r2.cloudflarestorage.com", region: "auto", store: "Cloudflare R2" }],
    ["https://s3.us-west-004.backblazeb2.com/b2-bucket/dir/", { provider: "s3", bucket: "b2-bucket", prefix: "dir/", endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004" }],
    ["https://s3.eu-central-1.wasabisys.com/wasabi-bucket", { provider: "s3", bucket: "wasabi-bucket", region: "eu-central-1" }],
    ["http://localhost:9000/dev-bucket/sample/", { provider: "s3", bucket: "dev-bucket", prefix: "sample/", endpoint: "http://localhost:9000", store: "S3-compatible store" }],
    ["gs://analytics/events/2026/", { provider: "gcs", bucket: "analytics", prefix: "events/2026/", store: "Google Cloud Storage" }],
    ["https://storage.googleapis.com/analytics/events/", { provider: "gcs", bucket: "analytics", prefix: "events/" }],
    ["https://storage.cloud.google.com/analytics/events/a.csv", { provider: "gcs", bucket: "analytics", prefix: "events/a.csv" }],
    ["https://analytics.storage.googleapis.com/events/", { provider: "gcs", bucket: "analytics", prefix: "events/" }],
    ["https://console.cloud.google.com/storage/browser/analytics/events", { provider: "gcs", bucket: "analytics", prefix: "events" }],
    ["https://acct.blob.core.windows.net/container/dir/file.csv", { provider: "azure", bucket: "container", account: "acct", prefix: "dir/file.csv", store: "Azure Blob Storage" }],
    ["https://acct.blob.core.windows.net/container/dir/?sv=2022-11-02&sp=rl&sig=abc", { provider: "azure", account: "acct", bucket: "container", prefix: "dir/", sas: "sv=2022-11-02&sp=rl&sig=abc" }],
    ["az://container/dir/", { provider: "azure", bucket: "container", prefix: "dir/" }],
    ["abfss://container@acct.dfs.core.windows.net/dir/x", { provider: "azure", bucket: "container", account: "acct", prefix: "dir/x" }],
    ["", null],
    ["not a link", null],
    ["ftp://host/bucket", null],
    ["s3://", null],
    ["https://example.com", null],
  ];
  for (const [input, expected] of table) {
    it(`reads ${input ? JSON.stringify(input) : "an empty box"}`, () => {
      const parsed = parseLocation(input);
      if (expected === null) expect(parsed).toBeNull();
      else expect(parsed).toMatchObject(expected);
    });
  }

  it("does not invent a region the address does not name", () => {
    expect(parseLocation("https://my-data.s3.amazonaws.com/x")?.region).toBeUndefined();
    expect(parseLocation("s3://my-data/x")?.region).toBeUndefined();
  });

  it("finds the folder to open: the prefix when it is a folder, else the folder the file sits in", () => {
    expect(folderOf("")).toBe("");
    expect(folderOf("exports/2026/")).toBe("exports/2026/");
    expect(folderOf("exports/2026/a.csv")).toBe("exports/2026/");
    expect(folderOf("a.csv")).toBe("");
  });
});

describe("bucket addresses pasted into From URL", () => {
  it("are told apart from plain file links", async () => {
    const { bucketAddress } = await import("../../../lib/objectStore/parseLocation");
    expect(bucketAddress("s3://my-bucket/data/")?.store).toBe("Amazon S3");
    expect(bucketAddress("gs://b/x.csv")?.provider).toBe("gcs");
    expect(bucketAddress("az://container/x")?.provider).toBe("azure");
    expect(bucketAddress("https://b.s3.eu-west-1.amazonaws.com/x.csv")?.region).toBe("eu-west-1");
    expect(bucketAddress("https://acct.blob.core.windows.net/c/x.csv?sv=1&sig=a")?.sas).toBe("sv=1&sig=a");
    expect(bucketAddress("https://storage.googleapis.com/b/x.csv")?.provider).toBe("gcs");
    expect(bucketAddress("https://raw.githubusercontent.com/user/repo/main/data.csv")).toBeNull();
    expect(bucketAddress("https://example.com/files/data.csv")).toBeNull();
    expect(bucketAddress("not a link")).toBeNull();
  });
});
