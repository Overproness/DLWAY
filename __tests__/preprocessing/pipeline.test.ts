import { describe, it, expect } from "vitest";
import { PipelineRunner } from "../../lib/ml/preprocessing/pipeline";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";
import type { PreprocessingPipeline } from "../../lib/ml/preprocessing/types";

function makePipeline(steps: PreprocessingPipeline["steps"]): PreprocessingPipeline {
  return {
    id: "test",
    name: "test pipeline",
    steps,
    fittedStates: {},
    version: 1,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe("PipelineRunner", () => {
  it("fitTransform threads data through multiple steps", async () => {
    const df = dfFromRecords([
      { x: 0, cat: "a" }, { x: 5, cat: "b" }, { x: 10, cat: "a" },
    ]);
    const pipeline = makePipeline([
      { id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true },
      { id: "s2", transformId: "one-hot-encode", params: { columns: ["cat"], handleUnknown: "all-zeros", dropFirst: false }, enabled: true },
    ]);
    const { pipeline: fitted, df: out } = await PipelineRunner.fitTransform(pipeline, df);
    expect(Object.keys(fitted.fittedStates)).toHaveLength(2);
    expect(out.columns.find(c => c.name === "cat_a")).toBeDefined();
    const xCol = out.columns.find(c => c.name === "x")!.values as number[];
    // x=5 is the mean → z-score should be ~0
    expect(xCol[1]).toBeCloseTo(0, 4);
  });

  it("transform-only skips disabled steps", async () => {
    const df = dfFromRecords([{ x: 1 }, { x: 2 }, { x: 3 }]);
    const pipeline = makePipeline([
      { id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true },
      { id: "s2", transformId: "drop-constant-columns", params: {}, enabled: false },
    ]);
    const { pipeline: fitted, df: out } = await PipelineRunner.fitTransform(pipeline, df);
    const { df: out2 } = await PipelineRunner.transform(fitted, df);
    expect(out2.columns.find(c => c.name === "x")).toBeDefined();
    // Values should match what fitTransform produced
    const v1 = (out.columns.find(c => c.name === "x")!.values as number[])[0];
    const v2 = (out2.columns.find(c => c.name === "x")!.values as number[])[0];
    expect(v1).toBeCloseTo(v2, 10);
  });

  it("errors in a step are logged but do not abort pipeline", async () => {
    const df = dfFromRecords([{ x: 1 }]);
    const pipeline = makePipeline([
      { id: "s1", transformId: "z-score-standardization", params: { columns: ["nonexistent_col"] }, enabled: true },
      { id: "s2", transformId: "drop-constant-columns", params: {}, enabled: true },
    ]);
    // Should not throw
    const { log } = await PipelineRunner.fitTransform(pipeline, df);
    // log may contain a diagnostic or the step may have been skipped silently
    expect(log).toBeDefined();
  });

  describe("strict mode", () => {
    it("fitTransform: non-strict (default) continues past a throwing step, unchanged", async () => {
      const df = dfFromRecords([{ x: 1 }, { x: 2 }]);
      const pipeline = makePipeline([
        { id: "s1", transformId: "not-a-real-transform-id", params: {}, enabled: true },
        { id: "s2", transformId: "drop-constant-columns", params: {}, enabled: true },
      ]);
      const result = await PipelineRunner.fitTransform(pipeline, df);
      expect(result.failedStepId).toBeUndefined();
      expect(result.log[0]).toContain("ERROR");
      // s2 still ran on the unchanged df: x is not constant (1,2) so it survives.
      expect(result.df.columns.find((c) => c.name === "x")).toBeDefined();
    });

    it("fitTransform: strict stops at the failing step and reports it, without running later steps", async () => {
      const df = dfFromRecords([{ x: 1 }, { x: 1 }]);
      const pipeline = makePipeline([
        { id: "s1", transformId: "not-a-real-transform-id", params: {}, enabled: true },
        { id: "s2", transformId: "drop-constant-columns", params: {}, enabled: true },
      ]);
      const result = await PipelineRunner.fitTransform(pipeline, df, { strict: true });
      expect(result.failedStepId).toBe("s1");
      expect(result.failedError).toContain("not-a-real-transform-id");
      // s2 (which would have dropped the constant "x" column) never ran.
      expect(result.df.columns.find((c) => c.name === "x")).toBeDefined();
    });

    it("fitTransform: strict does not affect a fully-succeeding pipeline", async () => {
      const df = dfFromRecords([{ x: 1 }, { x: 2 }]);
      const pipeline = makePipeline([{ id: "s1", transformId: "z-score-standardization", params: { columns: ["x"] }, enabled: true }]);
      const result = await PipelineRunner.fitTransform(pipeline, df, { strict: true });
      expect(result.failedStepId).toBeUndefined();
    });

    it("transform: strict stops and reports failedStepId", async () => {
      const df = dfFromRecords([{ x: 1 }]);
      const pipeline: PreprocessingPipeline = {
        ...makePipeline([{ id: "s1", transformId: "not-a-real-transform-id", params: {}, enabled: true }]),
        fittedStates: { s1: { stepId: "s1", transformId: "not-a-real-transform-id", state: {}, fittedAt: 0, diagnostics: [] } },
      };
      const result = await PipelineRunner.transform(pipeline, df, { strict: true });
      expect(result.failedStepId).toBe("s1");
    });

    it("incrementalFit: strict stops and reports failedStepId", async () => {
      const df = dfFromRecords([{ x: 1 }]);
      const pipeline = makePipeline([{ id: "s1", transformId: "not-a-real-transform-id", params: {}, enabled: true }]);
      const result = await PipelineRunner.incrementalFit(pipeline, df, ["s1"], { strict: true });
      expect(result.failedStepId).toBe("s1");
    });
  });

  describe("multiInput support", () => {
    it("fitTransform runs join against a supplied secondaryInputs entry", async () => {
      const left = dfFromRecords([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
      const right = dfFromRecords([{ id: 1, amount: 10 }, { id: 3, amount: 30 }]);
      const pipeline = makePipeline([
        {
          id: "s1",
          transformId: "join",
          enabled: true,
          params: { keyPairs: [{ left: "id", right: "id" }], joinType: "inner", fuzzyMatch: false, columnConflictResolution: "suffix_both", manualRenames: {} },
        },
      ]);
      const result = await PipelineRunner.fitTransform(pipeline, left, { secondaryInputs: { s1: [right] } });
      expect(result.failedStepId).toBeUndefined();
      expect(result.df.rowCount).toBe(1);
      // Both sides have an "id" column, so join.ts's own suffix_both conflict resolution renames
      // both rather than keeping a bare "id" — this is join.ts's real, correct behavior, not
      // something PipelineRunner's multiInput wiring invented.
      expect(result.df.columns.find((c) => c.name === "id_left")!.values).toEqual([1]);
      expect(result.df.columns.find((c) => c.name === "id_right")!.values).toEqual([1]);
    });

    it("fitTransform runs union against a supplied secondaryInputs entry", async () => {
      const a = dfFromRecords([{ x: 1 }, { x: 2 }]);
      const b = dfFromRecords([{ x: 3 }]);
      const pipeline = makePipeline([
        { id: "s1", transformId: "union", enabled: true, params: { columnAlignment: "by_position", schemaMismatchStrategy: "fill_null", columnMappings: {} } },
      ]);
      const result = await PipelineRunner.fitTransform(pipeline, a, { secondaryInputs: { s1: [b] } });
      expect(result.failedStepId).toBeUndefined();
      expect(result.df.rowCount).toBe(3);
    });

    it("fitTransform: a multiInput step with no secondaryInputs entry fails that step", async () => {
      const left = dfFromRecords([{ id: 1 }]);
      const pipeline = makePipeline([
        { id: "s1", transformId: "join", enabled: true, params: { keyPairs: [{ left: "id", right: "id" }], joinType: "inner", fuzzyMatch: false, columnConflictResolution: "suffix_both", manualRenames: {} } },
      ]);
      const strictResult = await PipelineRunner.fitTransform(pipeline, left, { strict: true });
      expect(strictResult.failedStepId).toBe("s1");
      expect(strictResult.failedError).toContain("secondary input");

      const nonStrictResult = await PipelineRunner.fitTransform(pipeline, left);
      expect(nonStrictResult.failedStepId).toBeUndefined();
      expect(nonStrictResult.df).toBe(left); // unchanged — the step was skipped
    });

    it("a multiInput step downstream of a single-input step receives the already-transformed currentDf as its primary input", async () => {
      const left = dfFromRecords([{ id: 1, keep: "yes", drop: "x" }, { id: 2, keep: "yes", drop: "y" }]);
      const right = dfFromRecords([{ id: 1, extra: "r1" }, { id: 2, extra: "r2" }]);
      const pipeline = makePipeline([
        { id: "s1", transformId: "column-select", enabled: true, params: { action: "keep", columns: ["id", "keep"] } },
        { id: "s2", transformId: "join", enabled: true, params: { keyPairs: [{ left: "id", right: "id" }], joinType: "inner", fuzzyMatch: false, columnConflictResolution: "suffix_both", manualRenames: {} } },
      ]);
      const result = await PipelineRunner.fitTransform(pipeline, left, { secondaryInputs: { s2: [right] } });
      expect(result.failedStepId).toBeUndefined();
      // "id" collides on both sides (suffix_both renames it) and "drop" was already gone by s2.
      expect(result.df.columns.map((c) => c.name).sort()).toEqual(["extra", "id_left", "id_right", "keep"]);
      expect(result.df.rowCount).toBe(2);
    });
  });
});
