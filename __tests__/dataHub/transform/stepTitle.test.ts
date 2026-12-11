import { describe, expect, it } from "vitest";
import { stepColumns, stepTitle } from "../../../lib/dataHub/transform/stepNames";

describe("step names", () => {
  it("names a step with no sentence of its own by its tool and columns", () => {
    expect(stepTitle({ transformId: "one-hot-encode", params: { columns: ["Sex", "Embarked", "Pclass"] } }, "One-Hot Encoding")).toBe("One-Hot Encoding (Sex, Embarked and 1 more)");
    expect(stepTitle({ transformId: "one-hot-encode", params: { columns: [] } }, "One-Hot Encoding")).toBe("One-Hot Encoding");
  });

  it("keeps a name the person gave", () => {
    expect(stepTitle({ transformId: "one-hot-encode", params: { columns: ["Sex"] }, label: "Encode sex" }, "One-Hot Encoding")).toBe("Encode sex");
  });

  it("reads columns from each shape a step's settings use", () => {
    expect(stepColumns({ column: "age" })).toEqual(["age"]);
    expect(stepColumns({ columns: [{ column: "age", direction: "asc" }] })).toEqual(["age"]);
    expect(stepColumns({ columnStrategies: { age: "mean" } })).toEqual(["age"]);
    expect(stepColumns({})).toEqual([]);
  });
});
