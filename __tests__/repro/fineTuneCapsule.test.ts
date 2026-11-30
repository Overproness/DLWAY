// The capsules M4 gained: a fine-tune in the browser (script, rows' hash, settings, weights; not seeded), and a verification's held-out answers compared row by row.

import { describe, expect, it, vi } from "vitest";
import { memoryBlobs } from "../../lib/repro/capsule/blobs";
import { fineTuneCapsule } from "../../lib/repro/capsule/fineTuneRun";
import { capsuleSchema } from "../../lib/repro/capsule/schema";
import { capsuleIsIntact } from "../../lib/repro/capsule/hash";
import { methodsOf } from "../../lib/repro/methods";
import { judge } from "../../lib/repro/verify/verdict";

describe("the capsule of a fine-tune in the browser", () => {
  const input = {
    runId: "run1", projectId: "p", script: "console.log(1)", datasetAssetId: "ds", dataName: "reviews",
    rows: { train: [{ x: "good", y: "pos" }], val: [{ x: "bad", y: "neg" }] }, target: "y", classes: ["neg", "pos"], split: "held-out" as const,
    settings: { baseModel: "mobilebert", method: "head", epochs: 3, batchSize: 16, learningRate: 0.001 },
    epochs: [{ epoch: 1, loss: 0.7, accuracy: 0.5, valLoss: 0.6, valAccuracy: 1 }], status: "completed" as const,
    artifact: { weightDataBase64: "AAAAAA==" } as never, modelAssetId: "m", startedAt: 1,
  };

  it("holds what the run was made of and says what it does not know", async () => {
    const blobs = memoryBlobs();
    const capsule = await fineTuneCapsule({ ...input, blobs });
    expect(capsuleSchema.safeParse(capsule).success).toBe(true);
    expect(await capsuleIsIntact(capsule)).toBe(true);
    expect(capsule.run.kind).toBe("finetune-browser");
    expect(await blobs.get(capsule.code!.blob)).toBe("console.log(1)");
    expect(capsule.data).toMatchObject({ name: "reviews", rows: 2, target: "y", classes: ["neg", "pos"] });
    expect(capsule.artifacts.model!.weightsHash).toMatch(/^sha256:/);
    expect(capsule.training.seeded).toBe(false);
    expect(capsule.notRecorded.map((n) => n.field)).toContain("training.seed");
    const methods = JSON.stringify(methodsOf(capsule, null));
    expect(methods).toContain("mobilebert");
    expect(methods).not.toContain("seed null");
    // another row, another hash of the data
    const other = await fineTuneCapsule({ ...input, rows: { train: [], val: [] }, blobs });
    expect(other.data!.contentHash).not.toBe(capsule.data!.contentHash);
  });

  it("takes the held-out answers into the verdict when they differ more than allowed", async () => {
    const base = await fineTuneCapsule({ ...input, blobs: memoryBlobs() });
    const agreed = judge(base, base, { sameCode: true, predictions: { rows: 100, agreement: 1 } });
    const apart = judge(base, base, { sameCode: true, predictions: { rows: 100, agreement: 0.5 } });
    expect(agreed.comparison!.predictions).toMatchObject({ ok: true });
    expect(apart.comparison!.predictions).toMatchObject({ ok: false });
  });
});
vi.setConfig({ testTimeout: 30000 });
