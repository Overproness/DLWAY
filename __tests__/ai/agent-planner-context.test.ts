// A look whose answer would not fit the model's context (a 7B model on this computer has 48 KB) used to end the task with "Context exceeds the
// permitted size" (found clicking the Studio Agent with Offline AI on and qwen2.5:7b, which asked for five catalogues at once). The answer is now
// left out and the model is told to ask for less, as with any other wrong look.

import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@/lib/account-store", () => ({
  useAccountStore: { getState: () => ({ getValidToken: async () => "tok" }) },
  getAISettings: () => ({ provider: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "m", apiKey: "k", maxTokens: 4096, costTracking: { dailyBudget: null, monthlyBudget: null } }),
}));
const policy = { mode: "normal", off: [], controls: { maxRequests: 50, maxTokens: 5_000_000, memory: false, shareSamples: false, excludedColumns: [] } };
vi.mock("@/lib/ai/policy-state", () => ({ getAiPolicySnapshot: () => policy, trackAiRequest: () => () => {} }));
vi.mock("@/lib/ai/switches", () => ({ aiOffReason: () => null }));
// A small context window, so one big answer overflows it.
vi.mock("@/lib/ai/agent/context", () => ({
  boundAgentContext: (value: unknown, _controls: unknown, max = 4000) => {
    const json = JSON.stringify(value);
    if (json.length > Math.min(max, 4000)) throw new Error("Context exceeds the permitted size. Discover a narrower domain or inspect fewer assets.");
    return json;
  },
}));
const runs: string[] = [];
const capability = (id: string, size: number) => ({ id, effects: "read", network: "none", inputSchema: z.object({}).passthrough(), execute: async () => { runs.push(id); return { outputs: { text: "x".repeat(size) } }; } });
const capabilities: Record<string, ReturnType<typeof capability>> = { "big.read": capability("big.read", 10_000), "small.read": capability("small.read", 50) };
vi.mock("@/lib/ai/agent/catalog", () => ({ loadStudioCapabilities: async () => {}, describeCapabilities: () => [], getStudioCapability: (id: string) => capabilities[id], capabilityOffReason: () => null }));
vi.mock("@/lib/ai/agent/validation", () => ({ agentHash: async () => "h", parseStepInput: () => ({}), projectInputRevisions: async () => ({}), validateAgentPlan: () => {} }));

const contexts: string[] = [];
const answers: unknown[] = [];
vi.mock("@/lib/ai/http-client", () => ({ authenticatedPost: async (_url: string, body: { context: string }) => { contexts.push(body.context); return Response.json({ data: answers.shift() }); } }));
vi.mock("@/lib/ai/agent/stream", () => ({ readAgentTurn: async (response: Response) => response.json() }));

const look = (capability: string) => ({ kind: "discover", message: "looking", questions: [], discoveries: [{ id: "d", title: "Look", capability, inputJson: "{}", dependsOn: [] }], plan: null });
const plan = { kind: "plan", message: "here", questions: [], discoveries: [], plan: { version: 1, title: "t", summary: "s", assumptions: [], limitations: [], deliverables: [], steps: [{ id: "a", title: "A", capability: "small.read", inputJson: "{}", dependsOn: [] }] } };

describe("a look too large for the model's context", () => {
  afterEach(() => vi.clearAllMocks());

  it("is left out and the model told to ask for less; planning goes on", async () => {
    contexts.length = 0;
    answers.push(look("big.read"), look("small.read"), plan);
    const { createAgentRun } = await import("@/lib/ai/agent/store");
    const { planAgentRun } = await import("@/lib/ai/agent/planner");
    const run = await planAgentRun(await createAgentRun("p", "profile it", []));
    expect(run.error).toBeUndefined();
    expect(run.status).toBe("awaiting_approval");
    expect(contexts).toHaveLength(3);
    expect(contexts[1]).toMatch(/too large for this model's context/);
    expect(contexts[1]).not.toMatch(/xxxxxxxxxx/);
    expect(contexts[2]).toMatch(/small\.read/);
  });

  it("does not run the same look again: the model is told, and after a few times the task stops with a reason", async () => {
    contexts.length = 0;
    runs.length = 0;
    answers.length = 0;
    for (let i = 0; i < 8; i++) answers.push(look("small.read"));
    const { createAgentRun } = await import("@/lib/ai/agent/store");
    const { planAgentRun } = await import("@/lib/ai/agent/planner");
    const run = await planAgentRun(await createAgentRun("p", "profile it", []));
    expect(runs).toEqual(["small.read"]);
    expect(contexts[2]).toMatch(/already looked at/);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/kept asking for small\.read again instead of proposing a workflow/);
    expect(contexts).toHaveLength(5);
  });
});
