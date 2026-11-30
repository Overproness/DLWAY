// The engine is held to the rest of the Builder: every layer the registry has is accounted for, the layers it says the browser skips are the ones the code
// generator really has no layer for, and it is fast enough to run on every edit.

import { describe, expect, it } from "vitest";
import { getDefaultConfig, LAYER_REGISTRY } from "@/components/studio/builder/layerRegistry";
import { RULES, SKIPPED_TYPES, UNCHECKED_TYPES, inferGraphShapes } from "@/components/studio/builder/shapes";
import { tfLayers } from "@/components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection, ModelGraph } from "@/components/studio/builder/types";

const node = (type: string): BuilderNodeData => ({ id: "n", type, x: 0, y: 0, config: getDefaultConfig(type) });

describe("coverage", () => {
  it("has a rule, or an explicit reason it has none, for every layer in the registry", () => {
    const missing = LAYER_REGISTRY.map((layer) => layer.type).filter((type) => !RULES[type] && !UNCHECKED_TYPES.has(type));
    expect(missing).toEqual([]);
    // And nothing is listed that the registry does not have.
    const known = new Set(LAYER_REGISTRY.map((layer) => layer.type));
    expect([...Object.keys(RULES), ...UNCHECKED_TYPES].filter((type) => !known.has(type))).toEqual([]);
  });

  it("calls a layer skipped exactly when the code generator has no layer for it", () => {
    // (A loss, an optimizer or a note is not a layer, and the generator reads those elsewhere.)
    const layers = LAYER_REGISTRY.filter((layer) => !["Loss", "Optimizer", "Utility"].includes(layer.category));
    const withoutLayer = layers.map((layer) => layer.type).filter((type) => tfLayers(node(type), false)[0].startsWith("/*"));
    // The classical and Hugging Face blocks have no layer either, and are the engine's UNCHECKED set; every other one must be skipped here.
    expect(withoutLayer.filter((type) => !UNCHECKED_TYPES.has(type)).sort()).toEqual([...SKIPPED_TYPES].sort());
  });

  it("is quick: a 200-layer graph in a couple of milliseconds", () => {
    const nodes: BuilderNodeData[] = [{ id: "in", type: "input", x: 0, y: 0, config: { shape: "32" } }];
    const connections: Connection[] = [];
    for (let i = 1; i <= 199; i++) {
      nodes.push({ id: `d${i}`, type: i % 3 === 0 ? "relu" : "dense", x: 0, y: i * 80, config: { units: 32, activation: "relu" } });
      connections.push({ id: `c${i}`, fromNode: i === 1 ? "in" : `d${i - 1}`, fromPort: 0, toNode: `d${i}`, toPort: 0 });
    }
    const graph: ModelGraph = { nodes, connections };
    inferGraphShapes(graph);
    const times = Array.from({ length: 20 }, () => {
      const start = performance.now();
      inferGraphShapes(graph);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    // The plan's budget is 2 ms on a developer's machine; a loaded test runner gets some room.
    expect(times[10]).toBeLessThan(15);
  });
});
