// The semantic model's DAX asked through DaxOnEngine (lib/model/dax/onEngine.ts) and the Matrix's pivot on it (components/studio/dashboard/modelPivot.ts `modelPivotOnEngine`): worked out in the
// data engine where the question lowers, by the JavaScript evaluator where it does not, and in both cases the numbers (and the order of the rows) the evaluator gives. DuckDB-WASM.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openEngine, loadMini } from "../parity/harness/engine";
import { miniModel } from "../parity/harness/model";
import { SemanticModel } from "../../lib/model/semantic";
import { DaxOnEngine } from "../../lib/model/dax/onEngine";
import { modelPivot, modelPivotOnEngine, type ModelPivotSpec } from "../../components/studio/dashboard/modelPivot";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let model: SemanticModel;
let onEngine: DaxOnEngine;

beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  const base = await miniModel(engine, t);
  model = new SemanticModel(
    {
      ...base.def,
      measures: [...(base.def.measures ?? []), { name: "Sales vs Target", expression: "[Sales]", kpi: { target: "Target", thresholds: [0.75, 0.95] } }],
      hierarchies: [{ table: "Product", name: "Product", levels: ["category", "sub_category", "product_name"] }],
      roles: [{ name: "East region", tableFilters: [{ table: "Region", expression: 'Region[region] = "East"' }] }],
    },
    { today: 45473 },
  );
  onEngine = new DaxOnEngine(model, { query: async (sql: string) => engine.query(sql) }, "dax_pivot", { bulkFrom: process.env.DLWAY_DAX_BULK_FROM === undefined ? undefined : Number(process.env.DLWAY_DAX_BULK_FROM) });
}, 240_000);
afterAll(async () => {
  await onEngine.dispose();
  await engine.close();
});

const near = (a: unknown, b: unknown): boolean => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) || (Number.isNaN(a) && Number.isNaN(b)) : a === b);

function sameResult(label: string, sql: { chartData: Record<string, unknown>[]; measureKeys: string[] }, js: { chartData: Record<string, unknown>[]; measureKeys: string[] }): void {
  expect(sql.measureKeys, `${label}: measure keys`).toEqual(js.measureKeys);
  expect(sql.chartData.length, `${label}: rows`).toBe(js.chartData.length);
  js.chartData.forEach((row, i) => {
    expect(Object.keys(sql.chartData[i]).sort(), `${label}: row ${i} keys`).toEqual(Object.keys(row).sort());
    for (const [k, v] of Object.entries(row)) expect(near(sql.chartData[i][k], v), `${label}: row ${i} ${k}: SQL ${String(sql.chartData[i][k])} vs evaluator ${String(v)}`).toBe(true);
  });
}

describe("a pivot on the semantic model, worked out in the data engine", () => {
  const SPECS: [string, ModelPivotSpec][] = [
    ["one column down, two measures", { rows: ["Customer[region]"], measures: ["Sales", "Orders"] }],
    ["two columns down", { rows: ["Customer[region]", "Customer[segment]"], measures: ["Sales"] }],
    ["columns of two tables down", { rows: ["Customer[region]", "Product[category]"], measures: ["Sales", "Orders"] }],
    ["interleaved tables down", { rows: ["Customer[region]", "Product[category]", "Customer[segment]"], measures: ["Orders"] }],
    ["a column across", { rows: ["Customer[region]"], columns: "Product[category]", measures: ["Sales"] }],
    ["a filter", { rows: ["Customer[region]"], measures: ["Sales"], filters: [{ column: "Product[category]", values: ["Technology"] }] }],
    ["a filter and a column across", { rows: ["Customer[region]"], columns: "Product[category]", measures: ["Orders"], filters: [{ column: "Customer[segment]", values: ["Consumer"] }] }],
    ["a ratio measure", { rows: ["Product[category]"], measures: ["Margin %", "AOV"] }],
    ["a calculation that goes back to every customer", { rows: ["Customer[region]"], measures: ["% of Grand Total"] }],
    ["a KPI", { rows: ["Region[region]"], measures: ["Sales vs Target"], kpi: true }],
    ["blank rows kept", { rows: ["Customer[region]"], measures: ["Refunds"], hideBlank: false }],
  ];
  for (const [label, spec] of SPECS) {
    it(label, async () => {
      const js = modelPivot(model, spec);
      const sql = await modelPivotOnEngine(onEngine, spec);
      sameResult(label, sql, js);
      expect(sql.via, `${label}: worked out by ${sql.via} (${sql.refused ?? ""})`).toBe("sql");
    });
  }

  it("says which one worked it out, and why the engine did not", async () => {
    const lowers = await modelPivotOnEngine(onEngine, { rows: ["Customer[region]"], measures: ["Sales"] });
    expect(lowers.via).toBe("sql");
    // a hierarchy is asked of the evaluator level by level
    const tree = await modelPivotOnEngine(onEngine, { hierarchy: "Product", measures: ["Sales"], expandedRows: "all" });
    expect(tree.via).toBe("interpreter");
    sameResult("hierarchy", tree, modelPivot(model, { hierarchy: "Product", measures: ["Sales"], expandedRows: "all" }));
    // a role changes what every cell sees: the evaluator works it out
    const east = await modelPivotOnEngine(onEngine, { rows: ["Region[region]"], measures: ["Sales"] }, { roles: ["East region"] });
    expect(east.via).toBe("interpreter");
    expect(east.refused).toMatch(/role/);
    expect(east.chartData.map((r) => [r.name, r.Sales])).toEqual([["East", 3900]]);
  });

  it("a formula, one value", async () => {
    for (const formula of ["[Sales]", '[Sales] / [Orders]', 'CALCULATE([Sales], Customer[region] = "East")', "[Margin %]", "DISTINCTCOUNT(Orders[cust_id])"]) {
      const worked = await onEngine.scalar(formula);
      expect(worked.via, formula).toBe("sql");
      expect(near(worked.value, model.scalar(formula)), `${formula}: ${String(worked.value)} vs ${String(model.scalar(formula))}`).toBe(true);
    }
    // something the lowering does not translate still answers, from the evaluator
    const other = await onEngine.scalar('CONCATENATEX(VALUES(Customer[region]), Customer[region], ", ")');
    expect(other.via).toBe("interpreter");
    expect(other.value).toBe(model.scalar('CONCATENATEX(VALUES(Customer[region]), Customer[region], ", ")'));
  });
});
