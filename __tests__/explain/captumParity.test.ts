// The Studio's image explanations beside Captum's on the same weights (M22 §3.7): Grad-CAM agrees in rank and integrated gradients in value. Needs a Python with torch and
// captum (DLWAY_PYTHON, with captum importable).

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { afterAll, describe, expect, it } from "vitest";
import { gradCam, integratedGradients } from "../../lib/ml/explain/image/methods";
import { spearman } from "../../lib/ml/explain/image/sanity";
import { mulberry32 } from "../../lib/repro/seed";

const python = process.env.DLWAY_PYTHON ?? process.env.RESEARCH_PYTHON;
const ready = (() => {
  if (!python) return false;
  try {
    execFileSync(python, ["-c", "import torch, captum"], { stdio: "ignore", timeout: 120000 });
    return true;
  } catch {
    return false;
  }
})();

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const SIZE = 10;

// The same network in PyTorch: conv (3x3, relu), then the pixels flattened in height-width-channel order as TensorFlow.js flattens them, then a dense softmax.
const TORCH = `import json, sys
import numpy as np
import torch
from captum.attr import IntegratedGradients, LayerAttribution, LayerGradCam

d = json.load(open(sys.argv[1]))
conv = torch.nn.Conv2d(1, 3, 3, padding=1)
dense = torch.nn.Linear(${SIZE} * ${SIZE} * 3, 4)
with torch.no_grad():
    conv.weight.copy_(torch.tensor(d["ck"]).permute(3, 2, 0, 1))
    conv.bias.copy_(torch.tensor(d["cb"]))
    dense.weight.copy_(torch.tensor(d["dk"]).t())
    dense.bias.copy_(torch.tensor(d["db"]))

class Net(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.conv, self.dense = conv, dense
    def forward(self, x):
        a = torch.relu(self.conv(x))
        return torch.softmax(self.dense(a.permute(0, 2, 3, 1).reshape(len(x), -1)), dim=1)

net = Net().eval()
x = torch.tensor(d["image"]).permute(2, 0, 1).unsqueeze(0)
k = d["class"]
ig = IntegratedGradients(lambda z: net(z)[:, k]).attribute(x, baselines=torch.zeros_like(x), n_steps=50, method="riemann_right")
# Grad-CAM on the convolution's output after its activation, as the Studio reads it
relu = torch.nn.ReLU()
class Split(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.conv, self.relu, self.dense = conv, relu, dense
    def forward(self, x):
        a = self.relu(self.conv(x))
        return torch.log_softmax(self.dense(a.permute(0, 2, 3, 1).reshape(len(x), -1)), dim=1)
split = Split().eval()
cam = LayerGradCam(lambda z: split(z)[:, k], split.relu).attribute(x, relu_attributions=True)
cam = LayerAttribution.interpolate(cam, x.shape[2:], "bilinear")
print(json.dumps({"ig": ig[0].sum(dim=0).tolist(), "cam": cam[0, 0].tolist(), "p": net(x)[0].tolist()}))
`;

describe.skipIf(!ready)("the Studio's maps and Captum's on the same weights", () => {
  it("agree: integrated gradients in value, Grad-CAM in rank", async () => {
    await tf.setBackend("cpu");
    const random = mulberry32(9);
    const conv = tf.layers.conv2d({ filters: 3, kernelSize: 3, padding: "same", activation: "relu", inputShape: [SIZE, SIZE, 1], kernelInitializer: tf.initializers.glorotUniform({ seed: 3 }), name: "conv" });
    const dense = tf.layers.dense({ units: 4, activation: "softmax", kernelInitializer: tf.initializers.glorotUniform({ seed: 4 }), name: "head" });
    const model = tf.sequential({ layers: [conv, tf.layers.flatten(), dense] });
    const [ck, cb] = conv.getWeights();
    const [dk, db] = dense.getWeights();
    const image = Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => [random()]));
    const x = tf.tensor3d(image);
    const klass = 2;

    const dir = mkdtempSync(join(tmpdir(), "dlway-parity-"));
    dirs.push(dir);
    writeFileSync(join(dir, "weights.json"), JSON.stringify({ ck: await ck.array(), cb: await cb.array(), dk: await dk.array(), db: await db.array(), image, class: klass }));
    writeFileSync(join(dir, "parity.py"), TORCH);
    const captum = JSON.parse(execFileSync(python!, ["parity.py", "weights.json"], { cwd: dir, encoding: "utf8", timeout: 120000 })) as { ig: number[][]; cam: number[][]; p: number[] };

    const ours = Array.from((model.predict(x.expandDims(0)) as tf.Tensor).dataSync());
    ours.forEach((p, i) => expect(captum.p[i]).toBeCloseTo(p, 5));

    // integrated gradients, summed over channels: the same signed values
    const ig = integratedGradients(tf, model, x, { classIndex: klass, steps: 50 });
    const total = captum.ig.flat().reduce((a, b) => a + b, 0);
    expect(Math.abs(ig.attributed - total) / Math.max(1e-9, Math.abs(total))).toBeLessThan(1e-3);
    const largest = Math.max(...captum.ig.flat().map(Math.abs));
    const theirs = captum.ig.map((row) => row.map((v) => Math.abs(v) / largest));
    expect(spearman(ig.map, theirs)).toBeGreaterThan(0.999);

    const cam = gradCam(tf, model, x, { classIndex: klass });
    expect("map" in cam).toBe(true);
    if ("map" in cam) expect(spearman(cam.map, captum.cam)).toBeGreaterThan(0.95);
  }, 120000);
});
