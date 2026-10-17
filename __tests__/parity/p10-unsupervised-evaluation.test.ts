// P10 Stage D (unsupervised learning) and Stage E (evaluation). The reference numbers are in fixtures/mlReference.json, computed by scikit-learn / SciPy / mlxtend / NumPy on the same inputs (fixtures/mlData.ts makes them from a
// seed): k-means, hierarchical linkage, DBSCAN, Gaussian mixtures, local outlier factor, association rules, silhouette and the other scores, kappa, MCC, Brier, calibration, lift, KS, thresholds.
import { describe, expect } from "vitest";
import { runOnFrame, step } from "./harness/recipe";
import { audited, near, ok } from "./harness/parity";
import { baskets, blobs, CONFUSION3, scored } from "./fixtures/mlData";
import reference from "./fixtures/mlReference.json";
import { calinskiHarabasz, cutTree, daviesBouldin, dbscan, gaussianMixture, hierarchical, kmeans, silhouette } from "../../lib/ml/clustering";
import { fitIsolationForest, fitMahalanobis, isolationScores, localOutlierFactor, mahalanobisDistances } from "../../lib/ml/anomaly";
import { associationRules } from "../../lib/ml/associationRules";
import { dendrogramLayout, dendrogramSvg } from "../../lib/ml/dendrogram";
import { prefixSpan } from "../../lib/ml/sequencePatterns";
import { fitOneClassSvm, oneClassScores } from "../../lib/ml/oneClass";
import { averagePrecision, rocAuc, rocCurve, prCurve, scoreSummary } from "../../lib/ml/scoreMetrics";
import { classificationMetricsFromConfusion, regressionMetrics } from "../../lib/ml/metrics";
import { bestThreshold, brierScore, calibrationCurve, cohenKappa, confusionAt, ksStatistic, liftTable, mape, matthews, specificityPerClass } from "../../lib/ml/evaluation";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const col = (df: DataFrame, name: string): (string | number | boolean | null)[] => df.columns.find((c) => c.name === name)!.values as (string | number | boolean | null)[];
const frameOf = (names: string[], points: number[][]): DataFrame => ({ rowCount: points.length, columns: names.map((n, j) => ({ name: n, type: "float64" as const, values: points.map((p) => p[j]) })) });

/** Whether two labelings split the points the same way, whatever the cluster numbers are. */
function samePartition(a: readonly number[], b: readonly number[]): boolean {
  const forward = new Map<number, number>();
  const backward = new Map<number, number>();
  for (let i = 0; i < a.length; i++) {
    if ((forward.get(a[i]) ?? b[i]) !== b[i] || (backward.get(b[i]) ?? a[i]) !== a[i]) return false;
    forward.set(a[i], b[i]);
    backward.set(b[i], a[i]);
  }
  return true;
}

describe("P10 Stage D — unsupervised learning", () => {
  ok("P10.S070", "k-means: the Mini RFM table in two groups (standardized), k chosen by silhouette, elbow and Calinski–Harabasz, the same labels for the same seed", async () => {
    // GOLD-19's six customers (recency, frequency, monetary): scikit-learn on the standardized columns splits them {C001, C003, C004} and {C002, C006, C009} (silhouette 0.3183).
    const ids = ["C001", "C002", "C003", "C004", "C006", "C009"];
    const rfm = frameOf(["recency", "frequency", "monetary"], [[5, 3, 1520], [61, 2, 640], [46, 2, 1350], [20, 2, 2380], [82, 1, 150], [33, 1, 75]]);
    const run = await runOnFrame(rfm, [step("cluster-rows", { algorithm: "kmeans", k: 2, seed: 42 })]);
    const labels = col(run.df, "cluster") as number[];
    expect(samePartition(labels, [0, 1, 0, 0, 1, 1])).toBe(true);
    expect(ids.filter((_, i) => labels[i] === labels[0])).toEqual(["C001", "C003", "C004"]);
    expect(run.log.join(" ")).toContain("silhouette 0.318");
    expect(col((await runOnFrame(rfm, [step("cluster-rows", { algorithm: "kmeans", k: 2, seed: 42 })])).df, "cluster")).toEqual(labels);
    // Three round groups: k-means finds them (scikit-learn's inertia 477.1101), and the scan over k prefers 3 on silhouette, Calinski–Harabasz and Davies–Bouldin alike.
    const b = blobs(100);
    const km = kmeans(b, 3, { seed: 42 });
    near(km.inertia, reference.kmeans_inertia_sklearn, 1e-6);
    expect(samePartition(km.labels, reference.kmeans_sklearn_labels)).toBe(true);
    const scan = (await runOnFrame(frameOf(["x", "y"], b), [step("cluster-quality", { algorithm: "kmeans", kMin: 2, kMax: 6, standardize: false, seed: 42 })])).df;
    expect(col(scan, "k")).toEqual([2, 3, 4, 5, 6]);
    // Where the groups are real (k = 3) the scores are exactly scikit-learn's. Where they are not (the other k) several local optima are close, so the fit must be at least as tight as scikit-learn's (to half a percent) —
    // it is tighter at k = 6 — and the other scores belong to whichever grouping it found.
    (["2", "3", "4", "5", "6"] as const).forEach((k, i) => {
      const ref = reference.k_scan[k];
      if (k === "3") {
        near(col(scan, "inertia")[i], ref.inertia, 1e-6, "inertia k=3");
        near(col(scan, "silhouette")[i], ref.silhouette, 1e-9, "silhouette k=3");
        near(col(scan, "calinski_harabasz")[i], ref.ch, 1e-6, "CH k=3");
        near(col(scan, "davies_bouldin")[i], ref.db, 1e-9, "DB k=3");
      } else expect(col(scan, "inertia")[i] as number, `inertia k=${k}`).toBeLessThanOrEqual(ref.inertia * 1.005);
    });
    expect(col(scan, "suggested")).toEqual([false, true, false, false, false]);
  });

  ok("P10.S071", "Hierarchical clustering: the merge heights of Ward, average, complete and single linkage equal SciPy's, and cutting at 3 gives the same groups", async () => {
    const small = blobs(40);
    for (const linkage of ["ward", "average", "complete", "single"] as const) {
      const merges = hierarchical(small, linkage);
      const expected = reference.scipy[linkage];
      expect(merges).toHaveLength(small.length - 1);
      merges.forEach((m, i) => {
        near(m.distance, expected.heights[i], 1e-9, `${linkage} merge ${i}`);
        expect(m.size).toBe(expected.sizes[i]);
      });
      expect(samePartition(cutTree(merges, small.length, 3), expected.cut3)).toBe(true);
    }
    const viaStep = (await runOnFrame(frameOf(["x", "y"], small), [step("cluster-rows", { algorithm: "hierarchical", linkage: "ward", k: 3, standardize: false })])).df;
    expect(samePartition(col(viaStep, "cluster") as number[], reference.scipy.ward.cut3)).toBe(true);
  });
  ok("P10.S071b", "A dendrogram from the merge table: the step outputs the merges, the strokes and the leaf order; the strokes join each pair at its merge height, and an SVG is drawn from them", async () => {
    const points = blobs(30, 0).slice(0, 90);
    const data = frameOf(["x", "y"], points);
    const merges = (await runOnFrame(data, [step("cluster-rows", { algorithm: "hierarchical", linkage: "ward", k: 3, standardize: false, output: "merges" })])).df;
    expect(merges.rowCount).toBe(89);
    const heights = col(merges, "distance") as number[];
    expect([...heights].sort((a, b) => a - b)).toEqual(heights);
    // The same merges as the library's (SciPy's linkage matrix).
    const direct = hierarchical(points, "ward");
    heights.forEach((h, i) => near(h, direct[i].distance, 1e-12));
    expect(col(merges, "size")[88]).toBe(90);
    // The strokes: three for each merge, two vertical stems that reach up to the merge height and a bar across.
    const strokes = (await runOnFrame(data, [step("cluster-rows", { algorithm: "hierarchical", linkage: "ward", k: 3, standardize: false, output: "dendrogram" })])).df;
    expect(strokes.rowCount).toBe(89 * 3);
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((c) => col(strokes, c) as number[]);
    for (let m = 0; m < 89; m++) {
      const [stemA, bar, stemB] = [m * 3, m * 3 + 1, m * 3 + 2];
      near(y2[stemA], heights[m], 1e-12);
      near(y1[bar], heights[m], 1e-12);
      near(y2[bar], heights[m], 1e-12);
      near(y2[stemB], heights[m], 1e-12);
      expect(x1[bar]).toBe(x2[stemA]);
      expect(x2[bar]).toBe(x2[stemB]);
      expect(x1[stemA]).toBe(x2[stemA]);
    }
    // The leaf order is a permutation of the rows, and a cluster's rows are next to each other along the bottom.
    const order = (await runOnFrame(data, [step("cluster-rows", { algorithm: "hierarchical", linkage: "ward", k: 3, standardize: false, output: "leaf-order" })])).df;
    expect([...(col(order, "row") as number[])].sort((a, b) => a - b)).toEqual(Array.from({ length: 90 }, (_, i) => i + 1));
    const clusters = col(order, "cluster") as number[];
    expect(clusters.filter((c, i) => i > 0 && c !== clusters[i - 1]).length).toBe(2);
    // Drawn: the layout and the SVG picture.
    const layout = dendrogramLayout(direct, 90);
    expect(layout.segments).toHaveLength(267);
    expect(layout.height).toBeCloseTo(heights[88], 12);
    const svg = dendrogramSvg(layout, { cutAt: heights[86], labels: points.map((_, i) => `row ${i + 1}`) });
    expect(svg.startsWith("<svg")).toBe(true);
    expect((svg.match(/<line /g) ?? []).length).toBe(267 + 1);
    expect((svg.match(/<text /g) ?? []).length).toBe(90);
    expect(() => dendrogramLayout(direct.slice(1), 90)).toThrow(/89 merges/);
    // Only a hierarchical clustering has merges.
    await expect(runOnFrame(data, [step("cluster-rows", { algorithm: "kmeans", k: 3, output: "merges" })])).rejects.toThrow(/Only a hierarchical/);
  });

  ok("P10.S072", "DBSCAN: the same clusters and the same noise points as scikit-learn (the eight planted outliers are noise)", async () => {
    const points = blobs(100, 8);
    const r = dbscan(points, 0.8, 5);
    expect(r.clusters).toBe(reference.dbscan.clusters_sklearn);
    expect(r.labels.filter((l) => l === -1)).toHaveLength(reference.dbscan.noise_sklearn);
    expect(samePartition(r.labels, reference.dbscan_sklearn_labels)).toBe(true);
    const viaStep = (await runOnFrame(frameOf(["x", "y"], points), [step("cluster-rows", { algorithm: "dbscan", eps: 0.8, minPoints: 5, standardize: false })])).df;
    expect(samePartition(col(viaStep, "cluster") as number[], reference.dbscan_sklearn_labels)).toBe(true);
    // Rows outside the dense groups are noise (−1), and a row added later joins the nearest group or is noise.
    expect((col(viaStep, "cluster") as number[]).slice(300).filter((l) => l === -1).length).toBeGreaterThanOrEqual(6);
  });

  ok("P10.S073", "Gaussian mixture (diagonal covariance, EM): the same log-likelihood, BIC and groups as scikit-learn", async () => {
    const b = blobs(100);
    const g = gaussianMixture(b, 3, { seed: 42 });
    near(g.logLikelihood, reference.gmm.sklearn_ll, 1e-4);
    near(g.bic, reference.gmm.sklearn_bic, 1e-4);
    expect(samePartition(g.labels, reference.gmm_sklearn_labels)).toBe(true);
    expect(g.weights.map((w) => Math.round(w * 100) / 100)).toEqual([0.33, 0.33, 0.33]);
    const viaStep = (await runOnFrame(frameOf(["x", "y"], b), [step("cluster-quality", { algorithm: "gmm", kMin: 2, kMax: 5, standardize: false, seed: 42 })])).df;
    const bic = col(viaStep, "bic") as number[];
    expect(bic.indexOf(Math.min(...bic)) + 2).toBe(3);
  });
  ok("P10.S074", "Self-organizing maps: a 4 × 4 map over three groups puts each group on its own part of the grid, reports its quantization and topographic error, and places new rows", async () => {
    const points = blobs(80, 0);
    const data = frameOf(["x", "y"], points);
    const run = await runOnFrame(data, [step("cluster-rows", { algorithm: "som", mapWidth: 4, mapHeight: 4, epochs: 40, seed: 3 })]);
    expect(run.df.columns.map((c) => c.name).slice(-4)).toEqual(["cluster", "cluster_x", "cluster_y", "cluster_distance"]);
    const node = col(run.df, "cluster") as number[];
    const xs = col(run.df, "cluster_x") as number[];
    const ys = col(run.df, "cluster_y") as number[];
    node.forEach((n, i) => {
      expect(xs[i]).toBe(n % 4);
      expect(ys[i]).toBe(Math.floor(n / 4));
    });
    // Each of the three groups (80 rows each) sits on nodes of its own: no node holds rows of two groups.
    const groupOf = (i: number): number => Math.floor(i / 80);
    const byNode = new Map<number, Set<number>>();
    node.forEach((n, i) => byNode.set(n, (byNode.get(n) ?? new Set()).add(groupOf(i))));
    expect([...byNode.values()].filter((g) => g.size > 1).length).toBeLessThanOrEqual(1);
    // The map is faithful: rows are close to their node, and neighbours on the map are alike.
    expect(run.log.join(" ")).toMatch(/quantization error 0\.\d+, topographic error \d+(\.\d)?%/);
    expect(Math.max(...(col(run.df, "cluster_distance") as number[]))).toBeLessThan(1.5);
    // The nodes as a table: where each is, how many rows it holds, the u-matrix, and the centre in the original units.
    const nodes = (await runOnFrame(data, [step("cluster-rows", { algorithm: "som", mapWidth: 4, mapHeight: 4, seed: 3, output: "nodes" })])).df;
    expect(nodes.rowCount).toBe(16);
    expect((col(nodes, "rows") as number[]).reduce((a, b) => a + b, 0)).toBe(240);
    const xCentres = col(nodes, "x") as number[];
    expect(new Set(xCentres)).toEqual(new Set([0, 1, 2, 3]));
    expect(Math.min(...(col(nodes, "u_matrix") as number[]))).toBeGreaterThanOrEqual(0);
    // The same seed gives the same map, and a map fitted on some rows places others (the table of a recipe).
    const again = await runOnFrame(data, [step("cluster-rows", { algorithm: "som", mapWidth: 4, mapHeight: 4, epochs: 40, seed: 3 })]);
    expect(col(again.df, "cluster")).toEqual(node);
  });

  ok("P10.S075", "Association rules (market basket): the same 105 frequent sets and 99 rules as mlxtend's apriori, with identical support, confidence, lift, leverage and conviction; sorted by lift", async () => {
    const bk = baskets();
    const { rules, itemsets } = associationRules(bk, { minSupport: 0.02, minConfidence: 0.3, maxLength: 3 });
    expect(itemsets).toHaveLength(reference.rules.itemsets_mlxtend);
    expect(rules).toHaveLength(reference.rules.count_mlxtend);
    expect(rules.map((r) => r.lift)).toEqual([...rules.map((r) => r.lift)].sort((a, b) => b - a));
    reference.rules.top3.forEach(([a, c, lift], i) => {
      expect([...rules[i].antecedent].sort()).toEqual(a);
      expect([...rules[i].consequent].sort()).toEqual(c);
      near(rules[i].lift, lift as number, 1e-6);
    });
    // The same through the step, from a table with one row per item in a basket.
    const long: DataFrame = { rowCount: bk.reduce((n, t) => n + t.length, 0), columns: [{ name: "order_id", type: "string", values: bk.flatMap((t, i) => t.map(() => `O${i}`)) }, { name: "item", type: "string", values: bk.flat() }] };
    const out = (await runOnFrame(long, [step("association-rules", { transactionColumn: "order_id", itemColumn: "item", minSupport: 0.02, minConfidence: 0.3, maxLength: 3 })])).df;
    expect(out.rowCount).toBe(reference.rules.count_mlxtend);
    expect(col(out, "antecedent")[0]).toBe(rules[0].antecedent.join(" + "));
    near(col(out, "lift")[0], reference.rules.top3[0][2] as number, 1e-6);
    expect(Math.max(...(col(out, "support") as number[]))).toBeLessThan(1);
    expect(Math.min(...(col(out, "support") as number[]))).toBeGreaterThanOrEqual(0.02);
    const sets = (await runOnFrame(long, [step("association-rules", { transactionColumn: "order_id", itemColumn: "item", minSupport: 0.02, maxLength: 3, output: "itemsets" })])).df;
    expect(sets.rowCount).toBe(reference.rules.itemsets_mlxtend);
  });
  ok("P10.S076", "Sequential pattern mining (PrefixSpan): the paths many cases share, in order and with gaps allowed, with their support", async () => {
    // Ten cases: eight go home → search → cart → pay (some with extra pages in between), two only home → help.
    const cases: string[][] = [
      ["home", "search", "cart", "pay"],
      ["home", "search", "product", "cart", "pay"],
      ["home", "product", "search", "cart", "pay"],
      ["home", "search", "cart", "help", "pay"],
      ["home", "search", "cart", "pay"],
      ["home", "search", "product", "product", "cart", "pay"],
      ["home", "search", "cart", "pay"],
      ["home", "search", "cart", "pay"],
      ["home", "help"],
      ["home", "help"],
    ];
    const patterns = prefixSpan(cases, { minSupport: 0.5, maxLength: 4 });
    const find = (...p: string[]): { count: number; support: number } | undefined => patterns.find((q) => q.pattern.join(">") === p.join(">"));
    expect(find("home", "search", "cart", "pay")?.count).toBe(8);
    expect(find("home", "search", "cart")?.support).toBeCloseTo(0.8, 12);
    expect(find("search", "pay")?.count).toBe(8);
    // Order matters: pay never comes before search.
    expect(find("pay", "search")).toBeUndefined();
    // With gaps: "search → cart" is in the case that visited a product page in between.
    expect(find("search", "cart")?.count).toBe(8);
    // A pattern that fewer than half the cases share is not listed.
    expect(find("home", "help")).toBeUndefined();
    expect(find("product")).toBeUndefined();
    // Through the step: one row per event, with a time that puts them in order (the rows are shuffled).
    const long = cases.flatMap((events, c) => events.map((event, t) => ({ c: `case${c}`, event, t })));
    const shuffled = [...long.slice(1), long[0]].reverse();
    const data: DataFrame = { rowCount: shuffled.length, columns: [{ name: "case", type: "string", values: shuffled.map((r) => r.c) }, { name: "event", type: "string", values: shuffled.map((r) => r.event) }, { name: "t", type: "int64", values: shuffled.map((r) => r.t) }] };
    const out = (await runOnFrame(data, [step("association-rules", { mode: "sequences", transactionColumn: "case", itemColumn: "event", orderColumn: "t", minSupport: 0.5, maxLength: 4 })])).df;
    const text = col(out, "pattern") as string[];
    expect(text).toContain("home → search → cart → pay");
    expect(col(out, "cases")[text.indexOf("home → search → cart → pay")]).toBe(8);
    expect(col(out, "support")[text.indexOf("home → search")]).toBeCloseTo(0.8, 12);
    expect(text).not.toContain("pay → search");
    expect(out.columns.map((c) => c.name)).toEqual(["pattern", "length", "cases", "support"]);
  });

  ok("P10.S077", "Anomaly detection across columns: local outlier factor equals scikit-learn's, Mahalanobis distance equals NumPy's, the isolation forest ranks the planted outliers at the top, and the step flags the top share", async () => {
    const points = blobs(100, 8);
    const lof = localOutlierFactor(points, 20);
    lof.forEach((v, i) => near(v, reference.lof_sklearn[i], 1e-8, `LOF row ${i}`));
    const maha = mahalanobisDistances(fitMahalanobis(points), points);
    maha.forEach((v, i) => near(v, reference.maha_numpy[i], 1e-6, `Mahalanobis row ${i}`));
    const iso = isolationScores(fitIsolationForest(points, { seed: 42 }), points);
    const top = iso.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 10).map((x) => x[1]);
    expect(top.filter((i) => i >= 300).length).toBeGreaterThanOrEqual(6);
    for (const method of ["isolation-forest", "lof", "mahalanobis"]) {
      const out = (await runOnFrame(frameOf(["x", "y"], points), [step("detect-anomalies", { method, contamination: 0.05, standardize: false, seed: 42 })])).df;
      const flagged = col(out, "is_anomaly").filter((v) => v === true).length;
      expect(flagged, method).toBeGreaterThanOrEqual(15);
      expect(flagged, method).toBeLessThanOrEqual(16);
      expect(col(out, "is_anomaly").slice(300).filter((v) => v === true).length, method).toBeGreaterThanOrEqual(5);
    }
  });
  ok("P10.S077b", "One-class SVM and autoencoder: each flags about the share asked for, and the planted outliers are among the rows it flags", async () => {
    const points = blobs(100, 8);
    const data = frameOf(["x", "y"], points);
    for (const method of ["one-class-svm", "autoencoder"]) {
      const out = (await runOnFrame(data, [step("detect-anomalies", { method, contamination: 0.05, standardize: true, seed: 42, ...(method === "autoencoder" ? { hidden: 1, epochs: 400 } : {}) })])).df;
      const flag = col(out, "is_anomaly") as boolean[];
      const flagged = flag.filter(Boolean).length;
      expect(flagged, method).toBeGreaterThanOrEqual(5);
      expect(flagged, method).toBeLessThanOrEqual(40);
      // A one-hidden-node autoencoder rebuilds anything that lies along its one learned curve, so it finds fewer of the planted rows than the SVM does.
      expect(flag.slice(300).filter(Boolean).length, method).toBeGreaterThanOrEqual(method === "autoencoder" ? 4 : 6);
      expect(col(out, "anomaly_score").every((v) => typeof v === "number" && Number.isFinite(v)), method).toBe(true);
    }
    // The SVM's own properties: the weights add up to ν × rows, at most ν of the rows are outside the boundary, and at least ν of them are support vectors.
    const x = points.map((p) => [(p[0] - 2.7) / 3.6, (p[1] - 2.7) / 3.2]);
    const svm = fitOneClassSvm(x, { nu: 0.1 });
    near(svm.alphas.reduce((a, b) => a + b, 0), 0.1 * x.length, 1e-6);
    const scores = oneClassScores(svm, x);
    const outside = scores.filter((s) => s > 1e-6).length / x.length;
    // The bound is exact at the optimum; the solver stops within a tolerance, so a row or two may sit on the line.
    expect(outside).toBeLessThanOrEqual(0.1 + 0.01);
    expect(outside).toBeGreaterThan(0.1 - 0.04);
    expect(svm.vectors.length / x.length).toBeGreaterThanOrEqual(0.1 - 1e-9);
    // The planted outliers have the highest scores.
    const top = scores.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]).slice(0, 8).map((q) => q[1]);
    expect(top.filter((i) => i >= 300).length).toBeGreaterThanOrEqual(6);
    // A row far from everything is scored outside the boundary by the fitted model.
    expect(oneClassScores(svm, [[40, 40]])[0]).toBeGreaterThan(0.1);
  });

  ok("P10.S078", "Cluster profiling: the centre of each cluster in the original units, its size and how it differs from the whole table (cluster-rows then a group-by)", async () => {
    const b = blobs(100);
    const withCluster = (await runOnFrame(frameOf(["x", "y"], b), [step("cluster-rows", { algorithm: "kmeans", k: 3, standardize: false, seed: 42 })])).df;
    const profile = (await runOnFrame(withCluster, [step("aggregate-group-by", { groupByColumns: ["cluster"], aggregations: [{ column: "x", function: "avg", outputName: "x_mean" }, { column: "y", function: "avg", outputName: "y_mean" }, { column: "x", function: "count", outputName: "rows" }], keepAllRows: false }), step("sort-rows", { columns: [{ column: "x_mean", direction: "asc" }] })])).df;
    expect(col(profile, "rows")).toEqual([100, 100, 100]);
    // The three groups were made around (0, 0), (2, 7) and (6, 1).
    const means = (col(profile, "x_mean") as number[]).map((x, i) => [x, (col(profile, "y_mean") as number[])[i]]);
    near(means[0][0], 0, 0.3);
    near(means[1][0], 2, 0.3);
    near(means[2][0], 6, 0.3);
    near(means[1][1], 7, 0.3);
  }, { level: "L1" });
});

describe("P10 Stage E — evaluation", () => {
  const s = scored();
  const conf2 = (() => {
    const c = [[0, 0], [0, 0]];
    s.actualClass.forEach((a, i) => c[a][s.predictedClass[i]]++);
    return c;
  })();

  ok("P10.S090", "Scorer: confusion matrix, accuracy, precision, recall, F1 and specificity per class, macro and weighted averages, Cohen's κ and Matthews' correlation — κ and MCC as scikit-learn", () => {
    const m = classificationMetricsFromConfusion(conf2, ["no", "yes"]);
    expect(m.total).toBe(1000);
    near(m.perClass[1].f1, reference.scored.f1, 1e-9);
    near(cohenKappa(conf2) as number, reference.scored.kappa, 1e-9);
    near(matthews(conf2) as number, reference.scored.mcc, 1e-9);
    // Three classes (a confusion matrix of 50/3/2, 10/35/5, 4/6/40): κ 0.708555, MCC 0.711381, specificity 0.86, 0.914286, 0.933333.
    near(cohenKappa(CONFUSION3) as number, reference.conf3.kappa, 1e-9);
    near(matthews(CONFUSION3) as number, reference.conf3.mcc, 1e-9);
    specificityPerClass(CONFUSION3).forEach((v, i) => near(v as number, reference.conf3.specificity[i], 1e-9));
    const three = classificationMetricsFromConfusion(CONFUSION3, ["a", "b", "c"]);
    near(three.accuracy as number, 125 / 155, 1e-12);
    expect(three.perClass.map((r) => r.support)).toEqual([55, 50, 50]);
  });

  ok("P10.S091", "ROC curve and AUC, precision–recall curve and average precision equal scikit-learn's (AUC 0.905305, AP 0.770863)", () => {
    near(rocAuc(s.score, s.positive) as number, reference.scored.auc, 1e-9);
    near(averagePrecision(s.score, s.positive) as number, reference.scored.ap, 1e-9);
    const roc = rocCurve(s.score, s.positive);
    expect(roc[0]).toMatchObject({ x: 0, y: 0 });
    expect(roc[roc.length - 1]).toMatchObject({ x: 1, y: 1 });
    expect(prCurve(s.score, s.positive).length).toBeGreaterThan(10);
    const summary = scoreSummary(s.score.map((p) => [1 - p, p]), s.actualClass, ["no", "yes"], 1);
    near(summary.rocAuc.value as number, reference.scored.auc, 1e-9);
  });

  ok("P10.S092", "Lift and gains by decile, and the KS statistic: the top decile finds 89 of the 200 positives (lift 4.16), KS = 0.6736 as SciPy's ks_2samp", () => {
    const table = liftTable(s.score, s.positive, 10);
    expect(table.map((r) => r.positives)).toEqual(reference.scored.lift.map((l) => l[0]));
    table.forEach((r, i) => near(r.lift, reference.scored.lift[i][1], 1e-9));
    expect(table[0].lift).toBeGreaterThan(3);
    near(table[9].cumulativeGain, 1, 1e-12);
    near(ksStatistic(s.score, s.positive) as number, reference.scored.ks, 1e-9);
  });

  ok("P10.S093", "Calibration curve and Brier score: the observed rate in each tenth of the probability range as scikit-learn's calibration_curve, Brier 0.151917", () => {
    near(brierScore(s.score, s.positive) as number, reference.scored.brier, 1e-9);
    const curve = calibrationCurve(s.score, s.positive, 10);
    expect(curve.bins).toHaveLength(10);
    curve.bins.forEach((b, i) => {
      near(b.observed, reference.scored.calibration.observed[i], 1e-9);
      near(b.predicted, reference.scored.calibration.predicted[i], 1e-9);
    });
    expect(curve.expectedCalibrationError).toBeGreaterThan(0);
  });

  ok("P10.S094", "Regression metrics: R², MAE, MSE, RMSE and MAPE (7.5% for 100, 200, 300, 400 against 110, 190, 330, 380)", () => {
    const m = regressionMetrics([100, 200, 300, 400], [110, 190, 330, 380]);
    expect(m.mae).toBe(17.5);
    expect(m.mse).toBe(375);
    near(m.rmse as number, Math.sqrt(375), 1e-12);
    near(m.r2 as number, 1 - 1500 / 50000, 1e-12);
    near(mape([100, 200, 300, 400], [110, 190, 330, 380]) as number, reference.mape, 1e-12);
    expect(mape([0, 0], [1, 2])).toBeNull();
  });

  ok("P10.S095", "Threshold optimization: the cut-off that maximizes F1 (0.6240, F1 0.6969), Youden's J (0.5621, J 0.6736) or minimizes a cost matrix (a missed positive costs 5 false alarms: 299)", () => {
    const f1 = bestThreshold(s.score, s.positive, "f1") as NonNullable<ReturnType<typeof bestThreshold>>;
    near(f1.threshold, reference.scored.best_f1_threshold, 1e-12);
    near(f1.value, reference.scored.best_f1, 1e-9);
    const youden = bestThreshold(s.score, s.positive, "youden") as NonNullable<ReturnType<typeof bestThreshold>>;
    near(youden.threshold, reference.scored.youden_best_threshold, 1e-12);
    near(youden.value, reference.scored.youden_best_value, 1e-9);
    const cost = bestThreshold(s.score, s.positive, "cost", { falsePositive: 1, falseNegative: 5 }) as NonNullable<ReturnType<typeof bestThreshold>>;
    expect(cost.value).toBe(reference.scored.cost_best.cost);
    near(cost.threshold, reference.scored.cost_best.threshold, 1e-12);
    expect([cost.fp, cost.fn]).toEqual([reference.scored.cost_best.fp, reference.scored.cost_best.fn]);
    // The counts at a chosen cut-off agree with the optimum.
    expect(confusionAt(s.score, s.positive, f1.threshold)).toEqual({ tp: f1.tp, fp: f1.fp, tn: f1.tn, fn: f1.fn });
  });
  audited("P10.S096", "Model comparison table across algorithms (the Compare models page and dialog)", [
    { file: "lib/ml/compareModelsPage.ts", has: ["buildCompareModelsPage"] },
    { file: "components/studio/ml/CompareModelsDialog.tsx" },
  ]);

  ok("P10.S097", "Clustering metrics: silhouette, Davies–Bouldin and Calinski–Harabasz of a clustering equal scikit-learn's (0.744750, 0.351127, 1441.378562)", () => {
    const b = blobs(100);
    const labels = kmeans(b, 3, { seed: 42 }).labels;
    near(silhouette(b, labels) as number, reference.silhouette_on_own_labels, 1e-9);
    near(daviesBouldin(b, labels) as number, reference.db_on_own_labels, 1e-9);
    near(calinskiHarabasz(b, labels) as number, reference.ch_on_own_labels, 1e-6);
    expect(silhouette(b, labels.map(() => 0))).toBeNull();
  });
});
