// Copilot with Offline AI on (M12): the page calls the model on this computer itself, and the agent loop reads its answer like any other.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_MODEL_KEY, LOCAL_MODEL_NAME_KEY, OFFLINE_AI_KEY } from "../../lib/ai/offline";
import { NOOP_LOOP_CALLBACKS, streamRequest } from "../../lib/copilot/agent-loop";
import { localChatResponse, NO_LOCAL_MODEL, offlineCopilotTarget } from "../../lib/copilot/offlineLocal";

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };

const sse = (chunks: unknown[]) =>
  new Response(chunks.map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });

function connect() {
  memory.set(OFFLINE_AI_KEY, "on");
  memory.set(LOCAL_MODEL_KEY, "http://127.0.0.1:11434");
  memory.set(LOCAL_MODEL_NAME_KEY, "qwen2.5:7b");
}

beforeEach(() => {
  memory.clear();
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

const request = { apiKey: "", model: "claude", system: [{ type: "text", text: "S" }], messages: [{ role: "user", content: "list the files" }], tools: [{ name: "list_files", description: "d", input_schema: { type: "object" } }], maxTokens: 100 };

describe("the model Copilot uses", () => {
  it("is none while Offline AI is off, and an error when it is on with nothing connected", () => {
    expect(offlineCopilotTarget(storage)).toBeNull();
    memory.set(OFFLINE_AI_KEY, "on");
    expect(() => offlineCopilotTarget(storage)).toThrow(NO_LOCAL_MODEL);
    connect();
    expect(offlineCopilotTarget(storage)).toEqual({ origin: "http://127.0.0.1:11434", model: "qwen2.5:7b" });
  });
});

describe("an agent request with Offline AI on", () => {
  it("goes to the server on this computer with no key, and its tool call is read", async () => {
    connect();
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return sse([
        { choices: [{ delta: { content: "Looking." } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "list_files", arguments: "{}" } }] } }] },
        // Some servers say "stop" here; the tool still has to run.
        { choices: [{ delta: {}, finish_reason: "stop" }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } },
        "[DONE]",
      ]);
    }));

    const text: string[] = [];
    const result = await streamRequest(request, { ...NOOP_LOOP_CALLBACKS, onTextDelta: (delta) => text.push(delta) }, new AbortController().signal);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(calls[0].init.credentials).toBe("omit");
    expect(JSON.stringify(calls[0].init.headers)).not.toMatch(/authorization/i);
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toMatchObject({ model: "qwen2.5:7b", stream: true, reasoning_effort: "none" });
    expect(body.tools[0].function.name).toBe("list_files");
    expect(text.join("")).toBe("Looking.");
    expect(result.stopReason).toBe("tool_use");
    expect(result.content[1]).toMatchObject({ type: "tool_use", id: "call_1", name: "list_files", input: {} });
    expect(result.usage).toMatchObject({ inputTokens: 12, outputTokens: 5 });
  });

  it("says what to check when the server cannot be reached, and names a model it does not have", async () => {
    connect();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(streamRequest(request, NOOP_LOOP_CALLBACKS, new AbortController().signal)).rejects.toThrow(/OLLAMA_ORIGINS/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("model not found", { status: 404 })));
    await expect(localChatResponse({ origin: "http://127.0.0.1:11434", model: "nope" }, [], {})).rejects.toThrow(/no model called “nope”/);
  });
});
