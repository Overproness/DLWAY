// An "Anthropic-compatible" Copilot provider: another service that answers Anthropic's Messages API at an address of its own (Kimi Code's documented
// endpoint, a gateway in front of Claude). The agent loop (tool use) runs on it unchanged; only the address, the key and the model name differ.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateAgentProxyRequest } from "../../lib/copilot/agentProxyRequest";
import { fallbackModel, needsBaseUrl, providerRoute, speaksAnthropic } from "../../lib/copilot/providerRoute";

const base = { apiKey: "key", model: "k3-256k", system: [], messages: [], tools: [], maxTokens: 4096 };

describe("validateAgentProxyRequest", () => {
  it("still wants Anthropic's own keys and claude- model ids for the Anthropic provider", () => {
    expect(validateAgentProxyRequest({ ...base })).toEqual({ ok: false, error: "Missing or malformed Anthropic API key" });
    expect(validateAgentProxyRequest({ ...base, apiKey: "sk-ant-abc" })).toEqual({ ok: false, error: "Invalid model id" });
    expect(validateAgentProxyRequest({ ...base, apiKey: "sk-ant-abc", model: "claude-sonnet-5" })).toMatchObject({ ok: true, value: { provider: "anthropic" } });
    // a request that names no provider is an Anthropic one, as before
    expect(validateAgentProxyRequest({ ...base, apiKey: "sk-ant-abc", model: "claude-sonnet-5", provider: "something-else" })).toMatchObject({ ok: true, value: { provider: "anthropic" } });
  });

  it("takes another service's key and model name for an Anthropic-compatible provider, once it has an address", () => {
    const ok = validateAgentProxyRequest({ ...base, provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/" });
    expect(ok).toMatchObject({ ok: true, value: { provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/", model: "k3-256k", apiKey: "key" } });
    expect(validateAgentProxyRequest({ ...base, provider: "anthropic-compatible" })).toEqual({ ok: false, error: "Missing or invalid baseUrl for the Anthropic-compatible provider" });
    expect(validateAgentProxyRequest({ ...base, provider: "anthropic-compatible", baseUrl: "ftp://x" })).toMatchObject({ ok: false });
    expect(validateAgentProxyRequest({ ...base, provider: "anthropic-compatible", baseUrl: "https://x", apiKey: "  " })).toEqual({ ok: false, error: "Missing API key" });
    expect(validateAgentProxyRequest({ ...base, provider: "anthropic-compatible", baseUrl: "https://x", model: " " })).toEqual({ ok: false, error: "Missing model id" });
  });

  it("keeps the OpenAI-compatible rules as they were", () => {
    expect(validateAgentProxyRequest({ ...base, provider: "openai-compatible" })).toEqual({ ok: false, error: "Missing or invalid baseUrl for the OpenAI-compatible provider" });
    expect(validateAgentProxyRequest({ ...base, provider: "openai-compatible", baseUrl: "https://api.moonshot.ai/v1", model: "kimi-k2-0905-preview" })).toMatchObject({ ok: true, value: { provider: "openai-compatible" } });
  });

  it("holds every provider to the same limits on the messages, the tools and the output size", () => {
    const compatible = { ...base, provider: "anthropic-compatible", baseUrl: "https://x" };
    expect(validateAgentProxyRequest({ ...compatible, messages: "no" })).toEqual({ ok: false, error: "messages must be an array" });
    expect(validateAgentProxyRequest({ ...compatible, tools: Array.from({ length: 65 }, () => ({})) })).toMatchObject({ ok: false });
    expect(validateAgentProxyRequest({ ...compatible, system: "no" })).toEqual({ ok: false, error: "system must be an array of text blocks" });
    expect(validateAgentProxyRequest({ ...compatible, messages: [{ role: "user", content: "x".repeat(2 * 1024 * 1024) }] })).toEqual({ ok: false, error: "messages payload too large" });
    expect(validateAgentProxyRequest({ ...compatible, maxTokens: 10 })).toMatchObject({ ok: true, value: { maxTokens: 1024 } });
    expect(validateAgentProxyRequest({ ...compatible, maxTokens: 10_000_000 })).toMatchObject({ ok: true, value: { maxTokens: 64000 } });
  });
});

describe("providerRoute", () => {
  it("lets the tool-use loop run on Anthropic and on a service that answers its API, but not on a chat-completions one", () => {
    expect(speaksAnthropic("anthropic")).toBe(true);
    expect(speaksAnthropic("anthropic-compatible")).toBe(true);
    expect(speaksAnthropic("openai-compatible")).toBe(false);
    expect(speaksAnthropic(undefined)).toBe(true);
  });

  it("sends the base URL only for the providers that have one", () => {
    expect(needsBaseUrl("anthropic")).toBe(false);
    expect(providerRoute({ provider: "anthropic", baseUrl: "https://api.openai.com/v1" })).toEqual({ provider: "anthropic" });
    expect(providerRoute({ provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/" })).toEqual({ provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/" });
    expect(providerRoute({ provider: "openai-compatible", baseUrl: "https://api.moonshot.ai/v1" })).toEqual({ provider: "openai-compatible", baseUrl: "https://api.moonshot.ai/v1" });
  });

  it("asks a custom provider for a summary or a sub-task with the model typed in settings, not Claude's default", () => {
    expect(fallbackModel({ provider: "anthropic", model: "claude-opus-4" }, "claude-sonnet-5")).toBe("claude-sonnet-5");
    expect(fallbackModel({ provider: "anthropic-compatible", model: " k3-256k " }, "claude-sonnet-5")).toBe("k3-256k");
    expect(fallbackModel({ provider: "anthropic-compatible", model: "" }, "claude-sonnet-5")).toBe("claude-sonnet-5");
  });
});

// ── the route: the SDK is pointed at the address, after the same SSRF check as the other custom provider ──

const sdk = { constructed: [] as Record<string, unknown>[], streamed: [] as Record<string, unknown>[] };

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status?: number;
    headers?: Record<string, string>;
  }
  class Anthropic {
    static APIError = APIError;
    messages = {
      stream: (params: Record<string, unknown>) => {
        sdk.streamed.push(params);
        return (async function* () {
          yield { type: "message_start", message: { id: "m" } };
          yield { type: "message_stop" };
        })();
      },
    };
    constructor(options: Record<string, unknown>) {
      sdk.constructed.push(options);
    }
  }
  return { default: Anthropic };
});
vi.mock("@/lib/api-auth", () => ({ requireUser: async () => ({ ok: true, user: { id: "u1" } }) }));
vi.mock("@/lib/ai/server-policy", async original => {
  const actual = await original<typeof import("@/lib/ai/server-policy")>();
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  return { ...actual, getServerAiPolicy: async () => effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({})) };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => true }));
const guarded: string[] = [];
vi.mock("@/lib/net/ssrf-guard", () => ({
  assertSafeExternalUrl: async (url: string) => {
    guarded.push(url);
    return url.includes("169.254") ? { ok: false, error: "private address" } : { ok: true };
  },
  allowPrivateHostsFor: () => false,
}));

async function post(body: unknown) {
  const { POST } = await import("../../app/api/studio/copilot/agent/route");
  const { NextRequest } = await import("next/server");
  return POST(new NextRequest("http://localhost/api/studio/copilot/agent", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
}

describe("the agent route with an Anthropic-compatible provider", () => {
  beforeEach(() => {
    sdk.constructed.length = 0;
    sdk.streamed.length = 0;
    guarded.length = 0;
  });

  it("calls the SDK at the base URL it was given, with that service's key and model, and relays the stream", async () => {
    const response = await post({ ...base, provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/", tools: [{ name: "t" }] });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain("message_start");
    expect(text).toContain("[DONE]");
    expect(guarded).toEqual(["https://api.kimi.ai/coding"]); // the address is checked before the server calls it, without its trailing slash
    expect(sdk.constructed).toEqual([expect.objectContaining({ apiKey: "key", baseURL: "https://api.kimi.ai/coding", fetch: expect.any(Function) })]);
    expect(sdk.streamed[0]).toMatchObject({ model: "k3-256k", max_tokens: 4096, tools: [{ name: "t" }] });
  });

  it("refuses an address the SSRF guard turns down, before calling anything", async () => {
    const response = await post({ ...base, provider: "anthropic-compatible", baseUrl: "http://169.254.169.254/latest" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid baseUrl: private address" });
    expect(sdk.constructed).toEqual([]);
  });

  it("leaves the Anthropic provider exactly as it was: no base URL, Anthropic's own key and model", async () => {
    const response = await post({ ...base, apiKey: "sk-ant-abc", model: "claude-sonnet-5" });
    expect(response.status).toBe(200);
    await response.text();
    expect(sdk.constructed).toEqual([expect.objectContaining({ apiKey: "sk-ant-abc", fetch: expect.any(Function) })]);
    expect(sdk.constructed[0]).not.toHaveProperty("baseURL");
    expect(guarded).toEqual([]);
  });

  it("answers a request that fails validation with a 400 and what was wrong", async () => {
    const response = await post({ ...base, provider: "anthropic-compatible" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/baseUrl/);
  });
});

describe("the chat route with an Anthropic-compatible provider", () => {
  beforeEach(() => {
    guarded.length = 0;
    vi.unstubAllGlobals();
  });

  async function chat(settings: Record<string, unknown>) {
    const { POST } = await import("../../app/api/studio/copilot/route");
    const { NextRequest } = await import("next/server");
    return POST(new NextRequest("http://localhost/api/studio/copilot", { method: "POST", body: JSON.stringify({ settings, messages: [{ role: "user", content: "hi" }] }), headers: { "content-type": "application/json" } }));
  }

  it("asks the Messages endpoint under the base URL, with the service's key, after the SSRF check", async () => {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}\n\n', { status: 200 });
    });
    const response = await chat({ provider: "anthropic-compatible", baseUrl: "https://api.kimi.ai/coding/", apiKey: "k", model: "k3-256k", maxTokens: 512 });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("hello");
    expect(guarded).toEqual(["https://api.kimi.ai/coding"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.kimi.ai/coding/v1/messages");
    expect(calls[0].headers["x-api-key"]).toBe("k");
    expect(calls[0].body).toMatchObject({ model: "k3-256k", max_tokens: 512, stream: true });
  });

  it("refuses an address the guard turns down, without calling it", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const response = await chat({ provider: "anthropic-compatible", baseUrl: "http://169.254.169.254", apiKey: "k", model: "m" });
    expect(response.status).toBe(400);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("still calls Anthropic's own address for the Anthropic provider", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response("", { status: 200 });
    });
    await (await chat({ provider: "anthropic", apiKey: "sk-ant-x", model: "claude-sonnet-5" })).text();
    expect(urls).toEqual(["https://api.anthropic.com/v1/messages"]);
  });
});
