// Frozen layers and starting weights, end to end: the builder's generated TF.js code is run for real
// (TF.js on the CPU backend, with the few `dlway` calls the worker provides stood in for), and the
// weights before and after are compared.

import { describe, it, expect } from "vitest";
import type * as TF from "@tensorflow/tfjs";
import { estimateModelResources } from "../../components/studio/builder/resourceEstimator";
import { freezeThrough, frozenLayers, unfreezeAll, upstreamOf } from "../../components/studio/builder/graph";
import { getDefaultConfig, isFrozen } from "../../components/studio/builder/layerRegistry";
import { estimateTrainingMemory } from "../../components/studio/builder/memoryEstimate";
import { generatePythonModelCode } from "../../components/studio/builder/pythonCodeGenerator";
import { layerName, planWarmStart, savedLayers } from "../../components/studio/builder/startingWeights";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection, ModelGraph } from "../../components/studio/builder/types";
import { deserializeModelArtifact, serializeModelArtifact, type ModelArtifactFile } from "../../lib/ml/modelArtifact";

const node = (id: string, type: string, config: Record<string, string | number> = {}): BuilderNodeData => ({ id, type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } });
const link = (from: string, to: string): Connection => ({ id: `${from}-${to}`, fromNode: from, fromPort: 0, toNode: to, toPort: 0 });

/** input(4) → h1(8) → h2(6) → o(3, softmax) → output "label". */
function network(overrides: { h1?: Record<string, string | number>; h2?: Record<string, string | number>; o?: Record<string, string | number> } = {}): ModelGraph {
  return {
    nodes: [
      node("in", "input", { shape: "4" }),
      node("h1", "dense", { units: 8, activation: "relu", ...overrides.h1 }),
      node("h2", "dense", { units: 6, activation: "relu", ...overrides.h2 }),
      node("o", "dense", { units: 3, activation: "softmax", ...overrides.o }),
      node("out", "output", { targetColumn: "label", taskType: "classification", lossFn: "categorical_crossentropy" }),
    ],
    connections: [link("in", "h1"), link("h1", "h2"), link("h2", "o"), link("o", "out")],
  };
}

const withConfig = (graph: ModelGraph, id: string, patch: Record<string, string | number>): ModelGraph => ({
  nodes: graph.nodes.map((candidate) => (candidate.id === id ? { ...candidate, config: { ...candidate.config, ...patch } } : candidate)),
  connections: graph.connections,
});

/** Three clusters on four features, in an order that mixes the classes. */
function dataset(): BoundDataset {
  const headers = ["f1", "f2", "f3", "f4", "label"];
  const centres: Record<string, number[]> = { a: [0, 0, 0, 0], b: [2, 2, 0, 0], c: [0, 0, 2, 2] };
  const names = Object.keys(centres);
  let seed = 5;
  const noise = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed / 2147483648 - 0.5) * 0.4; };
  const records = Array.from({ length: 90 }, (_, index) => {
    const label = names[index % 3];
    return { f1: centres[label][0] + noise(), f2: centres[label][1] + noise(), f3: centres[label][2] + noise(), f4: centres[label][3] + noise(), label } as Record<string, string | number>;
  });
  return { name: "clusters.csv", headers, rows: records.map((record) => headers.map((header) => record[header])), records };
}

interface Run {
  model: TF.LayersModel;
  reports: Record<string, unknown>[];
  log: string[];
}

/** Runs generated code the way the worker does: `tf` from require, the rows as hubData, and the
 *  handful of `dlway` calls a training script makes. */
async function run(code: string, data: BoundDataset, start?: ModelArtifactFile): Promise<Run> {
  const tf = await import("@tensorflow/tfjs");
  await tf.setBackend("cpu");
  await tf.ready();
  const saved: TF.LayersModel[] = [];
  const reports: Record<string, unknown>[] = [];
  const log: string[] = [];
  const dlway = {
    saveModel: async (model: TF.LayersModel) => void saved.push(model),
    saveCheckpoint: async () => undefined,
    loadCheckpoint: async () => null,
    reportMetrics: (metrics: Record<string, unknown>) => void reports.push(metrics),
    loadModelArtifact: (artifact: ModelArtifactFile) => deserializeModelArtifact(artifact),
  };
  const quiet = { log: (...args: unknown[]) => void log.push(args.join(" ")), warn: (...args: unknown[]) => void log.push("[warn] " + args.join(" ")), error: () => undefined };
  const body = new Function("require", "dlway", "console", "hubData", "dataHeaders", "dataName", "dlwayStartModel", `return (async () => {\n${code}\n})();`);
  await body(() => tf, dlway, quiet, data.records, data.headers, data.name, start);
  expect(saved).toHaveLength(1);
  return { model: saved[0], reports, log };
}

const weightsOf = (model: TF.LayersModel, id: string) => model.getLayer(layerName({ id })).getWeights().map((weight) => Array.from(weight.dataSync()));

const options = { epochs: 3, batchSize: 16, shuffle: false, modelName: "net" };

describe("generated code: layer names and frozen layers", () => {
  const data = dataset();

  it("names every weighted layer after its node, and no other", () => {
    const code = generateTFJSCode(network().nodes, network().connections, data, options);
    expect(code).toContain('name: "L_h1"');
    expect(code).toContain('name: "L_o"');
    expect(code.match(/name: "L_/g)).toHaveLength(3);
    expect(code).not.toContain("trainable: false");
    expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();
  });

  it("writes trainable: false for the frozen layers only", () => {
    const graph = withConfig(withConfig(network(), "h1", { trainable: "false" }), "h2", { trainable: "false" });
    const code = generateTFJSCode(graph.nodes, graph.connections, data, options);
    expect(code.match(/trainable: false/g)).toHaveLength(2);
    expect(code).toMatch(/name: "L_h1", trainable: false \}\)/);
    expect(code).not.toMatch(/name: "L_o", trainable: false/);
  });

  it("leaves the weights of a frozen layer exactly as they were, and changes the others", async () => {
    // A trained model to begin from…
    const base = await run(generateTFJSCode(network().nodes, network().connections, data, options), data);
    const artifact = await serializeModelArtifact(base.model, { modelName: "base", kind: "model" });

    // …with the first two layers frozen, trained for a few more epochs.
    const frozen = freezeThrough(network(), "h2");
    expect(frozenLayers(frozen).map((layer) => layer.id).sort()).toEqual(["h1", "h2"]);
    const tuned = await run(generateTFJSCode(frozen.nodes, frozen.connections, data, { ...options, startFrom: { name: "base" } }), data, artifact);

    expect(weightsOf(tuned.model, "h1")).toEqual(weightsOf(base.model, "h1"));
    expect(weightsOf(tuned.model, "h2")).toEqual(weightsOf(base.model, "h2"));
    expect(weightsOf(tuned.model, "o")).not.toEqual(weightsOf(base.model, "o"));
    // The run says what it did.
    expect(tuned.reports.find((report) => report.kind === "warmStart")).toMatchObject({ from: "base", warm: ["L_h1", "L_h2", "L_o"], cold: [] });
    expect(tuned.model.countParams()).toBe(base.model.countParams());
    expect(tuned.model.trainableWeights.map((weight) => weight.name.split("/")[0])).toEqual(["L_o", "L_o"]);
  }, 60000);

  it("trains every layer when none is frozen", async () => {
    const base = await run(generateTFJSCode(network().nodes, network().connections, data, options), data);
    const artifact = await serializeModelArtifact(base.model, { modelName: "base", kind: "model" });
    const tuned = await run(generateTFJSCode(network().nodes, network().connections, data, { ...options, startFrom: { name: "base" } }), data, artifact);
    for (const id of ["h1", "h2", "o"]) expect(weightsOf(tuned.model, id)).not.toEqual(weightsOf(base.model, id));
  }, 60000);
});

describe("generated code: starting weights", () => {
  const data = dataset();

  it("starts a layer fresh when it is new or its shape changed, and takes the weights of the rest", async () => {
    const base = await run(generateTFJSCode(network().nodes, network().connections, data, options), data);
    const artifact = await serializeModelArtifact(base.model, { modelName: "base", kind: "model" });

    // h2 is wider now, so its weights no longer fit; o's input changes with it. h1 is untouched.
    const edited = network({ h2: { units: 10 } });
    const tuned = await run(generateTFJSCode(edited.nodes, edited.connections, data, { ...options, epochs: 1, startFrom: { name: "base" } }), data, artifact);
    expect(tuned.reports.find((report) => report.kind === "warmStart")).toMatchObject({ warm: ["L_h1"], cold: ["L_h2", "L_o"] });
    expect(tuned.log.some((line) => /Starting from "base": 1 layer\(s\) take its weights, 2 start fresh \(L_h2, L_o\)/.test(line))).toBe(true);
  }, 60000);

  it("trains from random weights, and says so, when the saved model is not supplied", async () => {
    const result = await run(generateTFJSCode(network().nodes, network().connections, data, { ...options, epochs: 1, startFrom: { name: "base" } }), data);
    expect(result.log.some((line) => line.startsWith("[warn]") && line.includes("random weights"))).toBe(true);
    expect(result.reports.some((report) => report.kind === "warmStart")).toBe(false);
  }, 60000);

  it("changes nothing in the code of a graph that does not ask for it", () => {
    const code = generateTFJSCode(network().nodes, network().connections, data, options);
    expect(code).not.toContain("dlwayStartModel");
  });
});

describe("planWarmStart, what would start from the saved model, before anything runs", () => {
  it("tells warm layers from fresh ones, and names the reason", async () => {
    const data = dataset();
    const base = await run(generateTFJSCode(network().nodes, network().connections, data, options), data);
    const artifact = await serializeModelArtifact(base.model, { modelName: "base", kind: "model" });
    expect(savedLayers(artifact).map((layer) => layer.name)).toEqual(["L_h1", "L_h2", "L_o"]);

    const same = network();
    const samePlan = planWarmStart(same, estimateModelResources(same.nodes, same.connections), artifact);
    expect(samePlan).toMatchObject({ warm: 3, cold: 0, leftBehind: [] });

    // The head is replaced: a new layer takes the old one's place, and a layer's width changes.
    const swapped: ModelGraph = {
      nodes: [...network({ h2: { units: 12 } }).nodes.filter((candidate) => candidate.id !== "o"), node("o2", "dense", { units: 5, activation: "softmax" })],
      connections: [link("in", "h1"), link("h1", "h2"), link("h2", "o2"), link("o2", "out")],
    };
    const plan = planWarmStart(swapped, estimateModelResources(swapped.nodes, swapped.connections), artifact);
    expect(plan.rows.map((row) => [row.layer, row.status])).toEqual([["L_h1", "warm"], ["L_h2", "cold"], ["L_o2", "cold"]]);
    expect(plan.rows.find((row) => row.layer === "L_h2")!.reason).toMatch(/shape changed \(8 → 6 before, 8 → 12 now\)/);
    expect(plan.rows.find((row) => row.layer === "L_o2")!.reason).toMatch(/new layer/);
    expect(plan.leftBehind).toEqual(["L_o"]);
  }, 60000);

  it("reads the layers of a model whose topology it cannot make sense of as none", () => {
    expect(savedLayers({ topology: null, weightSpecs: [] })).toEqual([]);
    expect(savedLayers({ topology: { config: { layers: [{ class_name: "Dense", config: { name: "x" } }] } }, weightSpecs: [] })).toEqual([]);
  });
});

describe("the estimate with layers frozen", () => {
  it("splits the parameters into trainable and frozen", () => {
    const whole = network();
    const frozen = freezeThrough(whole, "h2");
    const all = estimateModelResources(whole.nodes, whole.connections);
    const split = estimateModelResources(frozen.nodes, frozen.connections);
    expect(all).toMatchObject({ totalParams: 4 * 8 + 8 + 8 * 6 + 6 + 6 * 3 + 3, frozenParams: 0 });
    expect(all.trainableParams).toBe(all.totalParams);
    expect(split.totalParams).toBe(all.totalParams);
    expect(split.frozenParams).toBe(4 * 8 + 8 + 8 * 6 + 6);
    expect(split.trainableParams).toBe(6 * 3 + 3);
    expect(split.perLayerParams.get("h1")?.frozen).toBe(true);
    expect(split.perLayerParams.get("o")?.frozen).toBeUndefined();
  });

  it("holds less while training: frozen weights have no gradient or state, and nothing flows back through a frozen base", () => {
    const whole = network({ h1: { units: 256 }, h2: { units: 256 } });
    const frozen = freezeThrough(whole, "h2");
    const before = estimateTrainingMemory(whole, estimateModelResources(whole.nodes, whole.connections), 64);
    const after = estimateTrainingMemory(frozen, estimateModelResources(frozen.nodes, frozen.connections), 64);
    expect(after.parameterBytes).toBeLessThan(before.parameterBytes);
    expect(after.activationBytes).toBeLessThan(before.activationBytes);
    // The weights of the two frozen layers are held once, not three times.
    const weights = (4 * 256 + 256 + 256 * 256 + 256) * 4;
    const head = (256 * 3 + 3) * 4;
    expect(after.parameterBytes).toBe(weights * 1 + head * 3);
  });

  it("estimates exactly as before for a model with nothing frozen", () => {
    const whole = network();
    const memory = estimateTrainingMemory(whole, estimateModelResources(whole.nodes, whole.connections), 32);
    const again = estimateTrainingMemory(unfreezeAll(whole), estimateModelResources(whole.nodes, whole.connections), 32);
    expect(again).toEqual(memory);
  });
});

describe("freezing from the canvas", () => {
  it("freezes a layer and everything above it, and nothing below", () => {
    const frozen = freezeThrough(network(), "h2");
    expect(frozen.nodes.filter(isFrozen).map((layer) => layer.id).sort()).toEqual(["h1", "h2"]);
    expect(frozen.nodes.find((layer) => layer.id === "o")!.config.trainable).toBe("true");
    expect([...upstreamOf(network(), "o")].sort()).toEqual(["h1", "h2", "in"]);
  });

  it("returns the same graph when nothing would change, so no undo step is recorded", () => {
    const frozen = freezeThrough(network(), "h2");
    expect(freezeThrough(frozen, "h2")).toBe(frozen);
    expect(unfreezeAll(network())).toEqual(network());
    expect(unfreezeAll(frozen).nodes.some(isFrozen)).toBe(false);
  });

  it("treats a layer whose setting was never made, a graph from before it existed, as trainable", () => {
    const old = { id: "d", type: "dense", x: 0, y: 0, config: { units: 4 } } as BuilderNodeData;
    expect(isFrozen(old)).toBe(false);
  });
});

describe("the Keras script", () => {
  it("freezes the same layers", () => {
    const graph = freezeThrough(network(), "h1");
    const python = generatePythonModelCode(graph.nodes, graph.connections, dataset(), options);
    expect(python.code).toMatch(/layers\.Dense\(8,[^\n]*trainable=False\)\(/);
    expect(python.code.match(/trainable=False/g)).toHaveLength(1);
  });
});
