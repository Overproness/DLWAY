import { describe, it, expect } from "vitest";
import { zipSync, gzipSync } from "fflate";
import { extractZip, extractGzip, ArchiveLimitError } from "../../lib/dataHub/parse/archive";
import { readFileSync } from "node:fs";

describe("extractZip", () => {
  it("extracts Kaggle's actual Iris ZIP with per-entry ZIP64 sizes", async () => {
    const archive = readFileSync("__tests__/lib/pipelines/fixtures/kaggle-iris.zip");
    const entries = await extractZip(archive);
    expect(entries.map(entry => entry.path)).toEqual(["Iris.csv", "database.sqlite"]);
    expect(new TextDecoder().decode(entries[0].data).trim().split(/\r?\n/)).toHaveLength(151);
    await expect(extractZip(archive, 50, 100)).rejects.toBeInstanceOf(ArchiveLimitError);
  });
  it("extracts all entries from a small zip", async () => {
    const zipped = zipSync({
      "a.csv": new TextEncoder().encode("x,y\n1,2\n"),
      "nested/b.csv": new TextEncoder().encode("x,y\n3,4\n"),
    });
    const entries = await extractZip(zipped);
    const byPath = Object.fromEntries(entries.map((e) => [e.path, new TextDecoder().decode(e.data)]));
    expect(byPath["a.csv"]).toBe("x,y\n1,2\n");
    expect(byPath["nested/b.csv"]).toBe("x,y\n3,4\n");
  });

  it("skips directory entries", async () => {
    const zipped = zipSync({ "dir/": new Uint8Array(0), "dir/a.txt": new TextEncoder().encode("hi") });
    const entries = await extractZip(zipped);
    expect(entries.map((e) => e.path)).toEqual(["dir/a.txt"]);
  });

  it("rejects an archive whose entry count exceeds a (small, test-only) cap", async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 8; i++) files[`f${i}.txt`] = new Uint8Array(1);
    const zipped = zipSync(files);
    await expect(extractZip(zipped, /* maxEntries */ 5)).rejects.toBeInstanceOf(ArchiveLimitError);
  });

  it("rejects an archive whose cumulative decompressed size exceeds a (small, test-only) cap", async () => {
    const zipped = zipSync({ "big.bin": new Uint8Array(1000) });
    await expect(
      extractZip(zipped, /* maxEntries */ 100, /* maxTotalBytes */ 100),
    ).rejects.toBeInstanceOf(ArchiveLimitError);
  });

  it("rejects immediately with AbortError when the signal is already aborted before extraction starts", async () => {
    const zipped = zipSync({ "a.txt": new Uint8Array(10) });
    const controller = new AbortController();
    controller.abort();
    await expect(extractZip(zipped, undefined, undefined, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("genuinely interrupts a large, highly-compressible entry's real async decompression when aborted mid-flight", async () => {
    // >= 512KB uncompressed and compressed to well under 80% of that — the exact threshold
    // extractZip's own header comment cites (from fflate's bundled source) for routing a file
    // through its real async per-file inflate path rather than deciding it synchronously inline.
    // All-zeros compresses far below that ratio, so this reliably takes the async path.
    const bigData = new Uint8Array(600_000);
    const zipped = zipSync({ "big.bin": bigData });
    const controller = new AbortController();
    const promise = extractZip(zipped, undefined, undefined, controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("extractGzip", () => {
  it("decompresses a gzip stream and strips the .gz extension", () => {
    const gz = gzipSync(new TextEncoder().encode("id,val\n1,2\n"));
    const entry = extractGzip(gz, "data.csv.gz");
    expect(entry.path).toBe("data.csv");
    expect(new TextDecoder().decode(entry.data)).toBe("id,val\n1,2\n");
  });

  it("rejects decompressed output larger than a (small, test-only) cap", () => {
    const gz = gzipSync(new Uint8Array(1000));
    expect(() => extractGzip(gz, "big.bin.gz", /* maxBytes */ 100)).toThrow(ArchiveLimitError);
  });

  it("throws immediately with AbortError when the signal is already aborted, before any decompression", () => {
    const gz = gzipSync(new TextEncoder().encode("hi"));
    const controller = new AbortController();
    controller.abort();
    expect(() => extractGzip(gz, "x.gz", undefined, controller.signal)).toThrow(expect.objectContaining({ name: "AbortError" }));
  });
});
