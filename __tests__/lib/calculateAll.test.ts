import { describe, it, expect } from "vitest";
import { aggregateContextFor, compileMeasures, evalNode, evaluateMeasure, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { computeWidgetChartData, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import { createShelfState, DEFAULT_MARKS, type CalculatedField, type DashboardWidget, type Field, type FilterCondition } from "../../components/studio/dashboard/types";
import { validateFormula } from "../../lib/formula/validate";

type Row = Record<string, unknown>;
const table: Row[] = [
  { id: 1, plan: "basic", churn: "Yes", amount: 10 },
  { id: 2, plan: "basic", churn: "No", amount: 20 },
  { id: 3, plan: "plus", churn: "No", amount: 30 },
  { id: 4, plan: "plus", churn: "Yes", amount: 40 },
  { id: 5, plan: "pro", churn: "No", amount: 50 },
  { id: 6, plan: "pro", churn: "No", amount: 60 },
];
const measure = (src: string, rows: Row[], all?: Row[], names?: Map<string, ReturnType<typeof parseExpression>>) => evaluateMeasure(parseExpression(src), rows, names, all ? () => all : undefined);

describe("CALCULATE", () => {
  it("works a measure out on the rows that meet a condition", () => {
    expect(measure('CALCULATE(SUM([amount]), [churn] = "Yes")', table)).toBe(50);
    expect(measure('CALCULATE(COUNTROWS(), [plan] = "pro")', table)).toBe(2);
    expect(measure('CALCULATE(COUNTROWS(), [plan] = "pro", [amount] > 55)', table)).toBe(1);
  });

  it("works within the rows it is given: a condition narrows them, it does not widen them", () => {
    const bar = table.filter((r) => r.plan === "basic");
    expect(measure('CALCULATE(COUNTROWS(), [churn] = "Yes")', bar)).toBe(1);
  });

  it("goes back to every row with ALL(), so a bar can be shown as a share of the whole", () => {
    const bar = table.filter((r) => r.plan === "plus");
    expect(measure("CALCULATE(COUNTROWS(), ALL())", bar, table)).toBe(6);
    expect(measure("DIVIDE(COUNTROWS(), CALCULATE(COUNTROWS(), ALL()))", bar, table)).toBeCloseTo(2 / 6, 12);
    expect(measure("SUM([amount]) / CALCULATE(SUM([amount]), ALL())", bar, table)).toBeCloseTo(70 / 210, 12);
  });

  it("applies a condition after ALL(), to the whole table", () => {
    const bar = table.filter((r) => r.plan === "plus");
    expect(measure('CALCULATE(COUNTROWS(), ALL(), [churn] = "Yes")', bar, table)).toBe(2);
  });

  it("uses the bar's own rows when no table was handed over", () => {
    const bar = table.filter((r) => r.plan === "plus");
    expect(measure("CALCULATE(COUNTROWS(), ALL())", bar)).toBe(2);
  });

  it("works with other measures by name, each on the rows CALCULATE chose", () => {
    const measures = compileMeasures([
      { id: "a", name: "Customers", expression: "DISTINCTCOUNT([id])", resultType: "measure" },
      { id: "b", name: "Churned", expression: 'COUNTIF([churn] = "Yes")', resultType: "measure" },
    ]).byName;
    const bar = table.filter((r) => r.plan === "basic");
    expect(measure("DIVIDE([Customers], CALCULATE([Customers], ALL()))", bar, table, measures)).toBeCloseTo(2 / 6, 12);
    expect(measure("CALCULATE([Churned], ALL())", bar, table, measures)).toBe(2);
    expect(measure("[Churned]", bar, table, measures)).toBe(1);
  });

  it("says what is wrong, in words", () => {
    const eval1 = (src: string) => () => evalNode(parseExpression(src), {}, aggregateContextFor(table, undefined, () => table));
    expect(eval1("ALL()")).toThrow(/filter for CALCULATE/);
    expect(eval1("CALCULATE(COUNTROWS(), ALL([plan]))")).toThrow(/takes no columns/);
    expect(() => evalNode(parseExpression("CALCULATE(COUNTROWS())"), {})).toThrow(/rows of a table/);
  });

  it("is checked like any function: a typo is caught", () => {
    expect(validateFormula('CALCULATE(COUNTROWS(), [churn] = "Yes")', ["churn"])).toEqual([]);
    expect(validateFormula("CALCULATE(COUNTROWS(), ALL())", [])).toEqual([]);
    expect(validateFormula("CALCULAT(COUNTROWS())", [])[0].message).toMatch(/Did you mean CALCULATE/);
  });
});

describe("a share of the total in a chart", () => {
  const widget = (chartType: string, rows: Field[], columns: Field[]): DashboardWidget => ({
    id: "w1",
    chartType,
    shelves: { ...createShelfState(), rows, columns },
    marks: { ...DEFAULT_MARKS },
    datasetId: "d1",
    x: 0,
    y: 0,
    width: 320,
    height: 280,
  });
  const calc = (id: string, name: string, expression: string): CalculatedField => ({ id, name, expression, resultType: "measure", datasetId: "d1" }) as CalculatedField;
  const measureField = (cf: CalculatedField): Field => ({ id: `__calc_${cf.id}`, name: cf.name, type: "measure", calc: true, formulaMeasure: true }) as Field;
  const plan: Field = { id: "plan", name: "plan", type: "dimension" } as Field;

  const customers = calc("c", "Total Customers", "DISTINCTCOUNT([id])");
  const share = calc("s", "Share of Customers", "DIVIDE([Total Customers], CALCULATE([Total Customers], ALL()))");
  const ctx = (conditions: FilterCondition[] = []): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["id", "plan", "churn", "amount"], records: table } as never },
    aggregateCache: {},
    calculatedFields: [customers, share],
    conditionsFor: () => conditions,
  });

  it("gives each bar its share of every customer, the plan's Share of Customers", () => {
    const result = computeWidgetChartData(widget("column", [measureField(share)], [plan]), ctx());
    const byPlan = Object.fromEntries(result.chartData.map((d) => [d.name, Number(d[measureField(share).id])]));
    expect(byPlan.basic).toBeCloseTo(2 / 6, 12);
    expect(byPlan.plus).toBeCloseTo(2 / 6, 12);
    expect(byPlan.pro).toBeCloseTo(2 / 6, 12);
    expect(Object.values(byPlan).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it("keeps the total whole when a filter hides some bars: a share is of the table, not of what is left", () => {
    const onlyChurn: FilterCondition[] = [{ id: "f1", field: "churn", fieldType: "dimension", op: "in", values: ["Yes"], scope: "visual" } as FilterCondition];
    const result = computeWidgetChartData(widget("column", [measureField(share)], [plan]), ctx(onlyChurn));
    const byPlan = Object.fromEntries(result.chartData.map((d) => [d.name, Number(d[measureField(share).id])]));
    expect(byPlan.basic).toBeCloseTo(1 / 6, 12);
    expect(byPlan.plus).toBeCloseTo(1 / 6, 12);
    expect(byPlan.pro).toBeUndefined();
  });

  it("a card shows the whole: 100%", () => {
    const result = computeWidgetChartData(widget("card", [measureField(share)], []), ctx());
    expect(Number(result.chartData[0][measureField(share).id])).toBeCloseTo(1, 12);
  });
});
