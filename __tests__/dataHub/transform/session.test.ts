import { describe, it, expect } from "vitest";
import {
  createSession,
  addStep,
  addSteps,
  replaceSteps,
  removeStep,
  moveStep,
  toggleStepEnabled,
  updateStepParams,
  renameStep,
  setPreviewAtStep,
  setPreviewMode,
  setSampleRows,
  pipelineUpToPreview,
  markClean,
  isDirty,
  pipelineFromSpecs,
} from "../../../lib/dataHub/transform/session";

function base() {
  return createSession({ recipeId: "r1", datasetId: "d1", baseVersionId: "v1" });
}

describe("createSession", () => {
  it("defaults sampleRows to 10,000 and starts clean with an empty pipeline", () => {
    const s = base();
    expect(s.sampleRows).toBe(10_000);
    expect(s.pipeline.steps).toEqual([]);
    expect(s.previewAtStep).toBeNull();
    expect(s.previewMode).toBe("sample");
    expect(isDirty(s)).toBe(false);
  });

  it("accepts an existing pipeline and an explicit sampleRows", () => {
    const pipeline = { id: "p", name: "n", steps: [], fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0 };
    const s = createSession({ recipeId: "r1", datasetId: "d1", baseVersionId: "v1", pipeline, sampleRows: 500 });
    expect(s.pipeline).toBe(pipeline);
    expect(s.sampleRows).toBe(500);
  });
});

describe("pipelineFromSpecs", () => {
  it("builds an enabled pipeline with generated ids from step specs", () => {
    const p = pipelineFromSpecs([
      { transformId: "drop-constant-columns", params: {}, label: "Drop constant columns" },
      { transformId: "deduplicate-rows", params: { keepFirst: true } },
    ]);
    expect(p.steps).toHaveLength(2);
    expect(p.steps[0]).toMatchObject({ transformId: "drop-constant-columns", enabled: true, label: "Drop constant columns" });
    expect(p.steps[1]).toMatchObject({ transformId: "deduplicate-rows", params: { keepFirst: true }, enabled: true });
    expect(p.steps[1]).not.toHaveProperty("label");
    expect(p.steps[0].id).not.toBe(p.steps[1].id);
    expect(p.version).toBe(1);
  });

  it("feeds createSession a real starting pipeline", () => {
    const p = pipelineFromSpecs([{ transformId: "filter-rows", params: { conditions: [] } }]);
    const s = createSession({ recipeId: "r", datasetId: "d", baseVersionId: "v", pipeline: p });
    expect(s.pipeline.steps).toHaveLength(1);
    expect(pipelineUpToPreview(s)).toHaveLength(1);
  });
});

describe("addStep / removeStep", () => {
  it("addStep appends by default and returns the new step's id", () => {
    const { session, stepId } = addStep(base(), "column-select", { action: "keep", columns: ["a"] });
    expect(session.pipeline.steps).toHaveLength(1);
    expect(session.pipeline.steps[0].id).toBe(stepId);
    expect(session.pipeline.steps[0].enabled).toBe(true);
    expect(isDirty(session)).toBe(true);
  });

  it("addStep honors an explicit options.stepId instead of generating one", () => {
    const { session, stepId } = addStep(base(), "column-select", {}, { stepId: "my-custom-id" });
    expect(stepId).toBe("my-custom-id");
    expect(session.pipeline.steps[0].id).toBe("my-custom-id");
  });

  it("addStep at an explicit index inserts there", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    s = addStep(s, "b", {}).session;
    const { session } = addStep(s, "c", {}, { atIndex: 1 });
    expect(session.pipeline.steps.map((st) => st.transformId)).toEqual(["a", "c", "b"]);
  });

  it("removeStep drops the step and its fitted state, marks dirty from that index", () => {
    let s = base();
    const first = addStep(s, "a", {});
    s = first.session;
    s = addStep(s, "b", {}).session;
    s = { ...s, pipeline: { ...s.pipeline, fittedStates: { [first.stepId]: { stepId: first.stepId, transformId: "a", state: {}, fittedAt: 0, diagnostics: [] } } } };

    const removed = removeStep(s, first.stepId);
    expect(removed.pipeline.steps.map((st) => st.transformId)).toEqual(["b"]);
    expect(removed.pipeline.fittedStates[first.stepId]).toBeUndefined();
    expect(isDirty(removed)).toBe(true);
  });

  it("removeStep on an unknown id is a no-op", () => {
    const s = base();
    expect(removeStep(s, "nope")).toBe(s);
  });

  it("addSteps appends several in order and returns their ids", () => {
    let s = base();
    s = addStep(s, "existing", {}).session;
    const { session, stepIds } = addSteps(s, [
      { transformId: "filter-rows", params: { conditions: [] }, label: "Filter" },
      { transformId: "sort-rows", params: { columns: [] } },
    ]);
    expect(session.pipeline.steps.map((st) => st.transformId)).toEqual(["existing", "filter-rows", "sort-rows"]);
    expect(stepIds).toHaveLength(2);
    expect(session.pipeline.steps[1].id).toBe(stepIds[0]);
    expect(session.pipeline.steps[1].label).toBe("Filter");
    expect(session.pipeline.steps[2].label).toBeUndefined();
  });

  it("addSteps with an empty list is a plain no-op on the steps", () => {
    const s = base();
    const { session, stepIds } = addSteps(s, []);
    expect(session.pipeline.steps).toEqual([]);
    expect(stepIds).toEqual([]);
  });

  it("replaceSteps swaps the whole step list, drops all fitted state, resets previewAtStep, dirties from 0", () => {
    let s = base();
    s = addStep(s, "trim-whitespace", {}).session;
    s = addStep(s, "cast-type", {}).session;
    s = setPreviewAtStep(s, 1);
    s = { ...s, pipeline: { ...s.pipeline, fittedStates: { x: { stepId: "x", transformId: "trim-whitespace", state: {}, fittedAt: 0, diagnostics: [] } } } };

    const { session, stepIds } = replaceSteps(s, [
      { transformId: "filter-rows", params: { conditions: [] }, label: "Filter" },
      { transformId: "column-select", params: { action: "keep", columns: ["a"] } },
    ]);
    expect(session.pipeline.steps.map((st) => st.transformId)).toEqual(["filter-rows", "column-select"]);
    expect(session.pipeline.fittedStates).toEqual({});
    expect(session.previewAtStep).toBeNull();
    expect(session.dirtyFromStep).toBe(0);
    expect(session.pipeline.steps[0].id).toBe(stepIds[0]);
    expect(session.pipeline.version).toBe(s.pipeline.version + 1);
  });

  it("replaceSteps with an empty list clears the pipeline", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    const { session } = replaceSteps(s, []);
    expect(session.pipeline.steps).toEqual([]);
  });

  it("removeStep clamps previewAtStep into range, falling back to null when the pipeline becomes empty", () => {
    let s = base();
    const a = addStep(s, "a", {});
    s = a.session;
    s = addStep(s, "b", {}).session;
    s = setPreviewAtStep(s, 1); // pointing at "b"

    const afterRemovingB = removeStep(s, s.pipeline.steps[1].id);
    expect(afterRemovingB.previewAtStep).toBe(0); // clamped to the new last index

    const afterRemovingAlsoA = removeStep(afterRemovingB, afterRemovingB.pipeline.steps[0].id);
    expect(afterRemovingAlsoA.previewAtStep).toBeNull();
  });
});

describe("moveStep", () => {
  it("reorders a step to the target index", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    s = addStep(s, "b", {}).session;
    s = addStep(s, "c", {}).session;
    const cId = s.pipeline.steps[2].id;

    const moved = moveStep(s, cId, 0);
    expect(moved.pipeline.steps.map((st) => st.transformId)).toEqual(["c", "a", "b"]);
  });

  it("clamps the target index into range instead of throwing", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    s = addStep(s, "b", {}).session;
    const aId = s.pipeline.steps[0].id;
    const moved = moveStep(s, aId, 999);
    expect(moved.pipeline.steps.map((st) => st.transformId)).toEqual(["b", "a"]);
  });

  it("is a no-op (same session reference) when moving to its own position or an unknown id", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    const aId = s.pipeline.steps[0].id;
    expect(moveStep(s, aId, 0)).toBe(s);
    expect(moveStep(s, "nope", 0)).toBe(s);
  });
});

describe("toggleStepEnabled / updateStepParams / renameStep", () => {
  it("toggleStepEnabled flips enabled and marks dirty", () => {
    let s = base();
    const { session, stepId } = addStep(s, "a", {});
    s = markClean(session, session.pipeline.steps.length);
    expect(isDirty(s)).toBe(false);

    const toggled = toggleStepEnabled(s, stepId);
    expect(toggled.pipeline.steps[0].enabled).toBe(false);
    expect(isDirty(toggled)).toBe(true);
  });

  it("updateStepParams merges into existing params without dropping untouched keys", () => {
    const { session, stepId } = addStep(base(), "cast-type", { columns: {}, extra: "keep-me" });
    const updated = updateStepParams(session, stepId, { columns: { a: { targetType: "int64" } } });
    expect(updated.pipeline.steps[0].params).toEqual({ extra: "keep-me", columns: { a: { targetType: "int64" } } });
  });

  it("renameStep sets the label without marking the session dirty (display-only)", () => {
    const { session, stepId } = addStep(base(), "a", {});
    const clean = markClean(session, session.pipeline.steps.length);
    const renamed = renameStep(clean, stepId, "My Step");
    expect(renamed.pipeline.steps[0].label).toBe("My Step");
    expect(isDirty(renamed)).toBe(false);
  });
});

describe("preview cursor + pipelineUpToPreview", () => {
  it("previewAtStep null resolves to the last *enabled* step, skipping disabled trailing steps", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    const b = addStep(s, "b", {});
    s = b.session;
    s = addStep(s, "c", {}).session;
    s = toggleStepEnabled(s, s.pipeline.steps[2].id); // disable "c"

    const prefix = pipelineUpToPreview(s);
    expect(prefix.map((st) => st.transformId)).toEqual(["a", "b"]);
  });

  it("setPreviewAtStep clamps into range and drives pipelineUpToPreview", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    s = addStep(s, "b", {}).session;
    s = addStep(s, "c", {}).session;

    s = setPreviewAtStep(s, 1);
    expect(pipelineUpToPreview(s).map((st) => st.transformId)).toEqual(["a", "b"]);

    s = setPreviewAtStep(s, 999);
    expect(s.previewAtStep).toBe(2);

    s = setPreviewAtStep(s, null);
    expect(s.previewAtStep).toBeNull();
  });

  it("pipelineUpToPreview returns [] for an empty pipeline", () => {
    expect(pipelineUpToPreview(base())).toEqual([]);
  });

  it("setPreviewMode / setSampleRows update their fields; sampleRows floors and clamps to >= 1", () => {
    let s = base();
    s = setPreviewMode(s, "full");
    expect(s.previewMode).toBe("full");
    s = setSampleRows(s, 250.9);
    expect(s.sampleRows).toBe(250);
    s = setSampleRows(s, -5);
    expect(s.sampleRows).toBe(1);
  });
});

describe("dirty tracking", () => {
  it("markClean sets dirtyFromStep to the given count", () => {
    const { session } = addStep(base(), "a", {});
    expect(isDirty(session)).toBe(true);
    const clean = markClean(session, session.pipeline.steps.length);
    expect(markClean(clean, session.pipeline.steps.length)).toBe(clean);
    expect(isDirty(clean)).toBe(false);
  });

  it("an edit at an earlier index widens dirtiness (min of the two)", () => {
    let s = base();
    s = addStep(s, "a", {}).session;
    s = addStep(s, "b", {}).session;
    s = markClean(s, s.pipeline.steps.length);
    expect(isDirty(s)).toBe(false);

    const aId = s.pipeline.steps[0].id;
    const dirtied = updateStepParams(s, aId, { x: 1 });
    expect(dirtied.dirtyFromStep).toBe(0);
    expect(isDirty(dirtied)).toBe(true);
  });
});
