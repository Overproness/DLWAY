import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { getCachedProfile, getProfileCacheRevision, putCachedProfile, subscribeProfileCache } from "@/lib/dataHub/profile/profileStore";

describe("complete profile cache", () => {
  it("stores complete analysis and previews per immutable version and asset", async () => {
    const id = crypto.randomUUID();
    const profiles = [{ header: "value", kind: "numeric" as const, count: 2, missing: 0, distinct: 2 }];
    const analysis = { qualityIssues: [{ kind: "duplicate-rows" as const, count: 1 }], correlations: [{ a: "value", b: "other", r: 0.8 }] };
    const preview = { rowCount: 2, columns: [{ name: "value", type: "float64" as const, values: [1, 2] }] };
    const changed = vi.fn();
    const revision = getProfileCacheRevision();
    const unsubscribe = subscribeProfileCache(changed);
    try {
      await putCachedProfile(id, "iris.csv", profiles, { analysis, preview });
      expect(await getCachedProfile(id, "iris.csv")).toMatchObject({ profiles, analysis, preview });
      expect(await getCachedProfile(id, "other.csv")).toBeNull();
      expect(getProfileCacheRevision()).toBe(revision + 1);
      expect(changed).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
    }
  });

  it("keeps old column-only records readable", async () => {
    const id = crypto.randomUUID();
    await putCachedProfile(id, "data.csv", []);
    const cached = await getCachedProfile(id, "data.csv");
    expect(cached?.profiles).toEqual([]);
    expect(cached?.analysis).toBeUndefined();
    expect(cached?.preview).toBeUndefined();
  });
});
