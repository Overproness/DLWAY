// "Why?" on a published page (M22 §3.6): SHAP over the fields against a typical row made of column summaries, words left out of a text, squares of a picture covered, and the page itself
// offering it only when the author turned it on.

import * as tf from "@tensorflow/tfjs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { buildBundle } from "../../lib/deploy/bundle/build";
import { buildClassicalBundle } from "../../lib/deploy/bundle/classical";
import { asMemoryFiles } from "../../lib/deploy/bundle/files";
import type { RuntimeFiles } from "../../lib/deploy/bundle/runtimeFiles";
import { modelCardMarkdown } from "../../lib/deploy/card";
import { defaultAppSpec } from "../../lib/deploy/app/defaults";
import { resolveClassicalSignature } from "../../lib/deploy/classical/signature";
import { decodeOutput } from "../../lib/deploy/runtime/decode";
import { canExplain, coveredCopies, explainAnswer, fieldReadings, MAX_WHY_WORDS, typicalValue, WHY_GRID } from "../../lib/deploy/runtime/explain";
import { memorySource } from "../../lib/deploy/runtime/files";
import type { LoadedModel, PredictInput } from "../../lib/deploy/runtime/loaded";
import { loadModel } from "../../lib/deploy/runtime/model";
import type { PixelBytes } from "../../lib/deploy/runtime/prep";
import { resolveSignature } from "../../lib/deploy/signature/resolve";
import type { ModelSignature } from "../../lib/deploy/signature/types";
import { singleFileHtml } from "../../lib/deploy/targets/singleFile";
import type { ColumnProfile } from "../../lib/dataHub/eda";
import type { ClassicalModelFile } from "../../lib/ml/classical/types";
import { runtimeFromDisk, trainedArtifact } from "./helpers";

const runtime: RuntimeFiles = { version: "test", files: [{ path: "runtime/dlway-runtime.js", bytes: new TextEncoder().encode("var DLWAY={};"), contentType: "text/javascript" }] };

const numeric = (header: string, median: number) => ({ header, kind: "numeric", numeric: { min: -5, max: 5, median } }) as unknown as ColumnProfile;
const categorical = (header: string, values: string[]) => ({ header, kind: "categorical", categorical: { topValues: values.map((value, i) => ({ value, count: 10 - i })) } }) as unknown as ColumnProfile;

const linear: ClassicalModelFile = {
  format: "dlway-classical-model", formatVersion: 1, algorithm: "linear_regression", task: "regression", name: "price", seed: 1, targetColumn: "price",
  encoding: { mode: "numeric", headers: ["a", "b", "c"] }, trainRows: 10, model: { intercept: 0.5, coefficients: [2, -1, 0] },
};

const tree: ClassicalModelFile = {
  format: "dlway-classical-model", formatVersion: 1, algorithm: "decision_tree_id3", task: "classification", name: "colour", seed: 1, targetColumn: "label", classes: ["no", "yes"],
  encoding: { mode: "mixed", headers: ["colour"], isNumeric: [false] }, trainRows: 6,
  model: { classes: ["no", "yes"], tree: { leaf: false, samples: 6, type: "categorical", featureIdx: 0, children: { blue: { leaf: true, prediction: "no", samples: 3, classCounts: { no: 3 } }, red: { leaf: true, prediction: "yes", samples: 3, classCounts: { yes: 3 } } } } },
};

async function page(file: ClassicalModelFile, profile: ColumnProfile[]) {
  const { signature } = resolveClassicalSignature(file, profile, undefined);
  const bundle = await buildClassicalBundle({ file, signature, runtime });
  return { signature, bundle, model: await loadModel({ source: memorySource(asMemoryFiles(bundle.files)) }) };
}

describe("the typical row", () => {
  it("is each column's median or most common value, never a row", async () => {
    const { signature } = await page(tree, [categorical("colour", ["red", "blue"])]);
    const field = signature.input.kind === "tabular" ? signature.input.fields[0] : null;
    // The form still starts at the first choice; "Why?" compares with the most common one.
    expect(field).toMatchObject({ default: "blue", typical: "red" });
    expect(typicalValue(field!)).toBe("red");
    expect(typicalValue({ name: "x", label: "x", type: "number", required: true, default: 3.5 })).toBe(3.5);
    expect(typicalValue({ name: "x", label: "x", type: "number", required: true, min: 2, max: 4 })).toBe(3);
    expect(typicalValue({ name: "x", label: "x", type: "number", required: true })).toBeUndefined();
  });

  it("is written on the model card when the page explains, and not otherwise", async () => {
    const { bundle, signature } = await page(linear, [numeric("a", 0.25), numeric("b", -0.5), numeric("c", 1)]);
    const app = defaultAppSpec(signature, "price");
    expect(modelCardMarkdown(bundle.manifest, app)).not.toContain("## Explanations");
    const card = modelCardMarkdown(bundle.manifest, { ...app, explain: true });
    expect(card).toContain("## Explanations");
    expect(card).toContain("A = 0.25 (median); B = -0.5 (median); C = 1 (median)");
  });
});

describe("explaining a table's answer", () => {
  it("shares a linear model's answer exactly as its weights say, against the typical row", async () => {
    const { model } = await page(linear, [numeric("a", 0.25), numeric("b", -0.5), numeric("c", 1)]);
    const why = await explainAnswer(model, { a: 3, b: 2, c: 4 });
    if (why.kind !== "fields") throw new Error("expected fields");
    // For a linear model each field's SHAP value is its weight times how far it is from typical.
    expect(why.items.map((i) => i.name)).toEqual(["a", "b", "c"]);
    expect(why.items[0].effect).toBeCloseTo(2 * (3 - 0.25), 8);
    expect(why.items[1].effect).toBeCloseTo(-1 * (2 - -0.5), 8);
    expect(why.items[2].effect).toBeCloseTo(0, 8);
    expect(why.value).toBeCloseTo(0.5 + 2 * 3 - 2, 8);
    expect(why.value - why.typical).toBeCloseTo(why.items.reduce((s, i) => s + i.effect, 0), 8);
    expect(why).toMatchObject({ exact: true, readings: fieldReadings(3) });
  });

  it("leaves out a field with no typical value, and says which", async () => {
    const { model } = await page(linear, [numeric("a", 0.25), numeric("c", 1)]);
    const why = await explainAnswer(model, { a: 3, b: 2, c: 4 });
    if (why.kind !== "fields") throw new Error("expected fields");
    expect(why.items.map((i) => i.name)).toEqual(["a", "c"]);
    expect(why.leftOut).toEqual(["B"]);
  });

  it("explains the class the page showed, and says what was entered", async () => {
    const { model } = await page(tree, [categorical("colour", ["red", "blue"])]);
    const why = await explainAnswer(model, { colour: "blue" }, { label: "no" });
    if (why.kind !== "fields") throw new Error("expected fields");
    expect(why).toMatchObject({ about: "no", value: 1, typical: 0 });
    expect(why.items[0]).toMatchObject({ entered: "blue", effect: 1 });
  });

  it("stops when asked", async () => {
    const { model } = await page(linear, [numeric("a", 0), numeric("b", 0), numeric("c", 0)]);
    const stop = new AbortController();
    await expect(explainAnswer(model, { a: 1, b: 1, c: 1 }, { signal: stop.signal, onProgress: () => stop.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });
});

const textSignature: ModelSignature = { version: 1, input: { kind: "text", maxLength: 100, tokenizer: { scheme: "hashing-v1", vocabSize: 100 } }, outputs: [{ kind: "binary", name: "mood", labels: ["bad", "good"], threshold: 0.5 }] };
const stub = (signature: ModelSignature, score: (input: PredictInput) => number): Pick<LoadedModel, "signature" | "predict"> => ({
  signature,
  predict: async (input) => ({ [signature.outputs[0].name]: decodeOutput(signature.outputs[0], [score(input)]) }),
});

describe("explaining a text and a picture", () => {
  it("leaves each word out in turn", async () => {
    const model = stub(textSignature, (text) => 0.2 + 0.3 * String(text).split(" ").filter((w) => w === "good").length);
    const why = await explainAnswer(model, "a good   meal and good company");
    if (why.kind !== "words") throw new Error("expected words");
    expect(why).toMatchObject({ about: "good", readings: 7 });
    expect(why.words.map((w) => w.word)).toEqual(["a", "good", "meal", "and", "good", "company"]);
    expect(why.words[1].effect).toBeCloseTo(0.3, 10);
    expect(why.words[2].effect).toBeCloseTo(0, 10);
    await expect(explainAnswer(model, "good")).rejects.toThrow("two words");
    await expect(explainAnswer(model, Array.from({ length: MAX_WHY_WORDS + 1 }, () => "w").join(" "))).rejects.toThrow(`up to ${MAX_WHY_WORDS}`);
  });

  it("covers each square of a picture in turn, and marks the ones the answer depends on", async () => {
    // A 12 × 12 picture, white in its top-left quarter; the model answers by how bright that quarter is.
    const data = new Uint8ClampedArray(12 * 12 * 4);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) data.set(y < 6 && x < 6 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * 12 + x) * 4);
    const picture = { width: 12, height: 12, data };
    const brightness = (input: PredictInput) => {
      const p = input as unknown as PixelBytes;
      let sum = 0;
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) sum += p.data[(y * p.width + x) * 4];
      return sum / (36 * 255);
    };
    const signature: ModelSignature = { version: 1, input: { kind: "image", height: 12, width: 12, channels: 3, fit: "stretch", scale: "0..1" }, outputs: [{ kind: "binary", name: "light", labels: ["dark", "light"], threshold: 0.5 }] };
    const original = Uint8ClampedArray.from(data);
    const why = await explainAnswer(stub(signature, brightness), picture as unknown as PredictInput);
    if (why.kind !== "picture") throw new Error("expected a picture");
    expect(why.grid).toBe(WHY_GRID);
    expect(why.effects).toHaveLength(WHY_GRID * WHY_GRID);
    why.effects.forEach((effect, i) => {
      const inside = Math.floor(i / WHY_GRID) < 3 && i % WHY_GRID < 3;
      if (inside) expect(effect).toBeGreaterThan(0.05);
      else expect(effect).toBeCloseTo(0, 10);
    });
    expect(data).toEqual(original); // the visitor's picture is not changed
    expect([...coveredCopies(picture, 2)]).toHaveLength(4);
  });

  it("covers larger squares when the small ones change nothing at all", async () => {
    const data = new Uint8ClampedArray(12 * 12 * 4);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) data.set(y < 6 && x < 6 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * 12 + x) * 4);
    // Certain (exactly 1) while more than a third of the bright quarter shows, so no small square can move it.
    const stubborn = (input: PredictInput) => {
      const p = input as unknown as PixelBytes;
      let white = 0;
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) if (p.data[(y * p.width + x) * 4] > 200) white++;
      return white > 12 ? 1 : 0;
    };
    const signature: ModelSignature = { version: 1, input: { kind: "image", height: 12, width: 12, channels: 3, fit: "stretch", scale: "0..1" }, outputs: [{ kind: "binary", name: "light", labels: ["dark", "light"], threshold: 0.5 }] };
    const why = await explainAnswer(stub(signature, stubborn), { width: 12, height: 12, data } as unknown as PredictInput);
    if (why.kind !== "picture") throw new Error("expected a picture");
    expect(why.grid).toBe(2);
    expect(why.effects[0]).toBe(1);
    expect(why.effects.slice(1)).toEqual([0, 0, 0]);
    expect(why.readings).toBe(1 + 36 + 9 + 4);
  });

  it("marks what a certain model's confidence rests on when covering barely changes its chance", async () => {
    const data = new Uint8ClampedArray(12 * 12 * 4);
    for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) data.set(y < 6 && x < 6 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * 12 + x) * 4);
    const picture = { width: 12, height: 12, data };
    // Sure enough that covering a square of the bright quarter moves the chance by less than half a point.
    const sure = (input: PredictInput) => {
      const p = input as unknown as PixelBytes;
      let sum = 0;
      for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) sum += p.data[(y * p.width + x) * 4];
      return 1 / (1 + Math.exp(-(sum / (36 * 255)) * 12 + 2));
    };
    const signature: ModelSignature = { version: 1, input: { kind: "image", height: 12, width: 12, channels: 3, fit: "stretch", scale: "0..1" }, outputs: [{ kind: "binary", name: "light", labels: ["dark", "light"], threshold: 0.5 }] };
    const why = await explainAnswer(stub(signature, sure), picture as unknown as PredictInput);
    if (why.kind !== "picture") throw new Error("expected a picture");
    expect(why.scale).toBe("odds");
    why.effects.forEach((effect, i) => {
      const inside = Math.floor(i / WHY_GRID) < 3 && i % WHY_GRID < 3;
      if (inside) expect(effect).toBeGreaterThan(0.1);
      else expect(effect).toBeCloseTo(0, 10);
    });
  });

  it("says which kinds of model it explains", () => {
    expect(canExplain(textSignature)).toBe(true);
    expect(canExplain({ version: 1, input: { kind: "tensor", shape: [2], dtype: "float32" }, outputs: textSignature.outputs })).toBe(false);
    expect(canExplain({ ...textSignature, outputs: [{ kind: "text", name: "t" }] })).toBe(false);
    // A table whose columns were never profiled has nothing to compare with; one known field is enough.
    const bare = { name: "x", label: "x", type: "number" as const, required: true };
    expect(canExplain({ ...textSignature, input: { kind: "tabular", fields: [bare] } })).toBe(false);
    expect(canExplain({ ...textSignature, input: { kind: "tabular", fields: [bare, { ...bare, name: "y", default: 1 }] } })).toBe(true);
  });
});

describe("the page", () => {
  async function open(app: Record<string, unknown>) {
    const artifact = await trainedArtifact("binary");
    const { signature } = resolveSignature({ artifact, corrections: { fields: { x: { min: 0, max: 1, default: 0.5 }, y: { min: 0, max: 1, default: 0.5 } } } });
    const bundle = await buildBundle({ artifact, signature, app, runtime: await runtimeFromDisk() }, tf);
    const dom = new JSDOM(singleFileHtml(bundle.name, bundle.files), {
      runScripts: "dangerously",
      beforeParse(window) {
        Object.assign(window, { tf, JSON, Array, ArrayBuffer, Uint8Array, Float32Array, Int32Array, TextEncoder, TextDecoder, AbortController, DOMException });
      },
    });
    for (let i = 0; i < 500 && !(dom.window as unknown as { dlwayApp?: unknown }).dlwayApp; i++) await new Promise((r) => setTimeout(r, 10));
    return dom.window.document;
  }
  const settle = async (done: () => boolean) => {
    for (let i = 0; i < 800 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it("offers Why? under an answer only when the author turned it on, and draws the explanation when pressed", async () => {
    const off = await open({});
    off.querySelector<HTMLButtonElement>("[data-action=run]")!.click();
    await settle(() => !!off.querySelector(".result"));
    expect(off.querySelector("[data-why]")).toBeNull();

    const on = await open({ explain: true });
    expect(on.querySelector("[data-why]")).toBeNull(); // nothing before there is an answer
    const x = on.querySelector<HTMLInputElement>("[data-field=x]")!;
    x.value = "0.9";
    on.querySelector<HTMLButtonElement>("[data-action=run]")!.click();
    await settle(() => !!on.querySelector("[data-action=why]"));
    on.querySelector<HTMLButtonElement>("[data-action=why]")!.click();
    await settle(() => !!on.querySelector(".why-view, [data-why] .error"));
    expect(on.querySelector("[data-why] .error")?.textContent ?? "").toBe("");
    const view = on.querySelector(".why-view")!;
    expect(view.textContent).toMatch(/About the chance of /);
    expect(view.textContent).toMatch(/x: 0\.9/i);
    expect(view.textContent).toMatch(/y: 0\.5/i);
    expect(view.textContent).toMatch(/Worked out on your device from 4 runs/);
    expect(view.querySelectorAll("ul.effects li")).toHaveLength(2);
  });
});
