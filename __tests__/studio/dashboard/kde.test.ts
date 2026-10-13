import { describe, it, expect } from "vitest";
import { gaussianKde, silvermanBandwidth } from "../../../components/studio/dashboard/chartGenerators/shared/kde";
import { buildHistogramCode } from "../../../components/studio/dashboard/chartGenerators/histogram/render";

const normalish = Array.from({ length: 400 }, (_, i) => {
  // a deterministic bell shape: sum of uniform steps
  const u = (k: number) => ((i * 7919 + k * 104729) % 1000) / 1000;
  return (u(1) + u(2) + u(3) + u(4)) * 10;
});

describe("silvermanBandwidth", () => {
  it("is zero when there is no spread or too few values", () => {
    expect(silvermanBandwidth([])).toBe(0);
    expect(silvermanBandwidth([5])).toBe(0);
    expect(silvermanBandwidth([3, 3, 3, 3])).toBe(0);
  });

  it("shrinks as the sample grows", () => {
    const small = silvermanBandwidth(normalish.slice(0, 50));
    const large = silvermanBandwidth(normalish);
    expect(small).toBeGreaterThan(large);
    expect(large).toBeGreaterThan(0);
  });
});

describe("gaussianKde", () => {
  it("returns nothing for values with no spread", () => {
    expect(gaussianKde([2, 2, 2])).toEqual([]);
  });

  it("covers the data range with the requested number of points", () => {
    const kde = gaussianKde(normalish, 1, 50);
    expect(kde).toHaveLength(50);
    expect(kde[0].v).toBeCloseTo(Math.min(...normalish), 6);
    expect(kde[49].v).toBeCloseTo(Math.max(...normalish), 6);
  });

  it("is a density: the area under the curve over the data range is close to 1", () => {
    const kde = gaussianKde(normalish, 1, 400);
    let area = 0;
    for (let i = 1; i < kde.length; i++) area += ((kde[i].density + kde[i - 1].density) / 2) * (kde[i].v - kde[i - 1].v);
    expect(area).toBeGreaterThan(0.9);
    expect(area).toBeLessThanOrEqual(1.01);
  });

  it("peaks near the middle of a bell-shaped sample", () => {
    const kde = gaussianKde(normalish, 1, 200);
    const peak = kde.reduce((best, p) => (p.density > best.density ? p : best));
    expect(peak.v).toBeGreaterThan(15);
    expect(peak.v).toBeLessThan(25);
  });

  it("a larger smoothing scale gives a flatter curve", () => {
    const tight = Math.max(...gaussianKde(normalish, 0.5).map((p) => p.density));
    const loose = Math.max(...gaussianKde(normalish, 3).map((p) => p.density));
    expect(loose).toBeLessThan(tight);
  });

  it("ignores non-finite values and a nonsense scale", () => {
    const kde = gaussianKde([1, 2, 3, 4, Number.NaN, Number.POSITIVE_INFINITY], -4, 10);
    expect(kde).toHaveLength(10);
    expect(kde.every((p) => Number.isFinite(p.density))).toBe(true);
  });
});

describe("histogram code", () => {
  const records = normalish.map((v) => ({ score: v }));
  const cfg = { measureKeys: ["score"], groupByKey: null };

  it("draws no density curve unless asked", () => {
    expect(buildHistogramCode(records, cfg)).toContain("const kdePoints = []");
  });

  it("draws the KDE curve when showKde is on", () => {
    const code = buildHistogramCode(records, { ...cfg, showKde: true });
    expect(code).toMatch(/const kdePoints = \[\{"v":/);
    expect(code).toContain('"kde-curve"');
  });

  it("draws no curve for a column with no spread, even with showKde on", () => {
    const code = buildHistogramCode([{ score: 4 }, { score: 4 }, { score: 4 }], { ...cfg, showKde: true });
    expect(code).toContain("const kdePoints = []");
  });
});
