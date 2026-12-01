// The training settings a stored model gives back: all of them. The canvas reads them again whenever the project changes, so a setting left out here is switched off behind the person's back
// (X-ray, a pinned seed and the number of runs were, until this test).

import { describe, expect, it } from "vitest";
import { DEFAULT_TRAINING, trainingFromSaved, type TrainingSettings } from "@/components/studio/builder/types";

describe("the settings read back from a stored model", () => {
  const everything: Required<TrainingSettings> = { modelName: "m", checkpointFrequency: 2, resume: true, epochs: 7, batchSize: 8, shuffle: false, earlyStoppingEnabled: true, earlyStoppingPatience: 4, startFrom: "models/a", seed: 0, repeats: 3, sameSplit: true, xray: true, xrayDetailed: true };

  it("keeps every one of them", () => {
    expect(trainingFromSaved(JSON.parse(JSON.stringify(everything)))).toEqual(everything);
  });

  it("fills in the defaults for a model that says nothing, and adds none of the optional ones", () => {
    expect(trainingFromSaved(undefined)).toEqual(DEFAULT_TRAINING);
    expect(trainingFromSaved({ modelName: "m", xray: false })).toEqual({ ...DEFAULT_TRAINING, modelName: "m" });
  });
});
