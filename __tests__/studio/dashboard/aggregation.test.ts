import { describe, it, expect } from "vitest";
import { aggregateCells, aggregateValues, cellOf, ROWS_FIELD, ROWS_FIELD_ID } from "../../../components/studio/dashboard/aggFns";
import { computeWidgetChartData, type WidgetChartContext } from "../../../components/studio/dashboard/chartData";
import { createShelfState, DEFAULT_MARKS, type AggFn, type DashboardWidget, type Field } from "../../../components/studio/dashboard/types";
import { isBooleanLikeColumn } from "../../../lib/ml/preprocessing/booleanWords";

describe("aggregateCells", () => {
  it("leaves empty cells out of every function instead of counting them as 0", () => {
    const cells = [10, null, "", undefined, 20, "  ", NaN];
    expect(aggregateCells(cells, "sum")).toBe(30);
    expect(aggregateCells(cells, "avg")).toBe(15);
    expect(aggregateCells(cells, "min")).toBe(10);
    expect(aggregateCells(cells, "max")).toBe(20);
    expect(aggregateCells(cells, "median")).toBe(15);
    expect(aggregateCells(cells, "count")).toBe(2);
  });

  it("reads numbers written as text, and ignores text that is not a number", () => {
    expect(aggregateCells(["1,200", " 3.5 ", "abc"], "sum")).toBeCloseTo(1203.5);
    expect(aggregateCells(["1,200", "abc"], "avg")).toBe(1200);
  });

  it("counts every kind of cell that has a value, not only numbers", () => {
    expect(aggregateCells(["Male", "Female", "Male", null], "count")).toBe(3);
    expect(aggregateCells([true, false, null], "count")).toBe(2);
  });

  it("counts distinct values, once each", () => {
    expect(aggregateCells(["a", "b", "a", "", null, "c", "b"], "distinct")).toBe(3);
    expect(aggregateCells([1, "1", 2], "distinct")).toBe(2);
  });

  it("sums true/false and Yes/No as 1 and 0, so the average of a flag is a rate", () => {
    expect(aggregateCells([true, false, true, true], "sum")).toBe(3);
    expect(aggregateCells(["Yes", "No", "No", "Yes"], "avg")).toBe(0.5);
    expect(aggregateCells(["Yes", "No", null], "sum")).toBe(1);
  });

  it("gives 0 for a group with nothing to work on, whatever the function", () => {
    for (const agg of ["sum", "avg", "count", "distinct", "min", "max", "median"] as AggFn[]) {
      expect(aggregateCells([], agg)).toBe(0);
      expect(aggregateCells([null, ""], agg)).toBe(0);
    }
  });

  it("is what aggregateValues does for plain numbers", () => {
    expect(aggregateValues([1, 2, 3, 4], "median")).toBe(2.5);
  });

  it("reads the built-in Number of rows as 1 on every row", () => {
    expect(cellOf({ a: "x" }, ROWS_FIELD_ID)).toBe(1);
    expect(cellOf({ a: "x" }, "a")).toBe("x");
    expect(aggregateCells([1, 1, 1], "count")).toBe(3);
    expect(ROWS_FIELD).toMatchObject({ id: ROWS_FIELD_ID, type: "measure", agg: "count" });
  });
});

describe("isBooleanLikeColumn", () => {
  it("is true for real booleans and for Yes/No, Y/N, T/F, on/off text", () => {
    expect(isBooleanLikeColumn([true, false, true])).toBe(true);
    expect(isBooleanLikeColumn(["Yes", "No", "yes", ""])).toBe(true);
    expect(isBooleanLikeColumn(["Y", "N", null])).toBe(true);
    expect(isBooleanLikeColumn(["on", "off"])).toBe(true);
  });

  it("is false for numbers, including a 0/1 column, which can be summed", () => {
    expect(isBooleanLikeColumn([0, 1, 1, 0])).toBe(false);
    expect(isBooleanLikeColumn(["0", "1", "1"])).toBe(false);
    expect(isBooleanLikeColumn([1.5, 2])).toBe(false);
  });

  it("is false for ordinary text, a mix, or nothing at all", () => {
    expect(isBooleanLikeColumn(["Male", "Female"])).toBe(false);
    expect(isBooleanLikeColumn(["Yes", "No", "Maybe"])).toBe(false);
    expect(isBooleanLikeColumn([])).toBe(false);
    expect(isBooleanLikeColumn([null, ""])).toBe(false);
  });
});

describe("chart data from the aggregation", () => {
  const dimension = (id: string): Field => ({ id, name: id, type: "dimension" }) as Field;
  const measure = (id: string, agg?: AggFn): Field => ({ id, name: id, type: "measure", agg }) as Field;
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
  const records = [
    { gender: "Male", churn: "Yes", spend: 10, flag: true },
    { gender: "Male", churn: "No", spend: null, flag: false },
    { gender: "Female", churn: "No", spend: 30, flag: true },
    { gender: "Female", churn: "Yes", spend: "", flag: true },
    { gender: "Female", churn: "No", spend: 50, flag: false },
  ];
  const ctx = (): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["gender", "churn", "spend", "flag"], records } as never },
    aggregateCache: {},
    calculatedFields: [],
    conditionsFor: () => [],
  });
  const byName = (result: ReturnType<typeof computeWidgetChartData>, key: string) => Object.fromEntries(result.chartData.map((d) => [d.name, d[key]]));

  it("averages ignore empty cells, so a missing value does not drag the bar down", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [measure("spend", "avg")] }), ctx());
    expect(byName(result, "spend")).toEqual({ Male: 10, Female: 40 });
  });

  it("sums leave empty cells out and a bar with only empty cells is 0", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [measure("spend", "sum")] }), ctx());
    expect(byName(result, "spend")).toEqual({ Male: 10, Female: 80 });
  });

  it("Number of rows counts the rows in each bar", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [ROWS_FIELD] }), ctx());
    expect(byName(result, ROWS_FIELD_ID)).toEqual({ Male: 2, Female: 3 });
  });

  it("a text field dropped as a value is counted, and can be counted distinct", () => {
    const counted = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [measure("churn", "count")] }), ctx());
    expect(byName(counted, "churn")).toEqual({ Male: 2, Female: 3 });
    const distinct = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [measure("churn", "distinct")] }), ctx());
    expect(byName(distinct, "churn")).toEqual({ Male: 2, Female: 2 });
  });

  it("the average of a Yes/No field in each bar is a rate", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [measure("churn", "avg")] }), ctx());
    expect(byName(result, "churn")).toEqual({ Male: 0.5, Female: 1 / 3 });
  });

  it("a card shows the number of rows, a count of a flag, and a rate over everything", () => {
    const total = computeWidgetChartData(widget("card", { rows: [ROWS_FIELD] }), ctx());
    expect(total.chartData[0][ROWS_FIELD_ID]).toBe(5);
    const trues = computeWidgetChartData(widget("card", { rows: [measure("flag", "sum")] }), ctx());
    expect(trues.chartData[0].flag).toBe(3);
    const rate = computeWidgetChartData(widget("card", { rows: [measure("churn", "avg")] }), ctx());
    expect(rate.chartData[0].churn).toBeCloseTo(0.4);
  });

  it("splitting by colour aggregates each series the same way", () => {
    const result = computeWidgetChartData(widget("bar", { columns: [dimension("gender")], rows: [ROWS_FIELD], color: [dimension("churn")] }), ctx());
    expect(result.hasConfig).toBe(true);
    const female = result.chartData.find((d) => d.name === "Female")!;
    expect(female).toMatchObject({ Yes: 1, No: 2 });
  });
});
