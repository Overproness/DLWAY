// The runtime carries its own copies of decoding, tokenising and encoder pooling, because the file that ships cannot import the
// app. Each copy is held here to the Studio's own code on the same inputs, so neither can drift without a test saying so.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import * as tf from "@tensorflow/tfjs";
import { poolTokens as studioPoolTokens } from "@/lib/ml/encoders";
import { decodeClassification } from "@/lib/ml/predictions";
import { TRANSFORMERS_URL } from "@/lib/deploy/pins";
import { decodeOutput, softmax } from "@/lib/deploy/runtime/decode";
import { ENCODER_LIBRARY_URL, fieldNumber, outOfRange, poolTokens, tabularRow, tokenize } from "@/lib/deploy/runtime/prep";
import { memorySource } from "@/lib/deploy/runtime/files";
import { loadModel } from "@/lib/deploy/runtime/model";
import { resolveSignature } from "@/lib/deploy/signature/resolve";
import type { SignatureField, SignatureOutput } from "@/lib/deploy/signature/types";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { buildBundle } from "@/lib/deploy/bundle/build";
import { runtimeDir, runtimeFromDisk, trainedArtifact } from "./helpers";
// A plain .mjs build script, imported for its own functions.
import { runtimeIsCurrent, runtimeSourceHash } from "../../scripts/build-deploy-runtime.mjs";

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("decoding", () => {
  const classes: SignatureOutput = { kind: "classes", name: "p", labels: ["a", "b", "c"], form: "softmax", topK: 5 };

  it("reads a softmax row as classes, most likely first", () => {
    const result = decodeOutput(classes, [0.1, 0.7, 0.2]);
    expect(result.kind === "classes" && result.top.map((t) => [t.label, t.score])).toEqual([["b", 0.7], ["c", 0.2], ["a", 0.1]]);
    expect(result.kind === "classes" && result.label).toBe("b");
  });

  it("reads one sigmoid unit as the probability of the second label, as Evaluate does", () => {
    for (const p of [0.01, 0.25, 0.5, 0.5001, 0.99]) {
      const result = decodeOutput({ kind: "binary", name: "p", labels: ["no", "yes"], threshold: 0.5 }, [p]);
      const evaluate = decodeClassification([p], ["no", "yes"]);
      expect(result.kind === "binary" && result.label).toBe(evaluate.label);
      expect(result.kind === "binary" && near(result.confidence, evaluate.confidence)).toBe(true);
      expect(result.kind === "binary" && result.probability).toBe(p);
    }
  });

  it("reads one unit under a classes output as binary, with the labels it has or class_0, class_1", () => {
    expect(decodeOutput(classes, [0.8])).toMatchObject({ kind: "binary", label: "b", probability: 0.8, scores: { a: expect.closeTo(0.2, 6), b: 0.8 } });
    expect(decodeOutput({ ...classes, labels: [] }, [0.8])).toMatchObject({ kind: "binary", label: "class_1" });
  });

  it("makes logits into probabilities, and falls back to class_0… when the labels do not fit the row", () => {
    const logits = decodeOutput({ ...classes, form: "logits" }, [1, 2, 3]);
    expect(logits.kind === "classes" && Object.values(logits.scores).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(logits.kind === "classes" && logits.label).toBe("c");
    expect(softmax([1, 1])).toEqual([0.5, 0.5]);
    const mismatched = decodeOutput(classes, [0.5, 0.5]);
    expect(mismatched.kind === "classes" && Object.keys(mismatched.scores)).toEqual(["class_0", "class_1"]);
  });

  it("lists only the top K classes, but scores every one", () => {
    const labels = Array.from({ length: 8 }, (_, i) => `c${i}`);
    const result = decodeOutput({ kind: "classes", name: "p", labels, form: "softmax", topK: 3 }, [0.3, 0.2, 0.15, 0.1, 0.1, 0.05, 0.05, 0.05]);
    expect(result.kind === "classes" && result.top).toHaveLength(3);
    expect(result.kind === "classes" && Object.keys(result.scores)).toHaveLength(8);
  });

  it("reads a number, and passes anything else through as raw values", () => {
    expect(decodeOutput({ kind: "number", name: "price", decimals: 2 }, [12.5])).toEqual({ kind: "number", name: "price", value: 12.5 });
    expect(decodeOutput({ kind: "tensor", name: "t" }, [1, 2, 3])).toEqual({ kind: "tensor", name: "t", values: [1, 2, 3] });
  });
});

describe("tokenising", () => {
  // The hashing-v1 scheme is fixed: a model trained on its ids is deployed years later, so these ids may never change. Each is a word's hash,
  // times 31 for every letter, folded into the vocabulary (id 0 is padding).
  it.each([
    ["hello world", 6, 10000, [2240, 136, 0, 0, 0, 0]],
    ["The quick brown fox, 42 times!", 8, 500, [32, 329, 103, 287, 166, 158, 0, 0]],
    ["", 3, 2, [0, 0, 0]],
    ["ünïcödé wörds only", 4, 10000, [111, 100, 101, 120]],
    ["a a a a", 3, 10, [8, 8, 8]],
  ])("gives the ids it always has for %j", (text, length, vocab, ids) => {
    expect(tokenize(text, length, vocab)).toEqual(ids);
  });

  it("cuts a long text to the length and pads a short one with zeros", () => {
    expect(tokenize("a ".repeat(200), 16, 10000)).toHaveLength(16);
    expect(tokenize("a", 3, 10000).slice(1)).toEqual([0, 0]);
  });
});

describe("encoder pooling", () => {
  const data = Float32Array.from({ length: 2 * 3 * 4 }, (_, i) => Math.sin(i + 1));
  it.each([
    ["mean", false],
    ["mean", true],
    ["cls", false],
    ["cls", true],
  ] as const)("matches the Studio's for %s pooling, normalize %s", (pooling, normalize) => {
    const mine = poolTokens(data, [2, 3, 4], pooling, normalize);
    const studio = studioPoolTokens(data, [2, 3, 4], pooling, normalize).data;
    expect(Array.from(mine)).toEqual(Array.from(studio));
  });

  it("passes through vectors that are already pooled, and refuses other shapes", () => {
    const pooled = Float32Array.from([3, 4, 6, 8]);
    expect(Array.from(poolTokens(pooled, [2, 2], "mean", true))).toEqual(Array.from(studioPoolTokens(pooled, [2, 2], "mean", true).data));
    expect(() => poolTokens(pooled, [4], "mean", false)).toThrow(/expected \[inputs, tokens, size\]/);
  });

  it("is loaded from the same pinned transformers.js address as the exported pages", () => {
    expect(ENCODER_LIBRARY_URL).toBe(TRANSFORMERS_URL);
  });
});

describe("what a person types", () => {
  const field = (extra: Partial<SignatureField> = {}): SignatureField => ({ name: "age", label: "Age", type: "number", required: true, ...extra });

  it("uses the field's starting value for a blank, and asks for one when there is none: never a hidden 0", () => {
    expect(fieldNumber(field({ default: 40 }), undefined)).toBe(40);
    expect(fieldNumber(field({ default: 40 }), "")).toBe(40);
    expect(() => fieldNumber(field(), undefined)).toThrow("Enter a value for Age.");
    expect(() => fieldNumber(field(), null)).toThrow("Enter a value for Age.");
  });

  it("reads numbers, numeric text and booleans, and says what it cannot read", () => {
    expect(fieldNumber(field(), 3)).toBe(3);
    expect(fieldNumber(field(), " 2.5 ")).toBe(2.5);
    expect(fieldNumber(field(), true)).toBe(1);
    expect(fieldNumber(field(), false)).toBe(0);
    expect(fieldNumber(field(), 0)).toBe(0);
    expect(() => fieldNumber(field(), "abc")).toThrow('Age must be a number, not "abc".');
    expect(() => fieldNumber(field(), Number.POSITIVE_INFINITY)).toThrow("Age must be a number");
  });

  it("orders a row by the model's fields, whatever order the values were given in", () => {
    const fields = [field({ name: "a", label: "A" }), field({ name: "b", label: "B" })];
    expect(tabularRow(fields, { b: 2, a: 1 })).toEqual([1, 2]);
  });

  it("names the values outside what the model was trained on, and leaves blanks alone", () => {
    const fields = [field({ name: "a", label: "A", min: 0, max: 10 }), field({ name: "b", label: "B", min: 0, max: 1 }), field({ name: "c", label: "C" })];
    const outside = outOfRange(fields, { a: 11, b: "", c: 5000 });
    expect(outside.map((o) => [o.field.name, o.value])).toEqual([["a", 11]]);
  });
});

describe("a model asked with the starting values from its signature", () => {
  it("answers when a person gives nothing, because each field starts at the median of the training data", async () => {
    const artifact = await trainedArtifact("binary");
    const { signature } = resolveSignature({
      artifact,
      profile: ["x", "y"].map((header) => ({ header, kind: "numeric" as const, count: 9, missing: 0, distinct: 9, numeric: { min: 0, max: 1, mean: 0.5, median: 0.5, std: 0.3, histogram: [] } })),
    });
    const bundle = await buildBundle({ artifact, signature, runtime: await runtimeFromDisk() }, tf);
    const model = await loadModel({ tf, source: memorySource(asMemoryFiles(bundle.files)) });
    expect(await model.predictRaw({})).toEqual(await model.predictRaw({ x: 0.5, y: 0.5 }));
    expect((await model.runTests()).failures).toEqual([]);
  });
});

describe("the committed build of the runtime", () => {
  it("was made from the source as it is now (if this fails, run: node scripts/build-deploy-runtime.mjs)", async () => {
    expect(await runtimeIsCurrent()).toBe(true);
  });

  it("is named by a hash of its source, and lists the hash of the file it holds", async () => {
    const latest = JSON.parse(await readFile(join(runtimeDir, "latest.json"), "utf8"));
    expect(latest.sourceHash).toBe(await runtimeSourceHash());
    expect(latest.version).toBe(latest.sourceHash.slice(0, 12));
    // The script every page loads, the same code as a module, and the widget: each listed with the hash of the file as it is on disk.
    expect(latest.files.map((f: { path: string }) => f.path)).toEqual(["dlway-runtime.js", "dlway-runtime.mjs", "dlway-widget.js"]);
    for (const file of latest.files as { path: string; size: number; hash: string }[]) {
      const bytes = await readFile(join(runtimeDir, latest.version, file.path));
      expect(file).toEqual({ path: file.path, size: bytes.length, hash: "sha256-" + createHash("sha256").update(bytes).digest("hex") });
    }
  });

  it("can sit inside a page's script element, and puts DLWAY on the page when a browser runs it as a script", async () => {
    const latest = JSON.parse(await readFile(join(runtimeDir, "latest.json"), "utf8"));
    const script = await readFile(join(runtimeDir, latest.version, "dlway-runtime.js"), "utf8");
    expect(script.toLowerCase()).not.toContain("</script");
    const dom = new JSDOM(`<!DOCTYPE html><body><script>${script}</script></body>`, { runScripts: "dangerously" });
    const api = (dom.window as unknown as { DLWAY: Record<string, unknown> }).DLWAY;
    expect(Object.keys(api).sort()).toEqual(["bytesFromBase64", "decodeOutput", "fetchSource", "load", "loadModel", "measureBackends", "memorySource", "mountApp", "readManifest"]);
    expect(api.load).toBeTypeOf("function");
  });
});
