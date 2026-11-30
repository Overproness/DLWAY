// ResNet's "option A" shortcut (M9, D5): every stride-th pixel, then channels of zeros after the ones there are. Shapes, the same numbers in TensorFlow.js and PyTorch, and a
// project whose residual path uses it trains in both.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { compileProject } from "@/lib/research/generation/compile";
import { inferShapes } from "@/lib/research/generation/shapeInference";
import { resolveConfig } from "@/lib/research/config/resolve";
import { buildModel, trainEvaluate } from "@/lib/research/execution/browserRuntime.mjs";
import type { GenerationTarget, ResearchSpec } from "@/lib/research/types";

/** conv (4) → [pad_channels to 6, stride 2] + [conv 6, stride 2] → add → global pool → dense. */
function shortcutSpec(target: GenerationTarget): ResearchSpec {
  const spec = fixtureSpec("cnn", target);
  const experiment = spec.experiments[0];
  experiment.architecture.operations = [
    { id: "stem", kind: "conv2d", inputs: ["input"], params: { filters: 4, kernelSize: 3, padding: "same" }, evidence: [] },
    { id: "down", kind: "conv2d", inputs: ["stem"], params: { filters: 6, kernelSize: 2, stride: 2 }, evidence: [] },
    { id: "shortcut", kind: "pad_channels", inputs: ["stem"], params: { channels: 6, stride: 2 }, evidence: [] },
    { id: "sum", kind: "add", inputs: ["down", "shortcut"], params: {}, evidence: [] },
    { id: "pool", kind: "globalavgpool2d", inputs: ["sum"], params: {}, evidence: [] },
    { id: "head", kind: "dense", inputs: ["pool"], params: { units: 3 }, evidence: [] },
  ];
  experiment.parameters = resolveConfig(experiment, target).provenance;
  return spec;
}

async function writeProject(files: Record<string, string>, name: string): Promise<string> {
  const root = resolve(".research-validation", name + "-" + Date.now());
  for (const [path, content] of Object.entries(files)) {
    const file = resolve(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}

describe("pad_channels", () => {
  it("keeps every stride-th pixel (odd sizes round up) and fills the new channels", () => {
    const architecture = shortcutSpec("pytorch").experiments[0].architecture;
    expect(inferShapes(architecture, "pytorch").operations.find((o) => o.operation.id === "shortcut")!.shape).toEqual([6, 4, 4]);
    const odd = { ...architecture, inputShape: [1, 7, 7], operations: [{ id: "shortcut", kind: "pad_channels", inputs: ["input"], params: { channels: 2, stride: 2 }, evidence: [] }], outputId: "shortcut" };
    expect(inferShapes(odd, "pytorch").outputShape).toEqual([2, 4, 4]);
    expect(() => inferShapes({ ...odd, inputShape: [3, 8, 8] }, "pytorch")).toThrow(/cannot remove channels/);
  });

  it("gives the same numbers in TensorFlow.js as the generated PyTorch layer", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const spec = shortcutSpec("tfjs");
    const generation = await compileProject(spec, "experiment", "tfjs");
    const doc = JSON.parse(generation.files["configs/smoke.json"]);
    // The shortcut alone, on its own input: 5 × 5 pixels of 2 channels to 4 channels, every second pixel.
    const alone = { ...doc, architecture: { ...doc.architecture, inputShape: [5, 5, 2], outputId: "shortcut" }, values: { ...doc.values, "model.shortcut.channels": 4, "model.shortcut.stride": 2 }, compiled: { operations: [{ operation: { id: "shortcut", kind: "pad_channels", inputs: ["input"], params: {} }, shape: [3, 3, 4] }] } };
    const model = buildModel(tf, alone);
    const input = Array.from({ length: 50 }, (_, i) => i + 1); // NHWC: (y * 5 + x) * 2 + channel
    const out = (await (model.predict(tf.tensor4d(input, [1, 5, 5, 2])) as import("@tensorflow/tfjs").Tensor).array()) as number[][][][];
    expect(out[0].length).toBe(3);
    expect(out[0][1][2]).toEqual([input[(2 * 5 + 4) * 2], input[(2 * 5 + 4) * 2 + 1], 0, 0]);
    if (!process.env.RESEARCH_PYTHON) return;
    const native = await compileProject(shortcutSpec("pytorch"), "experiment", "pytorch");
    const root = await writeProject({ "model.py": native.files["src/model.py"] }, "pad");
    const script = "import json, torch\nfrom model import PadChannels\nx = torch.arange(1, 51, dtype=torch.float32).reshape(1, 5, 5, 2).permute(0, 3, 1, 2)\nprint(json.dumps(PadChannels(4, 2)(x).permute(0, 2, 3, 1).tolist()))\n";
    await writeFile(resolve(root, "check.py"), script);
    const { stdout } = await promisify(execFile)(process.env.RESEARCH_PYTHON, ["check.py"], { cwd: root });
    expect(JSON.parse(stdout)).toEqual(out);
  }, 120000);

  it("trains a residual network whose shortcut uses it, in the browser", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const generation = await compileProject(shortcutSpec("tfjs"), "experiment", "tfjs");
    // trainEvaluate also saves the model, loads it again and checks that it predicts the same.
    const result = await trainEvaluate(tf, JSON.parse(generation.files["configs/smoke.json"]), undefined);
    expect(result.checks.every((c) => c.passed)).toBe(true);
    expect(generation.files[".dlway/model/graph.json"]).toContain("zero-pad channels to 6");
  }, 120000);

  it.skipIf(!process.env.RESEARCH_PYTHON)("trains it in the generated PyTorch project", async () => {
    const generation = await compileProject(shortcutSpec("pytorch"), "experiment", "pytorch");
    const root = await writeProject(generation.files, "shortcut");
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["train.py", "--config", "configs/smoke.json", "--run-id", "shortcut"], { cwd: root, timeout: 90000 });
    expect(JSON.parse(await readFile(resolve(root, "runs/shortcut/run.json"), "utf8")).checks.every((c: { passed: boolean }) => c.passed)).toBe(true);
  }, 180000);
});
