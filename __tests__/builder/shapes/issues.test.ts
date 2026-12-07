// What the engine says is wrong, in what words, and that the fix it offers does what it says. Each issue code has a case that raises it and a case that does not;
// each primary fix is applied to the graph and the issue is gone (or has moved to a later place); one cause is one mark.

import { describe, expect, it } from "vitest";
import { applyGraphFix, inferGraphShapes, trialIds, type GraphFix, type ShapeContext, type ShapeIssue } from "@/components/studio/builder/shapes";
import type { ModelGraph } from "@/components/studio/builder/types";
import { chain, classificationHead, configured, template, withNode } from "../../portable/graphs";

const head = (classes: number): ShapeContext => ({ head: { targetColumn: "label", taskType: "classification", classes }, datasetName: "digits" });
const withOutput = (graph: ModelGraph, from: string): ModelGraph => withNode(graph, { id: "out", type: "output", config: classificationHead() }, [from]);
const issuesOf = (graph: ModelGraph, ctx: ShapeContext = {}) => inferGraphShapes(graph, ctx).issues;
const byCode = (issues: ShapeIssue[], code: string) => issues.filter((i) => i.code === code);

/** Applies a fix and says whether the issue it was for is gone. */
function mends(graph: ModelGraph, issue: ShapeIssue, fix: GraphFix, ctx: ShapeContext = {}) {
  const next = applyGraphFix(graph, fix, trialIds());
  expect(next, fix.label).not.toBeNull();
  const after = inferGraphShapes(next!, ctx).issues;
  return { next: next!, after, gone: !after.some((i) => i.code === issue.code && i.nodeId === issue.nodeId) };
}

describe("E1: a layer fed the wrong number of axes", () => {
  it("says what Conv2D needs and what it gets, and offers a Reshape to the picture's size", () => {
    const graph = chain(["input", { shape: "784" }], ["conv2d", { out_channels: 8, kernel_size: 3 }]);
    const ctx: ShapeContext = { imageShape: [28, 28, 1] };
    const [issue] = byCode(issuesOf(graph, ctx), "E1");
    expect(issue).toMatchObject({ code: "E1", severity: "error", nodeId: "n1", connectionId: "c0", fails: true });
    expect(issue.message).toBe("Conv2D needs an image-shaped input (height × width × channels). It gets 784 numbers in a row. Reshape them first.");
    expect(issue.fixes[0]).toMatchObject({ kind: "insert", label: "Insert Reshape to 28 × 28 × 1", layer: "reshape", config: { shape: "28,28,1" } });
    const { gone, next } = mends(graph, issue, issue.fixes[0], ctx);
    expect(gone).toBe(true);
    expect(inferGraphShapes(next, ctx).nodes.get("n1")!.output).toEqual([28, 28, 8]);
  });

  it("works a square or a column out when the data names no picture size", () => {
    const square = byCode(issuesOf(chain(["input", { shape: "64" }], ["conv2d", {}])), "E1")[0];
    expect(square.fixes[0]).toMatchObject({ label: "Insert Reshape to 8 × 8 × 1" });
    const column = byCode(issuesOf(chain(["input", { shape: "10" }], ["conv2d", {}])), "E1")[0];
    expect(column.fixes[0]).toMatchObject({ label: "Insert Reshape to 10 × 1 × 1" });
  });

  it("offers a sequence for a recurrent layer fed a flat vector, and nothing for a rank no fix reaches", () => {
    const lstm = byCode(issuesOf(chain(["input", { shape: "12" }], ["lstm", {}])), "E1")[0];
    expect(lstm.message).toContain("LSTM needs a sequence (steps × features). It gets 12 numbers in a row.");
    expect(lstm.fixes[0]).toMatchObject({ label: "Insert Reshape to 12 × 1", config: { shape: "12,1" } });
    expect(byCode(issuesOf(chain(["input", { shape: "4,4,2" }], ["lstm", {}])), "E1")[0].fixes).toEqual([]);
  });

  it("is not raised for a layer that gets what it needs", () => {
    expect(issuesOf(chain(["input", { shape: "8,8,3" }], ["conv2d", {}], ["max_pool2d", {}], ["global_avg_pool2d"], ["dense", { units: 4 }]))).toEqual([]);
  });
});

describe("E2: a Dense on a grid, and the model that ends in one", () => {
  const cnn = (): ModelGraph => {
    const full = template("Simple CNN (MNIST)");
    const flatten = full.nodes.find((n) => n.type === "flatten")!;
    return applyGraphFix(full, { kind: "remove", label: "x", nodeId: flatten.id }, trialIds())!;
  };

  it("turns the connection amber at the Dense, and red at the end of the model, in the demo's words", () => {
    const base = cnn();
    const last = base.nodes.filter((n) => n.type === "dense").pop()!;
    const graph = withOutput(base, last.id);
    const report = inferGraphShapes(graph, head(10));
    const dense1 = report.issues.find((i) => i.code === "E2")!;
    expect(dense1.severity).toBe("warning");
    expect(dense1.message).toContain("Dense 1 gets a 7 × 7 grid with 64 channels and works on each of its 49 positions separately");
    expect(dense1.message).toContain("Put a Flatten (→ 3,136) or a GlobalAvgPool2D (→ 64) before it.");
    const end = report.issues.find((i) => i.code === "E6")!;
    expect(end.severity).toBe("error");
    expect(end.message).toBe("The model ends in 7 × 7 × 10 numbers per example, but target “label” needs 10 (one per class).");
    expect(end.connectionId).toBeDefined();
    // Amber on the way in, red at the end.
    expect(report.edges.get(dense1.connectionId!)!.severity).toBe("warning");
    expect(report.edges.get(end.connectionId!)!.severity).toBe("error");
  });

  it("is mended by one Flatten before Dense 1: both marks go, and Dense 1 shows 3,136 numbers in and 401,536 weights", () => {
    const base = cnn();
    const last = base.nodes.filter((n) => n.type === "dense").pop()!;
    const graph = withOutput(base, last.id);
    const report = inferGraphShapes(graph, head(10));
    const dense1 = report.issues.find((i) => i.code === "E2")!;
    expect(dense1.fixes[0]).toMatchObject({ kind: "insert", label: "Insert Flatten", layer: "flatten" });
    const { next, after } = mends(graph, dense1, dense1.fixes[0], head(10));
    expect(after).toEqual([]);
    const fixed = inferGraphShapes(next, head(10));
    const firstDense = next.nodes.filter((n) => n.type === "dense")[0];
    expect(fixed.nodes.get(firstDense.id)).toMatchObject({ inputs: [[3136]], output: [128], params: 401536 });
  });

  it("offers the same mend from the end of the model, and a GlobalAvgPool2D as the other choice at the Dense", () => {
    const base = cnn();
    const graph = withOutput(base, base.nodes.filter((n) => n.type === "dense").pop()!.id);
    const report = inferGraphShapes(graph, head(10));
    expect(report.issues.find((i) => i.code === "E6")!.fixes[0].label).toBe("Insert Flatten before Dense 1");
    expect(report.issues.find((i) => i.code === "E2")!.fixes.map((f) => f.label)).toEqual(["Insert Flatten", "Insert GlobalAvgPool2D"]);
  });

  it("is only a warning on its own, since a Dense on every position is sometimes meant", () => {
    const [issue] = issuesOf(chain(["input", { shape: "6,4" }], ["dense", { units: 3 }]));
    expect(issue).toMatchObject({ code: "E2", severity: "warning", fails: false });
  });
});

describe("E3: a window with nothing left to move over", () => {
  it("names the pooling layer, the grid it gets and the window, and is mended by taking the layer out or by same padding before it", () => {
    const graph = chain(["input", { shape: "5,5,1" }], ["conv2d", { kernel_size: 3, padding: "valid" }], ["conv2d", { kernel_size: 3, padding: "valid" }], ["max_pool2d", { kernel_size: 2 }]);
    const [issue] = byCode(issuesOf(graph), "E3");
    expect(issue.message).toContain("MaxPool2D gets a 1 × 1 grid with 32 channels, smaller than its 2 × 2 window");
    expect(issue.fixes.map((f) => f.label)).toEqual(["Remove MaxPool2D", "Use same padding in the convolution before it"]);
    for (const fix of issue.fixes) expect(mends(graph, issue, fix).gone, fix.label).toBe(true);
  });

  it("is not raised when the window fits", () => {
    expect(byCode(issuesOf(chain(["input", { shape: "8,8,1" }], ["conv2d", { padding: "valid" }], ["max_pool2d", {}])), "E3")).toEqual([]);
  });
});

describe("E4: merges whose inputs do not fit", () => {
  const resnet = () => configured(template("ResNet Block"), "t3", { out_channels: 32 });

  it("says an Add adds 32 to 64 channels, and offers to widen the branch or to project the shortcut", () => {
    const graph = resnet();
    const [issue] = byCode(issuesOf(graph), "E4");
    expect(issue.nodeId).toBe("t5");
    expect(issue.message).toContain("Add adds 32 × 32 × 32 to 32 × 32 × 64. Both inputs must be the same shape.");
    expect(issue.fixes.map((f) => f.label)).toEqual(["Give the narrower branch 64 filters", "Insert a 1 × 1 Conv2D with 64 filters on the 32-channel input"]);
    for (const fix of issue.fixes) expect(mends(graph, issue, fix).gone, fix.label).toBe(true);
  });

  it("joins on the channel axis, and refuses a join whose other sizes differ, offering a pool when one side is twice the other", () => {
    let graph = chain(["input", { shape: "8,8,1" }], ["conv2d", { out_channels: 2, kernel_size: 1 }]);
    graph = withNode(graph, { id: "pool", type: "max_pool2d", config: { kernel_size: 2, stride: 2 } }, ["n1"]);
    graph = withNode(graph, { id: "cat", type: "concatenate", config: { axis: -1 } }, ["n1", "pool"]);
    const [issue] = byCode(issuesOf(graph), "E4");
    expect(issue.message).toContain("Concatenate joins 8 × 8 × 2 with 4 × 4 × 2, but everything except the joined axis must match");
    expect(issue.fixes[0]).toMatchObject({ kind: "insert", layer: "max_pool2d", label: "Insert MaxPool2D (2) on the larger input" });
    expect(mends(graph, issue, issue.fixes[0]).gone).toBe(true);
    const joined = withNode(chain(["input", { shape: "4,4,1" }], ["conv2d", { out_channels: 2, kernel_size: 1 }]), { id: "b", type: "conv2d", config: { out_channels: 3, kernel_size: 1 } }, ["n0"]);
    const ok = withNode(joined, { id: "cat", type: "concatenate", config: { axis: -1 } }, ["n1", "b"]);
    expect(inferGraphShapes(ok).nodes.get("cat")!.output).toEqual([4, 4, 5]);
    expect(issuesOf(ok)).toEqual([]);
  });
});

describe("E5: a Reshape that does not hold what it gets", () => {
  it("says what it asks for and what it gets, and offers a size that would hold them", () => {
    const graph = chain(["input", { shape: "784" }], ["reshape", { shape: "16,16" }]);
    const [issue] = byCode(issuesOf(graph), "E5");
    expect(issue.message).toBe("Reshape asks for 16 × 16 (256 numbers) but gets 784. 28 × 28 would hold them.");
    expect(issue.fixes[0]).toMatchObject({ kind: "set", key: "shape", value: "28,28" });
    expect(mends(graph, issue, issue.fixes[0]).gone).toBe(true);
  });

  it("refuses two -1s and a size of zero", () => {
    expect(byCode(issuesOf(chain(["input", { shape: "12" }], ["reshape", { shape: "-1,-1" }])), "E5")[0].message).toContain("more than one -1");
    expect(byCode(issuesOf(chain(["input", { shape: "12" }], ["reshape", { shape: "0,12" }])), "E5")).toHaveLength(1);
  });
});

describe("E6: the end of the model against the target", () => {
  it("asks for a Dense of the right size when the model ends in a layer with no units of its own", () => {
    const graph = withOutput(chain(["input", { shape: "20" }], ["dense", { units: 5 }], ["dropout", {}]), "n2");
    const [issue] = byCode(issuesOf(graph, head(3)), "E6");
    expect(issue.message).toBe("The model ends in 5 numbers per example, but target “label” needs 3 (one per class).");
    expect(issue.fixes[0]).toMatchObject({ kind: "insert", layer: "dense", config: { units: 3, activation: "softmax" } });
    expect(mends(graph, issue, issue.fixes[0], head(3)).after).toEqual([]);
  });

  it("leaves a final Dense with the wrong units to validateGraph, which has the one-field fix", () => {
    const graph = withOutput(chain(["input", { shape: "20" }], ["dense", { units: 5, activation: "softmax" }]), "n1");
    expect(byCode(issuesOf(graph, head(3)), "E6")).toEqual([]);
  });

  it("is quiet without a target to check against, and when the model ends as it should", () => {
    expect(issuesOf(withOutput(chain(["input", { shape: "20" }], ["dense", { units: 5 }], ["dropout", {}]), "n2"))).toEqual([]);
    expect(issuesOf(withOutput(chain(["input", { shape: "20" }], ["dense", { units: 3, activation: "softmax" }]), "n1"), head(3))).toEqual([]);
  });
});

describe("E7: a size field that disagrees with its input", () => {
  it("says the browser ignores it and the PyTorch export would fail, and lets it follow the input", () => {
    const graph = chain(["input", { shape: "8,8,3" }], ["conv2d", { out_channels: 32 }], ["batch_norm", { num_features: 64 }]);
    const [issue] = byCode(issuesOf(graph), "E7");
    expect(issue).toMatchObject({ severity: "warning", nodeId: "n2" });
    expect(issue.message).toBe("BatchNorm is set to 64 features, but its input has 32 channels. The browser ignores this setting; the PyTorch export would fail.");
    expect(issue.fixes.map((f) => f.label)).toEqual(["Let it follow the input", "Set to 32"]);
    for (const fix of issue.fixes) expect(mends(graph, issue, fix).gone, fix.label).toBe(true);
  });

  it("is not raised for a layer left on auto, or set to the right number", () => {
    expect(issuesOf(chain(["input", { shape: "8,8,3" }], ["conv2d", { out_channels: 32 }], ["batch_norm", { num_features: 0 }]))).toEqual([]);
    expect(issuesOf(chain(["input", { shape: "8,8,3" }], ["conv2d", { out_channels: 32 }], ["batch_norm", { num_features: 32 }]))).toEqual([]);
    expect(inferGraphShapes(chain(["input", { shape: "8,8,3" }], ["conv2d", { out_channels: 32 }], ["batch_norm", { num_features: 0 }])).nodes.get("n2")!.derived).toEqual({ num_features: 32 });
  });

  it("catches a picture size the dataset does not have", () => {
    const [issue] = byCode(issuesOf(chain(["input", { shape: "28,28,1" }], ["flatten"]), { imageShape: [32, 32, 3], datasetName: "photos" }), "E7");
    expect(issue.message).toBe("Input is 28 × 28 × 1, but the pictures in photos are 32 × 32 × 3. Training would fail with a shape mismatch.");
    expect(issue.fixes[0]).toMatchObject({ kind: "set", key: "shape", value: "32,32,3" });
  });
});

describe("E8: layers the browser cannot build", () => {
  it("is an error that blocks training for a layer TF.js has nothing for, and offers to take it out", () => {
    const graph = chain(["input", { shape: "16" }], ["dense", { units: 8 }], ["transformer_encoder", {}], ["dense", { units: 2 }]);
    const [issue] = byCode(issuesOf(graph), "E8");
    expect(issue).toMatchObject({ severity: "error", fails: true, nodeId: "n2" });
    expect(issue.message).toBe("TransformerEncoder is not built in browser training: TF.js has no such layer. Trains on PyTorch; deploys as ONNX. The browser trains without it.");
    expect(issue.fixes[0]).toMatchObject({ kind: "remove", label: "Remove TransformerEncoder" });
    expect(mends(graph, issue, issue.fixes[0]).after).toEqual([]);
  });

  it("does not promise PyTorch for a layer it cannot build either (Lambda holds code)", () => {
    const [issue] = byCode(issuesOf(chain(["input", { shape: "16" }], ["lambda", {}], ["dense", { units: 2 }])), "E8");
    expect(issue.message).toBe("Lambda is not built in browser training: a Lambda layer holds arbitrary code, which the browser does not run. The model trains without it.");
  });

  it("builds attention as attention: nothing to warn of for a sequence, and an error for a flat input or heads that do not divide", () => {
    const graph = chain(["input", { shape: "6,16" }], ["multi_head_attention", { embed_dim: 32, num_heads: 4 }], ["lstm", { hidden_size: 4 }]);
    expect(issuesOf(graph)).toEqual([]);
    expect(inferGraphShapes(graph).nodes.get("n1")!.output).toEqual([6, 32]);
    expect(issuesOf(chain(["input", { shape: "16" }], ["self_attention", { embed_dim: 32, num_heads: 4 }]))[0].message).toContain("sequence");
    expect(issuesOf(chain(["input", { shape: "6,16" }], ["self_attention", { embed_dim: 30, num_heads: 4 }]))[0].message).toContain("divide");
    expect(issuesOf(chain(["input", { shape: "6,16" }], ["spatial_dropout2d", {}]))[0].message).toContain("whole channels");
  });
});

describe("E9: a size that is not known", () => {
  it("is raised by a Flatten after a Reshape's -1, which TF.js leaves open, and offers to write the number", () => {
    const graph = chain(["input", { shape: "12" }], ["reshape", { shape: "-1,3" }], ["flatten"]);
    const [issue] = byCode(issuesOf(graph), "E9");
    expect(issue).toMatchObject({ code: "E9", nodeId: "n2" });
    expect(issue.fixes[0]).toMatchObject({ kind: "set", nodeId: "n1", key: "shape", value: "4,3", label: "Write out the Reshape's -1 (4 × 3)" });
    expect(mends(graph, issue, issue.fixes[0]).after).toEqual([]);
  });
});

describe("one cause is one mark", () => {
  it("gives a layer downstream of a problem no issue of its own, and no shape", () => {
    const graph = chain(["input", { shape: "784" }], ["conv2d", {}], ["max_pool2d", {}], ["flatten"], ["dense", { units: 3 }]);
    const report = inferGraphShapes(graph);
    expect(report.issues.map((i) => i.code)).toEqual(["E1"]);
    for (const id of ["n2", "n3", "n4"]) expect(report.nodes.get(id)).toMatchObject({ output: null, unknown: "upstream" });
    expect([...report.edges.values()].map((e) => e.shape)).toEqual([[784], null, null, null]);
  });

  it("keeps an issue's id the same from one pass to the next, so a dismissed one stays dismissed", () => {
    const graph = chain(["input", { shape: "784" }], ["conv2d", {}]);
    expect(issuesOf(graph).map((i) => i.id)).toEqual(issuesOf({ ...graph }).map((i) => i.id));
    expect(issuesOf(graph)[0].id).toBe("E1:n1:c0");
  });
});

describe("what the engine leaves to others", () => {
  it("does not check a Hugging Face or classical graph", () => {
    expect(inferGraphShapes(chain(["input", {}], ["linear_regression", {}])).unchecked).toBe("classical");
    expect(inferGraphShapes({ nodes: [], connections: [] }).unchecked).toBe("empty");
  });
});
