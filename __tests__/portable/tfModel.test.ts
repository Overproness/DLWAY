// The model a native run comes back into: built from the canvas with the browser's own layer text, never evaluated. Held to the browser in three ways:
// the text is read as evaluating it would read it; the topology is the one the browser's generated script builds; and a saved model made from a run's
// weights predicts what the TF.js model they came from predicted.

import * as tf from "@tensorflow/tfjs";
import { describe, expect, it } from "vitest";
import { ATTENTION_TYPES, generateTFJSCode, tfLayer } from "@/components/studio/builder/tfCodeGenerator";
import type { ModelGraph } from "@/components/studio/builder/types";
import { deserializeModelArtifact, serializeModelArtifact } from "@/lib/ml/modelArtifact";
import type { Ir } from "@/lib/portable/schema";
import { tfjsToCanonical, weightsOfArtifact } from "@/lib/portable/weights/convert";
import { TfModelError, artifactFromWeights, buildTfjsModel, readLayerCall } from "@/lib/portable/weights/tfModel";
import { chain } from "./graphs";
import { ORACLE_GRAPHS, build, drawInput, randomize, rng } from "./oracle";

describe("reading the generator's layer text", () => {
  it("reads a factory, numbers, strings, booleans and arrays", () => {
    expect(readLayerCall(`tf.layers.dense({ units: 8, activation: 'relu', useBias: true, kernelInitializer: 'glorotUniform', name: "L_n1" })`)).toEqual({
      factory: "dense",
      config: { units: 8, activation: "relu", useBias: true, kernelInitializer: "glorotUniform", name: "L_n1" },
    });
    expect(readLayerCall("tf.layers.maxPooling2d({ poolSize: [2, 2], inputShape: [28, 28, 1] })")).toEqual({ factory: "maxPooling2d", config: { poolSize: [2, 2], inputShape: [28, 28, 1] } });
    expect(readLayerCall("tf.layers.add()")).toEqual({ factory: "add", config: undefined });
    expect(readLayerCall("tf.layers.flatten({})")).toEqual({ factory: "flatten", config: {} });
    expect(readLayerCall("tf.layers.leakyReLU({ alpha: 0.2 })").config).toEqual({ alpha: 0.2 });
    expect(readLayerCall("tf.layers.softmax({ axis: -1 })").config).toEqual({ axis: -1 });
    expect(readLayerCall("tf.layers.dropout({ rate: 1e-3, x: .5, y: null })").config).toEqual({ rate: 0.001, x: 0.5, y: null });
    expect(readLayerCall(`tf.layers.dense({ name: "a\\"b\\\\c\\u0041" })`).config).toEqual({ name: 'a"b\\cA' });
  });

  it.each([
    ["code that is not a layer", "console.log(1)"],
    ["another namespace", "tf.sequential({})"],
    ["a function call inside", "tf.layers.dense({ units: foo() })"],
    ["an identifier as a value", "tf.layers.dense({ units: abc })"],
    ["NaN, as an empty setting would write", "tf.layers.dense({ units: NaN })"],
    ["a comment", "// note\ntf.layers.dense({ units: 4 })"],
    ["more after the call", "tf.layers.dense({ units: 4 }).apply(x)"],
    ["a template string", "tf.layers.dense({ name: `a` })"],
    ["an unterminated string", "tf.layers.dense({ name: 'a })"],
    ["a missing bracket", "tf.layers.dense({ units: [1, 2 })"],
  ])("refuses %s", (_what, text) => {
    expect(() => readLayerCall(text)).toThrow(TfModelError);
  });
});

/** `tf` with every layer factory replaced by one that returns what it was called with, to see what evaluating a layer's text would do. */
const capture = { layers: new Proxy({}, { get: (_target, factory: string) => (config?: unknown) => ({ factory, config }) }) };

const MODULE = new Set(["input", "output", "cross_entropy", "mse_loss", "bce_loss", "adam", "adamw", "sgd", "rmsprop", "comment", "group_box"]);

/** Zeroes out the names TF.js made up (the same layer gets `dense_Dense1` in one model and `dense_Dense7` in the next). */
function normalised(model: tf.LayersModel): string {
  let text = model.toJSON(undefined, true) as string;
  const named = (name: string) => /^L_/.test(name);
  model.layers.forEach((layer, i) => {
    if (!named(layer.name)) text = text.split(`"${layer.name}"`).join(`"layer_${i}"`);
  });
  // a bidirectional wrapper's inner layer is counted the same way (`lstm_LSTM3`)
  return text.replace(/"name":"(sequential|model)_?\d+"/, '"name":"model"').replace(/"name":"(lstm|gru)_(LSTM|GRU)\d+"/g, '"name":"inner"');
}

/** The model the browser builds: the part of the script generateTFJSCode writes that comes before `model.compile`, run. */
function browserModel(graph: ModelGraph): tf.LayersModel {
  const script = generateTFJSCode(graph.nodes, graph.connections);
  const upToCompile = script.slice(0, script.indexOf("model.compile({"));
  return new Function("require", `${upToCompile}\nreturn model;`)(() => tf) as tf.LayersModel;
}

describe.each(ORACLE_GRAPHS.map(([name], i) => [name, i] as const))("%s", (_name, index) => {
  const graph = ORACLE_GRAPHS[index][1];

  it("reads every layer exactly as evaluating its text would", () => {
    // An attention node is not a factory call (it is the helper's function), so there is no text of that kind to compare: the topology test holds its layers to the browser's.
    for (const node of graph.nodes.filter((n) => !MODULE.has(n.type) && !ATTENTION_TYPES.has(n.type))) {
      const text = tfLayer(node, false);
      const evaluated = new Function("tf", `return ${text};`)(capture) as { factory: string; config: unknown };
      expect(readLayerCall(text), node.type).toEqual(evaluated);
    }
  });

  it("builds the topology the browser's generated script builds", () => {
    const ours = buildTfjsModel(tf, graph).model;
    expect(normalised(ours)).toBe(normalised(browserModel(graph)));
  });

  it("makes a saved model that predicts what the model its weights came from predicted", async () => {
    const original = build(graph);
    randomize(original.model, rng(900 + index));
    const source = await serializeModelArtifact(original.model, { modelName: "src", kind: "model" });
    const canonical = tfjsToCanonical(weightsOfArtifact(source), original.ir);
    if (!canonical.ok) throw new Error(canonical.problems.join("; "));

    const image = original.inputShape.length > 1;
    const ir = { ...original.ir, data: { task: "classification", features: image ? { image: { column: "media_ref", shape: original.inputShape } } : original.inputShape.length === 1 ? Array.from({ length: original.inputShape[0] }, (_, i) => `f${i}`) : ["f"], target: "label", classes: ["a", "b"], split: { column: "split" } } } as unknown as Ir;
    const made = await artifactFromWeights({ tf, design: graph, ir, tensors: canonical.tensors, modelName: "back", serialize: serializeModelArtifact });
    if (!made.ok) throw new Error(made.problems.join("; "));
    expect(made.artifact.modelName).toBe("back");
    expect(made.artifact.classNames).toEqual(["a", "b"]);
    expect(made.artifact.inputShape).toEqual(original.inputShape);

    const next = rng(31);
    const size = original.inputShape.reduce((a, b) => a * b, 1);
    const x = tf.tensor(Float32Array.from({ length: 5 * size }, () => drawInput(original.ir, next)), [5, ...original.inputShape]);
    const reloaded = await deserializeModelArtifact(made.artifact);
    const want = (original.model.predict(x) as tf.Tensor).dataSync();
    const got = (reloaded.predict(x) as tf.Tensor).dataSync();
    expect(got.length).toBe(want.length);
    for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i]), `output ${i}`).toBeLessThan(1e-6);
  });
});

describe("what it refuses", () => {
  it("reports a weight the model does not have rather than loading half a model", async () => {
    const original = build(ORACLE_GRAPHS[2][1]);
    const source = await serializeModelArtifact(original.model, { modelName: "src", kind: "model" });
    const canonical = tfjsToCanonical(weightsOfArtifact(source), original.ir);
    if (!canonical.ok) throw new Error(canonical.problems.join("; "));
    const ir = { ...original.ir, data: { task: "classification", features: ["f0"], target: "label", classes: ["a", "b"], split: { column: "split" } } } as unknown as Ir;
    // A design with one layer fewer than the weights are for.
    const smaller = { nodes: ORACLE_GRAPHS[2][1].nodes.slice(0, 3), connections: ORACLE_GRAPHS[2][1].connections.slice(0, 2) };
    const made = await artifactFromWeights({ tf, design: smaller, ir, tensors: canonical.tensors, modelName: "x", serialize: serializeModelArtifact });
    expect(made.ok).toBe(false);
    if (!made.ok) expect(made.problems.join(" ")).toMatch(/no weight L_/);
  });

  it("refuses a design with no Input shape or no layers", () => {
    expect(() => buildTfjsModel(tf, { nodes: [], connections: [] })).toThrow(/Input layer has no shape/);
    const noLayers = chain(["input", { shape: "4" }]);
    expect(() => buildTfjsModel(tf, noLayers)).toThrow(/no layers/);
  });
});
