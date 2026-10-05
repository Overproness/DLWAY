import { getAISettings, useAccountStore } from "@/lib/account-store";
import { readProviderSettings } from "./settings";
import { recordApiRequest } from "@/lib/copilot/usage";
import { openStudioDb } from "@/lib/idb/schema";
import { get, txDone } from "@/lib/idb/db";
import { AIError } from "./errors";
import type { AIUsage } from "./types";
import { getSession } from '@/lib/research/repository';
import { BoundedSlots } from '@/lib/research/concurrency';
import { RESEARCH_LIMITS } from '@/lib/research/limits';
const slots = new BoundedSlots(RESEARCH_LIMITS.aiCalls);
export async function authenticatedPost(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const token = await useAccountStore.getState().getValidToken(); if (!token) throw new AIError("AUTH_REQUIRED", "Sign in to use the provider proxy. Your local draft is saved.", false, 401);
  return fetch(path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal });
}
interface Reservation { id: string; reservedTokens: number; requests: number; usage: AIUsage | null; provider: string; model: string; stage: string; at: number; }
// A settled request is charged what the provider reported; an unsettled or unreported one keeps its reservation.
const chargedTokens = (row: Reservation): number => row.usage?.inputTokens !== null && row.usage?.outputTokens !== null && row.usage ? row.usage.inputTokens! + row.usage.outputTokens! : row.reservedTokens;
/** What a session has charged against its request/token caps so far. Read-only. */
export async function researchUsage(sessionId: string): Promise<{ requests: number; tokens: number; maxRequests: number; maxTokens: number }> {
  const limits = readProviderSettings()?.research ?? { maxRequests: 60, maxTokens: 250000 };
  const rows = (await get<{ value: Reservation[] }>(await openStudioDb(), "kv", `research:usage:${sessionId}`))?.value ?? [];
  return { requests: rows.reduce((sum, row) => sum + (row.requests ?? 1), 0), tokens: rows.reduce((sum, row) => sum + chargedTokens(row), 0), maxRequests: limits.maxRequests, maxTokens: limits.maxTokens };
}
export async function usageReservation(sessionId: string, reservation: Reservation, settle?: AIUsage, actualRequests = 2): Promise<void> {
  const limits = readProviderSettings()?.research ?? { maxRequests: 60, maxTokens: 250000 };
  const session = await getSession(sessionId);
  const db = await openStudioDb(); const tx = db.transaction("kv", "readwrite"), done = txDone(tx); const store = tx.objectStore("kv"), key = `research:usage:${sessionId}`;
  const req = store.get(key);
  let reason = "Budget transaction failed.";
  req.onsuccess = () => {
    const rows: Reservation[] = req.result?.value ?? [];
    if (settle) { store.put({ key, projectId: session.projectId, value: rows.map(row => row.id === reservation.id ? { ...row, usage: settle, requests: actualRequests } : row) }); return; }
    const tokens = rows.reduce((sum, row) => sum + chargedTokens(row), 0);
    if (rows.reduce((sum, row) => sum + (row.requests ?? 1), 0) + reservation.requests > limits.maxRequests || tokens + reservation.reservedTokens > limits.maxTokens) { reason = "Research token/request budget reached. Increase the cap in Settings to continue."; tx.abort(); return; }
    store.put({ key, projectId: session.projectId, value: [...rows, reservation] });
  };
  try { await done; } catch { throw new AIError("BUDGET_EXCEEDED", reason); }
}
export async function researchTask(sessionId: string, stage: string, chunks: unknown[], experiments: { id: string; title: string }[], signal?: AbortSignal): Promise<{ data: unknown; usage: AIUsage }> {
  return slots.run(() => performResearchTask(sessionId, stage, chunks, experiments, signal), signal);
}
async function performResearchTask(sessionId: string, stage: string, chunks: unknown[], experiments: { id: string; title: string }[], signal?: AbortSignal): Promise<{ data: unknown; usage: AIUsage }> {
  const settings = getAISettings();
  if (!settings.apiKey || !settings.model) throw new AIError("AWAITING_CREDENTIALS", "Configure and test the Copilot provider in Settings.");
  if (settings.costTracking.dailyBudget !== null || settings.costTracking.monthlyBudget !== null) throw new AIError("BUDGET_EXCEEDED", "Research pricing is unavailable for this connection. Select token/request limits and remove the currency ceiling to proceed.");
  const connection = { provider: settings.provider, apiKey: settings.apiKey, baseUrl: settings.baseUrl, model: settings.model, maxTokens: settings.maxTokens };
  if (!await useAccountStore.getState().getValidToken()) throw new AIError('AUTH_REQUIRED', 'Sign in before sending source text to the provider.', false, 401);
  const reservation: Reservation = { id: crypto.randomUUID(), reservedTokens: 2 * (Math.ceil(JSON.stringify(chunks).length / 3) + settings.maxTokens + 6000), requests: 2, usage: null, provider: settings.provider, model: settings.model, stage, at: Date.now() };
  await usageReservation(sessionId, reservation);
  recordApiRequest();
  const response = await authenticatedPost("/api/studio/research/task", { requestId: reservation.id, schemaVersion: 1, stage, connection, chunks, experiments }, signal);
  const result = await response.json();
  if (!response.ok) throw new AIError(result.code ?? "REQUEST_FAILED", result.message ?? "Research request failed.", result.retryable ?? false, response.status, result.retryAfterMs);
  if (result.providerRequests > 1) recordApiRequest();
  await usageReservation(sessionId, reservation, result.usage, result.providerRequests ?? 1); return result;
}
