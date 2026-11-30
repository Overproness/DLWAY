// Simple baselines (M9, §4.7): the battery for each task, trained on the same split, each doing what it should on data whose answer is known.

import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { baselinePlan, forestFit, linearFit, runBaseline, seededRandom, type BaselineData } from "@/lib/research/baselines/models";
import { boundRows, baselinesOf } from "@/lib/research/baselines/client";
import { paperBaselineSchema } from "@/lib/research/schemas";
import { mergeReported } from "@/lib/research/paper/facts";
import type { PaperFacts, ResearchSession, ResearchSpec } from "@/lib/research/types";

const random = seededRandom(7);

/** 300 rows, 4 columns; the class is whether the first two add up to more than one (not linear in the others). */
function table(n = 300, classes = 2): BaselineData {
  const values = Array.from({ length: n }, () => [random(), random(), random(), random()]);
  const y = values.map((row) => (classes ? (row[0] + row[1] > 1 ? 1 : 0) : 3 * row[0] - 2 * row[1] + 0.5));
  const x = values.map((row) => row.map((v) => (v - 0.5) / 0.29));
  const all = Array.from({ length: n }, (_, i) => i);
  return { x, values, y, classes: classes ? ["a", "b"] : [], shape: [4], splits: { train: all.slice(0, n * 0.7), validation: all.slice(n * 0.7, n * 0.85), test: all.slice(n * 0.85) } };
}

const score = (metrics: { name: string; value: number }[], name: string) => metrics.find((m) => m.name === name)!.value;

describe("simple baselines", () => {
  it("picks the battery by task", () => {
    expect(baselinePlan("tabular_classification")).toEqual(["majority", "logistic", "random_forest", "mlp"]);
    expect(baselinePlan("tabular_regression")).toEqual(["mean", "linear", "random_forest"]);
    expect(baselinePlan("image_classification")).toEqual(["majority", "logistic_pixels", "cnn"]);
  });

  it("learns what the columns say, in classification", async () => {
    await tf.setBackend("cpu");
    await tf.ready();
    const data = table();
    const results = new Map<string, number>();
    for (const model of baselinePlan("tabular_classification")) results.set(model, score((await runBaseline(tf, model, data, "test", 42)).metrics, "accuracy"));
    expect(results.get("majority")!).toBeLessThan(0.75);
    // a forest of axis-parallel splits does a little worse on this diagonal boundary
    for (const model of ["logistic", "mlp"]) expect(results.get(model)!).toBeGreaterThan(0.9);
    expect(results.get("random_forest")!).toBeGreaterThan(0.8);
  }, 120000);

  it("solves linear regression exactly, and the forest does better than the mean", async () => {
    const data = table(300, 0);
    const linear = await runBaseline(tf, "linear", data, "test", 42);
    expect(score(linear.metrics, "mse")).toBeLessThan(1e-10);
    const mean = score((await runBaseline(tf, "mean", data, "test", 42)).metrics, "mse");
    expect(score((await runBaseline(tf, "random_forest", data, "test", 42)).metrics, "mse")).toBeLessThan(mean / 3);
    expect(linearFit([[1], [2], [3]], [2, 4, 6])([10])).toBeCloseTo(20, 4);
    // the same seed, the same forest
    const a = forestFit(data.x, data.y, 0, 3, 5), b = forestFit(data.x, data.y, 0, 3, 5);
    expect(a(data.x[0])).toBe(b(data.x[0]));
  }, 60000);

  it("reads pictures: a bright left or right half", async () => {
    await tf.setBackend("cpu");
    await tf.ready();
    const values = Array.from({ length: 80 }, (_, n) => Array.from({ length: 16 * 16 }, (_, i) => (((i % 16 < 8) === (n % 2 === 0) ? 0.8 : 0.1) + random() * 0.1)));
    const all = values.map((_, i) => i);
    const data: BaselineData = { values, x: values, y: all.map((i) => i % 2), classes: ["left", "right"], shape: [16, 16, 1], splits: { train: all.slice(0, 60), validation: all.slice(60, 70), test: all.slice(70) } };
    for (const model of ["logistic_pixels", "cnn"] as const) expect(score((await runBaseline(tf, model, data, "test", 1)).metrics, "accuracy")).toBe(1);
  }, 120000);

  it("reads the bound file, keeps results with the paper's facts across a re-reading, and filters by specification", () => {
    expect(boundRows({ "data/b.csv": '"a","label"\n"1","x"\n' }, "data/b.csv")).toEqual([{ a: "1", label: "x" }]);
    expect(boundRows({ "data/b.json": '[{"a":1}]' }, "data/b.json")).toEqual([{ a: 1 }]);
    expect(() => boundRows({}, "data/gone.json")).toThrow(/bind a dataset/);
    const baseline = paperBaselineSchema.parse({ experimentId: "experiment", specHash: "a".repeat(64), model: "majority", split: "test", metrics: [{ name: "accuracy", value: 0.5 }], rows: 10, trainRows: 40, note: null, at: 1 });
    expect(baselinesOf([baseline], "b".repeat(64), "experiment")).toEqual([]);
    const facts: PaperFacts = { schemaVersion: 1, reported: [], protocols: [], baselines: [baseline] };
    const merged = mergeReported(facts, { assignments: [] } as unknown as ResearchSession, { experiments: [{ id: "experiment" }] } as unknown as ResearchSpec, []);
    expect(merged.baselines).toEqual([baseline]);
  });
});
