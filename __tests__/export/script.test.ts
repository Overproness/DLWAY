// The single-file PyTorch script and the Keras export (M6): the script trains exactly what the runner trains (the same weights, with Python), its seeded hold-out is the Model Builder's, and the
// Keras script reads a file beside itself with nothing from DLWAY.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ModelGraph } from "../../components/studio/builder/types";
import { buildKerasExport } from "../../lib/export/keras";
import * as tf from "@tensorflow/tfjs";
import { buildScript, pythonBlock } from "../../lib/export/script";
import { pytorchWeights, tfjsModelFiles } from "../../lib/export/trainedWeights";
import { serializeModelArtifact } from "../../lib/ml/modelArtifact";
import { buildTfjsModel } from "../../lib/portable/weights/tfModel";
import { holdOutPositions } from "../../lib/portable/data/split";
import { buildPortableProject } from "../../lib/portable/export";
import { RUNNER_FILES } from "../../lib/portable/runner/files.generated";
import { fixtureDataset, pngGray, pythonCanRun, runPython, writeProject } from "../portable/projectOnDisk";
import { chain, classificationHead, images, tabular, withNode } from "../portable/graphs";
import { execFile } from "node:child_process";
import { kerasWeightsRefusal } from "../../lib/export/keras";

const ready = pythonCanRun();
const FIXTURES = resolve(process.cwd(), "__tests__/fixtures/portable/v1");
const dirs: string[] = [];
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "dlway-script-"));
  dirs.push(dir);
  return dir;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

async function iris(training: Record<string, unknown> = {}) {
  const graph = JSON.parse(readFileSync(join(FIXTURES, "iris-mlp/dlway/designs/iris-mlp/graph.json"), "utf8")) as ModelGraph;
  const dataset = await fixtureDataset("iris-mlp", "iris");
  const settings = { epochs: 3, batchSize: 16, shuffle: true, ...training };
  const built = await buildPortableProject({ projectId: "p", projectName: "Iris", design: { id: "mg_iris", name: "Iris MLP", graph, training: settings }, dataset, runId: "run_s", now: new Date("2026-11-01T10:00:00.000Z") });
  if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
  return { built, graph, dataset, settings };
}

describe("the single-file script", () => {
  it("carries the runner's own loss, optimizer and evaluation, and imports nothing from DLWAY", async () => {
    const { built } = await iris();
    const made = buildScript(built, { title: 'Iris """quoted' });
    if (!made.ok) throw new Error(made.reason);
    expect(made.script).toContain(pythonBlock(RUNNER_FILES["common.py"], "loss_function"));
    expect(made.script).toContain(pythonBlock(RUNNER_FILES["common.py"], "_tf_rmsprop"));
    expect(made.script).not.toMatch(/^(import|from) (dlway|common)/m);
    expect(made.script).not.toMatch(/Iris """quoted/);
    expect(made.files.map((f) => f.path)).toEqual([made.filename, "data.parquet", "requirements.txt", "README.md"]);
  });

  it.skipIf(!ready)("records X-ray frames with --xray when the design had it on, without changing the training", async () => {
    const { built } = await iris({ xray: true });
    const made = buildScript(built, { title: "Iris" });
    if (!made.ok) throw new Error(made.reason);
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const plain = await runPython([join(dir, made.filename), "--device", "cpu", "--out", "a"], dir);
    expect(plain.code, plain.stderr).toBe(0);
    const probed = await runPython([join(dir, made.filename), "--device", "cpu", "--out", "b", "--xray"], dir);
    expect(probed.code, probed.stderr).toBe(0);
    const frames = JSON.parse(readFileSync(join(dir, "b/xray.json"), "utf8")) as { layers: Record<string, unknown>; disabled?: string }[];
    expect(frames).toHaveLength(3);
    expect(frames.every((f) => !f.disabled && Object.keys(f.layers).length >= 2)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "a/results.json"), "utf8")).history).toEqual(JSON.parse(readFileSync(join(dir, "b/results.json"), "utf8")).history);
  }, 200000);

  it.skipIf(!ready)("explains held-out rows with --explain, when Captum is installed", async () => {
    const { built } = await iris();
    const made = buildScript(built, { title: "Iris" });
    if (!made.ok) throw new Error(made.reason);
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    if ((await runPython(["-c", "import captum"], dir)).code !== 0) return;
    const run = await runPython([join(dir, made.filename), "--device", "cpu", "--out", "o", "--explain", "2"], dir);
    expect(run.code, run.stderr).toBe(0);
    const record = JSON.parse(readFileSync(join(dir, "o/explanations.json"), "utf8")) as { tabular: { rows: unknown[]; features: string[] } };
    expect(record.tabular.rows).toHaveLength(2);
    expect(record.tabular.features).toHaveLength(4);
  }, 200000);

  it.skipIf(!ready)("trains exactly what the runner trains, and holds out the Builder's rows from a CSV with no split", async () => {
    const { built, dataset } = await iris();
    const made = buildScript(built, { title: "Iris" });
    if (!made.ok) throw new Error(made.reason);
    const dir = fresh();
    writeProject(dir, built.files);
    const runner = await runPython([join(dir, `dlway/designs/${built.designSlug}/pytorch/runner/train.py`), "--run", "dlway/runs/run_s", "--device", "cpu"], dir);
    expect(runner.code, runner.stderr).toBe(0);

    const scriptDir = join(dir, "script");
    mkdirSync(scriptDir);
    for (const file of made.files) writeFileSync(join(scriptDir, file.path), file.bytes);
    const ran = await runPython([join(scriptDir, made.filename), "--device", "cpu"], scriptDir);
    expect(ran.code, ran.stderr).toBe(0);
    const record = JSON.parse(readFileSync(join(dir, "dlway/runs/run_s/history.json"), "utf8")).epochs;
    const mine = JSON.parse(readFileSync(join(scriptDir, "out/results.json"), "utf8")).history;
    expect(mine).toEqual(record);

    const compare = `import sys\nfrom safetensors.torch import load_file\na, b = load_file(sys.argv[1]), load_file(sys.argv[2])\nprint(sorted(a) == sorted(b) and all((a[k] == b[k]).all() for k in a))`;
    const same = await runPython(["-c", compare, join(dir, "dlway/runs/run_s/weights.safetensors"), join(scriptDir, "out/weights.safetensors")], dir);
    expect(same.stdout.trim()).toBe("True");

    // A CSV with neither split column: the script's seeded hold-out is the Builder's own.
    const headers = dataset.headers.filter((h) => h !== "split");
    const csv = [headers.join(","), ...dataset.records.map((r) => headers.map((h) => r[h]).join(","))].join("\n");
    writeFileSync(join(scriptDir, "rows.csv"), csv);
    const target = JSON.parse(readFileSync(join(dir, `dlway/designs/${built.designSlug}/ir.json`), "utf8")).data.target as string;
    const probe = `import sys, importlib.util\nspec = importlib.util.spec_from_file_location("s", sys.argv[1]); s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)\nx, y, split = s.load_data(sys.argv[2])\nprint(",".join(str(i) for i, v in enumerate(split) if v == "validation"))`;
    const held = await runPython(["-c", probe, join(scriptDir, made.filename), join(scriptDir, "rows.csv")], scriptDir);
    expect(held.code, held.stderr).toBe(0);
    const expected = [...holdOutPositions(dataset.records, target, 0.2, 42)].sort((a, b) => a - b);
    expect(held.stdout.trim().split(",").map(Number)).toEqual(expected);
  }, 240000);
});

describe("a recurrent design as a script", () => {
  it("reads a sequence from the columns, trains it, and writes an ONNX file that agrees with PyTorch", async () => {
    const labels = Array.from({ length: 24 }, (_, i) => String(i % 2));
    const graph = withNode(chain(["input", { shape: "6" }], ["reshape", { shape: "3,2" }], ["lstm", { hidden_size: 4, bidirectional: "true" }], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n3"]);
    const built = await buildPortableProject({ projectId: "p", projectName: "Seq", design: { id: "mg_s", name: "Seq", graph, training: { epochs: 2, batchSize: 8 } }, dataset: tabular(6, labels), now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_r" });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const made = buildScript(built, { title: "Seq" });
    if (!made.ok) throw new Error(made.reason);
    expect(made.script).toContain("class TfRecurrent(nn.Module):");
    if (!ready) return;
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const ran = await runPython([join(dir, made.filename), "--device", "cpu"], dir);
    expect(ran.code, ran.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "out/results.json"), "utf8")).history).toHaveLength(2);
    if (ran.stdout.includes("ONNX Runtime agrees")) expect(ran.stdout).toContain("ONNX Runtime agrees with PyTorch: yes");
  }, 240000);
});

describe("a picture design as a script", () => {
  it("carries the pictures beside labels.parquet, and reads them as the runner does", async () => {
    const labels = Array.from({ length: 20 }, (_, i) => String(i % 2));
    const dataset = images(labels, [8, 8, 1]);
    const graph = withNode(chain(["input", { shape: "8,8,1" }], ["flatten"], ["dense", { units: 2, activation: "softmax" }]), { id: "out", type: "output", config: classificationHead() }, ["n2"]);
    const picture = (ref: string) => pngGray(8, 8, Array.from({ length: 64 }, (_, k) => (Number(ref.slice(1)) % 2 ? 220 : 30) + (k % 7)));
    const built = await buildPortableProject({ projectId: "p", projectName: "Tiles", design: { id: "mg_t", name: "Tiles", graph, training: { epochs: 1, batchSize: 4 } }, dataset, now: new Date("2026-11-01T10:00:00.000Z"), runId: "run_t", readImage: async (ref: string) => picture(ref) });
    if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("; "));
    const made = buildScript(built, { title: "Tiles" });
    if (!made.ok) throw new Error(made.reason);
    const paths = made.files.map((f) => f.path);
    expect(paths).toContain("labels.parquet");
    expect(paths.filter((p) => p.endsWith(".png")).length).toBeGreaterThan(0);
    expect(made.script).toContain("def load_image(");
    expect(new TextDecoder().decode(made.files.find((f) => f.path === "requirements.txt")!.bytes)).toContain("pillow");
    if (!ready) return;
    const dir = fresh();
    for (const file of made.files) {
      mkdirSync(join(dir, file.path, ".."), { recursive: true });
      writeFileSync(join(dir, file.path), file.bytes);
    }
    const ran = await runPython([join(dir, made.filename), "--device", "cpu"], dir);
    expect(ran.code, ran.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "out/results.json"), "utf8")).history).toHaveLength(1);
  }, 240000);
});

describe("a trained run's weights in the script", () => {
  async function trained() {
    const { built, graph, dataset } = await iris();
    const { model } = buildTfjsModel(tf, { nodes: graph.nodes, connections: graph.connections });
    const artifact = await serializeModelArtifact(model, { modelName: "iris", kind: "model" });
    return { built, dataset, model, artifact };
  }

  it("carries them beside the script, says how to use them, and refuses weights of another design", async () => {
    const { built, artifact } = await trained();
    const weights = pytorchWeights(built, artifact);
    if (!weights.ok) throw new Error(weights.reason);
    const made = buildScript(built, { title: "Iris", weights: weights.bytes });
    if (!made.ok) throw new Error(made.reason);
    expect(made.files.map((f) => f.path)).toContain("weights.safetensors");
    expect(new TextDecoder().decode(made.files.find((f) => f.path === "README.md")!.bytes)).toContain("--weights weights.safetensors --epochs 0");

    const other = pytorchWeights(built, { ...artifact, weightSpecs: artifact.weightSpecs.map((spec, i) => (i === 0 ? { ...spec, name: "elsewhere/kernel" } : spec)) });
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.reason).toContain("do not fit the design");

    // The TensorFlow.js files load back into a model that answers the same.
    const files = tfjsModelFiles(artifact);
    const json = JSON.parse(new TextDecoder().decode(files[0].bytes));
    const bin = files[1].bytes;
    const loaded = await tf.loadLayersModel(tf.io.fromMemory({ modelTopology: json.modelTopology, weightSpecs: json.weightsManifest[0].weights, weightData: bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer }));
    expect(loaded.countParams()).toBeGreaterThan(0);
  });

  it.skipIf(!ready)("answers in PyTorch, with --weights, what the model answered in the browser", async () => {
    const { built, dataset, model, artifact } = await trained();
    const weights = pytorchWeights(built, artifact);
    if (!weights.ok) throw new Error(weights.reason);
    const made = buildScript(built, { title: "Iris", weights: weights.bytes });
    if (!made.ok) throw new Error(made.reason);
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const ran = await runPython([join(dir, made.filename), "--weights", join(dir, "weights.safetensors"), "--epochs", "0", "--device", "cpu"], dir);
    expect(ran.code, ran.stderr).toBe(0);

    const probe = `import sys, json, importlib.util
from safetensors.torch import load_file
spec = importlib.util.spec_from_file_location("s", sys.argv[1]); s = importlib.util.module_from_spec(spec); spec.loader.exec_module(s)
x, y, split = s.load_data(sys.argv[2])
m = s.Model(); m.load_state_dict(load_file(sys.argv[3]))
print(json.dumps({"features": s.IR["data"]["features"], "x": x[:64].tolist(), "out": s.predict(m, x[:64], "cpu").tolist()}))`;
    const out = await runPython(["-c", probe, join(dir, made.filename), join(dir, "data.parquet"), join(dir, "weights.safetensors")], dir);
    expect(out.code, out.stderr).toBe(0);
    const theirs = JSON.parse(out.stdout.trim().split("\n").at(-1)!) as { features: string[]; x: number[][]; out: number[][] };
    expect(theirs.x).toHaveLength(Math.min(64, dataset.records.length));
    const mine = (tf.tidy(() => model.predict(tf.tensor2d(theirs.x)) as tf.Tensor).arraySync() as number[][]);
    for (let row = 0; row < mine.length; row++) for (let c = 0; c < mine[row].length; c++) expect(theirs.out[row][c]).toBeCloseTo(mine[row][c], 4);
  }, 240000);
});

describe("the Keras export", () => {
  it("reads a file beside itself, installs nothing and pins TensorFlow", async () => {
    const { graph, dataset, settings } = await iris();
    const made = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: settings, name: "Iris MLP" });
    expect(made.filename).toBe("iris_mlp_keras.py");
    expect(made.script).not.toMatch(/hubData|check_call|DLWAY did not/);
    expect(made.script).toContain("data.csv");
    expect(new TextDecoder().decode(made.files.find((f) => f.path === "requirements.txt")!.bytes)).toMatch(/tensorflow==2\.\d+\.\d+/);
  });

  it.skipIf(!ready)("is valid Python", async () => {
    const { graph, dataset, settings } = await iris();
    const made = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: settings, name: "Iris MLP" });
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const compiled = await runPython(["-m", "py_compile", join(dir, made.filename)], dir);
    expect(compiled.code, compiled.stderr).toBe(0);
  }, 60000);
});

// The Keras export with trained weights, run with TensorFlow when DLWAY_KERAS_PYTHON names an interpreter that has it.
describe("trained weights in the Keras script", () => {
  const keras = process.env.DLWAY_KERAS_PYTHON;
  const run = (args: string[], cwd: string, env: Record<string, string> = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((done) => execFile(keras!, args, { cwd, timeout: 280000, maxBuffer: 1 << 26, env: { ...process.env, TF_CPP_MIN_LOG_LEVEL: "3", ...env } }, (error, stdout, stderr) => done({ code: error ? 1 : 0, stdout: String(stdout), stderr: String(stderr) })));

  it("refuses a design whose weights do not mean the same in Keras", () => {
    expect(kerasWeightsRefusal(chain(["input", { shape: "4,2" }], ["lstm", { hidden_size: 4 }]).nodes)).toMatch(/not lstm/);
    expect(kerasWeightsRefusal(chain(["input", { shape: "4" }], ["dense", { units: 2 }]).nodes)).toBeNull();
  });

  it.skipIf(!keras)("answers in Keras what the model answered in the browser", async () => {
    const { graph, dataset, settings } = await iris();
    const { model } = buildTfjsModel(tf, { nodes: graph.nodes, connections: graph.connections });
    const artifact = await serializeModelArtifact(model, { modelName: "iris", kind: "model" });
    const made = buildKerasExport({ nodes: graph.nodes, connections: graph.connections, dataset, training: settings, name: "Iris MLP", weights: artifact });
    const dir = fresh();
    for (const file of made.files) writeFileSync(join(dir, file.path), file.bytes);
    const ran = await run([join(dir, made.filename)], dir, { DLWAY_EPOCHS: "0" });
    expect(ran.code, ran.stderr.slice(-3000)).toBe(0);
    expect(ran.stdout).toContain("Loaded the trained weights");
    const features = dataset.headers.filter((h) => h !== (graph.nodes.find((n) => n.type === "output")!.config.targetColumn as string) && h !== "split");
    const x = dataset.records.slice(0, 32).map((r) => features.map((h) => Number(r[h]) || 0));
    writeFileSync(join(dir, "x.json"), JSON.stringify(x));
    const probe = "import json, sys, numpy as np\nfrom tensorflow import keras\nm = keras.models.load_model(sys.argv[1])\nprint(json.dumps(m.predict(np.array(json.load(open('x.json')), dtype='float32'), verbose=0).tolist()))";
    const saved = readdirSync(dir).find((f) => f.endsWith(".keras"))!;
    const out = await run(["-c", probe, join(dir, saved)], dir);
    expect(out.code, out.stderr.slice(-3000)).toBe(0);
    const theirs = JSON.parse(out.stdout.trim().split("\n").at(-1)!) as number[][];
    const mine = tf.tidy(() => model.predict(tf.tensor2d(x)) as tf.Tensor).arraySync() as number[][];
    expect(theirs[0]).toHaveLength(mine[0].length);
    for (let row = 0; row < mine.length; row++) for (let c = 0; c < mine[row].length; c++) expect(theirs[row][c]).toBeCloseTo(mine[row][c], 4);
  }, 600000);
});
