// The Azure, Google and S3 clients against REAL public data, with no account: Azure Open Datasets (a public container), a public Google Cloud Storage bucket (the JSON interface), and
// AWS Open Data (a public S3 bucket). What it proves that the in-memory stores cannot: that each service's real listing parses (Azure's XML of service version 2021-08-06 with its Data
// Lake folder markers, Google's JSON, S3's XML), that a range comes back as a range, that a reader-side link works as a reader would use it, and that a real refusal is named and shown
// without a query string. Skipped unless DLWAY_LIVE_PUBLIC_BUCKETS=1. Reads a few kilobytes from each.

import { describe, expect, it } from "vitest";
import * as client from "../../lib/objectStore/client";
import { openRangedStream } from "../../lib/objectStore/rangedReader";
import { ObjectStoreError, type ObjectStoreConnection, type ObjectStoreRequest } from "../../lib/objectStore/types";
import { drain } from "../helpers/fakeS3";

const run = process.env.DLWAY_LIVE_PUBLIC_BUCKETS ? describe : describe.skip;

const base = { id: "live", name: "live", allowWrites: false, createdAt: 0, anonymous: true } as const;
const azure: ObjectStoreRequest = { connection: { ...base, provider: "azure", endpoint: "https://azureopendatastorage.blob.core.windows.net", region: "auto", bucket: "mnist" }, secret: null };
const google: ObjectStoreRequest = { connection: { ...base, provider: "gcs", region: "auto", bucket: "anaconda-public-data" }, secret: null };
const aws: ObjectStoreRequest = { connection: { ...base, provider: "s3", region: "us-east-1", bucket: "noaa-ghcn-pds" }, secret: null };

const failure = async (promise: Promise<unknown>) => (await promise.catch((e: unknown) => e)) as ObjectStoreError;

run("real public data, no account", () => {
  it("Azure: lists a folder of a public container, leaves Data Lake folder markers out, and reads a blob whole and in parts", async () => {
    const top = await client.listObjects(azure, { prefix: "processed/", delimiter: "/" });
    expect(top.folders).toContain("processed/dataset_filter=all/");
    expect(top.objects.map((o) => o.key)).toContain("processed/t10k.csv");
    const t10k = top.objects.find((o) => o.key === "processed/t10k.csv")!;
    expect(t10k.size).toBeGreaterThan(1_000_000);
    expect(t10k.etag).toMatch(/^0x8D/);
    expect(t10k.lastModified).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const manifest = await client.listObjects(azure, { prefix: "processedManifest", delimiter: "/" });
    // "processedManifest" is an empty blob marked as a directory: a folder, not a file
    expect(manifest.objects.map((o) => o.key)).not.toContain("processedManifest");
    const inside = await client.listAll(azure, "processedManifest/");
    const json = inside.objects.find((o) => o.key === "processedManifest/manifest.json")!;
    expect(json.size).toBeGreaterThan(100);

    const range = await client.openObject(azure, "processed/t10k.csv", { range: { start: 0, end: 99 } });
    expect(range.status).toBe(206);
    expect((await range.arrayBuffer()).byteLength).toBe(100);
    const whole = await drain(openRangedStream(azure, { entry: json, partBytes: 512 }));
    expect(whole.byteLength).toBe(json.size);
    expect(JSON.parse(new TextDecoder().decode(whole))).toBeTruthy();
  });

  it("Azure: a container that is not public (or not there) asks for a SAS, without a query string", async () => {
    const missing: ObjectStoreRequest = { connection: { ...azure.connection, bucket: "no-such-container-dlway" }, secret: null };
    const error = await failure(client.listObjects(missing));
    expect(error).toBeInstanceOf(ObjectStoreError);
    expect(error.kind).toBe("forbidden");
    expect(error.message).toMatch(/add a SAS/);
    expect(error.message).not.toMatch(/restype=|comp=list/);
  });

  it("Google: lists a public bucket's folders over the JSON interface, and reads a range through the link a reader is given", async () => {
    const top = await client.listObjects(google, { prefix: "nyc-taxi/", delimiter: "/", maxKeys: 50 });
    expect(top.folders.length).toBeGreaterThan(0);
    const files = await client.listObjects(google, { prefix: "nyc-taxi/2015.parquet/", maxKeys: 3 });
    expect(files.objects).toHaveLength(3);
    expect(files.nextToken).toBeTruthy();
    const [first] = files.objects;
    const range = await client.openObject(google, first.key, { range: { start: 0, end: 3 } });
    expect(range.status).toBe(206);
    expect(new TextDecoder().decode(await range.arrayBuffer())).toBe("PAR1");
    // the link DuckDB would be handed: a plain GET with a Range, no headers of ours
    const link = await client.objectLink(google, first.key);
    const viaLink = await fetch(link, { headers: { range: `bytes=${first.size - 4}-${first.size - 1}` } });
    expect(viaLink.status).toBe(206);
    expect(new TextDecoder().decode(await viaLink.arrayBuffer())).toBe("PAR1");
  });

  it("Google: a token that is not accepted is named as such, and not repeated", async () => {
    const bad: ObjectStoreRequest = { connection: { ...google.connection, anonymous: false }, secret: { kind: "token", token: "ya29.not-a-real-token", givenAt: Date.now() } };
    const error = await failure(client.listObjects(bad, { maxKeys: 1 }));
    expect(error.kind).toBe("auth");
    expect(error.message).not.toContain("ya29.not-a-real-token");
  });

  it("Amazon S3: lists a public bucket with no key, and reads a small object in parts", async () => {
    const listed = await client.listObjects(aws, { prefix: "ghcnd-", delimiter: "/", maxKeys: 10 });
    const countries = listed.objects.find((o) => o.key === "ghcnd-countries.txt")!;
    expect(countries.size).toBeGreaterThan(1000);
    const bytes = await drain(openRangedStream(aws, { entry: countries, partBytes: 1024 }));
    expect(bytes.byteLength).toBe(countries.size);
    expect(new TextDecoder().decode(bytes.slice(0, 2))).toMatch(/^[A-Z]{2}$/);
  });
});

// keep the type import used when the suite is skipped
export type { ObjectStoreConnection };
