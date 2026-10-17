// What the Hub says about a model, read into the choices the screen offers: whether transformers.js can run it, the precisions it comes in and their sizes, the licence,
// whether it is gated. Run on answers shaped like the Hub's own (recorded from the models below, trimmed to the fields read), and on the ways an answer can be wrong.

import { describe, expect, it } from "vitest";
import { DTYPE_LABEL, downloadBytes, fetchHubFacts, HubFactsError, isModelId, modelIdFrom, parseHubFacts, recommendedDtypes, suggestedTask, weightFilesFor } from "@/lib/deploy/hub/facts";
import { hubTask } from "@/lib/deploy/hub/tasks";
import { planWeights, dtypesNeeded, MAX_COPY_BYTES } from "@/lib/deploy/hub/weights";

const file = (rfilename: string, size: number) => ({ rfilename, size });

/** Xenova/whisper-tiny.en: a model in two parts (encoder, merged decoder), with the plain decoders beside the merged one. */
const WHISPER = {
  id: "Xenova/whisper-tiny.en",
  sha: "79fb389fc764e7c395bd330e9531d9d32ada7049",
  private: false,
  pipeline_tag: "automatic-speech-recognition",
  library_name: "transformers.js",
  tags: ["transformers.js", "onnx", "whisper", "license:apache-2.0"],
  downloads: 788845,
  likes: 33,
  gated: false,
  config: { architectures: ["WhisperForConditionalGeneration"], model_type: "whisper" },
  cardData: { license: "apache-2.0" },
  siblings: [
    file(".gitattributes", 1477),
    file("README.md", 3213),
    file("added_tokens.json", 2082),
    file("config.json", 2202),
    file("generation_config.json", 1590),
    file("merges.txt", 456318),
    file("normalizer.json", 52666),
    file("preprocessor_config.json", 339),
    file("tokenizer.json", 2480466),
    file("tokenizer_config.json", 282000),
    file("vocab.json", 1036584),
    file("onnx/decoder_model.onnx", 118405120),
    file("onnx/decoder_model_fp16.onnx", 59283763),
    file("onnx/decoder_model_merged.onnx", 118500000),
    file("onnx/decoder_model_merged_fp16.onnx", 59300000),
    file("onnx/decoder_model_merged_quantized.onnx", 30000000),
    file("onnx/decoder_with_past_model.onnx", 110000000),
    file("onnx/encoder_model.onnx", 32900000),
    file("onnx/encoder_model_fp16.onnx", 16500000),
    file("onnx/encoder_model_quantized.onnx", 10000000),
  ],
};

/** A one-file encoder: Xenova/distilbert-base-uncased-finetuned-sst-2-english. */
const DISTILBERT = {
  id: "Xenova/distilbert-base-uncased-finetuned-sst-2-english",
  sha: "abc1234abc1234abc1234abc1234abc1234abc12",
  pipeline_tag: "text-classification",
  tags: ["transformers.js", "onnx", "distilbert", "license:apache-2.0"],
  gated: false,
  config: { model_type: "distilbert" },
  siblings: [file("config.json", 600), file("tokenizer.json", 700000), file("tokenizer_config.json", 400), file("onnx/model.onnx", 267000000), file("onnx/model_quantized.onnx", 67000000), file("onnx/model_fp16.onnx", 134000000)],
};

describe("reading what the Hub says", () => {
  it("finds the parts a pipeline loads, and the precisions all of them come in", () => {
    const facts = parseHubFacts("Xenova/whisper-tiny.en", WHISPER);
    expect(facts.runs).toEqual({ ok: true });
    expect(facts.onnx?.components).toEqual(["decoder_model_merged", "encoder_model"]);
    // The plain decoders are not loaded when there is a merged one; a precision that one part lacks is not offered.
    expect(facts.onnx?.options.map((o) => o.dtype)).toEqual(["fp32", "fp16", "q8"]);
    const q8 = facts.onnx!.options.find((o) => o.dtype === "q8")!;
    expect(q8.bytes).toBe(30000000 + 10000000);
    expect(q8.files).toEqual(["onnx/decoder_model_merged_quantized.onnx", "onnx/encoder_model_quantized.onnx"]);
    expect(facts.onnx!.options.find((o) => o.dtype === "fp32")!.bytes).toBe(118500000 + 32900000);
  });

  it("takes the one model file when there is one, and ignores a text model's other parts", () => {
    const facts = parseHubFacts("x/y", DISTILBERT);
    expect(facts.onnx?.components).toEqual(["model"]);
    expect(facts.onnx?.options.map((o) => [o.dtype, o.bytes])).toEqual([
      ["fp32", 267000000],
      ["fp16", 134000000],
      ["q8", 67000000],
    ]);
  });

  it("counts the configuration and tokenizer files, and not the README or the weights of another framework", () => {
    const facts = parseHubFacts("Xenova/whisper-tiny.en", WHISPER);
    expect(facts.support.map((f) => f.path)).toEqual(["added_tokens.json", "config.json", "generation_config.json", "merges.txt", "normalizer.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "vocab.json"]);
    expect(facts.supportBytes).toBe(2082 + 2202 + 1590 + 456318 + 52666 + 339 + 2480466 + 282000 + 1036584);
    const other = parseHubFacts("a/b", { ...DISTILBERT, siblings: [...DISTILBERT.siblings, file("model.safetensors", 1), file("pytorch_model.bin", 1), file("model.safetensors.index.json", 1), file("README.md", 1)] });
    expect(other.support.map((f) => f.path)).toEqual(["config.json", "tokenizer.json", "tokenizer_config.json"]);
  });

  it("reads the licence from the card, else from the tags, and says nothing when there is none", () => {
    expect(parseHubFacts("a/b", WHISPER).license).toBe("apache-2.0");
    expect(parseHubFacts("a/b", DISTILBERT).license).toBe("apache-2.0");
    expect(parseHubFacts("a/b", { ...DISTILBERT, tags: [] }).license).toBeNull();
  });

  it("reads gated and private, and the commit", () => {
    expect(parseHubFacts("a/b", { ...DISTILBERT, gated: "manual" }).gated).toBe("manual");
    expect(parseHubFacts("a/b", { ...DISTILBERT, gated: "auto" }).gated).toBe("auto");
    expect(parseHubFacts("a/b", { ...DISTILBERT, private: true }).private).toBe(true);
    expect(parseHubFacts("a/b", DISTILBERT).revision).toBe("abc1234abc1234abc1234abc1234abc1234abc12");
  });

  it("says why a repository cannot run in a browser, in words that name what to do", () => {
    const pytorch = parseHubFacts("openai/gpt2", { id: "openai/gpt2", pipeline_tag: "text-generation", siblings: [file("config.json", 1), file("pytorch_model.bin", 5), file("tokenizer.json", 1)] });
    expect(pytorch.runs.ok).toBe(false);
    expect(pytorch.runs.reason).toMatch(/no ONNX files.*onnx-community or Xenova/);
    expect(parseHubFacts("a/b", { id: "a/b", siblings: [] }).runs.ok).toBe(false);
    expect(parseHubFacts("a/b", { ...DISTILBERT, siblings: DISTILBERT.siblings.filter((f) => f.rfilename !== "config.json") }).runs.reason).toMatch(/config\.json/);
  });

  it("does not make up what an answer leaves out", () => {
    const bare = parseHubFacts("a/b", {});
    expect(bare).toMatchObject({ modelId: "a/b", pipelineTag: null, license: null, gated: false, files: [], onnx: null, revision: null });
    expect(parseHubFacts("a/b", null).runs.ok).toBe(false);
    expect(parseHubFacts("a/b", { id: 5, downloads: "many", siblings: [{ rfilename: 3 }] }).files).toEqual([]);
  });

  it("does not read a precision's name out of a model's own", () => {
    // "model_q4f16" is the 4-bit-with-16-bit file of "model", not a model called "model_q4f16" in 4-bit.
    const facts = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model.onnx", 10), file("onnx/model_q4f16.onnx", 3), file("onnx/model_q4.onnx", 4), file("onnx/model.onnx_data", 90), file("onnx/model_q4.onnx_data", 40)] });
    expect(facts.onnx?.options.map((o) => [o.dtype, o.bytes])).toEqual([
      ["fp32", 100],
      ["q4", 44],
      ["q4f16", 3],
    ]);
  });
});

describe("choosing from the facts", () => {
  it("starts the processor on the smallest 8-bit file and the graphics chip on full or half precision", () => {
    const facts = parseHubFacts("a/b", DISTILBERT);
    expect(recommendedDtypes(facts, hubTask("text-classification"))).toEqual({ cpu: "q8", gpu: "fp32" });
  });

  it("starts a text-writing model on the 4-bit files made for it on the graphics chip, and on the processor's 4-bit only when that is much smaller than 8-bit", () => {
    const close = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model.onnx", 500), file("onnx/model_q4.onnx", 120), file("onnx/model_q4f16.onnx", 90), file("onnx/model_fp16.onnx", 250), file("onnx/model_quantized.onnx", 130)] });
    expect(recommendedDtypes(close, hubTask("text-generation"))).toEqual({ cpu: "q8", gpu: "q4f16" });
    const small = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model.onnx", 500), file("onnx/model_q4.onnx", 60), file("onnx/model_q4f16.onnx", 50), file("onnx/model_quantized.onnx", 130)] });
    expect(recommendedDtypes(small, hubTask("text-generation"))).toEqual({ cpu: "q4", gpu: "q4f16" });
    expect(recommendedDtypes(small, hubTask("text-classification")).cpu).toBe("q8");
  });

  it("gives the graphics chip the processor's file when the repository has only that one", () => {
    const facts = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model_quantized.onnx", 10)] });
    expect(recommendedDtypes(facts, hubTask("text-classification"))).toEqual({ cpu: "q8", gpu: "q8" });
  });

  it("falls back to full precision when the repository has nothing smaller", () => {
    const facts = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model.onnx", 10)] });
    expect(recommendedDtypes(facts, hubTask("image-classification"))).toEqual({ cpu: "fp32", gpu: "fp32" });
  });

  it("takes the Hub's task, or guesses the one a seq2seq model's name gives", () => {
    expect(suggestedTask({ pipelineTag: "automatic-speech-recognition", modelType: "whisper", modelId: "a/b" })?.id).toBe("automatic-speech-recognition");
    expect(suggestedTask({ pipelineTag: "text2text-generation", modelType: "marian", modelId: "Xenova/opus-mt-en-fr" })?.id).toBe("translation");
    expect(suggestedTask({ pipelineTag: "text2text-generation", modelType: "bart", modelId: "Xenova/distilbart-cnn-6-6" })?.id).toBe("summarization");
    expect(suggestedTask({ pipelineTag: "text2text-generation", modelType: "t5", modelId: "a/flan" })).toBeNull();
    expect(suggestedTask({ pipelineTag: "text-to-image", modelType: null, modelId: "a/b" })).toBeNull();
  });

  it("adds the small files to what a first visit downloads", () => {
    const facts = parseHubFacts("Xenova/whisper-tiny.en", WHISPER);
    expect(downloadBytes(facts, "q8")).toBe(40000000 + facts.supportBytes);
    expect(downloadBytes(facts, "q4")).toBeNull();
    expect(DTYPE_LABEL.q8).toBe("8-bit");
  });
});

describe("ids", () => {
  it("accepts owner/name and the oldest bare names, and refuses anything that could be a path or a command", () => {
    for (const ok of ["Xenova/whisper-tiny.en", "gpt2", "a.b/c_d-e", "onnx-community/Qwen3-0.6B-ONNX"]) expect(isModelId(ok)).toBe(true);
    for (const bad of ["", "a b", "a/b/c", "../etc/passwd", "a/..", "a; rm -rf /", "x".repeat(200), "-leading/dash", "https://huggingface.co/a/b"]) expect(isModelId(bad)).toBe(false);
  });

  it("takes the id out of a pasted address", () => {
    expect(modelIdFrom("https://huggingface.co/Xenova/whisper-tiny.en")).toBe("Xenova/whisper-tiny.en");
    expect(modelIdFrom("https://huggingface.co/Xenova/whisper-tiny.en/tree/main?x=1#y")).toBe("Xenova/whisper-tiny.en");
    expect(modelIdFrom("  Xenova/whisper-tiny.en/  ")).toBe("Xenova/whisper-tiny.en");
    expect(modelIdFrom("https://huggingface.co/spaces/a/b")).not.toBe("spaces");
  });
});

describe("asking the Hub", () => {
  const answer = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("asks for the file sizes, and reads the answer", async () => {
    let asked = "";
    const fetchFn = (async (url: string) => {
      asked = String(url);
      return new Response(JSON.stringify(DISTILBERT), { status: 200 });
    }) as unknown as typeof fetch;
    const facts = await fetchHubFacts("https://huggingface.co/Xenova/distilbert-base-uncased-finetuned-sst-2-english", { fetchFn });
    expect(asked).toBe("https://huggingface.co/api/models/Xenova/distilbert-base-uncased-finetuned-sst-2-english?blobs=true");
    expect(facts.onnx?.options.length).toBe(3);
  });

  it("sends the person's token only when it has one, and only to Hugging Face", async () => {
    let headers: HeadersInit | undefined;
    const fetchFn = (async (_url: string, init?: RequestInit) => {
      headers = init?.headers;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    await fetchHubFacts("a/b", { fetchFn, token: "hf_secret" });
    expect(headers).toEqual({ Authorization: "Bearer hf_secret" });
    await fetchHubFacts("a/b", { fetchFn });
    expect(headers).toBeUndefined();
  });

  it("says what went wrong in words a person can act on", async () => {
    await expect(fetchHubFacts("nonsense here", { fetchFn: answer(200) })).rejects.toMatchObject({ kind: "invalid-id" });
    await expect(fetchHubFacts("a/b", { fetchFn: answer(404) })).rejects.toThrow(/has no model called a\/b/);
    await expect(fetchHubFacts("a/b", { fetchFn: answer(401) })).rejects.toMatchObject({ kind: "unauthorized" });
    await expect(fetchHubFacts("a/b", { fetchFn: answer(500) })).rejects.toThrow(/500/);
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const error = await fetchHubFacts("a/b", { fetchFn: down }).catch((e) => e);
    expect(error).toBeInstanceOf(HubFactsError);
    expect(error.kind).toBe("network");
  });
});

describe("copying a model's files into a page", () => {
  const facts = parseHubFacts("Xenova/whisper-tiny.en", WHISPER);

  it("lists the weights at the precisions the page needs, and the small files, with sizes", () => {
    const { files, missing } = weightFilesFor(facts, ["q8"]);
    expect(missing).toEqual([]);
    expect(files.find((f) => f.path === "onnx/encoder_model_quantized.onnx")?.size).toBe(10000000);
    expect(files.some((f) => f.path === "tokenizer.json")).toBe(true);
    expect(weightFilesFor(facts, ["q4"]).missing).toEqual(["q4"]);
  });

  it("needs the graphics chip's precision as well wherever the page may use the chip, and only the processor's where it will not", () => {
    const dtype = { cpu: "q8", gpu: "fp32" } as const;
    expect(dtypesNeeded({ device: "wasm", task: "text-generation", dtype })).toEqual(["q8"]);
    expect(dtypesNeeded({ device: "webgpu", task: "image-classification", dtype })).toEqual(["q8", "fp32"]);
    // Left to decide, the page uses the chip for a model that writes text and the processor for the rest.
    expect(dtypesNeeded({ device: "auto", task: "text-generation", dtype })).toEqual(["q8", "fp32"]);
    expect(dtypesNeeded({ device: "auto", task: "text-classification", dtype })).toEqual(["q8"]);
  });

  it("plans a copy of a public model", () => {
    const plan = planWeights(facts, { modelId: "Xenova/whisper-tiny.en", task: "automatic-speech-recognition", device: "wasm", dtype: { cpu: "q8", gpu: "fp32" } });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.totalBytes).toBe(40000000 + facts.supportBytes);
      expect(plan.largestBytes).toBe(30000000);
    }
  });

  it("refuses to copy a gated or private model, saying whose permission is missing", () => {
    const gated = parseHubFacts("meta/llama", { ...DISTILBERT, gated: "manual" });
    const refused = planWeights(gated, { modelId: "meta/llama", task: "text-generation", device: "wasm", dtype: { cpu: "q8", gpu: "fp32" } });
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok === false && refused.reason).toMatch(/gated.*owner has not allowed everyone/);
    expect(planWeights(parseHubFacts("a/b", { ...DISTILBERT, private: true }), { modelId: "a/b", task: "text-generation", device: "wasm", dtype: { cpu: "q8", gpu: "fp32" } })).toMatchObject({ ok: false });
  });

  it("refuses when the Hub was not asked, when a precision is missing, and when the copy would be too large", () => {
    expect(planWeights(null, { modelId: "a/b", task: "text-generation", device: "wasm", dtype: { cpu: "q8", gpu: "fp32" } })).toMatchObject({ ok: false });
    const missing = planWeights(facts, { modelId: "a/b", task: "text-generation", device: "wasm", dtype: { cpu: "q4", gpu: "fp32" } });
    expect(missing.ok === false && missing.reason).toMatch(/no q4 files/);
    const big = parseHubFacts("a/b", { siblings: [file("config.json", 1), file("onnx/model.onnx", MAX_COPY_BYTES + 1)] });
    const tooBig = planWeights(big, { modelId: "a/b", task: "text-generation", device: "wasm", dtype: { cpu: "fp32", gpu: "fp32" } });
    expect(tooBig.ok === false && tooBig.reason).toMatch(/more than the 800 MB/);
  });
});
