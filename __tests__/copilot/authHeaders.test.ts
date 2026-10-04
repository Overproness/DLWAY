// Every call to a Copilot route has to carry the signed-in account's token: the routes answer 401 without it (they proxy to a model provider and must not be open). For a long time no client
// call sent it, so Copilot answered "API error: 401" for every provider. These pin the header on each call, and the wording when there is no session.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const account = { token: null as string | null };
vi.mock("@/lib/account-store", () => ({
  useAccountStore: { getState: () => ({ getValidToken: async () => account.token }) },
  getAISettings: () => ({}),
}));

const { copilotAuthHeaders, SIGN_IN_MESSAGE } = await import("../../lib/copilot/authHeaders");

describe("copilotAuthHeaders", () => {
  it("is a Bearer header when somebody is signed in, and nothing when nobody is", async () => {
    account.token = "tok-123";
    expect(await copilotAuthHeaders()).toEqual({ Authorization: "Bearer tok-123" });
    account.token = null;
    expect(await copilotAuthHeaders()).toEqual({});
  });

  it("has a message that says what to do", () => {
    expect(SIGN_IN_MESSAGE).toMatch(/Sign in to DLWAY/);
  });
});

describe("the calls that need it", () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  beforeEach(() => {
    calls.length = 0;
    account.token = "tok-abc";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
        return new Response(JSON.stringify({ error: "stop here" }), { status: 400, headers: { "Content-Type": "application/json" } });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("the web tools send the token", async () => {
    const { webFetchTool, webSearchTool } = await import("../../lib/copilot/tools/web");
    await webFetchTool.execute({ url: "https://example.com/" }, {} as never);
    await webSearchTool.execute({ query: "dlway" }, {} as never);
    expect(calls.map((c) => c.url)).toEqual(["/api/studio/copilot/web-fetch", "/api/studio/copilot/web-search"]);
    for (const call of calls) expect(call.headers.Authorization).toBe("Bearer tok-abc");
  });

  it("the agent request sends the token, and says to sign in when the server answers 401", async () => {
    const { streamRequest, NOOP_LOOP_CALLBACKS } = await import("../../lib/copilot/agent-loop");
    const request = { apiKey: "k", model: "m", system: "s", messages: [], tools: [], maxTokens: 10 };
    await expect(streamRequest(request as never, NOOP_LOOP_CALLBACKS, new AbortController().signal)).rejects.toThrow("stop here");
    expect(calls[0]).toMatchObject({ url: "/api/studio/copilot/agent", headers: { Authorization: "Bearer tok-abc" } });

    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } }));
    await expect(streamRequest(request as never, NOOP_LOOP_CALLBACKS, new AbortController().signal)).rejects.toThrow(SIGN_IN_MESSAGE);
  });
});
