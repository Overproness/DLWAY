import { describe, it, expect } from "vitest";
import { createChunkedHasher, hashBlob } from "../../../lib/dataHub/storage/hash";

function bytesFrom(str: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(str) as Uint8Array<ArrayBuffer>;
}

async function directSha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("createChunkedHasher", () => {
  it("for input under one chunk, returns sha256-<hex> matching a direct SHA-256 digest", async () => {
    const data = bytesFrom("hello world");
    const hasher = createChunkedHasher(1024);
    await hasher.update(data);
    const hash = await hasher.digest();
    const expected = await directSha256Hex(data);
    expect(hash).toBe(`sha256-${expected}`);
  });

  it("handles an empty input", async () => {
    const hasher = createChunkedHasher(1024);
    const hash = await hasher.digest();
    const expected = await directSha256Hex(new Uint8Array(0));
    expect(hash).toBe(`sha256-${expected}`);
  });

  it("uses the mrkl- prefix once input exceeds one chunk", async () => {
    const hasher = createChunkedHasher(16); // tiny chunk size so a short string crosses it
    await hasher.update(bytesFrom("this is more than sixteen bytes of content"));
    const hash = await hasher.digest();
    expect(hash).toMatch(/^mrkl-[0-9a-f]{64}$/);
  });

  it("is deterministic regardless of how update() calls are chunked by the caller", async () => {
    const full = bytesFrom("the quick brown fox jumps over the lazy dog, repeated many times! ".repeat(10));

    const oneShot = createChunkedHasher(32);
    await oneShot.update(full);
    const hashA = await oneShot.digest();

    const piecewise = createChunkedHasher(32);
    for (let i = 0; i < full.length; i += 7) {
      await piecewise.update(full.subarray(i, i + 7));
    }
    const hashB = await piecewise.digest();

    const byteAtATime = createChunkedHasher(32);
    for (let i = 0; i < full.length; i++) {
      await byteAtATime.update(full.subarray(i, i + 1));
    }
    const hashC = await byteAtATime.digest();

    expect(hashA).toBe(hashB);
    expect(hashB).toBe(hashC);
  });

  it("produces a different hash for different content of the same length", async () => {
    const hasherA = createChunkedHasher(16);
    await hasherA.update(bytesFrom("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
    const hasherB = createChunkedHasher(16);
    await hasherB.update(bytesFrom("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"));
    expect(await hasherA.digest()).not.toBe(await hasherB.digest());
  });

  it("distinguishes content that exactly fills one chunk from the same content split across two", async () => {
    // Exactly one 16-byte chunk vs an extra trailing byte — must not collide.
    const exact = createChunkedHasher(16);
    await exact.update(bytesFrom("0123456789abcdef")); // exactly 16 bytes
    const exactHash = await exact.digest();

    const withExtra = createChunkedHasher(16);
    await withExtra.update(bytesFrom("0123456789abcdefg")); // 17 bytes
    const extraHash = await withExtra.digest();

    expect(exactHash).not.toBe(extraHash);
    // The exact-chunk case crosses exactly one full chunk boundary with nothing left over —
    // still takes the merkle path (a real chunk was flushed), not the single-shot sha256- path.
    expect(exactHash).toMatch(/^mrkl-/);
  });

  it("update() can be called with a zero-length chunk without affecting the result", async () => {
    const withEmpty = createChunkedHasher(1024);
    await withEmpty.update(bytesFrom(""));
    await withEmpty.update(bytesFrom("content"));
    await withEmpty.update(bytesFrom(""));
    const hash = await withEmpty.digest();

    const without = createChunkedHasher(1024);
    await without.update(bytesFrom("content"));
    expect(hash).toBe(await without.digest());
  });
});

describe("hashBlob", () => {
  it("hashes a Blob's content, matching createChunkedHasher fed the same bytes", async () => {
    const text = "consistent hashing across the Blob and manual-update paths";
    const blob = new Blob([text]);
    const viaBlob = await hashBlob(blob, 8);

    const hasher = createChunkedHasher(8);
    await hasher.update(new TextEncoder().encode(text));
    const viaManual = await hasher.digest();

    expect(viaBlob).toBe(viaManual);
  });

  it("two blobs with identical content hash identically (the whole point of content addressing)", async () => {
    const a = new Blob(["duplicate content"]);
    const b = new Blob(["duplicate content"]);
    expect(await hashBlob(a)).toBe(await hashBlob(b));
  });
});
