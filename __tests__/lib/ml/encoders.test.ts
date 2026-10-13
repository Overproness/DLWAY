// Encoders: how a dataset's text is turned into vectors in the browser. The runtime is a stand-in whose answers are known; what is
// under test is the module's own work: the vector size it learns, how many inputs it gives one call (one for a quantized model,
// whose vectors depend on their batch), what it remembers, and how tokens are pooled.

import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseEncoderDevice, clearEncoderCaches, EncoderCancelled, encoderBatchSize, encoderKey, isBatchInvariant, loadEncoder, poolTokens, type EncoderRuntime, type EncoderSpec, type RuntimeFactory } from "../../../lib/ml/encoders";

const spec = (extra: Partial<EncoderSpec> = {}): EncoderSpec => ({ kind: "text", modelId: "test/encoder", dtype: "q8", pooling: "mean", normalize: true, ...extra });

/** Makes the 3-number vector of a text from its letters. With `batchSkew`, a quantized model's habit is reproduced: what a text
 *  gets depends on how many texts were in the call. */
function fakeRuntime(options: { batchSkew?: boolean; dimension?: number } = {}) {
  const calls: unknown[][] = [];
  const dimension = options.dimension ?? 3;
  const runtime: EncoderRuntime = {
    async run(inputs) {
      calls.push(inputs);
      const data: number[] = [];
      for (const input of inputs) {
        const text = String(input);
        for (let d = 0; d < dimension; d++) data.push(text.charCodeAt(d % text.length) / 100 + (options.batchSkew ? inputs.length * 0.01 : 0));
      }
      return { data, dims: [inputs.length, dimension] };
    },
    async probe() {
      return "probe";
    },
  };
  const factory: RuntimeFactory = vi.fn(async () => runtime);
  return { calls, factory, runtime };
}

afterEach(() => clearEncoderCaches());

describe("batching", () => {
  it("takes one input per call for a quantized encoder, whose vectors depend on their batch, and 16 for a full-precision one", () => {
    expect(encoderBatchSize("q8")).toBe(1);
    expect(encoderBatchSize("q4")).toBe(1);
    expect(encoderBatchSize("fp32")).toBe(16);
    expect(encoderBatchSize("fp16")).toBe(16);
    expect(isBatchInvariant("fp32")).toBe(true);
    expect(isBatchInvariant("q8")).toBe(false);
  });

  it("gives the same vector for a text alone and among others, for a quantized encoder", async () => {
    const { factory } = fakeRuntime({ batchSkew: true });
    const encoder = await loadEncoder(spec(), { factory });
    const alone = await encoder.embed(["abc"]);
    clearEncoderCaches(); // forget the vector, so the next is made again
    const { factory: again } = fakeRuntime({ batchSkew: true });
    const among = await (await loadEncoder(spec(), { factory: again })).embed(["xyz", "abc", "def"]);
    expect(Array.from(among.slice(3, 6))).toEqual(Array.from(alone));
  });

  it("runs a quantized encoder one input at a time, and a full-precision one in batches of 16", async () => {
    const texts = Array.from({ length: 40 }, (_, i) => `text number ${i}`);
    const quantized = fakeRuntime();
    await (await loadEncoder(spec({ dtype: "q8" }), { factory: quantized.factory })).embed(texts);
    expect(quantized.calls.slice(1).map((batch) => batch.length)).toEqual(Array(40).fill(1)); // call 0 is the probe

    const precise = fakeRuntime();
    await (await loadEncoder(spec({ dtype: "fp32" }), { factory: precise.factory })).embed(texts);
    expect(precise.calls.slice(1).map((batch) => batch.length)).toEqual([16, 16, 8]);
  });
});

describe("loading", () => {
  it("learns how many numbers a vector has from running the encoder, and records it with the settings", async () => {
    const { factory } = fakeRuntime({ dimension: 5 });
    const encoder = await loadEncoder(spec({ modelId: "test/five" }), { factory });
    expect(encoder.ref).toEqual({ kind: "text", modelId: "test/five", dtype: "q8", pooling: "mean", normalize: true, dimension: 5 });
  });

  it("loads the same encoder once, however many times it is asked for, and a different setting separately", async () => {
    const { factory } = fakeRuntime();
    await Promise.all([loadEncoder(spec(), { factory }), loadEncoder(spec(), { factory })]);
    await loadEncoder(spec(), { factory });
    expect(factory).toHaveBeenCalledTimes(1);
    await loadEncoder(spec({ pooling: "cls" }), { factory });
    expect(factory).toHaveBeenCalledTimes(2);
    expect(encoderKey(spec())).not.toBe(encoderKey(spec({ dtype: "fp32" })));
  });

  it("does not remember a load that failed, so it can be tried again", async () => {
    let attempts = 0;
    const flaky: RuntimeFactory = async () => {
      if (++attempts === 1) throw new Error("offline");
      return fakeRuntime().runtime;
    };
    await expect(loadEncoder(spec(), { factory: flaky })).rejects.toThrow("offline");
    await expect(loadEncoder(spec(), { factory: flaky })).resolves.toBeDefined();
  });

  it("refuses an encoder that does not answer with a vector", async () => {
    const broken: RuntimeFactory = async () => ({ run: async () => ({ data: [], dims: [1, 0] }), probe: async () => "x" });
    await expect(loadEncoder(spec(), { factory: broken })).rejects.toThrow("did not answer with a vector");
  });

  it("refuses an answer whose vectors are a different size from the encoder's own", async () => {
    let first = true;
    const wobbly: RuntimeFactory = async () => ({
      async run(inputs) {
        const dimension = first ? 3 : 4;
        first = false;
        return { data: new Array(inputs.length * dimension).fill(0.5), dims: [inputs.length, dimension] };
      },
      probe: async () => "x",
    });
    const encoder = await loadEncoder(spec(), { factory: wobbly });
    await expect(encoder.embed(["a"])).rejects.toThrow("4 numbers; 3 were expected");
  });
});

describe("embedding", () => {
  it("returns the vectors in the order of the inputs", async () => {
    const { factory } = fakeRuntime();
    const encoder = await loadEncoder(spec({ dtype: "fp32" }), { factory });
    const out = await encoder.embed(["a", "b", "c"]);
    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(9);
    expect(out[0]).toBeCloseTo(0.97); // 'a' = 97
    expect(out[3]).toBeCloseTo(0.98);
    expect(out[6]).toBeCloseTo(0.99);
  });

  it("remembers a text it has embedded, so the same rows are not embedded twice in a session", async () => {
    const { factory, calls } = fakeRuntime();
    const encoder = await loadEncoder(spec(), { factory });
    await encoder.embed(["one", "two"]);
    const before = calls.length;
    const progress: { done: number; total: number; cached: number }[] = [];
    await encoder.embed(["two", "three", "one"], { onProgress: (p) => progress.push({ done: p.done, total: p.total, cached: p.cached }) });
    expect(calls.length - before).toBe(1); // only "three"
    expect(progress[0]).toEqual({ done: 2, total: 3, cached: 2 });
    expect(progress.at(-1)).toEqual({ done: 3, total: 3, cached: 2 });
  });

  it("reports progress as it goes, with the rate it is working at", async () => {
    const { factory } = fakeRuntime();
    const encoder = await loadEncoder(spec(), { factory });
    const seen: number[] = [];
    await encoder.embed(["a", "b", "c", "d"], { onProgress: (p) => seen.push(p.done) });
    expect(seen).toEqual([0, 1, 2, 3, 4]);
  });

  it("stops when it is told to, between inputs", async () => {
    const { factory, calls } = fakeRuntime();
    const encoder = await loadEncoder(spec(), { factory });
    const stop = new AbortController();
    const texts = Array.from({ length: 20 }, (_, i) => `row ${i}`);
    const running = encoder.embed(texts, { signal: stop.signal, onProgress: (p) => p.done === 5 && stop.abort() });
    await expect(running).rejects.toBeInstanceOf(EncoderCancelled);
    expect(calls.length).toBeLessThan(10);
  });

  it("embeds nothing for no inputs", async () => {
    const { factory } = fakeRuntime();
    const encoder = await loadEncoder(spec(), { factory });
    expect((await encoder.embed([])).length).toBe(0);
  });

  it("remembers a picture by the blob itself, and prepares it for the runtime", async () => {
    const prepared: unknown[] = [];
    const factory: RuntimeFactory = async () => ({
      async run(inputs) {
        return { data: inputs.flatMap(() => [1, 2]), dims: [inputs.length, 2] };
      },
      probe: async () => "x",
      prepare: async (input) => (prepared.push(input), `prepared:${(input as Blob).size}`),
    });
    const encoder = await loadEncoder(spec({ kind: "image", pooling: "cls" }), { factory });
    const picture = new Blob(["pixels"]);
    await encoder.embed([picture]);
    await encoder.embed([picture]);
    expect(prepared).toHaveLength(1);
  });
});

describe("where an encoder runs", () => {
  it("sends only a picture encoder at full precision to the graphics card, and only when there is one", () => {
    expect(chooseEncoderDevice({ kind: "image", dtype: "fp32" }, true)).toBe("webgpu");
    expect(chooseEncoderDevice({ kind: "image", dtype: "fp32" }, false)).toBe("wasm"); // no GPU: the same vectors, more slowly
    expect(chooseEncoderDevice({ kind: "image", dtype: "q8" }, true)).toBe("wasm"); // a quantized encoder is slower on the GPU than off it
    expect(chooseEncoderDevice({ kind: "text", dtype: "fp32" }, true)).toBe("wasm"); // a text encoder is too small for the GPU to pay
    expect(chooseEncoderDevice({ kind: "text", dtype: "q8" }, true)).toBe("wasm");
  });

  it("says where a loaded encoder runs, and takes the processor when its runtime does not say", async () => {
    const onGpu = fakeRuntime();
    const gpu = await loadEncoder(spec({ kind: "image", dtype: "fp32", modelId: "test/on-gpu" }), { factory: async () => ({ ...onGpu.runtime, device: "webgpu" as const }) });
    expect(gpu.device).toBe("webgpu");
    const plain = fakeRuntime();
    expect((await loadEncoder(spec({ modelId: "test/plain" }), { factory: plain.factory })).device).toBe("wasm");
  });
});

describe("poolTokens", () => {
  // Two inputs of three tokens of two numbers.
  const data = [1, 2, 3, 4, 5, 6, /* second */ 10, 20, 30, 40, 50, 60];
  const dims = [2, 3, 2];

  it("takes the first token (the CLS token) of each input", () => {
    const pooled = poolTokens(data, dims, "cls", false);
    expect(pooled.dims).toEqual([2, 2]);
    expect(Array.from(pooled.data)).toEqual([1, 2, 10, 20]);
  });

  it("averages the tokens of each input", () => {
    expect(Array.from(poolTokens(data, dims, "mean", false).data)).toEqual([3, 4, 30, 40]);
  });

  it("scales each vector to length 1 when asked, and leaves a zero vector alone", () => {
    const pooled = poolTokens([3, 4, 0, 0], [2, 1, 2], "cls", true);
    expect(Array.from(pooled.data)).toEqual([0.6000000238418579, 0.800000011920929, 0, 0]);
  });

  it("passes vectors that are already pooled through, scaled if asked", () => {
    expect(Array.from(poolTokens([3, 4], [1, 2], "mean", false).data)).toEqual([3, 4]);
    const unit = poolTokens([3, 4], [1, 2], "mean", true).data;
    expect(Math.hypot(unit[0], unit[1])).toBeCloseTo(1);
  });

  it("refuses an answer that is neither", () => {
    expect(() => poolTokens([1], [1], "cls", false)).toThrow("expected [inputs, tokens, size]");
  });
});

describe("remembering by name", () => {
  it("remembers an input by the name it is given, and a name is not mistaken for a text", async () => {
    const { factory, calls } = fakeRuntime();
    const encoder = await loadEncoder(spec(), { factory });
    await encoder.embed(["a text"], { keys: ["file-1"] });
    const before = calls.length;
    await encoder.embed(["a different object"], { keys: ["file-1"] }); // the same name: remembered
    expect(calls.length).toBe(before);
    await encoder.embed(["file-1"]); // a text that looks like the name is a text of its own
    expect(calls.length).toBe(before + 1);
  });
});
