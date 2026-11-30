// What a full Research run records about its bound data (M8): the scan of the rows with the configured label and split, and the lines REPRODUCTION.md gets.

import { describe, expect, it } from "vitest";
import { integrityMarkdown, researchIntegrity, researchIntegrityInput } from "../../lib/research/execution/integrity";
import type { ResearchRun } from "../../lib/research/types";

const rows = Array.from({ length: 300 }, (_, i) => ({ x1: i % 97, x2: (i * 7) % 89, y: i % 3 === 0 ? "a" : "b", part: i % 10 < 7 ? "train" : "test" }));
// twelve test rows copied from training rows
const copied = rows.map((row, i) => (i % 10 === 8 && i < 120 ? { ...rows[i - 8], part: "test" } : row));

describe("a run's data integrity", () => {
  it("reads the configured label, split and features, and leaves out pictures and unset labels", () => {
    expect(researchIntegrityInput(rows, { label: "y", splitColumn: "part", features: ["x1", "x2", "gone"] })).toMatchObject({ target: "y", splitColumn: "part", features: ["x1", "x2"] });
    expect(researchIntegrityInput(rows, { label: "y", splitColumn: "" })).toMatchObject({ splitColumn: null });
    expect(researchIntegrityInput(rows, {})).toBeNull();
    expect(researchIntegrityInput(rows, { label: "nope" })).toBeNull();
    expect(researchIntegrityInput([{ __pixels: "00", label: "a" }], { label: "label" })).toBeNull();
  });

  it("finds copies between the parts and says so in the record", async () => {
    const found = await researchIntegrity(copied, { label: "y", splitColumn: "part", features: ["x1", "x2"] });
    expect(found!.blocking.join(" ")).toMatch(/test rows are also in training/);
    expect(found!.score).toBeLessThanOrEqual(49);
    expect(found!.split).toBe("column");
    const unsplit = await researchIntegrity(rows, { label: "y", features: ["x1", "x2"] });
    expect(unsplit!.split).toBe("none");
    const text = integrityMarkdown([{ id: "run_1", integrity: found } as unknown as ResearchRun, { id: "run_2" } as unknown as ResearchRun]);
    expect(text).toContain("## Data integrity of the runs");
    expect(text).toMatch(/run_1: score \d+ of 100 on 300 rows.*blocking:/);
    expect(text).not.toContain("run_2");
    expect(integrityMarkdown([])).toBe("");
  });
});
