// What the agent loop may run, and what it keeps: a model can name any tool it likes, but only the ones a request offered are run (plan mode and restricted
// subagents rely on that), and a chat-completions model's reasoning is shown but not sent back.

import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMockContext } from "./mock-context";

vi.mock("@/lib/account-store", () => ({
  useAccountStore: { getState: () => ({ getValidToken: async () => "tok" }) },
  getAISettings: () => ({}),
}));

const { runAgentTurn, NOOP_LOOP_CALLBACKS } = await import("../../lib/copilot/agent-loop");

const sse = (events: unknown[]) => new Response(`${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
const toolCall = (name: string, input: unknown) => [
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "call_1", name } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "tool_use" } },
];
const words = (text: string) => [
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "hmm" } },
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 1, delta: { type: "text_delta", text } },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: 50, output_tokens: 7 } },
];

function turn(planMode: boolean, applyChanges = vi.fn(async () => {})) {
  const ctx = makeMockContext({ applyChanges });
  return {
    applyChanges,
    run: runAgentTurn({
      userInput: "do it", priorApiMessages: [], model: "m", apiKey: "k", maxTokens: 100, maxIterations: 4, planMode, ctx,
      toolAvailability: { pythonAvailable: false, gitAvailable: false }, systemPromptParams: { projectName: "p", files: {} },
      callbacks: NOOP_LOOP_CALLBACKS, signal: new AbortController().signal,
    }),
  };
}

describe("the cost of a turn", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is nothing for a model on this machine, and priced for a service", async () => {
    const run = (baseUrl: string) => {
      vi.stubGlobal("fetch", vi.fn(async () => sse(words("done"))));
      return runAgentTurn({
        userInput: "hi", priorApiMessages: [], model: "some-model", apiKey: "k", maxTokens: 100, maxIterations: 1, planMode: false, ctx: makeMockContext(),
        toolAvailability: { pythonAvailable: false, gitAvailable: false }, systemPromptParams: { projectName: "p", files: {} },
        provider: "openai-compatible", baseUrl, callbacks: NOOP_LOOP_CALLBACKS, signal: new AbortController().signal,
      });
    };
    expect((await run("http://127.0.0.1:11434/v1")).cost.totalCost).toBe(0);
    expect((await run("https://api.example.com/v1")).cost.totalCost).toBeGreaterThan(0);
  });
});

describe("a tool the request did not offer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is not run: a write named in plan mode changes nothing, and the model is told why", async () => {
    const replies = [sse(toolCall("write_file", { path: "a.js", content: "x" })), sse(words("ok"))];
    vi.stubGlobal("fetch", vi.fn(async () => replies.shift()!));
    const { run, applyChanges } = turn(true);
    const result = await run;
    expect(applyChanges).not.toHaveBeenCalled();
    const answered = result.apiMessages[2].content[0];
    expect(answered).toMatchObject({ type: "tool_result", is_error: true });
    expect(answered.content).toMatch(/"write_file" is not available/);
  });

  it("keeps the words and the counts of a reply, and not its unsigned reasoning", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse(words("done"))));
    const result = await turn(false).run;
    expect(result.apiMessages[1].content).toEqual([{ type: "text", text: "done" }]);
    expect(result.usage).toMatchObject({ inputTokens: 50, outputTokens: 7 });
  });
});
