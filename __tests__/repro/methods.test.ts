// The Methods paragraph: made from a capsule by a template, so every number in it can be found in the capsule, and what the run did not record is said, not made up.

import { describe, expect, it } from "vitest";
import type { Capsule } from "../../lib/repro/capsule/schema";
import { describeLayer, methodsOf, type MethodsDesign } from "../../lib/repro/methods";

const sha = (c: string) => `sha256:${c.repeat(64)}`;

const design: MethodsDesign = {
  nodes: [
    { id: "in", type: "input", config: { shape: "28,28,1" } },
    { id: "c1", type: "conv2d", config: { out_channels: 32, kernel_size: 3, activation: "relu" } },
    { id: "p1", type: "max_pool2d", config: { kernel_size: 2 } },
    { id: "f", type: "flatten", config: {} },
    { id: "d1", type: "dense", config: { units: 128, activation: "relu" } },
    { id: "dr", type: "dropout", config: { p: 0.5 } },
    { id: "d2", type: "dense", config: { units: 10, activation: "softmax" } },
    { id: "o", type: "output", config: { targetColumn: "label" } },
    { id: "adam", type: "adam", config: { lr: 0.001 } },
    { id: "ce", type: "cross_entropy", config: {} },
  ],
};

function capsule(overrides: Partial<Capsule> = {}): Capsule {
  return {
    capsuleVersion: 1,
    run: { id: "r", kind: "builder-tfjs", projectId: "p", startedAt: 0, finishedAt: 1, status: "completed", verifyOf: null },
    design: { modelGraphId: "mg", graphHash: sha("g"), layers: 5, parameters: 421642 },
    code: { filename: "generated_model.js", blob: sha("c"), hash: sha("c"), generator: "tfCodeGenerator@1" },
    data: { datasetId: "ds", name: "fashion-mnist", versionId: "dsv", versionNumber: 3, treeId: null, contentHash: sha("1"), rows: 70000, columns: ["pixel", "label"], features: ["pixel"], target: "label", classes: Array.from({ length: 10 }, (_, i) => String(i)), split: { method: "held-out", seed: 1234, fraction: 0.2 } },
    training: { settings: { epochs: 10, batchSize: 32 }, seed: 1234, seeded: true, effective: null, recoveries: null },
    environment: { dlway: { version: "1.54.3", commit: null, buildTime: null }, runtime: "browser", browser: null, tfjs: { version: "4.22.0", backend: "webgpu", flags: {} }, gpu: { vendor: "nvidia", architecture: "ampere", description: "NVIDIA GeForce RTX 3050 Laptop GPU", kind: "dedicated" }, python: null },
    project: { git: null },
    results: { history: [], metrics: { valAccuracy: 0.9123, valLoss: 0.2512, accuracy: 0.95, loss: 0.14 }, predictions: null },
    artifacts: { model: { assetId: "m", path: "browser:m", weightsHash: sha("a") } },
    notRecorded: [],
    hash: sha("7"),
    ...overrides,
  };
}

describe("describeLayer", () => {
  it("says a layer in words, with its settings", () => {
    expect(describeLayer({ type: "dense", config: { units: 128, activation: "relu" } })).toBe("a dense layer of 128 units with ReLU");
    expect(describeLayer({ type: "conv2d", config: { out_channels: 64, kernel_size: 5 } })).toBe("a 5 × 5 convolution with 64 filters");
    expect(describeLayer({ type: "dropout", config: { p: 0.25 } })).toBe("dropout at 0.25");
    expect(describeLayer({ type: "weird_layer", config: {} })).toBe("a weird layer layer");
  });
});

describe("the Methods paragraph", () => {
  it("is made of the capsule's own facts", () => {
    const methods = methodsOf(capsule(), design);
    const text = methods.sentences.map((s) => s.text).join(" ");
    expect(text).toContain("convolutional neural network");
    expect(text).toContain("a 3 × 3 convolution with 32 filters and ReLU, then 2 × 2 max pooling, then a flatten step, then a dense layer of 128 units with ReLU, then dropout at 0.5, then a dense layer of 10 units with softmax");
    expect(text).toContain("421,642 parameters");
    expect(text).toContain("fashion-mnist v3 (70,000 rows; SHA-256 11111111…), predicting label (10 classes) from 1 feature");
    expect(text).toContain("split 80/20");
    expect(text).toContain("seed 1234");
    expect(text).toContain("Training used Adam (learning rate 0.001) with batch size 32 for 10 epochs and categorical cross-entropy loss, in TensorFlow.js 4.22.0 on the webgpu backend (NVIDIA GeForce RTX 3050 Laptop GPU) in DLWAY 1.54.3, with seed 1234.");
    expect(text).toContain("validation accuracy of 0.912 (validation loss 0.251)");
    expect(text).toContain("capsule sha256:77777777…");
    // the one thing this capsule lacks: whether the data was checked before the run
    expect(methods.notRecorded).toEqual(["whether the data was checked for copies between training and test, and for a feature that is the answer"]);
  });

  it("contains no number that is not in the capsule or the design it was made from", () => {
    const c = capsule();
    const methods = methodsOf(c, design);
    const allowed = new Set<string>();
    const collect = (value: unknown) => {
      if (typeof value === "number") {
        for (const form of [String(value), value.toFixed(3), value.toLocaleString("en-US"), String(Math.round(value * 100)), String(Math.round((1 - value) * 100))]) allowed.add(form);
      } else if (typeof value === "string") (value.match(/\d+(\.\d+)?/g) ?? []).forEach((n) => allowed.add(n));
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    };
    collect(c);
    collect(design);
    collect(c.data?.classes?.length);
    collect(c.data?.features.length);
    collect(c.design?.layers);
    for (const sentence of methods.sentences) {
      for (const found of sentence.text.match(/\d[\d,]*(\.\d+)?/g) ?? []) {
        // a piece of a hash is a piece of the capsule's own hash
        const inAHash = [c.hash, c.data?.contentHash ?? ""].some((hash) => hash.includes(found));
        expect(allowed.has(found) || allowed.has(found.replace(/,/g, "")) || inAHash, `"${found}" in: ${sentence.text}`).toBe(true);
      }
    }
  });

  it("says what the check of the data found, only when it ran, and that the run went on if it did", () => {
    const ran = capsule({ training: { ...capsule().training, settings: { epochs: 10, batchSize: 32, integrity: { revision: 1, score: 41, band: "untrusted", splitSource: "simulated", blocking: ["S1:features", "T1:score"], trainedAnyway: true } } } });
    const text = methodsOf(ran, design).sentences.map((s) => s.text).join(" ");
    expect(text).toContain("scored it 41 of 100 on the split the run would make, and found 2 problems that could make the results look better than they are; the run went on regardless.");
    const clean = capsule({ training: { ...capsule().training, settings: { epochs: 10, batchSize: 32, integrity: { revision: 1, score: 100, band: "trusted", splitSource: "column", blocking: [], trainedAnyway: false } } } });
    expect(methodsOf(clean, design).sentences.map((s) => s.text).join(" ")).toContain("scored it 100 of 100 on the data's own split, and found nothing that would make the results unreliable.");
    expect(methodsOf(capsule(), design).notRecorded.some((n) => n.includes("copies between training and test"))).toBe(true);
  });

  it("leaves out what the run did not record, and lists it", () => {
    const old = capsule({ capsuleVersion: 0, data: null, design: null, code: null, training: { settings: {}, seed: null, seeded: false, effective: null, recoveries: null }, environment: { ...capsule().environment, tfjs: null, gpu: null } });
    const methods = methodsOf(old, null);
    expect(methods.sentences.map((s) => s.text).join(" ")).not.toContain("predicting");
    expect(methods.notRecorded).toEqual(expect.arrayContaining(["which data the run read", "the layers of the model (the run did not keep its design)", expect.stringContaining("before runs recorded a capsule")]));
    expect(methods.markdown).toContain("**Not recorded:**");
  });

  it("says a run without a seed was not seeded, and does not claim one", () => {
    const methods = methodsOf(capsule({ training: { settings: { epochs: 3, batchSize: 8 }, seed: null, seeded: false, effective: null, recoveries: null } }), design);
    expect(methods.markdown).not.toContain("1.54.3, with seed");
    expect(methods.notRecorded.some((n) => n.includes("not seeded"))).toBe(true);
  });

  it("writes LaTeX with its special characters escaped, from the same sentences", () => {
    const methods = methodsOf(capsule(), design);
    expect(methods.latex).toContain("3 $\\times$ 3");
    expect(methods.latex).toContain("\\ldots{}");
    const c = capsule({ data: { ...capsule().data!, name: "a_b & c%" } });
    expect(methodsOf(c, design).latex).toContain("a\\_b \\& c\\%");
  });

  it("describes a classical model by its algorithm", () => {
    const methods = methodsOf(capsule({ run: { ...capsule().run, kind: "builder-classical" } }), { nodes: [{ id: "m", type: "logistic_regression", config: {} }] });
    expect(methods.sentences[0].text).toBe("We fitted a logistic regression model.");
  });
});
