// A Research run read as a capsule: what the run recorded, in the capsule's shape, with what it did not record listed.

import { describe, expect, it } from "vitest";
import { capsuleOfResearchRun } from "../../lib/repro/capsule/fromResearchRun";
import { capsuleIsIntact } from "../../lib/repro/capsule/hash";
import { capsuleSchema } from "../../lib/repro/capsule/schema";
import { judge } from "../../lib/repro/verify/verdict";
import { runSchema } from "../../lib/research/schemas";

const h = (c: string) => c.repeat(64);

function research(overrides: Record<string, unknown> = {}) {
  const metric = (name: string, split: "train" | "validation" | "test") => ({ name, definition: name, unit: "fraction", split, averaging: "none", direction: name.includes("loss") ? "lower" : "higher" });
  return runSchema.parse({
    schemaVersion: 1, id: "run_1", projectId: "proj_1", sessionId: "s", experimentId: "e", generationId: "g_1", specHash: h("a"), configHash: h("b"), codeHash: h("c"), dataHash: h("d"),
    config: { seed: 1234, epochs: 2, learningRate: 0.01 }, mode: "full", runtime: "python-torch", environment: { python: "3.12.1", torch: "2.5.0", numpy: "2.0.0", device: "cpu" },
    status: "completed",
    history: [
      { epoch: 1, split: "train", metric: "loss", value: 0.9, unit: "value" }, { epoch: 1, split: "validation", metric: "loss", value: 1.0, unit: "value" },
      { epoch: 2, split: "train", metric: "loss", value: 0.5, unit: "value" }, { epoch: 2, split: "validation", metric: "accuracy", value: 0.8, unit: "fraction" },
    ],
    metrics: [{ metric: metric("accuracy", "test"), value: 0.81 }],
    classes: [], confusion: [],
    predictions: [{ rowId: "r1", actual: 1, predicted: 1, scores: [] }],
    artifacts: [{ path: "weights.bin", hash: h("e"), size: 10, kind: "weights", location: "browser", blobHash: null }],
    checks: [{ name: "ran", passed: true, detail: "" }],
    diagnostic: null, startedAt: 1000, finishedAt: 2000,
    ...overrides,
  });
}

describe("a Research run as a capsule", () => {
  it("keeps the hashes the run recorded, its environment and its results, and parses as a capsule", async () => {
    const capsule = await capsuleOfResearchRun(research());
    expect(capsuleSchema.safeParse(capsule).success).toBe(true);
    expect(capsule.run).toMatchObject({ kind: "research", status: "completed", id: "run_1" });
    expect(capsule.code!.hash).toBe(`sha256:${h("c")}`);
    expect(capsule.data!.contentHash).toBe(`sha256:${h("d")}`);
    expect(capsule.training).toMatchObject({ seed: 1234, seeded: true });
    expect(capsule.environment).toMatchObject({ runtime: "native", python: { version: "3.12.1", packages: { torch: "2.5.0", numpy: "2.0.0" }, device: "cpu" } });
    expect(capsule.results.history).toEqual([{ epoch: 1, loss: 0.9, valLoss: 1.0 }, { epoch: 2, loss: 0.5, valAccuracy: 0.8 }]);
    expect(capsule.results.metrics.accuracy).toBe(0.81);
    expect(capsule.artifacts.model!.weightsHash).toBe(`sha256:${h("e")}`);
    expect(await capsuleIsIntact(capsule)).toBe(true);
  });

  it("says when the run had no seed, and carries the memory guard's recoveries when it ran out of memory", async () => {
    const capsule = await capsuleOfResearchRun(research({ config: { epochs: 2 }, recoveries: [{ kind: "oom", step: 3 }, { kind: "recovery", action: "split" }], finalTraining: { microBatch: 4, accumulation: 4, checkpointing: false, precision: "fp32" } }));
    expect(capsule.training).toMatchObject({ seed: null, seeded: false, effective: { microBatch: 4 } });
    expect(capsule.training.recoveries).toHaveLength(2);
    expect(capsule.notRecorded.map((n) => n.field)).toContain("training.seed");
  });

  it("is judged like any other: the same run is Identical, another seed's weights are not", async () => {
    const original = await capsuleOfResearchRun(research());
    expect(judge(original, await capsuleOfResearchRun(research())).verdict).toBe("identical");
    const other = await capsuleOfResearchRun(research({ artifacts: [{ path: "weights.bin", hash: h("f"), size: 10, kind: "weights", location: "browser", blobHash: null }], metrics: [{ metric: { name: "accuracy", definition: "a", unit: "fraction", split: "test", averaging: "none", direction: "higher" }, value: 0.5 }] }));
    expect(judge(original, other).verdict).toBe("not-reproduced");
  });
});
