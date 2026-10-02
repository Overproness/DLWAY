import { describe, it, expect } from "vitest";
import { unzipSync } from "fflate";
import { ZipWriter, crc32, entryBlob, entryText, readZipDirectory } from "../../../lib/dataHub/bundle/zip";

async function build(write: (w: ZipWriter) => Promise<void>): Promise<Blob> {
  const chunks: Uint8Array[] = [];
  const w = new ZipWriter(async (c) => {
    chunks.push(c.slice());
  });
  await write(w);
  await w.finish();
  return new Blob(chunks as BlobPart[]);
}

function streamOf(parts: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(p);
      controller.close();
    },
  });
}

describe("crc32", () => {
  it("matches the standard check value and works incrementally", () => {
    const data = new TextEncoder().encode("123456789");
    expect(crc32(data)).toBe(0xcbf43926);
    expect(crc32(data.subarray(4), crc32(data.subarray(0, 4)))).toBe(0xcbf43926);
  });
});

describe("ZipWriter + reader", () => {
  it("round-trips bytes and streamed entries, including data that looks like zip signatures", async () => {
    // Bytes containing a data-descriptor and local-header signature, which a scanning reader would trip on.
    const tricky = new Uint8Array([0x50, 0x4b, 0x07, 0x08, 1, 2, 3, 0x50, 0x4b, 0x03, 0x04, 9]);
    const archive = await build(async (w) => {
      await w.addBytes("manifest.json", new TextEncoder().encode('{"ok":true}'));
      await w.addStream("blobs/sha256-abc", streamOf([tricky.subarray(0, 5), tricky.subarray(5)]));
    });

    const entries = await readZipDirectory(archive);
    expect(entries.map((e) => [e.name, e.size])).toEqual([
      ["manifest.json", 11],
      ["blobs/sha256-abc", tricky.length],
    ]);
    expect(JSON.parse(await entryText(archive, entries[0]))).toEqual({ ok: true });
    expect(new Uint8Array(await (await entryBlob(archive, entries[1])).arrayBuffer())).toEqual(tricky);

    // A standard unzip implementation reads it too.
    const unzipped = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    expect(unzipped["blobs/sha256-abc"]).toEqual(tricky);
  });

  it("rejects something that isn't a zip", async () => {
    await expect(readZipDirectory(new Blob(["definitely not a zip archive at all"]))).rejects.toThrow(/isn't a valid DLWAY bundle/);
  });

  it("detects a damaged JSON entry", async () => {
    const archive = await build((w) => w.addBytes("a.json", new TextEncoder().encode('{"a":1}')));
    const bytes = new Uint8Array(await archive.arrayBuffer());
    bytes[30 + "a.json".length + 2] ^= 0xff;
    const damaged = new Blob([bytes]);
    const [entry] = await readZipDirectory(damaged);
    await expect(entryText(damaged, entry)).rejects.toThrow(/damaged/);
  });
});
