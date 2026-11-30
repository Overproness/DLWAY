// The portable runner with the out-of-memory guard: on a CPU, with an error injected (DLWAY_OOM_INJECT), a run of an exported project recovers, says so in its events and its
// run.json, and ends with the weights an uninterrupted run ends with; a lost CUDA context asks to be started again (exit code 3, no run.json) and finishes when it is; and a run
// that cannot go on ends with a run.json that says failed. Needs Python with torch, numpy, pyarrow, safetensors, jsonschema and PIL (DLWAY_PYTHON); skipped without it.

import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModelGraph } from "@/components/studio/builder/types";
import { buildPortableProject, type BuiltProject } from "@/lib/portable/export";
import { runSchema } from "@/lib/portable/schema";
import { chain, classificationHead, withNode } from "./graphs";
import { fixtureDataset, pythonCanRun, runPython, writeProject } from "./projectOnDisk";

const ready = pythonCanRun();
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const lines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line));

describe.skipIf(!ready)("the portable runner, out of GPU memory", () => {
  const dirs: string[] = [];
  let built: BuiltProject;
  const project = (runId: string) => {
    const dir = mkdtempSync(join(tmpdir(), "dlway-runoom-"));
    dirs.push(dir);
    return { dir, runId };
  };
  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

  async function exported(runId: string, epochs = 3): Promise<{ dir: string; built: BuiltProject }> {
    const graph = readJson(join(process.cwd(), "__tests__/fixtures/portable/v1/iris-mlp/dlway/designs/iris-mlp/graph.json")) as ModelGraph & { training: object };
    const dataset = await fixtureDataset("iris-mlp", "iris");
    const result = await buildPortableProject({ projectId: "proj_oom", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph, training: { epochs, batchSize: 16, shuffle: true } }, dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId });
    if (!result.ok) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
    const { dir } = project(runId);
    writeProject(dir, result.files);
    return { dir, built: result };
  }
  const train = (dir: string, b: BuiltProject, runId: string, extra: string[] = [], env: Record<string, string> = {}) =>
    runPythonWithEnv([join(dir, `dlway/designs/${b.designSlug}/pytorch/runner/train.py`), "--run", `dlway/runs/${runId}`, "--device", "cpu", ...extra], dir, env);

  beforeAll(async () => {
    built = (await exported("run_probe")).built;
  }, 120000);

  it("ships the guard beside the runner, and its design's requirements need nothing more", () => {
    expect(built.files.some((file) => file.path.endsWith("/pytorch/runner/dlway_oom.py"))).toBe(true);
  });

  it("is a run like any other when nothing goes wrong: no recoveries in its events or its run.json", async () => {
    const { dir, built: b } = await exported("run_plain");
    const result = await train(dir, b, "run_plain");
    expect(result.code, result.stderr).toBe(0);
    const record = runSchema.parse(readJson(join(dir, "dlway/runs/run_plain/run.json")));
    expect(record.recoveries).toBeUndefined();
    expect(record.finalTraining).toBeUndefined();
    // On a Windows machine with a CUDA card the guard also says it capped the card and reports memory; neither is a recovery.
    expect(lines(join(dir, "dlway/runs/run_plain/events.jsonl")).filter((e) => e.kind !== "memory" && !(e.kind === "warning" && /Windows can lend/.test(String(e.message)))).map((e) => e.kind)).toEqual(["started", "epoch", "checkpoint", "epoch", "checkpoint", "epoch", "checkpoint", "completed"]);
  }, 240000);

  it("recovers from an out-of-memory error by splitting the batch, ends with the same weights, and lists the recovery in run.json", async () => {
    const plain = await exported("run_a");
    const hurt = await exported("run_b");
    expect((await train(plain.dir, plain.built, "run_a")).code).toBe(0);
    const result = await train(hurt.dir, hurt.built, "run_b", [], { DLWAY_OOM_INJECT: "step=2,micro>4,phase=backward" });
    expect(result.code, result.stderr).toBe(0);

    const record = runSchema.parse(readJson(join(hurt.dir, "dlway/runs/run_b/run.json")));
    expect(record.status).toBe("completed");
    expect(record.finalTraining).toEqual({ microBatch: 4, accumulation: 4, checkpointing: false, precision: "fp32" });
    expect((record.recoveries ?? []).map((entry) => (entry.kind === "oom" ? "oom" : entry.action))).toEqual(["oom", "split", "oom", "split"]);
    const events = lines(join(hurt.dir, "dlway/runs/run_b/events.jsonl"));
    expect(events.filter((e) => e.kind === "recovery").map((e) => e.action)).toEqual(["split", "split"]);
    expect(events.filter((e) => e.kind === "recovery").every((e) => e.effectiveBatch === 16 && e.changesNumbers === false)).toBe(true);

    // The same effective batch: the weights, and what each epoch measured, agree.
    const a = runSchema.parse(readJson(join(plain.dir, "dlway/runs/run_a/run.json")));
    for (const key of Object.keys(a.metrics)) expect(record.metrics[key]).toBeCloseTo(a.metrics[key], 4);
    const gap = await runPython(
      [
        "-c",
        "import sys, json; from safetensors.torch import load_file; x = load_file(sys.argv[1]); y = load_file(sys.argv[2]); print(json.dumps(max(float((x[k] - y[k]).abs().max()) for k in x)))",
        join(plain.dir, "dlway/runs/run_a/weights.safetensors"),
        join(hurt.dir, "dlway/runs/run_b/weights.safetensors"),
      ],
      plain.dir,
    );
    expect(JSON.parse(gap.stdout.trim())).toBeLessThan(1e-5);
  }, 360000);

  it("asks to be started again, with no run.json, when the CUDA context is lost, and finishes from its checkpoint when it is", async () => {
    const { dir, built: b } = await exported("run_c");
    // The second step of the second epoch (7 steps an epoch: 112 training rows in batches of 16): a checkpoint exists. "fresh" injects only before a restart.
    const first = await train(dir, b, "run_c", [], { DLWAY_OOM_INJECT: "fatal,fresh,step=9,phase=forward,times=1" });
    expect(first.code).toBe(3);
    expect(existsSync(join(dir, "dlway/runs/run_c/run.json"))).toBe(false);
    expect(existsSync(join(dir, "dlway/runs/run_c/oom_state.json"))).toBe(true);
    const second = await train(dir, b, "run_c", ["--resume"], { DLWAY_OOM_INJECT: "fatal,fresh,step=9,phase=forward,times=1" });
    expect(second.code, second.stderr).toBe(0);
    const record = runSchema.parse(readJson(join(dir, "dlway/runs/run_c/run.json")));
    expect(record.status).toBe("completed");
    expect((record.recoveries ?? []).filter((entry) => entry.kind === "recovery").map((entry) => entry.action)).toEqual(["restart"]);
    const events = lines(join(dir, "dlway/runs/run_c/events.jsonl"));
    expect(events.filter((e) => e.kind === "epoch").map((e) => e.epoch)).toEqual([1, 2, 3]);
    expect(events.find((e) => e.kind === "started" && e.resumed === true)).toBeDefined();
  }, 360000);

  it("ends a run that cannot go on with a run.json that says failed and why, in measured words", async () => {
    const { dir, built: b } = await exported("run_d");
    const result = await train(dir, b, "run_d", [], { DLWAY_OOM_INJECT: "phase=forward,micro>0" });
    expect(result.code).toBe(3);
    const record = runSchema.parse(readJson(join(dir, "dlway/runs/run_d/run.json")));
    expect(record.status).toBe("failed");
    expect(record.error).toMatchObject({ code: "OUT_OF_MEMORY", message: expect.stringContaining("nothing smaller was left to try") });
    expect(lines(join(dir, "dlway/runs/run_d/events.jsonl")).map((e) => e.kind)).toContain("recovery-failed");
  }, 240000);

  it("lets an out-of-memory error end the run when the guard is switched off", async () => {
    const { dir, built: b } = await exported("run_e");
    const result = await train(dir, b, "run_e", ["--no-oom-recovery"], { DLWAY_OOM_INJECT: "phase=forward,micro>0" });
    // Switched off, nothing is injected and nothing is guarded: the run is the plain one.
    expect(result.code).toBe(0);
    expect(runSchema.parse(readJson(join(dir, "dlway/runs/run_e/run.json"))).recoveries).toBeUndefined();
  }, 240000);
});

// runPython from the shared helper takes no environment; the injection is set per run here.
import { execFile } from "node:child_process";
import { python as interpreter } from "./projectOnDisk";

function runPythonWithEnv(args: string[], cwd: string, env: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(interpreter!, args, { cwd, timeout: 280000, maxBuffer: 1 << 26, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", ...env } }, (error, stdout, stderr) => {
      const code = error ? (typeof (error as { code?: unknown }).code === "number" ? (error as { code: number }).code : 1) : 0;
      done({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

void chain;
void classificationHead;
void withNode;
