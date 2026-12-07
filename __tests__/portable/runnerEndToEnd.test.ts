// The Python runner on a project the Web Studio exported: self_check, train, evaluate, predict, the failure and resume paths, and an image dataset.
//
// Needs Python with torch, numpy, pyarrow, safetensors and jsonschema: set DLWAY_PYTHON to its interpreter. Without it these tests are skipped.

import { xrayFramesIn } from "@/lib/portable/importRuns";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUNNER_FILES } from "@/lib/portable/runner/files.generated";
import type { ModelGraph, SharedDataset } from "@/components/studio/builder/types";
import { buildPortableProject, type BuiltProject } from "@/lib/portable/export";
import { sha256 } from "@/lib/portable/hash";
import { datasetManifestSchema, environmentSchema, irSchema, projectSchema, runConfigSchema, runSchema } from "@/lib/portable/schema";
import { chain, classificationHead, template, withNode } from "./graphs";
import { build } from "./oracle";
import { lowerToPyTorch } from "@/lib/portable/lower/pytorch";
import { canonicalJson } from "@/lib/portable/hash";
import { fixtureDataset, pngGray, python, pythonCanRun, readParquet, runPython, writeProject } from "./projectOnDisk";

const ready = pythonCanRun();
const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");
const SCHEMAS = resolve(process.cwd(), "public/schemas/portable/v1");
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const lines = (path: string) => readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));

const VALIDATE = `
import json, sys
from pathlib import Path
from jsonschema import Draft202012Validator
root, schemas = Path(sys.argv[1]), Path(sys.argv[2])
def check(name, document, schema_file, problems):
    validator = Draft202012Validator(json.loads((schemas / schema_file).read_text()))
    for error in validator.iter_errors(document):
        problems.append("%s: %s %s" % (name, "/".join(str(p) for p in error.path), error.message))
problems = []
check("dlway.json", json.loads((root / "dlway.json").read_text()), "dlway.schema.json", problems)
for path in sorted(root.rglob("*.json")):
    rel = path.relative_to(root).as_posix()
    document = json.loads(path.read_text())
    if rel.endswith("/ir.json"): check(rel, document, "ir.schema.json", problems)
    elif rel.endswith("/config.json"): check(rel, document, "run-config.schema.json", problems)
    elif rel.endswith("/run.json"): check(rel, document, "run.schema.json", problems)
    elif rel.endswith("/manifest.json"): check(rel, document, "dataset-manifest.schema.json", problems)
    elif rel.endswith("/environment.json"): check(rel, document, "environment.schema.json", problems)
for path in sorted(root.rglob("events.jsonl")):
    for number, line in enumerate(path.read_text().splitlines(), 1):
        check("%s:%d" % (path.relative_to(root).as_posix(), number), json.loads(line), "event.schema.json", problems)
print(json.dumps(problems))
`;

// Windows has no signal to send: Node's child.kill ends the process outright, whatever name it is given. This starts the command in a
// console of its own, waits for the third epoch, and presses Ctrl+C there, which is what a person does. Its exit code is the command's.
const CTRL_C_ON_WINDOWS = `
import ctypes, subprocess, sys, time
events, command = sys.argv[1], sys.argv[2:]
kernel = ctypes.WinDLL("kernel32", use_last_error=True)
kernel.SetConsoleCtrlHandler(None, False)  # a process started from one that ignores Ctrl+C would ignore it too
hidden = subprocess.STARTUPINFO()
hidden.dwFlags |= subprocess.STARTF_USESHOWWINDOW
hidden.wShowWindow = 0
child = subprocess.Popen(command, creationflags=subprocess.CREATE_NEW_CONSOLE, startupinfo=hidden)
deadline = time.monotonic() + 120
while time.monotonic() < deadline and child.poll() is None:
    try:
        if open(events, encoding="utf-8").read().count('"kind": "epoch"') >= 3:
            break
    except OSError:
        pass
    time.sleep(0.025)
kernel.FreeConsole()
if not kernel.AttachConsole(child.pid):
    sys.exit(90)
kernel.SetConsoleCtrlHandler(None, True)  # not this process
if not kernel.GenerateConsoleCtrlEvent(0, 0):
    sys.exit(91)
try:
    sys.exit(child.wait(timeout=60))
except subprocess.TimeoutExpired:
    child.kill()
    sys.exit(92)
`;

describe.skipIf(!ready)("the portable runner on an exported project", () => {
  const dirs: string[] = [];
  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), "dlway-run-"));
    dirs.push(dir);
    return dir;
  };
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  const run = (dir: string, script: string, args: string[]) => runPython([join(dir, "runner-placeholder")].slice(0, 0).concat([script, ...args]), dir);
  const train = (dir: string, built: BuiltProject, extra: string[] = [], runId = built.run!.id) => run(dir, `dlway/designs/${built.designSlug}/pytorch/runner/train.py`, ["--run", `dlway/runs/${runId}`, "--device", "cpu", ...extra]);
  const schemasOk = async (dir: string) => JSON.parse((await runPython(["-c", VALIDATE, dir, SCHEMAS], dir)).stdout);

  // ── iris ──
  let iris: { dir: string; built: BuiltProject; dataset: SharedDataset };
  beforeAll(async () => {
    const graph = readJson(join(FIXTURES, "iris-mlp/dlway/designs/iris-mlp/graph.json")) as ModelGraph & { training: object };
    const dataset = await fixtureDataset("iris-mlp", "iris");
    const built = await buildPortableProject({
      projectId: "proj_test", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph, training: { epochs: 3, batchSize: 16, shuffle: true } }, dataset,
      now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_iris_1",
    });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const dir = fresh();
    writeProject(dir, built.files);
    iris = { dir, built, dataset };
  }, 120000);

  describe("an exported tabular design", () => {
    it("writes a project the schemas accept, in TypeScript and in Python", async () => {
      const { dir, built } = iris;
      expect(projectSchema.safeParse(readJson(join(dir, "dlway.json"))).success).toBe(true);
      expect(irSchema.safeParse(readJson(join(dir, "dlway/designs/iris-mlp/ir.json"))).success).toBe(true);
      expect(datasetManifestSchema.safeParse(readJson(join(dir, "dlway/datasets/iris/v1/manifest.json"))).success).toBe(true);
      expect(environmentSchema.safeParse(readJson(join(dir, "dlway/env/environment.json"))).success).toBe(true);
      expect(runConfigSchema.safeParse(readJson(join(dir, "dlway/runs/run_iris_1/config.json"))).success).toBe(true);
      expect(await schemasOk(dir)).toEqual([]);
      expect(built.run).toEqual({ id: "run_iris_1", path: "dlway/runs/run_iris_1" });
    }, 120000);

    it("writes a data.parquet that pyarrow reads exactly as the dataset says", async () => {
      const probe = await runPython(["-c", "import pyarrow.parquet as pq, json, sys; t = pq.read_table(sys.argv[1]); print(json.dumps({'names': t.schema.names, 'types': [str(x) for x in t.schema.types], 'rows': t.num_rows, 'first': t.slice(0, 1).to_pylist()[0], 'splits': sorted(set(t.column('__split').to_pylist()))}))", join(iris.dir, "dlway/datasets/iris/v1/data.parquet")], iris.dir);
      expect(probe.code).toBe(0);
      const info = JSON.parse(probe.stdout);
      expect(info.names).toEqual(["sepal_length", "sepal_width", "petal_length", "petal_width", "species", "__split"]);
      expect(info.types).toEqual(["double", "double", "double", "double", "string", "string"]);
      expect(info.rows).toBe(150);
      expect(info.first.species).toBe(String(iris.dataset.records[0].species));
      expect(info.first.sepal_length).toBe(iris.dataset.records[0].sepal_length);
      expect(info.splits).toEqual(["train", "validation"]);
    });

    it("passes self_check, and fails it with the reason when model.py and ir.json disagree", async () => {
      const ok = await run(iris.dir, "dlway/designs/iris-mlp/pytorch/runner/self_check.py", ["--design", "dlway/designs/iris-mlp"]);
      expect(ok.stderr).toBe("");
      expect(ok.code).toBe(0);
      expect(JSON.parse(ok.stdout)).toMatchObject({ ok: true, parameters: 4 });

      const copy = fresh();
      writeProject(copy, iris.built.files);
      const model = join(copy, "dlway/designs/iris-mlp/pytorch/model.py");
      writeFileSync(model, readFileSync(model, "utf8").replace("nn.Linear(4, 8", "nn.Linear(4, 9"));
      const bad = await run(copy, "dlway/designs/iris-mlp/pytorch/runner/self_check.py", ["--design", "dlway/designs/iris-mlp"]);
      expect(bad.code).toBe(2);
      expect(bad.stderr).toMatch(/MODEL_MISMATCH/);
      expect(bad.stderr).toMatch(/node_2_1761955200000\.weight is \[9, 4\] in model\.py and \[8, 4\] in ir\.json/);
    }, 120000);

    it("trains on CPU, writes its events as it goes, and ends with a run.json the schemas accept", async () => {
      const result = await train(iris.dir, iris.built);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      const folder = join(iris.dir, "dlway/runs/run_iris_1");
      const events = lines(join(folder, "events.jsonl"));
      // On a Windows machine with a CUDA card the out-of-memory guard also says it capped the card and reports memory.
      expect(events.filter((e) => e.kind !== "memory" && !(e.kind === "warning" && /Windows can lend/.test(String(e.message)))).map((e) => e.kind)).toEqual(["started", "epoch", "checkpoint", "epoch", "checkpoint", "epoch", "checkpoint", "completed"]);
      expect(events[0]).toMatchObject({ runtime: "native-pytorch", device: "cpu", resumed: false });
      expect(events.filter((e) => e.kind === "epoch").map((e) => e.epoch)).toEqual([1, 2, 3]);
      expect(events.filter((e) => e.kind === "epoch").every((e) => Number.isFinite(e.loss) && Number.isFinite(e.valLoss) && e.accuracy >= 0 && e.accuracy <= 1)).toBe(true);
      expect(events.every((e, i) => i === 0 || e.t >= events[i - 1].t)).toBe(true);

      const record = runSchema.parse(readJson(join(folder, "run.json")));
      expect(record).toMatchObject({ id: "run_iris_1", designId: "mg_iris", runtime: "native-pytorch", status: "completed", seed: 1234 });
      expect(record.irHash).toBe(iris.built.irHash);
      expect(record.hardware?.device).toBe("cpu");
      expect(record.environment).toMatchObject({ runner: "portable-runner@1" });
      expect(Object.keys(record.metrics).sort()).toEqual(["accuracy", "loss", "valAccuracy", "valLoss"]);
      expect(record.config).toEqual(readJson(join(iris.dir, "dlway/designs/iris-mlp/ir.json")).training);
      expect(record.artifacts.weights).toEqual({ path: "dlway/runs/run_iris_1/weights.safetensors", sha256: `sha256:${await sha256(new Uint8Array(readFileSync(join(folder, "weights.safetensors"))))}` });
      expect(readJson(join(folder, "history.json")).epochs).toHaveLength(3);
      expect(existsSync(join(folder, "checkpoint.pt"))).toBe(true);
      expect(readdirSync(folder).filter((f) => f.endsWith(".tmp"))).toEqual([]);
      expect(await schemasOk(iris.dir)).toEqual([]);
    }, 280000);

    it("records X-ray frames when asked, under the canvas layers' names, and trains the same weights", async () => {
      const { built } = iris;
      const copy = fresh();
      const other = fresh();
      cpSync(iris.dir, copy, { recursive: true });
      cpSync(iris.dir, other, { recursive: true });
      const runId = built.run!.id;
      rmSync(join(copy, `dlway/runs/${runId}/events.jsonl`), { force: true });
      for (const dir of [copy, other]) rmSync(join(dir, `dlway/runs/${runId}/run.json`), { force: true }), rmSync(join(dir, `dlway/runs/${runId}/checkpoint.pt`), { force: true }), rmSync(join(dir, `dlway/runs/${runId}/events.jsonl`), { force: true });
      expect((await train(copy, built, ["--xray"])).code).toBe(0);
      expect((await train(other, built)).code).toBe(0);
      const frames = xrayFramesIn(readFileSync(join(copy, `dlway/runs/${runId}/events.jsonl`), "utf8"));
      expect(frames).toHaveLength(3);
      const layers = (frames[2] as unknown as { layers: Record<string, { grad: number; act: { histogram: number[] } }> }).layers;
      expect(Object.keys(layers).every((name) => name.startsWith("L_node_"))).toBe(true);
      expect(Object.values(layers)[0].grad).toBeGreaterThan(0);
      expect(Object.values(layers)[0].act.histogram).toHaveLength(30);
      const metrics = (dir: string) => runSchema.parse(readJson(join(dir, `dlway/runs/${runId}/run.json`))).metrics;
      expect(metrics(copy)).toEqual(metrics(other));
    }, 200000);

    it("writes a valid ONNX model next to the weights when the onnx package is installed, and says nothing when it is not", async () => {
      const folder = join(iris.dir, "dlway/runs/run_iris_1");
      const record = readJson(join(folder, "run.json"));
      const hasOnnx = (await runPython(["-c", "import onnx"], iris.dir)).code === 0;
      expect(record.artifacts.onnx !== null).toBe(hasOnnx);
      if (!hasOnnx) return;
      expect(record.artifacts.onnx).toEqual({ path: "dlway/runs/run_iris_1/model.onnx", sha256: `sha256:${await sha256(new Uint8Array(readFileSync(join(folder, "model.onnx"))))}` });
      const checked = await runPython(["-c", "import onnx, sys; m = onnx.load(sys.argv[1]); onnx.checker.check_model(m); print([i.name for i in m.graph.input], [o.name for o in m.graph.output])", join(folder, "model.onnx")], iris.dir);
      expect(checked.code).toBe(0);
      expect(checked.stdout.trim()).toBe("['input'] ['output']");
    }, 120000);

    it("never overwrites a finished run, and will not resume a completed one", async () => {
      const again = await train(iris.dir, iris.built);
      expect(again.code).toBe(2);
      expect(again.stderr).toMatch(/RUN_EXISTS/);
      const resumed = await train(iris.dir, iris.built, ["--resume"]);
      expect(resumed.code).toBe(2);
      expect(resumed.stderr).toMatch(/RUN_FINISHED/);
      expect(readJson(join(iris.dir, "dlway/runs/run_iris_1/run.json")).status).toBe("completed");
    }, 120000);

    it("evaluates the weights on a split, and predicts for new rows", async () => {
      const folder = join(iris.dir, "dlway/runs/run_iris_1");
      const ev = await run(iris.dir, "dlway/designs/iris-mlp/pytorch/runner/evaluate.py", ["--run", "dlway/runs/run_iris_1", "--split", "validation", "--device", "cpu"]);
      expect(ev.code).toBe(0);
      const result = JSON.parse(ev.stdout);
      expect(result).toMatchObject({ split: "validation", rows: 30 });
      expect(result.loss).toBeCloseTo(readJson(join(folder, "run.json")).metrics.valLoss, 5);
      expect(result.accuracy).toBeCloseTo(readJson(join(folder, "run.json")).metrics.valAccuracy, 5);
      expect(existsSync(join(folder, "evaluation-validation.json"))).toBe(true);

      const input = join(iris.dir, "rows.parquet");
      const { writeParquet } = await import("@/lib/portable/data/parquet");
      writeFileSync(input, writeParquet(["sepal_length", "sepal_width", "petal_length", "petal_width"].map((name, k) => ({ name, type: "double" as const, values: [5.1 + k, 6.2, 7.3] }))));
      const out = join(iris.dir, "predictions.parquet");
      const pr = await run(iris.dir, "dlway/designs/iris-mlp/pytorch/runner/predict.py", ["--run", "dlway/runs/run_iris_1", "--input", input, "--output", out, "--device", "cpu"]);
      expect(pr.code).toBe(0);
      const predictions = await readParquet(out);
      const classes = readJson(join(iris.dir, "dlway/designs/iris-mlp/ir.json")).data.classes as string[];
      expect(predictions).toHaveLength(3);
      for (const row of predictions) {
        expect(classes).toContain(row.prediction);
        expect(classes.reduce((sum, c) => sum + (row[`p_${c}`] as number), 0)).toBeCloseTo(1, 4);
      }
    }, 180000);

    it("refuses to train on data whose bytes changed, says so, and leaves a failed run.json", async () => {
      const copy = fresh();
      writeProject(copy, iris.built.files);
      const data = join(copy, "dlway/datasets/iris/v1/data.parquet");
      const bytes = new Uint8Array(readFileSync(data));
      bytes[40] ^= 0xff;
      writeFileSync(data, bytes);
      const result = await train(copy, iris.built);
      expect(result.code).toBe(2);
      expect(result.stderr).toMatch(/DATA_HASH_MISMATCH/);
      const record = runSchema.parse(readJson(join(copy, "dlway/runs/run_iris_1/run.json")));
      expect(record.status).toBe("failed");
      expect(record.error?.code).toBe("DATA_HASH_MISMATCH");
      expect(lines(join(copy, "dlway/runs/run_iris_1/events.jsonl")).at(-1)).toMatchObject({ kind: "failed", code: "DATA_HASH_MISMATCH" });
      expect(existsSync(join(copy, "dlway/runs/run_iris_1/weights.safetensors"))).toBe(false);
    }, 120000);

    it("says when the data is missing, and when ir.json was changed after the run was configured", async () => {
      const missing = fresh();
      writeProject(missing, iris.built.files.filter((f) => !f.path.endsWith("data.parquet")));
      const a = await train(missing, iris.built);
      expect(a.code).toBe(2);
      expect(a.stderr).toMatch(/DATA_NOT_PRESENT/);

      const edited = fresh();
      writeProject(edited, iris.built.files);
      const irPath = join(edited, "dlway/designs/iris-mlp/ir.json");
      const ir = readJson(irPath);
      ir.training.epochs = 99;
      writeFileSync(irPath, JSON.stringify(ir, null, 2));
      const b = await train(edited, iris.built);
      expect(b.code).toBe(2);
      expect(b.stderr).toMatch(/IR_HASH_MISMATCH/);
    }, 120000);

    it("stops on SIGINT with a stopped run.json, and --resume finishes with the weights an uninterrupted run gets", async () => {
      const long = await buildPortableProject({
        projectId: "proj_test", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph: readJson(join(FIXTURES, "iris-mlp/dlway/designs/iris-mlp/graph.json")), training: { epochs: 120, batchSize: 8, shuffle: true } },
        dataset: iris.dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_long",
      });
      if (!long.ok) throw new Error("export failed");

      const straight = fresh();
      writeProject(straight, long.files);
      expect((await train(straight, long)).code).toBe(0);

      const dir = fresh();
      writeProject(dir, long.files);
      const events = join(dir, "dlway/runs/run_long/events.jsonl");
      const command = [`dlway/designs/${long.designSlug}/pytorch/runner/train.py`, "--run", "dlway/runs/run_long", "--device", "cpu"];
      const windows = process.platform === "win32";
      const child = spawn(python!, windows ? ["-c", CTRL_C_ON_WINDOWS, events, python!, ...command] : command, { cwd: dir, stdio: "ignore" });
      const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
      if (!windows) {
        const started = Date.now();
        while (Date.now() - started < 120000) {
          if (existsSync(events) && readFileSync(events, "utf8").split("\n").filter((l) => l.includes('"kind": "epoch"')).length >= 3) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        child.kill("SIGINT");
      }
      expect(await exited).toBe(0);
      const stopped = runSchema.parse(readJson(join(dir, "dlway/runs/run_long/run.json")));
      expect(stopped.status).toBe("stopped");
      expect(stopped.artifacts.weights).not.toBeNull();
      const doneEpochs = readJson(join(dir, "dlway/runs/run_long/history.json")).epochs.length;
      expect(doneEpochs).toBeGreaterThanOrEqual(3);
      expect(doneEpochs).toBeLessThan(120);

      const resumed = await train(dir, long, ["--resume"]);
      expect(resumed.stderr).toBe("");
      expect(resumed.code).toBe(0);
      const finished = runSchema.parse(readJson(join(dir, "dlway/runs/run_long/run.json")));
      expect(finished.status).toBe("completed");
      expect(readJson(join(dir, "dlway/runs/run_long/history.json")).epochs).toHaveLength(120);
      expect(lines(events).filter((e) => e.kind === "started").map((e) => e.resumed)).toEqual([false, true]);
      // The same seed, the same rows, the same shuffles: an interrupted-and-resumed run ends exactly where an uninterrupted one does.
      const a = readFileSync(join(straight, "dlway/runs/run_long/weights.safetensors"));
      const b = readFileSync(join(dir, "dlway/runs/run_long/weights.safetensors"));
      expect(Buffer.compare(a, b)).toBe(0);
    }, 280000);

    it("stops when a stop.request file appears in the run folder (how a program that cannot signal a console process asks), and resumes", async () => {
      const long = await buildPortableProject({
        projectId: "proj_test", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph: readJson(join(FIXTURES, "iris-mlp/dlway/designs/iris-mlp/graph.json")), training: { epochs: 120, batchSize: 8, shuffle: true } },
        dataset: iris.dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_long",
      });
      if (!long.ok) throw new Error("export failed");
      const dir = fresh();
      writeProject(dir, long.files);
      const runDir = join(dir, "dlway/runs/run_long");
      const events = join(runDir, "events.jsonl");
      const child = spawn(python!, [`dlway/designs/${long.designSlug}/pytorch/runner/train.py`, "--run", "dlway/runs/run_long", "--device", "cpu"], { cwd: dir, stdio: "ignore" });
      const exited = new Promise<number | null>((done) => child.on("exit", (code) => done(code)));
      const started = Date.now();
      while (Date.now() - started < 120000) {
        if (existsSync(events) && readFileSync(events, "utf8").split("\n").filter((l) => l.includes('"kind": "epoch"')).length >= 3) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      writeFileSync(join(runDir, "stop.request"), "");
      expect(await exited).toBe(0);
      const stopped = runSchema.parse(readJson(join(runDir, "run.json")));
      expect(stopped.status).toBe("stopped");
      expect(readJson(join(runDir, "history.json")).epochs.length).toBeLessThan(120);
      // the request is cleared once it has been answered, so it cannot stop the resumed run
      expect(existsSync(join(runDir, "stop.request"))).toBe(false);
      // a request left behind (the Desktop wrote it after the run ended) must not stop a run that is only starting
      writeFileSync(join(runDir, "stop.request"), "");
      const resumed = await train(dir, long, ["--resume"]);
      expect(resumed.code).toBe(0);
      expect(runSchema.parse(readJson(join(runDir, "run.json"))).status).toBe("completed");
      expect(readJson(join(runDir, "history.json")).epochs).toHaveLength(120);
    }, 280000);
  });

  describe("explanations with Captum (--explain)", () => {
    it("writes Kernel SHAP of held-out rows in the Studio's shape, adding up to the model's answer", async () => {
      if ((await runPython(["-c", "import captum"], iris.dir)).code !== 0) return;
      const copy = fresh();
      cpSync(iris.dir, copy, { recursive: true });
      const folder = join(copy, `dlway/runs/${iris.built.run!.id}`);
      for (const name of ["run.json", "checkpoint.pt", "events.jsonl"]) rmSync(join(folder, name), { force: true });
      const result = await train(copy, iris.built, ["--explain", "3"]);
      expect(result.code).toBe(0);
      const record = readJson(join(folder, "explanations.json"));
      expect(record).toMatchObject({ format: "dlway-run-explanations", version: 1, images: null });
      const shap = record.tabular;
      expect(shap.method).toBe("kernel-shap");
      expect(shap.features).toEqual(["sepal_length", "sepal_width", "petal_length", "petal_width"]);
      expect(shap.rows).toHaveLength(3);
      for (const row of shap.rows) expect(shap.baseValue + row.shap.reduce((a: number, b: number) => a + b, 0)).toBeCloseTo(row.prediction, 4);
    }, 200000);
  });

  // ── images ──
  describe("an exported image design (the digits as PNG files)", () => {
    let project: { dir: string; built: BuiltProject };
    beforeAll(async () => {
      const digits = await fixtureDataset("digits-cnn", "digits");
      const features = digits.headers.filter((h) => /^p\d\d$/.test(h));
      const bytes = new Map<string, Uint8Array>();
      const records = digits.records.map((row, i) => {
        bytes.set(`m${i}`, pngGray(8, 8, features.map((h) => Math.round((Number(row[h]) * 255) / 16))));
        // The dataset says which rows validate (an image dataset holds nothing out by itself).
        return { sample_id: `s${i}`, media_ref: `m${i}`, width: 8, height: 8, label: String(row.digit), split: i % 5 === 0 ? "val" : "train" };
      });
      const headers = ["sample_id", "media_ref", "width", "height", "label", "split"];
      const dataset: SharedDataset = { name: "digits", headers, rows: records.map((r) => headers.map((h) => r[h as keyof typeof r])), records, modelMeta: { imageShape: [8, 8, 1] } };
      let graph = chain(["input", { shape: "8,8,1" }], ["conv2d", { out_channels: 8, kernel_size: 3, padding: "same" }], ["max_pool2d", { kernel_size: 2 }], ["batch_norm", { momentum: 0.9 }], ["flatten"], ["dense", { units: 10, activation: "softmax" }]);
      graph = withNode(graph, { id: "out", type: "output", config: classificationHead() }, ["n5"]);
      const built = await buildPortableProject({ projectId: "proj_test", projectName: "Digits", design: { id: "mg_digits", name: "Digits CNN", graph, training: { epochs: 12, batchSize: 32, shuffle: true } }, dataset, readImage: async (ref) => bytes.get(ref)!, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_digits_1" });
      if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
      const dir = fresh();
      writeProject(dir, built.files);
      project = { dir, built };
    }, 120000);

    it("exports the pictures and their labels, and the schemas accept the project", async () => {
      const folder = join(project.dir, "dlway/datasets/digits/v1");
      expect(readdirSync(join(folder, "images"))).toHaveLength(300);
      expect(await readParquet(join(folder, "labels.parquet"))).toHaveLength(300);
      expect(await schemasOk(project.dir)).toEqual([]);
    }, 120000);

    it("self-checks, trains a CNN with batch-norm on them, and learns", async () => {
      const check = await run(project.dir, "dlway/designs/digits-cnn/pytorch/runner/self_check.py", ["--design", "dlway/designs/digits-cnn"]);
      expect(check.stderr).toBe("");
      expect(check.code).toBe(0);
      const onDisk = fresh();
      cpSync(project.dir, onDisk, { recursive: true });
      const result = await train(project.dir, project.built);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      const record = runSchema.parse(readJson(join(project.dir, "dlway/runs/run_digits_1/run.json")));
      expect(record.status).toBe("completed");
      // The 8x8 digits are easy: a small CNN is well above chance on rows it did not train on.
      expect(record.metrics.valAccuracy).toBeGreaterThan(0.7);
      expect(record.metrics.accuracy).toBeGreaterThan(0.7);
      expect((await readParquet(join(project.dir, "dlway/datasets/digits/v1/labels.parquet"))).filter((r) => r.__split === "validation")).toHaveLength(60);
      // With the pictures kept on disk instead (as a set too large for memory is), the run is the same.
      process.env.DLWAY_IMAGE_MEMORY_BYTES = "1";
      try {
        const lazy = await train(onDisk, project.built);
        expect(lazy.code).toBe(0);
        expect(lazy.stdout).toContain("kept in a temporary file");
      } finally {
        delete process.env.DLWAY_IMAGE_MEMORY_BYTES;
      }
      expect(runSchema.parse(readJson(join(onDisk, "dlway/runs/run_digits_1/run.json"))).metrics).toEqual(record.metrics);
    }, 280000);

    it("explains held-out pictures with integrated gradients and Grad-CAM (--explain, Captum)", async () => {
      if ((await runPython(["-c", "import captum"], project.dir)).code !== 0) return;
      const copy = fresh();
      cpSync(project.dir, copy, { recursive: true });
      const folder = join(copy, "dlway/runs/run_digits_1");
      for (const name of ["run.json", "checkpoint.pt", "events.jsonl"]) rmSync(join(folder, name), { force: true });
      expect((await train(copy, project.built, ["--explain", "2"])).code).toBe(0);
      const record = readJson(join(folder, "explanations.json"));
      expect(record.images).toHaveLength(2);
      const [picture] = record.images;
      expect(picture.pixels).toHaveLength(8);
      expect(picture.chances).toHaveLength(10);
      expect(picture.maps.integrated.map).toHaveLength(8);
      expect(picture.maps.integrated.completenessError).toBeLessThan(0.1);
      expect(picture.maps.gradcam.map).toHaveLength(8);
      expect(picture.maps.gradcam.layer).toMatch(/^L_/);
    }, 280000);
  });

  describe("an exported text design (token ids: Embedding, Conv1D, MaxPool1D)", () => {
    const steps = 12;
    const vocab = 20;
    let project: { dir: string; built: BuiltProject };
    beforeAll(async () => {
      // Three kinds of text, each drawn from its own third of the vocabulary, so a model that reads the ids can tell them apart.
      let seed = 7;
      const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      const columns = Array.from({ length: steps }, (_, i) => `t${String(i).padStart(2, "0")}`);
      const kinds = ["sport", "music", "food"];
      const records = Array.from({ length: 240 }, (_, i) => {
        const kind = i % 3;
        const low = Math.floor((kind * vocab) / 3);
        const high = Math.floor(((kind + 1) * vocab) / 3);
        const row: Record<string, string | number> = {};
        columns.forEach((name) => { row[name] = low + Math.floor(next() * (high - low)); });
        row.topic = kinds[kind];
        return row;
      });
      const headers = [...columns, "topic"];
      const dataset: SharedDataset = { name: "topics", headers, rows: records.map((r) => headers.map((h) => r[h])), records };
      let graph = chain(
        ["input", { shape: String(steps) }], ["embedding", { num_embeddings: vocab, embedding_dim: 6 }], ["conv1d", { out_channels: 8, kernel_size: 3, padding: "same" }],
        ["max_pool1d", { kernel_size: 2 }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
      );
      graph = withNode(graph, { id: "out", type: "output", config: classificationHead("topic") }, ["n5"]);
      const built = await buildPortableProject({ projectId: "proj_test", projectName: "Topics", design: { id: "mg_topics", name: "Topic CNN", graph, training: { epochs: 30, batchSize: 32, shuffle: true } }, dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_topics_1" });
      if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
      const dir = fresh();
      writeProject(dir, built.files);
      project = { dir, built };
    }, 120000);

    it("writes a project the schemas accept, with the layers in ir.json and in model.py", async () => {
      expect(await schemasOk(project.dir)).toEqual([]);
      const ir = readJson(join(project.dir, "dlway/designs/topic-cnn/ir.json"));
      expect(ir.ops.map((op: { kind: string }) => op.kind)).toEqual(["embedding", "conv1d", "relu", "maxpool1d", "flatten", "dense", "softmax"]);
      const model = readFileSync(join(project.dir, "dlway/designs/topic-cnn/pytorch/model.py"), "utf8");
      expect(model).toContain("nn.Embedding(20, 6)");
      expect(model).toMatch(/nn\.Conv1d\(6, 8, kernel_size=3,/);
    });

    it("self-checks, trains from the token ids, learns, and writes weights and an ONNX model that read them", async () => {
      const check = await run(project.dir, "dlway/designs/topic-cnn/pytorch/runner/self_check.py", ["--design", "dlway/designs/topic-cnn"]);
      expect(check.stderr).toBe("");
      expect(check.code).toBe(0);
      const result = await train(project.dir, project.built);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      const folder = join(project.dir, "dlway/runs/run_topics_1");
      const record = runSchema.parse(readJson(join(folder, "run.json")));
      expect(record.status).toBe("completed");
      expect(record.metrics.valAccuracy).toBeGreaterThan(0.85);
      expect(await schemasOk(project.dir)).toEqual([]);
      if ((await runPython(["-c", "import onnx"], project.dir)).code !== 0) return;
      const checked = await runPython(["-c", "import onnx, sys; m = onnx.load(sys.argv[1]); onnx.checker.check_model(m); print(sorted({n.op_type for n in m.graph.node if n.op_type in ('Gather', 'Conv', 'MaxPool')}))", join(folder, "model.onnx")], project.dir);
      expect(checked.code).toBe(0);
      expect(checked.stdout.trim()).toBe("['Conv', 'Gather', 'MaxPool']");
    }, 280000);

    it("fails loudly, in PyTorch, on an id the table has no row for (a model that clamped it would train on a lie)", async () => {
      const probe = await runPython(["-c", [
        "import sys",
        "sys.path.insert(0, 'dlway/designs/topic-cnn/pytorch')",
        "import torch, model",
        "net = model.Model()",
        "print(tuple(net(torch.zeros(2, 12)).shape))",
        "try:",
        "    net(torch.full((1, 12), 25.0))",
        "    print('no error')",
        "except IndexError:",
        "    print('IndexError')",
      ].join("\n")], project.dir);
      expect(probe.stderr).toBe("");
      expect(probe.stdout.trim().split("\n")).toEqual(["(2, 3)", "IndexError"]);
    }, 120000);
  });

  describe("a design with layers the browser has no TF.js layer for (PositionalEncoding, TransformerEncoder)", () => {
    const steps = 12;
    const vocab = 20;
    let project: { dir: string; built: BuiltProject };
    let untouched = "";
    beforeAll(async () => {
      let seed = 11;
      const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      const columns = Array.from({ length: steps }, (_, i) => `t${String(i).padStart(2, "0")}`);
      const kinds = ["sport", "music", "food"];
      const records = Array.from({ length: 240 }, (_, i) => {
        const kind = i % 3;
        const low = Math.floor((kind * vocab) / 3);
        const high = Math.floor(((kind + 1) * vocab) / 3);
        const row: Record<string, string | number> = {};
        columns.forEach((name) => { row[name] = low + Math.floor(next() * (high - low)); });
        row.topic = kinds[kind];
        return row;
      });
      const headers = [...columns, "topic"];
      const dataset: SharedDataset = { name: "topics", headers, rows: records.map((r) => headers.map((h) => r[h])), records };
      let graph = chain(
        ["input", { shape: String(steps) }], ["embedding", { num_embeddings: vocab, embedding_dim: 8 }], ["positional_encoding", { max_len: 16, d_model: 8 }],
        ["transformer_encoder", { d_model: 8, nhead: 2, num_layers: 1, dim_feedforward: 16, dropout: 0 }], ["flatten"], ["dense", { units: 3, activation: "softmax" }],
      );
      graph = withNode(graph, { id: "out", type: "output", config: classificationHead("topic") }, ["n5"]);
      const built = await buildPortableProject({ projectId: "proj_test", projectName: "Topics", design: { id: "mg_xf", name: "Topic Transformer", graph, training: { epochs: 30, batchSize: 32, shuffle: true } }, dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_xf_1" });
      if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
      const dir = fresh();
      writeProject(dir, built.files);
      untouched = fresh();
      cpSync(dir, untouched, { recursive: true });
      project = { dir, built };
    }, 120000);

    it("writes the layers as PyTorch's own modules, marks them in ir.json, and the project validates", async () => {
      expect(await schemasOk(project.dir)).toEqual([]);
      const ir = readJson(join(project.dir, "dlway/designs/topic-transformer/ir.json"));
      expect(ir.ops.filter((op: { pytorchOnly?: boolean }) => op.pytorchOnly).map((op: { kind: string }) => op.kind)).toEqual(["positionalencoding", "transformerencoder"]);
      const model = readFileSync(join(project.dir, "dlway/designs/topic-transformer/pytorch/model.py"), "utf8");
      expect(model).toContain("nn.TransformerEncoder(");
      expect(model).toContain("batch_first=True");
    });

    it("trains from the token ids, learns, and writes the ONNX file that is the only form of this model the browser can use", async () => {
      const result = await train(project.dir, project.built);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      const folder = join(project.dir, "dlway/runs/run_xf_1");
      const record = runSchema.parse(readJson(join(folder, "run.json")));
      expect(record.status).toBe("completed");
      expect(record.metrics.valAccuracy).toBeGreaterThan(0.85);
      expect(await schemasOk(project.dir)).toEqual([]);
      if ((await runPython(["-c", "import onnx"], project.dir)).code !== 0) return;
      expect(existsSync(join(folder, "model.onnx"))).toBe(true);
      expect(record.artifacts.onnx).not.toBeNull();
    }, 280000);

    it("says so, in the run's events, when the Python has no onnx package: for this design the ONNX file is all there is to deploy", async () => {
      const copy = untouched;
      const script = ["import sys, runpy", "sys.modules['onnx'] = None", "sys.path.insert(0, 'dlway/designs/topic-transformer/pytorch/runner')", "sys.argv = ['train.py', '--run', 'dlway/runs/run_xf_1', '--device', 'cpu']", "runpy.run_path('dlway/designs/topic-transformer/pytorch/runner/train.py', run_name='__main__')"].join("\n");
      const result = await runPython(["-c", script], copy);
      expect(result.code, result.stderr).toBe(0);
      const folder = join(copy, "dlway/runs/run_xf_1");
      expect(existsSync(join(folder, "model.onnx"))).toBe(false);
      expect(lines(join(folder, "events.jsonl")).some((e) => e.kind === "warning" && /No ONNX file was written: the onnx package is not installed/.test(e.message))).toBe(true);
    }, 280000);
  });

  describe("the two portable templates", () => {
    it("exports the Simple CNN template with 28×28 images, self-checks it, and trains an epoch of it", async () => {
      const labels = Array.from({ length: 40 }, (_, i) => String(i % 10));
      const headers = ["sample_id", "media_ref", "width", "height", "label"];
      const records = labels.map((label, i) => ({ sample_id: `s${i}`, media_ref: `m${i}`, width: 28, height: 28, label }));
      const dataset: SharedDataset = { name: "mnist-like", headers, rows: records.map((r) => headers.map((h) => r[h as keyof typeof r])), records, modelMeta: { imageShape: [28, 28, 1] } };
      const bytes = (ref: string) => pngGray(28, 28, Array.from({ length: 784 }, (_, k) => (k * 7 + Number(ref.slice(1)) * 13) % 256));
      const graph = withNode(template("Simple CNN (MNIST)"), { id: "out", type: "output", config: classificationHead() }, ["t8"]);
      const built = await buildPortableProject({ projectId: "p", projectName: "P", design: { id: "mg_cnn", name: "Simple CNN", graph, training: { epochs: 1, batchSize: 16 } }, dataset, readImage: async (ref) => bytes(ref), runId: "run_cnn", now: new Date("2026-11-01T10:00:00.000Z") });
      if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
      const dir = fresh();
      writeProject(dir, built.files);
      const check = await run(dir, "dlway/designs/simple-cnn/pytorch/runner/self_check.py", ["--design", "dlway/designs/simple-cnn"]);
      expect(check.stderr).toBe("");
      expect(check.code).toBe(0);
      expect(JSON.parse(check.stdout).parameters).toBe(8);
      const result = await train(dir, built);
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      expect(runSchema.parse(readJson(join(dir, "dlway/runs/run_cnn/run.json"))).status).toBe("completed");
      expect(await schemasOk(dir)).toEqual([]);
    }, 280000);

    it("self-checks the full-size ResNet Block template (a block, not a trainable model: its Input is a 64-channel feature map)", async () => {
      const { ir } = build(template("ResNet Block"));
      const full = { ...ir, designId: "mg_resnet", data: { task: "classification", features: ["x"], target: "y", classes: ["a", "b"], split: { column: "__split" } } };
      const dir = fresh();
      const folder = join(dir, "dlway/designs/resnet-block");
      const { mkdirSync } = await import("node:fs");
      mkdirSync(join(folder, "pytorch"), { recursive: true });
      for (const [name, text] of Object.entries(RUNNER_FILES)) {
        mkdirSync(join(folder, "pytorch/runner"), { recursive: true });
        writeFileSync(join(folder, "pytorch/runner", name), text);
      }
      writeFileSync(join(folder, "ir.json"), JSON.stringify(full, null, 2));
      const irHash = `sha256:${await sha256(canonicalJson(JSON.parse(JSON.stringify(full))))}`;
      writeFileSync(join(folder, "pytorch/model.py"), lowerToPyTorch(full as never, { name: "ResNet Block", irHash }));
      const check = await run(dir, "dlway/designs/resnet-block/pytorch/runner/self_check.py", ["--design", "dlway/designs/resnet-block"]);
      expect(check.stderr).toBe("");
      expect(check.code).toBe(0);
      expect(JSON.parse(check.stdout)).toMatchObject({ ok: true, parameters: 12 });
    }, 120000);
  });

  describe("fitting an image to the model's input", () => {
    it("resizes as TensorFlow.js's resizeBilinear does, which is not what Pillow or torch do", async () => {
      const cases: [number, number, number, number, number][] = [[8, 8, 4, 4, 1], [5, 7, 10, 14, 3], [28, 28, 14, 14, 1], [9, 6, 4, 5, 3], [3, 3, 3, 3, 1], [17, 4, 6, 9, 1]];
      const inputs = cases.map(([h, w, , , c], i) => Array.from({ length: h * w * c }, (_, k) => ((k * 37 + i * 11) % 256)));
      const bundled = fresh();
      for (const [name, text] of Object.entries(RUNNER_FILES)) writeFileSync(join(bundled, name), text);
      const probe = await runPython(["-c", `
import json, sys
sys.path.insert(0, ${JSON.stringify(bundled)})
import numpy as np
from common import resize_bilinear
cases = json.loads(sys.argv[1]); inputs = json.loads(sys.argv[2])
out = []
for (h, w, nh, nw, c), data in zip(cases, inputs):
    out.append(resize_bilinear(np.array(data, dtype="float32").reshape(h, w, c), nh, nw).reshape(-1).tolist())
print(json.dumps(out))
`, JSON.stringify(cases), JSON.stringify(inputs)], process.cwd());
      expect(probe.code).toBe(0);
      const got = JSON.parse(probe.stdout) as number[][];
      for (const [i, [h, w, nh, nw, c]] of cases.entries()) {
        const want = Array.from(await tf.image.resizeBilinear(tf.tensor3d(inputs[i], [h, w, c]), [nh, nw]).data());
        expect(got[i].length).toBe(want.length);
        for (let k = 0; k < want.length; k++) expect(Math.abs(got[i][k] - want[k]), `case ${i}, value ${k}`).toBeLessThan(1e-3);
      }
    }, 120000);
  });
});
