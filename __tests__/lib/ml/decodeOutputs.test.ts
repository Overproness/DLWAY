import { describe, it, expect } from "vitest";
import { classificationScores, formatHeadResult } from "@/lib/ml/decodeOutputs";

describe("classificationScores", () => {
  it("ranks a softmax row by probability, most likely first", () => {
    expect(classificationScores([0.1, 0.7, 0.2], ["a", "b", "c"])).toEqual([
      { label: "b", score: 0.7 },
      { label: "c", score: 0.2 },
      { label: "a", score: 0.1 },
    ]);
  });

  it("reads one sigmoid unit as the probability of the second class, and gives the first the rest", () => {
    const [top, other] = classificationScores([0.25], ["no", "yes"]);
    expect(top).toEqual({ label: "no", score: 0.75 });
    expect(other.label).toBe("yes");
    expect(other.score).toBeCloseTo(0.25);
  });

  it("names the classes class_0, class_1… when the model recorded none", () => {
    expect(classificationScores([0.3, 0.7]).map((r) => r.label)).toEqual(["class_1", "class_0"]);
    // A single probability without names is still two classes, never one made-up label.
    expect(classificationScores([0.9]).map((r) => r.label)).toEqual(["class_1", "class_0"]);
  });

  it("ignores class names that do not fit the row", () => {
    expect(classificationScores([0.2, 0.5, 0.3], ["only", "two"]).map((r) => r.label)).toEqual(["class_1", "class_2", "class_0"]);
    expect(classificationScores([0.9], ["a", "b", "c"]).map((r) => r.label)).toEqual(["class_1", "class_0"]);
  });

  it("answers an empty row with no classes", () => {
    expect(classificationScores([], ["a", "b"])).toEqual([]);
  });
});

describe("formatHeadResult", () => {
  it("reads a regression head as its value", () => {
    const result = formatHeadResult({ name: "width", targetColumn: "sepal_width", taskType: "regression" }, [3.25]);
    expect(result).toMatchObject({ name: "width", targetColumn: "sepal_width", taskType: "regression", regression: 3.25, raw: [3.25] });
    expect(result.classification).toBeUndefined();
  });

  it("reads a binary head's single probability as two classes", () => {
    const result = formatHeadResult({ name: "big", targetColumn: "big", taskType: "binary", classNames: ["no", "yes"] }, [0.8]);
    expect(result.classification?.map((r) => r.label)).toEqual(["yes", "no"]);
    expect(result.classification?.[0].score).toBeCloseTo(0.8);
    expect(result.regression).toBeUndefined();
  });

  it("reads a classification head by its own classes", () => {
    const result = formatHeadResult({ name: "species", targetColumn: "species", taskType: "classification", classNames: ["a", "b", "c"] }, [0.2, 0.2, 0.6]);
    expect(result.classification?.[0]).toEqual({ label: "c", score: 0.6 });
  });
});
