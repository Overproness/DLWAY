import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { churnRows, node, type Row } from "../../helpers/classicalHarness";
import { inProcessWorkerFactory } from "../../../lib/ml/tune/classicalWorker";
import { shouldPruneHalving } from "../../../lib/ml/tune/pruner";
import { runStudy, type TrialContext } from "../../../lib/ml/tune/study";
import { overfittingWarning, prepareTestFit, prepareTrialData, smallestClassInValidation, thinFit } from "../../../lib/ml/tune/data";
import { fidelityRungs } from "../../../lib/ml/tune/classicalTrial";
import { runClassicalTune } from "../../../lib/ml/tune/run";
import type { Params, SearchSpace, Trial } from "../../../lib/ml/tune/types";

const trial = (number: number, intermediate: number[], state: Trial["state"] = "complete"): Trial => ({ number, params: {}, value: intermediate[intermediate.length - 1] ?? null, state, intermediate, durationMs: 1 });

describe("successive halving", () => {
  it("only judges a trial at its rungs: after the 1st, 3rd, 9th report, and leaves it alone between them", () => {
    const finished = Array.from({ length: 6 }, (_, i) => trial(i, Array.from({ length: 12 }, () => 0.9)));
    const behind = (step: number) => shouldPruneHalving(step, 0.1, finished, { direction: "maximize" });
    expect(behind(0)).toBe(true); // the 1st report
    expect(behind(1)).toBe(false);
    expect(behind(2)).toBe(true); // the 3rd
    expect(behind(3)).toBe(false);
    expect(behind(8)).toBe(true); // the 9th
    expect(behind(9)).toBe(false);
  });

  it("with every report a rung, judges at every report", () => {
    const finished = Array.from({ length: 6 }, (_, i) => trial(i, [0.9, 0.9, 0.9]));
    for (const step of [0, 1, 2]) expect(shouldPruneHalving(step, 0.1, finished, { direction: "maximize", rungs: "every" })).toBe(true);
  });

  it("lets the best third through, whichever way is better", () => {
    // Nine finished trials at 0.1 ... 0.9: with this one, ten reached the rung, and a third of ten, rounded up, is four.
    const finished = Array.from({ length: 9 }, (_, i) => trial(i, [(i + 1) / 10]));
    const stops = (value: number, direction: "maximize" | "minimize") => shouldPruneHalving(0, value, finished, { direction, rungs: "every" });
    expect(stops(0.95, "maximize")).toBe(false); // best of all
    expect(stops(0.65, "maximize")).toBe(false); // fourth best: kept
    expect(stops(0.55, "maximize")).toBe(true); // fifth best: stopped
    expect(stops(0.05, "minimize")).toBe(false);
    expect(stops(0.45, "minimize")).toBe(true);
  });

  it("waits for enough trials to have reached the rung, and counts only those that did", () => {
    expect(shouldPruneHalving(0, 0.1, [trial(0, [0.9]), trial(1, [0.9])], { direction: "maximize", rungs: "every" })).toBe(false);
    const some = [trial(0, [0.9]), trial(1, [0.9]), trial(2, [0.9]), trial(3, [], "failed")];
    expect(shouldPruneHalving(0, 0.1, some, { direction: "maximize", rungs: "every" })).toBe(true);
    // A trial that never reported that far has nothing to say at this rung.
    expect(shouldPruneHalving(2, 0.1, [trial(0, [0.9]), trial(1, [0.9]), trial(2, [0.9])], { direction: "maximize", rungs: "every" })).toBe(false);
  });

  it("is the rule a study uses when it is asked to: a trial behind at a rung is stopped and keeps its last score", async () => {
    const space: SearchSpace = { params: [{ kind: "int", name: "x", min: 0, max: 100 }] };
    const result = await runStudy({
      space,
      method: "random",
      direction: "maximize",
      seed: 3,
      maxTrials: 24,
      prune: true,
      pruner: "halving",
      rungs: "every",
      concurrency: 1,
      evaluate: async (params: Params, ctx: TrialContext) => {
        const x = Number(params.x) / 100;
        let last = 0;
        for (let step = 0; step < 3; step++) {
          last = x * (step + 1);
          if (ctx.report(step, last)) return { value: last, pruned: true };
        }
        return last;
      },
    });
    const pruned = result.trials.filter((t) => t.state === "pruned");
    expect(pruned.length).toBeGreaterThan(0);
    for (const t of pruned) expect(t.value).toBe(t.intermediate[t.intermediate.length - 1]);
    expect(result.best!.state).toBe("complete");
  });
});

const rows = (n = 240): Row[] => churnRows(n);
const headers = (r: Row[]) => Object.keys(r[0]);

describe("trying a trial on part of the rows first", () => {
  const data = rows();
  const trialData = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
  const fit = trialData.fits[0];

  it("keeps every validation row and a share of the train rows, each class keeping its share, in the original order", () => {
    const third = thinFit(fit, 1 / 3, "Churn", 7, false);
    expect(third.valRows).toBe(fit.valRows);
    expect(third.records.slice(third.trainRows)).toEqual(fit.records.slice(fit.trainRows));
    expect(third.trainRows).toBeGreaterThan(fit.trainRows / 3 - 3);
    expect(third.trainRows).toBeLessThan(fit.trainRows / 3 + 3);
    const share = (rows: Record<string, unknown>[], value: string) => rows.filter((r) => r.Churn === value).length / rows.length;
    const kept = third.records.slice(0, third.trainRows);
    expect(Math.abs(share(kept, "Yes") - share(fit.records.slice(0, fit.trainRows), "Yes"))).toBeLessThan(0.05);
    // The rows kept stay in the order they were in.
    const positions = kept.map((r) => fit.records.indexOf(r));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("is the same rows for the same seed, other rows for another, and the whole fit for a share of 1", () => {
    expect(thinFit(fit, 0.2, "Churn", 4, false)).toEqual(thinFit(fit, 0.2, "Churn", 4, false));
    expect(thinFit(fit, 0.2, "Churn", 5, false)).not.toEqual(thinFit(fit, 0.2, "Churn", 4, false));
    expect(thinFit(fit, 1, "Churn", 4, false)).toBe(fit);
  });

  it("offers the shares only where there are enough rows for one to mean anything", () => {
    expect(fidelityRungs({ fits: [{ trainRows: 1000 }] })).toEqual([1 / 9, 1 / 3]);
    expect(fidelityRungs({ fits: [{ trainRows: 100 }] })).toEqual([1 / 3]);
    expect(fidelityRungs({ fits: [{ trainRows: 40 }] })).toEqual([]);
    expect(fidelityRungs({ fits: [{ trainRows: 1000 }, { trainRows: 90 }] })).toEqual([1 / 3]);
    expect(fidelityRungs({ fits: [{ trainRows: 1000 }, { trainRows: 50 }] })).toEqual([]);
  });
});

describe("folds that keep a group together", () => {
  const groupRows = (): Row[] =>
    Array.from({ length: 300 }, (_, i) => ({ customer: `c${i % 50}`, x: i, Churn: i % 3 === 0 ? "Yes" : "No", split: i % 5 === 0 ? "val" : "train" }));

  it("puts every row of one group in the same fold, so no group is scored on after it was trained on", () => {
    const data = groupRows();
    const trialData = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 2, plan: { kind: "folds", folds: 5 }, groupColumn: "customer" });
    expect(trialData.fits).toHaveLength(5);
    const validatedIn = new Map<string, Set<number>>();
    trialData.fits.forEach((fit, f) => {
      for (const row of fit.records.slice(fit.trainRows)) validatedIn.set(String(row.customer), (validatedIn.get(String(row.customer)) ?? new Set()).add(f));
      const trained = new Set(fit.records.slice(0, fit.trainRows).map((r) => String(r.customer)));
      const scored = new Set(fit.records.slice(fit.trainRows).map((r) => String(r.customer)));
      for (const customer of scored) expect(trained.has(customer), `${customer} is in both`).toBe(false);
    });
    for (const folds of validatedIn.values()) expect(folds.size).toBe(1);
    expect(validatedIn.size).toBe(50);
    const sizes = trialData.fits.map((f) => f.valRows);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(12);
    expect(trialData.description).toMatch(/kept together/);
  });

  it("deals the same folds for the same seed, and says when there are too few groups", () => {
    const data = groupRows();
    const make = (seed: number) => prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed, plan: { kind: "folds", folds: 4 }, groupColumn: "customer" });
    expect(make(3)).toEqual(make(3));
    expect(make(3)).not.toEqual(make(4));
    const few = data.map((r, i) => ({ ...r, customer: `c${i % 3}` }));
    expect(() => prepareTrialData({ records: few, headers: headers(few), target: "Churn", regression: false, seed: 1, plan: { kind: "folds", folds: 5 }, groupColumn: "customer" })).toThrow(/only 3 different values of customer/);
  });

  it("ignores a group column the data does not have, and a validation plan", () => {
    const data = groupRows();
    const withMissing = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 2, plan: { kind: "folds", folds: 3 }, groupColumn: "nope" });
    expect(withMissing.description).not.toMatch(/together/);
    const validation = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 2, plan: { kind: "validation" }, groupColumn: "customer" });
    expect(validation.fits).toHaveLength(1);
  });
});

describe("the test rows", () => {
  it("are in a fit of their own, labelled, and never in the trials' fits", () => {
    const data = rows();
    const testFit = prepareTestFit({ records: data, headers: headers(data), target: "Churn", regression: false })!;
    const tests = data.filter((r) => r.split === "test").length;
    expect(testFit.testRows).toBe(tests);
    expect(testFit.records.filter((r) => r.split === "test")).toHaveLength(tests);
    expect(testFit.trainRows).toBe(data.filter((r) => r.split === "train").length);
    const trialData = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
    expect(trialData.fits[0].records.some((r) => r.split === "test")).toBe(false);
  });

  it("are nothing when the data has none, or no train rows", () => {
    const data = rows().map((r) => ({ ...r, split: r.split === "test" ? "val" : r.split }));
    expect(prepareTestFit({ records: data, headers: headers(data), target: "Churn", regression: false })).toBeNull();
  });

  it("a search with far more trials than the rarest class has validation rows is warned", () => {
    expect(overfittingWarning(50, 10)).toMatch(/50 trials .* rarest class has only 10/);
    expect(overfittingWarning(20, 10)).toBeNull();
    expect(overfittingWarning(21, 10)).not.toBeNull();
    expect(overfittingWarning(500, null)).toBeNull();
    const data = rows();
    const trialData = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
    const small = smallestClassInValidation(trialData, "Churn")!;
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThanOrEqual(trialData.fits[0].valRows / 2);
  });
});

describe("a search from start to finish", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());
  const data = churnRows(240);
  const dataset = { name: "churn", headers: Object.keys(data[0]), records: data as Row[] };

  it("scores the best settings once on the test rows, beside the validation score", async () => {
    const study = await runClassicalTune({ projectId: "p", nodes: [node("knn", { k: 5 })], target: "Churn", dataset, method: "random", metric: "roc_auc", maxTrials: 4, plan: { kind: "validation" }, seed: 5, concurrency: 2, workerFactory: inProcessWorkerFactory, keep: false });
    expect(study.testScore).toBeDefined();
    expect(study.testScore!.rows).toBe(data.filter((r) => r.split === "test").length);
    expect(study.testScore!.value).toBeGreaterThan(0.4);
    expect(study.testScore!.value).toBeLessThanOrEqual(1);
    expect(study.testScore!.params).toEqual(study.best!.params);
    expect(study.testNote).toBeUndefined();
  }, 90_000);

  it("says why there is no test score when the data has no test rows", async () => {
    const noTest = data.map((r) => ({ ...r, split: r.split === "test" ? "val" : r.split })) as Row[];
    const study = await runClassicalTune({ projectId: "p", nodes: [node("knn", { k: 5 })], target: "Churn", dataset: { ...dataset, records: noTest }, method: "random", metric: "roc_auc", maxTrials: 3, plan: { kind: "validation" }, seed: 5, concurrency: 2, workerFactory: inProcessWorkerFactory, keep: false });
    expect(study.testScore).toBeUndefined();
    expect(study.testNote).toMatch(/no test rows/);
  }, 90_000);

  it("stops a trial early on a third of the rows when asked, reporting its scores at each step", async () => {
    const study = await runClassicalTune({ projectId: "p", nodes: [node("knn", { k: 5 })], target: "Churn", dataset, method: "random", metric: "roc_auc", maxTrials: 10, plan: { kind: "validation" }, seed: 5, concurrency: 1, workerFactory: inProcessWorkerFactory, keep: false, stopEarly: "halving" });
    expect(study.trials).toHaveLength(10);
    const reported = study.trials.filter((t) => t.state !== "failed");
    expect(reported.length).toBeGreaterThan(0);
    // 160 train rows leave a third (53) as the only rung with 20 rows or more; the finished trials report that and then the whole.
    for (const t of reported.filter((x) => x.state === "complete")) expect(t.intermediate).toHaveLength(2);
    for (const t of reported.filter((x) => x.state === "pruned")) expect(t.intermediate).toHaveLength(1);
    expect(study.best?.value).toBeGreaterThan(0.4);
  }, 120_000);
});
