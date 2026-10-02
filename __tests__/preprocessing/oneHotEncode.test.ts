import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords } from "../../lib/ml/preprocessing/types";

describe("one-hot-encode", () => {
  const t = requireTransform("one-hot-encode");

  it("produces alphabetically sorted binary columns", () => {
    const df = dfFromRecords([{ animal: "cat" }, { animal: "dog" }, { animal: "bird" }]);
    const { result } = t.fitTransform(df, { columns: ["animal"], handleUnknown: "all-zeros", dropFirst: false });
    const cols = result.df.columns.map(c => c.name);
    expect(cols).toContain("animal_bird");
    expect(cols).toContain("animal_cat");
    expect(cols).toContain("animal_dog");
    // bird is first alphabetically → row 2 (bird) should be [1, 0, 0]
    const bird = result.df.columns.find(c => c.name === "animal_bird")!;
    expect(bird.values[0]).toBe(0); // row 0 is cat
    expect(bird.values[2]).toBe(1); // row 2 is bird
  });

  it("handles unknown category with all-zeros", () => {
    const train = dfFromRecords([{ x: "a" }, { x: "b" }]);
    const { state } = t.fitTransform(train, { columns: ["x"], handleUnknown: "all-zeros", dropFirst: false });
    const test = dfFromRecords([{ x: "c" }]);
    const result = t.transform(test, { columns: ["x"], handleUnknown: "all-zeros", dropFirst: false }, state);
    const vals = result.df.columns.filter(c => c.name.startsWith("x_")).map(c => c.values[0]);
    expect(vals.every(v => v === 0)).toBe(true);
  });

  it("dropFirst removes the first category column", () => {
    const df = dfFromRecords([{ c: "a" }, { c: "b" }, { c: "c" }]);
    const { result, state } = t.fitTransform(df, { columns: ["c"], handleUnknown: "all-zeros", dropFirst: true });
    const ohCols = result.df.columns.filter(c => c.name.startsWith("c_"));
    const s = state as { categories: Record<string, string[]> };
    // Should have categories.length - 1 columns
    expect(ohCols.length).toBe(s.categories["c"].length - 1);
  });
});
