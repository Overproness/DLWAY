// The layers the browser has no TF.js layer for (plan 19 L, groups 4 to 6, decision D4): PyTorch trains them and ONNX deploys them. There is no TF.js model to
// compare with, so the executable meaning of each is the reference interpreter (a plain-loop JS reading of ir.json, written from the layer's definition, not from
// PyTorch's code). The same random canonical weights go into that interpreter and into the PyTorch module lowerToPyTorch wrote; the two must agree, and the
// ONNX model PyTorch exports from that module (what the runner writes) must give the same answers when ONNX Runtime runs it.
//
// Needs Python with torch (and the onnx and onnxruntime packages for the second half): set DLWAY_PYTHON. Without it these tests are skipped.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lowerGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { pytorchOnlyOps } from "@/lib/portable/ir/core";
import { inferIrShapes } from "@/lib/portable/ir/shapes";
import { lowerToPyTorch } from "@/lib/portable/lower/pytorch";
import { opSchema, type Ir } from "@/lib/portable/schema";
import { PYTORCH_ONLY_GRAPHS as GRAPHS } from "./pytorchOnlyGraphs";
import { drawInput, rng } from "./oracle";
import { runIr } from "./referenceInterpreter";

const execute = promisify(execFile);
const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;

const DRIVER = `
import importlib.util, json, sys
import torch

case_dir = sys.argv[1]
cases = json.load(open(case_dir + "/cases.json"))
results = {}
try:
    import onnx, onnxruntime
except Exception:
    onnx = onnxruntime = None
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
    entry = {"keys": keys, "missing": sorted(missing), "unexpected": sorted(unexpected), "shape": list(y.shape), "y": y.flatten().tolist(), "onnx": None}
    if onnx is not None and onnxruntime is not None:
        path = case_dir + "/" + case["id"] + ".onnx"
        torch.onnx.export(model, x[:1], path, dynamo=False, input_names=["input"], output_names=["output"], dynamic_axes={"input": {0: "batch"}, "output": {0: "batch"}})
        onnx.checker.check_model(onnx.load(path))
        session = onnxruntime.InferenceSession(path, providers=["CPUExecutionProvider"])
        entry["onnx"] = session.run(None, {"input": x.numpy()})[0].flatten().tolist()
    results[case["id"]] = entry
json.dump(results, open(case_dir + "/results.json", "w"))
`;

describe.skipIf(!python)("layers with no TF.js twin: PyTorch against the reference interpreter, and ONNX against PyTorch", () => {
  let dir = "";
  let results: Record<string, { keys: string[]; missing: string[]; unexpected: string[]; shape: number[]; y: number[]; onnx: number[] | null }> = {};
  const expected: Record<string, { y: number[]; names: string[]; ir: Ir }> = {};

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "dlway-pytorch-only-"));
    const cases: object[] = [];
    for (const [index, [, graph]] of GRAPHS.entries()) {
      const id = `case${index}`;
      const lowered = lowerGraph(graph);
      expect(lowered.diagnostics.filter((d) => d.severity === "blocker"), `${id} compiles`).toEqual([]);
      const ir = { irVersion: 1, input: lowered.input, ops: lowered.ops, output: { id: lowered.output!.opId, kind: "values" }, parameters: lowered.parameters } as unknown as Ir;
      const next = rng(7000 + index);
      const weights: Record<string, { shape: number[]; data: number[] }> = {};
      for (const p of ir.parameters) weights[p.name] = { shape: p.shape, data: Array.from({ length: p.shape.reduce((a, b) => a * b, 1) }, () => (next() - 0.5) * 1.2) };
      const batch = 3;
      const inputShape = ir.input.shape;
      const size = inputShape.reduce((a, b) => a * b, 1);
      const xs = Float32Array.from({ length: batch * size }, () => drawInput(ir, next));
      const asMap = new Map(Object.entries(weights).map(([name, t]) => [name, t.data] as const));
      const y: number[] = [];
      for (let b = 0; b < batch; b++) y.push(...Array.from(runIr(ir, asMap, xs.slice(b * size, (b + 1) * size)).data));
      expected[id] = { y, names: ir.parameters.map((p) => p.name), ir };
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

  GRAPHS.forEach(([name], index) => {
    const id = `case${index}`;
    it(name, () => {
      const got = results[id];
      const want = expected[id];
      expect(got, "the driver produced no result").toBeDefined();
      // Every op the schema knows is valid as the compiler wrote it, and the layers that have no TF.js twin say so.
      for (const op of want.ir.ops) expect(opSchema.safeParse(op).success, `${op.id} is a valid op`).toBe(true);
      expect(pytorchOnlyOps(want.ir).length).toBeGreaterThan(0);
      // The shapes the IR says are the shapes PyTorch makes.
      const shapes = inferIrShapes(want.ir);
      expect(got.shape.slice(1)).toEqual(shapes.get(want.ir.output.id));
      expect(got.keys.filter((k) => !k.endsWith(".num_batches_tracked"))).toEqual([...want.names].sort());
      expect(got.unexpected).toEqual([]);
      expect(got.missing.filter((k) => !k.endsWith(".num_batches_tracked"))).toEqual([]);
      expect(got.y.length).toBe(want.y.length);
      for (let i = 0; i < want.y.length; i++) {
        expect(Math.abs(got.y[i] - want.y[i]), `output ${i}: PyTorch ${got.y[i]} against the reference ${want.y[i]}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(want.y[i]));
      }
      // ONNX Runtime, on the file PyTorch exported, gives PyTorch's answers (checked when the packages are there).
      if (got.onnx) {
        expect(got.onnx.length).toBe(got.y.length);
        for (let i = 0; i < got.y.length; i++) expect(Math.abs(got.onnx[i] - got.y[i]), `ONNX output ${i}`).toBeLessThan(1e-4 + 1e-3 * Math.abs(got.y[i]));
      }
    });
  });
});
