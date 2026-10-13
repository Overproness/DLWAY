import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { RETIRED_STEP_NOTES, retiredStepNote } from "../../lib/ml/preprocessing/retiredSteps";
import { getAllTransforms } from "../../lib/ml/preprocessing/registry";

describe("steps that are no longer in the palette but still run", () => {
  it("the Dataset Split step tells whoever opens it where splits are made now", () => {
    const note = retiredStepNote("split-dataset");
    expect(note).toContain("Data Hub");
    expect(note).toContain("keeps running");
    expect(retiredStepNote("filter-rows")).toBeNull();
  });

  it("every note belongs to a step that is registered and offered in no palette", () => {
    const registered = new Map(getAllTransforms().map((t) => [t.id, t]));
    for (const id of Object.keys(RETIRED_STEP_NOTES)) {
      expect(registered.has(id), id).toBe(true);
      expect(registered.get(id)!.surfaces, id).toEqual([]);
    }
  });

  it("every step that PrepFlow cannot offer but a graph may still hold has a note, except Data Hub's own row split", () => {
    const withoutNote = getAllTransforms().filter((t) => Array.isArray(t.surfaces) && t.surfaces.length === 0 && t.id !== "row-split").map((t) => t.id).filter((id) => !retiredStepNote(id));
    expect(withoutNote).toEqual([]);
  });
});
