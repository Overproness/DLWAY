// LDA, MDS, t-SNE and UMAP on rows whose structure is known: three groups in six dimensions (three informative, three noise), and a flat sheet lifted into five dimensions.
import { describe, expect, it } from "vitest";
import { distance, ldaFit, ldaProject, mds, placeRows, tsne, umap, umapCurve } from "../../../lib/ml/projection";
import { seededRandom } from "../../../lib/stats/optimize";
import { normalInv } from "../../../lib/stats/special";

const normal = (rand: () => number): number => normalInv(Math.min(Math.max(rand(), 1e-12), 1 - 1e-12));

function groups(each = 60, seed = 3): { x: number[][]; label: number[] } {
  const rand = seededRandom(seed);
  const centres = [[0, 0, 0], [4, 4, 0], [0, 4, 4]];
  const x: number[][] = [];
  const label: number[] = [];
  centres.forEach((c, g) => {
    for (let i = 0; i < each; i++) {
      x.push([...c.map((v) => v + normal(rand) * 0.8), normal(rand), normal(rand), normal(rand)]);
      label.push(g);
    }
  });
  return { x, label };
}

/** The share of each row's 5 nearest rows in the picture that belong to its own group. */
function purity(embedding: number[][], label: number[], k = 5): number {
  let same = 0;
  for (let i = 0; i < embedding.length; i++) {
    const near = embedding.map((p, j) => ({ j, d: j === i ? Infinity : (p[0] - embedding[i][0]) ** 2 + (p[1] - embedding[i][1]) ** 2 })).sort((a, b) => a.d - b.d).slice(0, k);
    same += near.filter((q) => label[q.j] === label[i]).length / k;
  }
  return same / embedding.length;
}

const standardize = (x: number[][]): number[][] => {
  const m = x[0].length;
  const mean = Array.from({ length: m }, (_, j) => x.reduce((s, r) => s + r[j], 0) / x.length);
  const sd = Array.from({ length: m }, (_, j) => Math.sqrt(x.reduce((s, r) => s + (r[j] - mean[j]) ** 2, 0) / (x.length - 1)) || 1);
  return x.map((r) => r.map((v, j) => (v - mean[j]) / sd[j]));
};

describe("LDA", () => {
  const { x, label } = groups();
  const z = standardize(x);
  const model = ldaFit(z, label.map(String), 2);

  it("finds two directions for three classes that hold all of the between-class variance", () => {
    expect(model.axes).toHaveLength(2);
    expect(model.ratios[0] + model.ratios[1]).toBeCloseTo(1, 6);
    expect(model.ratios[0]).toBeGreaterThan(0.4);
  });

  it("separates the classes in the plane and puts the noise columns at nearly zero weight", () => {
    const projected = ldaProject(model, z, new Array(6).fill(0));
    expect(purity(projected, label)).toBeGreaterThan(0.97);
    for (const axis of model.axes) {
      const informative = Math.hypot(axis[0], axis[1], axis[2]);
      const noise = Math.hypot(axis[3], axis[4], axis[5]);
      expect(noise).toBeLessThan(informative * 0.25);
    }
  });

  it("refuses a target with one class", () => {
    expect(() => ldaFit(z, z.map(() => "a"), 2)).toThrow(/at least two classes/);
  });
});

describe("MDS", () => {
  it("recovers a flat sheet lifted into five dimensions: the distances in the picture are the distances in the data", () => {
    const rand = seededRandom(9);
    const flat = Array.from({ length: 80 }, () => [rand() * 10, rand() * 6]);
    const lift = [[1, 0.5], [0.2, 1], [-0.4, 0.7], [0.9, -0.3], [0.1, 0.1]];
    const x = flat.map((p) => lift.map((row) => row[0] * p[0] + row[1] * p[1]));
    const r = mds(x, 2);
    expect(r.stress).toBeLessThan(0.01);
    let worst = 0;
    for (let i = 0; i < 80; i += 7) for (let j = i + 1; j < 80; j += 5) worst = Math.max(worst, Math.abs(distance(r.embedding[i], r.embedding[j], "euclidean") - distance(x[i], x[j], "euclidean")) / distance(x[i], x[j], "euclidean"));
    expect(worst).toBeLessThan(0.05);
  });

  it("separates the groups, and other distances (Manhattan, cosine) give a different picture with a stress to read", () => {
    const { x, label } = groups(40);
    const z = standardize(x);
    const euclid = mds(z, 2, "euclidean");
    expect(purity(euclid.embedding, label)).toBeGreaterThan(0.9);
    expect(euclid.stress).toBeGreaterThan(0);
    const manhattan = mds(z, 2, "manhattan");
    expect(manhattan.embedding[5]).not.toEqual(euclid.embedding[5]);
    expect(purity(manhattan.embedding, label)).toBeGreaterThan(0.85);
    expect(distance([1, 0], [0, 1], "cosine")).toBeCloseTo(1, 12);
    expect(distance([1, 2, 3], [2, 4, 6], "correlation")).toBeCloseTo(0, 12);
  });
});

describe("t-SNE", () => {
  const { x, label } = groups(40);
  const z = standardize(x);
  const r = tsne(z, 2, { perplexity: 20, iterations: 400, seed: 2 });

  it("keeps each row with its own group and is the same for the same seed", () => {
    expect(r.embedding).toHaveLength(120);
    expect(purity(r.embedding, label)).toBeGreaterThan(0.95);
    expect(r.divergence).toBeGreaterThan(0);
    expect(r.divergence).toBeLessThan(1.5);
    expect(tsne(z, 2, { perplexity: 20, iterations: 400, seed: 2 }).embedding).toEqual(r.embedding);
  });

  it("a different seed starts elsewhere but reaches a picture that is as good", () => {
    const other = tsne(z, 2, { perplexity: 20, iterations: 400, seed: 9 });
    expect(purity(other.embedding, label)).toBeGreaterThan(0.95);
  });
});

describe("UMAP", () => {
  const { x, label } = groups(60);
  const z = standardize(x);
  const r = umap(z, 2, { neighbours: 12, minDist: 0.1, seed: 4 });

  it("fits the shape of the curve from min_dist (a ≈ 1.58, b ≈ 0.90 for 0.1, as umap-learn gives)", () => {
    const { a, b } = umapCurve(0.1);
    expect(a).toBeGreaterThan(1.4);
    expect(a).toBeLessThan(1.75);
    expect(b).toBeGreaterThan(0.85);
    expect(b).toBeLessThan(0.95);
  });

  it("keeps each row with its own group, deterministically", () => {
    expect(r.embedding).toHaveLength(180);
    expect(purity(r.embedding, label)).toBeGreaterThan(0.97);
    expect(umap(z, 2, { neighbours: 12, minDist: 0.1, seed: 4 }).embedding).toEqual(r.embedding);
  });

  it("places rows it did not see among their own group", () => {
    const rand = seededRandom(77);
    const fresh = [[0, 0, 0], [4, 4, 0], [0, 4, 4]].map((c) => [...c.map((v) => v + normal(rand) * 0.8), normal(rand), normal(rand), normal(rand)]);
    const std = (row: number[]): number[] => {
      const mean = Array.from({ length: 6 }, (_, j) => x.reduce((s, q) => s + q[j], 0) / x.length);
      const sd = Array.from({ length: 6 }, (_, j) => Math.sqrt(x.reduce((s, q) => s + (q[j] - mean[j]) ** 2, 0) / (x.length - 1)));
      return row.map((v, j) => (v - mean[j]) / sd[j]);
    };
    const placed = placeRows(z, r.embedding, fresh.map(std));
    fresh.forEach((_, g) => {
      const members = r.embedding.filter((_, i) => label[i] === g);
      const centre = [0, 1].map((c) => members.reduce((s, p) => s + p[c], 0) / members.length);
      const spread = Math.sqrt(members.reduce((s, p) => s + (p[0] - centre[0]) ** 2 + (p[1] - centre[1]) ** 2, 0) / members.length);
      expect(Math.hypot(placed[g][0] - centre[0], placed[g][1] - centre[1])).toBeLessThan(spread * 2.5);
    });
    // A row that is a training row lands exactly where it was put.
    expect(placeRows(z, r.embedding, [z[10]])[0]).toEqual(r.embedding[10]);
  });
});
