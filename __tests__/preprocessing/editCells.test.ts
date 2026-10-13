import { describe, it, expect } from "vitest";
import { editCells, type CellEdit } from "../../lib/ml/preprocessing/transforms/structural/editCells";
import { editCellEdit, pendingCellEdits } from "../../lib/dataHub/transform/columnActions";
import { describeStep } from "../../lib/dataHub/transform/stepNames";
import type { DataFrame, PipelineStep } from "../../lib/ml/preprocessing/types";

const frame = (): DataFrame => ({
  rowCount: 4,
  columns: [
    { name: "id", type: "string", values: ["a1", "a2", "a3", "a4"] },
    { name: "gender", type: "string", values: ["Male", "Male", "Female", "Male"] },
    { name: "tenure", type: "int64", values: [1, 2, 3, null] },
  ],
});
const run = (df: DataFrame, edits: CellEdit[]) => editCells.fitTransform(df, { edits }).result;
const col = (df: DataFrame, name: string) => df.columns.find((c) => c.name === name)!.values;

describe("edit-cells", () => {
  it("changes only the cell that was edited, never the other rows that hold the same value", () => {
    const out = run(frame(), [{ column: "gender", row: 1, from: "Male", to: "M" }]);
    expect(col(out.df, "gender")).toEqual(["Male", "M", "Female", "Male"]);
    expect(out.diagnostics[0]).toBe("Edited 1 cell");
  });

  it("leaves the input untouched", () => {
    const input = frame();
    run(input, [{ column: "gender", row: 0, from: "Male", to: "M" }]);
    expect(col(input, "gender")).toEqual(["Male", "Male", "Female", "Male"]);
  });

  it("finds the row by its id when it has one, so the edit still lands after the rows were reordered or some were removed", () => {
    const shuffled: DataFrame = { rowCount: 2, columns: [{ name: "id", type: "string", values: ["a4", "a2"] }, { name: "gender", type: "string", values: ["Male", "Male"] }] };
    const out = run(shuffled, [{ column: "gender", row: 1, key: { column: "id", value: "a2" }, from: "Male", to: "M" }]);
    expect(col(out.df, "gender")).toEqual(["Male", "M"]);
  });

  it("skips an edit whose row is gone, and says which", () => {
    const filtered: DataFrame = { rowCount: 1, columns: [{ name: "id", type: "string", values: ["a4"] }, { name: "gender", type: "string", values: ["Male"] }] };
    const out = run(filtered, [{ column: "gender", row: 1, key: { column: "id", value: "a2" }, from: "Male", to: "M" }]);
    expect(col(out.df, "gender")).toEqual(["Male"]);
    expect(out.diagnostics.join(" ")).toContain("a2 is no longer in the data");
  });

  it("never overwrites a row with an edit meant for another: when the cell no longer holds what was edited, the edit is skipped", () => {
    const out = run(frame(), [{ column: "gender", row: 2, from: "Male", to: "M" }]); // row 2 is Female now
    expect(col(out.df, "gender")).toEqual(["Male", "Male", "Female", "Male"]);
    expect(out.diagnostics.join(" ")).toContain('expected "Male" but found "Female"');
  });

  it("edits numbers and empties a cell", () => {
    const out = run(frame(), [
      { column: "tenure", row: 0, from: 1, to: 10 },
      { column: "tenure", row: 3, from: null, to: 4 },
      { column: "gender", row: 2, from: "Female", to: null },
    ]);
    expect(col(out.df, "tenure")).toEqual([10, 2, 3, 4]);
    expect(col(out.df, "gender")).toEqual(["Male", "Male", null, "Male"]);
  });

  it("skips an edit to a column that is gone, and a step with no edits does nothing", () => {
    expect(run(frame(), [{ column: "nope", row: 0, from: "x", to: "y" }]).diagnostics.join(" ")).toContain('Column "nope" is no longer there');
    expect(run(frame(), []).diagnostics).toEqual(["No cells edited"]);
  });
});

describe("editCellEdit", () => {
  const step = (edits: CellEdit[], enabled = true): PipelineStep => ({ id: "e1", transformId: "edit-cells", params: { edits }, enabled });
  const base: CellEdit = { column: "gender", row: 1, from: "Male", to: "M" };

  it("starts an Edited cells step, then collects every later edit in it", () => {
    const first = editCellEdit([], base);
    expect(first).toMatchObject({ kind: "add", transformId: "edit-cells", params: { edits: [base] } });
    const second = editCellEdit([step([base])], { column: "tenure", row: 0, from: 1, to: 10 });
    expect(second).toMatchObject({ kind: "update", stepId: "e1" });
    expect((second.params.edits as CellEdit[]).map((e) => e.column)).toEqual(["gender", "tenure"]);
  });

  it("editing the same cell again keeps what it originally held, and changing it back removes the edit", () => {
    const again = editCellEdit([step([base])], { column: "gender", row: 1, from: "M", to: "Mr" });
    expect(again.params.edits).toEqual([{ column: "gender", row: 1, from: "Male", to: "Mr" }]);
    const reverted = editCellEdit([step([base])], { column: "gender", row: 1, from: "M", to: "Male" });
    expect(reverted.params.edits).toEqual([]);
  });

  it("matches the same cell by its id when it has one", () => {
    const withKey: CellEdit = { ...base, row: 1, key: { column: "id", value: "a2" } };
    const out = editCellEdit([step([withKey])], { column: "gender", row: 7, key: { column: "id", value: "a2" }, from: "M", to: "Mr" });
    expect(out.params.edits).toEqual([{ column: "gender", row: 7, key: { column: "id", value: "a2" }, from: "Male", to: "Mr" }]);
  });

  it("does not extend a step that is not the last", () => {
    const steps: PipelineStep[] = [step([base]), { id: "s", transformId: "sort-rows", params: {}, enabled: true }];
    expect(editCellEdit(steps, base).kind).toBe("add");
    expect(pendingCellEdits(steps)).toEqual([]);
    expect(pendingCellEdits([step([base])])).toEqual([base]);
  });
});

describe("naming", () => {
  it("names the step by how many cells it edits", () => {
    expect(describeStep({ transformId: "edit-cells", params: { edits: [{}] } })).toBe("Edited 1 cell");
    expect(describeStep({ transformId: "edit-cells", params: { edits: [{}, {}, {}] } })).toBe("Edited 3 cells");
    expect(describeStep({ transformId: "edit-cells", params: { edits: [] } })).toBeNull();
  });
});
