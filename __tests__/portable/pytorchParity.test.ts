// Parity between the two runtimes, for the portable subset: the same random weights (TF.js tensors read through the IR's parameter table) in a TF.js model
// and in the PyTorch module that lowerToPyTorch wrote from the IR, and the same inputs, must give the same answers. This holds the generated model.py to the
// canvas as TensorFlow.js builds it: the explicit padding, the flatten re-ordering, batch-norm and layer-norm in evaluation mode, every activation.
//
// Needs Python with torch: set DLWAY_PYTHON to its interpreter (the other Python-gated tests use the same variable). Without it these tests are skipped.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import * as tf from "@tensorflow/tfjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toCanonical } from "@/lib/portable/ir/weightLayout";
import { lowerToPyTorch } from "@/lib/portable/lower/pytorch";
import { ORACLE_GRAPHS, build, drawInput, randomize, rng, variablesOf } from "./oracle";

const execute = promisify(execFile);
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

const DRIVER = `
import importlib.util, json, sys
import torch

case_dir = sys.argv[1]
cases = json.load(open(case_dir + "/cases.json"))
results = {}
for case in cases:
    spec = importlib.util.spec_from_file_location("model_" + case["id"], case_dir + "/" + case["id"] + ".py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    model = module.Model()
    keys = sorted(model.state_dict().keys())
    state = {name: torch.tensor(t["data"], dtype=torch.float32).reshape(t["shape"]) for name, t in case["weights"].items()}
    missing, unexpected = model.load_state_dict(state, strict=False)
    model.eval()
    x = torch.tensor(case["x"]["data"], dtype=torch.float32).reshape(case["x"]["shape"])
    with torch.no_grad():
        y = model(x)
    results[case["id"]] = {"keys": keys, "missing": sorted(missing), "unexpected": sorted(unexpected), "shape": list(y.shape), "y": y.flatten().tolist()}
json.dump(results, open(case_dir + "/results.json", "w"))
`;

describe.skipIf(!python)("PyTorch parity (the generated model.py against TensorFlow.js)", () => {
  let dir = "";
  let results: Record<string, { keys: string[]; missing: string[]; unexpected: string[]; shape: number[]; y: number[] }> = {};
  const expected: Record<string, { y: number[]; batch: number; names: string[] }> = {};

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "dlway-parity-"));
    const cases: object[] = [];
    for (const [index, [, graph]] of ORACLE_GRAPHS.entries()) {
      const id = `case${index}`;
      const { ir, model, inputShape } = build(graph);
      const next = rng(1000 + index);
      randomize(model, next);
      const weights: Record<string, { shape: number[]; data: number[] }> = {};
      for (const p of ir.parameters) {
        const variable = variablesOf(model, p.tfjs!.layer).get(p.tfjs!.var)!;
        weights[p.name] = { shape: p.shape, data: Array.from(toCanonical(p, variable.shape as number[], await variable.read().data())) };
      }
      const batch = 3;
      const size = inputShape.reduce((a, b) => a * b, 1);
      const xs = Float32Array.from({ length: batch * size }, () => drawInput(ir, next));
      const y = Array.from(await (model.predict(tf.tensor(xs, [batch, ...inputShape])) as tf.Tensor).data());
      expected[id] = { y, batch, names: ir.parameters.map((p) => p.name) };
      writeFileSync(join(dir, `${id}.py`), lowerToPyTorch(ir));
      cases.push({ id, weights, x: { shape: [batch, ...inputShape], data: Array.from(xs) } });
    }
    writeFileSync(join(dir, "cases.json"), JSON.stringify(cases));
    writeFileSync(join(dir, "driver.py"), DRIVER);
    await execute(python!, ["-I", join(dir, "driver.py"), dir], { maxBuffer: 1 << 28, timeout: 240000 });
    results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  }, 280000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  ORACLE_GRAPHS.forEach(([name], index) => {
    const id = `case${index}`;
    it(name, () => {
      const got = results[id];
      const want = expected[id];
      expect(got, "the driver produced no result").toBeDefined();
      // state_dict keys are exactly the IR's parameter names (batch-norm adds an integer counter PyTorch keeps).
      expect(got.keys.filter((k) => !k.endsWith(".num_batches_tracked"))).toEqual([...want.names].sort());
      expect(got.unexpected).toEqual([]);
      expect(got.missing.filter((k) => !k.endsWith(".num_batches_tracked"))).toEqual([]);
      expect(got.y.length).toBe(want.y.length);
      for (let i = 0; i < want.y.length; i++) {
        expect(Math.abs(got.y[i] - want.y[i]), `output ${i}: PyTorch ${got.y[i]} against TensorFlow.js ${want.y[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(want.y[i]));
      }
    });
  });
});
