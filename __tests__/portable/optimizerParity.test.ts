// The optimizers and losses the browser trains with, against the runner's: the same weights, the same gradients and hyperparameters must give the same
// updated weights after every step, and the same loss on the same outputs. The browser side is the exact text the code generator writes (the optimizer
// expression and, for AdamW and Huber, the helper classes it carries), run by TensorFlow.js; the runner side is `common.make_optimizer` and
// `common.loss_function`. A difference here is a training run that would not behave the same on the GPU.
//
// Needs Python with torch (DLWAY_PYTHON); skipped without it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, describe, expect, it } from "vitest";
import { ADAMW_OPTIMIZER_HELPER, HUBER_LOSS_HELPER, getLossAndOptimizer } from "@/components/studio/builder/tfCodeGenerator";
import { getDefaultConfig } from "@/components/studio/builder/layerRegistry";
import { lowerGraph } from "@/lib/portable/ir/fromBuilderGraph";
import { RUNNER_FILES } from "@/lib/portable/runner/files.generated";
import { chain, withNode } from "./graphs";
import { pythonCanRun, runPython } from "./projectOnDisk";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** The runner's files in a folder of their own, and a script that runs `body` with `common` imported from it. */
function runner() {
  const dir = mkdtempSync(join(tmpdir(), "dlway-parity-"));
  dirs.push(dir);
  for (const [name, text] of Object.entries(RUNNER_FILES)) writeFileSync(join(dir, name), text);
  return {
    dir,
    run: async (script: string, input: unknown) => {
      writeFileSync(join(dir, "input.json"), JSON.stringify(input));
      writeFileSync(join(dir, "script.py"), `import json, sys\nsys.path.insert(0, ${JSON.stringify(dir)})\nimport torch\nimport common\ninput = json.load(open(${JSON.stringify(join(dir, "input.json"))}))\n${script}\n`);
      const result = await runPython([join(dir, "script.py")], dir, 120000);
      if (result.code !== 0) throw new Error(result.stderr);
      return JSON.parse(result.stdout);
    },
  };
}

// ─── Optimizers ─────────────────────────────────────────────────────────────────────────────────

interface Case {
  name: string;
  type: "adam" | "adamw" | "sgd" | "rmsprop";
  config: Record<string, string | number>;
}

const CASES: Case[] = [
  { name: "Adam, defaults", type: "adam", config: { lr: 0.01 } },
  { name: "Adam, other betas and a large epsilon", type: "adam", config: { lr: 0.02, betas: "0.8,0.9", epsilon: 0.01 } },
  { name: "AdamW, decoupled weight decay", type: "adamw", config: { lr: 0.01, weight_decay: 0.1 } },
  { name: "SGD, no momentum", type: "sgd", config: { lr: 0.1, momentum: 0 } },
  { name: "SGD with momentum", type: "sgd", config: { lr: 0.05, momentum: 0.9 } },
  { name: "RMSProp, defaults", type: "rmsprop", config: { lr: 0.01 } },
  { name: "RMSProp, a large epsilon (where it is added matters)", type: "rmsprop", config: { lr: 0.01, epsilon: 0.1 } },
  { name: "RMSProp with momentum", type: "rmsprop", config: { lr: 0.01, momentum: 0.5, decay: 0.8 } },
  { name: "RMSProp, centered", type: "rmsprop", config: { lr: 0.01, centered: "true", decay: 0.9, epsilon: 1e-7 } },
];

const STEPS = 6;
const SHAPE = [3, 4];

function numbers(seed: number, n: number, scale = 1) {
  let a = seed >>> 0;
  return Array.from({ length: n }, () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.fround((((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5) * 2 * scale);
  });
}

describe.skipIf(!pythonCanRun())("one optimizer step at a time: TensorFlow.js against the runner", () => {
  it.each(CASES)("$name", async ({ type, config, name }, ) => {
    const node = { id: "opt", type, x: 0, y: 0, config: { ...getDefaultConfig(type), ...config } };
    const graph = withNode(chain(["input", { shape: "4" }], ["dense", { units: 3 }]), node, ["n1"]);
    const ir = lowerGraph(graph).optimizer;

    // The browser: the generator's own optimizer text, applied to a named variable.
    const { optimizerExpr, needsAdamW } = getLossAndOptimizer([node]);
    const optimizer = new Function("tf", `${needsAdamW ? ADAMW_OPTIMIZER_HELPER : ""}\nreturn ${optimizerExpr};`)(tf) as tf.Optimizer;
    const start = numbers(1, 12);
    const grads = Array.from({ length: STEPS }, (_, s) => numbers(100 + s, 12, s % 2 ? 0.3 : 2));
    const variable = tf.variable(tf.tensor(start, SHAPE), true, `w_${name.replace(/\W+/g, "_")}`);
    const tfSteps: number[][] = [];
    for (const g of grads) {
      optimizer.applyGradients({ [variable.name]: tf.tensor(g, SHAPE) });
      tfSteps.push(Array.from(variable.dataSync()));
    }

    // The runner: make_optimizer over a torch parameter given the same gradients.
    const { run } = runner();
    const steps: number[][] = await run(
      `
w = torch.nn.Parameter(torch.tensor(input["start"], dtype=torch.float32).reshape(3, 4))
optimizer = common.make_optimizer({"training": {"optimizer": input["optimizer"]}}, [w])
out = []
for g in input["grads"]:
    w.grad = torch.tensor(g, dtype=torch.float32).reshape(3, 4)
    optimizer.step()
    out.append(w.detach().flatten().tolist())
print(json.dumps(out))
`,
      { optimizer: ir, start, grads },
    );
    expect(steps).toHaveLength(STEPS);
    steps.forEach((got, s) => got.forEach((value, i) => expect(Math.abs(value - tfSteps[s][i]), `step ${s + 1}, weight ${i}: runner ${value}, TensorFlow.js ${tfSteps[s][i]}`).toBeLessThan(2e-6 + 1e-5 * Math.abs(tfSteps[s][i]))));
    // The optimizer really moved the weights (a no-op would agree with anything).
    expect(Math.max(...tfSteps[STEPS - 1].map((v, i) => Math.abs(v - start[i])))).toBeGreaterThan(1e-3);
  }, 150000);

  it("shows PyTorch's own RMSProp is not TensorFlow.js's: the reason the runner has its own", async () => {
    const start = numbers(1, 12);
    const grads = numbers(7, 12, 2);
    const node = { id: "opt", type: "rmsprop", x: 0, y: 0, config: { ...getDefaultConfig("rmsprop"), lr: 0.01, epsilon: 0.1 } };
    const optimizer = new Function("tf", `return ${getLossAndOptimizer([node]).optimizerExpr};`)(tf) as tf.Optimizer;
    const variable = tf.variable(tf.tensor(start, SHAPE), true, "w_torch_rms");
    optimizer.applyGradients({ [variable.name]: tf.tensor(grads, SHAPE) });
    const { run } = runner();
    const [torchRms]: number[][] = await run(
      `
w = torch.nn.Parameter(torch.tensor(input["start"], dtype=torch.float32).reshape(3, 4))
opt = torch.optim.RMSprop([w], lr=0.01, alpha=0.9, eps=0.1, momentum=0.0)
w.grad = torch.tensor(input["grads"], dtype=torch.float32).reshape(3, 4)
opt.step()
print(json.dumps([w.detach().flatten().tolist()]))
`,
      { start, grads },
    );
    const differences = torchRms.map((v, i) => Math.abs(v - variable.dataSync()[i]));
    expect(Math.max(...differences)).toBeGreaterThan(1e-3);
  }, 150000);
});

// ─── Losses ─────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(!pythonCanRun())("the loss on the same outputs: TensorFlow.js against the runner", () => {
  const softmaxRows = (rows: number, classes: number, seed: number, sharp: number) => {
    const logits = numbers(seed, rows * classes, sharp);
    return Array.from({ length: rows }, (_, r) => {
      const row = logits.slice(r * classes, (r + 1) * classes);
      const max = Math.max(...row);
      const exps = row.map((v) => Math.exp(v - max));
      const total = exps.reduce((a, b) => a + b, 0);
      return exps.map((v) => Math.fround(v / total));
    });
  };
  const labelsOf = (rows: number, classes: number) => Array.from({ length: rows }, (_, i) => (i * 7 + 3) % classes);

  it("cross-entropy from probabilities, including outputs so sharp that the clip to [1e-7, 1 - 1e-7] decides", async () => {
    for (const [seed, sharp] of [[1, 1], [2, 8], [3, 40]] as const) {
      const p = softmaxRows(16, 5, seed, sharp);
      const labels = labelsOf(16, 5);
      const oneHot = labels.map((l) => Array.from({ length: 5 }, (_, c) => Number(c === l)));
      const want = tf.mean(tf.metrics.categoricalCrossentropy(tf.tensor2d(oneHot), tf.tensor2d(p))).dataSync()[0];
      const { run } = runner();
      const got = await run(`ir = {"training": {"loss": {"kind": "cross_entropy", "from": "probabilities"}}}\nf = common.loss_function(ir)\nprint(json.dumps(float(f(torch.tensor(input["p"]), torch.tensor(input["labels"], dtype=torch.int64)))))`, { p, labels });
      expect(Math.abs(got - want), `sharpness ${sharp}: runner ${got}, TensorFlow.js ${want}`).toBeLessThan(1e-5 + 1e-5 * Math.abs(want));
    }
  }, 150000);

  it("cross-entropy of rows that do not sum to one (TensorFlow.js normalises them first)", async () => {
    const p = softmaxRows(8, 4, 5, 2).map((row, i) => row.map((v) => Math.fround(v * (0.5 + i * 0.2))));
    const labels = labelsOf(8, 4);
    const oneHot = labels.map((l) => Array.from({ length: 4 }, (_, c) => Number(c === l)));
    const want = tf.mean(tf.metrics.categoricalCrossentropy(tf.tensor2d(oneHot), tf.tensor2d(p))).dataSync()[0];
    const { run } = runner();
    const got = await run(`ir = {"training": {"loss": {"kind": "cross_entropy", "from": "probabilities"}}}\nf = common.loss_function(ir)\nprint(json.dumps(float(f(torch.tensor(input["p"]), torch.tensor(input["labels"], dtype=torch.int64)))))`, { p, labels });
    expect(Math.abs(got - want)).toBeLessThan(1e-5 + 1e-5 * Math.abs(want));
  }, 120000);

  it("binary cross-entropy, mean squared and absolute error, and Huber", async () => {
    const p = Array.from(numbers(11, 32, 0.499)).map((v) => Math.fround(0.5 + v));
    const extreme = [...p.slice(0, 28), 0, 1, 1e-9, 1 - 1e-9].map((v) => Math.fround(v));
    const y01 = Array.from({ length: 32 }, (_, i) => Number(i % 3 === 0));
    const target = numbers(12, 32, 3);
    const pred = numbers(13, 32, 3);
    const huber = new Function("tf", `${HUBER_LOSS_HELPER}\nreturn huberLoss;`)(tf) as (a: tf.Tensor, b: tf.Tensor) => tf.Tensor;
    const col = (values: number[]) => tf.tensor2d(values, [values.length, 1]);
    const want = {
      bce: tf.mean(tf.metrics.binaryCrossentropy(col(y01), col(extreme))).dataSync()[0],
      mse: tf.mean(tf.metrics.meanSquaredError(col(target), col(pred))).dataSync()[0],
      mae: tf.mean(tf.metrics.meanAbsoluteError(col(target), col(pred))).dataSync()[0],
      huber: huber(col(target), col(pred)).dataSync()[0],
    };
    const { run } = runner();
    const got = await run(
      `
def column(values):
    return torch.tensor(values, dtype=torch.float32).reshape(-1, 1)
out = {}
for kind in ("bce", "mse", "mae", "huber"):
    f = common.loss_function({"training": {"loss": {"kind": kind, "from": "probabilities" if kind == "bce" else "values"}}})
    if kind == "bce":
        out[kind] = float(f(column(input["extreme"]), column(input["y01"])))
    else:
        out[kind] = float(f(column(input["pred"]), column(input["target"])))
print(json.dumps(out))
`,
      { extreme, y01, target, pred },
    );
    for (const kind of ["bce", "mse", "mae", "huber"] as const) {
      expect(Math.abs(got[kind] - want[kind]), `${kind}: runner ${got[kind]}, TensorFlow.js ${want[kind]}`).toBeLessThan(1e-5 + 1e-5 * Math.abs(want[kind]));
    }
  }, 120000);
});
