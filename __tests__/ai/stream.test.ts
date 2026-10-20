import { expect, it } from "vitest";
import { readAgentTurn } from "@/lib/ai/agent/stream";
const streamed = (frames: string[]) => new Response(new ReadableStream({ start(controller) { for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame)); controller.close(); } }), { headers: { "Content-Type": "text/event-stream" } });
it("reads split stream frames, forwards actual progress and requires a complete result", async () => {
  const progress: string[] = [];
  const result = await readAgentTurn(streamed(['data: {"type":"progress","message":"Planning"}\n', '\ndata: {"type":"result","result":{"data":{"kind":"plan"}}}\n\n']), message => progress.push(message));
  expect(progress).toEqual(["Planning"]); expect(result).toMatchObject({ data: { kind: "plan" } });
  await expect(readAgentTurn(streamed(['data: {"type":"progress","message":"Working"}\n\n']), () => {})).rejects.toThrow(/ended/);
  await expect(readAgentTurn(streamed(['data: {"type":"error","message":"Disabled"}\n\n']), () => {})).rejects.toThrow("Disabled");
});
