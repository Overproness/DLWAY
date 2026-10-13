import { describe, it, expect } from "vitest";
import { checkMeasure, quickMeasuresForField } from "../../lib/formula/datasetMeasures";
import { evaluateMeasure, parseExpression, isMeasureExpression, augmentRecordsWithCalculatedFields } from "../../lib/formula/engine";
import { validateFormula } from "../../lib/formula/validate";

const rows = [
  { region: "N", sales: 10 },
  { region: "S", sales: 30 },
  { region: "N", sales: 20 },
  { region: "S", sales: 40 },
];
const columns = ["region", "sales"];

describe("the quick measures a right-click offers", () => {
  it("a number field offers percent of total, average, total, above average, running total, difference and rank", () => {
    expect(quickMeasuresForField({ name: "sales", type: "measure" }).map((q) => q.id)).toEqual(["percent-of-total", "average", "total", "above-average", "running-total", "difference-from-previous", "rank"]);
  });

  it("a text field offers the count of its different values", () => {
    expect(quickMeasuresForField({ name: "region", type: "dimension" }).map((q) => q.id)).toEqual(["distinct"]);
  });

  it("every measure-shaped one is a valid measure, every column-shaped one a formula for each row", () => {
    for (const field of [{ name: "sales", type: "measure" as const }, { name: "region", type: "dimension" as const }]) {
      for (const q of quickMeasuresForField(field)) {
        expect(validateFormula(q.expression, columns).filter((i) => i.level === "error"), q.id).toEqual([]);
        const ast = parseExpression(q.expression);
        if (q.shape === "measure") {
          expect(isMeasureExpression(ast), q.id).toBe(true);
          expect(checkMeasure(q.name, q.expression, columns), q.id).toEqual({ ok: true });
        } else {
          expect(isMeasureExpression(ast), q.id).toBe(false);
        }
      }
    }
  });

  it("works out what it says on the rows", () => {
    const by = (id: string) => quickMeasuresForField({ name: "sales", type: "measure" }).find((q) => q.id === id)!;
    const value = (id: string, subset = rows) => evaluateMeasure(parseExpression(by(id).expression), subset, undefined, () => rows);
    // The north's total (10 + 20) out of the whole table's 100.
    expect(value("percent-of-total", rows.filter((r) => r.region === "N"))).toBeCloseTo(0.3, 10);
    expect(value("average")).toBe(25);
    expect(value("total")).toBe(100);
    expect(value("above-average")).toBe(2);
  });

  it("the column ones give a value for each row", () => {
    const calc = (id: string) => {
      const q = quickMeasuresForField({ name: "sales", type: "measure" }).find((m) => m.id === id)!;
      return augmentRecordsWithCalculatedFields(rows, [{ id: "c", name: q.name, expression: q.expression, resultType: "measure", datasetId: "d" }]).map((r) => r[q.name]);
    };
    expect(calc("running-total")).toEqual([10, 40, 60, 100]);
    expect(calc("difference-from-previous")).toEqual([null, 20, -10, 20]);
    expect(calc("rank")).toEqual([4, 2, 3, 1]);
  });
});
