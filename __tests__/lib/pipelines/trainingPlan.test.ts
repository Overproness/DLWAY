import { describe, it, expect } from "vitest";
import { checkGraphTrainable, planTraining, type SavedModelGraph } from "../../../lib/pipelines/ml/trainingPlan";
import type { BoundDataset } from "../../../components/studio/builder/tfCodeGenerator";
import type { BuilderNodeData, Connection } from "../../../components/studio/builder/BuilderCanvas";

const flowers: [number, number, string, string][] = [
  [5.1, 3.5, "setosa", "train"],
  [4.9, 3.0, "setosa", "train"],
  [7.0, 3.2, "versicolor", "train"],
  [6.4, 3.2, "versicolor", "val"],
  [6.3, 3.3, "virginica", "train"],
  [5.8, 2.7, "virginica", "test"],
];

function dataset(overrides: Partial<BoundDataset> = {}): BoundDataset {
  const headers = ["sepal_length", "sepal_width", "species", "split"];
  return {
    name: "iris",
    headers,
    rows: [],
    records: flowers.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i]]))),
    ...overrides,
  };
}

function modelGraph(opts: { lastUnits?: number; lastActivation?: string; output?: Record<string, string | number> | null; inputShape?: string; extra?: BuilderNodeData[] } = {}): SavedModelGraph {
  const nodes: BuilderNodeData[] = [
    { id: "in", type: "input", x: 0, y: 0, config: { shape: opts.inputShape ?? "28,28,1" } },
    { id: "h", type: "dense", x: 0, y: 0, config: { units: 8, activation: "relu" } },
    { id: "last", type: "dense", x: 0, y: 0, config: { units: opts.lastUnits ?? 3, activation: opts.lastActivation ?? "softmax" } },
    ...(opts.output === null ? [] : [{ id: "out", type: "output", x: 0, y: 0, config: opts.output ?? { targetColumn: "species", taskType: "classification" } } as BuilderNodeData]),
    ...(opts.extra ?? []),
  ];
  const connections: Connection[] = [
    { id: "c1", fromNode: "in", fromPort: 0, toNode: "h", toPort: 0 },
    { id: "c2", fromNode: "h", fromPort: 0, toNode: "last", toPort: 0 },
    { id: "c3", fromNode: "last", fromPort: 0, toNode: "out", toPort: 0 },
  ];
  return { nodes, connections, training: { modelName: "iris-net", epochs: 7, batchSize: 16 } };
}

describe("lib/pipelines/ml/trainingPlan.ts", () => {
  it("plans a valid graph: sizes the Input node from the data, reads the settings, and prepends the payload preamble", async () => {
    const graph = modelGraph();
    const planned = await planTraining({ graph, dataset: dataset() });

    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const { plan } = planned;
    expect(plan.featureNames).toEqual(["sepal_length", "sepal_width"]);
    expect(plan.classNames).toEqual(["setosa", "versicolor", "virginica"]);
    expect(plan.modelName).toBe("iris-net");
    expect(plan.epochs).toBe(7);
    expect(plan.batchSize).toBe(16);
    expect(plan.warnings).toEqual([]);

    expect(plan.code.startsWith("const hubData = dlway.payload.hubData;")).toBe(true);
    expect(plan.code).toContain("inputShape: [2]"); // not the 28x28x1 image default
    expect(plan.code).toContain("const TOTAL_EPOCHS = 7;");
    expect(plan.code).toContain('dlway.saveModel(model, "iris-net"');
    expect(plan.code).not.toMatch(/await dlway\.(save|load)Checkpoint/); // no project folder in a pipeline step

    // The saved graph itself is untouched.
    expect(graph.nodes.find((n) => n.id === "in")!.config.shape).toBe("28,28,1");
  });

  it("refuses when the last Dense layer doesn't match the number of classes, and says what to set", async () => {
    const planned = await planTraining({ graph: modelGraph({ lastUnits: 10 }), dataset: dataset() });
    expect(planned.ok).toBe(false);
    if (!planned.ok) expect(planned.message).toMatch(/has 10 units.*needs 3.*Set its Units to 3/);
  });

  it("accepts a regression target with a single-unit last layer, and rejects any other size", async () => {
    const output = { targetColumn: "sepal_width", taskType: "regression" };
    const numeric = dataset({ headers: ["sepal_length", "sepal_width", "split"], records: flowers.map((r) => ({ sepal_length: r[0], sepal_width: r[1], split: r[3] })) });
    const ok = await planTraining({ graph: modelGraph({ output, lastUnits: 1, lastActivation: "linear" }), dataset: numeric });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.plan.classNames).toEqual([]);
      expect(ok.plan.featureNames).toEqual(["sepal_length"]);
    }
    const bad = await planTraining({ graph: modelGraph({ output, lastUnits: 3 }), dataset: numeric });
    expect(bad.ok).toBe(false);
  });

  it("refuses a text feature column instead of training on a column of zeros, and warns about blanks", async () => {
    // Regression on sepal_width leaves the text column `species` among the features.
    const text = await planTraining({ graph: modelGraph({ output: { targetColumn: "sepal_width", taskType: "regression" }, lastUnits: 1 }), dataset: dataset() });
    expect(text.ok).toBe(false);
    if (!text.ok) expect(text.message).toMatch(/"species" isn't numeric.*"setosa"/);

    const withBlank = dataset();
    withBlank.records = withBlank.records.map((r, i) => (i === 0 ? { ...r, sepal_length: "" } : r));
    const planned = await planTraining({ graph: modelGraph(), dataset: withBlank });
    expect(planned.ok).toBe(true);
    if (planned.ok) expect(planned.plan.warnings[0]).toMatch(/"sepal_length" has 1 blank value.*trained as 0/);
  });

  it("warns, rather than refuses, when the last layer's activation is unusual for the task", async () => {
    const planned = await planTraining({ graph: modelGraph({ lastActivation: "relu" }), dataset: dataset() });
    expect(planned.ok).toBe(true);
    if (planned.ok) expect(planned.plan.warnings[0]).toMatch(/"relu" activation.*"softmax"/);
  });

  it("refuses a graph with no configured Output node instead of training on the last column", async () => {
    const planned = await planTraining({ graph: modelGraph({ output: null }), dataset: dataset() });
    expect(planned.ok).toBe(false);
    if (!planned.ok) expect(planned.message).toMatch(/Output node/);
  });

  it("accepts a graph with several Output nodes as a multi-output model, and refuses two that would clash", async () => {
    const two = modelGraph({ extra: [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "width", targetColumn: "sepal_width", taskType: "regression" } }] });
    const multi = await checkGraphTrainable(two);
    expect(multi.ok).toBe(true);
    if (multi.ok) expect(multi.heads.map((h) => h.targetColumn).sort()).toEqual(["sepal_width", "species"]);

    const sameName = modelGraph({ output: { name: "x", targetColumn: "species", taskType: "classification" }, extra: [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "x", targetColumn: "sepal_width", taskType: "regression" } }] });
    const named = await checkGraphTrainable(sameName);
    expect(named.ok).toBe(false);
    if (!named.ok) expect(named.message).toMatch(/same name/);
    const sameTarget = modelGraph({ extra: [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "again", targetColumn: "species", taskType: "classification" } }] });
    const targeted = await checkGraphTrainable(sameTarget);
    expect(targeted.ok).toBe(false);
    if (!targeted.ok) expect(targeted.message).toMatch(/same column/);

    const classical = await checkGraphTrainable(modelGraph({ extra: [{ id: "lr", type: "logistic_regression", x: 0, y: 0, config: {} }] }));
    expect(classical.ok).toBe(false);
    if (!classical.ok) expect(classical.message).toMatch(/classical-ML/);
  });

  it("plans a multi-output model: every head with its own classes, features without any target, and no last-layer check", async () => {
    const graph = modelGraph({ lastUnits: 99, extra: [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "width", targetColumn: "sepal_width", taskType: "regression" } }] });
    const planned = await planTraining({ graph, dataset: dataset() });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const { plan } = planned;
    expect(plan.heads).toHaveLength(2);
    expect(plan.heads.find((h) => h.name === "species")).toEqual({ name: "species", targetColumn: "species", taskType: "classification", classNames: ["setosa", "versicolor", "virginica"] });
    expect(plan.heads.find((h) => h.name === "width")).toEqual({ name: "width", targetColumn: "sepal_width", taskType: "regression", classNames: [] });
    // the heads are in the order the generated model returns its outputs — not the order the nodes were drawn in
    const modelOutputs = /outputs: \[([^\]]+)\]/.exec(plan.code)![1].split(",").map((s) => s.trim().replace("__out_", ""));
    expect(plan.heads.map((h) => h.name)).toEqual(modelOutputs);
    // both targets are set aside, so only sepal_length feeds the model
    expect(plan.featureNames).toEqual(["sepal_length"]);
    expect(plan.head.targetColumn).toBe(plan.heads[0].targetColumn); // the first head
    // the generated model is the functional one, and the last Dense layer's 99 units are not an error
    expect(plan.code).toContain("tf.model({ inputs: __input, outputs: [");
    expect(plan.code).toContain("heads: [");
  });

  it("refuses a multi-output model whose second target isn't in the data or has one class", async () => {
    const missing = await planTraining({ graph: modelGraph({ extra: [{ id: "out2", type: "output", x: 0, y: 0, config: { name: "n", targetColumn: "nope", taskType: "regression" } }] }), dataset: dataset() });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toMatch(/"nope" isn't in the training data/);
  });

  it("refuses when the target column isn't in the data, or the target has a single class", async () => {
    const missing = await planTraining({ graph: modelGraph({ output: { targetColumn: "petal", taskType: "classification" } }), dataset: dataset() });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toMatch(/"petal" isn't in the training data/);

    const oneClass = dataset();
    oneClass.records = oneClass.records.map((r) => ({ ...r, species: "setosa" }));
    const single = await planTraining({ graph: modelGraph({ lastUnits: 1 }), dataset: oneClass });
    expect(single.ok).toBe(false);
    if (!single.ok) expect(single.message).toMatch(/at least 2/);
  });

  it("checkGraphTrainable rejects a missing or empty graph", async () => {
    expect((await checkGraphTrainable(undefined)).ok).toBe(false);
    expect((await checkGraphTrainable({ nodes: [], connections: [] })).ok).toBe(false);
  });

  it("refuses a regression target that isn't numeric instead of training on zeros", async () => {
    const graph = modelGraph({ lastUnits: 1, lastActivation: "linear", output: { targetColumn: "species", taskType: "regression" } });
    const planned = await planTraining({ graph, dataset: dataset() });
    expect(planned.ok).toBe(false);
    if (!planned.ok) expect(planned.message).toMatch(/regression target "species" isn't numeric/);
  });
});

describe("lib/pipelines/ml/trainingPlan.ts, images", () => {
  const headers = ["sample_id", "media_ref", "file_name", "folder", "size_bytes", "width", "height", "label", "age", "split"];
  function images(overrides: Partial<BoundDataset> = {}): BoundDataset {
    const kinds = ["cat", "dog", "bird"];
    const records = kinds.flatMap((kind, k) =>
      [0, 1, 2, 3].map((j) => ({
        sample_id: `${kind}-${j}`, media_ref: `ref-${kind}-${j}`, file_name: `${kind}-${j}.png`, folder: kind, size_bytes: 100, width: 16, height: 16,
        label: kind, age: 1 + k * 4 + j, split: j === 3 ? "test" : "train",
      })),
    );
    return { name: "pets", headers, rows: [], records, ...overrides };
  }
  const graph = (heads: Record<string, string>[], lastUnits = 3): SavedModelGraph => ({
    nodes: [
      { id: "in", type: "input", x: 0, y: 0, config: { shape: "16,16,3" } },
      { id: "flat", type: "flatten", x: 0, y: 0, config: {} },
      { id: "last", type: "dense", x: 0, y: 0, config: { units: lastUnits, activation: lastUnits === 1 ? "linear" : "softmax" } },
      ...heads.map((config, i) => ({ id: `out${i}`, type: "output", x: 0, y: 0, config }) as BuilderNodeData),
    ],
    connections: [
      { id: "c1", fromNode: "in", fromPort: 0, toNode: "flat", toPort: 0 },
      { id: "c2", fromNode: "flat", fromPort: 0, toNode: "last", toPort: 0 },
      ...heads.map((_, i) => ({ id: `co${i}`, fromNode: "last", fromPort: 0, toNode: `out${i}`, toPort: 0 })),
    ],
    training: { modelName: "pets-net", epochs: 3, batchSize: 4 },
  });

  it("plans an image regression: the numeric column becomes the target, no classes are declared, and none are saved with the model", async () => {
    const planned = await planTraining({ graph: graph([{ name: "age", targetColumn: "age", taskType: "regression" }], 1), dataset: images(), projectId: "p1" });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const { plan } = planned;
    expect(plan.images).toBe(true);
    expect(plan.classNames).toEqual([]);
    expect(plan.heads).toEqual([{ name: "age", targetColumn: "age", taskType: "regression", classNames: [] }]);
    expect(plan.code).toContain('Number(r["age"])');
    expect(plan.code).not.toContain("labelValues"); // a number needs no class list
    expect(plan.code).not.toContain("numClasses");
    expect(plan.code).toContain("dlway.loadImageTensor(r.media_ref");
    expect(plan.code).not.toContain("classNames:");
  });

  it("keeps an image classification on the label column exactly as before, and lets another column be the class", async () => {
    const label = await planTraining({ graph: graph([{ name: "label", targetColumn: "label", taskType: "classification" }]), dataset: images(), projectId: "p1" });
    expect(label.ok).toBe(true);
    if (label.ok) {
      expect(label.plan.classNames).toEqual(["bird", "cat", "dog"]);
      expect(label.plan.code).toContain('labelValues.indexOf(String(r["label"]))');
    }
    const folder = await planTraining({ graph: graph([{ name: "folder", targetColumn: "folder", taskType: "classification" }]), dataset: images(), projectId: "p1" });
    expect(folder.ok).toBe(true);
    if (folder.ok) expect(folder.plan.heads[0].targetColumn).toBe("folder");
  });

  it("plans an image model with several outputs: one head per target, in the order the model returns them", async () => {
    const planned = await planTraining({
      graph: graph([{ name: "label", targetColumn: "label", taskType: "classification" }, { name: "age", targetColumn: "age", taskType: "regression" }]),
      dataset: images(),
      projectId: "p1",
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const { plan } = planned;
    expect(plan.images).toBe(true);
    expect(plan.heads.map((h) => h.name).sort()).toEqual(["age", "label"]);
    const modelOutputs = /outputs: \[([^\]]+)\]/.exec(plan.code)![1].split(",").map((s) => s.trim().replace("__out_", ""));
    expect(plan.heads.map((h) => h.name)).toEqual(modelOutputs);
    expect(plan.code).toContain("const ys = {");
    expect(plan.code).toContain("Object.values(ys).forEach");
    expect(plan.code).toContain("heads: [");
    // the class list is declared once (for the classification head) and the regression head has none
    expect(plan.code.match(/const labelValues_label = /g)).toHaveLength(1);
    expect(plan.code).not.toContain("labelValues_age");
  });

  it("refuses to predict the column that names each image, and a text column as a number", async () => {
    const ref = await planTraining({ graph: graph([{ name: "ref", targetColumn: "media_ref", taskType: "classification" }]), dataset: images(), projectId: "p1" });
    expect(ref.ok).toBe(false);
    if (!ref.ok) expect(ref.message).toMatch(/names each image/);
    const text = await planTraining({ graph: graph([{ name: "folder", targetColumn: "folder", taskType: "regression" }], 1), dataset: images(), projectId: "p1" });
    expect(text.ok).toBe(false);
    if (!text.ok) expect(text.message).toMatch(/isn't numeric/);
    const noProject = await planTraining({ graph: graph([{ name: "label", targetColumn: "label", taskType: "classification" }]), dataset: images() });
    expect(noProject.ok).toBe(false);
    if (!noProject.ok) expect(noProject.message).toMatch(/which project/);
  });
});
