// The run index and what is done with it: rows read from the records, annotations kept on them, the filter line, groups of repeated runs with their intervals, and the diff of two runs.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyQuery, parseQuery, varyingParams } from "../../lib/experiments/query";
import { diffGraphs, diffLines, diffMetrics, diffParams, diffRuntime } from "../../lib/experiments/diff";
import { groupStat, groupsOf, isUnitMetric, meanCurve, metricOfGroup, seedsFor } from "../../lib/experiments/groups";
import { flattenParams, rowFromResearchRun, type RunRow } from "../../lib/experiments/index";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { runSchema } from "../../lib/research/schemas";

const row = (extra: Partial<RunRow> = {}): RunRow => ({
  id: "r", kind: "builder", name: "net", status: "completed", startedAt: 0, finishedAt: 1, durationMs: 1, design: { id: "mg", name: "Simple CNN" }, data: { datasetId: "ds", name: "iris", versionId: "v", versionNumber: 3 },
  params: { epochs: 10, batchSize: 32 }, metrics: { accuracy: 0.9, valAccuracy: 0.88, loss: 0.3 }, history: [], seed: 1, group: null, tags: [], note: "", starred: false, runtime: null, verified: null, verifies: null, ...extra,
});

describe("flattening", () => {
  it("keeps the settings that are values, and the layers' fields under the layer's name, and leaves the rest out", () => {
    const params = flattenParams({ epochs: 10, batchSize: 32, modelName: "x", startFrom: null, integrity: { score: 1 }, shuffle: true }, [
      { id: "i", type: "input", config: { shape: "4" } },
      { id: "d1", type: "dense", config: { units: 8, activation: "relu", kernelInitializer: "glorotUniform" } },
      { id: "d2", type: "dense", config: { units: 3 } },
    ]);
    expect(params).toEqual({ epochs: 10, batchSize: 32, shuffle: true, "layers.dense 1.units": 8, "layers.dense 1.activation": "relu", "layers.dense 2.units": 3 });
  });
});

describe("the filter line", () => {
  const rows = [
    row({ id: "a", name: "baseline-cnn", tags: ["baseline"], starred: true, metrics: { accuracy: 0.95 } }),
    row({ id: "b", name: "wide-cnn", tags: ["wide"], kind: "research", status: "failed", metrics: { accuracy: 0.8 }, data: { datasetId: "d", name: "mnist", versionId: "v", versionNumber: 5 } }),
    row({ id: "c", name: "tiny", group: "g1", seed: 3, params: { epochs: 3 } }),
  ];
  const ids = (q: string) => applyQuery(rows, q).map((r) => r.id);
  it("reads words, keys, quotes and comparisons", () => {
    expect(parseQuery('tag:baseline design:"Simple CNN" accuracy>=0.9 cnn')).toEqual([
      { key: "tag", op: ":", value: "baseline" }, { key: "design", op: ":", value: "Simple CNN" }, { key: "accuracy", op: ">=", value: "0.9" }, { key: "name", op: ":", value: "cnn" },
    ]);
  });
  it("matches every term: a tag, a kind, a status, a data version, a metric bound, the stars, a word", () => {
    expect(ids("tag:baseline")).toEqual(["a"]);
    expect(ids("kind:research")).toEqual(["b"]);
    expect(ids("status:failed")).toEqual(["b"]);
    expect(ids("data:v5")).toEqual(["b"]);
    expect(ids("data:iris")).toEqual(["a", "c"]);
    expect(ids("accuracy>0.9")).toEqual(["a"]);
    expect(ids("accuracy>=0.9")).toEqual(["a", "c"]);
    expect(ids("accuracy<0.9")).toEqual(["b"]);
    expect(ids("starred")).toEqual(["a"]);
    expect(ids("cnn accuracy>0.9")).toEqual(["a"]);
    expect(ids("epochs<5")).toEqual(["c"]);
    expect(ids("")).toEqual(["a", "b", "c"]);
    expect(ids("nothing-matches")).toEqual([]);
  });
  it("ranks the settings that vary between runs first, and leaves out those that do not", () => {
    expect(varyingParams([row({ params: { epochs: 10, batchSize: 32, lr: 0.1 } }), row({ params: { epochs: 20, batchSize: 32, lr: 0.01 } }), row({ params: { epochs: 30, batchSize: 32, lr: 0.01 } })])).toEqual(["epochs", "lr"]);
  });
});

describe("groups of repeated runs", () => {
  it("gives the mean and its 95% interval as a hand calculation does, and says so for one or two runs", () => {
    const stat = groupStat([0.91, 0.9, 0.92])!;
    expect(stat.mean).toBeCloseTo(0.91, 12);
    expect(stat.std).toBeCloseTo(0.01, 12);
    // t(0.975, 2) = 4.30265
    expect(stat.high! - stat.mean).toBeCloseTo((4.302653 * 0.01) / Math.sqrt(3), 5);
    expect(stat.caution).toBeNull();
    expect(groupStat([0.9])).toMatchObject({ n: 1, low: null, high: null, caution: "1 run: no interval" });
    // an accuracy cannot be above 1: two runs a point apart have a wide interval, which is cut at the bounds when it is a unit figure
    const wide = groupStat([0.9667, 1], { unit: true })!;
    expect(wide.high).toBe(1);
    expect(wide.low).toBeGreaterThan(0);
    expect(groupStat([0.9667, 1])!.high).toBeGreaterThan(1);
    expect(groupStat([0.1, 0.0], { unit: true })!.low).toBe(0);
    expect(["accuracy", "valAccuracy", "rocAuc", "f1", "precision", "recall"].every(isUnitMetric)).toBe(true);
    expect(["loss", "valLoss", "mse", "rmse"].some(isUnitMetric)).toBe(false);
    expect(groupStat([0.9, 0.91])!.caution).toBe("2 runs: very wide");
    expect(groupStat([])).toBeNull();
    expect(groupStat([0.1, 0.2, 0.3, 0.4, 0.5])!.min).toBe(0.1);
  });

  it("collects runs that share a group, in seed order, leaves out a run that only verifies another, and reads a metric across them", () => {
    const rows = [row({ id: "1", group: "g", seed: 3, metrics: { accuracy: 0.9 } }), row({ id: "2", group: "g", seed: 1, metrics: { accuracy: 0.92 } }), row({ id: "3", group: "g", seed: 2, metrics: { accuracy: 0.91 } }), row({ id: "v", group: "g", seed: 2, verifies: "2" }), row({ id: "x", group: null })];
    const [group] = groupsOf(rows);
    expect(group.rows.map((r) => r.id)).toEqual(["2", "3", "1"]);
    expect(group.seeds).toEqual([1, 2, 3]);
    expect(metricOfGroup(group, "accuracy")).toEqual({ values: [0.92, 0.91, 0.9], seeds: [1, 2, 3] });
    expect(groupsOf(rows)).toHaveLength(1);
  });

  it("draws the mean curve with a band where at least two runs reached the epoch", () => {
    const history = (loss: number[]) => loss.map((v, i) => ({ epoch: i + 1, loss: v }));
    const group = groupsOf([row({ id: "1", group: "g", seed: 1, history: history([1, 0.5, 0.3]) }), row({ id: "2", group: "g", seed: 2, history: history([0.9, 0.5]) })])[0];
    const curve = meanCurve(group, "loss");
    expect(curve.map((p) => p.epoch)).toEqual([1, 2, 3]);
    expect(curve[0].mean).toBeCloseTo(0.95, 12);
    expect(curve[0].low).not.toBeNull();
    expect(curve[2]).toMatchObject({ n: 1, low: null, high: null });
  });

  it("makes consecutive seeds", () => {
    expect(seedsFor(10, 3)).toEqual([10, 11, 12]);
    expect(seedsFor(5, 0)).toEqual([5]);
  });
});

describe("the diff of two runs", () => {
  it("lists the settings that changed, with a missing one as null", () => {
    expect(diffParams({ epochs: 10, lr: 0.1, a: 1 }, { epochs: 20, lr: 0.1, b: 2 })).toEqual([{ key: "a", a: 1, b: null }, { key: "b", a: null, b: 2 }, { key: "epochs", a: 10, b: 20 }]);
  });
  it("matches layers by id: added, removed, changed field by field, and retyped", () => {
    const a = [{ id: "d1", type: "dense", config: { units: 8, activation: "relu" } }, { id: "d2", type: "dense", config: { units: 3 } }, { id: "x", type: "dropout", config: { p: 0.5 } }];
    const b = [{ id: "d1", type: "dense", config: { units: 16, activation: "relu" } }, { id: "x", type: "relu", config: {} }, { id: "n", type: "batch_norm", config: {} }];
    expect(diffGraphs(a, b)).toEqual({
      added: [{ id: "n", type: "batch_norm" }],
      removed: [{ id: "d2", type: "dense" }],
      changed: [{ id: "d1", type: "dense", fields: [{ key: "units", a: 8, b: 16 }] }],
      retyped: [{ id: "x", a: "dropout", b: "relu" }],
    });
  });
  it("gives the metric deltas as B minus A, the lines of a script that changed, and the environment", () => {
    expect(diffMetrics({ accuracy: 0.9, loss: 0.3 }, { accuracy: 0.92, valLoss: 0.4 })).toEqual([
      { metric: "accuracy", a: 0.9, b: 0.92, delta: expect.closeTo(0.02, 10) }, { metric: "loss", a: 0.3, b: null, delta: null }, { metric: "valLoss", a: null, b: 0.4, delta: null },
    ]);
    expect(diffLines("a\nb\nc", "a\nx\nc")).toEqual([{ kind: "same", text: "a" }, { kind: "removed", text: "b" }, { kind: "added", text: "x" }, { kind: "same", text: "c" }]);
    expect(diffLines("same\nlines", "same\nlines").every((l) => l.kind === "same")).toBe(true);
    expect(diffRuntime({ backend: "webgl", device: "A" }, { backend: "wasm", device: "A" })).toEqual([{ field: "backend", a: "webgl", b: "wasm" }]);
    expect(diffRuntime(null, null)).toEqual([]);
  });
});

describe("a Research run as a row", () => {
  it("reads its history, its metrics by split and its settings, and its annotations from beside it", () => {
    const h = (c: string) => c.repeat(64);
    const metric = { name: "accuracy", definition: "a", unit: "fraction", split: "test", averaging: "none", direction: "higher" };
    const run = runSchema.parse({
      schemaVersion: 1, id: "run_1", projectId: "p", sessionId: "s", experimentId: "exp", generationId: "g", specHash: h("a"), configHash: h("b"), codeHash: h("c"), dataHash: h("d"),
      config: { seed: 5, epochs: 2, optimizer: "adam" }, mode: "full", runtime: "python-torch", environment: { device: "cpu" }, status: "completed",
      history: [{ epoch: 1, split: "train", metric: "loss", value: 0.9, unit: "value" }, { epoch: 2, split: "validation", metric: "accuracy", value: 0.8, unit: "fraction" }],
      metrics: [{ metric, value: 0.81 }], classes: [], confusion: [], predictions: [{ rowId: "r", actual: 1, predicted: 1, scores: [] }],
      artifacts: [], checks: [{ name: "ran", passed: true, detail: "" }], diagnostic: null, startedAt: 1000, finishedAt: 3000,
    });
    const r = rowFromResearchRun(run, { tags: ["paper"], starred: true, group: "g1" });
    expect(r).toMatchObject({ kind: "research", seed: 5, status: "completed", durationMs: 2000, tags: ["paper"], starred: true, group: "g1", params: { seed: 5, epochs: 2, optimizer: "adam" } });
    expect(r.metrics["test.accuracy"]).toBe(0.81);
    expect(r.history).toEqual([{ epoch: 1, loss: 0.9 }, { epoch: 2, valAccuracy: 0.8 }]);
  });
});

describe("the index of a project", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function freshEnv() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("../../lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const index = await import("../../lib/experiments/index");
    const annotations = await import("../../lib/experiments/annotations");
    const graph = store.upsertAsset({ type: "modelGraph", name: "Simple CNN", status: "ready", module: "modelBuilder", inputs: [], metadata: {} }, "proj-1")!;
    const make = (name: string, extra: Record<string, unknown> = {}) =>
      store.upsertAsset({ type: "trainingRun", name: `${name}, training`, status: "ready", module: "modelBuilder", inputs: [graph.id], metadata: { kind: "train", engine: "tfjs", modelName: name, modelGraphId: graph.id, ranAt: Date.now(), durationMs: 2000, hyperparams: { epochs: 3, batchSize: 8, runSeed: 7 }, design: { nodes: [{ id: "d", type: "dense", config: { units: 4 } }], training: { epochs: 3 } }, history: [{ epoch: 1, loss: 1 }, { epoch: 2, loss: 0.5 }], metrics: { loss: 0.5, accuracy: 0.8 }, ...extra } }, "proj-1")!;
    return { store, index, annotations, graph, make };
  }

  it("has a row for every training run, with its design, seed and figures, and the runs of a pipeline step", async () => {
    const { index, make, graph } = await freshEnv();
    make("first");
    make("piped", { source: "pipeline", kind: undefined });
    const rows = index.rowsOfProject("proj-1");
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.name === "first")).toMatchObject({ kind: "builder", seed: 7, design: { id: graph.id, name: "Simple CNN" }, metrics: { loss: 0.5, accuracy: 0.8 }, durationMs: 2000, params: { epochs: 3, batchSize: 8, runSeed: 7, "layers.dense 1.units": 4 } });
    expect(rows.find((r) => r.name === "piped")!.kind).toBe("pipeline-step");
    expect(index.rowsOfProject(null)).toEqual([]);
  });

  it("keeps tags, a note, a star and a group on the run, cleans the tags, and sees them in the index again", async () => {
    const { index, annotations, make, store } = await freshEnv();
    const a = make("a");
    const b = make("b");
    expect(annotations.annotateRun("proj-1", a.id, { tags: [" Baseline ", "baseline", "Big Model"], note: "the first try", starred: true, group: "g1" })).toBe(true);
    expect(annotations.tagRuns("proj-1", [a.id, b.id], "paper")).toBe(2);
    expect(annotations.annotateRun("proj-1", "missing", { starred: true })).toBe(false);
    const rows = index.rowsOfProject("proj-1");
    expect(rows.find((r) => r.id === a.id)).toMatchObject({ tags: ["baseline", "big-model", "paper"], note: "the first try", starred: true, group: "g1" });
    expect(rows.find((r) => r.id === b.id)!.tags).toEqual(["paper"]);
    expect(index.tagsOf(rows)).toEqual(["paper", "baseline", "big-model"]);
    // what was not given is left as it was
    annotations.annotateRun("proj-1", a.id, { starred: false });
    expect(store.getAsset(a.id, "proj-1")!.metadata.note).toBe("the first try");
  });

  it("has a row for each trial of a search, folds them into one line that shows the best, and keeps a trial's star on the study", async () => {
    const { index, annotations, store, graph } = await freshEnv();
    const { saveStudy } = await import("../../lib/ml/tune/record");
    const table = await import("../../lib/experiments/table");
    const trial = (number: number, value: number | null, extra: object = {}) => ({ number, params: { depth: number + 2 }, value, state: value === null ? "failed" : "complete", intermediate: [], durationMs: 100, ...extra });
    saveStudy("proj-1", { id: "tuning-study-x", name: "Tree search", algorithm: "decision_tree", engine: "classical", method: "grid", metric: "accuracy", direction: "maximize", validation: "5-fold", seed: 3, maxTrials: 4, space: { params: [] }, trials: [trial(0, 0.7), trial(1, 0.9), trial(2, null), trial(3, 0.8, { intermediate: [0.6, 0.8] })], status: "done", best: { number: 1, value: 0.9, params: { depth: 3 } }, datasetName: "iris", targetColumn: "species", modelGraphId: graph.id, startedAt: 10, finishedAt: 20 } as never);
    const rows = index.rowsOfProject("proj-1");
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.id === "tuning-study-x:trial:1")).toMatchObject({ kind: "tuning-trial", metrics: { valAccuracy: 0.9 }, params: { depth: 3, algorithm: "decision_tree", search: "grid" }, seed: 3, data: { name: "iris" }, design: { id: graph.id } });
    expect(rows.find((r) => r.id === "tuning-study-x:trial:2")).toMatchObject({ status: "failed", metrics: {} });
    expect(rows.find((r) => r.id === "tuning-study-x:trial:3")!.history).toEqual([{ epoch: 1, valAccuracy: 0.6 }, { epoch: 2, valAccuracy: 0.8 }]);

    const [item] = table.itemsOf(rows);
    expect(item).toMatchObject({ isGroup: true, isStudy: true });
    expect(table.cellText(item, { id: "name", label: "Run" })).toBe("Tree search (best of 4 trials)");
    expect(table.cellText(item, { id: "metric:valAccuracy", label: "valAccuracy" })).toBe(table.formatNumber(0.9));
    expect(table.cellText(item, { id: "param:depth", label: "depth" })).toBe("3");

    expect(annotations.annotateRun("proj-1", "tuning-study-x:trial:1", { starred: true })).toBe(true);
    expect(annotations.tagRuns("proj-1", ["tuning-study-x:trial:1", "tuning-study-x:trial:0"], "keep")).toBe(2);
    const again = index.rowsOfProject("proj-1");
    expect(again.find((r) => r.id === "tuning-study-x:trial:1")).toMatchObject({ starred: true, tags: ["keep"] });
    expect(again.find((r) => r.id === "tuning-study-x:trial:3")).toMatchObject({ starred: false, tags: [] });
    expect((store.getAsset("tuning-study-x", "proj-1")!.metadata.trials as unknown[]).length).toBe(4);
  });

  it("has Fine-Tune runs, in the browser and on a kernel, and not a script that was only exported", async () => {
    const { index, store } = await freshEnv();
    const record = (id: string, metadata: Record<string, unknown>, status: "ready" | "running" = "ready") => store.upsertAsset({ id, type: "trainingRun", name: id, status, module: "fineTune", inputs: [], metadata: { kind: "fineTune", ...metadata } }, "proj-1")!;
    record("head", { engine: "tfjs", method: "head", outputName: "reviews", baseModelName: "Xenova/all-MiniLM-L6-v2", hyperparams: { epochs: 5, hidden: 0 }, history: [{ epoch: 1, totalEpochs: 1, loss: 0.5, valAccuracy: 0.7 }], evaluation: { tuned: { loss: 0.4, accuracy: 0.8 } } });
    record("kernel", { engine: "kernel", method: "lora", outputName: "lora", baseModelName: "bert", hyperparams: { epochs: 2, loraR: 8 }, startedAt: 1000, finishedAt: 5000, history: [{ epoch: 2, valLoss: 0.2 }], stoppedByUser: true, gpu: "T4" });
    record("script", { engine: "huggingface-script", method: "export-script" });
    const rows = index.rowsOfProject("proj-1");
    expect(rows.map((r) => r.id).sort()).toEqual(["head", "kernel"]);
    expect(rows.find((r) => r.id === "head")).toMatchObject({ kind: "finetune-head", name: "reviews", status: "completed", design: { name: "Xenova/all-MiniLM-L6-v2" }, params: { method: "head", epochs: 5, baseModel: "Xenova/all-MiniLM-L6-v2" }, metrics: { loss: 0.5, valAccuracy: 0.8, valLoss: 0.4 } });
    expect(rows.find((r) => r.id === "kernel")).toMatchObject({ kind: "finetune-kernel", status: "stopped", durationMs: 4000, runtime: { backend: "kernel", device: "T4" }, metrics: { valLoss: 0.2 } });
    const { capsuleOfRun } = await import("../../lib/repro/capsule/read");
    // A Fine-Tune run without a capsule has none: nothing is made up from what it kept.
    expect(await capsuleOfRun(store.getAsset("head", "proj-1")!, "proj-1")).toBeNull();
  });
});
