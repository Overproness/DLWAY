// Which Hugging Face models can be an encoder in the browser: decided from the repository's files, not its tags.

import { describe, expect, it } from "vitest";
import { encoderSupport, RECOMMENDED_ENCODERS } from "../../../lib/fineTune/head/encoderSupport";

const files = (...names: (string | [string, number])[]) => names.map((entry) => (Array.isArray(entry) ? { name: entry[0], size: entry[1] } : { name: entry, size: null }));
const detail = (extra: Partial<Parameters<typeof encoderSupport>[0]> = {}) => ({
  pipelineTag: "feature-extraction",
  tags: ["transformers.js", "onnx"],
  gated: false as boolean | string,
  files: files("config.json", "tokenizer.json", ["onnx/model.onnx", 90_000_000], ["onnx/model_quantized.onnx", 23_000_000]),
  ...extra,
});

describe("encoderSupport", () => {
  it("accepts a text embedding model with ONNX weights, and offers the quantized file first", () => {
    const support = encoderSupport(detail());
    expect(support).toMatchObject({ usable: true, kind: "text" });
    expect(support.options.map((o) => o.dtype)).toEqual(["q8", "fp32"]);
    expect(support.options[0].file).toEqual({ name: "onnx/model_quantized.onnx", size: 23_000_000 });
    expect(support.reason).toContain("22 MB"); // 23,000,000 bytes, in the 1024s the rest of the app counts in
  });

  it("falls back to full precision when there is no quantized file", () => {
    const support = encoderSupport(detail({ files: files("config.json", "tokenizer.json", ["onnx/model.onnx", 130_000_000]) }));
    expect(support.options.map((o) => o.dtype)).toEqual(["fp32"]);
  });

  it("accepts an image encoder that has an image processor, and refuses one that has none", () => {
    const image = { pipelineTag: "image-feature-extraction", tags: [] as string[] };
    expect(encoderSupport(detail({ ...image, files: files("config.json", "preprocessor_config.json", "onnx/model_quantized.onnx") }))).toMatchObject({ usable: true, kind: "image" });
    expect(encoderSupport(detail({ ...image, files: files("config.json", "onnx/model_quantized.onnx") })).reason).toContain("preprocessor_config.json");
  });

  it("is not fooled by the transformers.js tag: a model with no ONNX files is refused, and the reason says so", () => {
    const support = encoderSupport(detail({ pipelineTag: "image-feature-extraction", files: files("config.json", "preprocessor_config.json", "model.safetensors", "pytorch_model.bin") }));
    expect(support.usable).toBe(false);
    expect(support.kind).toBe("image");
    expect(support.reason).toContain("no ONNX files");
    expect(support.reason).toContain("Xenova/");
  });

  it("says when its ONNX files are in a precision the browser path does not use", () => {
    const support = encoderSupport(detail({ files: files("config.json", "tokenizer.json", "onnx/model_fp16.onnx", "onnx/model_q4.onnx") }));
    expect(support.usable).toBe(false);
    expect(support.reason).toContain("precision");
  });

  it("refuses a model that makes predictions rather than vectors, and names its task", () => {
    const support = encoderSupport(detail({ pipelineTag: "text-classification" }));
    expect(support).toMatchObject({ usable: false, kind: null });
    expect(support.reason).toContain("“text-classification”");
    expect(support.reason).toContain("embedding model");
  });

  it("takes the task from the tags when the Hub gives no pipeline tag", () => {
    expect(encoderSupport(detail({ pipelineTag: null, tags: ["feature-extraction"] })).kind).toBe("text");
    expect(encoderSupport(detail({ pipelineTag: null, tags: [] })).reason).toContain("no task");
  });

  it("needs a tokenizer for text and a config for either", () => {
    expect(encoderSupport(detail({ files: files("config.json", "onnx/model.onnx") })).reason).toContain("tokenizer.json");
    expect(encoderSupport(detail({ files: files("tokenizer.json", "onnx/model.onnx") })).reason).toContain("config.json");
  });

  it("refuses a gated model, and one whose files the Hub did not list", () => {
    expect(encoderSupport(detail({ gated: "manual" })).reason).toContain("gated");
    expect(encoderSupport(detail({ files: [] })).reason).toContain("did not list its files");
  });

  it("warns before a large download", () => {
    const support = encoderSupport(detail({ files: files("config.json", "tokenizer.json", ["onnx/model_quantized.onnx", 400 * 1024 * 1024]) }));
    expect(support.usable).toBe(true);
    expect(support.warnings[0]).toContain("400 MB");
  });
});

describe("RECOMMENDED_ENCODERS", () => {
  it("lists the encoders that were checked, each with the size of its vectors", () => {
    expect(RECOMMENDED_ENCODERS.map((e) => [e.modelId, e.kind, e.dimension])).toEqual([
      ["Xenova/all-MiniLM-L6-v2", "text", 384],
      ["Xenova/dinov2-small", "image", 384],
      ["Xenova/vit-base-patch16-224-in21k", "image", 768],
    ]);
  });
});
