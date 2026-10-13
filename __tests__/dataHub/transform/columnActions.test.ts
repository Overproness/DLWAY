import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { changeTypeEdit, filterConditionEdit, filterValuesEdit, removeColumnEdit, renameColumnEdit, replaceValuesEdit, sortEdit, type StepEdit } from "../../../lib/dataHub/transform/columnActions";
import { standardizeValues } from "../../../lib/ml/preprocessing/transforms/cleaning/standardizeValues";
import type { DataFrame, PipelineStep } from "../../../lib/ml/preprocessing/types";

let n = 0;
const step = (transformId: string, params: Record<string, unknown>, enabled = true): PipelineStep => ({ id: `s${++n}`, transformId, params, enabled });
/** Applies an edit to a step list the way the window does. */
function apply(steps: PipelineStep[], edit: StepEdit): PipelineStep[] {
  return edit.kind === "add" ? [...steps, step(edit.transformId, edit.params)] : steps.map((s) => (s.id === edit.stepId ? { ...s, params: edit.params } : s));
}

describe("renameColumnEdit", () => {
  it("adds a rename step, then extends it for the next rename, so three renames in a row are one step", () => {
    let steps: PipelineStep[] = [];
    steps = apply(steps, renameColumnEdit(steps, "a", "b"));
    steps = apply(steps, renameColumnEdit(steps, "c", "d"));
    steps = apply(steps, renameColumnEdit(steps, "e", "f"));
    expect(steps).toHaveLength(1);
    expect(steps[0].params.renames).toEqual([{ oldName: "a", newName: "b" }, { oldName: "c", newName: "d" }, { oldName: "e", newName: "f" }]);
  });

  it("renaming a column again follows it from its original name (a→b then b→c is a→c), and renaming back removes the rename", () => {
    let steps: PipelineStep[] = [];
    steps = apply(steps, renameColumnEdit(steps, "a", "b"));
    steps = apply(steps, renameColumnEdit(steps, "b", "c"));
    expect(steps[0].params.renames).toEqual([{ oldName: "a", newName: "c" }]);
    steps = apply(steps, renameColumnEdit(steps, "c", "a"));
    expect(steps[0].params.renames).toEqual([]);
  });

  it("does not extend a step that is not the last, or is switched off", () => {
    const base = [step("rename-column", { renames: [{ oldName: "a", newName: "b" }] }), step("sort-rows", { columns: [] })];
    expect(renameColumnEdit(base, "x", "y").kind).toBe("add");
    expect(renameColumnEdit([step("rename-column", { renames: [] }, false)], "x", "y").kind).toBe("add");
  });
});

describe("replaceValuesEdit", () => {
  const frame = (values: string[]): DataFrame => ({ rowCount: values.length, columns: [{ name: "gender", type: "string", values }] });
  const run = (steps: PipelineStep[], values: string[]) => {
    const p = steps[0].params as { column: string; mappings: { fromValues: string[]; toValue: string }[]; unmappedBehavior: string };
    return standardizeValues.fitTransform(frame(values), p as never).result.df.columns[0].values;
  };

  it("renames a value everywhere it occurs: Male → M", () => {
    const steps = apply([], replaceValuesEdit([], "gender", ["Male"], "M"));
    expect(steps[0].transformId).toBe("standardize-values");
    expect(run(steps, ["Male", "Female", "Male", "M"])).toEqual(["M", "Female", "M", "M"]);
  });

  it("a second rename in the same column extends the step; a rename that lands on an existing value merges them", () => {
    let steps = apply([], replaceValuesEdit([], "gender", ["Male"], "M"));
    steps = apply(steps, replaceValuesEdit(steps, "gender", ["Female"], "F"));
    expect(steps).toHaveLength(1);
    expect(run(steps, ["Male", "Female", "M", "F"])).toEqual(["M", "F", "M", "F"]);
  });

  it("renaming a value that an earlier rename produced carries the earlier values with it: Male → M, then M → Mr leaves nobody on M", () => {
    let steps = apply([], replaceValuesEdit([], "gender", ["Male"], "M"));
    steps = apply(steps, replaceValuesEdit(steps, "gender", ["M"], "Mr"));
    expect(steps).toHaveLength(1);
    expect(run(steps, ["Male", "M", "Female"])).toEqual(["Mr", "Mr", "Female"]);
  });

  it("starts a new step for another column, and drops a rename to the same value", () => {
    const steps = apply([], replaceValuesEdit([], "gender", ["Male"], "M"));
    expect(replaceValuesEdit(steps, "city", ["NYC"], "New York").kind).toBe("add");
    const same = replaceValuesEdit([], "gender", ["M"], "M");
    expect(same.params.mappings).toEqual([]);
  });
});

describe("filter edits", () => {
  it("keeping picked values adds a list filter; a later pick on the same column replaces it, another column adds to it", () => {
    let steps = apply([], filterValuesEdit([], "gender", { mode: "keep", values: ["Male"], includeBlank: false }));
    steps = apply(steps, filterValuesEdit(steps, "gender", { mode: "keep", values: ["Female"], includeBlank: true }));
    steps = apply(steps, filterValuesEdit(steps, "Contract", { mode: "drop", values: ["Two year"] }));
    expect(steps).toHaveLength(1);
    expect(steps[0].params.conditions).toEqual([
      { column: "gender", operator: "in_list", values: ["Female"], includeBlank: true },
      { column: "Contract", operator: "not_in_list", values: ["Two year"] },
    ]);
  });

  it("does not extend an ANY-of filter, whose earlier conditions would change meaning", () => {
    const anyOf = [step("filter-rows", { conditions: [{ column: "a", operator: "eq", value: "1" }], logic: "OR" })];
    expect(filterConditionEdit(anyOf, { column: "b", operator: "gt", value: "2" }).kind).toBe("add");
  });

  it("a condition from the menu joins the last filter step", () => {
    const steps = apply([], filterConditionEdit([], { column: "tenure", operator: "gt", value: "12" }));
    const next = filterConditionEdit(steps, { column: "tenure", operator: "lt", value: "60" });
    expect(next).toMatchObject({ kind: "update", params: { conditions: [{ operator: "gt" }, { operator: "lt" }] } });
  });
});

describe("sort, type and remove", () => {
  it("sorting replaces the last sort rather than stacking them", () => {
    let steps = apply([], sortEdit([], "tenure", "asc"));
    steps = apply(steps, sortEdit(steps, "MonthlyCharges", "desc"));
    expect(steps).toHaveLength(1);
    expect(steps[0].params.columns).toEqual([{ column: "MonthlyCharges", direction: "desc" }]);
  });

  it("changing types extends the last type step and keeps the way it deals with values that don't fit", () => {
    const steps = [step("cast-type", { columns: { a: { targetType: "float64", onFailure: "keep_original" } } })];
    const edit = changeTypeEdit(steps, "c", "string");
    expect(edit).toMatchObject({ kind: "update", params: { columns: { a: { onFailure: "keep_original" }, c: { targetType: "string", onFailure: "keep_original" } } } });
  });

  it("removing columns collects them in one step", () => {
    let steps = apply([], removeColumnEdit([], "a"));
    steps = apply(steps, removeColumnEdit(steps, "b"));
    steps = apply(steps, removeColumnEdit(steps, "a"));
    expect(steps).toHaveLength(1);
    expect(steps[0].params).toEqual({ action: "remove", columns: ["a", "b"] });
    expect(removeColumnEdit([step("column-select", { action: "keep", columns: ["x"] })], "y").kind).toBe("add");
  });
});
