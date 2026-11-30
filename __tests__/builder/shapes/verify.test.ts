// Tier two: the model built by TensorFlow.js from the generated code, against the engine. The "worker" here is Node running the same script with the real library.

import * as tf from "@tensorflow/tfjs";
import { afterEach, describe, expect, it } from "vitest";
import { RULES } from "@/components/studio/builder/shapes/rules";
import { compareWithEngine, describeDifference, parseBuildReport, readMismatchLog, recordMismatch, verifyWithTfjs, type TfjsBuildRunner } from "@/components/studio/builder/shapes/verify";
import { inferGraphShapes } from "@/components/studio/builder/shapes";
import { generateTFJSCode, BUILD_REPORT_MARK } from "@/components/studio/builder/tfCodeGenerator";
import { instantiateTemplate, TEMPLATES } from "@/components/studio/builder/templates";
import type { ModelGraph } from "@/components/studio/builder/types";
import { chain, classificationHead, withNode } from "../../portable/graphs";

/** What the TF.js worker does for a script: run it with the real library, hand back what it prints. */
const nodeRunner: TfjsBuildRunner = async (code, onOutput) => {
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...args: string[]) => (...values: unknown[]) => Promise<void>;
  const log = (...parts: unknown[]) => onOutput(parts.map(String).join(" "));
  await new AsyncFunction("require", "console", code)((name: string) => (name === "@tensorflow/tfjs" ? tf : undefined), { log });
};

const cheap = (graph: ModelGraph): ModelGraph => ({
  ...graph,
  nodes: graph.nodes.map((n) => ({ ...n, config: { ...n.config, kernelInitializer: "zeros", recurrentInitializer: "zeros", embeddingsInitializer: "zeros" } })),
});

describe("the build-only script", () => {
  it("builds the model, names every layer, reports each and stops before any data or training", () => {
    const graph = chain(["input", { shape: "8,8,1" }], ["conv2d", { out_channels: 2, kernel_size: 3 }], ["max_pool2d", {}], ["flatten"], ["dense", { units: 3, activation: "softmax" }]);
    const code = generateTFJSCode(graph.nodes, graph.connections, null, { buildOnly: true });
    expect(code).toContain(BUILD_REPORT_MARK);
    expect(code).toContain('name: "S_n2"');
    expect(code).toContain('name: "L_n1"');
    expect(code).not.toMatch(/model\.fit|model\.compile|dlway\./);
  });

  it("reads back what it printed", () => {
    expect(parseBuildReport(["noise", `${BUILD_REPORT_MARK}[{"name":"L_n1","shape":[null,3],"params":8}]`])).toEqual([{ name: "L_n1", shape: [null, 3], params: 8 }]);
    expect(parseBuildReport(["nothing here"])).toBeNull();
    expect(parseBuildReport([`${BUILD_REPORT_MARK}{broken`])).toBeNull();
  });
});

describe("verifyWithTfjs", () => {
  it("agrees for the nine templates that build, layer by layer", async () => {
    for (const template of TEMPLATES) {
      const { nodes, connections } = instantiateTemplate(template);
      if (nodes.some((n) => n.type.startsWith("hf_") || n.type === "transformer_encoder" || n.type === "positional_encoding") || nodes.filter((n) => n.type === "input").length !== 1) continue;
      const result = await verifyWithTfjs({ graph: cheap({ nodes, connections }), run: nodeRunner });
      expect(result, template.name).toMatchObject({ status: "agree" });
    }
  });

  it("catches a deliberately broken rule, and says which layer and what TF.js built", async () => {
    const graph = chain(["input", { shape: "6" }], ["dense", { units: 4 }], ["dense", { units: 2 }]);
    const real = RULES.dense;
    RULES.dense = (input) => ({ ...real(input), output: [(real(input).output as number[])[0] + 1] });
    try {
      const result = await verifyWithTfjs({ graph, run: nodeRunner, names: (id) => `Layer ${id}` });
      expect(result.status).toBe("differ");
      if (result.status === "differ") {
        expect(result.differences[0]).toMatchObject({ nodeId: "n1", engine: [5], tfjs: [4] });
        expect(describeDifference(result.differences[0])).toBe("Layer n1: TF.js builds 4, the checker said 5");
      }
    } finally {
      RULES.dense = real;
    }
  });

  it("reports weights that differ even when the shape does not", () => {
    const graph = chain(["input", { shape: "6" }], ["dense", { units: 4 }]);
    const report = inferGraphShapes(graph);
    const differences = compareWithEngine(graph, report, [{ name: "L_n1", shape: [null, 4], params: 99 }], (id) => id);
    expect(differences).toEqual([{ nodeId: "n1", layer: "n1", engine: [4], tfjs: [4], weights: { engine: 28, tfjs: 99 } }]);
  });

  it("says TF.js refused a model the checker passed (a gap), and that both refused one they agree is wrong", async () => {
    const fine = chain(["input", { shape: "6" }], ["dense", { units: 4 }]);
    const refuses: TfjsBuildRunner = async () => {
      throw new Error("Input 0 is incompatible with layer: expected ndim=3");
    };
    expect(await verifyWithTfjs({ graph: fine, run: refuses })).toMatchObject({ status: "tfjs-refused", message: expect.stringContaining("incompatible") });
    const broken = chain(["input", { shape: "784" }], ["conv2d", {}]);
    expect(await verifyWithTfjs({ graph: broken, run: refuses })).toMatchObject({ status: "agree-on-error" });
  });

  it("says nothing could be asked when the worker does not start or the graph is not one it checks", async () => {
    const down: TfjsBuildRunner = async () => {
      throw new Error("TF.js worker failed to initialize.");
    };
    expect(await verifyWithTfjs({ graph: chain(["input", { shape: "6" }], ["dense", { units: 4 }]), run: down })).toMatchObject({ status: "unavailable" });
    expect(await verifyWithTfjs({ graph: chain(["input", {}], ["linear_regression", {}]), run: nodeRunner })).toMatchObject({ status: "unavailable" });
  });

  it("still agrees through a stacked, bidirectional recurrent layer, whose last layer is the node's output", async () => {
    const graph = cheap(chain(["input", { shape: "5,3" }], ["lstm", { hidden_size: 4, num_layers: 2, bidirectional: "true", return_sequences: "true" }], ["flatten"]));
    expect(await verifyWithTfjs({ graph, run: nodeRunner })).toMatchObject({ status: "agree" });
  });
});

describe("the local mismatch log", () => {
  const memory = () => {
    const store = new Map<string, string>();
    return { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
  };

  it("keeps what differed, in this browser, and no more than fifty entries", () => {
    const storage = memory();
    recordMismatch({ status: "differ", layers: 2, differences: [{ nodeId: "a", layer: "Dense 1", engine: [5], tfjs: [4] }] }, storage);
    expect(readMismatchLog(storage)).toMatchObject([{ kind: "differ", text: "Dense 1: TF.js builds 4, the checker said 5" }]);
    for (let i = 0; i < 60; i++) recordMismatch({ status: "tfjs-refused", message: `refused ${i}` }, storage);
    expect(readMismatchLog(storage)).toHaveLength(50);
    recordMismatch({ status: "agree", layers: 1 }, storage);
    expect(readMismatchLog(storage)).toHaveLength(50);
  });

  it("is quiet when storage is not there", () => {
    expect(() => recordMismatch({ status: "tfjs-refused", message: "x" }, null)).not.toThrow();
    expect(readMismatchLog(null)).toEqual([]);
  });
});

void withNode;
void classificationHead;
