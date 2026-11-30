// The X-ray rules on real runs: a deliberately broken model for each rule (and the probe measuring it, on TensorFlow.js), a healthy one that raises nothing at warning or error, and the
// rules' own bookkeeping (one root cause one finding, live findings withdrawn when the run ends well, every fix lands on a node that exists).

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { XRAY_PROBE_HELPER } from "../../lib/xray/probe";
import { findXray, type EpochPoint, type GraphNodeLike, type XrayFinding, type XrayFrame } from "../../lib/xray/rules";

const probe = new Function("tf", `${XRAY_PROBE_HELPER}\nreturn __xray;`)(tf) as { probe: (m: tf.LayersModel, x: tf.Tensor, y: tf.Tensor, loss: string, epoch: number) => Promise<XrayFrame | null>; done: () => void };

interface Shape {
  /** the layers, in order, as [node type, config] */
  nodes: GraphNodeLike[];
  model: tf.LayersModel;
}

/** A graph and the model it makes, built to the names the generated code gives (L_<id>, S_<id>). */
function network(spec: { units: number; activation: string; bias?: number }[], inputs: number, outputs: number, optimizer: tf.Optimizer, loss: string): Shape {
  const nodes: GraphNodeLike[] = [{ id: "in", type: "input", config: { shape: inputs } }];
  const layers: tf.layers.Layer[] = [];
  spec.forEach((layer, i) => {
    nodes.push({ id: `d${i + 1}`, type: "dense", config: { units: layer.units, activation: layer.activation } });
    layers.push(tf.layers.dense({ units: layer.units, activation: layer.activation as never, name: `L_d${i + 1}`, ...(i === 0 ? { inputShape: [inputs] } : {}), ...(layer.bias !== undefined ? { biasInitializer: tf.initializers.constant({ value: layer.bias }) } : {}) }));
  });
  nodes.push({ id: "out", type: "output", config: {} });
  const model = tf.sequential({ layers });
  model.compile({ optimizer, loss, metrics: ["accuracy"] });
  return { nodes, model };
}

const chain = (nodes: GraphNodeLike[]) => nodes.slice(0, -1).map((n, i) => ({ id: `c${i}`, fromNode: n.id, toNode: nodes[i + 1].id }));

async function train(shape: Shape, xs: tf.Tensor, ys: tf.Tensor, epochs: number, loss: string, valXs?: tf.Tensor, valYs?: tf.Tensor) {
  const history: EpochPoint[] = [];
  const frames: XrayFrame[] = [];
  for (let epoch = 1; epoch <= epochs; epoch++) {
    const r = await shape.model.fit(xs, ys, { epochs: 1, batchSize: 16, shuffle: false, verbose: 0, ...(valXs ? { validationData: [valXs, valYs!] as [tf.Tensor, tf.Tensor] } : null) });
    const get = (key: string) => (r.history[key]?.[0] as number | undefined);
    history.push({ epoch, loss: get("loss"), valLoss: get("val_loss"), accuracy: get("acc") ?? get("accuracy") });
    const frame = await probe.probe(shape.model, xs, ys, loss, epoch);
    if (frame && !frame.disabled) frames.push(frame);
  }
  probe.done();
  return { history, frames };
}

function classification(n = 160, scale = [1, 1, 1]) {
  const rows = Array.from({ length: n }, (_, i) => [Math.sin(i) * scale[0], Math.cos(i * 1.3) * scale[1], ((i % 9) / 9 - 0.5) * scale[2]]);
  const labels = rows.map((r, i) => (r[0] / scale[0] + r[2] / scale[2] > 0 ? 1 : 0));
  return { xs: tf.tensor2d(rows), ys: tf.tensor2d(labels.map((l) => (l ? [1, 0] : [0, 1]))), labels };
}

const ids = (findings: XrayFinding[]) => findings.map((f) => f.id);
const bad = (findings: XrayFinding[]) => findings.filter((f) => f.severity !== "info");

describe("a healthy run", () => {
  it("raises nothing at warning or error", async () => {
    const { xs, ys } = classification();
    const shape = network([{ units: 12, activation: "relu" }, { units: 6, activation: "relu" }, { units: 2, activation: "softmax" }], 3, 2, tf.train.adam(0.01), "categoricalCrossentropy");
    const { history, frames } = await train(shape, xs, ys, 8, "categoricalCrossentropy");
    const findings = findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) }, majorityRate: 0.5, learningRate: 0.01, stepsPerEpoch: 10, final: true });
    expect(bad(findings), JSON.stringify(findings.map((f) => f.title))).toEqual([]);
  });
});

describe("a broken run", () => {
  it("X1: a layer whose units are dead (a large negative bias) is found, at the node, with the fixes that mend it", async () => {
    const { xs, ys } = classification();
    const shape = network([{ units: 10, activation: "relu", bias: -20 }, { units: 6, activation: "relu" }, { units: 2, activation: "softmax" }], 3, 2, tf.train.sgd(0.05), "categoricalCrossentropy");
    const { history, frames } = await train(shape, xs, ys, 5, "categoricalCrossentropy");
    const findings = findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) }, majorityRate: 0.5, learningRate: 0.05 });
    const x1 = findings.find((f) => f.id === "X1:d1")!;
    expect(x1.severity).toBe("error");
    expect(x1.nodeIds).toEqual(["d1"]);
    expect(x1.title).toContain("100% of the units of dense 1 are dead");
    expect(x1.fixes.map((f) => f.label)).toEqual(expect.arrayContaining(["Switch to LeakyReLU", "Add BatchNorm after it"]));
    expect(x1.live).toBe(true);
    expect(findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) }, final: true }).find((f) => f.id === "X1:d1")!.live).toBe(false);
  });

  it("X2: gradients that fade towards the input in a deep sigmoid stack are found, with the saturation as the likely cause", async () => {
    const { xs, ys } = classification();
    const spec = [...Array.from({ length: 9 }, () => ({ units: 8, activation: "sigmoid" })), { units: 2, activation: "softmax" }];
    const shape = network(spec, 3, 2, tf.train.sgd(0.05), "categoricalCrossentropy");
    const { history, frames } = await train(shape, xs, ys, 4, "categoricalCrossentropy");
    const findings = findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) }, majorityRate: 0.5, learningRate: 0.05 });
    const x2 = findings.find((f) => f.rule === "X2")!;
    expect(x2).toBeDefined();
    expect(x2.nodeIds).toContain("d1");
    expect(x2.evidence.series[0].values[0]).toBeLessThan(x2.evidence.series[0].values.at(-1)! * 1e-3);
    expect(x2.fixes.some((f) => f.kind === "insert" && f.layer === "batch_norm")).toBe(true);
  });

  it("X3: a loss that goes to NaN is an error that names the epoch, and takes the other rules' reports of it with it", async () => {
    const { xs, ys } = classification();
    // a regression with a learning rate far too large: the squared error overflows (a cross-entropy is clipped, and stays finite)
    const shape = network([{ units: 8, activation: "relu" }, { units: 1, activation: "linear" }], 3, 1, tf.train.sgd(1e3), "meanSquaredError");
    const target = tf.tensor2d(Array.from({ length: 160 }, (_, i) => [Math.sin(i) * 50 + i]));
    void ys;
    const { history, frames } = await train(shape, xs, target, 6, "meanSquaredError");
    const findings = findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) }, learningRate: 1e3 });
    const x3 = findings.find((f) => f.id === "X3:loss");
    expect(x3?.severity).toBe("error");
    expect(x3?.title).toMatch(/The loss became (NaN|Infinity)/);
    expect(x3?.fixes[0]).toMatchObject({ kind: "training", key: "learningRate" });
    expect((x3?.fixes[0] as { value: number }).value).toBeCloseTo(100, 6);
    expect(ids(findings)).not.toContain("X5:high");
    expect(findings.map((f) => f.rule)).not.toContain("X7");
  });

  it("X4: a big model on few rows that keeps training is found by the curves", () => {
    const history: EpochPoint[] = [0.9, 0.6, 0.4, 0.3, 0.2, 0.12].map((loss, i) => ({ epoch: i + 1, loss, valLoss: [0.95, 0.7, 0.6, 0.65, 0.72, 0.85][i] }));
    const nodes: GraphNodeLike[] = [{ id: "in", type: "input", config: {} }, { id: "big", type: "dense", config: { units: 512 } }, { id: "small", type: "dense", config: { units: 8 } }, { id: "out", type: "output", config: {} }];
    const x4 = findXray({ frames: [], history, graph: { nodes, connections: chain(nodes) }, rows: 120 }).find((f) => f.rule === "X4")!;
    expect(x4.nodeIds).toEqual(["big"]);
    expect(x4.title).toContain("Validation loss has risen for 2 epochs");
    expect(x4.fixes.map((f) => f.label)).toEqual(expect.arrayContaining(["Add Dropout (0.3) after dense 1", "Stop early when validation loss stops improving"]));
    // training loss and validation loss both falling is not overfitting
    expect(findXray({ frames: [], history: history.map((p, i) => ({ ...p, valLoss: 1 - i * 0.1 })), graph: { nodes, connections: chain(nodes) } }).map((f) => f.rule)).not.toContain("X4");
  });

  it("X5: a loss that goes up and down is a learning rate too high, and one that does not move is too low", () => {
    const nodes: GraphNodeLike[] = [{ id: "in", type: "input", config: {} }, { id: "d", type: "dense", config: {} }, { id: "out", type: "output", config: {} }];
    const graph = { nodes, connections: chain(nodes) };
    const jumpy = [1, 3, 0.8, 4, 0.9].map((loss, i) => ({ epoch: i + 1, loss }));
    expect(findXray({ frames: [], history: jumpy, graph, learningRate: 0.5 }).find((f) => f.id === "X5:high")!.fixes[0]).toMatchObject({ key: "learningRate", value: 0.05 });
    const frame = (update: number): XrayFrame => ({ kind: "xray", epoch: 4, loss: 1, layers: { L_d: { class: "Dense", act: { mean: 0, std: 1, min: -1, max: 1, zero: 0, saturated: null, dead: 0, histogram: [] }, grad: 1e-4, weight: 1, update } } });
    const flat = [1, 0.999, 0.9985, 0.998].map((loss, i) => ({ epoch: i + 1, loss }));
    const low = findXray({ frames: [frame(1e-6)], history: flat, graph, learningRate: 1e-6, stepsPerEpoch: 10 }).find((f) => f.id === "X5:low")!;
    expect((low.fixes[0] as { value: number }).value).toBeCloseTo(5e-6, 12);
    expect(findXray({ frames: [frame(2e-2)], history: flat.map((p, i) => ({ ...p, loss: 1 - i * 0.1 })), graph, stepsPerEpoch: 10 }).map((f) => f.rule)).not.toContain("X5");
  });

  it("X6: inputs on very different scales are found at the first probe, and a BatchNorm after the input is offered", async () => {
    const { xs, ys } = classification(160, [1, 100000, 1]);
    const shape = network([{ units: 8, activation: "relu" }, { units: 2, activation: "softmax" }], 3, 2, tf.train.sgd(1e-9), "categoricalCrossentropy");
    const { history, frames } = await train(shape, xs, ys, 2, "categoricalCrossentropy");
    const x6 = findXray({ frames, history, graph: { nodes: shape.nodes, connections: chain(shape.nodes) } }).find((f) => f.rule === "X6")!;
    expect(x6.title).toContain("differ in scale");
    expect(x6.fixes[0]).toMatchObject({ kind: "insert", layer: "batch_norm", connectionId: "c0" });
  });

  it("X7: a model that never beats the commonest class is an error, unless a learning rate explains it", () => {
    const nodes: GraphNodeLike[] = [{ id: "in", type: "input", config: {} }, { id: "d", type: "dense", config: {} }, { id: "out", type: "output", config: {} }];
    const history = [0.7, 0.701, 0.7, 0.699].map((accuracy, i) => ({ epoch: i + 1, loss: 0.6 - i * 0.01, accuracy }));
    const x7 = findXray({ frames: [], history, graph: { nodes, connections: chain(nodes) }, majorityRate: 0.7 }).find((f) => f.rule === "X7")!;
    expect(x7.severity).toBe("error");
    expect(x7.title).toContain("70.0%");
    expect(findXray({ frames: [], history: history.map((p, i) => ({ ...p, accuracy: 0.7 + i * 0.05 })), graph: { nodes, connections: chain(nodes) }, majorityRate: 0.7 }).map((f) => f.rule)).not.toContain("X7");
  });
});

describe("bookkeeping", () => {
  it("puts every fix on a node, a connection or a setting that exists", async () => {
    const { xs, ys } = classification();
    const shape = network([{ units: 10, activation: "relu", bias: -20 }, { units: 2, activation: "softmax" }], 3, 2, tf.train.sgd(0.05), "categoricalCrossentropy");
    const { history, frames } = await train(shape, xs, ys, 4, "categoricalCrossentropy");
    const graph = { nodes: shape.nodes, connections: chain(shape.nodes) };
    for (const finding of findXray({ frames, history, graph })) {
      for (const nodeId of finding.nodeIds) expect(shape.nodes.some((n) => n.id === nodeId)).toBe(true);
      for (const fix of finding.fixes) {
        if (fix.kind === "insert") expect(graph.connections.some((c) => c.id === fix.connectionId)).toBe(true);
        if (fix.kind === "set" || fix.kind === "remove") expect(shape.nodes.some((n) => n.id === fix.nodeId)).toBe(true);
      }
    }
  });

  it("ignores a probe that failed and says nothing with no frames and no curves", () => {
    const nodes: GraphNodeLike[] = [{ id: "d", type: "dense", config: {} }];
    expect(findXray({ frames: [{ kind: "xray", epoch: 1, loss: null, layers: {}, disabled: "boom" }], history: [], graph: { nodes, connections: [] } })).toEqual([]);
  });
});
