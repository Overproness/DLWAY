import { describe, expect, it } from "vitest";
import { foldMetricLines, initialProgress, parseMetricLines, readMetricLine } from "@/lib/fineTune/kernel/protocol";
import { rememberedSplit } from "@/lib/fineTune/kernel/records";
import { recoveryLines } from "@/components/studio/finetune/KernelPanels";
import type { ProjectAsset } from "@/lib/project-store";

const line = (value: Record<string, unknown>) => JSON.stringify(value);
const split = (microBatch: number, accumulation: number, extra: Record<string, unknown> = {}) => ({ microBatch, accumulation, checkpointing: false, precision: "fp32", ...extra });

const OOM = { kind: "oom", step: 812, phase: "backward", microBatch: 32, accumulation: 1, effectiveBatch: 32, requestedBytes: 2147483648, error: "CUDA out of memory. Tried to allocate 2.00 GiB", device: "NVIDIA GeForce RTX 3050 Laptop GPU", deviceTotalBytes: 6442450944 };
const RECOVERY = { kind: "recovery", step: 812, action: "split", message: "Ran out of GPU memory at step 812. Continuing with 8 rows at a time, 4 times per step: still 32 per step.", from: split(32, 1), to: split(8, 4), effectiveBatch: 32, changesNumbers: false, lostSteps: 0 };

describe("the memory lines of a run", () => {
  it("reads each new kind into a typed line", () => {
    expect(readMetricLine(line({ kind: "memory", step: 20, allocatedBytes: 100, reservedBytes: 200, peakBytes: 150, deviceFreeBytes: 50, deviceTotalBytes: 400 }))).toEqual({
      kind: "memory", step: 20, allocatedBytes: 100, reservedBytes: 200, peakBytes: 150, deviceFreeBytes: 50, deviceTotalBytes: 400,
    });
    expect(readMetricLine(line(OOM))).toMatchObject({ kind: "oom", step: 812, phase: "backward", microBatch: 32, requestedBytes: 2147483648, device: "NVIDIA GeForce RTX 3050 Laptop GPU" });
    expect(readMetricLine(line(RECOVERY))).toMatchObject({ kind: "recovery", action: "split", from: { microBatch: 32, accumulation: 1 }, to: { microBatch: 8, accumulation: 4 }, changesNumbers: false, lostSteps: 0 });
    expect(readMetricLine(line({ kind: "recovery-failed", step: 9, reason: "static", message: "The model needs 5.1 GB.", suggestions: ["Use a smaller model."], diagnosis: { staticBytes: 5, deviceTotalBytes: 6, device: "x" } }))).toMatchObject({
      kind: "recovery-failed", reason: "static", suggestions: ["Use a smaller model."], diagnosis: { staticBytes: 5, perRowBytes: null, deviceTotalBytes: 6 },
    });
  });

  it("refuses a recovery of an action it does not know, or without a step, instead of guessing", () => {
    expect(readMetricLine(line({ ...RECOVERY, action: "teleport" }))).toBeNull();
    expect(readMetricLine(line({ ...RECOVERY, step: undefined }))).toBeNull();
    expect(readMetricLine(line({ kind: "oom" }))).toBeNull();
  });

  it("folds the story of a run in order: each error, then what was done, then the split it finished with", () => {
    const lines = parseMetricLines([line({ kind: "stage", stage: "training", message: "Training", maxSteps: 40 }), line(OOM), line(RECOVERY), line({ ...OOM, step: 813, microBatch: 8 }), line({ ...RECOVERY, step: 813, action: "checkpointing", from: split(8, 4), to: split(8, 4, { checkpointing: true }) }), line({ kind: "result", bestEpoch: 2, loss: 0.4, finalSettings: split(8, 4, { checkpointing: true }) })].join("\n")).lines;
    const state = foldMetricLines(lines);
    expect(state.recoveries.map((entry) => (entry.type === "oom" ? "oom" : entry.action))).toEqual(["oom", "split", "oom", "checkpointing"]);
    expect(state.finalSettings).toEqual(split(8, 4, { checkpointing: true }));
    expect(state.failure).toBeNull();
  });

  it("keeps the memory line of a step once, in step order, and only when there was a GPU to measure", () => {
    const lines = ["memory"].flatMap(() => [
      { kind: "memory", step: 40, allocatedBytes: 4, deviceTotalBytes: 10 },
      { kind: "memory", step: 20, allocatedBytes: 3, deviceTotalBytes: 10 },
      { kind: "memory", step: 20, allocatedBytes: 3, deviceTotalBytes: 10 },
      { kind: "memory", step: 60, allocatedBytes: null, deviceTotalBytes: null },
    ]);
    const state = foldMetricLines(parseMetricLines(lines.map(line).join("\n")).lines);
    expect(state.memory).toEqual([
      { step: 20, allocatedBytes: 3, deviceTotalBytes: 10 },
      { step: 40, allocatedBytes: 4, deviceTotalBytes: 10 },
    ]);
  });

  it("keeps why nothing fit, and an older screen reading a newer run just does not know the kinds (they are counted, not fatal)", () => {
    const failed = foldMetricLines(parseMetricLines(line({ kind: "recovery-failed", step: 3, reason: "limit", message: "Recovered 8 times.", suggestions: [], diagnosis: {} })).lines);
    expect(failed.failure).toMatchObject({ reason: "limit", message: "Recovered 8 times." });
    const future = parseMetricLines([line({ kind: "gpu-temperature", celsius: 80 }), line(OOM)].join("\n"));
    expect(future.ignored).toBe(1);
    expect(future.lines).toHaveLength(1);
    expect(initialProgress().recoveries).toEqual([]);
  });
});

describe("how the list under the chart reads", () => {
  it("says where it ran out, what it continued at, and that nothing was lost", () => {
    const state = foldMetricLines(parseMetricLines([line(OOM), line(RECOVERY)].join("\n")).lines);
    expect(recoveryLines(state.recoveries).map((l) => l.text)).toEqual(["Step 812 · ran out of memory in the backward pass · continued at 8 × 4 · nothing lost"]);
  });

  it("says when the numbers changed, and when it went back to a checkpoint", () => {
    const state = foldMetricLines(
      parseMetricLines([line(OOM), line({ ...RECOVERY, action: "precision", changesNumbers: true }), line({ ...OOM, step: 900, phase: "optimizer" }), line({ ...RECOVERY, step: 900, action: "reload", lostSteps: null })].join("\n")).lines,
    );
    const lines = recoveryLines(state.recoveries);
    expect(lines[0]).toMatchObject({ text: expect.stringContaining("the numbers change"), changesNumbers: true });
    expect(lines[1].text).toContain("ran out of memory in the optimizer's step");
    expect(lines[1].text).toContain("went back to a checkpoint");
  });
});

describe("remembering what fitted", () => {
  const run = (over: Record<string, unknown>, status: ProjectAsset["status"] = "ready", updatedAt = 10): ProjectAsset =>
    ({
      id: `trainingRun_kernel_${Math.random()}`,
      type: "trainingRun",
      name: "r",
      status,
      module: "fineTune",
      inputs: [],
      outputs: [],
      createdAt: 1,
      updatedAt,
      metadata: { engine: "kernel", method: "lora", baseModelName: "Qwen/Qwen2.5-0.5B", gpu: "RTX 3050 Laptop GPU", hyperparams: { batchSize: 32, maxLength: 512 }, finalSettings: split(8, 4), ...over },
    }) as unknown as ProjectAsset;
  const key = { baseModelName: "Qwen/Qwen2.5-0.5B", gpu: "RTX 3050 Laptop GPU", maxLength: 512 };

  it("offers the split the last run of this model on this GPU finished at, with the rows per step unchanged", () => {
    expect(rememberedSplit([run({})], key)).toMatchObject({ microBatch: 8, accumulation: 4, effectiveBatch: 32 });
  });

  it("takes the latest, and ignores another model, another GPU, another length, a failed run and a run that needed nothing", () => {
    const newer = run({ finalSettings: split(4, 8) }, "ready", 20);
    expect(rememberedSplit([run({}), newer], key)).toMatchObject({ microBatch: 4, runAssetId: newer.id });
    for (const other of [run({ baseModelName: "other/model" }), run({ gpu: "Tesla T4" }), run({ hyperparams: { batchSize: 32, maxLength: 256 } }), run({}, "failed"), run({ finalSettings: undefined }), run({ finalSettings: split(32, 1) })]) {
      expect(rememberedSplit([other], key)).toBeNull();
    }
  });

  it("offers nothing when the GPU is not known", () => {
    expect(rememberedSplit([run({})], { ...key, gpu: null })).toBeNull();
  });
});
