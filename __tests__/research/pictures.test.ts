// Picture datasets and augmentation in Research (M9, §4.4 and §4.5): a picture table bound as pixels at the model's input size, a browser run trained on them, and the flip and
// pad-and-crop that change training pictures only.

import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { fixtureSpec } from "./fixtures";
import { compileProject } from "@/lib/research/generation/compile";
import { resolveConfig, validateConfig } from "@/lib/research/config/resolve";
import { bindPictureRows, pictureShape, toChannels, type DecodePicture } from "@/lib/research/execution/images";
import { augmentRows, trainEvaluate } from "@/lib/research/execution/browserRuntime.mjs";

/** A picture is bright on the left (class "left") or on the right ("right"), named by its ref. */
const decode: DecodePicture = async (ref, width, height) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const [side, n] = ref.split("-");
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const lit = side === "left" ? x < width / 2 : x >= width / 2;
      const v = lit ? 200 + (Number(n) % 40) : 10 + ((x + y + Number(n)) % 20);
      rgba.set([v, v, v, 255], (y * width + x) * 4);
    }
  return { rgba, sourceWidth: 16, sourceHeight: 16 };
};

const table = (splits: (i: number) => string | undefined) =>
  Array.from({ length: 60 }, (_, i) => {
    const label = i % 3 === 0 ? "left" : i % 3 === 1 ? "right" : "top";
    return { media_ref: `${label === "top" ? "left" : label}-${i}`, label, ...(splits(i) ? { split: splits(i)! } : {}) };
  });

describe("binding a table of pictures", () => {
  it("reads each picture at the model's size, greys it, keeps the split and orders the classes from the training rows", async () => {
    const bound = await bindPictureRows(table((i) => (i < 40 ? "train" : i < 50 ? "val" : "test")), ["media_ref", "label", "split"], pictureShape([8, 8, 1]), { decode });
    expect(bound.rows).toHaveLength(60);
    expect(atob(bound.rows[0].__pixels)).toHaveLength(64);
    expect(bound.rows.map((r) => r.split).filter((s) => s === "validation")).toHaveLength(10);
    expect(bound.classes).toEqual(["left", "right", "top"]);
    expect(bound.notes.join(" ")).toContain("Resized to 8 × 8 from 16 × 16");
    expect(toChannels(new Uint8ClampedArray([255, 0, 0, 255]), 1)).toEqual(new Uint8Array([76]));
    expect(toChannels(new Uint8ClampedArray([1, 2, 3, 255]), 3)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("takes a tenth of each class's training rows for validation when the data has none, and says so", async () => {
    const bound = await bindPictureRows(table((i) => (i < 45 ? "train" : "test")), ["media_ref", "label", "split"], pictureShape([8, 8, 1]), { decode });
    expect(bound.rows.filter((r) => r.split === "validation")).toHaveLength(6);
    expect(bound.notes.join(" ")).toMatch(/no validation rows/);
  });

  it("refuses what it cannot bind: a table without pictures, another input shape, a missing file, more than fits", async () => {
    await expect(bindPictureRows([{ a: 1 }], ["a"], pictureShape([8, 8, 1]), { decode })).rejects.toThrow(/media_ref/);
    expect(() => pictureShape([4])).toThrow(/height × width/);
    await expect(bindPictureRows(table(() => undefined), ["media_ref", "label"], pictureShape([8, 8, 1]), { decode: async () => null })).rejects.toThrow(/could not be read/);
    const many = Array.from({ length: 4000 }, (_, i) => ({ media_ref: `left-${i}`, label: "left" }));
    await expect(bindPictureRows(many, ["media_ref", "label"], pictureShape([64, 64, 3]), { decode })).rejects.toThrow(/do not fit a browser binding/);
  });
});

describe("augmentation of training pictures", () => {
  const row = [1, 2, 3, 4, 5, 6, 7, 8, 9]; // 3 × 3 × 1
  it("mirrors with the flip and shifts with zeros with the crop, and does nothing when neither is set", () => {
    expect(augmentRows([row], [3, 3, 1], {}, () => 0.9)).toEqual([row]);
    expect(augmentRows([row], [3, 3, 1], { augmentFlip: true }, () => 0.1)).toEqual([[3, 2, 1, 6, 5, 4, 9, 8, 7]]);
    // random 0.99 with pad 1: shifted by +1 down and right, the new edge is zeros
    expect(augmentRows([row], [3, 3, 1], { augmentCrop: 1 }, () => 0.99)).toEqual([[5, 6, 0, 8, 9, 0, 0, 0, 0]]);
  });

  it("is a setting of picture experiments only, and an older configuration without it is still valid", () => {
    const experiment = fixtureSpec("cnn", "tfjs").experiments[0];
    const resolved = resolveConfig(experiment, "tfjs");
    expect(resolved.config).toMatchObject({ augmentFlip: false, augmentCrop: 0 });
    expect(Object.keys(resolveConfig(fixtureSpec("mlp", "tfjs").experiments[0], "tfjs").config)).not.toContain("augmentFlip");
    const older = Object.fromEntries(Object.entries({ ...resolved.config, "model.stem.filters": 4 }).filter(([key]) => !key.startsWith("augment")));
    expect(Object.keys(validateConfig(experiment, "tfjs", older)).filter((key) => key.startsWith("augment"))).toEqual([]);
  });
});

describe("a native run with augmentation", () => {
  it.skipIf(!process.env.RESEARCH_PYTHON)("trains with shifted and mirrored pictures", async () => {
    const generation = await compileProject(fixtureSpec("cnn", "pytorch"), "experiment", "pytorch");
    const doc = JSON.parse(generation.files["configs/smoke.json"]);
    doc.values.augmentFlip = true;
    doc.values.augmentCrop = 2;
    const root = resolve(".research-validation", "augment-" + Date.now());
    for (const [path, content] of Object.entries({ ...generation.files, "configs/smoke.json": JSON.stringify(doc) })) {
      const file = resolve(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["train.py", "--config", "configs/smoke.json", "--run-id", "augmented"], { cwd: root, timeout: 90000 });
    await promisify(execFile)(process.env.RESEARCH_PYTHON!, ["evaluate.py", "--run-id", "augmented"], { cwd: root, timeout: 90000 });
    const run = JSON.parse(await readFile(resolve(root, "runs/augmented/run.json"), "utf8"));
    expect(run.status).toBe("completed");
    expect(run.config).toMatchObject({ augmentFlip: true, augmentCrop: 2 });
  }, 180000);
});

describe("a browser run on bound pictures", () => {
  it("trains on the pixels with augmentation and learns which side is lit", async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.setBackend("cpu");
    await tf.ready();
    const spec = fixtureSpec("cnn", "tfjs");
    const generation = await compileProject(spec, "experiment", "tfjs");
    const records = Array.from({ length: 90 }, (_, i) => ({ media_ref: `${["left", "right"][i % 2]}-${i}`, label: i % 2 ? "right" : "left", split: i < 60 ? "train" : i < 74 ? "val" : "test" }));
    const bound = await bindPictureRows(records, ["media_ref", "label", "split"], pictureShape([8, 8, 1]), { decode });
    const smoke = JSON.parse(generation.files["configs/smoke.json"]);
    const doc = { ...smoke, mode: "full", values: { ...smoke.values, classOrder: ["left", "right", "none"], label: "label", splitColumn: "split", features: [], epochs: 6, batchSize: 8, learningRate: 0.01, augmentCrop: 1 } };
    const result = await trainEvaluate(tf, doc, bound.rows);
    expect(result.checks.every((c) => c.passed)).toBe(true);
    expect(result.predictions).toHaveLength(16);
    expect(result.metrics.find((m) => m.metric.name === "accuracy")!.value).toBeGreaterThan(0.9);
    expect(result.dataIdentity.features[0]).toBe(bound.rows[0].__pixels);
  }, 120000);
});
