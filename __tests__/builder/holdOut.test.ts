// The validation rows of a run on data that does not say which they are. TF.js's own `validationSplit`
// takes the last rows of the data as they come, so a file sorted by class was validated on its last class
// only. The generated code now chooses the rows itself: see HOLD_OUT_HELPER in tfCodeGenerator.ts.

import { describe, it, expect } from "vitest";
import type * as TF from "@tensorflow/tfjs";
import { getDefaultConfig } from "../../components/studio/builder/layerRegistry";
import { HOLD_OUT_HELPER, generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/types";

type Row = { id: number; label: string };
const holdOut = new Function(`${HOLD_OUT_HELPER}; return __holdOut;`)() as (rows: Row[], column: string | null, fraction: number) => { train: Row[]; val: Row[] };

const sorted = (perClass: number, classes = ["a", "b", "c"]): Row[] => classes.flatMap((label, k) => Array.from({ length: perClass }, (_, i) => ({ id: k * perClass + i, label })));
const counts = (rows: Row[]) => rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.label]: (all[row.label] ?? 0) + 1 }), {});

describe("the hold-out the generated code carries", () => {
  it("takes 20% from every class of a file sorted by class — the case TF.js's validationSplit got wrong", () => {
    const { train, val } = holdOut(sorted(30), "label", 0.2);
    expect(counts(val)).toEqual({ a: 6, b: 6, c: 6 });
    expect(counts(train)).toEqual({ a: 24, b: 24, c: 24 });
    expect(train.length + val.length).toBe(90);
  });

  it("chooses the same rows every time, and does not take the end of the file", () => {
    const rows = sorted(30);
    const first = holdOut(rows, "label", 0.2);
    expect(holdOut(rows, "label", 0.2).val.map((row) => row.id)).toEqual(first.val.map((row) => row.id));
    expect(first.val.map((row) => row.id)).not.toEqual(rows.slice(-18).map((row) => row.id));
  });

  it("keeps each half in the order of the file, so a run that does not shuffle is not fed one class at a time", () => {
    const { train, val } = holdOut(sorted(30), "label", 0.2);
    for (const half of [train, val]) expect(half.map((row) => row.id)).toEqual([...half.map((row) => row.id)].sort((a, b) => a - b));
    // The training rows are still a, then b, then c, as the file had them — the run's own shuffle mixes them.
    expect(train[0].label).toBe("a");
    expect(train[train.length - 1].label).toBe("c");
  });

  it("holds out at least one row of a small class, and none of a class with a single row", () => {
    const rows = [...sorted(2, ["a", "b"]), { id: 99, label: "lonely" }];
    const { train, val } = holdOut(rows, "label", 0.2);
    expect(counts(val)).toEqual({ a: 1, b: 1 });
    expect(train.some((row) => row.label === "lonely")).toBe(true);
    // Never the whole of a class.
    expect(counts(train).a).toBe(1);
  });

  it("draws a regression target's rows from one pool", () => {
    const rows = Array.from({ length: 50 }, (_, id) => ({ id, label: "x" }));
    const { train, val } = holdOut(rows, null, 0.2);
    expect(val).toHaveLength(10);
    expect(train).toHaveLength(40);
  });

  it("holds out nothing when no class has two rows, so the run can fall back", () => {
    expect(holdOut(sorted(1), "label", 0.2).val).toEqual([]);
  });
});

// ─── In the generated code ──────────────────────────────────────────────────

const node = (id: string, type: string, config: Record<string, string | number> = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });
const classifier = (target = "label", taskType = "classification") => ({
  // A learning rate that gets a tiny network to its answer in the few hundred steps a test has: Adam's default of 0.001 sometimes does not.
  nodes: [node("in", "input", { shape: "2" }), node("h", "dense", { units: 8, activation: "relu" }), node("o", "dense", { units: 3, activation: "softmax" }), node("out", "output", { targetColumn: target, taskType }), node("opt", "adam", { lr: 0.05 })],
  connections: [link("in", "h"), link("h", "o"), link("o", "out")],
});

/** Two clearly separated features, in the order a CSV of three classes usually arrives: class by class. */
function sortedDataset(perClass = 30): BoundDataset {
  const headers = ["f1", "f2", "label"];
  const centre: Record<string, [number, number]> = { a: [0, 0], b: [3, 0], c: [0, 3] };
  let seed = 3;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.5; };
  const records = Object.keys(centre).flatMap((label) => Array.from({ length: perClass }, () => ({ f1: centre[label][0] + noise(), f2: centre[label][1] + noise(), label } as Record<string, string | number>)));
  return { name: "sorted.csv", headers, rows: records.map((record) => headers.map((header) => record[header])), records };
}

describe("generated code: validation rows", () => {
  it("holds out rows itself when there is no split column — and still falls back when it could hold out none", () => {
    const { nodes, connections } = classifier();
    const code = generateTFJSCode(nodes, connections, sortedDataset());
    expect(code).toContain('__holdOut(trainRows, "label", 0.2)');
    expect(code).toContain("validationData: [valXs, valYs]");
    expect(code).toContain("validationSplit: 0.2"); // reached only if no class has two rows
    expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();
  });

  it("balances on the target's classes, and on none for a regression target", () => {
    const regression = classifier("f2", "regression");
    expect(generateTFJSCode(regression.nodes, regression.connections, sortedDataset())).toContain("__holdOut(trainRows, null, 0.2)");
    const two = {
      nodes: [node("in", "input", { shape: "1" }), node("o1", "output", { name: "a", targetColumn: "f2", taskType: "regression" }), node("o2", "output", { name: "b", targetColumn: "label", taskType: "classification" })],
      connections: [link("in", "o1"), link("in", "o2")],
    };
    expect(generateTFJSCode(two.nodes, two.connections, sortedDataset())).toContain('__holdOut(trainRows, "label", 0.2)');
  });

  it("does not hold out when the data has its own split column: its rows are used as they are", () => {
    const base = sortedDataset(6);
    const headers = [...base.headers, "split"];
    const records: Record<string, string | number>[] = base.records.map((record, index) => ({ ...record, split: index % 3 === 0 ? "val" : "train" }));
    const dataset: BoundDataset = { ...base, headers, records, rows: records.map((record) => headers.map((header) => record[header])) };
    const { nodes, connections } = classifier();
    const code = generateTFJSCode(nodes, connections, dataset);
    // The guard is in the code, so a split column's own val rows are never replaced.
    expect(code).toContain("if (valRows.length === 0) {");
    expect(code).toContain('let valRows = __hasSplit ? hubData.filter((r) => String(r.split) === "val") : [];');
  });

  it("validates on every class when run for real on a file sorted by class, and learns", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const data = sortedDataset();
    const { nodes, connections } = classifier();
    const code = generateTFJSCode(nodes, connections, data, { epochs: 40, batchSize: 16, shuffle: true, modelName: "net" });
    const log: string[] = [];
    const epochs: Record<string, unknown>[] = [];
    const dlway = {
      saveModel: async () => undefined,
      saveCheckpoint: async () => undefined,
      loadCheckpoint: async () => null,
      reportMetrics: (metrics: Record<string, unknown>) => { if (metrics.kind === "epoch") epochs.push(metrics); },
    };
    const quiet = { log: (...args: unknown[]) => void log.push(args.join(" ")), warn: () => undefined, error: () => undefined };
    const body = new Function("require", "dlway", "console", "hubData", "dataHeaders", "dataName", `return (async () => {\n${code}\n})();`);
    await body((): typeof TF => tf, dlway, quiet, data.records, data.headers, data.name);

    expect(log.some((line) => /^Validating on 18 of 90 rows, held out at random from every class .*training on 72\.$/.test(line))).toBe(true);
    // Validated on all three classes, the model's accuracy is a real number: it learned a separable problem.
    expect(epochs).toHaveLength(40);
    expect(Number(epochs[epochs.length - 1].valAccuracy)).toBeGreaterThan(0.85);
  }, 60000);
});
