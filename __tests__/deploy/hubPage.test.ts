// @vitest-environment jsdom
// The page of a Hugging Face model, drawn in a DOM with a worker that answers from a script: the form each task needs, what is sent to the worker, how each kind of answer is
// shown, a model that is asked for before it is downloaded, a failure told in words, and the engine between the page and the worker.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asMemoryFiles } from "@/lib/deploy/bundle/files";
import { buildHubBundle } from "@/lib/deploy/hub/bundle";
import { startingSource } from "@/lib/deploy/hub/start";
import type { HubSource } from "@/lib/deploy/hub/source";
import type { HubTaskId } from "@/lib/deploy/hub/tasks";
import { mountHub, explainError, type HubHandle } from "@/lib/deploy/hub/runtime/app";
import { createEngine, type WorkerLike } from "@/lib/deploy/hub/runtime/engine";
import type { FromWorker, HubOutput, RunInput, ToWorker } from "@/lib/deploy/hub/runtime/protocol";
import { parseHubFacts } from "@/lib/deploy/hub/facts";
import { hubRuntimeFromDisk } from "./helpers";

/** A worker that answers from a script, the way the real one answers from the library. */
class ScriptedWorker implements WorkerLike {
  sent: ToWorker[] = [];
  private message: ((event: MessageEvent<FromWorker>) => void)[] = [];
  private error: ((event: ErrorEvent) => void)[] = [];
  terminated = false;
  constructor(private script: (message: ToWorker, reply: (m: FromWorker) => void) => void) {}
  postMessage(message: ToWorker) {
    this.sent.push(message);
    setTimeout(() => this.script(message, (m) => this.emit(m)), 0);
  }
  addEventListener(type: "message" | "error", listener: never) {
    if (type === "message") this.message.push(listener);
    else this.error.push(listener);
  }
  terminate() {
    this.terminated = true;
  }
  emit(m: FromWorker) {
    for (const l of this.message) l({ data: m } as MessageEvent<FromWorker>);
  }
  crash(text: string) {
    for (const l of this.error) l({ message: text } as ErrorEvent);
  }
}

const loaded = (extra: Partial<Extract<FromWorker, { type: "loaded" }>> = {}): FromWorker => ({ type: "loaded", device: "wasm", dtype: "q8", ms: 12, samplingRate: 16000, maskToken: "[MASK]", ...extra });

/** Loads, then answers each run with `answer`. */
const answering = (answer: HubOutput | ((input: RunInput, id: number) => HubOutput), extra: Partial<Extract<FromWorker, { type: "loaded" }>> = {}) =>
  (message: ToWorker, reply: (m: FromWorker) => void) => {
    if (message.type === "load") {
      reply({ type: "progress", status: "progress", file: "onnx/model_quantized.onnx", loaded: 5, total: 10 });
      reply(loaded(extra));
    } else if (message.type === "run") reply({ type: "result", id: message.id, output: typeof answer === "function" ? answer(message.input, message.id) : answer, ms: 7 });
  };

let mounted: { root: HTMLElement; handle: HubHandle; worker: ScriptedWorker } | null = null;

async function open(task: HubTaskId, script: ConstructorParameters<typeof ScriptedWorker>[0], patch: Partial<HubSource> = {}, options: { modelId?: string; facts?: Record<string, unknown> | null; app?: unknown; autoLoad?: boolean } = {}) {
  const modelId = options.modelId ?? "Xenova/test-model";
  const facts = options.facts === null ? null : parseHubFacts(modelId, { id: modelId, sha: "0123456789abcdef0123456789abcdef01234567", pipeline_tag: task, config: { model_type: "bert" }, siblings: [{ rfilename: "config.json", size: 10 }, { rfilename: "onnx/model_quantized.onnx", size: 10_000_000 }], ...(options.facts ?? {}) });
  const source: HubSource = { ...startingSource(modelId, task, facts), ...patch };
  const bundle = await buildHubBundle({ source, name: "Test page", app: options.app, runtime: await hubRuntimeFromDisk(), facts });
  const root = document.createElement("div");
  document.body.append(root);
  let worker!: ScriptedWorker;
  const handle = await mountHub(root, {
    files: asMemoryFiles(bundle.files),
    workerUrl: "blob:scripted",
    autoLoad: options.autoLoad,
    createWorker: () => (worker = new ScriptedWorker(script)),
    fullPage: false,
    reportHeight: false,
  });
  mounted = {
    root,
    handle,
    // The worker is made when the model is first needed, which a large one is not until asked.
    get worker() {
      return worker;
    },
  };
  return mounted;
}

const settle = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
};
const q = <T extends Element = HTMLElement>(selector: string) => mounted!.root.querySelector<T>(selector);
const text = (selector: string) => q(selector)?.textContent ?? null;
const type = (selector: string, value: string) => {
  const node = q<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  node.value = value;
  node.dispatchEvent(new Event("input", { bubbles: true }));
};
const press = async (selector: string, until: () => boolean) => {
  q<HTMLButtonElement>(selector)!.click();
  await settle(until);
};
const runs = () => mounted!.worker.sent.filter((m): m is Extract<ToWorker, { type: "run" }> => m.type === "run");

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  // jsdom draws nothing: the page's sample picture is a blob all the same.
  (vi.spyOn(HTMLCanvasElement.prototype, "getContext") as unknown as { mockReturnValue(value: unknown): void }).mockReturnValue({ fillRect() {}, beginPath() {}, arc() {}, fill() {}, set fillStyle(_: string) {} });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback: BlobCallback) => callback(new Blob(["png"], { type: "image/png" })));
});
afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  vi.restoreAllMocks();
});

describe("the form each task needs", () => {
  it("asks for a text and the labels, and sends both", async () => {
    await open("zero-shot-classification", answering({ kind: "classes", items: [{ label: "tech", score: 0.8 }, { label: "sport", score: 0.2 }] }));
    expect(q("[data-input^=text]")).not.toBeNull();
    expect(q("[data-input^=labels]")).not.toBeNull();
    // Without labels it says what is missing, and asks nothing of the model.
    type("[data-input^=text]", "The new phone is fast");
    await press("[data-action=run]", () => !!q("[data-notes] .error"));
    expect(text("[data-notes] .error")).toBe("Enter at least two labels, separated by commas.");
    expect(runs()).toHaveLength(0);
    type("[data-input^=labels]", "tech, sport, , tech");
    await press("[data-action=run]", () => !!q("[data-output=classes]"));
    expect(runs()[0].input).toEqual({ text: "The new phone is fast", labels: ["tech", "sport"] });
    expect(text("[data-output=classes] .big")).toBe("tech");
    expect(text("[data-output=classes] .meta")).toBe("80.0% sure");
    expect(mounted!.root.querySelectorAll("[data-output=classes] .row")).toHaveLength(2);
  });

  it("asks for a question and a passage, and shows the answer in the passage", async () => {
    await open("question-answering", answering((input) => ({ kind: "answer", answer: "1889", score: 0.9, context: input.context!, start: input.context!.indexOf("1889"), end: input.context!.indexOf("1889") + 4 })));
    type("[data-input^=question]", "When was it finished?");
    await press("[data-action=run]", () => !!q("[data-notes] .error"));
    expect(text("[data-notes] .error")).toBe("Enter the passage the answer is in.");
    type("[data-input^=context]", "It was finished in 1889.");
    await press("[data-action=run]", () => !!q("[data-output=answer]"));
    expect(runs()[0].input).toEqual({ question: "When was it finished?", context: "It was finished in 1889." });
    expect(text("[data-output=answer] .big")).toBe("1889");
    expect(text("mark.entity")).toBe("1889");
    expect(text(".passage")).toBe("It was finished in 1889.");
  });

  it("marks the names it found in the text, one colour to a kind, and says when it found none", async () => {
    await open("token-classification", answering((input) => ({ kind: "entities", text: input.text!, spans: [{ start: 0, end: 5, label: "PER", score: 0.99 }, { start: 15, end: 21, label: "LOC", score: 0.98 }] })));
    type("[data-input^=text]", "Sarah lives in London.");
    await press("[data-action=run]", () => !!q("[data-output=entities]"));
    const marks = Array.from(mounted!.root.querySelectorAll("mark.entity"));
    expect(marks.map((m) => m.getAttribute("data-label"))).toEqual(["PER", "LOC"]);
    expect(marks[0].firstChild?.textContent).toBe("Sarah");
    expect(marks[0].getAttribute("style")).not.toBe(marks[1].getAttribute("style"));
    expect(mounted!.root.querySelector("[data-output=entities]")!.textContent).toContain("Sarah");
    mounted!.handle.destroy();
    mounted!.root.remove();
    await open("token-classification", answering({ kind: "entities", text: "x", spans: [] }));
    type("[data-input^=text]", "nothing here");
    await press("[data-action=run]", () => !!q(".empty") && /No names/.test(text(".empty") ?? ""));
    expect(text("[data-results] .empty")).toBe("No names, places or organisations found.");
  });

  it("offers the languages of a model that translates between many, English into French to start, and sends the ones chosen", async () => {
    await open("translation", answering({ kind: "text", text: "Bonjour" }), {}, { modelId: "Xenova/nllb-200-distilled-600M", facts: { config: { model_type: "m2m_100" } } });
    const from = q<HTMLSelectElement>("select[data-input^=from]")!;
    const to = q<HTMLSelectElement>("select[data-input^=to]")!;
    expect([from.value, to.value]).toEqual(["eng_Latn", "fra_Latn"]);
    to.value = "deu_Latn";
    to.dispatchEvent(new Event("change", { bubbles: true }));
    type("[data-input^=text]", "Good morning");
    await press("[data-action=run]", () => !!q("[data-output=text]"));
    expect(runs()[0].options).toMatchObject({ src_lang: "eng_Latn", tgt_lang: "deu_Latn" });
    expect(text("[data-output=text] .written")).toBe("Bonjour");
  });

  it("asks for no languages from a model that translates one pair", async () => {
    await open("translation", answering({ kind: "text", text: "x" }), {}, { modelId: "Xenova/opus-mt-en-fr", facts: { config: { model_type: "marian" } } });
    expect(q("select")).toBeNull();
  });

  it("holds a conversation, writing the answer as it comes and sending the whole of it each time", async () => {
    const script = (message: ToWorker, reply: (m: FromWorker) => void) => {
      if (message.type === "load") reply(loaded());
      else if (message.type === "run") {
        const asked = message.input.messages!.at(-1)!.content;
        reply({ type: "token", id: message.id, text: "You " });
        reply({ type: "token", id: message.id, text: "said " });
        reply({ type: "result", id: message.id, output: { kind: "text", text: `You said ${asked}` }, ms: 5 });
      }
    };
    await open("text-generation", script, { options: { mode: "chat", system: "Be brief.", max_new_tokens: 64, temperature: 0.7 } });
    expect(q("[data-chat]")).toBeNull();
    type("textarea", "hello");
    await press("[data-action=run]", () => mounted!.root.querySelectorAll(".bubble.assistant").length === 1 && text(".bubble.assistant") === "You said hello");
    expect(runs()[0].input.messages).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "hello" },
    ]);
    expect(Array.from(mounted!.root.querySelectorAll(".bubble"), (b) => [b.className, b.textContent])).toEqual([
      ["bubble user", "hello"],
      ["bubble assistant", "You said hello"],
    ]);
    expect(q<HTMLTextAreaElement>("textarea")!.value).toBe("");
    type("textarea", "again");
    await press("[data-action=run]", () => mounted!.root.querySelectorAll(".bubble").length === 4 && text(".bubble.assistant:last-child") === "You said again");
    expect(runs()[1].input.messages!.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
  });

  it("continues a text for a model that is not made to follow instructions", async () => {
    await open("text-generation", answering({ kind: "text", text: " there was a girl." }), { options: { mode: "complete", system: "", max_new_tokens: 32, temperature: 0.7 } });
    expect(q("[data-chat]")).toBeNull();
    type("[data-input^=text]", "Once upon a time,");
    await press("[data-action=run]", () => !!q("[data-output=text]"));
    expect(runs()[0].input).toEqual({ text: "Once upon a time," });
  });

  it("puts the missing word in the blank the model uses, and tells the visitor which it is", async () => {
    await open("fill-mask", answering({ kind: "classes", items: [{ label: "capital", score: 0.9 }] }), {}, { app: { examples: [{ label: "Capital", values: { text: "Paris is the {mask} of France." } }] } });
    await settle(() => !!mounted!.handle && !!q(".status") && /Ready/.test(text(".status") ?? ""));
    expect(q(".hint")!.textContent).toBe("Put [MASK] where a word is missing.");
    await press("[data-example=Capital]", () => !!q("[data-output=classes]"));
    expect(runs()[0].input.text).toBe("Paris is the [MASK] of France.");
  });

  it("asks for a sound, and says so when there is none", async () => {
    await open("automatic-speech-recognition", answering({ kind: "transcript", text: "hello", chunks: [] }), {}, { modelId: "Xenova/whisper-tiny.en", facts: { config: { model_type: "whisper" } } });
    expect(q("input[data-input=sound]")).not.toBeNull();
    // An English-only model has no language to choose.
    expect(q("select")).toBeNull();
    await press("[data-action=run]", () => !!q("[data-notes] .error"));
    expect(text("[data-notes] .error")).toBe("Choose a sound file or record one first.");
    expect(runs()).toHaveLength(0);
  });

  it("offers a language to a speech model that hears many", async () => {
    await open("automatic-speech-recognition", answering({ kind: "transcript", text: "hello", chunks: [] }), {}, { modelId: "Xenova/whisper-small", facts: { config: { model_type: "whisper" } } });
    const select = q<HTMLSelectElement>("select")!;
    expect(select.options[0].textContent).toBe("Detect it");
    expect(select.querySelector("option[value=french]")).not.toBeNull();
  });

  it("asks for a picture, and draws a box on it for each thing found", async () => {
    await open("object-detection", answering({ kind: "boxes", items: [{ label: "cat", score: 0.98, box: { xmin: 0.1, ymin: 0.2, xmax: 0.5, ymax: 0.8 } }] }));
    expect(q("input[data-input=picture]")).not.toBeNull();
    await press("[data-action=run]", () => !!q("[data-notes] .error"));
    expect(text("[data-notes] .error")).toBe("Choose a picture.");
  });
});

describe("the answers", () => {
  it("shows a box where the model found something, as a share of the picture", async () => {
    // The picture is put in the form the way a drop puts it there; jsdom cannot decode it, which the page does not need to.
    await open("object-detection", answering({ kind: "boxes", items: [{ label: "cat", score: 0.98, box: { xmin: 0.1, ymin: 0.2, xmax: 0.5, ymax: 0.8 } }] }));
    const file = q<HTMLInputElement>("input[data-input=picture]")!;
    Object.defineProperty(file, "files", { value: [new File(["x"], "cat.png", { type: "image/png" })] });
    file.dispatchEvent(new Event("change", { bubbles: true }));
    await press("[data-action=run]", () => !!q(".box"));
    const box = q(".box")!;
    expect(box.getAttribute("data-label")).toBe("cat");
    expect(box.style.left).toBe("10%");
    expect(box.style.top).toBe("20%");
    expect(box.style.width).toBe("40%");
    expect(box.style.height).toBe("60%");
    expect(box.textContent).toContain("98.0%");
    expect(runs()[0].input.image).toBeInstanceOf(Blob);
  });

  it("shows what was said, and when each part was", async () => {
    const out: HubOutput = { kind: "transcript", text: "And so my fellow Americans", chunks: [{ text: " And so", start: 0, end: 2.5 }, { text: " my fellow Americans", start: 2.5, end: 8 }] };
    const { root } = await open("automatic-speech-recognition", answering(out), {}, { modelId: "Xenova/whisper-tiny.en" });
    // A sound is handed in without decoding it: jsdom has no audio, and the page asks the browser to decode.
    const file = q<HTMLInputElement>("input[data-input=sound]")!;
    Object.defineProperty(file, "files", { value: [new File(["x"], "a.wav", { type: "audio/wav" })] });
    file.dispatchEvent(new Event("change", { bubbles: true }));
    const { renderOutput } = await import("@/lib/deploy/hub/runtime/render");
    root.append(renderOutput(out, mounted!.handle.spec, mounted!.handle.manifest.strings, null));
    expect(Array.from(root.querySelectorAll(".chunks li"), (li) => li.textContent?.replace(/\s+/g, " ").trim())).toEqual(["0:00.0–0:02.5 And so", "0:02.5–0:08.0 my fellow Americans"]);
  });

  it("writes what a model wrote as text, never as markup", async () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</' + "script>";
    await open("summarization", answering({ kind: "text", text: evil }));
    type("[data-input^=text]", "A long text");
    await press("[data-action=run]", () => !!q("[data-output=text]"));
    expect(text("[data-output=text] .written")).toBe(evil);
    expect(mounted!.root.querySelector("img[src=x]")).toBeNull();
    expect(mounted!.root.querySelector("script")).toBeNull();
  });

  it("says the model is unsure when the page says to", async () => {
    await open("text-classification", answering({ kind: "classes", items: [{ label: "maybe", score: 0.4 }] }), {}, { app: { lowConfidence: { below: 0.6, message: "Not very sure." } } });
    type("[data-input^=text]", "hmm");
    await press("[data-action=run]", () => !!q("[data-output=classes]"));
    expect(text("[data-output=classes] .warn")).toBe("Not very sure.");
  });

  it("shows a failure in words a visitor can act on", async () => {
    const script = (message: ToWorker, reply: (m: FromWorker) => void) => {
      if (message.type === "load") reply(loaded());
      else if (message.type === "run") reply({ type: "error", id: message.id, message: "Failed to fetch" });
    };
    await open("text-classification", script);
    type("[data-input^=text]", "hi");
    await press("[data-action=run]", () => !!q("[data-notes] .error"));
    expect(text("[data-notes] .error")).toBe("The model could not be downloaded. Check the connection and try again.");
  });
});

describe("loading the model", () => {
  it("loads a small model when the page opens, shows how far it has got, and says where it runs", async () => {
    await open("text-classification", answering({ kind: "classes", items: [] }));
    await settle(() => /Ready/.test(text(".status") ?? ""));
    expect(text(".status [role=status]")).toBe("Ready. Running on WebAssembly.");
    expect(q("[data-action=load]")!.hidden).toBe(true);
    expect(mounted!.worker.sent[0]).toMatchObject({ type: "load", config: { task: "text-classification", modelId: "Xenova/test-model", revision: "0123456789abcdef0123456789abcdef01234567", dtype: { cpu: "q8", gpu: "q8" }, library: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.2.0", local: null, memory: null } });
  });

  it("tells a visitor when the model had to run on the processor instead", async () => {
    await open("text-classification", answering({ kind: "classes", items: [] }, { note: "The graphics chip could not run this model, so it runs on the processor instead." }));
    await settle(() => /Ready/.test(text(".status") ?? ""));
    expect(text(".status [role=status]")).toBe("Ready. Running on WebAssembly. The graphics chip could not run this model, so it runs on the processor instead.");
  });

  it("waits to be asked before it downloads a large model, and says how large it is", async () => {
    const big = { siblings: [{ rfilename: "config.json", size: 10 }, { rfilename: "onnx/model_quantized.onnx", size: 120 * 1024 * 1024 }] };
    await open("text-classification", answering({ kind: "classes", items: [] }), {}, { facts: big });
    await new Promise((r) => setTimeout(r, 30));
    expect(mounted!.worker?.sent ?? []).toHaveLength(0);
    expect(q("[data-action=load]")!.textContent).toBe("Load the model (120 MB)");
    await press("[data-action=load]", () => /Ready/.test(text(".status") ?? ""));
    expect(mounted!.worker.sent[0].type).toBe("load");
  });

  it("loads the model when the first question is asked, if it has not been", async () => {
    const big = { siblings: [{ rfilename: "config.json", size: 10 }, { rfilename: "onnx/model_quantized.onnx", size: 120 * 1024 * 1024 }] };
    await open("text-classification", answering({ kind: "classes", items: [{ label: "x", score: 1 }] }), {}, { facts: big });
    type("[data-input^=text]", "hello");
    await press("[data-action=run]", () => !!q("[data-output=classes]"));
    expect(mounted!.worker.sent.map((m) => m.type)).toEqual(["load", "run"]);
  });

  it("tells a visitor why the model could not load, and lets them try again", async () => {
    let attempts = 0;
    const script = (message: ToWorker, reply: (m: FromWorker) => void) => {
      if (message.type !== "load") return;
      attempts++;
      if (attempts === 1) reply({ type: "error", message: "Could not locate file: 'https://huggingface.co/x/y/resolve/main/onnx/model_quantized.onnx' (404)" });
      else reply(loaded());
    };
    await open("text-classification", script);
    await settle(() => !!q(".status .error"));
    expect(text(".status .error")).toMatch(/A file of Xenova\/test-model could not be found/);
    expect(q("[data-action=load]")!.textContent).toBe("Try again");
    await press("[data-action=load]", () => /Ready/.test(text(".status") ?? ""));
    expect(attempts).toBe(2);
  });

  it("explains the library's errors in terms of what the visitor can do", () => {
    expect(explainError("Unauthorized access to file: 401", "a/b")).toMatch(/needs a Hugging Face login/);
    expect(explainError("Unsupported model type: foo", "a/b")).toMatch(/does not support this kind of model/);
    expect(explainError("Aborted(). Build with -sASSERTIONS; out of memory", "a/b")).toMatch(/more memory/);
    expect(explainError("something odd", "a/b")).toBe("something odd");
  });
});

describe("redrawing and testing", () => {
  it("redraws from a new description without loading again, and keeps what was typed", async () => {
    await open("text-classification", answering({ kind: "classes", items: [{ label: "x", score: 1 }] }));
    type("[data-input^=text]", "keep this");
    await settle(() => /Ready/.test(text(".status") ?? ""));
    mounted!.handle.update({ page: { title: "A new title" }, look: { accent: "#00aa00" } });
    expect(text("h1")).toBe("A new title");
    expect(q<HTMLTextAreaElement>("[data-input^=text]")!.value).toBe("keep this");
    expect(mounted!.worker.sent.filter((m) => m.type === "load")).toHaveLength(1);
  });

  it("shows an answer on the page as it is drawn when the answer arrives, when the page was redrawn while the model was thinking", async () => {
    const script = (message: ToWorker, reply: (m: FromWorker) => void) => {
      if (message.type === "load") reply(loaded());
      else if (message.type === "run") setTimeout(() => reply({ type: "result", id: message.id, output: { kind: "classes", items: [{ label: "late", score: 0.9 }] }, ms: 40 }), 60);
    };
    await open("text-classification", script);
    await settle(() => /Ready/.test(text(".status") ?? ""));
    type("[data-input^=text]", "hello");
    q<HTMLButtonElement>("[data-action=run]")!.click();
    await settle(() => q("[data-action=run]")!.textContent === "Running…");
    // The Studio's preview redraws the page, as it does when the model has loaded or the person changes a word.
    mounted!.handle.update({ page: { title: "Redrawn" } });
    expect(text("h1")).toBe("Redrawn");
    expect(q("[data-action=run]")!.textContent).toBe("Running…");
    await settle(() => !!q("[data-output=classes]"));
    expect(text("[data-output=classes] .big")).toBe("late");
    expect(q("[data-action=run]")!.textContent).toBe("Run");
    expect(q<HTMLButtonElement>("[data-action=run]")!.disabled).toBe(false);
  });

  it("asks the model a question of its own and says what it answered", async () => {
    await open("zero-shot-classification", answering({ kind: "classes", items: [{ label: "weather", score: 0.9 }] }));
    const report = await mounted!.handle.selfTest();
    expect(report).toMatchObject({ ok: true, device: "wasm", summary: "weather (90.0%)" });
    expect(runs().at(-1)!.input).toMatchObject({ labels: ["weather", "sport", "music"] });
  });

  it("reports a model that does not answer", async () => {
    const script = (message: ToWorker, reply: (m: FromWorker) => void) => {
      if (message.type === "load") reply(loaded());
      else if (message.type === "run") reply({ type: "error", id: message.id, message: "boom" });
    };
    await open("image-classification", script);
    const report = await mounted!.handle.selfTest();
    expect(report.ok).toBe(false);
    expect(report.error).toBe("boom");
  });

  it("gives back what is in the form, for the builder to keep as an example", async () => {
    await open("question-answering", answering({ kind: "answer", answer: "", score: 0, context: "", start: -1, end: -1 }));
    type("[data-input^=question]", "Who?");
    type("[data-input^=context]", "Sarah did.");
    expect(mounted!.handle.entered().values).toEqual({ question: "Who?", context: "Sarah did." });
  });
});

describe("the engine between the page and the worker", () => {
  const make = (script: ConstructorParameters<typeof ScriptedWorker>[0]) => {
    const worker = new ScriptedWorker(script);
    return { worker, engine: createEngine(worker) };
  };
  const config = { task: "t", modelId: "a/b", revision: null, dtype: { cpu: "q8", gpu: "fp32" }, device: "auto" as const, library: "x", local: null, memory: null, browserCache: true };

  it("loads once however many ask, and answers each run to its own asker", async () => {
    const { worker, engine } = make(answering((input) => ({ kind: "text", text: `echo ${input.text}` })));
    const progress: string[] = [];
    const [a, b] = await Promise.all([engine.load(config, (p) => progress.push(p.status)), engine.load(config)]);
    expect(a).toBe(b);
    expect(worker.sent.filter((m) => m.type === "load")).toHaveLength(1);
    expect(progress).toEqual(["progress"]);
    const [one, two] = await Promise.all([engine.run({ text: "1" }, {}), engine.run({ text: "2" }, {})]);
    expect([one.output, two.output]).toEqual([{ kind: "text", text: "echo 1" }, { kind: "text", text: "echo 2" }]);
  });

  it("hands text over as it is written, and stops a run on request", async () => {
    const { worker, engine } = make((message, reply) => {
      if (message.type === "run") {
        reply({ type: "token", id: message.id, text: "a" });
        reply({ type: "token", id: message.id, text: "b" });
        reply({ type: "result", id: message.id, output: { kind: "text", text: "ab" }, ms: 1 });
      }
    });
    const pieces: string[] = [];
    const done = engine.run({ text: "x" }, {}, (t) => pieces.push(t));
    engine.stop();
    await done;
    expect(pieces).toEqual(["a", "b"]);
    expect(worker.sent.map((m) => m.type)).toEqual(["run", "stop"]);
    engine.stop();
    expect(worker.sent).toHaveLength(2);
  });

  it("rejects what the worker could not do, and every ask after the worker itself has stopped", async () => {
    const { worker, engine } = make((message, reply) => {
      if (message.type === "load") reply({ type: "error", message: "no network" });
    });
    await expect(engine.load(config)).rejects.toThrow("no network");
    // A failed load can be asked for again.
    await expect(engine.load(config)).rejects.toThrow("no network");
    const pending = engine.run({ text: "x" }, {});
    worker.crash("The worker threw");
    await expect(pending).rejects.toThrow("The worker threw");
    await expect(engine.run({ text: "y" }, {})).rejects.toThrow("The worker threw");
    await expect(engine.load(config)).rejects.toThrow("The worker threw");
  });

  it("stops the worker when the page is closed", async () => {
    const { worker, engine } = make(answering({ kind: "text", text: "" }));
    engine.dispose();
    expect(worker.terminated).toBe(true);
    expect(worker.sent.at(-1)).toEqual({ type: "dispose" });
  });
});
