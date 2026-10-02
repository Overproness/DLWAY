import { describe, it, expect } from "vitest";
import {
  serializePrepFlow,
  deserializePrepFlow,
  isValidPrepFlowArtifact,
  validatePrepFlowCompatibility,
} from "../../lib/ml/preprocessing/serialization";
import { dfFromRecords, dfToColumnMeta } from "../../lib/ml/preprocessing/types";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import type { PreprocessingPipeline } from "../../lib/ml/preprocessing/types";

async function makeFittedPipeline(): Promise<{ pipeline: PreprocessingPipeline }> {
  const df = dfFromRecords([{ x: 1 }, { x: 2 }, { x: 3 }]);
  const pipeline: PreprocessingPipeline = {
    id: "p1", name: "test", steps: [
      { id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true },
    ],
    fittedStates: {}, version: 1, createdAt: 0, updatedAt: 0,
  };
  const { pipeline: fitted } = await PipelineRunner.fitTransform(pipeline, df);
  return { pipeline: fitted };
}

describe("PrepFlowArtifact serialization", () => {
  it("isValidPrepFlowArtifact rejects malformed input", () => {
    expect(isValidPrepFlowArtifact(null)).toBe(false);
    expect(isValidPrepFlowArtifact({ formatVersion: 99 })).toBe(false);
    expect(isValidPrepFlowArtifact("string")).toBe(false);
  });

  it("round-trips through JSON without data loss", async () => {
    const df = dfFromRecords([{ x: 1 }, { x: 2 }]);
    const { pipeline } = await makeFittedPipeline();
    const inputSchema = dfToColumnMeta(df);
    const artifact = serializePrepFlow(pipeline, inputSchema, inputSchema, df.rowCount);
    const json = JSON.stringify(artifact);
    const parsed = JSON.parse(json);
    expect(isValidPrepFlowArtifact(parsed)).toBe(true);
    const restored = deserializePrepFlow(parsed);
    expect(restored).not.toBeNull();
    expect(restored!.pipeline.steps).toHaveLength(1);
    expect(JSON.stringify(restored)).toBe(JSON.stringify(artifact));
  });

  it("validatePrepFlowCompatibility catches missing transforms", async () => {
    const df = dfFromRecords([{ x: 1 }]);
    const { pipeline } = await makeFittedPipeline();
    const inputSchema = dfToColumnMeta(df);
    const artifact = serializePrepFlow(pipeline, inputSchema, inputSchema, 1);

    // Corrupt one transformId
    const corrupted = JSON.parse(JSON.stringify(artifact));
    corrupted.pipeline.fittedStates["s1"].transformId = "nonexistent-transform-xyz";

    const { ok, missingTransforms } = validatePrepFlowCompatibility(corrupted);
    expect(ok).toBe(false);
    expect(missingTransforms.length).toBeGreaterThan(0);
  });
});
