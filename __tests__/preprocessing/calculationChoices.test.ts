import { describe, it, expect } from "vitest";
import { requireTransform } from "../../lib/ml/preprocessing/registry";
import { dfFromRecords, type DataFrame } from "../../lib/ml/preprocessing/types";
import { area, parseWkt, perimeter, type Geometry } from "../../lib/geo/geometry";
import { evaluateCalculatedField } from "../../components/studio/dashboard/calculatedFields";
import { applyTopNFilters } from "../../components/studio/dashboard/filterEngine";
import type { FilterCondition } from "../../components/studio/dashboard/types";

// Each of these is a behaviour with an alternative: the default is what DLWAY has always done, the other is a setting a person can switch on.
// feature-parity-pipelines/STATUS.md ("Decisions that are yours") lists them.

describe("k-means starts", () => {
  const t = requireTransform("cluster-rows");
  const points = (): { x: number; y: number }[] => {
    let s = 11;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
    const rows: { x: number; y: number }[] = [];
    for (let c = 0; c < 10; c++) {
      const a = (c / 10) * 2 * Math.PI;
      for (let i = 0; i < 30; i++) rows.push({ x: 6 * Math.cos(a) + (rnd() - 0.5) * 3, y: 6 * Math.sin(a) + (rnd() - 0.5) * 3 });
    }
    return rows;
  };
  const spread = (df: DataFrame, centroids: number[][]): number => {
    const x = df.columns.find((c) => c.name === "x")!.values as number[];
    const y = df.columns.find((c) => c.name === "y")!.values as number[];
    return x.reduce((sum, _, i) => sum + Math.min(...centroids.map((c) => (x[i] - c[0]) ** 2 + (y[i] - c[1]) ** 2)), 0);
  };
  const run = (extra: Record<string, unknown>) => {
    const df = dfFromRecords(points());
    const { state } = t.fitTransform(df, { algorithm: "kmeans", k: 10, columns: ["x", "y"], standardize: false, seed: 13, ...extra });
    return spread(df, (state as { centroids: number[][] }).centroids);
  };

  it("tries 20 starts by default and keeps the best", () => {
    expect(run({})).toBeCloseTo(run({ restarts: 20 }), 6);
  });

  it("a single start, when asked, can land on a worse grouping", () => {
    const one = run({ restarts: 1 });
    expect(one).toBeGreaterThan(run({ restarts: 20 }) + 100);
  });
});

describe("polygons: what the area and the perimeter count", () => {
  // a 1-degree square near the equator with a 0.2-degree hole
  const square = parseWkt("POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0), (0.4 0.4, 0.6 0.4, 0.6 0.6, 0.4 0.6, 0.4 0.4))") as Geometry;

  it("counts every ring in the perimeter, hole included, unless asked for the outline only", () => {
    const all = perimeter(square);
    const outer = perimeter(square, { rings: "outer" });
    expect(all).toBeGreaterThan(outer);
    expect(all - outer).toBeCloseTo(perimeter(parseWkt("POLYGON ((0.4 0.4, 0.6 0.4, 0.6 0.6, 0.4 0.6, 0.4 0.4))") as Geometry), 3);
    expect(perimeter(square, { rings: "all" })).toBe(all);
  });

  it("works the area on the sphere by default, and on a flat plane when asked (close for a small shape)", () => {
    const sphere = area(square);
    const flat = area(square, { surface: "flat" });
    expect(area(square, { surface: "sphere" })).toBe(sphere);
    expect(sphere).toBeGreaterThan(1.1e10); // about 111 km by 111 km, less the hole
    expect(Math.abs(flat - sphere) / sphere).toBeLessThan(0.002);
    expect(flat).not.toBe(sphere);
  });

  it("drifts further from the sphere for a big shape", () => {
    const big = parseWkt("POLYGON ((0 0, 40 0, 40 40, 0 40, 0 0))") as Geometry;
    expect(Math.abs(area(big, { surface: "flat" }) - area(big)) / area(big)).toBeGreaterThan(0.01);
  });

  it("is the third value of AREA and PERIMETER in a formula", () => {
    const shape = "POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0), (0.4 0.4, 0.6 0.4, 0.6 0.6, 0.4 0.6, 0.4 0.4))";
    const f = (formula: string) => evaluateCalculatedField(formula, { s: shape }) as number | null;
    expect(f('AREA([s], "km", "flat")')).toBeCloseTo(area(square, { surface: "flat" }) / 1e6, 6);
    expect(f('AREA([s], "km")')).toBeCloseTo(area(square) / 1e6, 6);
    expect(f('PERIMETER([s], "km", "outer")')).toBeCloseTo(perimeter(square, { rings: "outer" }) / 1000, 6);
    expect(f('PERIMETER([s], "km")')).toBeCloseTo(perimeter(square) / 1000, 6);
    expect(f('AREA([s], "km", "oval")')).toBeNull();
  });

  it("measures a table of shapes with the same two settings", () => {
    const t = requireTransform("geo-calculate");
    const df = dfFromRecords([{ shape: "POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0), (0.4 0.4, 0.6 0.4, 0.6 0.6, 0.4 0.6, 0.4 0.4))" }]);
    const col = (r: DataFrame, name: string) => r.columns.find((c) => c.name === name)!.values[0] as number;
    const base = t.fitTransform(df, { operation: "measure", geometryColumn: "shape", outputName: "g" }).result.df;
    const chosen = t.fitTransform(df, { operation: "measure", geometryColumn: "shape", outputName: "g", surface: "flat", rings: "outer" }).result.df;
    expect(col(base, "g_perimeter_km")).toBeCloseTo(perimeter(square) / 1000, 6);
    expect(col(chosen, "g_perimeter_km")).toBeCloseTo(perimeter(square, { rings: "outer" }) / 1000, 6);
    expect(col(chosen, "g_area_km2")).toBeCloseTo(area(square, { surface: "flat" }) / 1e6, 6);
    expect(col(base, "g_area_km2")).toBeCloseTo(area(square) / 1e6, 6);
  });
});

describe("interpolation at the ends of a column", () => {
  const t = requireTransform("interpolate-numeric");
  const values = (extra: Record<string, unknown>) => {
    const df = dfFromRecords([{ v: null }, { v: 10 }, { v: null }, { v: 30 }, { v: null }, { v: null }]);
    return t.fitTransform(df, { method: "linear", columns: ["v"], ...extra }).result.df.columns[0].values;
  };

  it("carries the line on past the ends by default", () => {
    expect(values({})).toEqual([0, 10, 20, 30, 40, 50]);
    expect(values({ edges: "extrapolate" })).toEqual(values({}));
  });

  it("leaves the empty values before the first and after the last known one empty when asked", () => {
    expect(values({ edges: "empty" })).toEqual([null, 10, 20, 30, null, null]);
  });

  it("fills nothing at all when there is no known value on either side", () => {
    const df = dfFromRecords([{ v: null }, { v: 5 }, { v: null }]);
    expect(t.fitTransform(df, { method: "linear", edges: "empty" }).result.df.columns[0].values).toEqual([null, 5, null]);
  });
});

describe("union and a column that holds numbers in one table and words in another", () => {
  const t = requireTransform("union");
  const numbers = () => dfFromRecords([{ id: 1, amount: 10 }, { id: 2, amount: 20.5 }]);
  const words = () => dfFromRecords([{ id: 3, amount: "n/a" }]);
  const run = (inputs: DataFrame[], params: Record<string, unknown>) => {
    const state = t.fitMulti!(inputs, params as never);
    return t.transformMulti!(inputs, params as never, state);
  };

  it("keeps every value and makes the column text by default", () => {
    const result = run([numbers(), words()], { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null" });
    expect(result.assertionPassed).toBeUndefined();
    const amount = result.df.columns.find((c) => c.name === "amount")!;
    expect(amount.type).toBe("string");
    expect(amount.values).toEqual(["10", "20.5", "n/a"]);
  });

  it("stops and names the column when asked to refuse the mix", () => {
    const result = run([numbers(), words()], { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", mixedTypes: "stop" });
    expect(result.assertionPassed).toBe(false);
    expect(result.diagnostics.join(" ")).toMatch(/mixed types.*amount/);
    expect(result.df.rowCount).toBe(2);
  });

  it("does not call whole and decimal numbers a mix", () => {
    const whole = dfFromRecords([{ id: 1, amount: 10 }]);
    const decimal = dfFromRecords([{ id: 2, amount: 20.5 }]);
    const result = run([whole, decimal], { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", mixedTypes: "stop" });
    expect(result.assertionPassed).toBeUndefined();
    expect(result.df.rowCount).toBe(2);
  });

  it("checks the columns in the same place when they line up by position", () => {
    const other = dfFromRecords([{ key: 3, value: "n/a" }]);
    const stopped = run([numbers(), other], { columnAlignment: "by_position", schemaMismatchStrategy: "fill_null", mixedTypes: "stop" });
    expect(stopped.assertionPassed).toBe(false);
    expect(stopped.diagnostics.join(" ")).toMatch(/column 2/);
    expect(run([numbers(), other], { columnAlignment: "by_position", schemaMismatchStrategy: "fill_null" }).df.rowCount).toBe(3);
  });
});

describe("Top N and the rows tied at the cut-off", () => {
  const rows = [
    { name: "Delta", sales: 50 },
    { name: "Bravo", sales: 80 },
    { name: "Echo", sales: 50 },
    { name: "Alpha", sales: 50 },
    { name: "Charlie", sales: 10 },
  ];
  const top = (extra: Record<string, unknown>) =>
    applyTopNFilters(rows, [{ id: "t", field: "name", fieldType: "dimension", op: "top_n", topN: 2, topNMeasure: "sales", ...extra } as FilterCondition]).map((r) => r.name);

  it("keeps the order of the data among tied rows by default", () => {
    expect(top({})).toEqual(["Bravo", "Delta"]);
    expect(top({ topNTies: "data" })).toEqual(["Bravo", "Delta"]);
  });

  it("orders tied rows by name when asked", () => {
    expect(top({ topNTies: "name" })).toEqual(["Bravo", "Alpha"]);
  });

  it("keeps every tied row when asked, so there can be more than N", () => {
    expect(top({ topNTies: "all" })).toEqual(["Bravo", "Delta", "Echo", "Alpha"]);
    expect(top({ topNTies: "all", topN: 1 })).toEqual(["Bravo"]);
  });

  it("counts the rows left out into the Others row either way", () => {
    const others = applyTopNFilters(rows, [{ id: "t", field: "name", fieldType: "dimension", op: "top_n", topN: 2, topNMeasure: "sales", topNOther: "Others", topNTies: "all" } as FilterCondition]);
    expect(others.map((r) => r.name)).toEqual(["Bravo", "Delta", "Echo", "Alpha", "Others"]);
    expect(others[others.length - 1].sales).toBe(10);
  });
});
