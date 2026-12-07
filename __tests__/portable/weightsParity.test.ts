// Weights crossing between the runtimes through real safetensors files, for every graph the parity tests use (every v1 op; the Simple CNN and ResNet Block
// templates among them), in both directions, in evaluation mode:
//   TensorFlow.js → PyTorch: random weights in a TF.js model, converted and written as safetensors, loaded with `strict=True` into the generated model.py,
//     must predict what TF.js predicts.
//   PyTorch → TensorFlow.js: random weights in the generated model.py (batch-norm statistics included), saved as safetensors by PyTorch, converted and set
//     in a TF.js model, must predict what PyTorch predicts.
//
// Needs Python with torch and safetensors (DLWAY_PYTHON); skipped without it.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lowerToPyTorch } from "@/lib/portable/lower/pytorch";
import { serializeModelArtifact } from "@/lib/ml/modelArtifact";
import { canonicalToTfjs, tfjsToCanonical, weightsOfArtifact } from "@/lib/portable/weights/convert";
import { readSafetensors, writeSafetensors } from "@/lib/portable/weights/safetensors";
import { ORACLE_GRAPHS, build, drawInput, randomize, rng, variablesOf } from "./oracle";
import { pythonCanRun, runPython } from "./projectOnDisk";

const DRIVER = `
import importlib.util, json, sys
import torch
from safetensors.torch import load_file, save_file

case_dir = sys.argv[1]
cases = json.load(open(case_dir + "/cases.json"))
results = {}
for case in cases:
    spec = importlib.util.spec_from_file_location("model_" + case["id"], case_dir + "/" + case["id"] + ".py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.Model()
    x = torch.tensor(case["x"]["data"], dtype=torch.float32).reshape(case["x"]["shape"])
    if case["mode"] == "load":
        model.load_state_dict(load_file(case_dir + "/" + case["id"] + ".in.safetensors"))  # strict: every key, and no other
    else:
        generator = torch.Generator().manual_seed(case["seed"])
        for name, tensor in model.state_dict().items():
            if tensor.dtype == torch.float32:
                tensor.copy_(torch.rand(tensor.shape, generator=generator) + 0.5 if name.endswith("running_var") else (torch.rand(tensor.shape, generator=generator) - 0.5) * 1.2)
        save_file({k: v.contiguous() for k, v in model.state_dict().items()}, case_dir + "/" + case["id"] + ".out.safetensors")
    model.eval()
    with torch.no_grad():
        y = model(x)
    results[case["id"]] = y.flatten().tolist()
json.dump(results, open(case_dir + "/results.json", "w"))
`;

describe.skipIf(!pythonCanRun())("weights through safetensors, both ways, in every graph the parity tests use", () => {
  let dir = "";
  const inputs: Record<string, { shape: number[]; data: number[] }> = {};
  const tfOutputs: Record<string, number[]> = {};
  let results: { toTorch: Record<string, number[]>; fromTorch: Record<string, number[]> };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "dlway-wp-"));
    const toTorch: object[] = [];
    const fromTorch: object[] = [];
    for (const [index, [, graph]] of ORACLE_GRAPHS.entries()) {
      const { ir, model, inputShape } = build(graph);
      randomize(model, rng(2000 + index));
      const artifact = await serializeModelArtifact(model, { modelName: "m", kind: "model" });
      const converted = tfjsToCanonical(weightsOfArtifact(artifact), ir);
      if (!converted.ok) throw new Error(converted.problems.join("; "));
      const next = rng(3000 + index);
      const batch = 3;
      const size = inputShape.reduce((a, b) => a * b, 1);
      const x = Float32Array.from({ length: batch * size }, () => drawInput(ir, next));
      inputs[`c${index}`] = { shape: [batch, ...inputShape], data: Array.from(x) };
      tfOutputs[`c${index}`] = Array.from(await (model.predict(tf.tensor(x, [batch, ...inputShape])) as tf.Tensor).data());
      const file = writeSafetensors(converted.tensors, { format: "pt" });
      writeFileSync(join(dir, `t${index}.in.safetensors`), file);
      writeFileSync(join(dir, `t${index}.py`), lowerToPyTorch(ir));
      writeFileSync(join(dir, `f${index}.py`), lowerToPyTorch(ir));
      toTorch.push({ id: `t${index}`, mode: "load", x: inputs[`c${index}`] });
      fromTorch.push({ id: `f${index}`, mode: "save", seed: 40 + index, x: inputs[`c${index}`] });
    }
    // One process per direction (importing torch is the slow part).
    const run = async (name: string, cases: object[]) => {
      const sub = join(dir, name);
      const { mkdirSync, copyFileSync, readdirSync } = await import("node:fs");
      mkdirSync(sub);
      for (const f of readdirSync(dir)) if (/^(t|f)\d+\.(py|in\.safetensors)$/.test(f)) copyFileSync(join(dir, f), join(sub, f));
      writeFileSync(join(sub, "cases.json"), JSON.stringify(cases));
      writeFileSync(join(sub, "driver.py"), DRIVER);
      const result = await runPython([join(sub, "driver.py"), sub], sub, 240000);
      if (result.code !== 0) throw new Error(result.stderr);
      return sub;
    };
    const a = await run("to", toTorch);
    const b = await run("from", fromTorch);
    results = { toTorch: JSON.parse(readFileSync(join(a, "results.json"), "utf8")), fromTorch: JSON.parse(readFileSync(join(b, "results.json"), "utf8")) };
  }, 300000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  ORACLE_GRAPHS.forEach(([name, graph], index) => {
    it(`TensorFlow.js → PyTorch: ${name}`, () => {
      const got = results.toTorch[`t${index}`];
      const want = tfOutputs[`c${index}`];
      expect(got.length).toBe(want.length);
      for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i]), `output ${i}: PyTorch ${got[i]}, TensorFlow.js ${want[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(want[i]));
    });

    it(`PyTorch → TensorFlow.js: ${name}`, async () => {
      const { ir, model } = build(graph);
      const tensors = readSafetensors(new Uint8Array(readFileSync(join(dir, "from", `f${index}.out.safetensors`)))).tensors;
      const converted = canonicalToTfjs(tensors, ir);
      if (!converted.ok) throw new Error(converted.problems.join("; "));
      for (const w of converted.weights) {
        const [layer, ...rest] = w.name.split("/");
        const variable = rest.join("/");
        variablesOf(model, layer).get(variable)!.write(tf.tensor(w.data, w.shape));
      }
      const x = inputs[`c${index}`];
      const got = Array.from(await (model.predict(tf.tensor(x.data, x.shape)) as tf.Tensor).data());
      const want = results.fromTorch[`f${index}`];
      expect(got.length).toBe(want.length);
      for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i]), `output ${i}: TensorFlow.js ${got[i]}, PyTorch ${want[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(want[i]));
    });
  });
});
