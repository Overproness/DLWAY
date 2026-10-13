import { describe, it, expect } from "vitest";
import { describeStepEffect } from "../../../lib/dataHub/transform/stepEffect";
import { dfFromRecords } from "../../../lib/ml/preprocessing/types";

const people = () =>
  dfFromRecords([
    { id: 1, name: "Ann", team: "red", score: 10 },
    { id: 2, name: "Bob", team: "blue", score: 8 },
    { id: 3, name: "Cy", team: null, score: 5 },
  ]);

describe("what a step did to the table", () => {
  it("says nothing when nothing changed", () => {
    expect(describeStepEffect(people(), people())).toEqual([]);
  });

  it("counts the rows removed and added", () => {
    const fewer = dfFromRecords([{ id: 1, name: "Ann", team: "red", score: 10 }]);
    expect(describeStepEffect(people(), fewer)).toContain("Removes 2 rows (3 → 1).");
    const more = dfFromRecords([...Array.from({ length: 3 }, (_, i) => ({ id: i, name: "x", team: "y", score: i })), { id: 9, name: "x", team: "y", score: 9 }]);
    expect(describeStepEffect(people(), more)[0]).toBe("Adds 1 row (3 → 4).");
    expect(describeStepEffect(dfFromRecords(Array.from({ length: 7043 }, (_, i) => ({ a: i }))), dfFromRecords(Array.from({ length: 7032 }, (_, i) => ({ a: i }))))[0]).toBe("Removes 11 rows (7,043 → 7,032).");
  });

  it("names the columns removed and added", () => {
    const narrower = dfFromRecords([{ id: 1, name: "Ann" }, { id: 2, name: "Bob" }, { id: 3, name: "Cy" }]);
    expect(describeStepEffect(people(), narrower)).toEqual(["Keeps 2 of 4 columns; removes team, score."]);
    const wider = dfFromRecords(people().columns[0].values.map((id, i) => ({ id, name: ["Ann", "Bob", "Cy"][i], team: ["red", "blue", null][i], score: [10, 8, 5][i], big: i > 0 })));
    expect(describeStepEffect(people(), wider)).toEqual(["Adds 1 column: big."]);
  });

  it("says renamed columns are renamed, not removed and added", () => {
    const after = dfFromRecords([{ id: 1, full_name: "Ann", team: "red", points: 10 }, { id: 2, full_name: "Bob", team: "blue", points: 8 }, { id: 3, full_name: "Cy", team: null, points: 5 }]);
    expect(describeStepEffect(people(), after)).toEqual(["Renames 2 columns: name → full_name, score → points."]);
  });

  it("warns when a step makes a great many columns", () => {
    const wide = dfFromRecords([Object.fromEntries([["id", 1], ...Array.from({ length: 60 }, (_, i) => [`c${i}`, i])])]);
    const line = describeStepEffect(dfFromRecords([{ id: 1 }]), wide)[0];
    expect(line).toContain("Adds 60 columns");
    expect(line).toContain("That is a lot of columns.");
  });

  it("says when the columns only moved", () => {
    const after = dfFromRecords([{ score: 10, id: 1, name: "Ann", team: "red" }, { score: 8, id: 2, name: "Bob", team: "blue" }, { score: 5, id: 3, name: "Cy", team: null }]);
    expect(describeStepEffect(people(), after)).toEqual(["Puts the columns in a new order."]);
  });

  it("counts changed cells with a real example, in the columns that changed", () => {
    const after = dfFromRecords([
      { id: 1, name: "ANN", team: "red", score: 10 },
      { id: 2, name: "BOB", team: "blue", score: 8 },
      { id: 3, name: "CY", team: null, score: 5 },
    ]);
    expect(describeStepEffect(people(), after)).toEqual(["Changes 3 cells in name. For example name, row 1: “Ann” → “ANN”."]);
    const filled = dfFromRecords([{ id: 1, name: "Ann", team: "red", score: 10 }, { id: 2, name: "Bob", team: "blue", score: 8 }, { id: 3, name: "Cy", team: "none", score: 5 }]);
    expect(describeStepEffect(people(), filled)).toEqual(["Changes 1 cell in team. For example team, row 3: empty → “none”."]);
  });

  it("calls a sort a new order of the rows, not a change of every cell", () => {
    const sorted = dfFromRecords([{ id: 3, name: "Cy", team: null, score: 5 }, { id: 2, name: "Bob", team: "blue", score: 8 }, { id: 1, name: "Ann", team: "red", score: 10 }]);
    expect(describeStepEffect(people(), sorted)).toEqual(["Puts the rows in a new order."]);
  });

  it("cuts a long value short", () => {
    const before = dfFromRecords([{ a: "x".repeat(40) }]);
    const after = dfFromRecords([{ a: "y" }]);
    expect(describeStepEffect(before, after)[0]).toContain(`“${"x".repeat(23)}…”`);
  });
});
