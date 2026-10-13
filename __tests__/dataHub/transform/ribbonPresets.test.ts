import { describe, it, expect } from "vitest";
import "../../../lib/ml/preprocessing/transforms";
import { getTransform, defaultParams } from "../../../lib/ml/preprocessing/registry";
import { DATA_HUB_TRANSFORM_IDS } from "../../../lib/ml/preprocessing/surfaces";
import { RIBBON_PRESETS } from "../../../lib/dataHub/transform/ribbonPresets";

describe("ribbon presets", () => {
  it("each is a tool of the Transform window with settings that tool has", () => {
    for (const preset of RIBBON_PRESETS) {
      const transform = getTransform(preset.transformId);
      expect(transform, preset.id).toBeDefined();
      expect(DATA_HUB_TRANSFORM_IDS.has(preset.transformId), `${preset.id} is on the Transform window`).toBe(true);
      for (const [key, value] of Object.entries(preset.params)) {
        const field = transform!.paramsSchema.properties[key];
        expect(field, `${preset.id}: ${key} is a setting of ${preset.transformId}`).toBeDefined();
        if (field.enum) expect(field.enum, `${preset.id}: ${key}`).toContain(value);
      }
    }
  });

  it("makes a step that passes the tool's own checks", () => {
    for (const preset of RIBBON_PRESETS) {
      const transform = getTransform(preset.transformId)!;
      const params = { ...defaultParams(preset.transformId), ...preset.params };
      // A tool that needs a column says so; that is for the form to fill, not a preset that is wrong.
      const problem = transform.validateParams?.(params as never) ?? null;
      expect(problem === null || /column|Pick/i.test(problem), `${preset.id}: ${problem}`).toBe(true);
    }
  });

  it("has an id and a label for each, without repeats", () => {
    expect(new Set(RIBBON_PRESETS.map((p) => p.id)).size).toBe(RIBBON_PRESETS.length);
    expect(RIBBON_PRESETS.every((p) => p.label.trim() !== "" && p.hint.trim() !== "")).toBe(true);
  });
});
