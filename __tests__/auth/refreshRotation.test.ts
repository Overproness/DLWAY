import crypto from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rows: new Map<string, Record<string, unknown>>(), count: 0, failIssuance: false }));
const hash = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
vi.mock("@/lib/db", () => ({ default: async () => {} }));
vi.mock("@/lib/models", () => ({ RefreshToken: {
  findOne(query: { token: string; retryUntil?: { $gt: Date } }) {
    const row = state.rows.get(query.token);
    return { lean: async () => !query.retryUntil ? row : row?.retryUntil && (row.retryUntil as Date) > query.retryUntil.$gt ? row : null };
  },
  exists: async ({ token }: { token: string }) => state.rows.has(token),
  findOneAndUpdate: async ({ token }: { token: string }, { $set }: { $set: Record<string, unknown> }) => {
    const row = state.rows.get(token);
    if (!row || row.rotatedTo) return null;
    state.rows.set(token, { ...row, ...$set });
    return row;
  },
  deleteOne: async ({ token }: { token: string }) => { state.rows.delete(token); },
} }));
vi.mock("@/app/api/auth/_lib", () => ({ signTokens: async () => {
  if (state.failIssuance) throw new Error("Database unavailable");
  const tokens = { accessToken: `access-${++state.count}`, refreshToken: `refresh-${state.count}`, expiresAt: Date.now() + 900000 };
  state.rows.set(crypto.createHash("sha256").update(tokens.refreshToken).digest("hex"), { expiresAt: new Date(Date.now() + 604800000) });
  return tokens;
} }));
const claims = { sub: "ada", email: "ada@example.com", name: "Ada" };
beforeEach(() => {
  state.rows.clear(); state.count = 0; state.failIssuance = false;
  state.rows.set(hash("original"), { expiresAt: new Date(Date.now() + 604800000) });
  vi.stubEnv("JWT_REFRESH_SECRET", "test-refresh-secret-at-least-32-characters");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("replays a lost response from another server instance without issuing a new session", async () => {
  const first = await import("@/lib/refresh-rotation");
  const issued = await first.rotateRefresh("original", claims);
  vi.resetModules();
  const second = await import("@/lib/refresh-rotation");
  expect(await second.rotateRefresh("original", claims)).toEqual(issued);
  expect(state.count).toBe(1);
  const row = state.rows.get(hash("original"))!;
  expect(JSON.stringify(row.replacement)).not.toContain("refresh-1");
});

it("concurrent instances return one winning token and remove the unused successor", async () => {
  const { rotateRefresh } = await import("@/lib/refresh-rotation");
  const [a, b] = await Promise.all([rotateRefresh("original", claims), rotateRefresh("original", claims)]);
  expect(a).toEqual(b);
  expect(state.rows.size).toBe(2); // original retry record and one active successor
});

it("cannot resurrect a successor revoked by logout or a password reset", async () => {
  const { rotateRefresh, replayRefresh } = await import("@/lib/refresh-rotation");
  const issued = await rotateRefresh("original", claims);
  state.rows.delete(hash(issued!.refreshToken));
  expect(await replayRefresh("original")).toBeNull();
  expect(await rotateRefresh("original", claims)).toBeNull();
  expect(state.rows.size).toBe(1);
});

it("ends retry grace after two minutes", async () => {
  vi.useFakeTimers();
  const { rotateRefresh, replayRefresh, REFRESH_RETRY_MS } = await import("@/lib/refresh-rotation");
  await rotateRefresh("original", claims);
  vi.advanceTimersByTime(REFRESH_RETRY_MS + 1);
  expect(await replayRefresh("original")).toBeNull();
});

it("leaves the old session usable when issuing its replacement fails", async () => {
  const { rotateRefresh } = await import("@/lib/refresh-rotation");
  state.failIssuance = true;
  await expect(rotateRefresh("original", claims)).rejects.toThrow("Database unavailable");
  expect(state.rows.get(hash("original"))?.rotatedTo).toBeUndefined();
});


it("follows a successor rotated again by another tab", async () => {
  const { rotateRefresh } = await import("@/lib/refresh-rotation");
  const first = await rotateRefresh("original", claims);
  const latest = await rotateRefresh(first!.refreshToken, claims);
  expect(await rotateRefresh("original", claims)).toEqual(latest);
  expect(state.count).toBe(2);
});
