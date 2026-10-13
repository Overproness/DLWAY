import { describe, it, expect } from "vitest";
import { readTar } from "../../lib/dataHub/parse/tar";

const BLOCK_SIZE = 512;

function writeString(block: Uint8Array, offset: number, value: string): void {
  const bytes = new TextEncoder().encode(value);
  block.set(bytes.subarray(0, Math.min(bytes.length, 100)), offset);
}

function writeOctal(block: Uint8Array, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0");
  writeString(block.subarray(offset, offset + length), 0, str);
}

/** Builds a minimal (non-checksum-verified(?:, |: |\. | - )readTar doesn't check it) ustar entry. */
function buildTarEntry(name: string, content: string): Uint8Array {
  const contentBytes = new TextEncoder().encode(content);
  const paddedContentSize = Math.ceil(contentBytes.length / BLOCK_SIZE) * BLOCK_SIZE;
  const header = new Uint8Array(BLOCK_SIZE);
  writeString(header, 0, name);
  writeOctal(header, 124, 12, contentBytes.length);
  header[156] = "0".charCodeAt(0); // typeflag: regular file
  writeString(header, 257, "ustar"); // magic

  const contentBlock = new Uint8Array(paddedContentSize);
  contentBlock.set(contentBytes);

  const entry = new Uint8Array(BLOCK_SIZE + paddedContentSize);
  entry.set(header, 0);
  entry.set(contentBlock, BLOCK_SIZE);
  return entry;
}

function buildTar(entries: { name: string; content: string }[]): Uint8Array {
  const parts = entries.map((e) => buildTarEntry(e.name, e.content));
  const totalSize = parts.reduce((sum, p) => sum + p.length, 0) + BLOCK_SIZE * 2; // two zero blocks = end marker
  const buffer = new Uint8Array(totalSize);
  let offset = 0;
  for (const part of parts) {
    buffer.set(part, offset);
    offset += part.length;
  }
  return buffer;
}

describe("readTar", () => {
  it("reads a single-file archive", () => {
    const buffer = buildTar([{ name: "a.csv", content: "x,y\n1,2\n" }]);
    const entries = readTar(buffer);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe("a.csv");
    expect(new TextDecoder().decode(entries[0].data)).toBe("x,y\n1,2\n");
  });

  it("reads multiple entries", () => {
    const buffer = buildTar([
      { name: "a.txt", content: "hello" },
      { name: "b.txt", content: "world!!" },
    ]);
    const entries = readTar(buffer);
    expect(entries.map((e) => e.name)).toEqual(["a.txt", "b.txt"]);
    expect(new TextDecoder().decode(entries[0].data)).toBe("hello");
    expect(new TextDecoder().decode(entries[1].data)).toBe("world!!");
  });

  it("handles content that is an exact multiple of the block size", () => {
    const content = "x".repeat(BLOCK_SIZE);
    const buffer = buildTar([{ name: "exact.bin", content }]);
    const entries = readTar(buffer);
    expect(entries[0].data.length).toBe(BLOCK_SIZE);
  });

  it("returns an empty list for an archive with only the end-of-archive marker", () => {
    const buffer = new Uint8Array(BLOCK_SIZE * 2);
    expect(readTar(buffer)).toEqual([]);
  });
});
