// The worker that runs a Hub model, started on a scope and with a library of its own: what it asks the library for (the task, the model, the precision, the back end, where the files are),
// how it falls back when the graphics chip cannot run a model, what it passes each task and how it hands the answer back, and what it says when something goes wrong.

import { afterEach, describe, expect, it, vi } from "vitest";
import { MEMORY_BASE, startWorker, type Scope } from "@/lib/deploy/hub/runtime/worker";
import type { FromWorker, ToWorker, WorkerConfig } from "@/lib/deploy/hub/runtime/protocol";

const config = (patch: Partial<WorkerConfig> = {}): WorkerConfig => ({
  task: "text-classification",
  modelId: "a/b",
  revision: "0123456789abcdef0123456789abcdef01234567",
  dtype: { cpu: "q8", gpu: "fp16" },
  device: "wasm",
  library: "https://cdn.example/transformers",
  local: null,
  memory: null,
  browserCache: false,
  ...patch,
});

interface Call {
  task: string;
  id: string;
  options: Record<string, unknown>;
}

/** A worker on a scope that records what it says, with a library that records what it is asked. `pipeline` makes the pipeline for each call: a function that answers a task's call. */
function harness(options: { gpu?: { fp16: boolean } | null; make?: (call: Call, attempt: number) => ((...args: unknown[]) => unknown) | Promise<(...args: unknown[]) => unknown> } = {}) {
  const sent: FromWorker[] = [];
  const calls: Call[] = [];
  const env: Record<string, unknown> = {};
  const streamers: { options: { callback_function: (piece: string) => void } }[] = [];
  const stoppers: { interrupted: boolean }[] = [];
  const disposed: string[] = [];
  const library = {
    env,
    pipeline: vi.fn(async (task: string, id: string, opts: Record<string, unknown>) => {
      const call = { task, id, options: opts };
      calls.push(call);
      const made = await (options.make ? options.make(call, calls.length) : () => [{ label: "x", score: 1 }]);
      return Object.assign(made, { tokenizer: { mask_token: "<mask>" }, processor: { feature_extractor: { config: { sampling_rate: 22050 } } }, dispose: async () => void disposed.push(`${call.options.device}`) });
    }),
    RawImage: { fromBlob: async (blob: Blob) => ({ image: blob }) },
    TextStreamer: class {
      constructor(_tokenizer: unknown, opts: { callback_function: (piece: string) => void }) {
        streamers.push({ options: opts });
      }
    },
    InterruptableStoppingCriteria: class {
      interrupted = false;
      constructor() {
        stoppers.push(this);
      }
      interrupt() {
        this.interrupted = true;
      }
    },
  };
  const scope: Scope = {
    postMessage: (message) => void sent.push(message as FromWorker),
    onmessage: null,
    navigator: options.gpu === null ? undefined : { gpu: { requestAdapter: async () => (options.gpu ? { features: { has: (name: string) => name === "shader-f16" && options.gpu!.fp16 } } : null) } },
    caches: undefined,
  };
  startWorker(scope, async () => library);
  const send = (message: ToWorker) => scope.onmessage!({ data: message } as MessageEvent<ToWorker>);
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 2));
    expect(done()).toBe(true);
  };
  const loaded = () => sent.find((m) => m.type === "loaded") as Extract<FromWorker, { type: "loaded" }> | undefined;
  return { sent, calls, env, library, streamers, stoppers, disposed, send, until, loaded };
}

afterEach(() => vi.unstubAllGlobals());

describe("loading the model", () => {
  it("asks the library for the task and the model, at the precision for the back end, pinned to the commit, and says where it runs", async () => {
    const h = harness({ gpu: { fp16: true } });
    h.send({ type: "load", config: config() });
    await h.until(() => !!h.loaded());
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ task: "text-classification", id: "a/b", options: { device: "wasm", dtype: "q8", revision: "0123456789abcdef0123456789abcdef01234567" } });
    expect(h.calls[0].options.session_options).toBeUndefined();
    expect(h.env).toMatchObject({ allowRemoteModels: true, allowLocalModels: false, useBrowserCache: false });
    expect(h.loaded()).toMatchObject({ device: "wasm", dtype: "q8", samplingRate: 22050, maskToken: "<mask>" });
    expect(h.loaded()!.note).toBeUndefined();
  });

  it("uses the graphics chip and its precision when asked and the device has one", async () => {
    const h = harness({ gpu: { fp16: true } });
    h.send({ type: "load", config: config({ device: "webgpu" }) });
    await h.until(() => !!h.loaded());
    expect(h.calls[0].options).toMatchObject({ device: "webgpu", dtype: "fp16" });
    expect(h.loaded()).toMatchObject({ device: "webgpu", dtype: "fp16" });
  });

  it("leaves a conversation to the chip and the rest to the processor when told nothing", async () => {
    const h = harness({ gpu: { fp16: true } });
    h.send({ type: "load", config: config({ task: "text-generation", device: "auto" }) });
    await h.until(() => !!h.loaded());
    expect(h.loaded()!.device).toBe("webgpu");
    const other = harness({ gpu: { fp16: true } });
    other.send({ type: "load", config: config({ task: "image-classification", device: "auto" }) });
    await other.until(() => !!other.loaded());
    expect(other.loaded()!.device).toBe("wasm");
  });

  it("runs on the processor, and says why, when the browser has no chip or the chip cannot do 16-bit maths", async () => {
    const none = harness({ gpu: null });
    none.send({ type: "load", config: config({ device: "webgpu" }) });
    await none.until(() => !!none.loaded());
    expect(none.calls[0].options.device).toBe("wasm");
    expect(none.loaded()!.note).toMatch(/no WebGPU/);
    const half = harness({ gpu: { fp16: false } });
    half.send({ type: "load", config: config({ device: "webgpu" }) });
    await half.until(() => !!half.loaded());
    expect(half.loaded()).toMatchObject({ device: "wasm", dtype: "q8" });
    expect(half.loaded()!.note).toMatch(/16-bit/);
  });

  it("moves to the processor when the chip refuses the model, and tells the page", async () => {
    const h = harness({
      gpu: { fp16: true },
      make: (call) => {
        if (call.options.device === "webgpu") throw new Error("WebGPU: unsupported operator");
        return () => [];
      },
    });
    h.send({ type: "load", config: config({ device: "webgpu" }) });
    await h.until(() => !!h.loaded());
    expect(h.calls.map((c) => c.options.device)).toEqual(["webgpu", "wasm"]);
    expect(h.calls[1].options.dtype).toBe("q8");
    expect(h.loaded()).toMatchObject({ device: "wasm", dtype: "q8", note: "The graphics chip could not run this model, so it runs on the processor instead." });
  });

  it("says why the model could not be loaded, with no run to blame", async () => {
    const h = harness({
      make: () => {
        throw new Error("Could not locate file: model.onnx (404)");
      },
    });
    h.send({ type: "load", config: config() });
    await h.until(() => h.sent.some((m) => m.type === "error"));
    expect(h.sent.at(-1)).toEqual({ type: "error", message: "Could not locate file: model.onnx (404)" });
  });

  it("asks for the files in the page's own folder, and asks nothing of the Hub, when they travel with the page", async () => {
    const h = harness();
    h.send({ type: "load", config: config({ local: { path: "/site/model/" } }) });
    await h.until(() => !!h.loaded());
    expect(h.env).toMatchObject({ allowLocalModels: true, allowRemoteModels: false, localModelPath: "/site/model/" });
    // The revision names a commit on the Hub; a folder has none.
    expect(h.calls[0].options.revision).toBeUndefined();
  });

  it("reads files the page holds in memory from the addresses it made for them, and says a file is missing when it is", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(String(url));
      return new Response("body", { status: 200 });
    });
    const h = harness();
    h.send({ type: "load", config: config({ memory: { "a/b/config.json": "blob:null/1", "a/b/onnx/m.onnx": "blob:null/2" } }) });
    await h.until(() => !!h.loaded());
    expect(h.env.localModelPath).toBe(MEMORY_BASE);
    const read = h.env.fetch as (url: string) => Promise<Response>;
    expect((await read(`${MEMORY_BASE}a/b/config.json`)).status).toBe(200);
    expect(fetched).toEqual(["blob:null/1"]);
    expect((await read(`${MEMORY_BASE}a/b/nothing.json`)).status).toBe(404);
    // Something that is not under the folder is an ordinary request.
    await read("https://example.com/x");
    expect(fetched.at(-1)).toBe("https://example.com/x");
  });

  it("is given the library's rewriting of quantized graphs switched off when the page says to", async () => {
    const h = harness();
    h.send({ type: "load", config: config({ safe: true }) });
    await h.until(() => !!h.loaded());
    expect(h.calls[0].options.session_options).toEqual({ extra: { session: { disable_quant_qdq: "1" } } });
  });

  it("keeps the browser's cache when it can be used and the page wants it", async () => {
    const h = harness();
    h.send({ type: "load", config: config({ browserCache: true }) });
    await h.until(() => !!h.loaded());
    // The scope has no cache here, which is the case in a sandboxed frame: it is not used even when asked for.
    expect(h.env.useBrowserCache).toBe(false);
  });
});

describe("asking the model", () => {
  const load = async (h: ReturnType<typeof harness>, patch: Partial<WorkerConfig>) => {
    h.send({ type: "load", config: config(patch) });
    await h.until(() => !!h.loaded());
  };
  const result = (h: ReturnType<typeof harness>, id: number) => h.sent.find((m) => m.type === "result" && m.id === id) as Extract<FromWorker, { type: "result" }> | undefined;

  it("sorts a text into labels the visitor gave, with the template and whether more than one can be true", async () => {
    const seen: unknown[][] = [];
    const h = harness({ make: () => (...args) => (seen.push(args), { sequence: "x", labels: ["sport", "tech"], scores: [0.7, 0.3] }) });
    await load(h, { task: "zero-shot-classification" });
    h.send({ type: "run", id: 1, input: { text: "a text", labels: ["tech", "sport"] }, options: { multi_label: true, hypothesis_template: "It is {}." } });
    await h.until(() => !!result(h, 1));
    expect(seen[0]).toEqual(["a text", ["tech", "sport"], { multi_label: true, hypothesis_template: "It is {}." }]);
    expect(result(h, 1)!.output).toEqual({ kind: "classes", items: [{ label: "sport", score: 0.7 }, { label: "tech", score: 0.3 }] });
  });

  it("gives a question and its passage, and the languages of a translation only when they are set", async () => {
    const seen: unknown[][] = [];
    const h = harness({ make: (call) => (...args) => (seen.push(args), call.task === "question-answering" ? { answer: "1889", score: 0.9 } : [{ translation_text: "Bonjour" }]) });
    await load(h, { task: "question-answering" });
    h.send({ type: "run", id: 1, input: { question: "When?", context: "It was in 1889." }, options: {} });
    await h.until(() => !!result(h, 1));
    expect(seen[0]).toEqual(["When?", "It was in 1889.", { top_k: 1 }]);
    expect(result(h, 1)!.output).toMatchObject({ kind: "answer", answer: "1889", start: 10, end: 14 });
    const t = harness({ make: () => (...args) => (seen.push(args), [{ translation_text: "Bonjour" }]) });
    await load(t, { task: "translation" });
    t.send({ type: "run", id: 1, input: { text: "Hello" }, options: { src_lang: "eng_Latn", tgt_lang: "", max_new_tokens: 99 } });
    await t.until(() => !!result(t, 1));
    expect(seen.at(-1)).toEqual(["Hello", { max_new_tokens: 99, src_lang: "eng_Latn" }]);
  });

  it("gives a speech model the sound in chunks, with the language and the timestamps only when asked", async () => {
    const seen: unknown[][] = [];
    const h = harness({ make: () => (...args) => (seen.push(args), { text: "hello", chunks: [{ text: "hello", timestamp: [0, 1] }] }) });
    await load(h, { task: "automatic-speech-recognition" });
    const audio = new Float32Array(10);
    h.send({ type: "run", id: 1, input: { audio }, options: { language: "french", translate: true, timestamps: true } });
    await h.until(() => !!result(h, 1));
    expect(seen[0]).toEqual([audio, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, language: "french", task: "translate" }]);
    h.send({ type: "run", id: 2, input: { audio }, options: {} });
    await h.until(() => !!result(h, 2));
    expect(seen[1][1]).toEqual({ chunk_length_s: 30, stride_length_s: 5, return_timestamps: false });
    h.send({ type: "run", id: 3, input: {}, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error" && m.id === 3));
    expect(h.sent.find((m) => m.type === "error" && m.id === 3)).toMatchObject({ message: "There is no sound to listen to." });
  });

  it("reads a picture as the library reads one, and asks for boxes as fractions", async () => {
    const seen: unknown[][] = [];
    const h = harness({ make: () => (...args) => (seen.push(args), [{ label: "cat", score: 0.9, box: { xmin: 0.1, ymin: 0.1, xmax: 0.5, ymax: 0.5 } }]) });
    await load(h, { task: "object-detection" });
    const blob = new Blob(["x"]);
    h.send({ type: "run", id: 1, input: { image: blob }, options: { threshold: 0.7 } });
    await h.until(() => !!result(h, 1));
    expect(seen[0]).toEqual([{ image: blob }, { threshold: 0.7, percentage: true }]);
    expect(result(h, 1)!.output).toMatchObject({ kind: "boxes", items: [{ label: "cat" }] });
    h.send({ type: "run", id: 2, input: {}, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error" && m.id === 2));
    expect(h.sent.find((m) => m.type === "error" && m.id === 2)).toMatchObject({ message: "There is no picture to read." });
  });

  it("writes a conversation piece by piece, hands the whole of it to the model, and stops when told", async () => {
    const seen: unknown[][] = [];
    let release = () => {};
    const h = harness({
      gpu: null,
      make: () => async (...args) => {
        seen.push(args);
        const streamer = h.streamers.at(-1)!;
        streamer.options.callback_function("Hel");
        streamer.options.callback_function("lo");
        await new Promise<void>((resolve) => (release = resolve));
        return [{ generated_text: [{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }] }];
      },
    });
    await load(h, { task: "text-generation" });
    const messages = [{ role: "system" as const, content: "Be brief." }, { role: "user" as const, content: "Hi" }];
    h.send({ type: "run", id: 7, input: { messages }, options: { mode: "chat", max_new_tokens: 20, temperature: 0.5 } });
    await h.until(() => h.sent.filter((m) => m.type === "token").length === 2);
    expect(h.sent.filter((m) => m.type === "token")).toEqual([{ type: "token", id: 7, text: "Hel" }, { type: "token", id: 7, text: "lo" }]);
    expect(seen[0][0]).toEqual(messages);
    expect(seen[0][1]).toMatchObject({ max_new_tokens: 20, do_sample: true, temperature: 0.5 });
    expect(seen[0][1]).not.toHaveProperty("return_full_text");
    h.send({ type: "stop", id: 7 });
    expect(h.stoppers[0].interrupted).toBe(true);
    release();
    await h.until(() => !!result(h, 7));
    expect(result(h, 7)!.output).toEqual({ kind: "text", text: "Hello" });
  });

  it("continues a text, without repeating it back, when the model is not made for conversation", async () => {
    const seen: unknown[][] = [];
    const h = harness({ gpu: null, make: () => (...args) => (seen.push(args), [{ generated_text: " there was a girl." }]) });
    await load(h, { task: "text-generation" });
    h.send({ type: "run", id: 1, input: { text: "Once upon a time," }, options: { mode: "complete" } });
    await h.until(() => !!result(h, 1));
    expect(seen[0][0]).toBe("Once upon a time,");
    expect(seen[0][1]).toMatchObject({ return_full_text: false });
    expect(result(h, 1)!.output).toEqual({ kind: "text", text: "there was a girl." });
  });

  it("answers an error with the run it belongs to, and says when no model is loaded", async () => {
    const h = harness({
      make: () => () => {
        throw new Error("boom");
      },
    });
    h.send({ type: "run", id: 1, input: { text: "x" }, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error"));
    expect(h.sent[0]).toEqual({ type: "error", id: 1, message: "The model is not loaded." });
    await load(h, {});
    h.send({ type: "run", id: 2, input: { text: "x" }, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error" && m.id === 2));
    expect(h.sent.find((m) => m.type === "error" && m.id === 2)).toEqual({ type: "error", id: 2, message: "boom" });
  });

  it("moves to the processor once, when a model that loaded on the chip fails to answer, and answers from there", async () => {
    let answers = 0;
    const h = harness({
      gpu: { fp16: true },
      make: (call) => () => {
        if (call.options.device === "webgpu" && ++answers === 1) throw new Error("GPU lost");
        return [{ label: "ok", score: 1 }];
      },
    });
    await load(h, { device: "webgpu" });
    h.send({ type: "run", id: 1, input: { text: "x" }, options: {} });
    await h.until(() => !!result(h, 1));
    expect(h.calls.map((c) => c.options.device)).toEqual(["webgpu", "wasm"]);
    expect(h.sent.filter((m) => m.type === "loaded")).toHaveLength(2);
    expect(h.sent.filter((m) => m.type === "loaded").at(-1)).toMatchObject({ device: "wasm", note: "The graphics chip could not run this model, so it runs on the processor instead." });
    expect(result(h, 1)!.output).toEqual({ kind: "classes", items: [{ label: "ok", score: 1 }] });
  });

  it("says what went wrong, and does not hide it behind a second try, when the processor fails too", async () => {
    const h = harness({
      make: () => () => {
        throw new Error("out of memory");
      },
    });
    await load(h, { device: "wasm" });
    h.send({ type: "run", id: 1, input: { text: "x" }, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error"));
    expect(h.sent.at(-1)).toEqual({ type: "error", id: 1, message: "out of memory" });
    expect(h.calls).toHaveLength(1);
  });

  it("lets go of the model when told to dispose", async () => {
    const h = harness();
    await load(h, {});
    h.send({ type: "dispose" });
    await h.until(() => h.disposed.length === 1);
    h.send({ type: "run", id: 1, input: { text: "x" }, options: {} });
    await h.until(() => h.sent.some((m) => m.type === "error"));
    expect(h.sent.at(-1)).toMatchObject({ message: "The model is not loaded." });
  });
});
