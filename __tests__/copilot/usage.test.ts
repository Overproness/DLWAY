import { describe, it, expect, beforeEach } from "vitest";

// vitest runs in a "node" environment (see vitest.config.ts) — no localStorage
// global exists, so usage.ts (a browser module) needs a minimal in-memory shim.
class MemoryStorage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  key(index: number) {
    return [...this.store.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
}
globalThis.localStorage = new MemoryStorage() as unknown as Storage;

const { recordApiRequest, recordTurnUsage, getDailyUsage, checkRpmLimit, checkDailyTurnLimit, checkBudget, getMonthlyUsageUsd, todayKey } =
  await import("../../lib/copilot/usage");

beforeEach(() => {
  globalThis.localStorage.clear();
});

describe("usage accounting", () => {
  it("accumulates turns and tokens across recordTurnUsage calls", () => {
    recordTurnUsage("claude-sonnet-5", { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0 });
    recordTurnUsage("claude-sonnet-5", { inputTokens: 2000, outputTokens: 1000, cacheReadTokens: 100, cacheWriteTokens: 0 });
    const day = getDailyUsage();
    expect(day.turns).toBe(2);
    expect(day.inputTokens).toBe(3000);
    expect(day.outputTokens).toBe(1500);
    expect(day.estimatedCostUsd).toBeGreaterThan(0);
  });

  it("recordApiRequest increments apiRequests and the RPM window", () => {
    recordApiRequest();
    recordApiRequest();
    expect(getDailyUsage().apiRequests).toBe(2);
    expect(checkRpmLimit(2)).not.toBeNull(); // at the limit already
    expect(checkRpmLimit(5)).toBeNull();
  });

  it("checkDailyTurnLimit fires once the daily turn count is reached", () => {
    recordTurnUsage("claude-sonnet-5", { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 });
    expect(checkDailyTurnLimit(1)).not.toBeNull();
    expect(checkDailyTurnLimit(5)).toBeNull();
  });

  it("checkBudget blocks once the daily budget is reached", () => {
    // claude-sonnet-5: $3/MTok input, $15/MTok output → 1M in + 1M out ≈ $18
    recordTurnUsage("claude-sonnet-5", { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 });
    const status = checkBudget({ dailyBudget: 5, monthlyBudget: null, warningThreshold: 80 });
    expect(status.blocked).toBe(true);
  });

  it("checkBudget warns but does not block below the hard limit but above the threshold", () => {
    recordTurnUsage("claude-sonnet-5", { inputTokens: 900_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
    // cost ≈ $2.70 of a $3 budget = 90% > 80% threshold
    const status = checkBudget({ dailyBudget: 3, monthlyBudget: null, warningThreshold: 80 });
    expect(status.blocked).toBe(false);
    expect(status.warning).toBeDefined();
  });

  it("checkBudget is a no-op when both budgets are null", () => {
    recordTurnUsage("claude-sonnet-5", { inputTokens: 10_000_000, outputTokens: 10_000_000, cacheReadTokens: 0, cacheWriteTokens: 0 });
    const status = checkBudget({ dailyBudget: null, monthlyBudget: null, warningThreshold: 80 });
    expect(status.blocked).toBe(false);
    expect(status.warning).toBeUndefined();
  });

  it("getMonthlyUsageUsd sums days within the current month", () => {
    recordTurnUsage("claude-sonnet-5", { inputTokens: 1000, outputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0 });
    const month = todayKey().slice(0, 7);
    expect(getMonthlyUsageUsd(month)).toBeGreaterThan(0);
  });
});
