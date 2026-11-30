// A model that asks for things wrongly is told so and given a few chances, then the task fails with the reason. Nothing wrong is ever run, and no request budget is spent on a loop.

import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/account-store", () => ({
  useAccountStore: { getState: () => ({ getValidToken: async () => "tok" }) },
  getAISettings: () => ({ provider: "openai-compatible", baseUrl: "http://127.0.0.1:11434/v1", model: "m", apiKey: "k", maxTokens: 4096, costTracking: { dailyBudget: null, monthlyBudget: null } }),
}));
const policy = { mode: "normal", off: [], controls: { maxRequests: 50, maxTokens: 5_000_000, memory: false, shareSamples: false } };
vi.mock("@/lib/ai/policy-state", () => ({ getAiPolicySnapshot: () => policy, trackAiRequest: () => () => {} }));
vi.mock("@/lib/ai/switches", () => ({ aiOffReason: () => null }));
vi.mock("@/lib/ai/agent/context", () => ({ boundAgentContext: (value: unknown) => JSON.stringify(value) }));
vi.mock("@/lib/ai/agent/catalog", () => ({ loadStudioCapabilities: async () => {}, describeCapabilities: () => [], getStudioCapability: () => undefined, capabilityOffReason: () => null }));
vi.mock("@/lib/ai/agent/validation", () => ({ agentHash: async () => "h", parseStepInput: () => ({}), projectInputRevisions: async () => ({}), validateAgentPlan: () => { throw new Error("Unsupported capability made-up."); } }));

const turns: unknown[] = [];
let answers: () => unknown;
vi.mock("@/lib/ai/http-client", () => ({ authenticatedPost: async () => Response.json({ data: answers() }) }));
vi.mock("@/lib/ai/agent/stream", () => ({ readAgentTurn: async (response: Response) => { turns.push(1); return response.json(); } }));

const step = { id: "a", title: "A", capability: "made-up", inputJson: "{}", dependsOn: [] };

async function plan() {
  turns.length = 0;
  const { createAgentRun } = await import("@/lib/ai/agent/store");
  const { planAgentRun } = await import("@/lib/ai/agent/planner");
  return planAgentRun(await createAgentRun("p", "do it", []));
}

describe("a model that keeps getting it wrong", () => {
  afterEach(() => vi.clearAllMocks());

  it("is told about a wrong look a few times, then the task fails with the reason", async () => {
    answers = () => ({ kind: "discover", message: "looking", questions: [], discoveries: [step], plan: null });
    const run = await plan();
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/read-only/);
    expect(turns).toHaveLength(4);
  });

  it("is given the same few chances to correct a plan that cannot run", async () => {
    answers = () => ({ kind: "plan", message: "here", questions: [], discoveries: [], plan: { version: 1, title: "t", summary: "s", assumptions: [], limitations: [], deliverables: [], steps: [step] } });
    const run = await plan();
    expect(run.status).toBe("failed");
    expect(run.error).toBe("Unsupported capability made-up.");
    expect(turns).toHaveLength(4);
  });
});
