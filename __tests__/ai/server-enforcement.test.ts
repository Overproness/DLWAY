import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ restrictions: {} as object }));
vi.mock("@/lib/db", () => ({ default: async () => {} }));
vi.mock("@/lib/ai/server-models", () => ({
  AiPreference: { findOne: () => ({ lean: async () => ({ restrictions: state.restrictions }) }) },
  AiMembership: { findOne: () => ({ lean: async () => null }) }, AiOrganization: { findOne: () => ({ lean: async () => null }) },
  AiDailyUsage: {}, AiUsageReservation: {},
}));
import { guardAiApiRequest, getServerAiPolicy, resolveInternalConnection } from "@/lib/ai/server-policy";
beforeEach(() => { state.restrictions = {}; vi.stubEnv("STUDIO_AI_POLICY", ""); vi.stubEnv("STUDIO_INTERNAL_AI_CONNECTIONS", "[]"); });
afterEach(() => vi.unstubAllEnvs());
const request = (path: string, body?: unknown, method = "POST") => new Request(`https://studio.test/api/studio/${path}`, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
describe("authoritative AI route enforcement", () => {
  it("binds each route to its actual feature, regardless of the caller's feature field", async () => {
    state.restrictions = { off: ["copilot", "research"] };
    for (const path of ["copilot/agent", "copilot", "research/task"]) {
      const result = await guardAiApiRequest(request(path, { feature: "globalAgent" }), "user"); expect(result?.status).toBe(403); expect(await result?.json()).toMatchObject({ code: "AI_DISABLED" });
    }
    expect(await guardAiApiRequest(request("ai/agent/turn", {}), "user")).toBeNull();
  });
  it("master off blocks discovery, tests, inline, and model turns while manual data work and settings remain available", async () => {
    state.restrictions = { off: ["all"] };
    for (const path of ["ai/test", "ai/models", "ai/completion", "ai/agent/turn"]) expect((await guardAiApiRequest(request(path, {}), "user"))?.status).toBe(403);
    expect(await guardAiApiRequest(request("database/connections", undefined, "GET"), "user")).toBeNull();
    expect(await guardAiApiRequest(request("ai/settings", undefined, "GET"), "user")).toBeNull();
    expect(await guardAiApiRequest(request("ai/agent/approvals", undefined, "DELETE"), "user")).toBeNull();
  });
  it("rejects every hosted project-data API before its body is parsed", async () => {
    vi.stubEnv("STUDIO_AI_POLICY", JSON.stringify({ mode: "industry-gateway", gatewayOrigin: "https://gateway.test" }));
    for (const path of ["database/connections", "runtime/jupyter", "ai/agent/turn", "copilot/web-fetch"]) {
      const result = await guardAiApiRequest(request(path, { companyPayload: "must-not-be-used" }), "user"); expect(await result?.json()).toMatchObject({ code: "INTERNAL_GATEWAY_REQUIRED" });
    }
    expect(await guardAiApiRequest(request("ai/policy/members", undefined, "GET"), "user")).toBeNull();
  });
  it("fails closed on malformed installation policy and never falls back to a public provider", async () => {
    vi.stubEnv("STUDIO_AI_POLICY", "broken"); expect((await guardAiApiRequest(request("ai/agent/turn", {}), "user"))?.status).toBe(503);
    vi.stubEnv("STUDIO_AI_POLICY", JSON.stringify({ mode: "industry-self-hosted", providerOrigins: ["https://internal.test"], models: ["internal"] }));
    const policy = await getServerAiPolicy("user");
    expect(() => resolveInternalConnection(policy, { provider: "openai-compatible", model: "internal", baseUrl: "https://external.test", apiKey: "key", maxTokens: 4096 })).toThrow(/internal AI/);
    expect(() => resolveInternalConnection(policy, { provider: "openai-compatible", model: "internal", baseUrl: "https://internal.test", apiKey: "gateway-managed", maxTokens: 4096 })).toThrow(/provision/);
  });
});
