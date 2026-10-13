import { describe, it, expect } from "vitest";
import {
  HISTORY_COALESCE_MS,
  HISTORY_LIMIT,
  addStep,
  canRedo,
  canUndo,
  createSession,
  moveStep,
  recordHistory,
  redo,
  removeStep,
  renameStep,
  setPreviewAtStep,
  setParameters,
  toggleStepEnabled,
  undo,
  updateStepParams,
  type TransformSession,
} from "../../../lib/dataHub/transform/session";

const start = (): TransformSession => createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v" });
const fit = (stepId: string) => ({ stepId, transformId: "trim-whitespace", state: {}, fittedAt: 0, diagnostics: [] });
const names = (s: TransformSession): string[] => s.pipeline.steps.map((x) => x.id);

/** The way the hook makes every change: apply it, and record it. */
const add = (s: TransformSession, id: string, params: Record<string, unknown> = {}): TransformSession => recordHistory(s, addStep(s, "trim-whitespace", params, { stepId: id }).session);

describe("undo and redo", () => {
  it("has nothing to undo or redo in a fresh session", () => {
    const s = start();
    expect(canUndo(s)).toBe(false);
    expect(canRedo(s)).toBe(false);
    expect(undo(s)).toBe(s);
    expect(redo(s)).toBe(s);
  });

  it("goes back one change at a time, and forward again", () => {
    let s = add(start(), "a");
    s = add(s, "b");
    s = add(s, "c");
    expect(names(s)).toEqual(["a", "b", "c"]);
    s = undo(s);
    expect(names(s)).toEqual(["a", "b"]);
    s = undo(s);
    expect(names(s)).toEqual(["a"]);
    expect(canRedo(s)).toBe(true);
    s = redo(s);
    expect(names(s)).toEqual(["a", "b"]);
    s = redo(s);
    expect(names(s)).toEqual(["a", "b", "c"]);
    expect(canRedo(s)).toBe(false);
    s = undo(undo(undo(s)));
    expect(names(s)).toEqual([]);
    expect(canUndo(s)).toBe(false);
  });

  it("undoes every kind of change to the steps", () => {
    let s = add(add(start(), "a", { columns: ["x"] }), "b");
    const afterAdds = s;
    s = recordHistory(s, removeStep(s, "a"));
    expect(names(s)).toEqual(["b"]);
    expect(names(undo(s))).toEqual(["a", "b"]);
    s = afterAdds;
    s = recordHistory(s, moveStep(s, "a", 1));
    expect(names(s)).toEqual(["b", "a"]);
    expect(names(undo(s))).toEqual(["a", "b"]);
    s = afterAdds;
    s = recordHistory(s, toggleStepEnabled(s, "a"));
    expect(s.pipeline.steps[0].enabled).toBe(false);
    expect(undo(s).pipeline.steps[0].enabled).toBe(true);
    s = afterAdds;
    s = recordHistory(s, updateStepParams(s, "a", { columns: ["y"] }), "params:a");
    expect(undo(s).pipeline.steps[0].params).toEqual({ columns: ["x"] });
    s = afterAdds;
    s = recordHistory(s, renameStep(s, "a", "Mine"), "label:a");
    expect(undo(s).pipeline.steps[0].label).toBeUndefined();
  });

  it("clears Redo when a new change is made after undoing", () => {
    let s = add(add(start(), "a"), "b");
    s = undo(s);
    expect(canRedo(s)).toBe(true);
    s = add(s, "c");
    expect(canRedo(s)).toBe(false);
    expect(names(s)).toEqual(["a", "c"]);
  });

  it("makes a new pipeline version on each undo and redo, so the preview is worked out again", () => {
    let s = add(add(start(), "a"), "b");
    const before = s.pipeline.version;
    s = undo(s);
    expect(s.pipeline.version).toBeGreaterThan(before);
    const after = s.pipeline.version;
    expect(redo(s).pipeline.version).toBeGreaterThan(after);
    // Everything after the change is stale.
    expect(s.dirtyFromStep).toBe(0);
  });

  it("does not record moving the preview cursor, which changes no step", () => {
    const s = add(add(start(), "a"), "b");
    const moved = recordHistory(s, setPreviewAtStep(s, 0));
    expect(moved.history).toBe(s.history);
    expect(canUndo(moved)).toBe(true);
    expect(names(undo(moved))).toEqual(["a"]);
  });

  it("makes typing in one setting a single undo step, but not changes to different steps or after a pause", () => {
    let s = add(add(start(), "a", { value: "" }), "b", { value: "" });
    const base = s;
    const t0 = 1_000_000;
    for (let i = 0; i < 6; i++) s = recordHistory(s, updateStepParams(s, "a", { value: "abcdef".slice(0, i + 1) }), "params:a", t0 + i * 100);
    // Six keystrokes on step a: one undo step.
    expect(s.history!.past.length).toBe(base.history!.past.length + 1);
    expect(undo(s).pipeline.steps[0].params).toEqual({ value: "" });
    // A different step is a different change.
    s = recordHistory(s, updateStepParams(s, "b", { value: "x" }), "params:b", t0 + 700);
    expect(s.history!.past.length).toBe(base.history!.past.length + 2);
    // The same step after a pause is a new undo step.
    s = recordHistory(s, updateStepParams(s, "b", { value: "xy" }), "params:b", t0 + 700 + HISTORY_COALESCE_MS + 50);
    expect(s.history!.past.length).toBe(base.history!.past.length + 3);
  });

  it("walks back through parameters too", () => {
    let s = add(start(), "a");
    s = recordHistory(s, setParameters(s, [{ name: "limit", label: "Limit", type: "number", default: 5 } as never]), "parameters");
    expect(s.pipeline.parameters).toHaveLength(1);
    s = undo(s);
    expect(s.pipeline.parameters).toBeUndefined();
    s = redo(s);
    expect(s.pipeline.parameters).toHaveLength(1);
  });

  it("drops what it remembered for a step that an undo takes away", () => {
    let s = add(start(), "a");
    s = { ...s, pipeline: { ...s.pipeline, fittedStates: { a: fit("a") } } };
    s = add(s, "b");
    s = { ...s, pipeline: { ...s.pipeline, fittedStates: { a: fit("a"), b: fit("b") } } };
    s = undo(s);
    expect(Object.keys(s.pipeline.fittedStates)).toEqual(["a"]);
  });

  it("keeps a bounded number of changes", () => {
    let s = start();
    for (let i = 0; i < HISTORY_LIMIT + 25; i++) s = add(s, `s${i}`);
    expect(s.history!.past.length).toBe(HISTORY_LIMIT);
    let steps = 0;
    while (canUndo(s)) {
      s = undo(s);
      steps++;
    }
    expect(steps).toBe(HISTORY_LIMIT);
    expect(names(s).length).toBe(25);
  });

  it("puts the preview cursor back where it was, never past the last step", () => {
    let s = add(add(add(start(), "a"), "b"), "c");
    s = setPreviewAtStep(s, 2);
    s = recordHistory(s, removeStep(s, "c"));
    expect(s.previewAtStep).toBe(1);
    // Undo restores the cursor as it was before the removal, and the step it pointed at is back.
    s = undo(s);
    expect(names(s)).toEqual(["a", "b", "c"]);
    expect(s.previewAtStep).toBe(2);
    s = redo(s);
    expect(s.previewAtStep).toBeLessThanOrEqual(1);
  });
});
