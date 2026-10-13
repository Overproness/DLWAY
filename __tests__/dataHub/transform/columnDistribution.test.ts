import { describe, it, expect } from "vitest";
import { columnDistribution } from "../../../lib/dataHub/transform/columnDistribution";

describe("column distribution", () => {
  it("draws a column of many different numbers as a histogram", () => {
    const values = Array.from({ length: 100 }, (_, i) => i);
    const d = columnDistribution(values, "int64")!;
    expect(d.kind).toBe("histogram");
    expect(d.bars).toHaveLength(10);
    expect(d.bars.every((b) => b.count === 10)).toBe(true);
    expect(d.bars[0].label).toBe("0 to 9.9");
    expect(d.distinct).toBe(100);
  });

  it("draws a column with few different numbers as a bar for each, and text by its most common values", () => {
    const few = columnDistribution([1, 1, 2, 2, 2, 3], "int64")!;
    expect(few.kind).toBe("values");
    expect(few.bars).toEqual([{ label: "2", count: 3 }, { label: "1", count: 2 }, { label: "3", count: 1 }]);
    const text = columnDistribution(["b", "a", "b", "c", "b", "a", null, ""], "string")!;
    expect(text.bars).toEqual([{ label: "b", count: 3 }, { label: "a", count: 2 }, { label: "c", count: 1 }]);
    expect(text.filled).toBe(6);
  });

  it("keeps the eight most common values and ignores empty cells; nothing at all is no chart", () => {
    const many = Array.from({ length: 30 }, (_, i) => `v${i % 12}`);
    expect(columnDistribution(many, "string")!.bars).toHaveLength(8);
    expect(columnDistribution([null, "", "  "], "string")).toBeNull();
  });
});
