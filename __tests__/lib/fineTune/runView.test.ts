// What the Fine-Tune screen shows of a recorded run: the model it made counts only while that model still exists.

import { describe, it, expect } from "vitest";
import { viewFromAsset } from "../../../components/studio/finetune/runView";
import type { ProjectAsset } from "../../../lib/project-store";

const asset = (over: Partial<ProjectAsset> & { metadata?: Record<string, unknown> }): ProjectAsset => ({
  id: "run-1", type: "trainingRun", name: "Fine-tune: flowers", status: "ready", module: "fineTune", inputs: [], outputs: [], metadata: { kind: "fineTune" },
  createdAt: 1, updatedAt: 2, version: 1,
  ...over,
} as ProjectAsset);

const model = { id: "model-1", type: "modelArtifact" } as ProjectAsset;

describe("viewFromAsset, the model a run made", () => {
  it("names the model the run recorded while the model is there", () => {
    const run = asset({ metadata: { kind: "fineTune", tunedModelAssetId: "model-1" } });
    expect(viewFromAsset(run, (id) => (id === "model-1" ? model : null)).tunedModelAssetId).toBe("model-1");
  });

  it("treats a recorded model that has been deleted as not kept", () => {
    const run = asset({ metadata: { kind: "fineTune", tunedModelAssetId: "model-1" } });
    expect(viewFromAsset(run, () => null).tunedModelAssetId).toBeNull();
  });

  it("takes the recorded id on trust when there is no way to look it up", () => {
    const run = asset({ metadata: { kind: "fineTune", tunedModelAssetId: "model-1" } });
    expect(viewFromAsset(run).tunedModelAssetId).toBe("model-1");
  });

  it("finds the model among the run's outputs when none was recorded, and only if it is a model", () => {
    const run = asset({ outputs: ["table-1", "model-1"] });
    const lookup = (id: string) => (id === "model-1" ? model : id === "table-1" ? ({ id, type: "dataSource" } as ProjectAsset) : null);
    expect(viewFromAsset(run, lookup).tunedModelAssetId).toBe("model-1");
    expect(viewFromAsset(asset({ outputs: ["table-1"] }), lookup).tunedModelAssetId).toBeNull();
  });
});
