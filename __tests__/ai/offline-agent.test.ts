// The Studio Agent with Offline AI on (M12): the model on this computer plans, and approvals are kept in this browser.

import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_MODEL_KEY, LOCAL_MODEL_NAME_KEY, OFFLINE_AI_KEY } from "../../lib/ai/offline";
import { forgetSupport } from "../../lib/ai/local/client";
import { checkLocalGrant, INDUSTRY_OFFLINE, localGrant, offlineAgentTarget, offlineAgentTurn } from "../../lib/ai/agent/offlineAgent";
import type { EffectiveAiPolicy } from "../../lib/ai/policy";

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => void memory.set(key, value) };
const normal = { mode: "normal" } as EffectiveAiPolicy;
const industry = { mode: "industry-self-hosted" } as EffectiveAiPolicy;
function connect() {
  memory.set(OFFLINE_AI_KEY, "on");
  memory.set(LOCAL_MODEL_KEY, "http://127.0.0.1:11434");
  memory.set(LOCAL_MODEL_NAME_KEY, "qwen2.5:7b");
}
afterEach(() => {
  memory.clear();
  forgetSupport();
  vi.unstubAllGlobals();
});

const reply = (content: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] }), { headers: { "Content-Type": "application/json" } });
const turn = { kind: "clarify", message: "Which year?", questions: ["Which year?"], discoveries: [], plan: null };

describe("planning with Offline AI on", () => {
  it("is off while the switch is off, and refused for an industry installation", () => {
    expect(offlineAgentTarget(normal, storage)).toBeNull();
    connect();
    expect(offlineAgentTarget(normal, storage)).toMatchObject({ model: "qwen2.5:7b" });
    expect(() => offlineAgentTarget(industry, storage)).toThrow(INDUSTRY_OFFLINE);
  });

  it("asks the model on this computer for a turn of the plan's shape, and sends a wrong one back once", async () => {
    connect();
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const answers = [reply({ kind: "clarify" }), reply(turn)];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe("http://127.0.0.1:11434/v1/chat/completions");
      expect(init.credentials).toBe("omit");
      bodies.push(JSON.parse(init.body as string));
      return answers.shift()!;
    }));
    const answer = await offlineAgentTurn(offlineAgentTarget(normal, storage)!, '{"request":"report"}');
    expect(answer).toEqual(turn);
    expect(bodies).toHaveLength(2);
    expect(bodies[0].messages[0].content).toMatch(/^You are Studio Agent/);
    expect(bodies[0].messages[1].content).toContain("Answer in JSON matching this schema");
    expect(bodies[1].messages.at(-1)!.content).toContain("cannot be used");
  });

  it("holds an approval made in this browser only while Offline AI stays on", () => {
    connect();
    const grant = localGrant(1000);
    expect(grant.expiresAt).toBe(1000 + 86_400_000);
    expect(checkLocalGrant(grant.id, normal, storage)).toBe(true);
    expect(checkLocalGrant("a-server-grant", normal, storage)).toBe(false);
    memory.set(OFFLINE_AI_KEY, "off");
    expect(() => checkLocalGrant(grant.id, normal, storage)).toThrow(/approve it again/);
  });
});
