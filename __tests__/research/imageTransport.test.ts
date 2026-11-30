// Giving a model a page image: the wire format of each provider's protocol, the reply, the budget, and the
// route that sits in front of it (authentication, limits, what an image may be).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { generateImageText, imageRequest } from "@/lib/ai/providers/transport";
import { IMAGE_TOKEN_RESERVE } from "@/lib/ai/image-limits";
import type { AIConnection } from "@/lib/ai/types";
import { RESEARCH_LIMITS } from "@/lib/research/limits";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), auth: vi.fn(), limit: vi.fn(), reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/net/safe-fetch", () => ({ safeFetch: mocks.fetch }));
vi.mock("@/lib/api-auth", () => ({ requireUser: mocks.auth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: mocks.limit }));
vi.mock("@/lib/ai/server-policy", async (original) => {
  const actual = await original<typeof import("@/lib/ai/server-policy")>();
  const { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } = await import("@/lib/ai/policy");
  return { ...actual, getServerAiPolicy: async () => effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({})) };
});
vi.mock("@/lib/ai/server-usage", () => ({ reserveAiUsage: mocks.reserve, settleAiUsage: mocks.settle }));

const connection = (provider: AIConnection["provider"], maxTokens = 512): AIConnection => ({ provider, baseUrl: "", model: "test-model", apiKey: "test-only-key", maxTokens });
const image = { mime: "image/jpeg" as const, base64: "/9j/4AAQSkZJRg==" };
const jpegBase64 = (bytes = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes - 4, 7)]).toString("base64");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ ok: true, user: { id: "test" } });
  mocks.limit.mockReturnValue(true);
  mocks.reserve.mockResolvedValue("reservation");
});

describe("imageRequest", () => {
  it("gives Anthropic a base64 image block before the instruction", () => {
    const request = imageRequest(connection("anthropic"), "system words", "read it", image);
    expect(request.endpoint).toBe("https://api.anthropic.com/v1/messages");
    expect(request.headers["x-api-key"]).toBe("test-only-key");
    expect(request.body).toMatchObject({ model: "test-model", system: "system words", max_tokens: 512 });
    expect(request.body.messages).toEqual([{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.base64 } }, { type: "text", text: "read it" }] }]);
    expect(request.body).not.toHaveProperty("output_config"); // a transcription is plain text, not a schema
  });

  it("gives OpenAI Responses an input_image with a data URL, and does not store the request", () => {
    const request = imageRequest(connection("openai"), "system words", "read it", image);
    expect(request.endpoint).toBe("https://api.openai.com/v1/responses");
    expect(request.headers.Authorization).toBe("Bearer test-only-key");
    expect(request.body).toMatchObject({ instructions: "system words", store: false, max_output_tokens: 512 });
    expect(request.body.input).toEqual([{ role: "user", content: [{ type: "input_text", text: "read it" }, { type: "input_image", image_url: `data:image/jpeg;base64,${image.base64}` }] }]);
  });

  it("gives Gemini an inline image beside the text", () => {
    const request = imageRequest({ ...connection("gemini"), model: "models/gemini-test" }, "system words", "read it", image);
    expect(request.endpoint).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(request.headers["x-goog-api-key"]).toBe("test-only-key");
    expect(request.body).toMatchObject({ model: "gemini-test", system_instruction: "system words", store: false });
    expect(request.body.input).toEqual([{ type: "text", text: "read it" }, { type: "image", data: image.base64, mime_type: "image/jpeg" }]);
  });

  it.each(["deepseek", "openai-compatible"] as const)("gives %s an image_url part in a chat completion", (provider) => {
    const request = imageRequest(connection(provider), "system words", "read it", image);
    expect(request.endpoint.endsWith("/chat/completions")).toBe(true);
    expect(request.body.messages).toEqual([
      { role: "system", content: "system words" },
      { role: "user", content: [{ type: "text", text: "read it" }, { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.base64}` } }] },
    ]);
    expect(request.body).not.toHaveProperty("response_format");
  });
});

describe("generateImageText", () => {
  const replies = {
    anthropic: { content: [{ type: "text", text: "Page text" }], usage: { input_tokens: 1700, output_tokens: 90 } },
    openai: { output: [{ content: [{ type: "output_text", text: "Page text" }] }], usage: { input_tokens: 1700, output_tokens: 90 } },
    gemini: { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "Page text" }] }], usage: { total_input_tokens: 1700, total_output_tokens: 90 } },
    deepseek: { choices: [{ message: { content: "Page text" }, finish_reason: "stop" }], usage: { prompt_tokens: 1700, completion_tokens: 90 } },
  };
  it.each(["anthropic", "openai", "gemini", "deepseek"] as const)("returns the %s reply as text with its usage", async (provider) => {
    mocks.fetch.mockResolvedValue(Response.json(replies[provider]));
    const result = await generateImageText(connection(provider), "s", "i", image);
    expect(result).toMatchObject({ text: "Page text", provider, model: "test-model", usage: { inputTokens: 1700, outputTokens: 90, costUsd: null } });
  });

  it("sends the image to the provider and nothing about the key in the body", async () => {
    mocks.fetch.mockResolvedValue(Response.json(replies.anthropic));
    await generateImageText(connection("anthropic"), "s", "i", image);
    const [, init] = mocks.fetch.mock.calls[0];
    expect(init.body).toContain(image.base64);
    expect(init.body).not.toContain("test-only-key");
  });

  it("reserves the request, the image and the answer before sending, and settles with what was used", async () => {
    mocks.fetch.mockResolvedValue(Response.json(replies.anthropic));
    await generateImageText(connection("anthropic", 4096), "system", "instruction", image, undefined, { userId: "u", surface: "research" });
    const reserved = mocks.reserve.mock.calls[0][2] as number;
    expect(reserved).toBeGreaterThanOrEqual(IMAGE_TOKEN_RESERVE + 4096);
    expect(reserved).toBeLessThan(IMAGE_TOKEN_RESERVE + 4096 + 100);
    expect(mocks.reserve.mock.invocationCallOrder[0]).toBeLessThan(mocks.fetch.mock.invocationCallOrder[0]);
    expect(mocks.settle).toHaveBeenCalledWith("reservation", { inputTokens: 1700, outputTokens: 90, costUsd: null });
  });

  it("sends nothing when the budget is gone", async () => {
    const { AIError } = await import("@/lib/ai/errors");
    mocks.reserve.mockRejectedValue(new AIError("BUDGET_EXCEEDED", "The shared daily AI request or token limit was reached.", false, 429));
    await expect(generateImageText(connection("anthropic"), "s", "i", image, undefined, { userId: "u", surface: "research" })).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([[401, "PROVIDER_AUTH_FAILED"], [404, "MODEL_UNAVAILABLE"], [429, "RATE_LIMITED"], [400, "CAPABILITY_UNSUPPORTED"], [500, "PROVIDER_FAILED"]] as const)("normalizes HTTP %s", async (status, code) => {
    mocks.fetch.mockResolvedValue(new Response("test-only-key", { status }));
    const error = await generateImageText(connection("openai"), "s", "i", image).catch((e) => e);
    expect(error.code).toBe(code);
    expect(error.message).not.toContain("test-only-key");
    if (status === 400) expect(error.message).toMatch(/Test image input/);
  });

  it("reports an answer that was cut off, and one the model refused", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ ...replies.anthropic, stop_reason: "max_tokens" }));
    await expect(generateImageText(connection("anthropic"), "s", "i", image)).rejects.toMatchObject({ code: "OUTPUT_TRUNCATED" });
    mocks.fetch.mockResolvedValue(Response.json({ ...replies.anthropic, stop_reason: "refusal" }));
    await expect(generateImageText(connection("anthropic"), "s", "i", image)).rejects.toMatchObject({ code: "PROVIDER_REFUSAL" });
  });
});

describe("POST /api/studio/research/ocr", () => {
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const { POST } = await import("@/app/api/studio/research/ocr/route");
    return POST(new NextRequest("http://localhost/api/studio/research/ocr", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  };
  const valid = (over: Record<string, unknown> = {}) => ({ requestId: "r1", schemaVersion: 1, page: 3, connection: connection("anthropic", 512), image: { mime: "image/jpeg", data: jpegBase64() }, hint: "le-3", ...over });
  const answered = () => mocks.fetch.mockResolvedValue(Response.json({ content: [{ type: "text", text: "```\nLearning rate 1e-3\n```" }], usage: { input_tokens: 1500, output_tokens: 20 } }));

  it("reads the page and returns the transcription, with usage, once asked properly", async () => {
    answered();
    const response = await post(valid());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: "Learning rate 1e-3", provider: "anthropic", model: "test-model", usage: { inputTokens: 1500, outputTokens: 20, costUsd: null }, requestId: "r1", providerRequests: 1 });
  });

  it("tells the model what to do, with the page number and the hint, and gives it room for a page of text", async () => {
    answered();
    await post(valid({ page: 7 }));
    const sent = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(sent.system).toMatch(/Do not correct/);
    expect(sent.max_tokens).toBe(4096); // the connection said 512
    const text = sent.messages[0].content.find((part: { type: string }) => part.type === "text").text;
    expect(text).toMatch(/page 7/);
    expect(text).toMatch(/<machine_reading>\nle-3\n<\/machine_reading>/);
  });

  it("does not shrink a larger output limit, and does not exceed the largest one", async () => {
    answered();
    await post(valid({ connection: connection("anthropic", 8000) }));
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).max_tokens).toBe(8000);
  });

  it("gives a model on this machine longer to write a page, and does not ask it to think first", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ choices: [{ message: { content: "Learning rate 1e-3" }, finish_reason: "stop" }] }));
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const local = { ...connection("openai-compatible"), baseUrl: "http://127.0.0.1:11434/v1" };
    expect((await post(valid({ connection: local }))).status).toBe(200);
    expect(timeout).toHaveBeenLastCalledWith(RESEARCH_LIMITS.localDeadlineMs);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).reasoning_effort).toBe("none");
    answered();
    await post(valid());
    expect(timeout).toHaveBeenLastCalledWith(120_000);
    timeout.mockRestore();
  });

  it("answers an unauthenticated request with the auth response, before reading anything", async () => {
    mocks.auth.mockResolvedValue({ ok: false, response: new Response("no", { status: 401 }) });
    expect((await post(valid())).status).toBe(401);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("limits how often one person can ask", async () => {
    mocks.limit.mockReturnValue(false);
    const response = await post(valid());
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: "RATE_LIMITED", retryable: true });
    expect(mocks.limit).toHaveBeenCalledWith("research-ocr:test", 30, 60000);
  });

  it("refuses what is not a well-formed request", async () => {
    for (const bad of [{ ...valid(), extra: 1 }, valid({ page: 0 }), valid({ schemaVersion: 2 }), valid({ image: { mime: "image/png", data: jpegBase64() } }), valid({ hint: "x".repeat(RESEARCH_LIMITS.ocrHintChars + 1) }), "not json"]) {
      const response = await post(bad);
      expect(response.status).toBe(400);
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("refuses an image that is not a JPEG, not base64, or too big", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(60)]).toString("base64");
    for (const [data, status] of [[png, 400], ["not base64 !!", 400], [jpegBase64(RESEARCH_LIMITS.ocrImageBytes + 1000), 413]] as const) {
      const response = await post(valid({ image: { mime: "image/jpeg", data } }));
      expect(response.status).toBe(status);
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("refuses a body over its own limit before parsing it", async () => {
    const response = await post(valid(), { "content-length": String(RESEARCH_LIMITS.ocrBodyBytes + 1) });
    expect(response.status).toBe(413);
  });

  it("does not let a model that returned nothing, or too much, through as a reading", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ content: [{ type: "text", text: "   " }], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect(await (await post(valid())).json()).toMatchObject({ code: "SCHEMA_INVALID" });
    mocks.fetch.mockResolvedValue(Response.json({ content: [{ type: "text", text: "x".repeat(RESEARCH_LIMITS.ocrPageChars + 1) }], usage: { input_tokens: 1, output_tokens: 1 } }));
    expect(await (await post(valid())).json()).toMatchObject({ code: "OUTPUT_TRUNCATED" });
  });

  it("reports a provider failure as the safe error it is, without the key", async () => {
    mocks.fetch.mockResolvedValue(new Response("test-only-key leaked?", { status: 401 }));
    const response = await post(valid());
    expect(response.status).toBe(502);
    const body = JSON.stringify(await response.json());
    expect(body).toContain("PROVIDER_AUTH_FAILED");
    expect(body).not.toContain("test-only-key");
  });
});
