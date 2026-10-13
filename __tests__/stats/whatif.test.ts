// What-if analysis against the golden numbers of GOLD-37.
import { describe, expect, it } from "vitest";
import { breakEven, dataTable, dataTable2, draw, goalSeek, monteCarlo, scenarioSummary, tornado } from "../../lib/stats/whatif";
import { seededRandom } from "../../lib/stats/optimize";

const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol);
// non-cancelled sales 6115 and cost 4050: profit(u) = 6115 (1 − u) − 4050
const profit = (u: number): number => 6115 * (1 - u) - 4050;

describe("GOLD-37", () => {
  it("Goal Seek: profit 0 at a discount of 33.77%", () => {
    const r = goalSeek(profit, 0, { guess: 0.1 });
    expect(r.converged).toBe(true);
    near(r.x, 2065 / 6115, 1e-9);
    near(r.x, 0.3377, 5e-5);
  });
  it("Goal Seek on one row: what discount makes O1001's profit 300? 8.33%", () => {
    const r = goalSeek((d) => 1200 * (1 - d) - 800, 300);
    near(r.x, 1 / 12, 1e-9);
  });
  it("Goal Seek works from a poor guess and inside bounds, and says when there is no answer", () => {
    near(goalSeek((x) => x * x * x - 8, 0, { guess: 50 }).x, 2, 1e-6);
    near(goalSeek(profit, 0, { guess: 5, lower: 0, upper: 1 }).x, 2065 / 6115, 1e-6);
    expect(goalSeek((x) => x * x + 1, 0, { guess: 1 }).converged).toBe(false);
  });
  it("Data Table: the seven discounts", () => {
    const rows = dataTable(profit, [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]);
    expect(rows.map((r) => Math.round(r.result * 100) / 100)).toEqual([2065, 1759.25, 1453.5, 1147.75, 842, 536.25, 230.5]);
  });
  it("two-variable Data Table", () => {
    const grid = dataTable2((u, price) => 6115 * price * (1 - u) - 4050, [0, 0.1], [1, 1.1]);
    near(grid[1][1], 6115 * 1.1 * 0.9 - 4050, 1e-9);
    expect(grid.length).toBe(2);
  });
  it("Scenario Manager: Base 2065, Promo (10%) 1453.50, Deep (25%) 536.25", () => {
    const s = scenarioSummary((i: { discount: number }) => ({ profit: profit(i.discount) }), [{ name: "Base", inputs: { discount: 0 } }, { name: "Promo", inputs: { discount: 0.1 } }, { name: "Deep", inputs: { discount: 0.25 } }]);
    expect(s.map((x) => [x.name, Math.round(x.results.profit * 100) / 100])).toEqual([["Base", 2065], ["Promo", 1453.5], ["Deep", 536.25]]);
  });
  it("break-even is Goal Seek at 0", () => near(breakEven(profit, { guess: 0.2 }).x, 0.3377, 5e-5));
});

describe("Monte Carlo and sensitivity", () => {
  const model = (i: Record<string, number>) => i.price * i.volume * (1 - i.discount) - i.cost;
  const inputs = {
    price: { kind: "normal", mean: 100, sd: 5 } as const,
    volume: { kind: "triangular", min: 80, mode: 100, max: 130 } as const,
    discount: { kind: "uniform", min: 0, max: 0.2 } as const,
    cost: { kind: "constant", value: 5000 } as const,
  };
  it("is identical with the same seed, and stable to a percent between seeds", () => {
    const a = monteCarlo(model, inputs, { runs: 10_000, seed: 42, thresholds: [4000] });
    const b = monteCarlo(model, inputs, { runs: 10_000, seed: 42 });
    expect(a.results).toEqual(b.results);
    const c = monteCarlo(model, inputs, { runs: 10_000, seed: 99 });
    near(c.percentiles[50] / a.percentiles[50], 1, 0.01);
    near(c.percentiles[5] / a.percentiles[5], 1, 0.03);
    expect(a.percentiles[5]).toBeLessThan(a.percentiles[50]);
    expect(a.percentiles[95]).toBeGreaterThan(a.percentiles[50]);
    expect(a.histogram.reduce((s, h) => s + h.count, 0)).toBe(10_000);
    expect(a.probabilityAbove[4000]).toBeGreaterThan(0);
  });
  it("draws from each distribution with the right mean", () => {
    const rand = seededRandom(3);
    const mean = (d: Parameters<typeof draw>[0]) => Array.from({ length: 20_000 }, () => draw(d, rand)).reduce((s, v) => s + v, 0) / 20_000;
    near(mean({ kind: "normal", mean: 10, sd: 2 }), 10, 0.05);
    near(mean({ kind: "uniform", min: 0, max: 4 }), 2, 0.05);
    near(mean({ kind: "triangular", min: 0, mode: 3, max: 6 }), 3, 0.05);
    near(mean({ kind: "discrete", values: [1, 2, 3], weights: [1, 1, 2] }), 2.25, 0.05);
    near(mean({ kind: "lognormal", mu: 0, sigma: 0.5 }), Math.exp(0.125), 0.05);
  });
  it("tornado orders the inputs by how far the result swings", () => {
    const bars = tornado(model, { price: 100, volume: 100, discount: 0.1, cost: 5000 }, 0.1);
    expect(bars[0].input).toBe("price");
    expect(bars[bars.length - 1].input).toBe("discount");
    expect(bars.every((b, i) => i === 0 || bars[i - 1].swing >= b.swing)).toBe(true);
  });
});
