import { beforeEach, expect, it, vi } from "vitest";
const ledger = vi.hoisted(() => ({ days: new Map<string, { key: string; requests: number; tokens: number; surfaces: object }>(), holds: new Map<string, { reservationId: string; key: string; runKey?: string; tokens: number; settled?: boolean }>() }));
vi.mock("@/lib/ai/server-models", () => ({
  AiDailyUsage: {
    async updateOne(filter: { key: string }, update: { $setOnInsert?: object; $inc?: { tokens: number } }) { if (!ledger.days.has(filter.key)) ledger.days.set(filter.key, { key: filter.key, requests: 0, tokens: 0, surfaces: {} }); if (update.$inc) ledger.days.get(filter.key)!.tokens += update.$inc.tokens; },
    findOneAndUpdate(filter: { key: string; requests: { $lt: number }; tokens: { $lte: number } }, update: { $inc: { requests: number; tokens: number } }) {
      const day = ledger.days.get(filter.key); let held = null;
      if (day && day.requests < filter.requests.$lt && day.tokens <= filter.tokens.$lte) { day.requests += update.$inc.requests; day.tokens += update.$inc.tokens; held = { ...day }; }
      return { lean: async () => held };
    },
  },
  AiUsageReservation: {
    async create(record: { reservationId: string; key: string; tokens: number }) { ledger.holds.set(record.reservationId, record); },
    findOneAndUpdate(filter: { reservationId: string }) { const hold = ledger.holds.get(filter.reservationId); const before = hold && !hold.settled ? { ...hold } : null; if (hold) hold.settled = true; return { lean: async () => before }; },
  },
}));
import { reserveAiUsage, settleAiUsage } from "@/lib/ai/server-usage";
import { effectivePolicy, policyLayerSchema, restrictionsSchema, agentControlsSchema } from "@/lib/ai/policy";
const policy = effectivePolicy(policyLayerSchema.parse({}), null, restrictionsSchema.parse({}), agentControlsSchema.parse({ dailyRequests: 2, dailyTokens: 1000, maxRequests: 1, maxTokens: 1000 }));
beforeEach(() => { ledger.days.clear(); ledger.holds.clear(); });
it("atomically shares reservations across Copilot, Research and Studio Agent", async () => {
  const calls = await Promise.allSettled([reserveAiUsage("user", "copilot", 400, policy), reserveAiUsage("user", "research", 400, policy), reserveAiUsage("user", "globalAgent", 400, policy)]);
  expect(calls.filter(call => call.status === "fulfilled")).toHaveLength(2); expect(calls.filter(call => call.status === "rejected")).toHaveLength(1);
  const first = calls.find(call => call.status === "fulfilled")!; if (first.status !== "fulfilled") throw new Error("Expected a reservation");
  await settleAiUsage(first.value, { inputTokens: 20, outputTokens: 30, costUsd: null });
  expect([...ledger.days.values()][0].tokens).toBe(450);
  await settleAiUsage(first.value, { inputTokens: 20, outputTokens: 30, costUsd: null }); expect([...ledger.days.values()][0].tokens).toBe(450);
});
it("keeps unknown usage reserved and caps nested feature calls within an agent task", async () => {
  const runId = "01234567-0123-0123-0123-0123456789ab";
  const hold = await reserveAiUsage("user", "globalAgent", 400, policy, runId);
  await settleAiUsage(hold, { inputTokens: null, outputTokens: null, costUsd: null });
  expect(ledger.days.get(`user:run:${runId}`)?.tokens).toBe(400);
  await expect(reserveAiUsage("user", "research", 100, policy, runId)).rejects.toThrow(/task reached/);
});
