// Low-level SSE line/event parser. Each `data:` line from our agent route is
// one complete, already-parsed Anthropic stream event (or the literal
// "[DONE]" sentinel) — see app/api/studio/copilot/agent/route.ts. This layer
// only handles chunk-boundary reassembly; message accumulation lives in
// agent-loop.ts.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RawSSEEvent = Record<string, any>;

export async function* parseSSEStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<RawSSEEvent | "DONE"> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      // Normalize CRLF up front so "\n\n" boundary detection below also
      // catches "\r\n\r\n" — SSE permits either line ending.
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        for (const line of rawEvent.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          if (payload === "[DONE]") {
            yield "DONE";
            continue;
          }
          try {
            yield JSON.parse(payload);
          } catch {
            // Malformed/partial event split across chunks in an unexpected
            // way — skip rather than crash the whole turn.
          }
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
}
