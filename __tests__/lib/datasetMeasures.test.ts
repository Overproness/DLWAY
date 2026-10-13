import { describe, it, expect } from "vitest";
import { QUICK_MEASURES, checkMeasure, defaultFormatFor, datasetMeasureFieldId, isDatasetMeasureFieldId, measureIdOf, measuresAsFields, missingFor } from "../../lib/formula/datasetMeasures";
import { compileMeasures, evaluateMeasure, parseExpression } from "../../components/studio/dashboard/calculatedFields";

const columns = ["customerID", "Churn", "tenure", "MonthlyCharges", "TotalCharges"];
const rows = [
  { customerID: "a", Churn: "Yes", tenure: 2, MonthlyCharges: 80, TotalCharges: 160 },
  { customerID: "b", Churn: "No", tenure: 40, MonthlyCharges: 50, TotalCharges: 2000 },
  { customerID: "c", Churn: "No", tenure: 10, MonthlyCharges: 60, TotalCharges: 600 },
  { customerID: "d", Churn: "Yes", tenure: 5, MonthlyCharges: 90, TotalCharges: 450 },
];

describe("measures saved on a dataset", () => {
  it("become the dashboard's calculated fields, under an id that says where they live", () => {
    const fields = measuresAsFields("d1", [{ id: "m1", name: "Customers", expression: "DISTINCTCOUNT([customerID])" }]);
    expect(fields).toEqual([{ id: "dataset-measure:m1", name: "Customers", expression: "DISTINCTCOUNT([customerID])", resultType: "measure", datasetId: "d1" }]);
    expect(isDatasetMeasureFieldId(fields[0].id)).toBe(true);
    expect(isDatasetMeasureFieldId("calc-1")).toBe(false);
    expect(measureIdOf(datasetMeasureFieldId("abc"))).toBe("abc");
    expect(measuresAsFields("d1", undefined)).toEqual([]);
  });

  it("accepts a formula that summarises rows, and works the same through the engine", () => {
    expect(checkMeasure("Churn Rate", 'DIVIDE(COUNTIF([Churn] = "Yes"), COUNTROWS())', columns)).toEqual({ ok: true });
    const compiled = compileMeasures(measuresAsFields("d1", [{ id: "m", name: "Churn Rate", expression: 'DIVIDE(COUNTIF([Churn] = "Yes"), COUNTROWS())' }]));
    expect(evaluateMeasure(compiled.byName.get("Churn Rate")!, rows)).toBe(0.5);
  });

  it("says why a formula cannot be saved", () => {
    expect(checkMeasure("", "COUNTROWS()", columns)).toEqual({ ok: false, message: "Name the measure." });
    expect(checkMeasure("X", "", columns)).toEqual({ ok: false, message: "Write the formula." });
    expect(checkMeasure("tenure", "COUNTROWS()", columns)).toMatchObject({ ok: false, message: expect.stringMatching(/already has a column called tenure/) });
    expect(checkMeasure("Total", "SUM([nope])", columns)).toMatchObject({ ok: false, message: expect.stringMatching(/no column called \[nope\]/) });
    expect(checkMeasure("Row value", "[tenure] * 2", columns)).toMatchObject({ ok: false, message: expect.stringMatching(/value for each row/) });
    expect(checkMeasure("Total", "SUM([tenure]", columns).ok).toBe(false);
  });

  it("will not take a name another measure has, but lets a measure keep its own", () => {
    const others = [{ id: "m1", name: "Customers", expression: "DISTINCTCOUNT([customerID])" }];
    expect(checkMeasure("customers", "COUNTROWS()", columns, others)).toMatchObject({ ok: false, message: expect.stringMatching(/already a measure called customers/) });
    expect(checkMeasure("Customers", "COUNTROWS()", columns, others, "m1")).toEqual({ ok: true });
  });

  it("lets a measure name another, and refuses a loop", () => {
    const others = [{ id: "m1", name: "Customers", expression: "DISTINCTCOUNT([customerID])" }, { id: "m2", name: "Churned", expression: 'COUNTIF([Churn] = "Yes")' }];
    expect(checkMeasure("Rate", "DIVIDE([Churned], [Customers])", columns, others)).toEqual({ ok: true });
    const loop = [{ id: "m1", name: "A", expression: "[B] + 1" }, { id: "m2", name: "B", expression: "[A] + 1" }];
    expect(checkMeasure("A", "[B] + 1", columns, [{ id: "m2", name: "B", expression: "[A] + 1" }], "m1")).toMatchObject({ ok: false, message: expect.stringMatching(/refers to itself/) });
    expect(loop).toHaveLength(2);
  });

  it("finds what a measure needs that the dataset no longer has", () => {
    const measure = { expression: "DIVIDE(SUM([MonthlyCharges]), SUM([Revenue]))" };
    expect(missingFor(measure, columns, [])).toEqual(["Revenue"]);
    expect(missingFor({ expression: "DIVIDE([Churned], COUNTROWS())" }, columns, ["Churned"])).toEqual([]);
    expect(missingFor({ expression: "SUM([tenure])" }, columns, [])).toEqual([]);
  });
});

describe("quick measures", () => {
  const work = (id: string, fields: string[]) => {
    const built = QUICK_MEASURES.find((q) => q.id === id)!.build(fields);
    expect(checkMeasure(built.name, built.expression, columns)).toEqual({ ok: true });
    return { built, value: evaluateMeasure(parseExpression(built.expression), rows, undefined, () => rows) };
  };

  it("each writes a formula that is a valid measure", () => {
    for (const q of QUICK_MEASURES) {
      const fields = q.needs.map((need, i) => (need === "number" ? ["tenure", "MonthlyCharges"][i] : "Churn"));
      const built = q.build(fields);
      expect(checkMeasure(built.name, built.expression, columns), q.id).toEqual({ ok: true });
    }
  });

  it("give the numbers they say they give", () => {
    expect(work("count", []).value).toBe(4);
    expect(work("distinct", ["customerID"]).value).toBe(4);
    expect(work("average", ["tenure"]).value).toBeCloseTo((2 + 40 + 10 + 5) / 4, 12);
    expect(work("total", ["MonthlyCharges"]).value).toBe(280);
    expect(work("percent-of-total", ["MonthlyCharges"]).value).toBe(1);
    expect(work("ratio", ["TotalCharges", "MonthlyCharges"]).value).toBeCloseTo(3210 / 280, 12);
    expect(work("difference", ["TotalCharges", "MonthlyCharges"]).value).toBe(3210 - 280);
    expect(work("rate", ["Churn"]).value).toBe(0.5);
    // Above the average tenure of 14.25: one customer.
    expect(work("above-average", ["tenure"]).value).toBe(1);
  });

  it("name themselves from the fields chosen", () => {
    expect(QUICK_MEASURES.find((q) => q.id === "ratio")!.build(["TotalCharges", "tenure"]).name).toBe("TotalCharges per tenure");
    expect(QUICK_MEASURES.find((q) => q.id === "percent-of-total")!.build(["tenure"]).name).toBe("tenure % of total");
  });
});

describe("which format a chart falls back on", () => {
  const percent = { kind: "percentage", decimalPlaces: 1, percentageStored: "fraction" } as const;
  const money = { kind: "currency", decimalPlaces: 2, currencySymbol: "$" } as const;
  const dataset = { measures: [{ id: "m1", name: "Churn Rate", expression: "COUNTROWS()", format: percent }, { id: "m2", name: "Customers", expression: "COUNTROWS()" }] };
  const field = (id: string, name: string, type = "measure") => ({ id, name, type });

  it("uses the measure's own format", () => {
    expect(defaultFormatFor([field("__calc_dataset-measure:m1", "Churn Rate")], dataset, { "Churn Rate": money })).toEqual(percent);
  });
  it("has none for a measure that sets none, even when a column of the same name has one: the measure is not the column", () => {
    expect(defaultFormatFor([field("__calc_dataset-measure:m2", "Customers")], dataset, { Customers: money })).toBeNull();
  });
  it("uses the column's format saved with the dataset for an ordinary column", () => {
    expect(defaultFormatFor([field("MonthlyCharges", "MonthlyCharges")], dataset, { MonthlyCharges: money })).toEqual(money);
    expect(defaultFormatFor([field("tenure", "tenure")], dataset, { MonthlyCharges: money })).toBeNull();
  });
  it("a format set on the field in the Values well comes before the measure's and the column's", () => {
    const own = { kind: "number", decimalPlaces: 3 } as const;
    expect(defaultFormatFor([{ ...field("__calc_dataset-measure:m1", "Churn Rate"), format: own }], dataset, { "Churn Rate": money })).toEqual(own);
    expect(defaultFormatFor([{ ...field("MonthlyCharges", "MonthlyCharges"), format: percent }], dataset, { MonthlyCharges: money })).toEqual(percent);
    // Only the first number field decides, so a format on a later one does not change the chart.
    expect(defaultFormatFor([field("MonthlyCharges", "MonthlyCharges"), { ...field("tenure", "tenure"), format: percent }], dataset, { MonthlyCharges: money })).toEqual(money);
    // A format that does not draw numbers is passed over for the next one.
    expect(defaultFormatFor([{ ...field("MonthlyCharges", "MonthlyCharges"), format: { kind: "date" } as never }], dataset, { MonthlyCharges: money })).toEqual(money);
  });
  it("is decided by the first number field, ignores categories, and passes over formats that do not draw numbers", () => {
    expect(defaultFormatFor([field("Contract", "Contract", "dimension"), field("MonthlyCharges", "MonthlyCharges")], dataset, { MonthlyCharges: money })).toEqual(money);
    expect(defaultFormatFor([field("Contract", "Contract", "dimension")], dataset, { Contract: money })).toBeNull();
    expect(defaultFormatFor([field("d", "d")], dataset, { d: { kind: "date" } })).toBeNull();
    expect(defaultFormatFor([], dataset, undefined)).toBeNull();
  });
});
