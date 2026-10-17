// The worker that runs a Hub model for a page: transformers.js is imported here, from its pinned address, and nowhere else, so the model's weights and the maths
// stay off the page's thread and a long answer never freezes it. The page sends `load`, then `run`; the worker answers `loaded`, `token` (text as it is written) and
// `result`, and tells `progress` while files download.
//
// Built by scripts/build-deploy-runtime.mjs as a classic script, which loads the library from its CDN with `import()`: a classic worker also starts from a page opened from disk, where
// a module worker made from a blob does not. The page's own copy of this file is the one in its bundle, so what runs in the Studio's preview is what ships.

import { chooseDevice, type DeviceChoice, type DeviceEnvironment } from "./device";
import { answerFrom, boxesFrom, entitySpans, generatedText, toScores, transcriptFrom } from "./output";
import type { FromWorker, HubOutput, RunInput, ToWorker, WorkerConfig } from "./protocol";
import type { HubOptionValue } from "../tasks";

export interface Scope {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  navigator?: { gpu?: { requestAdapter(): Promise<{ features?: { has(name: string): boolean } } | null> } };
  caches?: unknown;
}

// transformers.js has no types here: it is imported from an address at run time, and what is used of it is small and listed below.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Library = any;
type Pipeline = any;

/** The path that stands for the folder of weights when the page holds them in memory. No request is ever made to it. It is a path and not an address because the library looks for files in a folder only when it is given one. */
export const MEMORY_BASE = "/dlway-memory/model/";

/** A `fetch` that answers the library's requests for files under the memory folder from the addresses the page made for them. */
function memoryFetch(files: Record<string, string>): (input: string | URL, init?: unknown) => Promise<Response> {
  return async (input) => {
    const url = String(input);
    if (!url.startsWith(MEMORY_BASE)) return fetch(url);
    const address = files[decodeURI(url.slice(MEMORY_BASE.length))];
    return address ? fetch(address) : new Response(null, { status: 404 });
  };
}

const text = (value: HubOptionValue | undefined): string => (typeof value === "string" ? value.trim() : "");
const count = (value: HubOptionValue | undefined, fallback: number): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/**
 * Starts a worker on `scope`: it answers the page's messages until it is told to dispose. `loadLibrary` imports transformers.js from the address the page gives; a test gives
 * a library of its own.
 */
export function startWorker(scope: Scope, loadLibrary: (url: string) => Promise<Library>): void {
  const post = (message: FromWorker) => scope.postMessage(message);

  let library: Library | null = null;
  let pipe: Pipeline | null = null;
  let config: WorkerConfig | null = null;
  let choice: DeviceChoice | null = null;
  let stopper: { interrupt(): void } | null = null;
  let fellBack = false;

  async function describeEnvironment(): Promise<DeviceEnvironment> {
    try {
      const adapter = await scope.navigator?.gpu?.requestAdapter();
      return { gpu: !!adapter, fp16: !!adapter?.features?.has("shader-f16") };
    } catch {
      return { gpu: false, fp16: false };
    }
  }

  /** Whether the browser's Cache API can be used from here: a sandboxed frame throws when it is even looked at. */
  function cacheUsable(): boolean {
    try {
      return typeof scope.caches !== "undefined" && !!scope.caches;
    } catch {
      return false;
    }
  }

  let lastProgress = 0;
  function onProgress(info: { status?: string; file?: string; loaded?: number; total?: number }): void {
    const now = Date.now();
    // A download reports many times a second; the page needs a few.
    if (info.status === "progress" && now - lastProgress < 120) return;
    if (info.status === "progress") lastProgress = now;
    post({ type: "progress", status: info.status ?? "", file: info.file, loaded: info.loaded, total: info.total });
  }

  async function load(next: WorkerConfig, forced?: DeviceChoice): Promise<void> {
    const started = performance.now();
    config = next;
    if (!library) library = await loadLibrary(next.library);
    const { env, pipeline } = library;
    const memory = next.memory !== null;
    const local = next.local !== null || memory;
    env.allowLocalModels = local;
    env.allowRemoteModels = !local;
    if (next.local) env.localModelPath = next.local.path;
    if (next.memory) {
      env.localModelPath = MEMORY_BASE;
      env.fetch = memoryFetch(next.memory);
    }
    const caches = next.browserCache && cacheUsable();
    env.useBrowserCache = caches;
    env.useWasmCache = caches;

    const wanted = forced ?? chooseDevice({ task: next.task, device: next.device, dtype: next.dtype }, await describeEnvironment());
    const build = (c: DeviceChoice) =>
      pipeline(next.task, next.modelId, {
        device: c.device,
        dtype: c.dtype,
        ...(next.revision && !local ? { revision: next.revision } : {}),
        ...(next.safe ? { session_options: { extra: { session: { disable_quant_qdq: "1" } } } } : {}),
        progress_callback: onProgress,
      });
    let used = wanted;
    let note = wanted.note;
    try {
      await pipe?.dispose?.();
      pipe = await build(wanted);
    } catch (error) {
      // A GPU that cannot run this model is not the visitor's problem: the processor can.
      if (wanted.device !== "webgpu") throw error;
      used = { device: "wasm", dtype: next.dtype.cpu };
      note = "The graphics chip could not run this model, so it runs on the processor instead.";
      pipe = await build(used);
    }
    choice = used;
    post({
      type: "loaded",
      device: used.device,
      dtype: used.dtype,
      ms: performance.now() - started,
      samplingRate: pipe?.processor?.feature_extractor?.config?.sampling_rate ?? null,
      maskToken: pipe?.tokenizer?.mask_token ?? null,
      ...(note ? { note } : {}),
    });
  }

  async function image(input: RunInput): Promise<unknown> {
    if (!input.image) throw new Error("There is no picture to read.");
    return library.RawImage.fromBlob(input.image);
  }

  /** Runs the task on one input and gives the answer in the page's form. */
  async function execute(id: number, input: RunInput, options: Record<string, HubOptionValue>): Promise<HubOutput> {
    const task = config?.task;
    switch (task) {
      case "text-classification":
        return { kind: "classes", items: toScores(await pipe(input.text ?? "", { top_k: count(options.top_k, 3) })) };
      case "fill-mask":
        return { kind: "classes", items: toScores(await pipe(input.text ?? "", { top_k: count(options.top_k, 5) })) };
      case "zero-shot-classification":
        return {
          kind: "classes",
          items: toScores(await pipe(input.text ?? "", input.labels ?? [], { multi_label: options.multi_label === true, ...(text(options.hypothesis_template) ? { hypothesis_template: text(options.hypothesis_template) } : {}) })),
        };
      case "token-classification": {
        const source = input.text ?? "";
        return { kind: "entities", text: source, spans: entitySpans(source, await pipe(source, { aggregation_strategy: "simple", ignore_labels: ["O"] })) };
      }
      case "question-answering": {
        const context = input.context ?? "";
        return answerFrom(context, await pipe(input.question ?? "", context, { top_k: 1 }));
      }
      case "summarization":
        return { kind: "text", text: generatedText(await pipe(input.text ?? "", { max_new_tokens: count(options.max_new_tokens, 128) }), "summary_text") };
      case "translation": {
        const from = text(options.src_lang);
        const to = text(options.tgt_lang);
        return { kind: "text", text: generatedText(await pipe(input.text ?? "", { max_new_tokens: count(options.max_new_tokens, 256), ...(from ? { src_lang: from } : {}), ...(to ? { tgt_lang: to } : {}) }), "translation_text") };
      }
      case "text-generation": {
        const interruptable = new library.InterruptableStoppingCriteria();
        stopper = interruptable;
        const temperature = count(options.temperature, 0.7);
        const generation = {
          max_new_tokens: count(options.max_new_tokens, 256),
          do_sample: temperature > 0,
          temperature,
          stopping_criteria: interruptable,
          streamer: new library.TextStreamer(pipe.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: (piece: string) => post({ type: "token", id, text: piece }) }),
        };
        try {
          if (options.mode === "complete") return { kind: "text", text: generatedText(await pipe(input.text ?? "", { ...generation, return_full_text: false })) };
          return { kind: "text", text: generatedText(await pipe(input.messages ?? [{ role: "user", content: input.text ?? "" }], generation)) };
        } finally {
          stopper = null;
        }
      }
      case "image-classification":
        return { kind: "classes", items: toScores(await pipe(await image(input), { top_k: count(options.top_k, 5) })) };
      case "zero-shot-image-classification":
        return { kind: "classes", items: toScores(await pipe(await image(input), input.labels ?? [], { ...(text(options.hypothesis_template) ? { hypothesis_template: text(options.hypothesis_template) } : {}) })) };
      case "image-to-text":
        return { kind: "text", text: generatedText(await pipe(await image(input), { max_new_tokens: count(options.max_new_tokens, 64) })) };
      case "object-detection":
        return { kind: "boxes", items: boxesFrom(await pipe(await image(input), { threshold: count(options.threshold, 0.5), percentage: true })) };
      case "automatic-speech-recognition": {
        if (!input.audio) throw new Error("There is no sound to listen to.");
        const language = text(options.language);
        return transcriptFrom(
          await pipe(input.audio, {
            chunk_length_s: 30,
            stride_length_s: 5,
            return_timestamps: options.timestamps === true,
            ...(language ? { language } : {}),
            ...(options.translate === true ? { task: "translate" } : {}),
          }),
        );
      }
      case "audio-classification": {
        if (!input.audio) throw new Error("There is no sound to listen to.");
        return { kind: "classes", items: toScores(await pipe(input.audio, { top_k: count(options.top_k, 5) })) };
      }
      default:
        throw new Error(`The page does not know the task "${task}".`);
    }
  }

  async function run(id: number, input: RunInput, options: Record<string, HubOptionValue>): Promise<void> {
    if (!pipe || !config) throw new Error("The model is not loaded.");
    const started = performance.now();
    let output: HubOutput;
    try {
      output = await execute(id, input, options);
    } catch (error) {
      // A model that loaded on the GPU and then fails on its first answer is tried once more on the processor.
      if (choice?.device !== "webgpu" || fellBack) throw error;
      fellBack = true;
      await load(config, { device: "wasm", dtype: config.dtype.cpu, note: "The graphics chip could not run this model, so it runs on the processor instead." });
      output = await execute(id, input, options);
    }
    post({ type: "result", id, output, ms: performance.now() - started });
  }

  scope.onmessage = (event) => {
    const message = event.data;
    const fail = (id: number | undefined, error: unknown) => post({ type: "error", ...(id === undefined ? {} : { id }), message: error instanceof Error ? error.message : String(error) });
    switch (message.type) {
      case "load":
        fellBack = false;
        void load(message.config).catch((error) => fail(undefined, error));
        break;
      case "run":
        void run(message.id, message.input, message.options).catch((error) => fail(message.id, error));
        break;
      case "stop":
        stopper?.interrupt();
        break;
      case "dispose":
        void Promise.resolve(pipe?.dispose?.()).finally(() => {
          pipe = null;
        });
        break;
    }
  };
}

// In a worker, start. (A test starts its own, on a scope it makes, with `startWorker`.)
if (typeof (globalThis as { importScripts?: unknown }).importScripts === "function") startWorker(self as unknown as Scope, (url) => import(/* @vite-ignore */ url));
