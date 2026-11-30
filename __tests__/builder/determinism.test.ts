// A run that can be done again (M4, Phase 0): the same seed on the same data trains to the same weights, a different seed to different ones, and the seed of one layer's starting weights does
// not move when a layer is added somewhere else. Runs the generated script for real, with TensorFlow.js on the CPU.

import { describe, expect, it } from "vitest";
import { generateTFJSCode, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";
import { TfjsClient } from "../../lib/runtime/tfjsClient";
import { tfScriptWorkerFactory } from "../helpers/tfNodeWorker";
import { slotSeed } from "../../lib/repro/seed";

const FEATURES = ["a", "b"];
const rows = Array.from({ length: 60 }, (_, i) => ({ a: (i % 7) / 7, b: (i % 5) / 5 + (i % 2) * 0.3, label: i % 2 === 0 ? "yes" : "no", split: i % 6 === 0 ? "val" : "train" }));
const dataset: BoundDataset = { name: "toy", headers: [...FEATURES, "label", "split"], rows: rows.map((r) => [r.a, r.b, r.label, r.split]), records: rows };

type Stack = { type: string; config: Record<string, string | number> }[];
function graph(stack: Stack): { nodes: BuilderNodeData[]; connections: Connection[] } {
  const nodes: BuilderNodeData[] = [
    { id: "in1", type: "input", x: 0, y: 0, config: { shape: 2 } },
    ...stack.map((layer, i): BuilderNodeData => ({ id: `n${i + 1}`, type: layer.type as BuilderNodeData["type"], x: 0, y: 0, config: layer.config })),
    { id: "out1", type: "output", x: 0, y: 0, config: { targetColumn: "label", taskType: "classification" } },
  ];
  const ids = ["in1", ...stack.map((_, i) => `n${i + 1}`), "out1"];
  const connections: Connection[] = ids.slice(1).map((to, i) => ({ id: `c${i}`, fromNode: ids[i], fromPort: 0, toNode: to, toPort: 0 }));
  return { nodes, connections };
}

const SMALL: Stack = [
  { type: "dense", config: { units: 6, activation: "relu" } },
  { type: "dropout", config: { p: 0.3 } },
  { type: "dense", config: { units: 2, activation: "softmax" } },
];

const preamble = `const hubData = ${JSON.stringify(rows)};\nconst dataHeaders = ${JSON.stringify(dataset.headers)};\nconst dataName = "toy";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\n`;

async function train(stack: Stack, options: { seed?: number } = {}): Promise<{ weights: string; info: Record<string, unknown>; output: string[] }> {
  const { nodes, connections } = graph(stack);
  const code = generateTFJSCode(nodes, connections, dataset, { epochs: 3, batchSize: 8, shuffle: true, ...options });
  const client = new TfjsClient({ workerFactory: tfScriptWorkerFactory() });
  client.spawn();
  await client.waitUntilReady();
  let weights = "";
  let info: Record<string, unknown> = {};
  const output: string[] = [];
  const before = Math.random;
  await client.run({ code: preamble + code, captureModelArtifacts: true }, {
    onOutput: (text) => output.push(text),
    onRunInfo: (next) => (info = { ...info, ...next }),
    onModelArtifact: ({ artifact }) => (weights = (artifact as { weightDataBase64: string }).weightDataBase64),
  });
  client.terminate();
  // the seeded generator is gone when the run ends
  expect(Math.random).toBe(before);
  return { weights, info, output };
}

describe("a seeded run (M4)", () => {
  it("trains to exactly the same weights from the same seed, dropout and shuffle included", async () => {
    const first = await train(SMALL, { seed: 1234 });
    const second = await train(SMALL, { seed: 1234 });
    expect(first.weights.length).toBeGreaterThan(20);
    expect(second.weights).toBe(first.weights);
    expect(first.info.seed).toBe(1234);
  }, 60000);

  it("trains to other weights from another seed", async () => {
    const one = await train(SMALL, { seed: 1 });
    const two = await train(SMALL, { seed: 2 });
    expect(two.weights).not.toBe(one.weights);
  }, 60000);

  it("is not repeatable when no seed is given (the code is what it always was)", async () => {
    const one = await train(SMALL);
    const two = await train(SMALL);
    expect(one.info.seed).toBeUndefined();
    expect(two.weights).not.toBe(one.weights);
  }, 60000);
});

describe("seeding the generated code", () => {
  const code = (stack: Stack, seed?: number) => {
    const { nodes, connections } = graph(stack);
    return generateTFJSCode(nodes, connections, dataset, { epochs: 2, ...(seed === undefined ? null : { seed }) });
  };

  it("writes nothing about a seed when there is none, so the code is what it was", () => {
    expect(code(SMALL)).not.toContain("seedRandom");
    expect(code(SMALL)).not.toContain("tf.initializers");
  });

  it("seeds the run first, and gives every weighted layer an initializer seeded from the run's seed, the layer's id and the weight", () => {
    const seeded = code(SMALL, 77);
    expect(seeded).toContain("dlway.seedRandom(77)");
    expect(seeded.indexOf("dlway.seedRandom(77)")).toBeLessThan(seeded.indexOf("tf.sequential"));
    expect(seeded).toContain(`kernelInitializer: tf.initializers.glorotUniform({ seed: ${slotSeed(77, "n1", "kernelInitializer")} })`);
    expect(seeded).toContain(`kernelInitializer: tf.initializers.glorotUniform({ seed: ${slotSeed(77, "n3", "kernelInitializer")} })`);
    // zeros have nothing to draw
    expect(seeded).toContain("biasInitializer: 'zeros'");
  });

  it("keeps a layer's seed when a layer is added elsewhere (the seed follows the layer's id, not its place)", () => {
    const base = code(SMALL, 77);
    const longer = code([{ type: "dense", config: { units: 6, activation: "relu" } }, { type: "dense", config: { units: 4, activation: "relu" } }, ...SMALL.slice(1)], 77);
    const seedOf = (text: string, id: string) => text.match(new RegExp(`seed: ${slotSeed(77, id, "kernelInitializer")}`));
    expect(seedOf(base, "n1")).not.toBeNull();
    expect(seedOf(longer, "n1")).not.toBeNull();
  });

  it("gives the layers different seeds", () => {
    expect(slotSeed(5, "n1", "kernelInitializer")).not.toBe(slotSeed(5, "n2", "kernelInitializer"));
    expect(slotSeed(5, "n1", "kernelInitializer")).not.toBe(slotSeed(5, "n1", "recurrentInitializer"));
    expect(slotSeed(5, "n1", "kernelInitializer")).not.toBe(slotSeed(6, "n1", "kernelInitializer"));
    expect(slotSeed(5, "n1", "kernelInitializer")).toBeGreaterThan(0);
  });

  it("seeds a recurrent stack's layers apart, and leaves a bidirectional layer to the run's generator", () => {
    const stacked = code([{ type: "lstm", config: { hidden_size: 4, num_layers: 2 } }], 9);
    expect(stacked).toContain(`seed: ${slotSeed(9, "n1", "0.kernelInitializer")}`);
    expect(stacked).toContain(`seed: ${slotSeed(9, "n1", "1.kernelInitializer")}`);
    const both = code([{ type: "lstm", config: { hidden_size: 4, bidirectional: "true" } }], 9);
    expect(both).not.toContain("tf.initializers");
  });

  it("passes the seed to a classical model, and keeps its own default without one", () => {
    const nodes: BuilderNodeData[] = [{ id: "m1", type: "logistic_regression", x: 0, y: 0, config: {} }];
    const withSeed = generateTFJSCode(nodes, [], dataset, { seed: 5 });
    const without = generateTFJSCode(nodes, [], dataset);
    expect(withSeed).toContain("const __SEED = 5;");
    expect(without).toContain("const __SEED = 42;");
  });
});
