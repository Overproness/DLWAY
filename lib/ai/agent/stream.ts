/** Bounded SSE consumer with a JSON fallback for compatible gateways and deterministic fixtures. */
export async function readAgentTurn(response: Response, progress: (message: string) => void): Promise<Record<string, unknown>> {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) return response.json();
  if (!response.body) throw new Error("The model stream is unavailable.");
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = "", bytes = 0;
  try {
    while (true) {
      const next = await reader.read(); if (next.done) break;
      bytes += next.value.byteLength; if (bytes > 2 * 1024 * 1024) throw new Error("The model response exceeded its permitted size.");
      buffer += decoder.decode(next.value, { stream: true }).replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        const raw = frame.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (!raw) continue;
        const event = JSON.parse(raw);
        if (event.type === "progress") progress(String(event.message));
        if (event.type === "error") throw new Error(event.message ?? "Model planning failed.");
        if (event.type === "result") return event.result;
      }
    }
    throw new Error("The model stream ended before a validated plan was received.");
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
