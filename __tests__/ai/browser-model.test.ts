// The in-browser model route (M12, Route 2): what the worker is asked and answers, Offline AI refusing a download, stopping, and the canvas copilot using it with the same checks.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { BROWSER_MODEL, browserModelOn, chatInBrowser, setBrowserModelOn, setBrowserModelWorkerForTests } from "@/lib/ai/local/browserModel";
import { browserCommandSchema, readModelAnswer } from "@/lib/ai/canvas/modelCommands";
import { setOfflineAi } from "@/lib/ai/offline";
import { canvasVocabulary } from "@/lib/ai/canvas/vocabulary";

type Message = Record<string, unknown>;
function worker(reply: (message: Message) => Message[] | "hang") {
  const asked: Message[] = [];
  let terminated = false;
  const made = () => {
    const w = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as Message;
        asked.push(m);
        const replies = reply(m);
        if (replies === "hang") return;
        queueMicrotask(() => replies.forEach((r) => w.onmessage?.({ data: { id: m.id, ...r } } as MessageEvent)));
      },
      terminate() {
        terminated = true;
      },
    };
    return w;
  };
  return { made, asked, terminated: () => terminated };
}

const LAYERS = [{ id: "i", name: "Input", type: "input" }, { id: "d", name: "Dense 1", type: "dense" }, { id: "o", name: "Output", type: "output" }];
const SCHEMA = browserCommandSchema(LAYERS, canvasVocabulary());
const request = { model: BROWSER_MODEL.label, system: "sys", user: "add dropout after Dense 1", schema: SCHEMA as unknown as Record<string, unknown>, schemaName: "canvas_edits" };

describe("the model in the browser", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => {
    setBrowserModelWorkerForTests(null);
    uninstallLocalStorageShim();
  });

  it("is off until turned on", () => {
    expect(browserModelOn()).toBe(false);
    setBrowserModelOn(true);
    expect(browserModelOn()).toBe(true);
    setBrowserModelOn(false);
    expect(browserModelOn()).toBe(false);
  });

  it("asks the worker with the shape, and reads its JSON back", async () => {
    const w = worker((m) => [{ type: "progress", progress: 0.5, text: "half" }, { type: "done", result: m.type === "complete" ? '{"commands":[{"op":"add","layer":"Dropout","after":"Dense 1"}]}' : true }]);
    setBrowserModelWorkerForTests(w.made);
    const progress: string[] = [];
    const answer = await chatInBrowser(request, { progress: (_, text) => progress.push(text) });
    expect(w.asked.at(-1)).toMatchObject({ type: "complete", model: BROWSER_MODEL.id, schema: request.schema, messages: [{ role: "system", content: "sys" }, { role: "user", content: request.user }] });
    expect(progress).toContain("half");
    const layers = [{ id: "d", name: "Dense 1", type: "dense" }];
    expect(readModelAnswer(answer.json, layers, canvasVocabulary())).toMatchObject({ status: "commands" });
  });

  it("does not download with Offline AI on, but uses what is already there", async () => {
    setOfflineAi(true);
    const missing = worker((m) => [{ type: "done", result: m.type === "cached" ? false : "{}" }]);
    setBrowserModelWorkerForTests(missing.made);
    await expect(chatInBrowser(request)).rejects.toThrow(/not downloaded yet/);
    expect(missing.asked.map((m) => m.type)).toEqual(["cached"]);
    const kept = worker((m) => [{ type: "done", result: m.type === "cached" ? true : '{"commands":[],"reply":"ok"}' }]);
    setBrowserModelWorkerForTests(kept.made);
    await expect(chatInBrowser(request)).resolves.toMatchObject({ json: { reply: "ok" } });
  });

  it("stops by ending the worker, and says what went wrong in the worker", async () => {
    const hung = worker(() => "hang");
    setBrowserModelWorkerForTests(hung.made);
    const controller = new AbortController();
    const pending = chatInBrowser(request, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toThrow("Stopped.");
    expect(hung.terminated()).toBe(true);
    setBrowserModelWorkerForTests(worker(() => [{ type: "error", message: "No WebGPU here." }]).made);
    await expect(chatInBrowser(request)).rejects.toThrow("No WebGPU here.");
  });

  it("stops a model that never answers, instead of waiting for ever", async () => {
    vi.useFakeTimers();
    try {
      const silent = worker((m) => (m.type === "load" ? [{ type: "done", result: true }] : "hang"));
      setBrowserModelWorkerForTests(silent.made);
      const refused = expect(chatInBrowser(request)).rejects.toThrow("did not answer");
      await vi.advanceTimersByTimeAsync(181_000);
      await refused;
      expect(silent.terminated()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("has a shape the in-browser grammar can read: no list of types, and no maxItems (either one makes it never answer)", () => {
    const text = JSON.stringify(SCHEMA);
    expect(text).not.toContain('"type":[');
    expect(text).not.toContain("maxItems");
  });

  it("has a shape with one branch for each operation the canvas reads", () => {
    const branches = SCHEMA.properties.commands.items.anyOf as unknown as { properties: Record<string, { const?: string; enum?: string[] }> }[];
    expect(branches.map((branch) => branch.properties.op.const)).toEqual(["add", "block", "remove", "set", "connect", "disconnect", "rename", "training"]);
    // the names the canvas has, and the kinds it can add: not names a model makes up
    expect(branches[2].properties.layer.enum).toEqual(["Input", "Dense 1", "Output"]);
    expect(branches[0].properties.layer.enum).toContain("Dropout");
    expect(branches[0].properties.layer.enum).not.toContain("Dense 1");
  });
});
