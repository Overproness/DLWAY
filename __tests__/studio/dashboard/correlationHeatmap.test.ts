import { describe, it, expect } from "vitest";
import { correlationMatrix, correlationValue, usableFields } from "../../../lib/formula/correlation";
import { computeWidgetChartData, type WidgetChartContext } from "../../../components/studio/dashboard/chartData";
import { emptyStateHint } from "../../../components/studio/dashboard/shelfConfig";
import { ROWS_FIELD } from "../../../components/studio/dashboard/aggFns";
import { buildHeatmapCode } from "../../../components/studio/dashboard/chartGenerators/heatmap/render";
import { createShelfState, DEFAULT_MARKS, type CalculatedField, type DashboardWidget, type Field } from "../../../components/studio/dashboard/types";

describe("correlation", () => {
  it("reads cells the way every other summary does", () => {
    expect(correlationValue(3)).toBe(3);
    expect(correlationValue("1,200")).toBe(1200);
    expect(correlationValue(true)).toBe(1);
    expect(correlationValue("No")).toBe(0);
    expect(correlationValue("")).toBeNull();
    expect(correlationValue(null)).toBeNull();
    expect(correlationValue("abc")).toBeNull();
  });

  it("matches hand-worked Pearson values", () => {
    // x = 1..5, y = 2x (r = 1), z = -x (r = -1), w = 1,3,2,5,4 (r with x = 0.8)
    const rows = [1, 2, 3, 4, 5].map((x, i) => ({ x, y: 2 * x, z: -x, w: [1, 3, 2, 5, 4][i] }));
    const m = correlationMatrix(rows, ["x", "y", "z", "w"]);
    expect(m.r[0][1]).toBeCloseTo(1, 12);
    expect(m.r[0][2]).toBeCloseTo(-1, 12);
    expect(m.r[0][3]).toBeCloseTo(0.8, 12);
    expect(m.r[1][3]).toBeCloseTo(0.8, 12);
    expect(m.r[2][3]).toBeCloseTo(-0.8, 12);
    for (let i = 0; i < 4; i++) expect(m.r[i][i]).toBeCloseTo(1, 12);
    expect(m.r[3][0]).toBe(m.r[0][3]);
  });

  it("uses only the rows where both cells have a value, and says how many", () => {
    const rows = [{ a: 1, b: 2 }, { a: 2, b: 4 }, { a: 3, b: "" }, { a: null, b: 9 }, { a: 4, b: 8 }];
    const m = correlationMatrix(rows, ["a", "b"]);
    expect(m.n[0][1]).toBe(3);
    expect(m.r[0][1]).toBeCloseTo(1, 12);
  });

  it("counts a Yes/No column as 1 and 0", () => {
    const rows = [{ churn: "Yes", calls: 5 }, { churn: "Yes", calls: 4 }, { churn: "No", calls: 1 }, { churn: "No", calls: 2 }, { churn: "No", calls: 0 }];
    const r = correlationMatrix(rows, ["churn", "calls"]).r[0][1]!;
    expect(r).toBeGreaterThan(0.9);
  });

  it("has no value for too few shared rows or a column that never changes, instead of 0", () => {
    expect(correlationMatrix([{ a: 1, b: 1 }, { a: 2, b: 2 }], ["a", "b"]).r[0][1]).toBeNull();
    expect(correlationMatrix([{ a: 1, b: 5 }, { a: 2, b: 5 }, { a: 3, b: 5 }], ["a", "b"]).r[0][1]).toBeNull();
  });

  it("is stable for values far from zero", () => {
    const rows = [0, 1, 2, 3, 4].map((i) => ({ big: 1e9 + i, small: i }));
    expect(correlationMatrix(rows, ["big", "small"]).r[0][1]).toBeCloseTo(1, 9);
  });

  it("says which fields cannot be correlated, and why", () => {
    const rows = [{ id: "a", n: 1, k: 7 }, { id: "b", n: 2, k: 7 }, { id: "c", n: 3, k: 7 }, { id: "d", n: 4, k: 7 }];
    const { usable, skipped } = usableFields(rows, ["id", "n", "k"]);
    expect(usable).toEqual(["n"]);
    expect(skipped).toEqual([{ field: "id", reason: "not-numeric" }, { field: "k", reason: "constant" }]);
  });
});

describe("the heatmap with only numbers in Values", () => {
  const measure = (id: string, name = id): Field => ({ id, name, type: "measure" }) as Field;
  const widget = (patch: Partial<DashboardWidget["shelves"]>, chartType = "heatmap"): DashboardWidget => ({
    id: "w1",
    chartType,
    shelves: { ...createShelfState(), ...patch },
    marks: { ...DEFAULT_MARKS },
    datasetId: "d1",
    x: 0,
    y: 0,
    width: 320,
    height: 280,
  });
  const records = [
    { customerID: "a", tenure: 1, spend: 20, churn: "Yes", rating: 5 },
    { customerID: "b", tenure: 2, spend: 41, churn: "Yes", rating: 4 },
    { customerID: "c", tenure: 3, spend: 59, churn: "No", rating: 5 },
    { customerID: "d", tenure: 4, spend: 82, churn: "No", rating: 3 },
    { customerID: "e", tenure: 5, spend: 100, churn: "No", rating: 4 },
  ];
  const ctx = (calculatedFields: CalculatedField[] = []): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["customerID", "tenure", "spend", "churn", "rating"], records } as never },
    aggregateCache: {},
    calculatedFields,
    conditionsFor: () => [],
  });

  it("draws a square matrix of correlations", () => {
    const result = computeWidgetChartData(widget({ rows: [measure("tenure"), measure("spend"), measure("rating")] }), ctx());
    expect(result.hasConfig).toBe(true);
    expect(result.matrix?.kind).toBe("correlation");
    expect(result.measureKeys).toEqual(["tenure", "spend", "rating"]);
    expect(result.chartData.map((d) => d.name)).toEqual(["tenure", "spend", "rating"]);
    const tenure = result.chartData[0];
    expect(tenure.tenure).toBeCloseTo(1, 12);
    expect(tenure.spend).toBeGreaterThan(0.99);
    expect(result.chartData[1].tenure).toBe(tenure.spend);
  });

  it("applies the same filters as the other charts", () => {
    const filtered: WidgetChartContext = { ...ctx(), conditionsFor: () => [{ id: "f", field: "customerID", fieldType: "dimension", op: "in", values: ["a", "b", "c"], scope: "page" }] as never };
    const all = computeWidgetChartData(widget({ rows: [measure("tenure"), measure("rating")] }), ctx());
    const some = computeWidgetChartData(widget({ rows: [measure("tenure"), measure("rating")] }), filtered);
    expect(some.chartData[0].rating).not.toBeCloseTo(Number(all.chartData[0].rating), 3);
  });

  it("leaves out what cannot be correlated and says so", () => {
    const rate = { id: "rate", name: "Churn Rate", expression: 'COUNTIF([churn] = "Yes") / COUNTROWS()', resultType: "measure", datasetId: "d1" } as CalculatedField;
    const result = computeWidgetChartData(
      widget({ rows: [measure("tenure"), measure("spend"), measure("customerID", "customerID"), ROWS_FIELD, { id: "__calc_rate", name: "Churn Rate", type: "measure", calc: true, formulaMeasure: true } as Field] }),
      ctx([rate]),
    );
    expect(result.measureKeys).toEqual(["tenure", "spend"]);
    expect(result.matrix?.note).toContain("customerID is not a number");
    expect(result.matrix?.note).toContain("Number of rows is the same on every row");
    expect(result.matrix?.note).toContain("Churn Rate is a measure");
  });

  it("counts a Yes/No field as 1 and 0", () => {
    const result = computeWidgetChartData(widget({ rows: [measure("churn"), measure("rating")] }), ctx());
    expect(result.hasConfig).toBe(true);
    // churn = 1,1,0,0,0 against rating = 5,4,5,3,4: r = 0.6 / sqrt(1.2 * 2.8) by hand
    expect(Number(result.chartData[0].rating)).toBeCloseTo(0.6 / Math.sqrt(1.2 * 2.8), 12);
  });

  it("says what is missing when fewer than two fields can be correlated", () => {
    const result = computeWidgetChartData(widget({ rows: [measure("tenure"), measure("customerID")] }), ctx());
    expect(result.hasConfig).toBe(false);
    expect(result.notice).toMatch(/at least two numeric fields that change.*customerID is not a number/);
  });

  it("is not used when a category is in Rows, so the usual heatmap is unchanged", () => {
    const result = computeWidgetChartData(widget({ columns: [{ id: "churn", name: "churn", type: "dimension" } as Field], rows: [measure("tenure"), measure("spend")] }), ctx());
    expect(result.matrix).toBeUndefined();
    expect(result.chartData.map((d) => d.name).sort()).toEqual(["No", "Yes"]);
  });

  it("says a dataset that is not held in the browser cannot do it yet", () => {
    const big: WidgetChartContext = { ...ctx(), sources: [{ id: "d1", name: "d1", access: "cursor", totalRows: 9_000_000 } as never] };
    const result = computeWidgetChartData(widget({ rows: [measure("tenure"), measure("spend")] }), big);
    expect(result.hasConfig).toBe(false);
    expect(result.notice).toMatch(/too large to hold/);
  });
});

describe("the heatmap's code", () => {
  const data = [{ name: "tenure", tenure: 1, spend: 0.99 }, { name: "spend", tenure: 0.99, spend: 1 }];
  const base = { measureKeys: ["tenure", "spend"], palette: ["#111", "#eee"], measureLabels: { tenure: "Tenure", spend: "Spend" } };

  it("is valid code in both modes", () => {
    for (const correlationMatrix of [true, false]) {
      const code = buildHeatmapCode(data as never, { ...base, correlationMatrix } as never);
      expect(() => new Function("d3", "svg", "width", "height", "window", "document", "navigator", code), String(correlationMatrix)).not.toThrow();
    }
  });

  it("uses a fixed blue-to-red scale and labels every cell as a correlation", () => {
    const code = buildHeatmapCode(data as never, { ...base, correlationMatrix: true } as never);
    expect(code).toContain("d3.interpolateRdBu(1 - (v + 1) / 2)");
    expect(code).toContain('"r = "'.replace(/"/g, ""));
    expect(code).toContain("Correlation matrix of");
    expect(code).toContain("n/a");
    expect(code).not.toContain("colExtent");
  });

  it("keeps the usual per-column scale otherwise, and names the columns by their labels", () => {
    const code = buildHeatmapCode(data as never, base as never);
    expect(code).toContain("colExtent");
    expect(code).not.toContain("interpolateRdBu");
    expect(code).toContain('const labels = {"tenure":"Tenure","spend":"Spend"}');
    expect(code).toContain("labels[k] ?? k");
  });
});

describe("what an empty chart says it needs", () => {
  const empty = createShelfState();
  const field = (type: "dimension" | "measure"): Field => ({ id: "f", name: "f", type }) as Field;

  it("names the wells that are still empty", () => {
    expect(emptyStateHint("bar", empty)).toBe("Needs a field in Columns and a number or any field to count in Rows.");
    expect(emptyStateHint("bar", { ...empty, columns: [field("dimension")] })).toBe("Needs a number or any field to count in Rows.");
    expect(emptyStateHint("bar", { ...empty, rows: [field("measure")] })).toBe("Needs a field in Columns.");
    expect(emptyStateHint("donut", empty)).toBe("Needs a field in Legend and a number or any field to count in Values.");
    expect(emptyStateHint("card", empty)).toBe("Needs a number or any field to count in Value.");
    expect(emptyStateHint("histogram", empty)).toBe("Needs a number or any field to count in Value.");
    expect(emptyStateHint("scatter", empty)).toContain("in X and a number or any field to count in Y");
    expect(emptyStateHint("count-plot", empty)).toBe("Needs a field in Category.");
  });

  it("explains the heatmap's two ways to be filled", () => {
    expect(emptyStateHint("heatmap", empty)).toMatch(/field in Rows and one in Columns.*two or more numbers in Values alone/);
    expect(emptyStateHint("heatmap", { ...empty, columns: [field("dimension")], rows: [field("measure")] })).toBe("Add a field to see this chart.");
  });

  it("says something sensible once the wells are full", () => {
    expect(emptyStateHint("bar", { ...empty, columns: [field("dimension")], rows: [field("measure")] })).toBe("Add a field to see this chart.");
  });
});
