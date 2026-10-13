import { describe, it, expect } from "vitest";
import "../../lib/ml/preprocessing/transforms";
import { getTransform, requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { getDataHubRibbon, getTransformsForSurface } from "../../lib/ml/preprocessing/surfaces";

/** A frame with a real true/false column (dfFromRecords only reads numbers and text). */
const withFlag = (flags: boolean[], extra: Record<string, string[]> = {}): DataFrame => ({
  columns: [{ name: "Churn", type: "boolean", values: flags }, ...Object.entries(extra).map(([name, values]) => ({ name, type: "string" as const, values }))],
  rowCount: flags.length,
  metadata: {},
}) as DataFrame;

describe("true/false columns are categorical", () => {
  const encoders = ["one-hot-encode", "ordinal-encode", "frequency-encode", "hashing-encode", "rare-label-grouping", "target-encode", "woe-encode"];

  it("lets every encoder's column picker choose a true/false column", () => {
    for (const id of encoders) {
      const columns = requireTransform(id).paramsSchema.properties.columns;
      expect(columns?.acceptedColumnTypes, id).toEqual(["string", "boolean"]);
      expect(columns?.label, id).toMatch(/true\/false/);
    }
  });

  it("encodes a true/false column that was picked by name", () => {
    const df = withFlag([true, false, true], { plan: ["a", "b", "a"] });
    const { result } = requireTransform("one-hot-encode").fitTransform(df, { columns: ["Churn"] } as never);
    const names = result.df.columns.map((c) => c.name);
    expect(names).toEqual(["Churn_false", "Churn_true", "plan"]);
    expect(result.df.columns.find((c) => c.name === "Churn_true")!.values).toEqual([1, 0, 1]);
    const ordinal = requireTransform("ordinal-encode").fitTransform(df, { columns: ["Churn"] } as never).result;
    const values = ordinal.df.columns.find((c) => c.name === "Churn")!.values;
    expect(values).toEqual([1, 0, 1]);
  });

  it("includes a true/false column when no columns are picked", () => {
    const { result } = requireTransform("one-hot-encode").fitTransform(withFlag([true, false]), { columns: [] } as never);
    expect(result.df.columns.map((c) => c.name)).toEqual(["Churn_false", "Churn_true"]);
  });
});

describe("where the split step is offered", () => {
  it("is not in PrepFlow's palette, since Data Hub assigns the splits", () => {
    const ids = getTransformsForSurface("prepflow").map((t) => t.id);
    expect(ids).not.toContain("split-dataset");
    expect(ids).toContain("one-hot-encode");
    expect(ids).toContain("smote");
  });

  it("is still registered, so a recipe that has it and the Pipelines step keep running", () => {
    const split = getTransform("split-dataset");
    expect(split).toBeDefined();
    const df = dfFromRecords(Array.from({ length: 10 }, (_, i) => ({ x: i })));
    const { result } = split!.fitTransform(df, { trainFraction: 0.6, valFraction: 0.2, testFraction: 0.2, splitMode: "sequential", randomSeed: 1 } as never);
    expect(result.df.rowCount).toBe(10);
  });
});

describe("Bin in the Transform window", () => {
  it("is on the ribbon with the other column tools", () => {
    const column = getDataHubRibbon().column.map((t) => t.id);
    expect(column).toContain("bin");
    expect(getTransformsForSurface("dataHub").map((t) => t.id)).toContain("bin");
  });
});
