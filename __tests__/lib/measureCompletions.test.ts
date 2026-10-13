import { describe, it, expect } from "vitest";
import { applyCompletion, completionsAt, type ColumnInfo } from "../../lib/formula/autocomplete";
import { validateFormula } from "../../lib/formula/validate";
import { checkMeasure, measuresAsFields } from "../../lib/formula/datasetMeasures";
import { compileMeasures, evaluateMeasure, parseExpression } from "../../components/studio/dashboard/calculatedFields";

const columns: ColumnInfo[] = [
  { name: "customerID", type: "dimension" },
  { name: "Churn", type: "dimension" },
  { name: "TotalCharges", type: "dimension" },
];
const measures = [
  { id: "m1", name: "Total Customers", expression: "DISTINCTCOUNT([customerID])" },
  { id: "m2", name: "Churned Customers", expression: 'CALCULATE(DISTINCTCOUNT([customerID]), [Churn] = "Yes")' },
];
const measureInfos: ColumnInfo[] = measures.map((m) => ({ name: m.name, kind: "measure", type: "measure", detail: m.expression }));
const everything = [...columns, ...measureInfos];

describe("measures in the formula editor's suggestions", () => {
  it("offers a measure beside the columns when a [ is open, marked as a measure", () => {
    const result = completionsAt("DIVIDE([Tot", 11, everything)!;
    const labels = result.items.map((i) => i.label);
    expect(labels).toContain("Total Customers");
    expect(result.items.find((i) => i.label === "Total Customers")).toMatchObject({ kind: "measure", insert: "[Total Customers]", detail: "DISTINCTCOUNT([customerID])" });
    // the column that starts the same way is still there, as a column
    expect(result.items.find((i) => i.label === "TotalCharges")?.kind).toBe("column");
  });

  it("finds a measure from a bare word typed without its space, as in TotalC", () => {
    const text = "DIVIDE(TotalC";
    const result = completionsAt(text, text.length, everything)!;
    const labels = result.items.map((i) => i.label);
    expect(labels).toEqual(expect.arrayContaining(["TotalCharges", "Total Customers"]));
    const measure = result.items.find((i) => i.label === "Total Customers")!;
    expect(applyCompletion(text, result, measure).text).toBe("DIVIDE([Total Customers]");
  });

  it("still lists a measure when its name has been typed out exactly", () => {
    const text = "[Total Customers";
    const result = completionsAt(text, text.length, everything)!;
    expect(result.items.map((i) => i.label)).toEqual(["Total Customers"]);
  });

  it("does not offer measures when none are given", () => {
    const result = completionsAt("[Tot", 4, columns)!;
    expect(result.items.map((i) => i.label)).toEqual(["TotalCharges"]);
  });
});

describe("a measure written from another measure", () => {
  const formula = "DIVIDE(SUM([TotalCharges]), [Total Customers])";

  it("is not reported as a missing column once the measures are known", () => {
    const known = everything.map((c) => c.name);
    expect(validateFormula(formula, known)).toEqual([]);
    // without them it is what the editor used to say
    expect(validateFormula(formula, columns.map((c) => c.name))).toEqual([expect.objectContaining({ level: "error", message: expect.stringMatching(/no column called \[Total Customers\]/) })]);
  });

  it("is accepted as a measure and gives its number through the other measure", () => {
    const names = columns.map((c) => c.name);
    expect(checkMeasure("Revenue per customer", formula, names, measures)).toEqual({ ok: true });

    const rows = [
      { customerID: "a", Churn: "Yes", TotalCharges: 100 },
      { customerID: "b", Churn: "No", TotalCharges: 300 },
      { customerID: "b", Churn: "No", TotalCharges: 100 },
    ];
    const compiled = compileMeasures(measuresAsFields("d1", [...measures, { id: "m3", name: "Revenue per customer", expression: formula }]));
    // 500 in total over 2 different customers
    expect(evaluateMeasure(parseExpression(formula), rows, compiled.byName)).toBe(250);
    expect(evaluateMeasure(parseExpression("DIVIDE([Churned Customers], [Total Customers])"), rows, compiled.byName)).toBe(0.5);
  });
});
