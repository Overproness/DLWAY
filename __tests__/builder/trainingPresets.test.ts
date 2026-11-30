import { describe, expect, it } from "vitest";
import { TRAINING_PRESETS, presetApplied } from "@/components/studio/builder/presetDefinitions";
import { DEFAULT_TRAINING, type TrainingSettings } from "@/components/studio/builder/types";

const apply = (training: TrainingSettings, id: string): TrainingSettings => ({ ...training, ...TRAINING_PRESETS.find((p) => p.id === id)!.patch });

describe("training presets", () => {
  it("are only settings the dialog already shows, and each says what it sets", () => {
    const fields = new Set(Object.keys(DEFAULT_TRAINING));
    for (const preset of TRAINING_PRESETS) {
      expect(preset.description.length).toBeGreaterThan(30);
      for (const key of Object.keys(preset.patch)) expect(fields.has(key)).toBe(true);
    }
    expect(TRAINING_PRESETS.map((p) => p.id)).toEqual(["quick", "low-memory", "low-power"]);
  });

  it("set what they promise", () => {
    expect(apply({ ...DEFAULT_TRAINING, epochs: 50, resume: true }, "quick")).toMatchObject({ epochs: 1, checkpointFrequency: 0, earlyStoppingEnabled: false, resume: false });
    expect(apply(DEFAULT_TRAINING, "low-memory").batchSize).toBe(16);
    expect(TRAINING_PRESETS.find((p) => p.id === "low-memory")!.memoryBudgetGb).toBe(2);
    expect(apply(DEFAULT_TRAINING, "low-power")).toMatchObject({ checkpointFrequency: 1, earlyStoppingEnabled: true, earlyStoppingPatience: 3 });
  });

  it("show as chosen exactly while the settings say what they say", () => {
    const quick = TRAINING_PRESETS[0];
    expect(presetApplied(DEFAULT_TRAINING, quick)).toBe(false);
    const applied = apply(DEFAULT_TRAINING, "quick");
    expect(presetApplied(applied, quick)).toBe(true);
    expect(presetApplied({ ...applied, epochs: 2 }, quick)).toBe(false);
  });
});
