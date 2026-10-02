import { describe, it, expect } from "vitest";
import { computeScrollScale } from "../../../components/studio/grid/scrollMapping";

describe("computeScrollScale", () => {
  it("returns scale 1 when the dataset fits comfortably under the cap", () => {
    const result = computeScrollScale(1000, 28, 15_000_000);
    expect(result.scale).toBe(1);
    expect(result.effectiveRowHeight).toBe(28);
  });

  it("shrinks row height once natural height would exceed the cap", () => {
    // 1,000,000 rows * 28px = 28,000,000px > 15,000,000px cap
    const result = computeScrollScale(1_000_000, 28, 15_000_000);
    expect(result.scale).toBeLessThan(1);
    expect(result.effectiveRowHeight).toBeLessThan(28);
    expect(1_000_000 * result.effectiveRowHeight).toBeCloseTo(15_000_000, 0);
  });

  it("handles zero/negative inputs without dividing by zero", () => {
    expect(computeScrollScale(0, 28, 15_000_000)).toEqual({ scale: 1, effectiveRowHeight: 28 });
    expect(computeScrollScale(1000, 0, 15_000_000)).toEqual({ scale: 1, effectiveRowHeight: 0 });
  });

  it("is exactly at the boundary when natural height equals the cap", () => {
    const result = computeScrollScale(500_000, 30, 15_000_000);
    expect(result.scale).toBe(1);
  });
});
