import { randomUUID } from "node:crypto";
import { AiDailyUsage, AiUsageReservation } from "./server-models";
import { AIError } from "./errors";
import type { AIUsage } from "./types";
import type { AiFeature, EffectiveAiPolicy } from "./policy";

/** Reserve before contacting any provider. Unknown/aborted usage retains its reservation. */
export async function reserveAiUsage(userId: string, surface: AiFeature, tokens: number, policy: EffectiveAiPolicy, runId?: string): Promise<string> {
  const key = `${userId}:${new Date().toISOString().slice(0, 10)}`;
  const expiresAt = new Date(Date.now() + 35 * 86400000);
  try { await AiDailyUsage.updateOne({ key }, { $setOnInsert: { key, requests: 0, tokens: 0, surfaces: {}, expiresAt } }, { upsert: true }); }
  catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  const held = await AiDailyUsage.findOneAndUpdate({ key, requests: { $lt: policy.dailyRequests }, tokens: { $lte: policy.dailyTokens - tokens } }, { $inc: { requests: 1, tokens, [`surfaces.${surface}`]: 1 } }, { new: true }).lean();
  if (!held) throw new AIError("BUDGET_EXCEEDED", "The shared daily AI request or token limit was reached.", false, 429);
  let runKey: string | undefined;
  if (runId) {
    if (!/^[a-f0-9-]{36}$/.test(runId)) throw new AIError("SCHEMA_INVALID", "Invalid agent run identity.");
    runKey = `${userId}:run:${runId}`;
    try { await AiDailyUsage.updateOne({ key: runKey }, { $setOnInsert: { key: runKey, requests: 0, tokens: 0, surfaces: {}, expiresAt } }, { upsert: true }); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    const run = await AiDailyUsage.findOneAndUpdate({ key: runKey, requests: { $lt: policy.controls.maxRequests }, tokens: { $lte: policy.controls.maxTokens - tokens } }, { $inc: { requests: 1, tokens, [`surfaces.${surface}`]: 1 } }, { new: true }).lean();
    if (!run) throw new AIError("BUDGET_EXCEEDED", "The Studio Agent task reached its shared request or token limit.", false, 429);
  }
  const reservationId = randomUUID();
  await AiUsageReservation.create({ reservationId, key, runKey, surface, tokens, expiresAt });
  return reservationId;
}
export async function settleAiUsage(reservationId: string, usage: AIUsage): Promise<void> {
  if (usage.inputTokens === null || usage.outputTokens === null) return;
  const record = await AiUsageReservation.findOneAndUpdate({ reservationId, settled: false }, { $set: { settled: true } }, { new: false }).lean();
  if (!record) return;
  const actual = Math.max(0, usage.inputTokens + usage.outputTokens);
  await AiDailyUsage.updateOne({ key: record.key }, { $inc: { tokens: actual - record.tokens } });
  if (record.runKey) await AiDailyUsage.updateOne({ key: record.runKey }, { $inc: { tokens: actual - record.tokens } });
}
