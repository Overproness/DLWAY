import { describe, it, expect, vi } from "vitest";
import { toOpenAIMessages, toOpenAITools, createOpenAIToAnthropicAdapter, postChat } from "../../lib/copilot/provider-adapter";

describe("toOpenAIMessages", () => {
  it("joins system blocks into one system message", () => {
    const out = toOpenAIMessages([{ type: "text", text: "rule one" }, { type: "text", text: "rule two" }], []);
    expect(out[0]).toEqual({ role: "system", content: "rule one\n\nrule two" });
  });

  it("converts an assistant tool_use block into a tool_calls entry", () => {
    const out = toOpenAIMessages(
      [],
      [{ role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "read_file", input: { path: "a.py" } }] }],
    );
    expect(out[0].role).toBe("assistant");
    expect(out[0].tool_calls?.[0]).toEqual({
      id: "call_1",
      type: "function",
      function: { name: "read_file", arguments: JSON.stringify({ path: "a.py" }) },
    });
  });

  it("splits a combined tool_result user message into one OpenAI tool message per result", () => {
    const out = toOpenAIMessages(
      [],
      [
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "call_1", content: "ok" },
            { type: "tool_result", tool_use_id: "call_2", content: "also ok" },
          ],
        },
      ],
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual({ role: "tool", tool_call_id: "call_1", content: "ok" });
    expect(out[1]).toEqual({ role: "tool", tool_call_id: "call_2", content: "also ok" });
  });

  it("converts image blocks to OpenAI image_url parts", () => {
    const out = toOpenAIMessages(
      [],
      [{ role: "user", content: [{ type: "image", source: { media_type: "image/png", data: "abc123" } }] }],
    );
    expect(out[0].content).toEqual([{ type: "image_url", image_url: { url: "data:image/png;base64,abc123" } }]);
  });
});

describe("toOpenAITools", () => {
  it("wraps tool definitions in the function-calling shape", () => {
    const out = toOpenAITools([{ name: "read_file", description: "Read a file", input_schema: { type: "object" } }]);
    expect(out).toEqual([
      { type: "function", function: { name: "read_file", description: "Read a file", parameters: { type: "object" } } },
    ]);
  });
});

describe("createOpenAIToAnthropicAdapter", () => {
  it("emits message_start once, then text deltas, then stop events on finish_reason", () => {
    const adapter = createOpenAIToAnthropicAdapter();
    const e1 = adapter.feed({ choices: [{ delta: { content: "Hello" } }] });
    expect(e1.map((e) => e.type)).toEqual(["message_start", "content_block_start", "content_block_delta"]);

    const e2 = adapter.feed({ choices: [{ delta: { content: " world" } }] });
    expect(e2.map((e) => e.type)).toEqual(["content_block_delta"]);

    const e3 = adapter.feed({ choices: [{ delta: {}, finish_reason: "stop" }] });
    expect(e3.map((e) => e.type)).toEqual(["content_block_stop", "message_delta", "message_stop"]);
    expect(e3.find((e) => e.type === "message_delta")?.delta.stop_reason).toBe("end_turn");
  });

  it("emits tool_use blocks for streamed tool_calls and maps stop_reason to tool_use", () => {
    const adapter = createOpenAIToAnthropicAdapter();
    adapter.feed({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read_file", arguments: "" } }] } }] });
    const e2 = adapter.feed({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":"a' } }] } }] });
    expect(e2[0].type).toBe("content_block_delta");
    expect(e2[0].delta.type).toBe("input_json_delta");

    const e3 = adapter.feed({ choices: [{ delta: {}, finish_reason: "tool_calls" }] });
    const msgDelta = e3.find((e) => e.type === "message_delta");
    expect(msgDelta?.delta.stop_reason).toBe("tool_use");
  });

  it("shows a model's reasoning as thinking, so a reply that is all reasoning is not empty", () => {
    const adapter = createOpenAIToAnthropicAdapter();
    const events = adapter.feed({ choices: [{ delta: { reasoning: "Let me see." } }] });
    expect(events.map((e) => e.type)).toEqual(["message_start", "content_block_start", "content_block_delta"]);
    expect(events[1].content_block.type).toBe("thinking");
    expect(events[2].delta).toEqual({ type: "thinking_delta", thinking: "Let me see." });
    expect(adapter.feed({ choices: [{ delta: {}, finish_reason: "stop" }] }).map((e) => e.type)).toEqual(["content_block_stop", "message_delta", "message_stop"]);
  });

  it("passes on token counts that arrive after the answer", () => {
    const adapter = createOpenAIToAnthropicAdapter();
    adapter.feed({ choices: [{ delta: { content: "hi" }, finish_reason: "stop" }] });
    expect(adapter.feed({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 12 } })).toEqual([{ type: "message_delta", delta: {}, usage: { input_tokens: 900, output_tokens: 12 } }]);
  });
});

describe("postChat", () => {
  it("asks again without the extra fields when a server refuses them, and only then", async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      bodies.push(body);
      return new Response("", { status: "reasoning_effort" in body ? 400 : 200 });
    }));
    try {
      expect((await postChat("http://x/v1/chat/completions", { method: "POST" }, { model: "m" }, { reasoning_effort: "none" })).status).toBe(200);
      expect(bodies).toEqual([{ model: "m", reasoning_effort: "none" }, { model: "m" }]);
      bodies.length = 0;
      await postChat("http://x/v1/chat/completions", { method: "POST" }, { model: "m" }, {});
      expect(bodies).toEqual([{ model: "m" }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
