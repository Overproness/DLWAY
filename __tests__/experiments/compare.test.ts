// "Is A really better than B?" (M5): the statistics against SciPy's own numbers (when Python with SciPy is available), the verdict's rules, the wording, and two calibration runs: the false-alarm
// rate on pairs that are the same, and the detection of a planted difference.

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { acrossSeeds, adjustAcross, compareRuns, onSameRows, type RowAnswers, type Side } from "../../lib/experiments/compare";
import { mulberry32 } from "../../lib/repro/seed";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const hasScipy = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import scipy.stats"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

const gauss = (random: () => number) => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
const side = (name: string, values: number[], seeds?: number[]): Side => ({ name, values, seeds });
const ACC = { name: "accuracy", direction: "higher" as const };

describe.skipIf(!hasScipy)("against SciPy", () => {
  it("gives SciPy's p-values and the interval a hand calculation gives", () => {
    // differences with no ties, so the rank test is the exact one in SciPy and here
    const a = [0.912, 0.905, 0.918, 0.909, 0.916];
    const b = [0.901, 0.898, 0.9065, 0.9, 0.904];
    const script = `
import json
from scipy import stats
a = ${JSON.stringify(a)}; b = ${JSON.stringify(b)}
d = [x - y for x, y in zip(a, b)]
print(json.dumps({
  "paired": stats.ttest_rel(a, b).pvalue,
  "welch": stats.ttest_ind(a, b, equal_var=False).pvalue,
  "wilcoxon": stats.wilcoxon(d).pvalue,
  "mannwhitney": stats.mannwhitneyu(a, [x - 0.0 for x in b], alternative="two-sided").pvalue,
  "mcnemar_exact": stats.binomtest(3, 3 + 12, 0.5).pvalue,
  "crit": stats.t.ppf(0.975, 4),
}))`;
    const ref = JSON.parse(execFileSync(python!, ["-c", script], { encoding: "utf8", timeout: 120000 })) as Record<string, number>;
    const seeds = [1, 2, 3, 4, 5];
    const paired = acrossSeeds(side("A", a, seeds), side("B", b, seeds), true).result!;
    expect(paired.test).toBe("paired-t");
    expect(paired.p).toBeCloseTo(ref.paired, 8);
    expect(paired.pCheck).toBeCloseTo(ref.wilcoxon, 8);
    const diffs = a.map((v, i) => v - b[i]);
    const mean = diffs.reduce((s, v) => s + v, 0) / 5;
    const sd = Math.sqrt(diffs.reduce((s, v) => s + (v - mean) ** 2, 0) / 4);
    expect(paired.interval.difference).toBeCloseTo(mean, 12);
    expect(paired.interval.high - mean).toBeCloseTo(ref.crit * (sd / Math.sqrt(5)), 6);
    const welch = acrossSeeds(side("A", a), side("B", b), false).result!;
    expect(welch.test).toBe("welch");
    expect(welch.p).toBeCloseTo(ref.welch, 8);
    expect(welch.pCheck).toBeCloseTo(ref.mannwhitney, 6);
    // McNemar on 3 and 12 discordant rows: the exact test, SciPy's binomial
    const rows: RowAnswers = { task: "classification", actual: Array(115).fill(0), a: [...Array(3).fill(0), ...Array(12).fill(1), ...Array(100).fill(0)], b: [...Array(3).fill(1), ...Array(12).fill(0), ...Array(100).fill(0)] };
    expect(onSameRows(rows, "accuracy").result!.p).toBeCloseTo(ref.mcnemar_exact, 6);
  });
});

describe("the verdict", () => {
  const seeds = [1, 2, 3, 4, 5];
  it("says A is better when every analysis excludes no difference in A's favour, and puts the difference first", () => {
    const c = compareRuns({ a: side("A", [0.912, 0.905, 0.918, 0.909, 0.915], seeds), b: side("B", [0.901, 0.898, 0.907, 0.9, 0.904], seeds), metric: ACC, sameSplit: true });
    expect(c.verdict).toBe("a-better");
    expect(c.acrossSeeds!.test).toBe("paired-t");
    expect(c.text.startsWith("A is better than B.")).toBe(true);
    expect(c.text).toContain("A − B = +1.0 points");
    expect(c.text).toContain("Only one analysis was possible (across seeds)");
    expect(c.notes.join(" ")).toContain("did not keep each row's answer");
  });

  it("mirrors it, and reads 'higher is better' per metric: a lower loss is the better one", () => {
    const flipped = compareRuns({ a: side("A", [0.901, 0.898, 0.907, 0.9, 0.904], seeds), b: side("B", [0.912, 0.905, 0.918, 0.909, 0.915], seeds), metric: ACC, sameSplit: true });
    expect(flipped.verdict).toBe("b-better");
    const loss = compareRuns({ a: side("A", [0.31, 0.3, 0.32, 0.305, 0.315], seeds), b: side("B", [0.4, 0.41, 0.39, 0.405, 0.395], seeds), metric: { name: "loss", direction: "lower" }, sameSplit: true });
    expect(loss.verdict).toBe("a-better");
  });

  it("says there is no reliable difference when the intervals include none, and says what that does not mean and how many seeds would settle it", () => {
    const c = compareRuns({ a: side("A", [0.91, 0.9, 0.92, 0.905, 0.915]), b: side("B", [0.908, 0.903, 0.914, 0.9, 0.918]) , metric: ACC });
    expect(c.verdict).toBe("no-reliable-difference");
    expect(c.text).toContain("could not be told apart from the variation between runs. That does not mean the two are the same");
    expect(c.seedsNeeded).toBeGreaterThan(5);
    expect(c.text).toContain("seeds per model would be needed to detect a 0.5 points difference");
  });

  it("needs both analyses to agree when both can be run", () => {
    const random = mulberry32(7);
    const n = 2000;
    const actual = Array.from({ length: n }, () => (random() < 0.5 ? 1 : 0));
    // B is A with 2% of its answers flipped at random
    const a = actual.map((v) => (random() < 0.9 ? v : 1 - v));
    const b = a.map((v) => (random() < 0.02 ? 1 - v : v));
    const rows: RowAnswers = { task: "classification", actual, a, b };
    const seedsA = [1, 2, 3, 4, 5];
    const agreed = compareRuns({ a: side("A", [0.9, 0.902, 0.898, 0.901, 0.899], seedsA), b: side("B", [0.88, 0.882, 0.878, 0.881, 0.879], seedsA), metric: ACC, sameSplit: true, rows });
    expect(agreed.acrossSeeds).not.toBeNull();
    expect(agreed.onRows).not.toBeNull();
    expect(agreed.verdict).toBe("a-better");
    expect(agreed.onRows!.interval.low).toBeGreaterThan(0);
    expect(agreed.onRows!.discordant!.aOnly).toBeGreaterThan(agreed.onRows!.discordant!.bOnly);
    // seeds say A is better, but on these rows the two are the same: not "better"
    const same = compareRuns({ a: side("A", [0.9, 0.902, 0.898, 0.901, 0.899], seedsA), b: side("B", [0.88, 0.882, 0.878, 0.881, 0.879], seedsA), metric: ACC, sameSplit: true, rows: { task: "classification", actual, a, b: a } });
    expect(same.onRows!.interval.difference).toBe(0);
    expect(same.verdict).toBe("no-reliable-difference");
  });

  it("pairs runs by seed only when the seeds and the split are the same, and otherwise does not", () => {
    const a = side("A", [0.9, 0.91, 0.92], [1, 2, 3]);
    expect(acrossSeeds(a, side("B", [0.89, 0.9, 0.91], [1, 2, 3]), true).result!.test).toBe("paired-t");
    expect(acrossSeeds(a, side("B", [0.89, 0.9, 0.91], [1, 2, 3]), false).result!.test).toBe("welch");
    expect(acrossSeeds(a, side("B", [0.89, 0.9, 0.91], [4, 5, 6]), true).result!.test).toBe("welch");
  });

  it("refuses an analysis it cannot do, and says why; and says '1 run' for a single run", () => {
    const c = compareRuns({ a: side("A", [0.9]), b: side("B", [0.8]), metric: ACC });
    expect(c.acrossSeeds).toBeNull();
    expect(c.verdict).toBe("no-reliable-difference");
    expect(c.notes.join(" ")).toContain("each side needs at least 2 runs");
    expect(c.text).toContain("Nothing could be compared.");
    expect(c.text).toContain("1 run on a side");
  });

  it("works a regression's rows with Wilcoxon and the bootstrap of the error", () => {
    const random = mulberry32(3);
    const actual = Array.from({ length: 400 }, () => gauss(random) * 3);
    const a = actual.map((v) => v + gauss(random) * 0.5);
    const b = actual.map((v) => v + gauss(random) * 1.5);
    const r = onSameRows({ task: "regression", actual, a, b }, "rmse").result!;
    expect(r.test).toBe("wilcoxon");
    expect(r.interval.difference).toBeLessThan(0); // A has the smaller error
    expect(r.interval.high).toBeLessThan(0);
    expect(r.p).toBeLessThan(0.001);
  });

  it("is reproducible: the same rows give the same interval", () => {
    const rows: RowAnswers = { task: "classification", actual: Array.from({ length: 200 }, (_, i) => i % 2), a: Array.from({ length: 200 }, (_, i) => (i % 7 === 0 ? 1 - (i % 2) : i % 2)), b: Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? 1 - (i % 2) : i % 2)) };
    expect(onSameRows(rows, "accuracy").result!.interval).toEqual(onSameRows(rows, "accuracy").result!.interval);
  });

  it("adjusts p-values across several comparisons made together (Holm), and leaves a single one alone", () => {
    const seeds = [1, 2, 3, 4, 5];
    const one = compareRuns({ a: side("A", [0.912, 0.905, 0.918, 0.909, 0.915], seeds), b: side("B", [0.901, 0.898, 0.907, 0.9, 0.904], seeds), metric: ACC, sameSplit: true });
    const two = compareRuns({ a: side("A", [0.91, 0.9, 0.92, 0.905, 0.915], seeds), b: side("C", [0.908, 0.903, 0.914, 0.9, 0.918], seeds), metric: ACC, sameSplit: true, comparisons: 2 });
    const { acrossSeeds: adjusted } = adjustAcross([one, two]);
    expect(adjusted[0]!).toBeGreaterThanOrEqual(one.acrossSeeds!.p);
    expect(adjusted[1]!).toBeGreaterThanOrEqual(two.acrossSeeds!.p);
    expect(adjusted[0]!).toBeCloseTo(Math.min(1, 2 * one.acrossSeeds!.p), 10); // the smaller p is multiplied by the family size
    expect(two.text).toContain("2 comparisons are made together");
  });
});

describe("calibration", () => {
  /** A model's metric on `n` seeds, around a mean. */
  const runs = (random: () => number, mean: number, n: number, spread = 0.004) => Array.from({ length: n }, () => mean + gauss(random) * spread);
  const answers = (random: () => number, actual: number[], accuracy: number) => actual.map((v) => (random() < accuracy ? v : 1 - v));
  const flipped = (random: () => number, given: number[], share: number) => given.map((v) => (random() < share ? 1 - v : v));

  it("says there is no reliable difference for two models that are the same, in at least 95% of 200 repeated comparisons", { timeout: 120000 }, () => {
    const random = mulberry32(2026);
    let fooled = 0;
    const repetitions = 200;
    for (let i = 0; i < repetitions; i++) {
      const actual = Array.from({ length: 600 }, () => (random() < 0.5 ? 1 : 0));
      const c = compareRuns({ a: side("A", runs(random, 0.9, 5)), b: side("B", runs(random, 0.9, 5)), metric: ACC, resamples: 300, rows: { task: "classification", actual, a: answers(random, actual, 0.9), b: answers(random, actual, 0.9) } });
      if (c.verdict !== "no-reliable-difference") fooled++;
    }
    expect(1 - fooled / repetitions).toBeGreaterThanOrEqual(0.95);
  });

  it("finds a planted difference (B is A with 2% of its answers flipped, on 2,000 rows, five seeds a side) nearly every time", { timeout: 120000 }, () => {
    const random = mulberry32(99);
    let found = 0;
    const repetitions = 40;
    for (let i = 0; i < repetitions; i++) {
      const actual = Array.from({ length: 2000 }, () => (random() < 0.5 ? 1 : 0));
      const a = answers(random, actual, 0.92);
      const c = compareRuns({ a: side("A", runs(random, 0.92, 5)), b: side("B", runs(random, 0.903, 5)), metric: ACC, resamples: 300, rows: { task: "classification", actual, a, b: flipped(random, a, 0.02) } });
      if (c.verdict === "a-better") found++;
    }
    expect(found / repetitions).toBeGreaterThanOrEqual(0.9);
  });
});
