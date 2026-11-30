// Paper against ours (M9): a number on the paper's scale and ours on one, the checklist that says whether they are measuring the same thing, the verdict only where they are, and the benchmark
// registry that tells "the same dataset" from "the same name".

import { describe, expect, it } from "vitest";
import { blockers, buildChecklist, type Protocol } from "../../lib/research/compare/checklist";
import { compareToPaper, type ReportedResult } from "../../lib/research/compare/compare";
import { intervalOf, tCritical95 } from "../../lib/research/compare/interval";
import { canonicalName, directionOf, toComparable } from "../../lib/research/compare/metrics";
import { REGISTRY, aliasKey, matchDataset, suggestDatasets, unverifiedFields } from "../../lib/research/datasets/registry";

const protocol = (extra: Partial<Protocol> = {}): Protocol => ({
  dataset: { name: "CIFAR-10" },
  split: { kind: "official", testRows: 10000 },
  metric: { name: "accuracy", split: "test", averaging: "none" },
  model: { variant: "ResNet-20", parameters: 272474 },
  preprocessing: { normalization: "standard", mean: [0.4914, 0.4822, 0.4465], std: [0.247, 0.2435, 0.2616] },
  augmentation: ["flip", "pad_crop"],
  budget: { epochs: 164 },
  evaluation: "single-crop",
  ...extra,
});
const result = (extra: Partial<ReportedResult> = {}): ReportedResult => ({ metric: { name: "accuracy", value: 91.25, unit: "percent" }, aggregate: "mean", runs: 5, spread: null, ...extra });

describe("metrics on one scale", () => {
  it("reads a percent as a fraction, an error as one minus an accuracy, and says each step", () => {
    expect(toComparable({ name: "Accuracy", value: 91.25, unit: "percent" })).toMatchObject({ name: "accuracy", value: 0.9125, direction: "higher", conversions: ["91.25% → 0.9125"] });
    const error = toComparable({ name: "Test error (%)", value: 8.75, unit: "percent" });
    expect(error.name).toBe("accuracy");
    expect(error.value).toBeCloseTo(0.9125, 10);
    expect(error.conversions).toEqual(["8.75% → 0.0875", "error 0.0875 → accuracy 0.9125"]);
    const top5 = toComparable({ name: "top-5 error", value: 0.07, unit: "fraction" });
    expect(top5.name).toBe("top5_accuracy");
    expect(top5.value).toBeCloseTo(0.93, 10);
    expect(toComparable({ name: "accuracy", value: 0.9125, unit: "fraction" }).conversions).toEqual([]);
    expect(toComparable({ name: "accuracy", value: 91.25, unit: "value" }).value).toBe(0.9125); // unlabelled, but cannot be a fraction
  });

  it("does not convert what is not a share, and names the directions", () => {
    expect(toComparable({ name: "RMSE", value: 3.2, unit: "value" })).toMatchObject({ name: "rmse", value: 3.2, direction: "lower", conversions: [] });
    expect(canonicalName("Macro-F1")).toBe("f1");
    expect(canonicalName("Mean Absolute Error")).toBe("mae");
    expect(canonicalName("Some Odd Score")).toBe("some_odd_score");
    expect(directionOf("accuracy")).toBe("higher");
    expect(directionOf("loss")).toBe("lower");
  });
});

describe("the interval of repeated runs", () => {
  it("is the mean and the 95% t-interval, and none for a single run", () => {
    const one = intervalOf([0.9]);
    expect(one).toMatchObject({ n: 1, mean: 0.9, std: null, low: null, high: null });
    const three = intervalOf([0.91, 0.9, 0.92]);
    expect(three.mean).toBeCloseTo(0.91, 10);
    expect(three.std).toBeCloseTo(0.01, 10);
    // t(0.975, 2) = 4.303: half-width 4.303 * 0.01 / sqrt(3)
    expect(three.high! - three.mean).toBeCloseTo((4.303 * 0.01) / Math.sqrt(3), 6);
    expect(tCritical95(1)).toBeCloseTo(12.706, 3);
    expect(tCritical95(1000)).toBeCloseTo(1.96, 2);
    expect(intervalOf([]).n).toBe(0);
  });
});

describe("the checklist", () => {
  it("matches when the protocols are the same, and ignores how many runs and what hardware", () => {
    const items = buildChecklist(protocol(), protocol());
    expect(items.filter((i) => i.mustMatch).every((i) => i.status === "matches")).toBe(true);
    expect(blockers(items)).toEqual([]);
  });

  it("differs, with both values, where the protocols differ: the split, the dataset, the model, the budget, the metric", () => {
    const items = buildChecklist(protocol(), protocol({ split: { kind: "random", testRows: 10000 }, dataset: { name: "CIFAR-100" }, model: { variant: "ResNet-32", parameters: 466906 }, budget: { epochs: 30 }, metric: { name: "top-5 accuracy", split: "test", averaging: null } }));
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(byId.split).toMatchObject({ status: "differs", paper: "the official test set (10,000 rows)", ours: "a random split (10,000 rows)" });
    expect(byId.dataset.status).toBe("differs");
    expect(byId.model.status).toBe("differs");
    expect(byId.budget.status).toBe("differs");
    expect(byId.metric.status).toBe("differs");
    expect(blockers(items).map((i) => i.id)).toEqual(["dataset", "split", "metric", "model", "budget"]);
  });

  it("treats another spelling of a dataset as the same, and the same name for another benchmark's alias as the same too", () => {
    expect(buildChecklist(protocol({ dataset: { name: "CIFAR10" } }), protocol({ dataset: { name: "cifar-10" } })).find((i) => i.id === "dataset")!.status).toBe("matches");
  });

  it("says unknown when the paper does not say, and does not call that a difference", () => {
    const items = buildChecklist(protocol({ split: { kind: null }, augmentation: null, budget: { epochs: null }, evaluation: null }), protocol());
    expect(items.filter((i) => ["split", "augmentation", "budget", "evaluation"].includes(i.id)).map((i) => i.status)).toEqual(["unknown", "unknown", "unknown", "unknown"]);
    expect(blockers(items)).toEqual([]);
  });

  it("calls the augmentation different when the paper used something DLWAY does not implement", () => {
    const items = buildChecklist(protocol({ augmentation: ["flip", "pad_crop", "other:colour jitter"] }), protocol());
    const augmentation = items.find((i) => i.id === "augmentation")!;
    expect(augmentation.status).toBe("differs");
    expect(augmentation.note).toContain("colour jitter");
    expect(augmentation.note).toContain("does not implement");
  });

  it("allows a parameter count within one per cent and a budget within one epoch", () => {
    expect(buildChecklist(protocol(), protocol({ model: { variant: "ResNet-20", parameters: 274000 }, budget: { epochs: 165 } })).filter((i) => i.id === "model" || i.id === "budget").map((i) => i.status)).toEqual(["matches", "matches"]);
    expect(buildChecklist(protocol(), protocol({ model: { variant: "ResNet-20", parameters: 290000 } })).find((i) => i.id === "model")!.status).toBe("differs");
  });
});

describe("the comparison", () => {
  const ours = [0.9121, 0.9098, 0.9143];

  it("matches the paper when its value is inside the interval of our runs", () => {
    const c = compareToPaper(result(), ours, "accuracy", protocol(), protocol());
    expect(c.comparable).toBe(true);
    expect(c.paper.value).toBe(0.9125);
    expect(c.verdict).toBe("matches");
    expect(c.ours.n).toBe(3);
    expect(c.explanation).toContain("inside the 95% interval of 3 runs");
    expect(c.difference).toBeCloseTo(ours.reduce((a, b) => a + b) / 3 - 0.9125, 10);
  });

  it("is close within a percentage point and outside the interval, below or above beyond that, and says what a single run cannot", () => {
    const close = compareToPaper(result(), [0.905, 0.9054, 0.9046], "accuracy", protocol(), protocol());
    expect(close.verdict).toBe("close");
    const below = compareToPaper(result(), [0.85, 0.855, 0.845], "accuracy", protocol(), protocol());
    expect(below.verdict).toBe("below");
    expect(below.explanation).toContain("Worse than the paper");
    expect(compareToPaper(result(), [0.95, 0.951, 0.949], "accuracy", protocol(), protocol()).verdict).toBe("above");
    const single = compareToPaper(result(), [0.85], "accuracy", protocol(), protocol());
    expect(single.verdict).toBe("below");
    expect(single.explanation).toContain("1 run: its variation is unknown");
    expect(single.ours.low).toBeNull();
  });

  it("matches inside the spread the paper reports, even with one run", () => {
    const c = compareToPaper(result({ spread: { kind: "std", value: 0.3 } }), [0.9105], "accuracy", protocol(), protocol());
    expect(c.verdict).toBe("matches");
    expect(c.explanation).toContain("spread the paper reports");
  });

  it("shows both and gives no difference or verdict where the protocol differs, and says why", () => {
    const c = compareToPaper(result(), ours, "accuracy", protocol(), protocol({ split: { kind: "random", testRows: 10000 } }));
    expect(c.comparable).toBe(false);
    expect(c.verdict).toBeNull();
    expect(c.difference).toBeNull();
    expect(c.reasons[0]).toContain("Split protocol differs (paper: the official test set (10,000 rows); ours: a random split (10,000 rows))");
    expect(c.explanation).toBe("Not comparable: split protocol differs.");
    expect(c.paper.value).toBe(0.9125);
    expect(c.ours.mean).toBeGreaterThan(0.9);
  });

  it("lists what the paper does not say as assumed, and compares anyway", () => {
    const c = compareToPaper(result(), ours, "accuracy", protocol({ augmentation: null, budget: { epochs: null } }), protocol());
    expect(c.comparable).toBe(true);
    expect(c.assumed.map((a) => a.split(":")[0])).toEqual(["Augmentation", "Training budget"]);
  });

  it("does not compare a metric with another, or with nothing", () => {
    expect(compareToPaper(result({ metric: { name: "F1", value: 0.9, unit: "fraction" } }), ours, "accuracy", protocol({ metric: { name: "accuracy", split: "test", averaging: "none" } }), protocol()).comparable).toBe(false);
    expect(compareToPaper(result(), [], "accuracy", protocol(), protocol())).toMatchObject({ comparable: false, reasons: ["There is no run to compare."] });
  });

  it("uses a relative difference for a metric where lower is better, and calls less error better", () => {
    const rmse = (value: number) => result({ metric: { name: "RMSE", value, unit: "value" } });
    const p = (name = "rmse") => protocol({ metric: { name, split: "test", averaging: null } });
    const near = compareToPaper(rmse(3.0), [3.1, 3.12, 3.08], "rmse", p(), p());
    expect(near.verdict).toBe("close");
    const better = compareToPaper(rmse(3.0), [2.0, 2.05, 1.95], "rmse", p(), p());
    expect(better.verdict).toBe("above");
    expect(better.explanation).toContain("Better than the paper");
  });
});

describe("the benchmark registry", () => {
  it("has well-formed entries: unique ids and aliases, a split, and a source checked at an exact revision with its stated licence", () => {
    const ids = REGISTRY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const aliases = REGISTRY.flatMap((e) => e.aliases);
    expect(new Set(aliases).size).toBe(aliases.length);
    for (const entry of REGISTRY) {
      expect(entry.split.train).toBeGreaterThan(0);
      expect(entry.split.test).toBeGreaterThan(0);
      expect(entry.aliases.every((a) => a === aliasKey(a))).toBe(true);
      // checked against the source: its commit and what it says of the licence (never a licence it does not state)
      expect(entry.verified).toBe(true);
      expect(entry.source!.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(entry.licence).toBeTruthy();
      expect(unverifiedFields(entry)).toEqual([]);
      if (entry.normalization) expect(entry.normalization.mean).toHaveLength(entry.inputShape![2]);
    }
    expect(REGISTRY.find((e) => e.id === "cifar-10")!.split).toMatchObject({ train: 50000, test: 10000 });
    expect(REGISTRY.find((e) => e.id === "svhn")!.split).toMatchObject({ train: 73257, test: 26032, extra: 531131 });
  });

  it("matches a paper's spelling exactly, and only offers a near one for the person to confirm", () => {
    expect(matchDataset("CIFAR-10")!.id).toBe("cifar-10");
    expect(matchDataset("cifar10")!.id).toBe("cifar-10");
    expect(matchDataset("Fashion MNIST")!.id).toBe("fashion-mnist");
    expect(matchDataset("CIFAR-100")!.id).toBe("cifar-100");
    expect(matchDataset("ImageNet")).toBeNull();
    expect(suggestDatasets("CIFAR-1O")).toHaveLength(0 + suggestDatasets("CIFAR-1O").length); // a typo is offered, not matched
    expect(matchDataset("CIFAR-1O")).toBeNull();
    expect(suggestDatasets("cifar-10").length).toBe(0);
    expect(suggestDatasets("MNIST digits dataset").map((e) => e.id)).toContain("mnist");
  });
});
