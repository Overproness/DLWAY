import { describe, it, expect } from "vitest";
import { parseSSEStream } from "../../lib/copilot/sse";

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let i = 0;
  return new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(encoder.encode(chunks[i++]));
      } else {
        controller.close();
      }
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events = [];
  for await (const event of parseSSEStream(stream)) events.push(event);
  return events;
}

describe("parseSSEStream", () => {
  it("parses a single complete event", async () => {
    const events = await collect(streamFromChunks([`data: ${JSON.stringify({ type: "ping" })}\n\n`]));
    expect(events).toEqual([{ type: "ping" }]);
  });

  it("reassembles an event split across multiple chunks", async () => {
    const payload = JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 5 } } });
    const full = `data: ${payload}\n\n`;
    const mid = Math.floor(full.length / 2);
    const events = await collect(streamFromChunks([full.slice(0, mid), full.slice(mid)]));
    expect(events).toHaveLength(1);
    expect((events[0] as Record<string, unknown>).type).toBe("message_start");
  });

  it("handles CRLF line endings", async () => {
    const events = await collect(streamFromChunks([`data: ${JSON.stringify({ type: "ping" })}\r\n\r\n`]));
    expect(events).toEqual([{ type: "ping" }]);
  });

  it("yields the DONE sentinel for [DONE]", async () => {
    const events = await collect(streamFromChunks(["data: [DONE]\n\n"]));
    expect(events).toEqual(["DONE"]);
  });

  it("parses multiple events across chunk boundaries without dropping any", async () => {
    const e1 = `data: ${JSON.stringify({ type: "a" })}\n\n`;
    const e2 = `data: ${JSON.stringify({ type: "b" })}\n\n`;
    const combined = e1 + e2;
    const events = await collect(streamFromChunks([combined.slice(0, 10), combined.slice(10)]));
    expect(events).toEqual([{ type: "a" }, { type: "b" }]);
  });

  it("skips malformed JSON without crashing the stream", async () => {
    const events = await collect(
      streamFromChunks([`data: {not valid json}\n\n`, `data: ${JSON.stringify({ type: "ok" })}\n\n`]),
    );
    expect(events).toEqual([{ type: "ok" }]);
  });

  it("passes through a proxy_error event", async () => {
    const events = await collect(
      streamFromChunks([`data: ${JSON.stringify({ type: "proxy_error", error: { message: "boom" } })}\n\n`]),
    );
    expect((events[0] as Record<string, unknown>).type).toBe("proxy_error");
  });
});
