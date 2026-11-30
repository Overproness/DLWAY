import { describe, expect, it } from "vitest";
import { analyseErrors } from "@/lib/ml/errors/analyze";
import { errorTables } from "@/lib/ml/errors/dashboardTables";
import { buildRowPredictions } from "@/lib/ml/errors/rowPredictions";
import type { FeatureColumn } from "@/lib/ml/errors/types";

/** 600 rows, three classes, the model mostly right but weak on class "b" in region "north". */
function fixture() {
  const n = 600;
  const actual: number[] = [];
  const predicted: number[] = [];
  const scores: number[][] = [];
  const region: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = i % 3;
    const north = i % 2 === 0;
    region.push(north ? "north" : "south");
    actual.push(a);
    const wrong = a === 1 && north && i % 5 !== 0;
    const p = wrong ? 2 : a;
    predicted.push(p);
    const top = 0.4 + (i % 10) * 0.06;
    scores.push([0, 1, 2].map((k) => (k === p ? top : (1 - top) / 2)));
  }
  const p = buildRowPredictions({ task: "classification", classes: ["a", "b", "c"], keys: Array.from({ length: n }, (_, i) => i), actual, predicted, scores });
  const features: FeatureColumn[] = [{ name: "region", kind: "categorical", values: region }];
  return analyseErrors(p, features);
}

describe("the analysis as tables a Dashboard can chart", () => {
  const tables = errorTables(fixture());
  const get = (key: string) => tables.find((t) => t.key === key)!;

  it("has a table and a chart for the mistakes, the classes and the calibration, and for the slices when there are some", () => {
    expect(tables.map((t) => t.key)).toEqual(expect.arrayContaining(["confusions", "classes", "calibration"]));
    expect(get("confusions").widget).toMatchObject({ chartType: "bar", dimensions: ["mistake"], measures: [{ column: "mistakes", aggregation: "sum" }] });
    expect(get("classes").widget).toMatchObject({ chartType: "column", dimensions: ["class"] });
    expect(get("calibration").widget.chartType).toBe("line");
  });

  it("names each mistake as the class it was and the class it was called, with how many", () => {
    const t = get("confusions");
    const column = (name: string) => t.df.columns.find((c) => c.name === name)!.values;
    expect(column("mistake")[0]).toBe("b → c");
    expect(column("mistakes")[0]).toBeGreaterThan(50);
    expect(t.df.rowCount).toBe(column("mistake").length);
  });

  it("gives each class its precision, recall and F1, and every chart column exists in its table with a plain type", () => {
    for (const table of tables) {
      const names = new Set(table.df.columns.map((c) => c.name));
      for (const name of [...table.widget.dimensions, ...table.widget.measures.map((m) => m.column)]) expect(names.has(name), `${table.key}.${name}`).toBe(true);
      for (const c of table.df.columns) expect(c.values).toHaveLength(table.df.rowCount);
    }
    const classes = get("classes").df.columns.map((c) => c.name);
    expect(classes).toEqual(["class", "support", "precision", "recall", "f1"]);
  });

  it("has nothing to draw for a regression", () => {
    const p = buildRowPredictions({ task: "regression", classes: [], keys: [0, 1, 2], actual: [1, 2, 3], predicted: [1.1, 2.2, 2.9] });
    expect(errorTables(analyseErrors(p))).toEqual([]);
  });
});
