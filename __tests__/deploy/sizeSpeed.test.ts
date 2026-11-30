import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ONNX_WASM_ENGINE_BYTES, ONNX_WEBGPU_ENGINE_BYTES, TFJS_ENGINE_BYTES } from "@/lib/deploy/engineSizes";
import { buildSizeSpeedRows, suggestPrecision, tfjsMeasurement, type PrecisionFacts } from "@/lib/deploy/sizeSpeed";
import type { BackendMeasurement } from "@/lib/deploy/runtime/measure";

const size = (path: string): number => statSync(path).size;

describe("the engine sizes", () => {
  it("are the sizes of the files the pins name", () => {
    expect(size("node_modules/@tensorflow/tfjs/dist/tf.min.js")).toBe(TFJS_ENGINE_BYTES);
    const ort = "node_modules/onnxruntime-web/dist/";
    expect(size(`${ort}ort.wasm.min.js`) + size(`${ort}ort-wasm-simd-threaded.mjs`) + size(`${ort}ort-wasm-simd-threaded.wasm`)).toBe(ONNX_WASM_ENGINE_BYTES);
    // The WebGPU build's engine is the file it names (asyncify), not the jsep one beside it.
    expect(readFileSync(`${ort}ort.webgpu.min.js`, "utf8")).toContain("ort-wasm-simd-threaded.asyncify.mjs");
    expect(size(`${ort}ort.webgpu.min.js`) + size(`${ort}ort-wasm-simd-threaded.asyncify.mjs`) + size(`${ort}ort-wasm-simd-threaded.asyncify.wasm`)).toBe(ONNX_WEBGPU_ENGINE_BYTES);
  });
  it("belong to the version the page loads", () => {
    const pins = readFileSync("lib/deploy/pins.ts", "utf8");
    const version = /ORT_VERSION = "([^"]+)"/.exec(pins)![1];
    const installed = JSON.parse(readFileSync("node_modules/onnxruntime-web/package.json", "utf8")).version as string;
    expect(installed).toBe(version);
  });
});

const facts = (precision: PrecisionFacts["precision"], bytes: number, over: Partial<PrecisionFacts> = {}): PrecisionFacts => ({
  precision,
  bytes,
  worstDifference: precision === "float32" ? null : precision === "float16" ? 4e-4 : 6e-3,
  changedAnswers: precision === "float32" ? null : 0,
  inputs: precision === "float32" ? null : 24,
  heldOut: 0.912,
  ...over,
});

const measure = (backend: string, over: Partial<BackendMeasurement> = {}): BackendMeasurement => ({ backend, ok: true, loadMs: 50, firstMs: 180, medianMs: 3.1, memoryBytes: 12_000_000, ...over });

const standard = [facts("float32", 1_600_000), facts("float16", 800_000), facts("uint8", 400_000, { heldOut: 0.909 })];

describe("the Size & speed table", () => {
  it("has a TensorFlow.js row per precision, with the engine added to the download", () => {
    const rows = buildSizeSpeedRows({ precisions: standard, onnx: null, measured: [measure("webgl"), measure("cpu", { medianMs: 40 })] });
    expect(rows.map((r) => r.id)).toEqual(["tfjs-float32", "tfjs-float16", "tfjs-uint8"]);
    expect(rows[0].downloadBytes).toBe(1_600_000 + TFJS_ENGINE_BYTES);
    expect(rows[2].downloadBytes).toBe(400_000 + TFJS_ENGINE_BYTES);
    expect(rows[2].weightsBytes).toBe(400_000);
  });

  it("shows the speed measured once on every precision, from the graphics back end when it ran", () => {
    const rows = buildSizeSpeedRows({ precisions: standard, onnx: null, measured: [measure("cpu", { medianMs: 40 }), measure("webgl", { medianMs: 3.1 })] });
    for (const row of rows) {
      expect(row.medianMs).toBe(3.1);
      expect(row.measuredOn).toBe("webgl");
      expect(row.memoryBytes).toBe(12_000_000);
    }
    const fallback = buildSizeSpeedRows({ precisions: standard, onnx: null, measured: [measure("webgl", { ok: false }), measure("cpu", { medianMs: 40 })] });
    expect(fallback[0].measuredOn).toBe("cpu");
  });

  it("leaves speed empty until it is measured", () => {
    const rows = buildSizeSpeedRows({ precisions: standard, onnx: null, measured: null });
    expect(rows.every((r) => r.medianMs === null && r.memoryBytes === null && r.measuredOn === null)).toBe(true);
    expect(tfjsMeasurement(null)).toBeNull();
  });

  it("describes how each precision's answers compare with the full ones", () => {
    const rows = buildSizeSpeedRows({ precisions: [...standard.slice(0, 2), facts("uint8", 400_000, { changedAnswers: 2 })], onnx: null, measured: null });
    expect(rows[0].answers).toBe("the reference");
    expect(rows[1].answers).toBe("up to 4.0e-4 apart; same class on all 24");
    expect(rows[2].answers).toBe("up to 0.0060 apart; another class on 2 of 24");
  });

  it("adds an ONNX row only when the export was shown to match, and a WebGPU row only when offered", () => {
    const base = { precisions: standard, measured: [measure("webgl"), measure("onnx-wasm", { medianMs: 9, firstMs: 60 })] };
    expect(buildSizeSpeedRows({ ...base, onnx: null }).some((r) => r.engine !== "tfjs")).toBe(false);
    const withOnnx = buildSizeSpeedRows({ ...base, onnx: { bytes: 1_650_000 } });
    const onnx = withOnnx.find((r) => r.engine === "onnx-wasm")!;
    expect(onnx.downloadBytes).toBe(1_650_000 + ONNX_WASM_ENGINE_BYTES);
    expect(onnx.medianMs).toBe(9);
    expect(onnx.heldOut).toBe(0.912);
    expect(withOnnx.some((r) => r.engine === "onnx-webgpu")).toBe(false);
    const gpu = buildSizeSpeedRows({ ...base, onnx: { bytes: 1_650_000 }, webgpuOffered: true }).find((r) => r.engine === "onnx-webgpu")!;
    expect(gpu.downloadBytes).toBe(1_650_000 + ONNX_WEBGPU_ENGINE_BYTES);
    expect(gpu.medianMs).toBeNull();
  });
});

describe("suggesting a smaller precision", () => {
  const rowsOf = (precisions: PrecisionFacts[]) => buildSizeSpeedRows({ precisions, onnx: null, measured: null });

  it("offers the smallest precision that kept every answer, with what it costs", () => {
    const suggestion = suggestPrecision(rowsOf(standard))!;
    expect(suggestion.precision).toBe("uint8");
    expect(suggestion.text).toMatch(/8-bit weights are 4× smaller/);
    expect(suggestion.text).toMatch(/same class on every generated input/);
    expect(suggestion.text).toMatch(/0\.3 points lower/);
  });

  it("falls back to 16-bit when 8-bit changed an answer or lost too much score", () => {
    expect(suggestPrecision(rowsOf([standard[0], standard[1], facts("uint8", 400_000, { changedAnswers: 1 })]))!.precision).toBe("float16");
    expect(suggestPrecision(rowsOf([standard[0], standard[1], facts("uint8", 400_000, { heldOut: 0.85 })]))!.precision).toBe("float16");
  });

  it("offers nothing when nothing qualifies, or there is no evidence", () => {
    expect(suggestPrecision(rowsOf([standard[0], facts("float16", 800_000, { changedAnswers: 3 }), facts("uint8", 400_000, { changedAnswers: 5 })]))).toBeNull();
    expect(suggestPrecision(rowsOf([standard[0]]))).toBeNull();
    // A model whose drift could not be measured is never suggested a smaller one.
    expect(suggestPrecision(rowsOf([standard[0], facts("float16", 800_000, { worstDifference: null, changedAnswers: null, inputs: null })]))).toBeNull();
    expect(suggestPrecision([])).toBeNull();
  });

  it("says so when the score was not measured at both precisions", () => {
    const s = suggestPrecision(rowsOf([facts("float32", 1_000_000, { heldOut: null }), facts("float16", 500_000, { heldOut: null })]))!;
    expect(s.text).toMatch(/held-out score was not measured at both precisions/);
  });
});
