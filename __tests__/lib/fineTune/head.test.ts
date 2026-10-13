// Tuning a head on an encoder's vectors: what the plan says before a run, and a run for real, with a stand-in encoder whose vectors
// separate the classes and TensorFlow.js training the head on the CPU.

import { afterEach, describe, expect, it } from "vitest";
import { planHeadTune, type HeadPlanInput } from "../../../lib/fineTune/head/plan";
import { encoderSupport, type EncoderSupport } from "../../../lib/fineTune/head/encoderSupport";
import { defaultHeadSettings, type HeadSettings } from "../../../lib/fineTune/head/defaults";
import { suggestColumns } from "../../../lib/fineTune/head/columns";
import { runHeadTune, type HeadPhase } from "../../../lib/fineTune/head/run";
import { buildHeadScript } from "../../../lib/fineTune/head/script";
import { clearEncoderCaches, type EncoderRuntime, type EncoderSpec, type RuntimeFactory } from "../../../lib/ml/encoders";
import { deserializeModelArtifact } from "../../../lib/ml/modelArtifact";
import { tf, tfScriptWorkerFactory } from "../../helpers/tfNodeWorker";

afterEach(() => clearEncoderCaches());

// ── The plan ────────────────────────────────────────────────────────────────

const usableSupport: EncoderSupport = encoderSupport({ pipelineTag: "feature-extraction", tags: [], gated: false, files: [{ name: "config.json", size: 1 }, { name: "tokenizer.json", size: 1 }, { name: "onnx/model_quantized.onnx", size: 23_000_000 }] });
const sentences = (n: number, label: string, word: string) => Array.from({ length: n }, (_, i) => ({ text: `${word} thing number ${i}`, label }));
const dataset = (rows: { text: unknown; label: unknown; split?: string }[], headers = ["text", "label"]) => ({ name: "reviews", headers: rows.some((r) => r.split !== undefined) ? [...headers, "split"] : headers, records: rows.map((r) => ({ text: r.text, label: r.label, ...(r.split !== undefined ? { split: r.split } : {}) })) });
const plan = (extra: Partial<HeadPlanInput> = {}) =>
  planHeadTune({ encoder: { modelId: "Xenova/all-MiniLM-L6-v2", support: usableSupport }, dataset: dataset([...sentences(30, "good", "great"), ...sentences(30, "bad", "awful")]), inputColumn: "text", labelColumn: "label", ...extra });
const ids = (p: ReturnType<typeof plan>) => p.findings.map((f) => f.id);
const blocking = (p: ReturnType<typeof plan>) => p.findings.filter((f) => f.severity === "blocking").map((f) => f.id);

describe("planHeadTune", () => {
  it("is ready for a usable encoder and labelled text, with the classes sorted and the rows split from every class", () => {
    const p = plan();
    expect(p.ready).toBe(true);
    expect(p.classNames).toEqual(["bad", "good"]);
    expect(p.rows!.split).toBe("held-out");
    expect(p.rows!.train.length + p.rows!.val.length).toBe(60);
    expect(new Set(p.rows!.val.map((r) => r.label))).toEqual(new Set(["bad", "good"]));
    expect(p.rows!.train[0]).toEqual({ input: expect.any(String), label: expect.any(String) });
    expect(p.rowsToEmbed).toBe(60);
    expect(p.findings.find((f) => f.id === "split")!.message).toContain("held out at random from every class");
  });

  it("holds the same rows out every time", () => {
    expect(plan().rows!.val).toEqual(plan().rows!.val);
  });

  it("says what is missing, one thing at a time, before anything else", () => {
    expect(blocking(planHeadTune({ encoder: null, dataset: null, inputColumn: null, labelColumn: null }))).toEqual(["no-encoder"]);
    expect(blocking(plan({ encoder: { modelId: "x/y", support: undefined } }))).toEqual(["reading-encoder"]);
    expect(blocking(plan({ dataset: null }))).toEqual(["no-dataset"]);
    expect(blocking(plan({ inputColumn: null }))).toEqual(["no-input-column"]);
    expect(blocking(plan({ labelColumn: "nope" }))).toEqual(["no-label-column"]);
    expect(blocking(plan({ labelColumn: "text" }))).toEqual(["same-column"]);
  });

  it("refuses an encoder that cannot run here, with the reason, and one the Hub could not describe", () => {
    const unusable = encoderSupport({ pipelineTag: "text-classification", tags: [], gated: false, files: [] });
    const p = plan({ encoder: { modelId: "x/classifier", support: unusable } });
    expect(blocking(p)).toContain("encoder-unusable");
    expect(p.findings.find((f) => f.id === "encoder-unusable")!.message).toContain("embedding model");
    expect(blocking(plan({ encoder: { modelId: "x/y", support: null } }))).toContain("encoder-unknown");
  });

  it("explains that a picture encoder needs a dataset of pictures, when it is given a table of text", () => {
    const image = encoderSupport({ pipelineTag: "image-feature-extraction", tags: [], gated: false, files: [{ name: "config.json", size: 1 }, { name: "preprocessor_config.json", size: 1 }, { name: "onnx/model_quantized.onnx", size: 1 }] });
    expect(plan({ encoder: { modelId: "Xenova/dinov2-small", support: image } }).findings.find((f) => f.id === "no-pictures")!.message).toContain("dataset of pictures");
  });

  it("counts the rows it leaves out, by why, before the run", () => {
    const rows = [...sentences(20, "a", "one"), ...sentences(20, "b", "two"), { text: "", label: "a" }, { text: "   ", label: "b" }, { text: null, label: "a" }, { text: "text without a label", label: "" }, { text: "another", label: null }];
    const p = plan({ dataset: dataset(rows) });
    expect(p.ready).toBe(true);
    expect(p.rows).toMatchObject({ droppedBlankInput: 3, droppedBlankLabel: 2 });
    expect(p.findings.find((f) => f.id === "dropped-blank-input")!.message).toContain("3 rows have no text");
    expect(p.findings.find((f) => f.id === "dropped-blank-label")!.message).toContain("2 rows have no label");
    expect(p.rowsToEmbed).toBe(40);
  });

  it("follows the data's own train / val column when it has one", () => {
    const rows = [...sentences(10, "a", "x").map((r) => ({ ...r, split: "train" })), ...sentences(10, "b", "y").map((r) => ({ ...r, split: "train" })), ...sentences(3, "a", "p").map((r) => ({ ...r, split: "val" })), ...sentences(3, "b", "q").map((r) => ({ ...r, split: "val" })), { text: "held back", label: "a", split: "test" }];
    const p = plan({ dataset: dataset(rows) });
    expect(p.rows).toMatchObject({ split: "given", leftOut: 1 });
    expect(p.rows!.train).toHaveLength(20);
    expect(p.rows!.val).toHaveLength(6);
    expect(ids(p)).toContain("left-out");
  });

  it("needs two classes, and refuses a column with too many values to be one", () => {
    expect(blocking(plan({ dataset: dataset(sentences(30, "only", "same")) }))).toEqual(["few-classes"]);
    expect(plan({ dataset: dataset(sentences(30, "only", "same")) }).findings[0].message).toContain("“only”");
    const many = Array.from({ length: 250 }, (_, i) => ({ text: `row ${i}`, label: `id-${i}` }));
    expect(blocking(plan({ dataset: dataset(many) }))).toEqual(["many-classes"]);
  });

  it("refuses more rows than the browser embeds, and says the limit", () => {
    const p = plan({ dataset: { name: "big", headers: ["text", "label"], records: Array.from({ length: 20_001 }, (_, i) => ({ text: `t${i}`, label: i % 2 ? "a" : "b" })) } });
    expect(blocking(p)).toEqual(["too-many-rows"]);
    expect(p.findings[0].message).toContain("20,000");
  });

  it("warns about what makes a poor classifier: few rows, a class with one row, uneven classes, long texts, no validation", () => {
    const few = plan({ dataset: dataset([...sentences(8, "a", "x"), ...sentences(8, "b", "y"), { text: "lonely", label: "c" }]) });
    expect(ids(few)).toEqual(expect.arrayContaining(["few-rows", "thin-classes"]));
    const uneven = plan({ dataset: dataset([...sentences(100, "a", "x"), ...sentences(5, "b", "y")]) });
    expect(ids(uneven)).toContain("imbalance");
    const long = plan({ dataset: dataset([{ text: "word ".repeat(400), label: "a" }, ...sentences(20, "a", "x"), ...sentences(20, "b", "y")]) });
    expect(long.findings.find((f) => f.id === "long-text")!.message).toContain("1 text is longer than 1,500 characters");
    const none = plan({ valFraction: 0 });
    expect(ids(none)).toContain("no-validation");
    expect(none.ready).toBe(true);
  });

  it("estimates the time from the rate measured on this device, and gives none before there is a rate", () => {
    expect(plan().estimateSeconds).toBeNull();
    expect(plan({ rowsPerSecond: 20 }).estimateSeconds).toBe(3);
  });
});

// ── A run ───────────────────────────────────────────────────────────────────

const SPEC: EncoderSpec = { kind: "text", modelId: "test/fake-encoder", dtype: "q8", pooling: "mean", normalize: true };

/** Four numbers per text: a strong sign for each of "good" and "bad", and a little noise from the letters, so the classes separate
 *  but no two vectors are the same. */
function fakeEncoder(options: { fail?: string; delay?: () => void } = {}): RuntimeFactory {
  const vectorOf = (text: string): number[] => {
    const sum = [...text].reduce((total, ch) => total + ch.charCodeAt(0), 0);
    const raw = [/great|good|love/.test(text) ? 1 : 0, /awful|bad|hate/.test(text) ? 1 : 0, /okay|fine/.test(text) ? 1 : 0, 0].map((v, i) => v + ((sum * (i + 3)) % 17) / 170);
    const length = Math.hypot(...raw);
    return raw.map((v) => v / length);
  };
  return async () => {
    if (options.fail) throw new Error(options.fail);
    const runtime: EncoderRuntime = {
      async run(inputs) {
        options.delay?.();
        return { data: inputs.flatMap((input) => vectorOf(String(input))), dims: [inputs.length, 4] };
      },
      probe: async () => "probe",
    };
    return runtime;
  };
}

function rowsFor(classes: [string, string][], each: number) {
  const train: { input: string; label: string }[] = [];
  const val: { input: string; label: string }[] = [];
  for (const [label, word] of classes) {
    for (let i = 0; i < each; i++) (i % 5 === 0 ? val : train).push({ input: `${word} item ${i} ${label}`, label });
  }
  return { train, val };
}

const quick = (extra: Partial<HeadSettings> = {}): HeadSettings => ({ ...defaultHeadSettings(), epochs: 30, ...extra });

describe("runHeadTune", () => {
  it("tunes a head that beats the most common class, and keeps a model that names its encoder and its classes", async () => {
    const saved: Parameters<typeof tfScriptWorkerFactory>[0] = [];
    const phases: HeadPhase["phase"][] = [];
    const epochs: number[] = [];
    let base: unknown = null;
    const outcome = await runHeadTune({
      spec: SPEC,
      rows: rowsFor([["good", "great"], ["bad", "awful"]], 40),
      classNames: ["bad", "good"],
      settings: quick(),
      outputName: "review-head",
      runtimeFactory: fakeEncoder(),
      workerFactory: tfScriptWorkerFactory(saved),
      onPhase: (p) => phases.push(p.phase),
      onEpoch: (p) => epochs.push(p.epoch),
      onBase: (b) => (base = b),
    });

    expect(outcome.error).toBeNull();
    expect(outcome.stopped).toBe(false);
    // The three phases, in order, each seen.
    expect([...new Set(phases)]).toEqual(["loading", "reading", "training"]);
    expect(epochs.length).toBeGreaterThan(2);
    // It learned the task: far better than guessing the commonest class (half the rows).
    expect(outcome.result!.base!.accuracy).toBeCloseTo(0.5, 1);
    expect(outcome.result!.tuned!.accuracy).toBeGreaterThanOrEqual(0.95);
    expect(outcome.result!.tuned!.loss).toBeLessThan(outcome.result!.base!.loss);
    expect(base).toMatchObject({ loss: expect.any(Number), accuracy: expect.any(Number) });
    expect(outcome.result!.bestEpoch).toBeGreaterThan(0);
    expect(outcome.result!.tunedConfusion).toEqual([[expect.any(Number), expect.any(Number)], [expect.any(Number), expect.any(Number)]]);
    expect(outcome.result!.baseConfusion!.flat().filter((n) => n > 0)).toHaveLength(2); // every row said to be one class: one column holds them all

    // The model names its encoder, with the size of its vectors, and the classes in output order.
    expect(outcome.encoder).toEqual({ ...SPEC, dimension: 4 });
    const artifact = outcome.artifact!;
    expect(artifact).toMatchObject({ modelName: "review-head", classNames: ["bad", "good"], encoder: { ...SPEC, dimension: 4 }, modality: { input: "text", output: "classification" }, inputShape: [4] });
    expect(saved.at(-1)!.meta.encoder).toEqual({ ...SPEC, dimension: 4 });
    expect(outcome.rowsPerSecond).toBeGreaterThan(0);
    expect(outcome.code).toContain("tf.layers.dense");

    // And it works: a vector that says "good" is classed good.
    const model = await deserializeModelArtifact(artifact);
    const answer = model.predict(tf.tensor2d([[1, 0, 0, 0]])) as ReturnType<typeof tf.tensor2d>;
    const scores = Array.from(await answer.data());
    expect(scores[1]).toBeGreaterThan(scores[0]);
    model.dispose();
  });

  it("trains a hidden layer when asked, and reports a confusion matrix for three classes", async () => {
    const outcome = await runHeadTune({
      spec: SPEC,
      rows: rowsFor([["good", "great"], ["bad", "awful"], ["mid", "okay"]], 40),
      classNames: ["bad", "good", "mid"],
      settings: quick({ hidden: 16 }),
      outputName: "three-way",
      runtimeFactory: fakeEncoder(),
      workerFactory: tfScriptWorkerFactory(),
    });
    expect(outcome.error).toBeNull();
    expect(outcome.result!.tuned!.accuracy).toBeGreaterThanOrEqual(0.9);
    expect(outcome.result!.tunedConfusion).toHaveLength(3);
    const model = await deserializeModelArtifact(outcome.artifact!);
    expect(model.layers.filter((layer) => layer.getClassName() === "Dense")).toHaveLength(2);
    expect(outcome.code).toContain("const HIDDEN = 16;");
    model.dispose();
  });

  it("stops at the best epoch it has when told to, and keeps that model", async () => {
    const stop = new AbortController();
    const outcome = await runHeadTune({
      spec: SPEC,
      rows: rowsFor([["good", "great"], ["bad", "awful"]], 40),
      classNames: ["bad", "good"],
      settings: quick({ epochs: 200, earlyStopPatience: 0 }),
      outputName: "stopped",
      runtimeFactory: fakeEncoder(),
      workerFactory: tfScriptWorkerFactory(),
      signal: stop.signal,
      onEpoch: (p) => p.epoch >= 3 && stop.abort(),
    });
    expect(outcome.stopped).toBe(true);
    expect(outcome.error).toBeNull();
    expect(outcome.artifact).not.toBeNull();
    expect(outcome.artifact!.encoder).toMatchObject({ modelId: "test/fake-encoder", dimension: 4 });
  });

  it("stops while reading the rows, with nothing kept", async () => {
    const stop = new AbortController();
    let embedded = 0;
    const outcome = await runHeadTune({
      spec: SPEC,
      rows: rowsFor([["good", "great"], ["bad", "awful"]], 40),
      classNames: ["bad", "good"],
      settings: quick(),
      outputName: "never",
      runtimeFactory: fakeEncoder({ delay: () => ++embedded === 10 && stop.abort() }),
      workerFactory: tfScriptWorkerFactory(),
      signal: stop.signal,
    });
    expect(outcome).toMatchObject({ stopped: true, error: null, artifact: null, epochs: [] });
  });

  it("says plainly when the encoder cannot be loaded, and keeps nothing", async () => {
    const outcome = await runHeadTune({
      spec: SPEC,
      rows: rowsFor([["good", "great"], ["bad", "awful"]], 10),
      classNames: ["bad", "good"],
      settings: quick(),
      outputName: "offline",
      runtimeFactory: fakeEncoder({ fail: "Failed to fetch" }),
      workerFactory: tfScriptWorkerFactory(),
    });
    expect(outcome.artifact).toBeNull();
    expect(outcome.encoder).toBeNull();
    expect(outcome.error).toContain("“test/fake-encoder” could not be loaded: Failed to fetch");
    expect(outcome.error).toContain("Check the connection");
  });

  it("trains on every row, with no best epoch and no comparison, when there are no validation rows", async () => {
    const { train } = rowsFor([["good", "great"], ["bad", "awful"]], 20);
    const outcome = await runHeadTune({ spec: SPEC, rows: { train, val: [] }, classNames: ["bad", "good"], settings: quick({ epochs: 5 }), outputName: "all-rows", runtimeFactory: fakeEncoder(), workerFactory: tfScriptWorkerFactory() });
    expect(outcome.error).toBeNull();
    expect(outcome.result).toMatchObject({ bestEpoch: 0, base: null, tuned: null });
    expect(outcome.artifact).not.toBeNull();
  });

  it("does not embed a text twice in a session, so a second run is as quick as training", async () => {
    let calls = 0;
    const counting = fakeEncoder({ delay: () => calls++ });
    const rows = rowsFor([["good", "great"], ["bad", "awful"]], 20);
    const run = () => runHeadTune({ spec: SPEC, rows, classNames: ["bad", "good"], settings: quick({ epochs: 3 }), outputName: "again", runtimeFactory: counting, workerFactory: tfScriptWorkerFactory() });
    await run();
    const first = calls;
    await run();
    expect(first).toBeGreaterThan(30);
    expect(calls).toBe(first);
  });
});

describe("buildHeadScript", () => {
  it("records the encoder, the classes and the settings in the script, and a linear probe has no hidden layer", () => {
    const script = buildHeadScript({ settings: defaultHeadSettings(), outputName: "x", classNames: ["a", "b"], encoder: { ...SPEC, dimension: 4 } });
    expect(script).toContain('const CLASSES = ["a","b"];');
    expect(script).toContain('"modelId":"test/fake-encoder"');
    expect(script).toContain("const HIDDEN = 0;");
    expect(script).toContain(`tf.train.adam(${defaultHeadSettings().learningRate})`);
    expect(() => new Function(`return async () => {${script}}`)).not.toThrow();
  });
});

// ── Suggested columns ───────────────────────────────────────────────────────

describe("suggestColumns", () => {
  const make = (headers: string[], rows: Record<string, unknown>[]) => ({ name: "d", headers, records: rows });
  const reviews = Array.from({ length: 40 }, (_, i) => ({ id: i, review: `This product number ${i} arrived on time and works well for me`, rating: (i % 5) + 1, sentiment: i % 2 ? "positive" : "negative" }));

  it("takes the longest text as the input and a column named like a label as the label", () => {
    expect(suggestColumns(make(["id", "review", "rating", "sentiment"], reviews))).toEqual({ input: "review", label: "sentiment" });
  });

  it("falls back to the last column with a few short values when none is named like a label", () => {
    const rows = reviews.map((r) => ({ id: r.id, review: r.review, stars: r.rating, mood: r.sentiment }));
    expect(suggestColumns(make(["id", "review", "stars", "mood"], rows))).toEqual({ input: "review", label: "mood" });
  });

  it("does not take an identifier, or the text itself, for the label, and a column of numbers is not the text", () => {
    const ids = suggestColumns(make(["id", "review"], reviews.map((r) => ({ id: r.id, review: r.review }))));
    expect(ids).toEqual({ input: "review", label: null });
    expect(suggestColumns(make(["a", "b"], [{ a: 1, b: 2 }, { a: 3, b: 4 }])).input).toBeNull();
  });

  it("ignores blanks, and suggests nothing for no data", () => {
    const sparse = reviews.map((r, i) => ({ ...r, review: i % 3 ? r.review : "", sentiment: i % 7 ? r.sentiment : null }));
    expect(suggestColumns(make(["review", "sentiment"], sparse))).toEqual({ input: "review", label: "sentiment" });
    expect(suggestColumns(null)).toEqual({ input: null, label: null });
    expect(suggestColumns(make(["a"], []))).toEqual({ input: null, label: null });
  });
});

// ── Pictures ────────────────────────────────────────────────────────────────

const imageSupport: EncoderSupport = encoderSupport({ pipelineTag: "image-feature-extraction", tags: [], gated: false, files: [{ name: "config.json", size: 1 }, { name: "preprocessor_config.json", size: 1 }, { name: "onnx/model_quantized.onnx", size: 23_000_000 }] });
const PICTURE_HEADERS = ["sample_id", "media_ref", "file_name", "folder", "size_bytes", "label"];
/** A folder import's rows: one per picture, named by media_ref, classed by the folder it was in. */
const pictures = (classes: string[], each: number) => ({
  name: "animals",
  headers: PICTURE_HEADERS,
  records: classes.flatMap((label) => Array.from({ length: each }, (_, i) => ({ sample_id: `${label}-${i}`, media_ref: `sha256-${label}-${i}`, file_name: `${i}.png`, folder: `train/${label}`, size_bytes: 100, label }))),
});
const pictureSpec: EncoderSpec = { kind: "image", modelId: "test/fake-vision", dtype: "q8", pooling: "cls", normalize: true };

describe("pictures, in the plan", () => {
  const picturePlan = (extra: Partial<HeadPlanInput> = {}) => planHeadTune({ encoder: { modelId: "Xenova/dinov2-small", support: imageSupport }, dataset: pictures(["cat", "dog"], 20), inputColumn: "media_ref", labelColumn: "label", ...extra });

  it("is ready for a picture encoder and a folder of pictures, with the files' names as the inputs", () => {
    const p = picturePlan();
    expect(p.ready).toBe(true);
    expect(p.classNames).toEqual(["cat", "dog"]);
    expect(p.rows!.train[0].input).toMatch(/^sha256-/);
    expect(p.rowsToEmbed).toBe(40);
  });

  it("refuses a picture encoder on a table with no pictures, and a text encoder on a set of pictures, each saying what to do", () => {
    const noPictures = planHeadTune({ encoder: { modelId: "Xenova/dinov2-small", support: imageSupport }, dataset: dataset(sentences(30, "a", "x")), inputColumn: "text", labelColumn: "label" });
    expect(blocking(noPictures)).toEqual(["no-pictures"]);
    expect(noPictures.findings[0].message).toContain("Import a folder of images");
    const wrongEncoder = planHeadTune({ encoder: { modelId: "Xenova/all-MiniLM-L6-v2", support: usableSupport }, dataset: pictures(["cat", "dog"], 20), inputColumn: "media_ref", labelColumn: "label" });
    expect(blocking(wrongEncoder)).toEqual(["pictures-for-text"]);
    expect(wrongEncoder.findings[0].message).toContain("image encoder");
  });

  it("words its checks for pictures, and never warns that a picture is long", () => {
    const sparse = pictures(["cat", "dog"], 20);
    sparse.records.push({ sample_id: "x", media_ref: "", file_name: "x.png", folder: "train/cat", size_bytes: 1, label: "cat" });
    const p = picturePlan({ dataset: sparse });
    expect(p.findings.find((f) => f.id === "dropped-blank-input")!.message).toContain("have no picture in “media_ref”");
    expect(ids(p)).not.toContain("long-text");
    expect(planHeadTune({ encoder: { modelId: "x", support: imageSupport }, dataset: pictures(["cat", "dog"], 5), inputColumn: "media_ref", labelColumn: "label" }).findings.find((f) => f.id === "few-rows")!.message).toContain("A few dozen pictures of each class");
  });

  it("suggests the picture column and the folder's class for a set of pictures", () => {
    expect(suggestColumns(pictures(["cat", "dog"], 10))).toEqual({ input: "media_ref", label: "label" });
    const unlabelled = pictures(["cat", "dog"], 10);
    unlabelled.records.forEach((r) => (r.label = ""));
    expect(suggestColumns(unlabelled)).toEqual({ input: "media_ref", label: "folder" });
    const oneFolder = pictures(["cat"], 10);
    oneFolder.records.forEach((r) => (r.label = ""));
    expect(suggestColumns(oneFolder)).toEqual({ input: "media_ref", label: null });
  });
});

describe("pictures, in a run", () => {
  /** A picture's "file" is a blob saying its class; the encoder's vector for it is that class's direction. */
  const fileFor = (ref: string) => new Blob([ref.includes("cat") ? "cat" : "dog"]);
  const visionRuntime = (log: unknown[][] = []): RuntimeFactory => async () => ({
    async run(inputs) {
      log.push(inputs);
      const data = (inputs as string[]).flatMap((tag) => (tag === "cat" ? [1, 0.1, 0, 0] : [0.1, 1, 0, 0]));
      return { data, dims: [inputs.length, 4] };
    },
    probe: async () => "probe",
    prepare: async (input) => (typeof input === "string" ? input : (input as Blob).text()),
  });
  const run = (extra: Partial<Parameters<typeof runHeadTune>[0]> = {}) => {
    const p = planHeadTune({ encoder: { modelId: "test/fake-vision", support: imageSupport }, dataset: pictures(["cat", "dog"], 30), inputColumn: "media_ref", labelColumn: "label" });
    return runHeadTune({ spec: pictureSpec, rows: { train: p.rows!.train, val: p.rows!.val }, classNames: p.classNames, settings: quick(), outputName: "animal-head", runtimeFactory: visionRuntime(), workerFactory: tfScriptWorkerFactory(), resolvePicture: async (ref) => fileFor(ref), ...extra });
  };

  it("tunes a head on pictures, and the model names its picture encoder", async () => {
    const outcome = await run();
    expect(outcome.error).toBeNull();
    expect(outcome.result!.tuned!.accuracy).toBeGreaterThanOrEqual(0.95);
    expect(outcome.unreadable).toBe(0);
    expect(outcome.rowCounts.train + outcome.rowCounts.val).toBe(60);
    expect(outcome.artifact).toMatchObject({ classNames: ["cat", "dog"], modality: { input: "image", output: "classification" }, encoder: { kind: "image", modelId: "test/fake-vision", pooling: "cls", dimension: 4 } });
  });

  it("leaves out a picture whose file is missing, counts it, and trains on the rest", async () => {
    const outcome = await run({ resolvePicture: async (ref) => (ref.endsWith("-3") || ref.endsWith("-7") ? null : fileFor(ref)) });
    expect(outcome.error).toBeNull();
    expect(outcome.unreadable).toBe(4); // -3 and -7 of each class
    expect(outcome.rowCounts.train + outcome.rowCounts.val).toBe(56);
    expect(outcome.result!.tuned!.accuracy).toBeGreaterThanOrEqual(0.9);
  });

  it("fails plainly when no training picture can be read", async () => {
    const outcome = await run({ resolvePicture: async () => null });
    expect(outcome.artifact).toBeNull();
    expect(outcome.error).toContain("None of the");
    expect(outcome.error).toContain("could be read");
  });

  it("remembers a picture by the name of its file, though each read gives a new object", async () => {
    const calls: unknown[][] = [];
    const runtimeFactory = visionRuntime(calls);
    await run({ runtimeFactory });
    const first = calls.length;
    await run({ runtimeFactory });
    expect(first).toBeGreaterThan(40);
    expect(calls.length).toBe(first);
  });
});

describe("an encoder that makes too few numbers", () => {
  it("says so when its vectors look like a classifier's scores, and not when they are wide enough to be an embedding", async () => {
    const wide: RuntimeFactory = async () => ({ run: async (inputs) => ({ data: inputs.flatMap(() => Array.from({ length: 64 }, (_, i) => (i % 3 === 0 ? 1 : 0.01))), dims: [inputs.length, 64] }), probe: async () => "p" });
    const rows = rowsFor([["good", "great"], ["bad", "awful"]], 10);
    const narrow = await runHeadTune({ spec: SPEC, rows, classNames: ["bad", "good"], settings: quick({ epochs: 2 }), outputName: "narrow", runtimeFactory: fakeEncoder(), workerFactory: tfScriptWorkerFactory() });
    expect(narrow.warnings).toHaveLength(1);
    expect(narrow.warnings![0]).toContain("only 4 numbers of a text");
    expect(narrow.warnings![0]).toContain("classifier's scores");
    clearEncoderCaches();
    const fine = await runHeadTune({ spec: SPEC, rows, classNames: ["bad", "good"], settings: quick({ epochs: 2 }), outputName: "wide", runtimeFactory: wide, workerFactory: tfScriptWorkerFactory() });
    expect(fine.warnings).toEqual([]);
  });
});
