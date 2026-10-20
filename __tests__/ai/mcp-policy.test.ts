import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effectivePolicy, agentControlsSchema, policyLayerSchema, restrictionsSchema } from "@/lib/ai/policy";
import { publishAiPolicy } from "@/lib/ai/policy-state";
import { setAiSwitch } from "@/lib/ai/switches";
import { callServerTool, connectServer, disconnectServer, getAllConnections } from "@/lib/copilot/mcp-client";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
const config = { name: "company", transport: "sse" as const, url: "https://mcp.company.test/sse", enabled: true };
const policy = (mode: "normal" | "industry-self-hosted" = "normal") => effectivePolicy(policyLayerSchema.parse({ mode }), null, restrictionsSchema.parse({}), agentControlsSchema.parse({}));
beforeEach(() => { installLocalStorageShim(); publishAiPolicy(null); });
afterEach(() => { disconnectServer(config.name); publishAiPolicy(null); uninstallLocalStorageShim(); vi.unstubAllGlobals(); });
it("blocks MCP connection and tool dispatch before network access when policy is unavailable, disabled, or internal-only", async () => {
  const network = vi.fn(); vi.stubGlobal("fetch", network);
  expect((await connectServer(config)).status).toBe("error");
  publishAiPolicy(policy()); setAiSwitch("copilot", false);
  expect((await connectServer(config)).error).toMatch(/turned off/);
  await expect(callServerTool(config.name, "write", {})).rejects.toThrow(/turned off/);
  setAiSwitch("copilot", true); publishAiPolicy(policy("industry-self-hosted"));
  expect((await connectServer(config)).error).toMatch(/industry policy/);
  expect(network).not.toHaveBeenCalled();
});
it("aborts a connecting MCP session when All AI is switched off", async () => {
  publishAiPolicy(policy());
  const network = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })));
  vi.stubGlobal("fetch", network);
  const connecting = connectServer(config);
  expect(network).toHaveBeenCalledOnce(); setAiSwitch("all", false);
  expect((await connecting).status).toBe("error"); expect(getAllConnections()).toEqual([]);
  expect(network.mock.calls[0][1].signal!.aborted).toBe(true);
});
it("rejects in-flight tools and closes SSE on disable without scheduling another request", async () => {
  publishAiPolicy(policy());
  let stream: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();
  const network = vi.fn(async (_url: string, init?: RequestInit) => {
    if (!init?.body) return new Response(new ReadableStream({ start(controller) { stream = controller; controller.enqueue(encoder.encode("event: endpoint\ndata: /rpc\n\n")); init?.signal?.addEventListener("abort", () => controller.close(), { once: true }); } }));
    const message = JSON.parse(String(init.body));
    if (message.method === "initialize" || message.method === "tools/list") stream.enqueue(encoder.encode(`data: ${JSON.stringify({ id: message.id, result: message.method === "tools/list" ? { tools: [{ name: "write" }] } : {} })}\n\n`));
    return new Response(null, { status: 202 });
  });
  vi.stubGlobal("fetch", network);
  expect((await connectServer(config)).status).toBe("connected");
  const tool = callServerTool(config.name, "write", {});
  setAiSwitch("copilot", false);
  await expect(tool).rejects.toThrow(/stopped/);
  const count = network.mock.calls.length;
  await expect(callServerTool(config.name, "write", {})).rejects.toThrow(/turned off/);
  expect(network).toHaveBeenCalledTimes(count); expect(getAllConnections()).toEqual([]);
});
