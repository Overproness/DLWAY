import { describe, it, expect } from "vitest";
import { binLabelFor, binLowerBound, categoryOrderKey, cleanNumber, defaultBinStart, sequenceKeys } from "../../lib/formula/binning";
import { applyColumnSortOrder, applySortOrder } from "../../components/studio/dashboard/chartGenerators/shared/dataOps";
import { aggregateContextFor, evalNode, parseExpression } from "../../components/studio/dashboard/calculatedFields";
import { computeWidgetChartData, type WidgetChartContext } from "../../components/studio/dashboard/chartData";
import { ROWS_FIELD } from "../../components/studio/dashboard/aggFns";
import { createShelfState, DEFAULT_MARKS, type CalculatedField, type DashboardWidget, type Field } from "../../components/studio/dashboard/types";

describe("bins by size", () => {
  it("names whole-number bins 0–5, 6–11, 12–17 for a size of 6", () => {
    expect([0, 5, 6, 11, 12, 17, 72].map((v) => binLabelFor(v, 6))).toEqual(["0–5", "0–5", "6–11", "6–11", "12–17", "12–17", "72–77"]);
  });

  it("puts a value on an edge in the bin that starts there", () => {
    expect(binLowerBound(6, 6)).toBe(6);
    expect(binLowerBound(5.999, 6)).toBe(0);
    expect(binLowerBound(-0.1, 6)).toBe(-6);
    expect(binLabelFor(-1, 6)).toBe("-6–-1");
  });

  it("names the bins of decimal data, or a decimal size, 0 to <6, never with a value it could not hold", () => {
    expect(binLabelFor(5.5, 6, 0, "to")).toBe("0 to <6");
    expect(binLabelFor(1.2, 0.5)).toBe("1 to <1.5");
    expect(binLabelFor(7, 2.5, 0.5)).toBe("5.5 to <8");
  });

  it("can name a bin by where it starts", () => {
    expect(binLabelFor(14, 6, 0, "start")).toBe("12");
  });

  it("starts at a chosen value", () => {
    expect(binLabelFor(18, 10, 18)).toBe("18–27");
    expect(binLabelFor(30, 10, 18)).toBe("28–37");
  });

  it("starts at 0, or below the smallest value when there are negatives", () => {
    expect(defaultBinStart(3, 6)).toBe(0);
    expect(defaultBinStart(0, 6)).toBe(0);
    expect(defaultBinStart(-7, 6)).toBe(-12);
    expect(defaultBinStart(-6, 6)).toBe(-6);
  });

  it("gives nothing for no value or a size that is not positive", () => {
    expect(binLabelFor(Number.NaN, 6)).toBeNull();
    expect(binLabelFor(5, 0)).toBeNull();
    expect(binLabelFor(5, -3)).toBeNull();
  });

  it("writes numbers without floating point noise", () => {
    expect(cleanNumber(0.1 + 0.2)).toBe("0.3");
    expect(binLabelFor(0.35, 0.1, 0, "start")).toBe("0.3");
  });

  it("is the BIN function, in a formula", () => {
    const run = (src: string, row: Record<string, unknown> = {}) => evalNode(parseExpression(src), row, aggregateContextFor([]));
    expect(run("BIN([tenure], 6)", { tenure: 14 })).toBe("12–17");
    expect(run("BIN([tenure], 6)", { tenure: "14" })).toBe("12–17");
    expect(run("BIN([tenure], 6)", { tenure: "" })).toBeNull();
    expect(run("BIN([tenure], 6)", { tenure: "n/a" })).toBeNull();
    expect(run("BIN([tenure], 0)", { tenure: 4 })).toBeNull();
    expect(run("BIN([age], 10, 18)", { age: 30 })).toBe("28–37");
    expect(run('BIN([x], 5, 0, "start")', { x: 12 })).toBe("10");
    expect(run('BIN([x], 5, 0, "to")', { x: 12 })).toBe("10 to <15");
  });
});

describe("the order of labels that stand for a place in a sequence", () => {
  it("reads where a bin starts", () => {
    expect(categoryOrderKey("6–11")).toEqual({ family: "number", key: 6 });
    expect(categoryOrderKey("12-17")).toEqual({ family: "number", key: 12 });
    expect(categoryOrderKey("0 to <6")).toEqual({ family: "number", key: 0 });
    expect(categoryOrderKey("-6–-1")).toEqual({ family: "number", key: -6 });
    expect(categoryOrderKey("30")).toEqual({ family: "number", key: 30 });
  });

  it("reads months and weekdays, in full or short", () => {
    expect(categoryOrderKey("March")).toEqual({ family: "month", key: 2 });
    expect(categoryOrderKey("dec")).toEqual({ family: "month", key: 11 });
    expect(categoryOrderKey("Sunday")).toEqual({ family: "weekday", key: 6 });
    expect(categoryOrderKey("Mon")).toEqual({ family: "weekday", key: 0 });
  });

  it("puts blank labels last and ignores ordinary text", () => {
    expect(categoryOrderKey("")?.family).toBe("blank");
    expect(categoryOrderKey("(Blank)")?.family).toBe("blank");
    expect(categoryOrderKey("Male")).toBeNull();
    expect(categoryOrderKey("Mayor")).toBeNull();
    expect(categoryOrderKey("Marketing")).toBeNull();
    expect(categoryOrderKey("2020-01-15")).toBeNull();
  });

  it("orders a set only when every label belongs to one sequence", () => {
    expect(sequenceKeys(["12–17", "0–5", "6–11"])).toEqual([12, 0, 6]);
    expect(sequenceKeys(["Feb", "Jan", ""])).toEqual([1, 0, Number.POSITIVE_INFINITY]);
    expect(sequenceKeys(["Jan", "6–11"])).toBeNull();
    expect(sequenceKeys(["Male", "Female"])).toBeNull();
    expect(sequenceKeys([])).toBeNull();
    expect(sequenceKeys(["", ""])).toBeNull();
  });
});

describe("sorting an axis", () => {
  const rows = (...names: string[]) => names.map((name, i) => ({ name, value: i }));
  const names = (data: { name: string }[]) => data.map((d) => d.name);

  it("puts bins in order without any sort chosen, instead of the order they appear in", () => {
    expect(names(applySortOrder(rows("12–17", "0–5", "30–35", "6–11"), undefined, "none"))).toEqual(["0–5", "6–11", "12–17", "30–35"]);
    expect(names(applySortOrder(rows("12–17", "0–5"), undefined, undefined))).toEqual(["0–5", "12–17"]);
  });

  it("does the same for months and weekdays, with a blank last", () => {
    expect(names(applySortOrder(rows("Mar", "Jan", "", "Feb"), undefined, "none"))).toEqual(["Jan", "Feb", "Mar", ""]);
    expect(names(applySortOrder(rows("Fri", "Mon", "Wed"), undefined, "none"))).toEqual(["Mon", "Wed", "Fri"]);
  });

  it("leaves other categories in the order they come", () => {
    expect(names(applySortOrder(rows("Male", "Female", "Other"), undefined, "none"))).toEqual(["Male", "Female", "Other"]);
    expect(names(applySortOrder(rows("Jan", "Male"), undefined, "none"))).toEqual(["Jan", "Male"]);
  });

  it("sorts bins descending when asked, keeping a blank last", () => {
    expect(names(applySortOrder(rows("6–11", "", "0–5", "12–17"), undefined, "axis-desc"))).toEqual(["12–17", "6–11", "0–5", ""]);
    expect(names(applySortOrder(rows("12–17", "0–5", "6–11"), undefined, "axis-asc"))).toEqual(["0–5", "6–11", "12–17"]);
  });

  it("sorts text with numbers in it by the numbers, not letter by letter", () => {
    expect(names(applySortOrder(rows("Plan 10", "Plan 9", "Plan 2"), undefined, "axis-asc"))).toEqual(["Plan 2", "Plan 9", "Plan 10"]);
  });

  it("still sorts by value and by a custom list", () => {
    expect(names(applySortOrder(rows("a", "b", "c"), "value", "desc"))).toEqual(["c", "b", "a"]);
    expect(names(applySortOrder(rows("0–5", "6–11", "12–17"), undefined, "custom", ["12–17", "0–5"]))).toEqual(["12–17", "0–5", "6–11"]);
  });

  it("orders a crosstab's columns the same way", () => {
    expect(applyColumnSortOrder(["12–17", "0–5", "6–11"], [], "none")).toEqual(["0–5", "6–11", "12–17"]);
    expect(applyColumnSortOrder(["Mar", "Jan"], [], "axis-desc")).toEqual(["Mar", "Jan"]);
    expect(applyColumnSortOrder(["b", "a"], [], "none")).toEqual(["b", "a"]);
  });
});

// ---- Exercise E2, from the Power BI lab: tenure in bins of 6 by churn, with the churn rate as a line --------------------------------------
describe("exercise E2: tenure bins of 6 by churn status", () => {
  const dimension = (id: string, name = id): Field => ({ id, name, type: "dimension" }) as Field;
  const calc = (id: string, name: string, expression: string, resultType: "measure" | "dimension"): CalculatedField => ({ id, name, expression, resultType, datasetId: "d1" }) as CalculatedField;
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

  // 40 customers, tenures spread over 0 to 71, churn more likely when tenure is short.
  const records = Array.from({ length: 40 }, (_, i) => {
    const tenure = (i * 7) % 72;
    return { customerID: `C${i}`, tenure, Churn: tenure < 24 && i % 3 !== 0 ? "Yes" : tenure < 48 && i % 5 === 0 ? "Yes" : "No" };
  });
  const bin = calc("bins", "tenure (bins)", "BIN([tenure], 6)", "dimension");
  const customers = calc("cust", "Total Customers", "DISTINCTCOUNT([customerID])", "measure");
  const churned = calc("churned", "Churned Customers", 'COUNTIF([Churn] = "Yes")', "measure");
  const rate = calc("rate", "Churn Rate", "DIVIDE([Churned Customers], [Total Customers])", "measure");
  const field = (cf: CalculatedField): Field => ({ id: `__calc_${cf.id}`, name: cf.name, type: cf.resultType, calc: true, ...(cf.resultType === "measure" ? { formulaMeasure: true } : {}) }) as Field;
  const ctx = (): WidgetChartContext => ({
    parameters: [],
    sources: [],
    datasetCache: { d1: { id: "d1", name: "d1", headers: ["customerID", "tenure", "Churn"], records } as never },
    aggregateCache: {},
    calculatedFields: [bin, customers, churned, rate],
    conditionsFor: () => [],
  });

  // The numbers, worked out here from the records alone, the way a SQL GROUP BY would.
  const truth = new Map<number, { n: number; yes: number }>();
  for (const r of records) {
    const lo = Math.floor(r.tenure / 6) * 6;
    const t = truth.get(lo) ?? { n: 0, yes: 0 };
    t.n++;
    if (r.Churn === "Yes") t.yes++;
    truth.set(lo, t);
  }
  const label = (lo: number) => `${lo}–${lo + 5}`;

  it("draws the customers in each bin, split by churn, with the bins in order", () => {
    const result = computeWidgetChartData(widget("clustered-column", { columns: [field(bin)], rows: [field(customers)], color: [dimension("Churn")] }), ctx());
    expect(result.hasConfig).toBe(true);
    const sorted = applySortOrder(result.chartData as never, undefined, "none") as { name: string }[];
    const lowers = [...truth.keys()].sort((a, b) => a - b);
    expect(sorted.map((d) => d.name)).toEqual(lowers.map(label));
    for (const lo of lowers) {
      const row = result.chartData.find((d) => d.name === label(lo))!;
      expect(row.Yes ?? 0, `Yes in ${label(lo)}`).toBe(truth.get(lo)!.yes);
      expect(row.No ?? 0, `No in ${label(lo)}`).toBe(truth.get(lo)!.n - truth.get(lo)!.yes);
    }
  });

  it("draws the churn rate of each bin as the line, not the overall rate", () => {
    const result = computeWidgetChartData(widget("line", { columns: [field(bin)], rows: [field(rate)] }), ctx());
    for (const [lo, t] of truth) {
      const row = result.chartData.find((d) => d.name === label(lo))!;
      expect(Number(row[field(rate).id]), label(lo)).toBeCloseTo(t.yes / t.n, 10);
    }
    const overall = records.filter((r) => r.Churn === "Yes").length / records.length;
    const distinct = new Set(result.chartData.map((d) => Number(d[field(rate).id]).toFixed(6)));
    expect(distinct.size).toBeGreaterThan(1);
    expect(distinct.has(overall.toFixed(6)) && distinct.size === 1).toBe(false);
  });

  it("counts the customers in a bin by Number of rows as well", () => {
    const result = computeWidgetChartData(widget("column", { columns: [field(bin)], rows: [ROWS_FIELD] }), ctx());
    for (const [lo, t] of truth) expect(result.chartData.find((d) => d.name === label(lo))!.__rows__).toBe(t.n);
  });
});
