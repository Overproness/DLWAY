import { describe, it, expect } from "vitest";
import { chooseBackground, CLUSTER_SAMPLE } from "../../../lib/ml/explain/background";
import { makeRandom, sampleIndices } from "../../../lib/ml/explain/random";
import type { EncodedCell } from "../../../lib/ml/classical/types";

/** Three groups far apart in two numeric columns, with a category: 90%, 9% and 1% of the rows. */
function groups(n: number, seed = 5): EncodedCell[][] {
  const random = makeRandom(seed);
  const rows: EncodedCell[][] = [];
  for (let i = 0; i < n; i++) {
    const u = random();
    const g = u < 0.9 ? 0 : u < 0.99 ? 1 : 2;
    const centre = [[0, 0], [10, 10], [-20, 15]][g];
    rows.push([centre[0] + (random() - 0.5) * 2, centre[1] + (random() - 0.5) * 2, g === 2 ? "rare" : g === 1 ? "mid" : "common"]);
  }
  return rows;
}
const groupOf = (r: EncodedCell[]): number => (r[2] === "rare" ? 2 : r[2] === "mid" ? 1 : 0);

describe("background rows chosen by clustering", () => {
  it("takes every row when there are no more than asked for", () => {
    const rows = groups(15);
    expect(chooseBackground(rows, 20, 1)).toEqual({ indices: rows.map((_, i) => i), clusters: 0 });
  });

  it("returns exactly the number asked for, distinct, ascending, and the same ones for the same seed", () => {
    const rows = groups(3000);
    for (const count of [5, 20, 50, 100]) {
      const a = chooseBackground(rows, count, 3);
      expect(a.indices).toHaveLength(count);
      expect(new Set(a.indices).size).toBe(count);
      expect([...a.indices].sort((x, y) => x - y)).toEqual(a.indices);
      expect(a.clusters).toBeGreaterThan(1);
      expect(chooseBackground(rows, count, 3)).toEqual(a);
    }
    expect(chooseBackground(rows, 20, 4).indices).not.toEqual(chooseBackground(rows, 20, 3).indices);
  });

  it("represents each group in proportion to its size, not more, so averages over the rows are not shifted", () => {
    const rows = groups(3000);
    const share = [0, 1, 2].map((g) => rows.filter((r) => groupOf(r) === g).length / rows.length);
    for (let seed = 1; seed <= 30; seed++) {
      const chosen = chooseBackground(rows, 20, seed).indices.map((i) => rows[i]);
      for (const g of [0, 1, 2]) {
        const count = chosen.filter((r) => groupOf(r) === g).length;
        expect(Math.abs(count - 20 * share[g])).toBeLessThanOrEqual(2);
      }
    }
  });

  it("stands for the data better than a random sample: its averages are closer to the averages of all the rows", () => {
    const rows = groups(3000);
    const mean = (picked: EncodedCell[][], j: number) => picked.reduce((s, r) => s + Number(r[j]), 0) / picked.length;
    const truth = [0, 1].map((j) => mean(rows, j));
    let clustered = 0;
    let random = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const c = chooseBackground(rows, 20, seed).indices.map((i) => rows[i]);
      const r = sampleIndices(rows.length, 20, makeRandom(seed)).map((i) => rows[i]);
      for (const j of [0, 1]) {
        clustered += Math.abs(mean(c, j) - truth[j]);
        random += Math.abs(mean(r, j) - truth[j]);
      }
    }
    expect(clustered).toBeLessThan(random);
  });

  it("copes with missing values, a column that never varies, numbers as text-free columns, and many rows (it clusters a sample)", () => {
    const rows: EncodedCell[][] = groups(CLUSTER_SAMPLE + 2500).map((r, i) => [i % 7 === 0 ? null : r[0], 3, i % 11 === 0 ? null : r[2]]);
    const out = chooseBackground(rows, 50, 2);
    expect(out.indices).toHaveLength(50);
    expect(out.indices.every((i) => i >= 0 && i < rows.length)).toBe(true);
    expect(new Set(out.indices).size).toBe(50);
  });

  it("returns just that many when asked for very few", () => {
    const rows = groups(500);
    expect(chooseBackground(rows, 1, 1).indices).toHaveLength(1);
    expect(chooseBackground(rows, 3, 1).indices).toHaveLength(3);
  });
});
