import { describe, expect, it } from "vitest";
import "@/lib/ml/preprocessing/transforms";
import { requireTransform } from "@/lib/ml/preprocessing/registry";
import type { DataFrame } from "@/lib/ml/preprocessing/types";

// The transform as it was before it was made faster, to check the new one gives the same table.
function oldTransform(df: DataFrame, state: { categories: Record<string, string[]>; dropFirst: boolean; handleUnknown: string }) {
  const newCols: DataFrame["columns"] = [];
  const diagnostics: string[] = [];
  const colsToDrop = new Set(Object.keys(state.categories));
  for (const col of df.columns) {
    if (!colsToDrop.has(col.name)) { newCols.push(col); continue; }
    const cats = state.categories[col.name];
    const start = state.dropFirst ? 1 : 0;
    for (let ci = start; ci < cats.length; ci++) {
      const cat = cats[ci];
      const values = col.values.map((v) => {
        if (v == null) return null;
        const s = String(v);
        if (!cats.includes(s)) { if (state.handleUnknown === "error") throw new Error(`Unknown category "${s}" in column "${col.name}"`); return 0; }
        return s === cat ? 1 : 0;
      });
      newCols.push({ name: `${col.name}_${cat}`, type: "float64", values } as never);
    }
    const unknowns = col.values.filter((v) => v != null && !cats.includes(String(v))).length;
    if (unknowns > 0) diagnostics.push(`"${col.name}": ${unknowns} unknown categories → all-zeros`);
  }
  return { df: { ...df, columns: newCols }, diagnostics: diagnostics.length ? diagnostics : [`One-hot encoded ${colsToDrop.size} columns`] };
}

const frame = (values: unknown[]): DataFrame => ({
  rowCount: values.length,
  columns: [
    { name: "n", type: "float64", values: values.map((_, i) => i) },
    { name: "c", type: "string", values },
    { name: "b", type: "boolean", values: values.map((v, i) => (v == null ? null : i % 2 === 0)) },
  ],
} as unknown as DataFrame);

describe("one-hot encoding", () => {
  const t = requireTransform("one-hot-encode");
  for (const dropFirst of [false, true]) {
    for (const handleUnknown of ["ignore", "all-zeros"] as const) {
      it(`gives the same table as before (dropFirst ${dropFirst}, unknown ${handleUnknown})`, () => {
        const train = frame(["a", "b", null, "c", "a", 3, "b"]);
        const params = { columns: ["c", "b"], dropFirst, handleUnknown };
        const state = t.fit(train, params as never) as never;
        const apply = frame(["c", "z", null, "a", 3, "q", "b"]);
        expect(t.transform(apply, params as never, state)).toEqual(oldTransform(apply, state));
      });
    }
  }
  it("still stops on an unknown category when asked to", () => {
    const params = { columns: ["c"], dropFirst: false, handleUnknown: "error" };
    const state = t.fit(frame(["a", "b"]), params as never);
    expect(() => t.transform(frame(["a", "zz"]), params as never, state)).toThrow('Unknown category "zz" in column "c"');
  });
});
