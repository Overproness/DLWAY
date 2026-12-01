// Explaining a head on a text encoder, word by word (lib/ml/explain/words.ts and textHead.ts). The pure part is checked with a scorer written
// for the test; the whole path is checked with a real saved head, a real TF.js model in the stand-in worker, and a stand-in encoder that counts
// the words "good" and "bad", so every expected number can be worked out by hand.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import { denseNetwork, tfNodeWorkerFactory } from "../../helpers/tfNodeWorker";
import { serializeModelArtifact, type ModelEncoderRef } from "../../../lib/ml/modelArtifact";
import type { RuntimeFactory } from "../../../lib/ml/encoders";
import { explainWords, MAX_SHAP_WORDS, MAX_WORDS, shapReadings, shapWords, splitWords, strongestWords, withoutWord } from "../../../lib/ml/explain/words";

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

describe("splitting a text into words", () => {
  it("keeps punctuation with the word it touches and says where each word is", () => {
    const text = "Good, not bad!";
    const words = splitWords(text);
    expect(words.map((w) => w.word)).toEqual(["Good,", "not", "bad!"]);
    for (const w of words) expect(text.slice(w.start, w.end)).toBe(w.word);
  });

  it("leaves a word out and closes the gap", () => {
    const text = "a very good meal";
    expect(withoutWord(text, splitWords(text)[1])).toBe("a good meal");
    expect(withoutWord(text, splitWords(text)[0])).toBe("very good meal");
    expect(withoutWord(text, splitWords(text)[3])).toBe("a very good");
  });
});

describe("leave-one-out", () => {
  // A scorer that is a two-class head: the chance of "good" is a sigmoid of (good words − bad words) × 2.
  const classNames = ["bad", "good"];
  const score = async (texts: string[]) =>
    texts.map((t) => {
      const words = t.toLowerCase().split(/\W+/);
      const diff = words.filter((w) => w === "good").length - words.filter((w) => w === "bad").length;
      return [sigmoid(2 * diff)]; // a single sigmoid output: the chance of the second class
    });

  it("gives each word the change in the chance of the class when it is left out", async () => {
    const result = await explainWords({ text: "the soup was good and the bread was good but the tea was bad", classNames, score });
    expect(result.predicted).toBe("good");
    expect(result.positiveClass).toBe("good");
    expect(result.prediction).toBeCloseTo(sigmoid(2), 10);
    const goods = result.words.filter((w) => w.word === "good");
    const bad = result.words.find((w) => w.word === "bad")!;
    // Without either "good", two good-minus-bad is one less: the chance falls from sigmoid(2) to sigmoid(0).
    for (const g of goods) expect(g.effect).toBeCloseTo(sigmoid(2) - sigmoid(0), 10);
    // Without the "bad", it is two more: the chance rises, so the word pushed against the class.
    expect(bad.effect).toBeCloseTo(sigmoid(2) - sigmoid(4), 10);
    expect(bad.effect).toBeLessThan(0);
    // A word the head does not care about moves nothing.
    expect(result.words.find((w) => w.word === "soup")!.effect).toBeCloseTo(0, 10);
    expect(result.words).toHaveLength(14);
    expect(strongestWords(result, 3).map((w) => w.word)).toEqual(["good", "good", "bad"]);
  });

  it("explains the class asked for, and the other class's effects are the opposite", async () => {
    const text = "good good bad";
    const forGood = await explainWords({ text, classNames, score, positiveClass: "good" });
    const forBad = await explainWords({ text, classNames, score, positiveClass: "bad" });
    expect(forBad.positiveClass).toBe("bad");
    expect(forBad.prediction).toBeCloseTo(1 - forGood.prediction, 10);
    forGood.words.forEach((w, i) => expect(forBad.words[i].effect).toBeCloseTo(-w.effect, 10));
  });

  it("explains a head with one output per class the same way", async () => {
    const softmax = async (texts: string[]) => (await score(texts)).map(([p]) => [1 - p, p]);
    const a = await explainWords({ text: "good good bad", classNames, score });
    const b = await explainWords({ text: "good good bad", classNames, score: softmax });
    b.words.forEach((w, i) => expect(w.effect).toBeCloseTo(a.words[i].effect, 10));
  });

  it("reads each different text once, however often a word repeats", async () => {
    const calls: string[][] = [];
    await explainWords({ text: "very very good", classNames, score: async (texts) => (calls.push(texts), score(texts)) });
    expect(calls).toHaveLength(1);
    // "very very good" without either "very" is the same text: it is asked once. The whole text and three variants make three different texts.
    expect(calls[0]).toEqual(["very very good", "very good", "very very"]);
  });

  it("refuses what it cannot explain, with the reason", async () => {
    await expect(explainWords({ text: "good", classNames, score })).rejects.toThrow("at least two words");
    await expect(explainWords({ text: Array.from({ length: MAX_WORDS + 1 }, () => "word").join(" "), classNames, score })).rejects.toThrow(`up to ${MAX_WORDS}`);
    await expect(explainWords({ text: "good bad", classNames, score, positiveClass: "ugly" })).rejects.toThrow('no class "ugly"');
    await expect(explainWords({ text: "good bad", classNames, score: async () => [[0.5]] })).rejects.toThrow("answered 1 time(s) for 3");
    await expect(explainWords({ text: "good bad", classNames: ["a", "b", "c"], score })).rejects.toThrow("records 3 classes");
  });
});

describe("SHAP over words", () => {
  const classNames = ["bad", "good"];
  /** The chance of "good" is 0.1 for every "good" in the text, plus 0.4 only when both "not" and "bad" are there: an additive part and an interaction. */
  const additive = async (texts: string[]) =>
    texts.map((t) => {
      const words = t.split(" ").filter(Boolean);
      return [0.1 * words.filter((w) => w === "good").length + (words.includes("not") && words.includes("bad") ? 0.4 : 0)];
    });

  it("gives each word its share, which adds up to the answer less the empty text's, and splits what two words do together", async () => {
    const result = await shapWords({ text: "good soup , not bad , good", classNames, positiveClass: "good", score: additive });
    expect(result.method).toBe("kernel-shap");
    expect(result.base).toBeCloseTo(0, 10);
    expect(result.prediction).toBeCloseTo(0.6, 10);
    const effect = (word: string) => result.words.filter((w) => w.word === word).map((w) => w.effect);
    for (const value of effect("good")) expect(value).toBeCloseTo(0.1, 8);
    // "not" and "bad" only matter together: each gets half, where leaving one out would give each the whole 0.4.
    expect(effect("not")[0]).toBeCloseTo(0.2, 8);
    expect(effect("bad")[0]).toBeCloseTo(0.2, 8);
    expect(effect("soup")[0]).toBeCloseTo(0, 8);
    expect(result.words.reduce((sum, w) => sum + w.effect, 0)).toBeCloseTo(result.prediction - result.base!, 8);
  });

  it("reads each variant once, no more than it says, and the empty text among them", async () => {
    const read: string[] = [];
    await shapWords({ text: "a b c d e", classNames, score: async (texts) => (read.push(...texts), additive(texts)) });
    expect(new Set(read).size).toBe(read.length);
    expect(read).toContain("");
    expect(read).toHaveLength(shapReadings(5));
    expect(shapReadings(5)).toBe(32);
    expect(shapReadings(40)).toBe(2 * 40 + 512 + 2);
  });

  it("is an estimate that still adds up for a longer text, and takes only so many words", async () => {
    const text = Array.from({ length: 30 }, (_, i) => (i % 7 === 0 ? "good" : `w${i}`)).join(" ");
    const result = await shapWords({ text, classNames, positiveClass: "good", score: additive });
    expect(result.words.reduce((sum, w) => sum + w.effect, 0)).toBeCloseTo(result.prediction - result.base!, 6);
    expect(result.words[0].effect).toBeCloseTo(0.1, 2);
    await expect(shapWords({ text: Array.from({ length: MAX_SHAP_WORDS + 1 }, () => "word").join(" "), classNames, score: additive })).rejects.toThrow(`up to ${MAX_SHAP_WORDS}`);
  });
});

// ── The whole path: a saved head, its encoder, the head's own network ───────────────────────────

const ENCODER: ModelEncoderRef = { kind: "text", modelId: "test/word-counter", dtype: "q8", pooling: "mean", normalize: false, dimension: 3 };

/** An encoder that answers [number of "good", number of "bad", 0] for a text. */
const wordCounter: RuntimeFactory = async () => ({
  async run(inputs) {
    const rows = inputs as string[];
    const data = rows.flatMap((t) => {
      const words = t.toLowerCase().split(/\W+/);
      return [words.filter((w) => w === "good").length, words.filter((w) => w === "bad").length, 0];
    });
    return { data, dims: [rows.length, 3] };
  },
  async probe() {
    return "hello";
  },
});

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const browserModels = await import("../../../lib/ml/browserModels");
  const textHead = await import("../../../lib/ml/explain/textHead");
  const run = await import("../../../lib/ml/explain/run");
  return { projectStore, browserModels, textHead, run };
}

type Env = Awaited<ReturnType<typeof freshEnv>>;

describe("a project's head on a text encoder", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // Two outputs, "bad" then "good": the chance of "good" is a sigmoid of 2 × (good − bad), as in the pure tests.
  const build = () => denseNetwork(3, [{ kernel: [[-1, 1], [1, -1], [0, 0]], bias: [0, 0], activation: "softmax" }]);

  async function register(env: Env, encoder: ModelEncoderRef = ENCODER, extra: Record<string, unknown> = {}) {
    const artifact = await serializeModelArtifact(build(), { modelName: "review-head", kind: "model", modality: { input: encoder.kind, output: "classification" }, classNames: ["bad", "good"], encoder });
    const registered = await env.browserModels.registerBrowserModel("proj-1", artifact);
    if (extra && Object.keys(extra).length > 0) env.projectStore.upsertAsset({ ...registered!.asset, metadata: { ...registered!.asset.metadata, ...extra } }, "proj-1");
    return registered!.asset;
  }

  it("reads each text through the encoder and scores it with the head's own network", async () => {
    const e = await freshEnv();
    const asset = await register(e);
    const result = await e.textHead.explainTextOfModel({
      projectId: "proj-1",
      modelAssetId: asset.id,
      text: "the soup was good and the bread was good but the tea was bad",
      workerFactory: tfNodeWorkerFactory(build),
      runtimeFactory: wordCounter,
    });
    expect(result.predicted).toBe("good");
    expect(result.prediction).toBeCloseTo(sigmoid(2), 4);
    const bad = result.words.find((w) => w.word === "bad")!;
    expect(bad.effect).toBeCloseTo(sigmoid(2) - sigmoid(4), 4);
    for (const good of result.words.filter((w) => w.word === "good")) expect(good.effect).toBeCloseTo(sigmoid(2) - sigmoid(0), 4);
    e.projectStore.setActiveProjectId(null);
  });

  it("shares the answer between the words with SHAP, through the same encoder and head", async () => {
    const e = await freshEnv();
    const asset = await register(e);
    const result = await e.textHead.explainTextOfModel({ projectId: "proj-1", modelAssetId: asset.id, text: "good tea bad", method: "kernel-shap", positiveClass: "good", workerFactory: tfNodeWorkerFactory(build), runtimeFactory: wordCounter });
    expect(result.method).toBe("kernel-shap");
    expect(result.base).toBeCloseTo(0.5, 4);
    expect(result.words.reduce((sum, w) => sum + w.effect, 0)).toBeCloseTo(result.prediction - result.base!, 4);
    expect(result.words[0].effect).toBeGreaterThan(0.2);
    expect(result.words[2].effect).toBeLessThan(-0.2);
    e.projectStore.setActiveProjectId(null);
  });

  it("is told apart from other models: the model list offers it, and a table model is not one", async () => {
    const e = await freshEnv();
    const asset = await register(e, ENCODER, { targetColumn: "sentiment" });
    expect(e.textHead.textEncoderOf(asset)).toEqual(ENCODER);
    expect(e.textHead.textEncoderOf({ metadata: {} })).toBeNull();
    expect(e.textHead.textEncoderOf({ metadata: { encoder: { ...ENCODER, kind: "image" } } })).toBeNull();
    const listed = e.run.listExplainableModels("proj-1").find((m) => m.id === asset.id);
    expect(listed?.kind).toBe("text-head");
    expect(e.textHead.describeTextHead("proj-1", asset.id)).toMatchObject({ name: "review-head", classNames: ["bad", "good"], encoder: ENCODER });
    e.projectStore.setActiveProjectId(null);
  });

  it("says why it cannot explain a picture head", async () => {
    const e = await freshEnv();
    const asset = await register(e, { ...ENCODER, kind: "image" });
    await expect(e.textHead.explainTextOfModel({ projectId: "proj-1", modelAssetId: asset.id, text: "good bad", workerFactory: tfNodeWorkerFactory(build), runtimeFactory: wordCounter })).rejects.toThrow("not a head on a text encoder");
    e.projectStore.setActiveProjectId(null);
  });
});
