import { describe, it, expect } from "vitest";
import { renderChart } from "../../parity/harness/chartRender";
import { aggregateCells, canRepeatValue, nextAggFor, shelfItemId, valueKeysOf, valueTitle, AGG_OPTIONS, SUMMARY_AGG_OPTIONS, ROWS_FIELD } from "../../../components/studio/dashboard/aggFns";
import { computeWidgetChartData, valueLabelsFor, type WidgetChartContext } from "../../../components/studio/dashboard/chartData";
import { allowsRawValues } from "../../../components/studio/dashboard/shelfConfig";
import { buildMatrixCode } from "../../../components/studio/dashboard/chartGenerators/matrix/render";
import { createShelfState, DEFAULT_MARKS, type AggFn, type DashboardWidget, type Field } from "../../../components/studio/dashboard/types";

const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
const measure = (id: string, agg?: AggFn, extra: Partial<Field> = {}): Field => ({ id, name: id, type: "measure", agg, ...extra }) as Field;
const widget = (chartType: string, patch: Partial<DashboardWidget["shelves"]>): DashboardWidget => ({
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

// Three contracts; MonthlyCharges is chosen so that the average, the median, the sum and the raw values are all different numbers.
const records = [
  { contract: "Month", churn: "Yes", charges: 10, tenure: 1 },
  { contract: "Month", churn: "No", charges: 20, tenure: 1 },
  { contract: "Month", churn: "No", charges: 90, tenure: 5 },
  { contract: "Year", churn: "No", charges: 40, tenure: 24 },
  { contract: "Year", churn: "No", charges: 60, tenure: 24 },
];
const ctx = (): WidgetChartContext => ({
  parameters: [],
  sources: [],
  datasetCache: { d1: { id: "d1", name: "d1", headers: ["contract", "churn", "charges", "tenure"], records } as never },
  aggregateCache: {},
  calculatedFields: [],
  conditionsFor: () => [],
});
const byName = (result: ReturnType<typeof computeWidgetChartData>, key: string) => Object.fromEntries(result.chartData.map((d) => [d.name, d[key]]));

describe("the same field on a value well more than once", () => {
  const average = measure("charges", "avg");
  const median = measure("charges", "median", { uid: "charges#2" });

  it("keeps a column that is used once under its own id, as before", () => {
    expect(valueKeysOf([measure("charges", "avg"), measure("tenure", "sum")])).toEqual(["charges", "tenure"]);
  });

  it("names each copy of a repeated column by what it is, so no two share a column of the data", () => {
    expect(valueKeysOf([average, median, measure("tenure", "sum")])).toEqual(["Average of charges", "Median of charges", "tenure"]);
    expect(valueKeysOf([measure("charges", "sum"), measure("charges", "sum", { uid: "charges#3" })])).toEqual(["Sum of charges", "Sum of charges (2)"]);
  });

  it("tells copies apart on the shelf by their uid, and an ordinary pill by its id", () => {
    expect(shelfItemId(average)).toBe("charges");
    expect(shelfItemId(median)).toBe("charges#2");
  });

  it("only a column with a calculation to pick can be repeated", () => {
    expect(canRepeatValue(measure("charges"))).toBe(true);
    expect(canRepeatValue(ROWS_FIELD)).toBe(false);
    expect(canRepeatValue(measure("rate", "sum", { formulaMeasure: true }))).toBe(false);
    expect(canRepeatValue(dimension("contract"))).toBe(false);
  });

  it("a second copy starts as a calculation the column does not have yet", () => {
    expect(nextAggFor(["sum"])).toBe("avg");
    expect(nextAggFor(["avg"])).toBe("sum");
    expect(nextAggFor(["sum", "avg"])).toBe("median");
    expect(nextAggFor([undefined])).toBe("avg");
  });

  it("a table draws an average and a median of the same column side by side", () => {
    const result = computeWidgetChartData(widget("table", { columns: [dimension("contract")], rows: [average, median, measure("churn", "count")] }), ctx());
    expect(result.measureKeys).toEqual(["Average of charges", "Median of charges", "churn"]);
    expect(byName(result, "Average of charges")).toEqual({ Month: 40, Year: 50 });
    expect(byName(result, "Median of charges")).toEqual({ Month: 20, Year: 50 });
    expect(byName(result, "churn")).toEqual({ Month: 3, Year: 2 });
  });

  it("names the columns of a table or matrix by their calculation, and other charts by their field", () => {
    const shelves = { columns: [dimension("contract")], rows: [average, median, measure("churn", "count")] };
    expect(valueLabelsFor(widget("matrix", shelves))).toEqual({ "Average of charges": "Average of charges", "Median of charges": "Median of charges", churn: "Count of churn" });
    expect(valueLabelsFor(widget("bar", { columns: [dimension("contract")], rows: [measure("charges", "avg"), measure("tenure", "sum")] }))).toEqual({ charges: "charges", tenure: "tenure" });
  });

  it("charts that read the dataset's own columns keep the column's id for every copy", () => {
    const result = computeWidgetChartData(widget("boxplot", { columns: [dimension("contract")], rows: [average, median] }), ctx());
    expect(result.measureKeys).toEqual(["charges", "charges"]);
  });

  it("an aggregate filter on a value reads that value, not a column that is not in the data", () => {
    // The same condition object every call, as the dashboard's filter state gives it (aggregate filters are told apart by identity).
    const conditions = [{ id: "f1", field: "charges", fieldType: "measure" as const, op: "gt" as const, numValue: 45, scope: "page" as const }];
    const filtered = computeWidgetChartData(widget("table", { columns: [dimension("contract")], rows: [average, median] }), { ...ctx(), conditionsFor: () => conditions });
    // The filter reads the first copy of the column, the average: only Year (50) is above 45.
    expect(filtered.chartData.map((d) => d.name)).toEqual(["Year"]);
  });
});

describe("Don't summarize", () => {
  it("is offered for a number field, after the calculations, and is not a summary", () => {
    expect(AGG_OPTIONS).toContain("none");
    expect(SUMMARY_AGG_OPTIONS).not.toContain("none");
    expect(valueTitle(measure("charges", "none"))).toBe("charges (raw)");
  });

  it("is not offered on a chart that shows one number", () => {
    expect(allowsRawValues("card")).toBe(false);
    expect(allowsRawValues("gauge")).toBe(false);
    expect(allowsRawValues("table")).toBe(true);
    expect(allowsRawValues("bar")).toBe(true);
    expect(allowsRawValues(undefined)).toBe(true);
  });

  it("aggregates a group to its first number when one number is still wanted", () => {
    expect(aggregateCells([null, 7, 9], "none")).toBe(7);
    expect(aggregateCells([], "none")).toBe(0);
  });

  it("a table gives every value of the field a row of its own, with the other values worked out over the rows that share it", () => {
    const result = computeWidgetChartData(widget("table", { columns: [dimension("contract")], rows: [measure("tenure", "none"), measure("charges", "sum")] }), ctx());
    expect(result.hasConfig).toBe(true);
    expect(result.chartData.map((d) => [d.name, d.tenure, d.charges])).toEqual([
      ["Month", 1, 30], // two Month rows have tenure 1: one row, their charges added
      ["Month", 5, 90],
      ["Year", 24, 100],
    ]);
  });

  it("a field that never repeats in a category gives one value per row, exactly as stored", () => {
    const result = computeWidgetChartData(widget("table", { columns: [dimension("contract")], rows: [measure("charges", "none")] }), ctx());
    expect(result.chartData.map((d) => [d.name, d.charges])).toEqual([
      ["Month", 10],
      ["Month", 20],
      ["Month", 90],
      ["Year", 40],
      ["Year", 60],
    ]);
  });

  it("a chart with one mark per name says which value a repeated name is", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("contract")], rows: [measure("charges", "none")] }), ctx());
    expect(result.chartData.map((d) => [d.name, d.charges])).toEqual([
      ["Month · 10", 10],
      ["Month · 20", 20],
      ["Month · 90", 90],
      ["Year · 40", 40],
      ["Year · 60", 60],
    ]);
  });

  it("a scatter keeps a mark per row instead of merging them by its colour field", () => {
    const merged = computeWidgetChartData(widget("scatter", { rows: [measure("charges", "sum")], columns: [measure("tenure", "sum")], color: [dimension("contract")] }), ctx());
    expect(merged.chartData).toHaveLength(2);
    const raw = computeWidgetChartData(widget("scatter", { rows: [measure("charges", "none")], columns: [measure("tenure", "none")], color: [dimension("contract")] }), ctx());
    expect(raw.chartData).toHaveLength(5);
    expect(raw.chartData[2]).toMatchObject({ charges: 90, tenure: 5, contract: "Month" });
  });

  it("says why a card or a split by colour cannot show a value that is not summarized", () => {
    const card = computeWidgetChartData(widget("card", { rows: [measure("charges", "none")] }), ctx());
    expect(card.hasConfig).toBe(false);
    expect(card.notice).toMatch(/charges is not summarized/);
    const split = computeWidgetChartData(widget("bar", { columns: [dimension("contract")], rows: [measure("charges", "none")], color: [dimension("churn")] }), ctx());
    expect(split.hasConfig).toBe(false);
    expect(split.notice).toMatch(/not summarized/);
  });
});

describe("the Total row of a matrix", () => {
  const matrix = (rows: Field[]) => computeWidgetChartData(widget("matrix", { columns: [dimension("contract")], rows }), ctx());

  it("is each column worked out over all of its rows, not the sum of the rows' averages", () => {
    const result = matrix([measure("charges", "avg"), measure("charges", "median", { uid: "charges#2" })]);
    expect(result.totals?.values).toEqual({ "Average of charges": 44, "Median of charges": 40 });
    expect(result.totals?.additive).toBe(false);
  });

  it("can be added across a row only when every value is a sum or a count", () => {
    expect(matrix([measure("charges", "sum"), measure("tenure", "count")]).totals).toEqual({ values: { charges: 220, tenure: 5 }, additive: true });
    expect(matrix([measure("charges", "sum"), measure("tenure", "avg")]).totals?.additive).toBe(false);
  });

  it("shows nothing for a value that is not summarized", () => {
    expect(matrix([measure("tenure", "none"), measure("charges", "sum")]).totals?.values).toEqual({ tenure: null, charges: 220 });
  });

  it("splitting by colour totals each column, and an average column is its own average", () => {
    const result = computeWidgetChartData(widget("matrix", { columns: [dimension("contract")], rows: [measure("charges", "avg")], color: [dimension("churn")] }), ctx());
    expect(result.totals?.values).toEqual({ No: 52.5, Yes: 10 });
    expect(result.totals?.additive).toBe(false);
  });

  it("is drawn as given, with no Total column when the values cannot be added", () => {
    const result = matrix([measure("charges", "avg"), measure("charges", "median", { uid: "charges#2" })]);
    const code = buildMatrixCode(result.chartData as never, {
      measureKeys: result.measureKeys,
      groupByKey: "name",
      measureLabels: valueLabelsFor(widget("matrix", { columns: [dimension("contract")], rows: [measure("charges", "avg"), measure("charges", "median", { uid: "charges#2" })] })),
      totals: result.totals,
    });
    expect(code).toContain("const showRowTotal = false;");
    expect(code).toContain('"Average of charges":44');
    expect(code).toContain('"Median of charges":"Median of charges"');
  });
});

describe("the matrix and table drawn", () => {
  const shelves = { columns: [dimension("contract")], rows: [measure("charges", "avg"), measure("charges", "median", { uid: "charges#2" }), measure("churn", "count")] };
  const draw = (chartType: "matrix" | "table" | "highlight-table") => {
    const w = widget(chartType, shelves);
    const result = computeWidgetChartData(w, ctx());
    return renderChart(chartType, result.chartData as never, { measureKeys: result.measureKeys, measureLabels: valueLabelsFor(w), totals: result.totals, showTotals: true });
  };
  const cells = (chart: ReturnType<typeof renderChart>, selector: string) => [...chart.body.querySelectorAll(selector)].map((el) => (el.textContent ?? "").trim());

  it("a matrix has a column for the average and one for the median of the same field, named by what they are", () => {
    const chart = draw("matrix");
    expect(chart.error).toBeUndefined();
    expect(cells(chart, "thead th")).toEqual(["", "Average of charges", "Median of charges", "Count of churn"]);
    expect(cells(chart, "tbody tr:nth-child(1) td")).toEqual(["Month", "40", "20", "3"]);
    expect(cells(chart, "tbody tr:nth-child(2) td")).toEqual(["Year", "50", "50", "2"]);
  });

  it("its Total row is each column worked out over all the rows, with no Total column across an average and a count", () => {
    const chart = draw("matrix");
    expect(cells(chart, "tfoot td")).toEqual(["Total", "44", "40", "5"]);
    expect(cells(chart, "thead th")).not.toContain("Total");
  });

  it("a table and a highlight table name the columns the same way, and the table still sorts by a column", () => {
    for (const type of ["table", "highlight-table"] as const) {
      const chart = draw(type);
      expect(chart.error).toBeUndefined();
      expect(cells(chart, "thead th").slice(-3)).toEqual(["Average of charges", "Median of charges", "Count of churn"]);
    }
    const table = draw("table");
    const header = [...table.body.querySelectorAll("thead th")].find((th) => th.textContent === "Median of charges") as HTMLElement;
    header.click();
    expect(header.textContent).toBe("Median of charges ▲");
    expect(cells(table, "tbody tr:nth-child(1) td")[0]).toBe("Month");
  });

  it("a matrix of sums and counts keeps its Total column", () => {
    const w = widget("matrix", { columns: [dimension("contract")], rows: [measure("charges", "sum"), measure("tenure", "count")] });
    const result = computeWidgetChartData(w, ctx());
    const chart = renderChart("matrix", result.chartData as never, { measureKeys: result.measureKeys, measureLabels: valueLabelsFor(w), totals: result.totals, showTotals: true });
    expect(cells(chart, "thead th")).toEqual(["", "Sum of charges", "Count of tenure", "Total"]);
    expect(cells(chart, "tfoot td")).toEqual(["Total", "220", "5", "225"]);
  });
});
