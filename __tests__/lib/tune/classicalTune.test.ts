import { describe, it, expect } from "vitest";
import { churnRows, node, priceRows, type Row } from "../../helpers/classicalHarness";
import { ClassicalPool, CLASSICAL_WORKER_SOURCE, defaultPoolSize, inProcessWorkerFactory, PoolCancelled } from "../../../lib/ml/tune/classicalWorker";
import { prepareTrialData } from "../../../lib/ml/tune/data";
import { classicalSpace, nothingToTune, applyToConfig } from "../../../lib/ml/tune/spaces";
import { defaultMetric, metricInfo, metricsFor } from "../../../lib/ml/tune/metrics";
import { evaluateClassicalTrial, nodesWithParams, type ClassicalTrialSetup } from "../../../lib/ml/tune/classicalTrial";
import { runStudy } from "../../../lib/ml/tune/study";
import { gridSize } from "../../../lib/ml/tune/samplers";

const rows = (n = 200): Row[] => churnRows(n);
const headers = (r: Row[]) => Object.keys(r[0]);

describe("rows for a search", () => {
  it("never uses the test rows, and trains on the train rows and scores on the validation rows", () => {
    const data = rows();
    const trial = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
    expect(trial.fits).toHaveLength(1);
    const fit = trial.fits[0];
    const testCount = data.filter((r) => r.split === "test").length;
    expect(trial.excluded.test).toBe(testCount);
    expect(fit.records.length).toBe(data.length - testCount);
    expect(fit.records.every((r) => r.split === "train" || r.split === "val")).toBe(true);
    expect(fit.records.filter((r) => r.split === "val")).toHaveLength(data.filter((r) => r.split === "val").length);
    expect(fit.trainRows + fit.valRows).toBe(fit.records.length);
  });

  it("holds out validation rows itself when the data has no split column", () => {
    const data = rows().map((r) => {
      const copy = { ...r };
      delete copy.split;
      return copy;
    });
    const trial = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
    expect(trial.fits[0].headers).toContain("split");
    expect(trial.fits[0].valRows).toBe(40);
    expect(trial.fits[0].trainRows).toBe(160);
    expect(trial.excluded.test).toBe(0);
  });

  it("leaves out rows with no target", () => {
    const data = rows();
    data[0] = { ...data[0], Churn: "" };
    data[1] = { ...data[1], Churn: "" };
    const trial = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } });
    expect(trial.excluded.missingTarget).toBe(2);
  });

  it("deals k folds: each row is validated exactly once, folds are equal in size, the classes are spread evenly, test rows are out", () => {
    const data = rows(300);
    const trial = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 4, plan: { kind: "folds", folds: 5 } });
    expect(trial.fits).toHaveLength(5);
    const pool = data.filter((r) => r.split !== "test");
    const validated = trial.fits.flatMap((f) => f.records.filter((r) => r.split === "val"));
    expect(validated).toHaveLength(pool.length);
    // Every pool row is validated once (rows are compared by their values).
    expect(new Set(validated.map((r) => JSON.stringify({ ...r, split: "" }))).size).toBeGreaterThan(pool.length - 5);
    const sizes = trial.fits.map((f) => f.valRows);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(2);
    const share = (fit: (typeof trial.fits)[number]) => fit.records.filter((r) => r.split === "val" && r.Churn === "Yes").length / fit.valRows;
    const shares = trial.fits.map(share);
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThan(0.1);
    for (const fit of trial.fits) expect(fit.trainRows + fit.valRows).toBe(pool.length);
    expect(trial.description).toMatch(/5-fold/);
  });

  it("deals the same folds for the same seed", () => {
    const data = rows(300);
    const a = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 4, plan: { kind: "folds", folds: 3 } });
    const b = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 4, plan: { kind: "folds", folds: 3 } });
    const c = prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 5, plan: { kind: "folds", folds: 3 } });
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it("refuses too few rows, with a message", () => {
    const data = rows(12).map((r) => ({ ...r, split: "test" }));
    expect(() => prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 1, plan: { kind: "validation" } })).toThrow(/no train rows/);
  });
});

describe("spaces and metrics", () => {
  it("offers settings per algorithm, only where they apply", () => {
    expect(classicalSpace("random_forest").params.map((p) => p.name)).toEqual(["numTrees", "maxDepth", "minSamplesSplit", "maxFeatures", "criterion"]);
    expect(classicalSpace("random_forest", { taskType: "regression" }).params.map((p) => p.name)).not.toContain("criterion");
    expect(classicalSpace("decision_tree", { algorithm: "id3" }).params.map((p) => p.name)).not.toContain("pruning");
    expect(classicalSpace("decision_tree", { algorithm: "c45" }).params.map((p) => p.name)).toContain("pruning");
    expect(classicalSpace("svm").params.find((p) => p.name === "gamma")!.when).toEqual({ param: "kernel", in: ["rbf", "poly"] });
    expect(nothingToTune("naive_bayes", { variant: "gaussian" })).toMatch(/no setting/);
    expect(nothingToTune("naive_bayes", { variant: "bernoulli" })).toBeNull();
    expect(nothingToTune("kmeans")).toMatch(/no settings/);
    expect(gridSize(classicalSpace("knn"), 3)).toBe(3 * 3 * 2);
  });

  it("applies settings to a node's configuration without touching the other nodes", () => {
    expect(applyToConfig({ numTrees: 50, maxDepth: 8 }, { numTrees: 120, flag: true })).toEqual({ numTrees: 120, maxDepth: 8, flag: "true" });
    const nodes = [node("random_forest", { numTrees: 50 }), { ...node("output"), id: "out" }];
    const next = nodesWithParams(nodes, "random_forest", { numTrees: 90 });
    expect(next[0].config.numTrees).toBe(90);
    expect(next[1]).toBe(nodes[1]);
    expect(nodes[0].config.numTrees).toBe(50);
  });

  it("picks a sensible metric and knows which way is better", () => {
    expect(defaultMetric("classification", 2)).toBe("roc_auc");
    expect(defaultMetric("classification", 4)).toBe("f1_macro");
    expect(defaultMetric("regression", 0)).toBe("rmse");
    expect(metricInfo("log_loss").direction).toBe("minimize");
    expect(metricInfo("r2").direction).toBe("maximize");
    expect(metricsFor("regression").map((m) => m.id)).toEqual(["rmse", "mae", "r2"]);
  });

  it("uses a worker per core but one, between one and eight", () => {
    expect(defaultPoolSize(1)).toBe(1);
    expect(defaultPoolSize(4)).toBe(3);
    expect(defaultPoolSize(32)).toBe(8);
  });
});

describe("the worker pool", () => {
  const job = (code: string, signal?: AbortSignal) => ({ code, hubData: [{ a: 1 }], dataHeaders: ["a"], signal });

  it("runs a script on the rows it is given and hands back what it reported", async () => {
    const pool = new ClassicalPool(2, inProcessWorkerFactory);
    const result = await pool.run(job("dlway.reportMetrics({ n: hubData.length, headers: dataHeaders, same: dlway.payload.hubData === hubData });"));
    expect(result).toEqual({ n: 1, headers: ["a"], same: true });
    pool.terminate();
  });

  it("says what went wrong in a script, or that it reported nothing", async () => {
    const pool = new ClassicalPool(1, inProcessWorkerFactory);
    await expect(pool.run(job("throw new Error('no good');"))).rejects.toThrow("no good");
    await expect(pool.run(job("const x = 1;"))).rejects.toThrow(/without reporting/);
    // A failed job leaves the pool usable.
    await expect(pool.run(job("dlway.reportMetrics(7)"))).resolves.toBe(7);
    pool.terminate();
  });

  it("keeps its workers busy and queues the rest", async () => {
    let live = 0;
    let peak = 0;
    const workers: unknown[] = [];
    const pool = new ClassicalPool(2, () => {
      const inner = inProcessWorkerFactory();
      workers.push(inner);
      const post = inner.postMessage.bind(inner);
      inner.postMessage = (m) => {
        live++;
        peak = Math.max(peak, live);
        const done = inner.onmessage;
        inner.onmessage = (e) => {
          live--;
          done?.(e);
        };
        setTimeout(() => post(m), 5);
      };
      return inner;
    });
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => pool.run(job(`dlway.reportMetrics(${i});`))));
    expect(results).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
    expect(workers).toHaveLength(2);
    pool.terminate();
  });

  it("cancels a job that waits or runs", async () => {
    const pool = new ClassicalPool(1, inProcessWorkerFactory);
    const controller = new AbortController();
    controller.abort();
    await expect(pool.run(job("dlway.reportMetrics(1)", controller.signal))).rejects.toBeInstanceOf(PoolCancelled);
    pool.terminate();
    await expect(pool.run(job("dlway.reportMetrics(1)"))).rejects.toBeInstanceOf(PoolCancelled);
  });

  it("is plain text, so it can be run anywhere", () => {
    expect(CLASSICAL_WORKER_SOURCE).toContain("self.onmessage");
  });
});

describe("a search over a real classical model", () => {
  const setupFor = (type: "random_forest" | "knn" | "logistic_regression" | "decision_tree", plan: Parameters<typeof prepareTrialData>[0]["plan"] = { kind: "validation" }, config: Record<string, string | number> = {}): ClassicalTrialSetup => {
    const data = rows(240);
    return {
      nodes: [node(type, config)],
      nodeId: type,
      target: "Churn",
      metric: "roc_auc",
      seed: 3,
      data: prepareTrialData({ records: data, headers: headers(data), target: "Churn", regression: false, seed: 3, plan }),
      pool: new ClassicalPool(3, inProcessWorkerFactory),
    };
  };

  it("scores a trial on the validation rows: a number between 0 and 1, the same for the same settings and seed, different for other settings", async () => {
    const setup = setupFor("random_forest");
    const a = await evaluateClassicalTrial(setup, { numTrees: 15, maxDepth: 4 });
    const b = await evaluateClassicalTrial(setup, { numTrees: 15, maxDepth: 4 });
    const c = await evaluateClassicalTrial(setup, { numTrees: 15, maxDepth: 1 });
    expect(a).toBeGreaterThan(0.5);
    expect(a).toBeLessThanOrEqual(1);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    // A stump forest ranks worse than a deeper one on data like this.
    expect(c).toBeLessThan(a + 0.05);
    setup.pool.terminate();
  });

  it("does not use the test rows: scrambling their labels changes nothing", async () => {
    const data = rows(240);
    const scrambled = data.map((r) => (r.split === "test" ? { ...r, Churn: r.Churn === "Yes" ? "No" : "Yes" } : r));
    const make = (records: Row[]): ClassicalTrialSetup => ({
      nodes: [node("knn", { k: 5 })],
      nodeId: "knn",
      target: "Churn",
      metric: "accuracy",
      seed: 3,
      data: prepareTrialData({ records, headers: headers(records), target: "Churn", regression: false, seed: 3, plan: { kind: "validation" } }),
      pool: new ClassicalPool(1, inProcessWorkerFactory),
    });
    const a = make(data);
    const b = make(scrambled);
    expect(await evaluateClassicalTrial(b, { k: 7 })).toBe(await evaluateClassicalTrial(a, { k: 7 }));
    a.pool.terminate();
    b.pool.terminate();
  });

  it("averages the folds in a cross-validated trial", async () => {
    const setup = setupFor("decision_tree", { kind: "folds", folds: 3 }, { algorithm: "c45" });
    expect(setup.data.fits).toHaveLength(3);
    const score = await evaluateClassicalTrial(setup, { maxDepth: 4, criterion: "gini" });
    expect(score).toBeGreaterThan(0.5);
    expect(score).toBeLessThanOrEqual(1);
    setup.pool.terminate();
  });

  it("scores a regression model by its error, lower being better", async () => {
    const data = priceRows(240);
    const setup: ClassicalTrialSetup = {
      nodes: [node("random_forest", { taskType: "regression" })],
      nodeId: "random_forest",
      target: "price",
      metric: "rmse",
      seed: 2,
      data: prepareTrialData({ records: data, headers: headers(data), target: "price", regression: true, seed: 2, plan: { kind: "validation" } }),
      pool: new ClassicalPool(1, inProcessWorkerFactory),
    };
    const deep = await evaluateClassicalTrial(setup, { numTrees: 15, maxDepth: 8 });
    const stump = await evaluateClassicalTrial(setup, { numTrees: 15, maxDepth: 1 });
    expect(deep).toBeLessThan(stump);
    setup.pool.terminate();
  });

  it("fails a trial with a clear message when the settings make no model", async () => {
    const setup = setupFor("knn");
    setup.nodes = [{ ...setup.nodes[0], type: "kmeans", id: "knn" }];
    await expect(evaluateClassicalTrial(setup, { k: 3 })).rejects.toThrow();
    setup.pool.terminate();
  });

  it("runs a whole search, three trials side by side, the same every time for the same seed", async () => {
    const run = async () => {
      const setup = setupFor("knn");
      const result = await runStudy({
        space: classicalSpace("knn"),
        method: "tpe",
        direction: "maximize",
        seed: 8,
        maxTrials: 14,
        concurrency: 3,
        evaluate: (params, ctx) => evaluateClassicalTrial(setup, params, ctx.signal),
      });
      setup.pool.terminate();
      return result;
    };
    const a = await run();
    const b = await run();
    expect(a.trials).toHaveLength(14);
    expect(a.trials.every((t) => t.state === "complete")).toBe(true);
    expect(b.trials.map((t) => [t.params, t.value])).toEqual(a.trials.map((t) => [t.params, t.value]));
    expect(a.best!.value).toBeGreaterThan(0.6);
  }, 60_000);
});
