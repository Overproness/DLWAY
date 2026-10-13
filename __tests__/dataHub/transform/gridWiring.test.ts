import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { editCellEdit, editCellsEdit, moveColumnEdit, type StepEdit } from "../../../lib/dataHub/transform/columnActions";
import { fillFromSelection } from "../../../lib/dataHub/transform/selectionParams";
import { addStep, createSession, isDirty, removeStepsFrom } from "../../../lib/dataHub/transform/session";
import { columnDistributions, columnQualities, withView } from "../../../lib/dataHub/transform/viewOptions";
import { defaultParams, getTransform } from "../../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../../lib/ml/preprocessing/types";
import type { CellEdit } from "../../../lib/ml/preprocessing/transforms/structural/editCells";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";

let n = 0;
const step = (transformId: string, params: Record<string, unknown>): PipelineStep => ({ id: `w${++n}`, transformId, params, enabled: true });
function apply(steps: PipelineStep[], edit: StepEdit): PipelineStep[] {
  return edit.kind === "add" ? [...steps, step(edit.transformId, edit.params)] : steps.map((s) => (s.id === edit.stepId ? { ...s, params: edit.params } : s));
}

describe("moving a column by dragging its header", () => {
  const order = ["a", "b", "c", "d"];

  it("puts the column where the one it was dropped on is, whichever way it came", () => {
    const right = moveColumnEdit([], order, "a", 2);
    expect(right).toMatchObject({ kind: "add", transformId: "reorder-columns", params: { orderedColumns: ["b", "c", "a", "d"] } });
    const left = moveColumnEdit([], order, "d", 1);
    expect(left).toMatchObject({ params: { orderedColumns: ["a", "d", "b", "c"] } });
  });

  it("clamps a place past either end, and the next drag extends the same Reorder step", () => {
    let steps: PipelineStep[] = [];
    steps = apply(steps, moveColumnEdit(steps, order, "a", 99));
    expect(steps[0].params.orderedColumns).toEqual(["b", "c", "d", "a"]);
    steps = apply(steps, moveColumnEdit(steps, ["b", "c", "d", "a"], "c", -5));
    expect(steps).toHaveLength(1);
    expect(steps[0].params.orderedColumns).toEqual(["c", "b", "d", "a"]);
  });
});

describe("several cell edits at once", () => {
  const edit = (row: number, column: string, from: unknown, to: unknown): CellEdit => ({ column, row, from: from as CellEdit["from"], to: to as CellEdit["to"] });

  it("collects a block into one Edited cells step", () => {
    const steps = apply([], editCellsEdit([], [edit(0, "a", "x", ""), edit(1, "a", "y", ""), edit(0, "b", 1, 2)]));
    expect(steps).toHaveLength(1);
    expect(steps[0].transformId).toBe("edit-cells");
    expect((steps[0].params.edits as CellEdit[]).map((e) => `${e.row}:${e.column}`)).toEqual(["0:a", "1:a", "0:b"]);
  });

  it("keeps what a cell originally held when a later batch edits it again, and drops the edit when it goes back", () => {
    let steps = apply([], editCellEdit([], edit(0, "a", "x", "y")));
    steps = apply(steps, editCellsEdit(steps, [edit(0, "a", "y", "z"), edit(1, "a", "p", "q")]));
    const edits = steps[0].params.edits as CellEdit[];
    expect(edits.find((e) => e.row === 0)).toMatchObject({ from: "x", to: "z" });
    steps = apply(steps, editCellsEdit(steps, [edit(0, "a", "z", "x")]));
    expect((steps[0].params.edits as CellEdit[]).map((e) => e.row)).toEqual([1]);
  });
});

describe("delete this step and all after it", () => {
  it("cuts the recipe back to the step before it, as one change", () => {
    let s = createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v" });
    const ids: string[] = [];
    for (const t of ["a", "b", "c", "d"]) {
      const added = addStep(s, t, {});
      s = added.session;
      ids.push(added.stepId);
    }
    s = { ...s, pipeline: { ...s.pipeline, fittedStates: Object.fromEntries(ids.map((id) => [id, { stepId: id, transformId: "x", state: {}, fittedAt: 0, diagnostics: [] }])) } };
    const cut = removeStepsFrom(s, 2);
    expect(cut.pipeline.steps.map((st) => st.transformId)).toEqual(["a", "b"]);
    expect(Object.keys(cut.pipeline.fittedStates)).toEqual([ids[0], ids[1]]);
    expect(isDirty(cut)).toBe(true);
    expect(removeStepsFrom(s, 9)).toBe(s);
    expect(removeStepsFrom(s, 0).pipeline.steps).toEqual([]);
  });

  it("brings a preview that was looking at a removed step back to the last one left", () => {
    let s = createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v" });
    for (const t of ["a", "b", "c"]) s = addStep(s, t, {}).session;
    expect(removeStepsFrom({ ...s, previewAtStep: 2 }, 1).previewAtStep).toBe(0);
    expect(removeStepsFrom({ ...s, previewAtStep: 0 }, 1).previewAtStep).toBe(0);
    expect(removeStepsFrom({ ...s, previewAtStep: 1 }, 0).previewAtStep).toBeNull();
  });
});

describe("the selected column drives the ribbon", () => {
  it("fills the first setting that takes columns, and applies at once the tools that need nothing else", () => {
    const dedupe = fillFromSelection(getTransform("deduplicate-rows"), defaultParams("deduplicate-rows"), ["city"]);
    expect(dedupe.filled).toBe(true);
    expect(dedupe.instant).toBe(true);
    expect(JSON.stringify(dedupe.params)).toContain("city");

    const sort = fillFromSelection(getTransform("sort-rows"), defaultParams("sort-rows"), ["a", "b"]);
    expect(sort.params.sortKeys ?? Object.values(sort.params)[0]).toEqual([{ column: "a", direction: "asc" }, { column: "b", direction: "asc" }]);
    expect(sort.instant).toBe(true);
  });

  it("opens the form for a tool with more to say, with the column already in it", () => {
    const params = defaultParams("impute-statistic");
    const filled = fillFromSelection(getTransform("impute-statistic"), params, ["age"]);
    expect(filled.filled).toBe(true);
    expect(filled.instant).toBe(false);
    expect(JSON.stringify(filled.params)).toContain("age");
  });

  it("changes nothing when no column is selected", () => {
    const params = defaultParams("impute-statistic");
    const none = fillFromSelection(getTransform("impute-statistic"), params, []);
    expect(none).toEqual({ params, instant: false, filled: false });
    expect(fillFromSelection(undefined, {}, ["a"]).filled).toBe(false);
  });
});

describe("what the column bar and distribution say", () => {
  const df = dfFromRecords([
    { n: 1, t: "a" },
    { n: 2, t: "b" },
    { n: "oops", t: "b" },
    { n: 4, t: null },
  ]);

  it("counts the cells of a number column that are not numbers as not fitting", () => {
    const column = { ...df.columns[0], type: "float64" as const };
    const q = columnQualities({ ...df, columns: [column, df.columns[1]] });
    expect(q.n.invalidFraction).toBe(0.25);
    expect(q.t.invalidFraction).toBeUndefined();
  });

  it("gives each column with something in it a distribution, and withView carries it onto the grid columns", () => {
    const d = columnDistributions(df);
    expect(d.t).toBeDefined();
    const columns = withView([{ key: "t", label: "t", type: "string" } as never], 0, null, d);
    expect(columns[0]).toMatchObject({ distribution: d.t });
    expect(withView([{ key: "t", label: "t", type: "string" } as never], 0, null, null)[0]).not.toHaveProperty("distribution");
  });
});
