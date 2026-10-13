// The Deployment view's check and playground, run on real TF.js tensors with a stand-in model. The case that
// started this: a binary classifier from the Model Builder has ONE sigmoid output and TWO class names, and the
// old check demanded one score per class name, so no binary model could be deployed at all.

import { describe, it, expect } from "vitest";
import * as tf from "@tensorflow/tfjs";
import type { ModelArtifactFile, ModelHeadInfo } from "@/lib/ml/modelArtifact";
import { validateDeployment } from "@/lib/ml/deploymentValidation";
import { runInference, type DeployedModelKind } from "@/lib/ml/inferencePipeline";
import { formatModelOutput } from "@/lib/ml/postprocessing";

function artifact(overrides: Partial<ModelArtifactFile> = {}): ModelArtifactFile {
  return {
    formatVersion: 1,
    kind: "model",
    modelName: "m",
    savedAt: "2026-01-01T00:00:00.000Z",
    framework: "tfjs",
    modality: { input: "tabular", output: "classification" },
    inputShape: [2],
    featureNames: ["x", "y"],
    topology: {},
    weightSpecs: [],
    weightDataBase64: "",
    ...overrides,
  } as ModelArtifactFile;
}

/** A model that answers with fixed rows, one per output. */
function modelAnswering(...rows: number[][]): tf.LayersModel {
  return {
    predict: () => (rows.length === 1 ? tf.tensor2d([rows[0]]) : rows.map((row) => tf.tensor2d([row]))),
  } as unknown as tf.LayersModel;
}

const deployed = (a: ModelArtifactFile, model: tf.LayersModel): DeployedModelKind => ({ kind: "dlway-tfjs", artifact: a, model });

const heads: ModelHeadInfo[] = [
  { name: "species", targetColumn: "species", taskType: "classification", classNames: ["a", "b", "c"] },
  { name: "width", targetColumn: "sepal_width", taskType: "regression" },
  { name: "big", targetColumn: "big", taskType: "binary", classNames: ["no", "yes"] },
];

describe("the check", () => {
  it("passes a binary classifier: one sigmoid output, two class names", async () => {
    const result = await validateDeployment(deployed(artifact({ classNames: ["no", "yes"] }), modelAnswering([0.4])));
    expect(result.ok).toBe(true);
  });

  it("passes a softmax classifier and fails scores that are not a distribution", async () => {
    const a = artifact({ classNames: ["a", "b", "c"] });
    expect((await validateDeployment(deployed(a, modelAnswering([0.2, 0.5, 0.3])))).ok).toBe(true);
    const bad = await validateDeployment(deployed(a, modelAnswering([5, 5, 5])));
    expect(bad.ok).toBe(false);
    expect(bad.message).toContain("probability distribution");
  });

  it("fails an output with the wrong number of class scores, and one that is not a number", async () => {
    const a = artifact({ classNames: ["a", "b", "c"] });
    expect((await validateDeployment(deployed(a, modelAnswering([0.5, 0.5])))).message).toBe("Expected 3 class scores, got 2.");
    expect((await validateDeployment(deployed(a, modelAnswering([Number.NaN, 0.5, 0.5])))).ok).toBe(false);
  });

  it("holds every output of a model with several outputs to its own task", async () => {
    const a = artifact({ modality: { input: "tabular", output: "unknown" }, heads });
    const ok = await validateDeployment(deployed(a, modelAnswering([0.2, 0.5, 0.3], [3.1], [0.7])));
    expect(ok.ok).toBe(true);
    expect(ok.message).toContain("species:");
    expect(ok.message).toContain("width:");
    expect(ok.message).toContain("big:");

    const broken = await validateDeployment(deployed(a, modelAnswering([0.2, 0.5, 0.3], [Number.NaN], [0.7])));
    expect(broken.ok).toBe(false);
    expect(broken.message).toContain("width:");
  });

  it("says so when a model returns a different number of outputs than its record lists", async () => {
    const a = artifact({ modality: { input: "tabular", output: "unknown" }, heads });
    const result = await validateDeployment(deployed(a, modelAnswering([0.2, 0.5, 0.3])));
    expect(result.ok).toBe(false);
    expect(result.message).toBe("The model returned 1 output, but its record lists 3.");
  });

  it("does not leak tensors", async () => {
    const before = tf.memory().numTensors;
    await validateDeployment(deployed(artifact({ classNames: ["no", "yes"] }), modelAnswering([0.4])));
    await validateDeployment(deployed(artifact({ modality: { input: "tabular", output: "unknown" }, heads }), modelAnswering([0.2, 0.5, 0.3], [3.1], [0.7])));
    expect(tf.memory().numTensors).toBe(before);
  });
});

describe("the playground's result", () => {
  it("labels a binary model's single probability with its two classes", async () => {
    const out = tf.tensor2d([[0.25]]);
    const result = await formatModelOutput(out, "classification", { classNames: ["no", "yes"] });
    out.dispose();
    expect(result.classification?.map((r) => r.label)).toEqual(["no", "yes"]);
    expect(result.classification?.[0].score).toBeCloseTo(0.75);
  });

  it("shows every output of a model with several, not only the first", async () => {
    const outputs = [tf.tensor2d([[0.1, 0.7, 0.2]]), tf.tensor2d([[3.25]]), tf.tensor2d([[0.25]])];
    const result = await formatModelOutput(outputs, "unknown", { heads });
    outputs.forEach((o) => o.dispose());
    expect(result.heads).toHaveLength(3);
    expect(result.heads?.[0].classification?.[0].label).toBe("b");
    expect(result.heads?.[1].regression).toBe(3.25);
    expect(result.heads?.[2].classification?.map((r) => r.label)).toEqual(["no", "yes"]);
  });

  it("refuses to show one output of a model whose outputs disagree with its record", async () => {
    const outputs = [tf.tensor2d([[0.5, 0.5]])];
    await expect(formatModelOutput(outputs, "unknown", { heads })).rejects.toThrow("returned 1 output, but its record lists 3");
    outputs.forEach((o) => o.dispose());
  });

  it("runInference carries the heads through and releases its tensors", async () => {
    const a = artifact({ modality: { input: "tabular", output: "unknown" }, heads });
    const before = tf.memory().numTensors;
    const result = await runInference(deployed(a, modelAnswering([0.2, 0.5, 0.3], [3.1], [0.7])), { type: "tabular", values: { x: 1, y: 2 } });
    expect(tf.memory().numTensors).toBe(before);
    expect("heads" in result.display && result.display.heads).toHaveLength(3);
  });
});
