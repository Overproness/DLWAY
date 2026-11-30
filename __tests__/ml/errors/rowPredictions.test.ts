import { describe, expect, it } from "vitest";
import { makeRandom } from "@/lib/ml/explain/random";
import { buildRowPredictions, decodeRowPredictions, encodeRowPredictions, fromHalf, stratifiedSample, toHalf } from "@/lib/ml/errors/rowPredictions";

describe("half precision", () => {
  it("round-trips the values probabilities take to about three decimal digits", () => {
    for (const v of [0, 1, 0.5, 0.25, 0.125, 0.9, 0.999, 0.001, 1e-4, 0.333333]) {
      const back = fromHalf(toHalf(v));
      expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 2 ** -10, 2 ** -24));
    }
  });
  it("is exact for values half precision can hold, and handles signs, infinities and NaN", () => {
    for (const v of [0, 1, -1, 0.5, 2, 1024, -0.375, 65504]) expect(fromHalf(toHalf(v))).toBe(v);
    expect(fromHalf(toHalf(Infinity))).toBe(Infinity);
    expect(fromHalf(toHalf(-Infinity))).toBe(-Infinity);
    expect(fromHalf(toHalf(70000))).toBe(Infinity);
    expect(Number.isNaN(fromHalf(toHalf(Number.NaN)))).toBe(true);
  });
  it("matches the known bit patterns", () => {
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(0.5)).toBe(0x3800);
    expect(toHalf(-2)).toBe(0xc000);
    expect(toHalf(65504)).toBe(0x7bff);
    expect(toHalf(2 ** -24)).toBe(0x0001); // the smallest subnormal
  });
});

const classification = () =>
  buildRowPredictions({
    task: "classification",
    classes: ["no", "yes"],
    keys: [10, 11, 12, 13],
    actual: [0, 1, 1, 0],
    predicted: [0, 1, 0, 0],
    scores: [
      [0.9, 0.1],
      [0.2, 0.8],
      [0.7, 0.3],
      [0.55, 0.45],
    ],
  });

describe("the predictions blob", () => {
  it("round-trips a classification record keyed by position", () => {
    const original = classification();
    const back = decodeRowPredictions(encodeRowPredictions(original));
    expect(back).not.toBeNull();
    expect(back!.task).toBe("classification");
    expect(back!.classes).toEqual(["no", "yes"]);
    expect(back!.keyKind).toBe("position");
    expect(back!.keys).toEqual([10, 11, 12, 13]);
    expect(back!.actual).toEqual([0, 1, 1, 0]);
    expect(back!.predicted).toEqual([0, 1, 0, 0]);
    expect(back!.rowsEvaluated).toBe(4);
    back!.scores!.forEach((row, i) => row.forEach((v, c) => expect(Math.abs(v - original.scores![i][c])).toBeLessThan(5e-4)));
  });

  it("round-trips a regression record keyed by id, keeping the values exactly", () => {
    const original = buildRowPredictions({ task: "regression", keyKind: "id", keys: ["a-1", "b-2", "c-3"], actual: [1.5, 1e9 + 0.123, -4], predicted: [1.25, 1e9, -4.5] });
    const back = decodeRowPredictions(encodeRowPredictions(original))!;
    expect(back.keyKind).toBe("id");
    expect(back.keys).toEqual(["a-1", "b-2", "c-3"]);
    expect(back.actual).toEqual([1.5, 1e9 + 0.123, -4]);
    expect(back.predicted).toEqual([1.25, 1e9, -4.5]);
    expect(back.scores).toBeNull();
  });

  it("refuses bytes that are not a record, a newer version, or a cut-short one", () => {
    const bytes = encodeRowPredictions(classification());
    expect(decodeRowPredictions(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodeRowPredictions(bytes.slice(0, bytes.length - 3))).toBeNull();
    const wrongMagic = bytes.slice();
    wrongMagic[0] = 0;
    expect(decodeRowPredictions(wrongMagic)).toBeNull();
    const newer = bytes.slice();
    newer[4] = 9;
    expect(decodeRowPredictions(newer)).toBeNull();
  });

  it("is much smaller than the same record as JSON", () => {
    const n = 5000;
    const random = makeRandom(3);
    const scores = Array.from({ length: n }, () => {
      const raw = [random() + 0.01, random() + 0.01, random() + 0.01];
      const total = raw[0] + raw[1] + raw[2];
      return raw.map((v) => v / total);
    });
    const record = buildRowPredictions({ task: "classification", classes: ["a", "b", "c"], keys: Array.from({ length: n }, (_, i) => i), actual: scores.map((_, i) => i % 3), predicted: scores.map((_, i) => (i + 1) % 3), scores });
    expect(encodeRowPredictions(record).length).toBeLessThan(JSON.stringify(record).length / 3);
  });
});

describe("keeping a sample of a large evaluation", () => {
  it("keeps everything under the cap", () => {
    expect(stratifiedSample([0, 1, 0, 1], 10)).toEqual([0, 1, 2, 3]);
  });

  it("keeps every class in its share, in the original order, and is repeatable", () => {
    const strata = Array.from({ length: 10_000 }, (_, i) => (i < 9_000 ? 0 : i < 9_900 ? 1 : 2));
    const kept = stratifiedSample(strata, 1_000, 7);
    expect(kept.length).toBeGreaterThan(900);
    expect(kept.length).toBeLessThanOrEqual(1_000);
    const share = (c: number) => kept.filter((i) => strata[i] === c).length / kept.length;
    expect(share(0)).toBeGreaterThan(0.85);
    expect(share(1)).toBeGreaterThan(0.07);
    expect(kept.filter((i) => strata[i] === 2).length).toBeGreaterThanOrEqual(9);
    expect([...kept].sort((a, b) => a - b)).toEqual(kept);
    expect(stratifiedSample(strata, 1_000, 7)).toEqual(kept);
    expect(stratifiedSample(strata, 1_000, 8)).not.toEqual(kept);
  });

  it("builds a record that says how many rows there were and keeps the arrays parallel", () => {
    const n = 500;
    const record = buildRowPredictions({
      task: "classification",
      classes: ["a", "b"],
      keys: Array.from({ length: n }, (_, i) => i),
      actual: Array.from({ length: n }, (_, i) => i % 2),
      predicted: Array.from({ length: n }, (_, i) => i % 2),
      scores: Array.from({ length: n }, (_, i) => (i % 2 ? [0.2, 0.8] : [0.8, 0.2])),
      cap: 100,
    });
    expect(record.rowsEvaluated).toBe(500);
    expect(record.keys.length).toBeLessThanOrEqual(100);
    expect(record.keys.length).toBeGreaterThan(90);
    record.keys.forEach((key, i) => {
      expect(record.actual[i]).toBe(Number(key) % 2);
      expect(record.scores![i][record.actual[i]]).toBe(0.8);
    });
  });

  it("samples a regression record by decile of the true value", () => {
    const n = 1000;
    const actual = Array.from({ length: n }, (_, i) => i);
    const record = buildRowPredictions({ task: "regression", keys: actual, actual, predicted: actual, cap: 100 });
    const buckets = new Array(10).fill(0);
    record.actual.forEach((v) => buckets[Math.floor(v / 100)]++);
    buckets.forEach((count) => expect(count).toBeGreaterThanOrEqual(8));
  });

  it("rejects arrays of different lengths", () => {
    expect(() => buildRowPredictions({ task: "regression", keys: [1, 2], actual: [1], predicted: [1, 2] })).toThrow();
  });
});
