import { describe, it, expect } from "vitest";
import { findD4Impact } from "../../components/studio/dashboard/d4Impact";
import { calculatedFieldColumnId, probeD4 } from "../../lib/formula/engine";
import type { CalculatedField, DashboardPage, DashboardWidget, Field } from "../../components/studio/dashboard/types";

const records = [
  { region: "N", sales: 10, visits: 2, note: "12" },
  { region: "S", sales: 5, visits: 0, note: "abc" },
  { region: "N", sales: null, visits: 4, note: "" },
  { region: "S", sales: 7, visits: 0, note: "7" },
];

const calc = (id: string, name: string, expression: string, resultType: "measure" | "dimension" = "dimension"): CalculatedField => ({ id, name, expression, resultType, datasetId: "d1" });
const field = (f: Partial<Field> & { name: string }): Field => ({ type: "measure", id: f.name, ...f });
const widget = (id: string, fields: Field[], title?: string): DashboardWidget =>
  ({ id, datasetId: "d1", chartType: "bar", shelves: { columns: [], rows: fields, color: [], size: [], shape: [], detail: [], tooltip: [], playAxis: [] }, marks: title ? { title } : {}, x: 0, y: 0, width: 1, height: 1 }) as unknown as DashboardWidget;
const page = (widgets: DashboardWidget[]): DashboardPage => ({ id: "p1", name: "Overview", widgets, filters: {}, filterConditions: [], crossFilter: null }) as unknown as DashboardPage;
const run = (pages: DashboardPage[], calculatedFields: CalculatedField[]) => findD4Impact({ pages, calculatedFields, records: (id) => (id === "d1" ? records : null) });

describe("which visuals D4 may have changed", () => {
  it("a visual drawing a division by 0 is named, with what happens to it now", () => {
    const rate = calc("c1", "Sales per visit", "[sales] / [visits]");
    const found = run([page([widget("w1", [field({ name: "Sales per visit", id: calculatedFieldColumnId("c1"), calc: true })], "Rate")])], [rate]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ pageName: "Overview", visual: "Rate" });
    expect(found[0].reasons.join(" ")).toContain("divides by 0 in 2 rows");
    expect(found[0].reasons.join(" ")).toContain("empty value now, it was 0");
  });

  it("text in a sum and arithmetic on empty cells are told apart", () => {
    const sum = calc("c1", "Total", "[sales] * [note]");
    const [finding] = run([page([widget("w1", [field({ name: "Total", id: calculatedFieldColumnId("c1"), calc: true })])])], [sum]);
    expect(finding.reasons.join(" ")).toContain("uses text where a number is needed");
    expect(finding.reasons.join(" ")).toContain("does arithmetic on empty cells");
  });

  it("a measure is worked out once, so it says what changed without counting rows", () => {
    const share = calc("c1", "Share", "SUM([sales]) / (SUM([visits]) - SUM([visits]))", "measure");
    const [finding] = run([page([widget("w1", [field({ name: "Share", id: calculatedFieldColumnId("c1"), calc: true, formulaMeasure: true })])])], [share]);
    expect(finding.reasons.join(" ")).toContain("divides by 0: that is an empty value now");
    expect(finding.reasons.join(" ")).not.toContain(" rows");
  });

  it("an average, count or smallest value of a column with empty cells is named, and a sum is not", () => {
    const average = run([page([widget("w1", [field({ name: "sales", agg: "avg" })])])], []);
    expect(average[0].reasons[0]).toContain("sales: the average leaves out 1 empty cell now");
    expect(run([page([widget("w1", [field({ name: "sales", agg: "sum" })])])], [])).toEqual([]);
    expect(run([page([widget("w1", [field({ name: "visits", agg: "avg" })])])], [])).toEqual([]);
    expect(run([page([widget("w1", [field({ name: "sales", agg: "min" })])])], [])[0].reasons[0]).toContain("smallest value");
  });

  it("says nothing about a visual that does not use any of it", () => {
    const fine = calc("c1", "Doubled", "[visits] * 2");
    expect(run([page([widget("w1", [field({ name: "Doubled", id: calculatedFieldColumnId("c1"), calc: true })]), widget("w2", [field({ name: "visits", agg: "sum" })])])], [fine])).toEqual([]);
  });

  it("names each affected visual once, across pages", () => {
    const rate = calc("c1", "Per visit", "[sales] / [visits]");
    const inRate = field({ name: "Per visit", id: calculatedFieldColumnId("c1"), calc: true });
    const other = { ...page([widget("w2", [inRate, field({ name: "sales", agg: "avg" })], "Both")]), id: "p2", name: "Detail" };
    const found = run([page([widget("w1", [inRate])]), other], [rate]);
    expect(found.map((f) => `${f.pageName}/${f.widgetId}`)).toEqual(["Overview/w1", "Detail/w2"]);
    expect(found[1].reasons).toHaveLength(3); // the division by 0, the empty cell in the division, and the average
  });

  it("skips a dataset that is not loaded", () => {
    expect(findD4Impact({ pages: [page([widget("w1", [field({ name: "sales", agg: "avg" })])])], calculatedFields: [], records: () => null })).toEqual([]);
  });
});

describe("the probe the engine counts with", () => {
  it("counts only while it runs, and nests", () => {
    const outside = probeD4(() => 1).hits;
    expect(outside).toEqual({ divisionsByZero: 0, textInArithmetic: 0, blanksInArithmetic: 0, blanksSkipped: 0 });
  });
});
