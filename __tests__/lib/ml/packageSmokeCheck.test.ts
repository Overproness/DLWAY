import { describe, it, expect } from "vitest";
import { judgeSmokeHeads, judgeSmokeOutput, smokeInput } from "@/lib/ml/packageSmokeCheck";

const classifier = { modality: { input: "tabular", output: "classification" } as const, classNames: ["a", "b", "c"], featureNames: ["x", "y"], inputShape: [2] };
const binary = { ...classifier, classNames: ["no", "yes"] };
const regressor = { modality: { input: "tabular", output: "regression" } as const, classNames: undefined, featureNames: ["x"], inputShape: [1] };

describe("smokeInput", () => {
  it("is a zero vector as wide as the feature list for a tabular model", () => {
    expect(smokeInput(classifier)).toEqual([0, 0]);
    expect(smokeInput({ modality: { input: "tabular", output: "regression" }, inputShape: [3] })).toEqual([0, 0, 0]);
  });

  it("is null when the model takes something that needs decoding", () => {
    expect(smokeInput({ modality: { input: "image", output: "classification" }, inputShape: [8, 8, 1] })).toBeNull();
    expect(smokeInput({ modality: { input: "tabular", output: "regression" }, inputShape: [] })).toBeNull();
  });
});

describe("judgeSmokeOutput", () => {
  it("passes a probability distribution over the classes", () => {
    expect(judgeSmokeOutput(classifier, [0.2, 0.5, 0.3]).status).toBe("passed");
  });

  it("fails an empty, non-finite or wrongly sized output", () => {
    expect(judgeSmokeOutput(classifier, []).status).toBe("failed");
    expect(judgeSmokeOutput(classifier, [Number.NaN, 0, 0]).message).toContain("NaN");
    expect(judgeSmokeOutput(classifier, [Infinity, 0, 0]).status).toBe("failed");
    expect(judgeSmokeOutput(classifier, [0.5, 0.5]).message).toBe("Expected 3 class scores, got 2.");
  });

  it("fails scores that are not a distribution", () => {
    expect(judgeSmokeOutput(classifier, [5, 5, 5]).message).toContain("don't look like a probability distribution");
    expect(judgeSmokeOutput(classifier, [0, 0, 0]).status).toBe("failed");
  });

  it("accepts one sigmoid probability from a binary model, but not a value outside 0-1", () => {
    expect(judgeSmokeOutput(binary, [0.4]).status).toBe("passed");
    expect(judgeSmokeOutput(binary, [1.4]).status).toBe("failed");
    expect(judgeSmokeOutput(binary, [0.4, 0.6]).status).toBe("passed");
  });

  it("wants exactly one value from a regression model", () => {
    expect(judgeSmokeOutput(regressor, [3.14]).status).toBe("passed");
    expect(judgeSmokeOutput(regressor, [1, 2]).status).toBe("failed");
  });

  it("keeps only the first few values as the sample", () => {
    const result = judgeSmokeOutput({ modality: { input: "tabular", output: "unknown" } }, Array.from({ length: 20 }, (_, i) => i));
    expect(result.status).toBe("passed");
    expect(result.sample).toHaveLength(8);
  });
});

describe("judgeSmokeHeads", () => {
  const heads = [
    { name: "species", targetColumn: "species", taskType: "classification" as const, classNames: ["a", "b", "c"] },
    { name: "width", targetColumn: "width", taskType: "regression" as const },
    { name: "big", targetColumn: "big", taskType: "binary" as const, classNames: ["no", "yes"] },
  ];

  it("passes when every output passes, and names each output in the message", () => {
    const result = judgeSmokeHeads(heads, [[0.2, 0.5, 0.3], [3.1], [0.7]]);
    expect(result.status).toBe("passed");
    expect(result.message).toContain("species:");
    expect(result.message).toContain("width:");
    expect(result.message).toContain("big:");
  });

  it("fails when any one output fails, and samples that output", () => {
    const result = judgeSmokeHeads(heads, [[0.2, 0.5, 0.3], [Number.NaN], [0.7]]);
    expect(result.status).toBe("failed");
    expect(result.message).toContain("width: The model produced NaN");
    expect(result.sample).toEqual([Number.NaN]);
  });

  it("fails an output that answered nothing", () => {
    expect(judgeSmokeHeads(heads, [[0.2, 0.5, 0.3], [3.1]]).status).toBe("failed");
  });
});
