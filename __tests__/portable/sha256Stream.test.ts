import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256 } from "@/lib/portable/hash";
import { Sha256, sha256Blob } from "@/lib/portable/sha256Stream";

const reference = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Bytes that are not a pattern a bug could hide in: a fixed seed, so a failure repeats. */
function bytesOf(length: number, seed = 12345): Uint8Array {
  const out = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}

describe("Sha256 (streaming)", () => {
  it("gives the published digests of the empty string and of 'abc'", () => {
    expect(new Sha256().digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(new Sha256().update(new TextEncoder().encode("abc")).digestHex()).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("equals the platform's digest at every length around the block and padding boundaries", () => {
    for (const length of [0, 1, 2, 54, 55, 56, 57, 62, 63, 64, 65, 118, 119, 120, 121, 127, 128, 129, 191, 192, 193, 1000, 4096, 65_537]) {
      const data = bytesOf(length, length + 1);
      expect(new Sha256().update(data).digestHex(), `${length} bytes`).toBe(reference(data));
    }
  });

  it("does not depend on how the bytes are cut into updates", () => {
    const data = bytesOf(100_003, 7);
    const expected = reference(data);
    for (const cut of [1, 3, 31, 63, 64, 65, 100, 4095, 4097, 50_000]) {
      const hash = new Sha256();
      for (let at = 0; at < data.length; at += cut) hash.update(data.subarray(at, Math.min(data.length, at + cut)));
      expect(hash.digestHex(), `cut every ${cut}`).toBe(expected);
    }
    // Uneven cuts, and an empty update in between.
    const uneven = new Sha256();
    let at = 0;
    for (const size of [5, 0, 59, 64, 1, 777, 63, 0, 20_000]) {
      uneven.update(data.subarray(at, at + size));
      at += size;
    }
    uneven.update(data.subarray(at));
    expect(uneven.digestHex()).toBe(expected);
  });

  it("agrees with the project's own sha256 (the one the index records)", async () => {
    const data = bytesOf(300_000, 99);
    expect(new Sha256().update(data).digestHex()).toBe(await sha256(data));
  });

  it("counts a message of more than 2^32 bits (512 MiB) in its padding", () => {
    // The length is written as two 32-bit words and only a message past 512 MiB uses the high one, so one is really hashed: a 1 MiB block of bytes, 513 times.
    const block = bytesOf(1024 * 1024, 31);
    const mine = new Sha256();
    const theirs = createHash("sha256");
    for (let i = 0; i < 513; i++) {
      mine.update(block);
      theirs.update(block);
    }
    expect(mine.digestHex()).toBe(theirs.digest("hex"));
  }, 180_000);

  it("refuses an update after the hash is finished", () => {
    const hash = new Sha256();
    hash.digestHex();
    expect(() => hash.update(new Uint8Array(1))).toThrow();
    expect(hash.digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("sha256Blob", () => {
  it("hashes a Blob read as a stream, and reports its progress", async () => {
    const data = bytesOf(1_500_000, 5);
    const progress: number[] = [];
    const hex = await sha256Blob(new Blob([data as BlobPart]), (done, total) => {
      expect(total).toBe(data.length);
      progress.push(done);
    });
    expect(hex).toBe(reference(data));
    expect(progress.at(-1)).toBe(data.length);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it("hashes a Blob made of several parts, and an empty one", async () => {
    const a = bytesOf(70_000, 1);
    const b = bytesOf(3, 2);
    const c = bytesOf(130_000, 3);
    expect(await sha256Blob(new Blob([a as BlobPart, b as BlobPart, c as BlobPart]))).toBe(reference(Buffer.concat([a, b, c])));
    expect(await sha256Blob(new Blob([]))).toBe(reference(new Uint8Array(0)));
  });
});
