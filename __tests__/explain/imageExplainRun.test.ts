// The worker side of image explanations: the script the browser sends (lib/ml/explain/image/run.ts) run on real TensorFlow.js in Node, with the bundle built from the same sources the
// unit tests use. It has to give, for each picture, exactly the maps the functions give directly, report the model's own answer, and say plainly what it cannot do.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as tf from "@tensorflow/tfjs";
import { beforeAll, describe, expect, it } from "vitest";
import { gradCam, integratedGradients, saliency } from "../../lib/ml/explain/image/methods";
import { IMAGE_EXPLAIN_BUNDLE, IMAGE_EXPLAIN_SHA256 } from "../../lib/ml/explain/image/bundle.generated";
import { IMAGE_EXPLAIN_SCRIPT, explainImages, type ExplainedImage } from "../../lib/ml/explain/image/run";
import type { ModelArtifactFile } from "../../lib/ml/modelArtifact";
import { mulberry32 } from "../../lib/repro/seed";
import { tfNodeWorkerFactory } from "../helpers/tfNodeWorker";

const SIZE = 10;
const artifact = { formatVersion: 1, kind: "model", modelName: "pictures", savedAt: "now", framework: "tfjs", modality: { input: "image", output: "classification" }, inputShape: [SIZE, SIZE, 1], classNames: ["a", "b", "c"], topology: {}, weightSpecs: [], weightDataBase64: "" } as unknown as ModelArtifactFile;

function cnn(outputs: number, activation: "softmax" | "sigmoid") {
  return tf.sequential({
    layers: [
      tf.layers.conv2d({ filters: 3, kernelSize: 3, padding: "same", activation: "relu", inputShape: [SIZE, SIZE, 1], name: "conv_a", kernelInitializer: tf.initializers.glorotUniform({ seed: 11 }) }),
      tf.layers.maxPooling2d({ poolSize: 2 }),
      tf.layers.conv2d({ filters: 3, kernelSize: 3, padding: "same", activation: "relu", name: "conv_b", kernelInitializer: tf.initializers.glorotUniform({ seed: 12 }) }),
      tf.layers.flatten(),
      tf.layers.dense({ units: outputs, activation, kernelInitializer: tf.initializers.glorotUniform({ seed: 13 }) }),
    ],
  });
}

const pictures: Record<string, tf.Tensor3D> = {};
beforeAll(() => {
  const random = mulberry32(5);
  for (const ref of ["p1", "p2", "p3"]) pictures[ref] = tf.tensor3d(Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => [random()])));
});
const loadImageTensor = async (ref: string) => pictures[ref].clone();
const round = (map: number[][]) => map.map((row) => row.map((v) => Math.round(v * 1000) / 1000));
const factoryFor = (build: () => tf.LayersModel) => tfNodeWorkerFactory(build, { loadImageTensor });

describe("the script the worker runs", () => {
  it("is built from the sources: the bundle is part of it, and the hash says which", () => {
    expect(IMAGE_EXPLAIN_SCRIPT.startsWith(IMAGE_EXPLAIN_BUNDLE)).toBe(true);
    expect(IMAGE_EXPLAIN_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(IMAGE_EXPLAIN_BUNDLE).toContain("ImageExplain");
  });

  it("comes through the rewriting the real worker does to a script's text unchanged (it once lost esbuild's __export helper to a rewrite that reaches inside names)", () => {
    // the worker's own rewriting, taken from public/tfjs-worker.js and run on the script
    const source = readFileSync(join(__dirname, "../../public/tfjs-worker.js"), "utf8");
    const start = source.search(/jsCode = jsCode\s*\n/);
    const end = source.indexOf("const wrapped = jsCode;");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const rewrite = new Function("jsCode", source.slice(start, end) + "\n return jsCode;") as (code: string) => string;
    expect(rewrite(IMAGE_EXPLAIN_SCRIPT)).toBe(IMAGE_EXPLAIN_SCRIPT);
    // and the rewrite does reach inside a name, which is why that matters
    expect(rewrite("var __export = 1;")).not.toBe("var __export = 1;");
  });

  it("gives, for every picture, the maps the functions give, the model's own answer, and the pixels", async () => {
    const model = cnn(3, "softmax"); // the worker is given a second one with the same weights (the script disposes the model it loads)
    const refs = ["p1", "p2", "p3"];
    const seen: ExplainedImage[] = [];
    const result = await explainImages({ artifact, projectId: "p", refs, methods: ["saliency", "integrated", "gradcam"], steps: 30, sanity: false, workerFactory: factoryFor(() => cnn(3, "softmax")), onImage: (i) => seen.push(i) });
    expect(result.images).toHaveLength(3);
    expect(seen).toHaveLength(3);
    for (const [i, ref] of refs.entries()) {
      const image = result.images[i];
      const direct = pictures[ref];
      const chances = Array.from((model.predict(direct.expandDims(0)) as tf.Tensor).dataSync());
      expect(image.ref).toBe(ref);
      expect(image.predicted).toBe(chances.indexOf(Math.max(...chances)));
      expect(image.explained).toBe(image.predicted);
      image.chances.forEach((c, k) => expect(c).toBeCloseTo(chances[k], 5));
      expect(image.pixels).toHaveLength(SIZE);
      expect(image.pixels[0]).toHaveLength(SIZE);
      expect(image.pixels[3][4][0]).toBeCloseTo(direct.arraySync()[3][4][0], 2);
      expect(image.maps.saliency!.map).toEqual(round(saliency(tf, model, direct, { classIndex: image.explained })));
      const ig = integratedGradients(tf, model, direct, { classIndex: image.explained, steps: 30 });
      expect(image.maps.integrated!.map).toEqual(round(ig.map));
      expect(image.maps.integrated!.completenessError).toBeCloseTo(ig.completenessError!, 6);
      const cam = gradCam(tf, model, direct, { classIndex: image.explained });
      expect("map" in cam && image.maps.gradcam && "map" in image.maps.gradcam ? image.maps.gradcam.map : null).toEqual("map" in cam ? round(cam.map) : null);
      expect(image.maps.gradcam && "layer" in image.maps.gradcam ? image.maps.gradcam.layer : "").toBe("conv_b");
    }
  });

  it("explains the class asked for, not the one the model chose", async () => {
    const model = cnn(3, "softmax");
    const result = await explainImages({ artifact, projectId: "p", refs: ["p1"], methods: ["saliency"], classIndex: 2, sanity: false, workerFactory: factoryFor(() => cnn(3, "softmax")) });
    expect(result.images[0].explained).toBe(2);
    expect(result.images[0].maps.saliency!.map).toEqual(round(saliency(tf, model, pictures.p1, { classIndex: 2 })));
  });

  it("runs the randomisation check on a few of the pictures for each method, and reports it", async () => {
    const model = cnn(3, "softmax");
    const result = await explainImages({ artifact, projectId: "p", refs: ["p1", "p2", "p3"], methods: ["saliency", "gradcam"], sanity: true, workerFactory: factoryFor(() => model) });
    expect(result.sanity.map((s) => s.method)).toEqual(["saliency", "gradcam"]);
    for (const check of result.sanity) {
      expect(check.images).toBe(3);
      expect(check.mean).toBeGreaterThanOrEqual(0);
      expect(check.mean).toBeLessThanOrEqual(1);
      expect(check.text).toMatch(/^(Passed|Failed): /);
      expect(check.passed).toBe(check.mean < 0.5);
    }
  }, 60000);

  it("says plainly that Grad-CAM needs a convolution, and still gives the other maps", async () => {
    const dense = () => tf.sequential({ layers: [tf.layers.flatten({ inputShape: [SIZE, SIZE, 1] }), tf.layers.dense({ units: 3, activation: "softmax", kernelInitializer: tf.initializers.glorotUniform({ seed: 3 }) })] });
    const result = await explainImages({ artifact, projectId: "p", refs: ["p1"], methods: ["saliency", "gradcam"], sanity: true, workerFactory: factoryFor(dense) });
    expect(result.images[0].maps.gradcam).toEqual({ error: "This model has no convolution layer to look at." });
    expect(result.images[0].maps.saliency!.map).toHaveLength(SIZE);
    // no randomisation check for a method that made no map
    expect(result.sanity.map((s) => s.method)).toEqual(["saliency"]);
  }, 60000);

  it("reads the one unit of a sigmoid model as the second class, and explains the class it answers", async () => {
    const model = cnn(1, "sigmoid");
    const result = await explainImages({ artifact, projectId: "p", refs: ["p1"], methods: ["saliency", "integrated", "gradcam"], sanity: false, workerFactory: factoryFor(() => cnn(1, "sigmoid")) });
    const unit = Array.from((model.predict(pictures.p1.expandDims(0)) as tf.Tensor).dataSync())[0];
    const answered = unit > 0.5 ? 1 : 0;
    expect(result.images[0].chances).toHaveLength(2);
    expect(result.images[0].chances[1]).toBeCloseTo(unit, 5);
    expect(result.images[0].chances[0]).toBeCloseTo(1 - unit, 5);
    expect(result.images[0].predicted).toBe(answered);
    expect(result.images[0].explained).toBe(answered);
    expect(result.images[0].maps.saliency!.map).toEqual(round(saliency(tf, model, pictures.p1, { classIndex: answered })));
    expect(result.images[0].maps.integrated!.completenessError).not.toBeNull();
    expect(result.images[0].maps.gradcam && "map" in result.images[0].maps.gradcam).toBe(true);
  });

  it("refuses an empty request with a sentence", async () => {
    await expect(explainImages({ artifact, projectId: "p", refs: [], methods: ["saliency"] })).rejects.toThrow(/no pictures/);
    await expect(explainImages({ artifact, projectId: "p", refs: ["p1"], methods: [] })).rejects.toThrow(/at least one method/);
  });
});
