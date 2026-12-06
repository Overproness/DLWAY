// The isolation forest was made faster (one reused shuffle list, scores by walking trees held as arrays). It must give exactly what it gave: every case compares the
// new fit and scores with the old ones kept word for word here, on tables with ties, constant columns, duplicates and very few rows.
import { describe, expect, it } from "vitest";
import { fitIsolationForest, isolationScores } from "../../lib/ml/anomaly";
import { makeRandom } from "../../lib/ml/explain/random";

type Point = readonly number[];
interface Node {
  size: number;
  feature?: number;
  split?: number;
  left?: Node;
  right?: Node;
}

// ---- the old functions, word for word -----------------------------------------------------------------------------------------------------
const EULER = 0.5772156649015329;
const averagePath = (n: number): number => (n <= 1 ? 0 : n === 2 ? 1 : 2 * (Math.log(n - 1) + EULER) - (2 * (n - 1)) / n);

function grow(points: readonly Point[], rows: number[], depth: number, limit: number, random: () => number): Node {
  if (rows.length <= 1 || depth >= limit) return { size: rows.length };
  const dims = points[0].length;
  const order = Array.from({ length: dims }, (_, j) => j).sort(() => random() - 0.5);
  for (const feature of order) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of rows) {
      lo = Math.min(lo, points[i][feature]);
      hi = Math.max(hi, points[i][feature]);
    }
    if (hi > lo) {
      const split = lo + random() * (hi - lo);
      const left = rows.filter((i) => points[i][feature] < split);
      const right = rows.filter((i) => points[i][feature] >= split);
      if (left.length === 0 || right.length === 0) continue;
      return { size: rows.length, feature, split, left: grow(points, left, depth + 1, limit, random), right: grow(points, right, depth + 1, limit, random) };
    }
  }
  return { size: rows.length };
}

function pathLength(node: Node, point: Point, depth = 0): number {
  if (node.feature === undefined || !node.left || !node.right) return depth + averagePath(node.size);
  return pathLength(point[node.feature] < (node.split as number) ? node.left : node.right, point, depth + 1);
}

function fitOld(points: readonly Point[], options: { trees?: number; sampleSize?: number; seed?: number } = {}) {
  const n = points.length;
  const sampleSize = Math.min(options.sampleSize ?? 256, n);
  const random = makeRandom(options.seed ?? 42);
  const limit = Math.ceil(Math.log2(Math.max(2, sampleSize)));
  const trees: Node[] = [];
  for (let t = 0; t < (options.trees ?? 100); t++) {
    const pool = Array.from({ length: n }, (_, i) => i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    trees.push(grow(points, pool.slice(0, sampleSize), 0, limit, random));
  }
  return { trees, sampleSize };
}

function scoresOld(forest: { trees: Node[]; sampleSize: number }, points: readonly Point[]): number[] {
  const c = averagePath(forest.sampleSize);
  return points.map((p) => {
    const mean = forest.trees.reduce((s, tree) => s + pathLength(tree, p), 0) / forest.trees.length;
    return 2 ** (-mean / (c || 1));
  });
}

// ---- tables ------------------------------------------------------------------------------------------------------------------------------
const table = (rows: number, dims: number, seed: number, make: (r: () => number, i: number, j: number) => number): Point[] => {
  const r = makeRandom(seed);
  return Array.from({ length: rows }, (_, i) => Array.from({ length: dims }, (_, j) => make(r, i, j)));
};

const TABLES: Record<string, Point[]> = {
  "random, 5 columns": table(1200, 5, 1, (r) => r() * 10),
  "ties: few distinct values": table(900, 4, 2, (r) => Math.floor(r() * 4)),
  "a constant column": table(700, 3, 3, (r, _i, j) => (j === 1 ? 7 : r())),
  "all columns constant": table(50, 3, 4, () => 1),
  "duplicated rows": table(600, 2, 5, (_r, i) => i % 7),
  "an outlier in a cluster": [...table(400, 3, 6, (r) => r()), [90, 90, 90]],
  "one column": table(500, 1, 7, (r) => r()),
  "negative and tiny numbers": table(500, 3, 8, (r) => (r() - 0.5) * 1e-9),
  "three rows": [[1, 2], [3, 4], [5, 6]],
  "two rows": [[1, 2], [3, 4]],
  "one row": [[1, 2]],
  "no rows": [],
};

describe("the isolation forest", () => {
  for (const [name, points] of Object.entries(TABLES)) {
    it(`gives the trees and scores it gave (${name})`, () => {
      for (const options of [{}, { trees: 7, seed: 3 }, { sampleSize: 64, seed: 11 }, { trees: 1, sampleSize: 5 }, { sampleSize: 100000, trees: 3 }]) {
        const fresh = fitIsolationForest(points, options);
        const old = fitOld(points, options);
        expect(fresh).toEqual(old);
        expect(isolationScores(fresh, points)).toEqual(scoresOld(old, points));
      }
    });
  }

  it("scores rows it was not fitted on, and a forest read back from saved JSON", () => {
    const fitted = TABLES["random, 5 columns"];
    const forest = fitIsolationForest(fitted, { seed: 9 });
    const others = table(300, 5, 99, (r) => r() * 14 - 2);
    const saved = JSON.parse(JSON.stringify(forest));
    expect(isolationScores(saved, others)).toEqual(scoresOld(fitOld(fitted, { seed: 9 }), others));
    // Scoring twice gives the same numbers (the arrays made the first time are kept).
    expect(isolationScores(forest, others)).toEqual(isolationScores(forest, others));
  });

  it("scores a row with a missing or odd value the way it did", () => {
    const fitted = TABLES["random, 5 columns"];
    const forest = fitIsolationForest(fitted, { seed: 4 });
    const odd: Point[] = [[NaN, 1, 2, 3, 4], [Infinity, -Infinity, 0, 0, 0], [1, 2]];
    expect(isolationScores(forest, odd)).toEqual(scoresOld(fitOld(fitted, { seed: 4 }), odd));
  });

  it("scores more rows than one block holds, and a number of rows that is not a multiple of four", () => {
    const fitted = TABLES["ties: few distinct values"];
    const forest = fitIsolationForest(fitted, { trees: 20, seed: 5 });
    const many = table(32768 * 2 + 3, 4, 123, (r) => r() * 5 - 0.5);
    expect(isolationScores(forest, many)).toEqual(scoresOld(fitOld(fitted, { trees: 20, seed: 5 }), many));
    for (const count of [1, 2, 3, 5, 6, 7]) expect(isolationScores(forest, many.slice(0, count))).toEqual(scoresOld(fitOld(fitted, { trees: 20, seed: 5 }), many.slice(0, count)));
  });

  it("takes no trees at all as before", () => {
    const points = TABLES["random, 5 columns"].slice(0, 20);
    expect(isolationScores(fitIsolationForest(points, { trees: 0 }), points)).toEqual(scoresOld(fitOld(points, { trees: 0 }), points));
  });
});
