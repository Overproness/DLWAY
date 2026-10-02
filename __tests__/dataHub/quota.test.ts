import { describe, it, expect } from "vitest";
import { isNearQuota } from "../../lib/dataHub/quota";

describe("isNearQuota", () => {
  it("returns false when estimate is null", () => {
    expect(isNearQuota(null)).toBe(false);
  });

  it("returns false below the 80% threshold", () => {
    expect(isNearQuota({ usageBytes: 70, quotaBytes: 100, usagePercent: 70 })).toBe(false);
  });

  it("returns true at or above the 80% threshold", () => {
    expect(isNearQuota({ usageBytes: 80, quotaBytes: 100, usagePercent: 80 })).toBe(true);
    expect(isNearQuota({ usageBytes: 95, quotaBytes: 100, usagePercent: 95 })).toBe(true);
  });
});
