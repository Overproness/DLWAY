// Pictures in more than one part: the difference hash, the near-pair search, and the findings added to a report. The pictures are 9 × 8 grey grids here; the browser draws real ones so.

import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { addImageDuplicates, dHash, hamming, nearPairs } from "../../../lib/dataHub/integrity/imageDuplicates";
import { scanIntegrity } from "../../../lib/dataHub/integrity/scan";
import { mulberry32 } from "../../../lib/repro/seed";
import type { Part } from "../../../lib/dataHub/integrity/types";

const picture = (seed: number) => {
  const random = mulberry32(seed);
  return Uint8Array.from({ length: 72 }, () => Math.floor(random() * 256));
};
const brighter = (grey: Uint8Array) => Uint8Array.from(grey, (v) => Math.min(255, v + 6));

describe("near-same pictures", () => {
  it("hashes alike pictures alike and different pictures far apart", () => {
    const a = picture(1);
    expect(hamming(dHash(a), dHash(brighter(a)))).toBeLessThanOrEqual(4);
    expect(hamming(dHash(a), dHash(picture(2)))).toBeGreaterThan(16);
  });

  it("finds each held-out picture within the bits of a training one, whatever band differs", () => {
    const base = BigInt("0x0123456789abcdef");
    const flip = (h: bigint, bits: number[]) => bits.reduce((x, b) => x ^ (BigInt(1) << BigInt(b)), h);
    const hashes = [base, flip(base, [1, 20, 40, 60]), flip(base, [1, 15, 30, 45, 55]), null, BigInt(42)];
    const parts: Part[] = ["train", "test", "test", "test", "test"];
    expect(nearPairs(hashes, parts)).toEqual([[0, 1]]);
  });

  it("adds the copies between parts to the report and takes them out of the score", async () => {
    const refs = Array.from({ length: 40 }, (_, i) => `ref-${i}`);
    const parts: Part[] = refs.map((_, i) => (i < 28 ? "train" : "test"));
    // four test pictures are one stored picture also in training, three are brightened copies
    for (let k = 0; k < 4; k++) refs[28 + k] = refs[k];
    const greys = new Map(refs.map((ref, i) => [ref, picture(100 + i)]));
    for (let k = 0; k < 3; k++) greys.set(refs[32 + k], brighter(greys.get(refs[10 + k])!));
    const records = refs.map((ref, i) => ({ sample_id: `s${i}`, media_ref: ref, label: i % 2 ? "a" : "b", split: parts[i] }));
    const clean = scanIntegrity({ headers: ["sample_id", "media_ref", "label", "split"], records, target: "label", features: [], idColumns: ["sample_id", "media_ref"] });
    const report = await addImageDuplicates(clean, refs, parts, { grey: async (ref) => greys.get(ref) ?? null });
    const same = report.findings.find((f) => f.id === "S2:images-same")!;
    const near = report.findings.find((f) => f.id === "S2:images-near")!;
    expect(same.measure.affectedRows).toBe(4);
    expect(near.measure.affectedRows).toBe(3);
    expect(near.evidence.pairs).toContainEqual([10, 32]);
    expect(report.score).toBeLessThan(clean.score);
    expect(report.notes.find((n) => n.check === "S2")!.note).toMatch(/difference hash/);
  });
});
