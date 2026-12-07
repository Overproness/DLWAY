import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  V1_OP_KINDS, epochEventSchema, eventSchema, irSchema, isSafeRelativePath, projectCompatibility, projectConsistencyProblems, projectSchema, relativePath, runSchema, hashRef,
} from "@/lib/portable/schema";

const FIXTURES = join(process.cwd(), "__tests__/fixtures/portable/v1");
const json = (slug: string, rel: string) => JSON.parse(readFileSync(join(FIXTURES, slug, rel), "utf8"));
const digitsIr = () => json("digits-cnn", "dlway/designs/digits-cnn/ir.json");
const digitsProject = () => json("digits-cnn", "dlway.json");
const issues = (schema: { safeParse(v: unknown): { success: boolean; error?: { issues: { message: string }[] } } }, value: unknown) => {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error!.issues.map((i) => i.message);
};

const h = "sha256:" + "a".repeat(64);

describe("paths and hashes", () => {
  it("accepts a relative, forward-slash path", () => {
    for (const p of ["dlway.json", "dlway/designs/a/ir.json", "a b/c.d", "x/.hidden"]) expect(isSafeRelativePath(p), p).toBe(true);
  });
  it("refuses a path that could leave the folder or is not portable", () => {
    for (const p of ["", "/etc/passwd", "../x", "a/../b", "a//b", "a/./b", "C:/x", "a\\b", "a\u0000b", "x".repeat(513)]) expect(isSafeRelativePath(p), p).toBe(false);
    expect(relativePath.safeParse("../x").success).toBe(false);
    expect(relativePath.safeParse("a/b").success).toBe(true);
  });
  it("writes a hash as sha256: and 64 lowercase hex digits", () => {
    expect(hashRef.safeParse(h).success).toBe(true);
    for (const bad of ["a".repeat(64), "sha256:" + "A".repeat(64), "sha256:" + "a".repeat(63), "md5:" + "a".repeat(32)]) expect(hashRef.safeParse(bad).success, bad).toBe(false);
  });
});

describe("dlway.json", () => {
  it("keeps a field a newer writer added instead of stripping or refusing it", () => {
    const withExtra = { ...digitsProject(), addedLater: { x: 1 } };
    const parsed = projectSchema.parse(withExtra) as Record<string, unknown>;
    expect(parsed.addedLater).toEqual({ x: 1 });
  });

  it("tells a newer major version from a usable one without trusting the rest of the file", () => {
    expect(projectCompatibility(digitsProject())).toBe("ok");
    expect(projectCompatibility({ format: "dlway-project", formatVersion: 2, anything: "else" })).toBe("newer");
    expect(projectCompatibility({ format: "something-else", formatVersion: 1 })).toBe("invalid");
    expect(projectCompatibility({ formatVersion: 1 })).toBe("invalid");
    expect(projectCompatibility(null)).toBe("invalid");
    // Version 2 is not v1, so the v1 schema itself refuses it: a reader must check compatibility first.
    expect(projectSchema.safeParse({ ...digitsProject(), formatVersion: 2 }).success).toBe(false);
  });

  it("refuses an unsafe path anywhere a path is kept, including the keys of `files`", () => {
    const project = digitsProject();
    expect(projectSchema.safeParse({ ...project, files: { "../escape.txt": h } }).success).toBe(false);
    expect(projectSchema.safeParse({ ...project, designs: [{ ...project.designs[0], path: "/abs" }] }).success).toBe(false);
    expect(projectSchema.safeParse({ ...project, files: { "ok.txt": "deadbeef" } }).success).toBe(false);
  });

  it("reports an inconsistent index without refusing to read it", () => {
    const project = projectSchema.parse(digitsProject());
    expect(projectConsistencyProblems(project)).toEqual([]);
    const stale = projectSchema.parse({
      ...digitsProject(),
      designs: [...digitsProject().designs, { ...digitsProject().designs[0] }],
      runs: [{ id: "r1", path: "dlway/runs/r1", designId: "gone", datasetVersionId: "dsv_gone", runtime: "native-pytorch", status: "completed" }],
    });
    const problems = projectConsistencyProblems(stale);
    expect(problems.some((p) => p.includes('design id "mg_digits_cnn" appears more than once'))).toBe(true);
    expect(problems.some((p) => p.includes("design gone"))).toBe(true);
    expect(problems.some((p) => p.includes("dataset version dsv_gone"))).toBe(true);
    const contradictory = projectSchema.parse({ ...digitsProject(), designs: [{ ...digitsProject().designs[0], portable: false, notPortable: [] }] });
    expect(projectConsistencyProblems(contradictory).some((p) => p.includes("lists no reason"))).toBe(true);
  });
});

describe("ir.json", () => {
  it("accepts the fixtures' IR, and lists the v1 op kinds the spec names", () => {
    expect(irSchema.safeParse(digitsIr()).success).toBe(true);
    expect([...V1_OP_KINDS]).toEqual([
      "dense", "conv2d", "maxpool2d", "avgpool2d", "globalavgpool2d", "flatten", "reshape", "batchnorm", "layernorm", "dropout", "relu", "leaky_relu", "gelu", "silu", "sigmoid", "tanh", "softmax", "add", "concat", "lstm", "gru", "simple_rnn",
      "embedding", "conv1d", "maxpool1d", "avgpool1d", "globalmaxpool2d", "depthwiseconv2d", "separableconv2d", "convtranspose2d", "spatialdropout1d", "alphadropout",
      "multiply", "average", "subtract", "mish", "groupnorm", "instancenorm", "rmsnorm", "adaptiveavgpool2d", "permute", "repeatvector", "timedense", "convtranspose1d",
      "attention", "crossattention", "positionalencoding", "transformerencoder", "transformerdecoder", "feedforward",
    ]);
  });

  it("refuses an op outside the portable subset, and an op missing a parameter", () => {
    const lstm = digitsIr();
    lstm.ops[0] = { id: "conv1", kind: "lstm", inputs: ["input"], params: {} };
    expect(irSchema.safeParse(lstm).success).toBe(false);
    const noUnits = digitsIr();
    noUnits.ops[4].params = { bias: true };
    expect(irSchema.safeParse(noUnits).success).toBe(false);
  });

  it("refuses padding that is not explicit", () => {
    const ir = digitsIr();
    ir.ops[0].params.padding = "same";
    expect(irSchema.safeParse(ir).success).toBe(false);
  });

  it("refuses the wrong number of inputs for an op", () => {
    const merge = digitsIr();
    merge.ops.push({ id: "sum", kind: "add", inputs: ["fc"], params: {} });
    expect(irSchema.safeParse(merge).success).toBe(false);
    const unary = digitsIr();
    unary.ops[1].inputs = ["input", "conv1"];
    expect(irSchema.safeParse(unary).success).toBe(false);
  });

  it("holds the graph together: ops in order, unique ids, an output that is an op", () => {
    const later = digitsIr();
    later.ops[0].inputs = ["fc"]; // reads an op listed after it
    expect(issues(irSchema, later).some((m) => m.includes("not \"input\" or an earlier op"))).toBe(true);
    const dup = digitsIr();
    dup.ops[1].id = "conv1";
    expect(issues(irSchema, dup).some((m) => m.includes("used twice"))).toBe(true);
    const reserved = digitsIr();
    reserved.ops[0].id = "input";
    expect(issues(irSchema, reserved).some((m) => m.includes("names the model input"))).toBe(true);
    const output = digitsIr();
    output.output.id = "nowhere";
    expect(issues(irSchema, output).some((m) => m.includes("is not an op"))).toBe(true);
  });

  it("holds parameters to their ops", () => {
    const orphan = digitsIr();
    orphan.parameters.push({ name: "ghost.weight", shape: [1], dtype: "float32" });
    expect(issues(irSchema, orphan).some((m) => m.includes("belongs to no op"))).toBe(true);
    const twice = digitsIr();
    twice.parameters.push({ ...twice.parameters[0] });
    expect(issues(irSchema, twice).some((m) => m.includes("listed twice"))).toBe(true);
    const badName = digitsIr();
    badName.parameters[0].name = "conv1/kernel";
    expect(irSchema.safeParse(badName).success).toBe(false);
  });

  it("holds the class list to the task", () => {
    const ten = digitsIr();
    ten.data.classes = ["a"];
    expect(issues(irSchema, ten).some((m) => m.includes("at least two"))).toBe(true);
    const binary = digitsIr();
    binary.data.task = "binary";
    expect(issues(irSchema, binary).some((m) => m.includes("exactly two"))).toBe(true);
    const regression = digitsIr();
    regression.data.task = "regression";
    expect(issues(irSchema, regression).some((m) => m.includes("no classes"))).toBe(true);
    const repeated = digitsIr();
    repeated.data.classes = ["0", "0", ...repeated.data.classes.slice(2)];
    expect(issues(irSchema, repeated).some((m) => m.includes("distinct"))).toBe(true);
  });

  it("keeps a field a newer writer added to an op", () => {
    const ir = digitsIr();
    ir.ops[0].params.groups = 1;
    ir.ops[0].later = "kept";
    const parsed = irSchema.parse(ir);
    expect((parsed.ops[0] as Record<string, unknown>).later).toBe("kept");
    expect((parsed.ops[0].params as Record<string, unknown>).groups).toBe(1);
  });
});

describe("run.json", () => {
  const run = () => ({
    formatVersion: 1, id: "run_1", designId: "mg_1", irHash: h, datasetVersionId: "dsv_1", dataContentHash: h,
    runtime: "native-pytorch", status: "completed", config: digitsIr().training, seed: 1234,
    hardware: { device: "cuda", name: "NVIDIA GeForce RTX 3050 Laptop GPU", memoryGB: 6, cuda: "13.2" },
    environment: { python: "3.11.9", torch: "2.14.1+cu132" },
    startedAt: "2026-11-01T10:00:00.000Z", finishedAt: "2026-11-01T10:15:12.000Z", durationMs: 912000,
    metrics: { loss: 0.31, accuracy: 0.91 }, artifacts: { weights: { path: "dlway/runs/run_1/weights.safetensors", sha256: h }, onnx: null },
    writer: { app: "runner", version: "portable-runner@1", at: "2026-11-01T10:15:12.000Z" },
  });

  it("accepts a completed run, and a browser run with no hardware", () => {
    expect(runSchema.safeParse(run()).success).toBe(true);
    expect(runSchema.safeParse({ ...run(), runtime: "browser-tfjs", hardware: null }).success).toBe(true);
  });

  it("holds a run to the rules a reader relies on", () => {
    expect(issues(runSchema, { ...run(), finishedAt: "2026-11-01T09:00:00.000Z" }).some((m) => m.includes("finished before it started"))).toBe(true);
    expect(issues(runSchema, { ...run(), artifacts: { weights: null, onnx: null } }).some((m) => m.includes("has weights"))).toBe(true);
    expect(issues(runSchema, { ...run(), status: "failed", artifacts: { weights: null, onnx: null } }).some((m) => m.includes("says why"))).toBe(true);
    const failed = { ...run(), status: "failed", artifacts: { weights: null, onnx: null }, error: { code: "DATA_HASH_MISMATCH", message: "data.parquet changed" } };
    expect(runSchema.safeParse(failed).success).toBe(true);
    expect(runSchema.safeParse({ ...run(), seed: -1 }).success).toBe(false);
    expect(runSchema.safeParse({ ...run(), metrics: { loss: Number.NaN } }).success).toBe(false);
  });
});

describe("events.jsonl", () => {
  it("accepts any line with a kind and a time, so a reader skips kinds it does not know", () => {
    expect(eventSchema.safeParse({ kind: "oom", t: 1, step: 8 }).success).toBe(true);
    expect(eventSchema.safeParse({ kind: "", t: 1 }).success).toBe(false);
    expect(eventSchema.safeParse({ kind: "epoch" }).success).toBe(false);
  });
  it("checks the epoch line more closely", () => {
    expect(epochEventSchema.safeParse({ kind: "epoch", t: 1, epoch: 3, totalEpochs: 20, loss: 0.5, valLoss: 0.6, valAccuracy: 0.8 }).success).toBe(true);
    expect(epochEventSchema.safeParse({ kind: "epoch", t: 1, epoch: 0, totalEpochs: 20, loss: 0.5 }).success).toBe(false);
    expect(epochEventSchema.safeParse({ kind: "epoch", t: 1, epoch: 1, totalEpochs: 20 }).success).toBe(false);
  });
});
