// The layers TF.js has no layer for (plan 19 L, D4). In the browser the Model Builder says so and trains without them; where Train runs on PyTorch (the desktop app,
// ctx.pytorch) it builds them, and the shapes and weight counts on the canvas are the portable format's own, read from compiling the design.

import { describe, expect, it } from "vitest";
import { inferGraphShapes, type ShapeContext } from "@/components/studio/builder/shapes";
import { lowerGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { PYTORCH_ONLY_LAYER_TYPES, PYTORCH_ONLY_SENTENCE } from "@/lib/portable/ir/layerSupport";
import { trainsOnPyTorch } from "@/lib/portable/engine";
import { chain } from "../../portable/graphs";
import { PYTORCH_ONLY_GRAPHS } from "../../portable/pytorchOnlyGraphs";

const onPyTorch: ShapeContext = { pytorch: true };

describe("a layer the browser cannot build", () => {
  it("is said so in the browser, in the words the Deployment tab uses, and the model trains without it", () => {
    expect(trainsOnPyTorch()).toBe(false);
    const report = inferGraphShapes(chain(["input", { shape: "8" }], ["dense", { units: 16 }], ["mish"], ["dense", { units: 3, activation: "softmax" }]));
    const [issue] = report.issues.filter((i) => i.code === "E8");
    expect(issue.nodeId).toBe("n2");
    expect(issue.message).toContain(PYTORCH_ONLY_SENTENCE);
    expect(report.nodes.get("n2")).toMatchObject({ build: "skipped", output: null });
  });

  it("is built where Train runs on PyTorch: no issue, a shape and a weight count", () => {
    const report = inferGraphShapes(chain(["input", { shape: "8" }], ["dense", { units: 16 }], ["mish"], ["rms_norm"], ["dense", { units: 3, activation: "softmax" }]), onPyTorch);
    expect(report.issues).toEqual([]);
    expect(report.nodes.get("n2")).toMatchObject({ build: "built", output: [16], params: 0 });
    expect(report.nodes.get("n3")).toMatchObject({ build: "built", output: [16], params: 16 });
    expect(report.nodes.get("n4")).toMatchObject({ output: [3], params: 16 * 3 + 3 });
  });

  it("gives every PyTorch-only layer the shape and the weights compiling the design gives (the same graphs the ONNX tests export)", () => {
    for (const [name, graph] of PYTORCH_ONLY_GRAPHS) {
      const lowered = lowerGraph(graph);
      expect(lowered.diagnostics.filter((d) => d.severity === "blocker"), name).toEqual([]);
      const report = inferGraphShapes(graph, onPyTorch);
      expect(report.issues.filter((i) => i.severity === "error"), name).toEqual([]);
      for (const node of graph.nodes) {
        const mine = report.nodes.get(node.id);
        const ops = new Set(lowered.opsOfNode.get(node.id) ?? []);
        if (!PYTORCH_ONLY_LAYER_TYPES.has(node.type)) continue;
        expect(mine?.build, `${name}: ${node.type}`).toBe("built");
        expect(mine?.output, `${name}: ${node.type}`).toEqual(lowered.nodeShapes.get(node.id));
        const weights = lowered.parameters.filter((p) => ops.has(p.name.split(".")[0])).reduce((sum, p) => sum + p.shape.reduce((a, b) => a * b, 1), 0);
        expect(mine?.params, `${name}: ${node.type} weights`).toBe(weights);
      }
    }
  });

  it("is checked by the portable format's own rules: GroupNorm with groups that do not divide the features is an error on the layer", () => {
    const report = inferGraphShapes(chain(["input", { shape: "10" }], ["group_norm", { num_groups: 4 }], ["dense", { units: 2 }]), onPyTorch);
    const errors = report.issues.filter((i) => i.severity === "error");
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].nodeId).toBe("n1");
    expect(errors[0].fails).toBe(true);
    expect(report.nodes.get("n1")?.output).toBeNull();
  });

  it("waits, as every layer does, when what feeds it is wrong", () => {
    const report = inferGraphShapes(chain(["input", { shape: "8" }], ["conv2d", {}], ["mish"]), onPyTorch);
    expect(report.nodes.get("n2")).toMatchObject({ output: null, unknown: "upstream" });
    expect(report.issues.every((i) => i.nodeId !== "n2")).toBe(true);
  });
});
