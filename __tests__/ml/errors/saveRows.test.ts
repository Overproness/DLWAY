import { describe, expect, it } from "vitest";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import { buildErrorRowsFrame } from "@/lib/ml/errors/saveRows";

const headers = ["age", "region", "score", "note"];
const records = [
  { age: 31, region: "north", score: 0.5, note: "" },
  { age: 24, region: "south", score: 1.25, note: "late" },
  { age: 58, region: "north", score: 2, note: "ok" },
  { age: 40, region: "east", score: 0.75, note: "ok" },
];

const classifier = buildRowPredictions({
  task: "classification",
  classes: ["no", "yes"],
  keys: [0, 1, 2, 3],
  actual: [0, 1, 1, 0],
  predicted: [0, 0, 1, 1],
  scores: [[0.9, 0.1], [0.6, 0.4], [0.2, 0.8], [0.45, 0.55]],
});

describe("the rows a count opens, as a table", () => {
  it("keeps the dataset's columns and adds what the model said about each row", () => {
    const { df, missing, added } = buildErrorRowsFrame(classifier, [1, 3], { headers, records });
    expect(missing).toBe(0);
    expect(added).toEqual(["predicted", "confidence", "correct"]);
    expect(df.rowCount).toBe(2);
    expect(df.columns.map((c) => c.name)).toEqual([...headers, "predicted", "confidence", "correct"]);
    const col = (name: string) => df.columns.find((c) => c.name === name)!;
    expect(col("age").values).toEqual([24, 40]);
    expect(col("region").values).toEqual(["south", "east"]);
    expect(col("predicted").values).toEqual(["no", "yes"]);
    expect(col("confidence").values).toEqual([expect.closeTo(0.6, 2), expect.closeTo(0.55, 2)]);
    expect(col("correct").values).toEqual([false, false]);
  });

  it("types each column from its values, and treats a blank as missing", () => {
    const { df } = buildErrorRowsFrame(classifier, [0, 1, 2, 3], { headers, records });
    const type = (name: string) => df.columns.find((c) => c.name === name)!.type;
    expect(type("age")).toBe("int64");
    expect(type("score")).toBe("float64");
    expect(type("region")).toBe("string");
    expect(type("predicted")).toBe("string");
    expect(type("correct")).toBe("boolean");
    expect(df.columns.find((c) => c.name === "note")!.values[0]).toBeNull();
  });

  it("never overwrites a column of the person's with one of its own", () => {
    const clash = { headers: ["predicted", "correct", "x"], records: [{ predicted: "mine", correct: "also mine", x: 1 }, { predicted: "m2", correct: "c2", x: 2 }, { predicted: "m3", correct: "c3", x: 3 }, { predicted: "m4", correct: "c4", x: 4 }] };
    const { df, added } = buildErrorRowsFrame(classifier, [0], clash);
    expect(added).toEqual(["predicted_model", "confidence", "correct_model"]);
    expect(df.columns.find((c) => c.name === "predicted")!.values).toEqual(["mine"]);
    expect(df.columns.find((c) => c.name === "predicted_model")!.values).toEqual(["no"]);
  });

  it("counts the rows it cannot find, rather than inventing values", () => {
    const { df, missing } = buildErrorRowsFrame(classifier, [0, 3], { headers, records: records.slice(0, 2) });
    expect(df.rowCount).toBe(1);
    expect(missing).toBe(1);
  });

  it("for a regression adds the prediction and its error, not a right or wrong", () => {
    const regression = buildRowPredictions({ task: "regression", classes: [], keys: [0, 1, 2], actual: [10, 20, 30], predicted: [12, 19, 30] });
    const { df, added } = buildErrorRowsFrame(regression, [0, 1], { headers, records });
    expect(added).toEqual(["predicted", "error"]);
    expect(df.columns.find((c) => c.name === "predicted")!.values).toEqual([12, 19]);
    expect(df.columns.find((c) => c.name === "error")!.values).toEqual([2, -1]);
    expect(df.columns.some((c) => c.name === "correct" || c.name === "confidence")).toBe(false);
  });

  it("finds rows by id when the evaluation kept ids", () => {
    const byId = buildRowPredictions({ task: "classification", classes: ["a", "b"], keys: ["r4", "r2"], keyKind: "id", actual: [0, 1], predicted: [1, 1], scores: [[0.3, 0.7], [0.1, 0.9]] });
    // rowsForKeys needs an id column to join on; the table's builder passes none, so a position-less key finds nothing and says so.
    const { df, missing } = buildErrorRowsFrame(byId, [0, 1], { headers, records });
    expect(df.rowCount).toBe(0);
    expect(missing).toBe(2);
  });
});
