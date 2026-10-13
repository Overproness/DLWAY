// What the pipeline's training step relies on in the generated code: structured per-epoch metrics,
// feature/class names on the saved model, and the exported feature-column resolver.

import { describe, it, expect } from "vitest";
import { generateTFJSCode, resolveFeatureHeaders, collectOutputHeads, type BoundDataset } from "../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../components/studio/builder/BuilderCanvas";

function graph(outputConfig: Record<string, string | number>, extraOutputs: Record<string, string | number>[] = []): { nodes: BuilderNodeData[]; connections: Connection[] } {
  const nodes: BuilderNodeData[] = [
    { id: "in1", type: "input", x: 0, y: 0, config: { shape: 2 } },
    { id: "dense1", type: "dense", x: 0, y: 0, config: { units: 4, activation: "relu" } },
    { id: "out1", type: "output", x: 0, y: 0, config: outputConfig },
    ...extraOutputs.map((config, i): BuilderNodeData => ({ id: `out${i + 2}`, type: "output", x: 0, y: 0, config })),
  ];
  const connections: Connection[] = [
    { id: "c1", fromNode: "in1", fromPort: 0, toNode: "dense1", toPort: 0 },
    { id: "c2", fromNode: "dense1", fromPort: 0, toNode: "out1", toPort: 0 },
  ];
  return { nodes, connections };
}

function dataset(headers: string[], rows: (string | number)[][], extra: Partial<BoundDataset> = {}): BoundDataset {
  return { name: "d", headers, rows, records: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]]))), ...extra };
}

const rows = [
  [1, 2, "a", "train"],
  [3, 4, "b", "train"],
  [5, 6, "a", "val"],
  [7, 8, "b", "test"],
];
const headers = ["f1", "f2", "label", "split"];

const parses = (code: string) => expect(() => new Function(`return (async () => {\n${code}\n})`)).not.toThrow();

describe("tfCodeGenerator.ts, pipeline training support", () => {
  it("reports structured per-epoch metrics from every fit() callback, alongside the console line", () => {
    const { nodes, connections } = graph({ targetColumn: "label", taskType: "classification" });
    const code = generateTFJSCode(nodes, connections, dataset(headers, rows));
    parses(code);
    // Both the validationData branch and the validationSplit fallback branch.
    expect(code.match(/dlway\.reportMetrics\(\{ kind: "epoch"/g)).toHaveLength(2);
    expect(code).toContain("totalEpochs: TOTAL_EPOCHS");
    expect(code).toContain("Epoch ${epoch + 1}: loss="); // the human-readable line is unchanged
  });

  it("reports epochs for multi-output models too", () => {
    const { nodes, connections } = graph({ name: "a", targetColumn: "label", taskType: "classification" }, [{ name: "b", targetColumn: "f2", taskType: "regression" }]);
    const code = generateTFJSCode(nodes, connections, dataset(headers, rows));
    parses(code);
    expect(code.match(/dlway\.reportMetrics\(\{ kind: "epoch"/g)).toHaveLength(2);
  });

  it("records feature and class names when saving a classification model", () => {
    const { nodes, connections } = graph({ targetColumn: "label", taskType: "classification" });
    const code = generateTFJSCode(nodes, connections, dataset(headers, rows));
    expect(code).toContain("await dlway.saveModel(model, \"my-model\", ");
    expect(code).toMatch(/dlway\.saveModel\(model, "my-model", [^\n]*, \{ featureNames: featureHeaders, classNames: labelValues \}\);/);
  });

  it("records only feature names for a regression model, and never references an undeclared labelValues", () => {
    const { nodes, connections } = graph({ targetColumn: "f2", taskType: "regression" });
    const code = generateTFJSCode(nodes, connections, dataset(headers, rows));
    parses(code);
    expect(code).toMatch(/dlway\.saveModel\(model, "my-model", [^\n]*, \{ featureNames: featureHeaders \}\);/);
    expect(code).not.toContain("labelValues"); // regression declares none; a reference would throw at runtime
  });

  it("records feature names and each head, its target, task and classes, in output order, for a multi-output model, but no single class list", () => {
    const { nodes, connections } = graph({ name: "a", targetColumn: "label", taskType: "classification" }, [{ name: "b", targetColumn: "f2", taskType: "regression" }]);
    const code = generateTFJSCode(nodes, connections, dataset(headers, rows));
    expect(code).toMatch(/dlway\.saveModel\(model, "my-model", [^\n]*, \{ featureNames: featureHeaders, heads: \[/);
    // the classification head carries its class labels; the regression head has none
    expect(code).toContain('{ name: "a", targetColumn: "label", taskType: "classification", classNames: labelValues_a }');
    expect(code).toContain('{ name: "b", targetColumn: "f2", taskType: "regression" }');
    expect(code).not.toMatch(/classNames: labelValues \}/);
  });

  it("resolveFeatureHeaders drops the target, the split column and non-feature ML roles. The same columns the generated code uses", () => {
    const { nodes } = graph({ targetColumn: "label", taskType: "classification" });
    const heads = collectOutputHeads(nodes);
    const ds = dataset(["id", "f1", "f2", "label", "split"], [[1, 1, 2, "a", "train"]], {
      mlSchema: { roles: [{ name: "id", role: "id" }, { name: "f1", role: "feature" }], updatedAt: 0 },
    });
    const features = resolveFeatureHeaders(ds, heads);
    expect(features).toEqual(["f1", "f2"]);
    expect(generateTFJSCode(nodes, [], ds)).toContain(`const featureHeaders = ${JSON.stringify(features)};`);
  });

  it("falls back to 'every column but the last' when no Output node names a target", () => {
    expect(resolveFeatureHeaders(dataset(["a", "b", "y"], [[1, 2, 3]]), [])).toEqual(["a", "b"]);
    expect(resolveFeatureHeaders(null, [])).toEqual([]);
  });
});

describe("tfCodeGenerator.ts, training on a manifest of images", () => {
  const imageHeaders = ["sample_id", "media_ref", "width", "height", "label", "age", "split"];
  const imageRows = [
    ["a-1", "ref-a-1", 16, 16, "a", 3, "train"],
    ["a-2", "ref-a-2", 16, 16, "a", 4, "train"],
    ["b-1", "ref-b-1", 16, 16, "b", 8, "train"],
    ["b-2", "ref-b-2", 16, 16, "b", 9, "test"],
  ];
  const images = () => dataset(imageHeaders, imageRows);

  it("trains a class per image from the configured column, as before", () => {
    const { nodes, connections } = graph({ name: "label", targetColumn: "label", taskType: "classification" });
    const code = generateTFJSCode(nodes, connections, images());
    parses(code);
    expect(code).toContain('const labelValues = ["a","b"];');
    expect(code).toContain('const ys = tf.oneHot(tf.tensor1d(rows.map((r) => labelValues.indexOf(String(r["label"]))), \'int32\'), labelValues.length);');
    expect(code).toMatch(/dlway\.saveModel\(model, "my-model", [^\n]*, \{ classNames: labelValues \}\);/);
  });

  it("trains a number per image for a regression target, with no class list declared or saved", () => {
    const { nodes, connections } = graph({ name: "age", targetColumn: "age", taskType: "regression" });
    const code = generateTFJSCode(nodes, connections, images());
    parses(code);
    expect(code).toContain('const ys = tf.tensor2d(rows.map((r) => [Number(r["age"]) || 0]));');
    expect(code).not.toContain("labelValues");
    expect(code).not.toContain("numClasses");
    expect(code).not.toContain("classNames");
    expect(code).toContain("dlway.loadImageTensor(r.media_ref");
  });

  it("keeps the label-column convention when no Output node names a target", () => {
    const { nodes, connections } = graph({});
    const code = generateTFJSCode(nodes.filter((n) => n.type !== "output"), connections.filter((c) => c.toNode !== "out1"), images());
    parses(code);
    expect(code).toContain("labelValues.indexOf(String(r.label))");
  });

  it("builds a target tensor per output for a model with several, and reports each epoch's loss", () => {
    const { nodes, connections } = graph({ name: "label", targetColumn: "label", taskType: "classification" }, [{ name: "age", targetColumn: "age", taskType: "regression" }]);
    const code = generateTFJSCode(nodes, connections, images());
    parses(code);
    expect(code).toContain("const ys = {");
    expect(code).toContain('label: tf.oneHot(');
    expect(code).toContain('age: tf.tensor2d(rows.map((r) => [Number(r["age"]) || 0]))');
    expect(code).toContain("Object.values(ys).forEach((t) => t.dispose());");
    expect(code.match(/const labelValues_label = /g)).toHaveLength(1);
    expect(code).not.toContain("labelValues_age");
    expect(code).toContain('dlway.reportMetrics({ kind: "epoch", epoch: epoch + 1, totalEpochs: TOTAL_EPOCHS, loss: __avgLoss });');
  });
});
