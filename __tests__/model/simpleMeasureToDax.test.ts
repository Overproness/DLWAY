// A measure written in the canvas's simple language (SUM(orders.amount)) is handed to the DAX engine as DAX (lib/dataHub/measures/toDax.ts), so the model pivot and every other reader of the model that
// speaks DAX can use it. Here: the DAX text, the model reading it (`modelFromErd`), the pivot working it out per row, and, on the real DuckDB (DLWAY_LIVE_DUCKDB=wasm), the same value the simple language's own SQL gives.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { simpleFormulaToDax, type DaxNames } from "../../lib/dataHub/measures/toDax";
import { parseFormula } from "../../lib/dataHub/measures/parseFormula";
import { compileFormula } from "../../lib/dataHub/measures/compileFormula";
import { modelFromErd } from "../../lib/model/erdBridge";
import { SemanticModel } from "../../lib/model/semantic";
import { modelPivot, modelPivotOnEngine } from "../../components/studio/dashboard/modelPivot";
import { DaxOnEngine } from "../../lib/model/dax/onEngine";
import { DUCKDB_ENABLED, USING_WASM, realEngine } from "../helpers/duckdbNodeEngine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

// Names that need the quoting: a dot (a file name), a space, an apostrophe.
const TABLE = "orders.parquet";
const QTY = [3, 5, 2, 8, null, 4];
const PRICE = [1.5, 2.5, 4, 0.5, 3, null];
const REGION = ["east", "west", "east", "north", "west", "east"];
const df: DataFrame = {
  rowCount: 6,
  columns: [
    { name: "qty", type: "float64", values: QTY },
    { name: "unit price", type: "float64", values: PRICE },
    { name: "region", type: "string", values: REGION },
  ],
};
const names: DaxNames[] = [{ name: TABLE, columns: ["qty", "unit price", "region"] }];
const FORMULAS: string[] = [
  "SUM(`orders.parquet`.qty)",
  "AVG(`orders.parquet`.qty)",
  "MIN(`orders.parquet`.qty)",
  "MAX(`orders.parquet`.`unit price`)",
  "COUNT(`orders.parquet`)",
  "COUNT(`orders.parquet`.qty)",
  "SUM(`orders.parquet`.qty) / COUNT(`orders.parquet`)",
  "SUM(`orders.parquet`.qty) * 2 - 1",
  "-SUM(`orders.parquet`.qty)",
  "SUM(`orders.parquet`.qty) / 0.0",
  'CALCULATE(SUM(`orders.parquet`.qty), `orders.parquet`.region = "east")',
  'CALCULATE(COUNT(`orders.parquet`), `orders.parquet`.region != "east")',
  "CALCULATE(SUM(`orders.parquet`.qty), `orders.parquet`.qty >= 4, `orders.parquet`.qty < 8)",
  "SUM(`orders.parquet`.qty) / CALCULATE(SUM(`orders.parquet`.qty), `orders.parquet`.qty > 100)",
];

const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);

describe("a measure in the simple language, written as DAX", () => {
  it("writes the aggregates, the arithmetic and the filters", () => {
    expect(simpleFormulaToDax("SUM(`orders.parquet`.qty)", names)).toBe("SUM('orders.parquet'[qty])");
    expect(simpleFormulaToDax("AVG(`orders.parquet`.`unit price`)", names)).toBe("AVERAGE('orders.parquet'[unit price])");
    expect(simpleFormulaToDax("COUNT(`orders.parquet`)", names)).toBe("COUNTROWS('orders.parquet')");
    expect(simpleFormulaToDax("COUNT(`orders.parquet`.qty)", names)).toBe("COUNTA('orders.parquet'[qty])");
    expect(simpleFormulaToDax("SUM(`orders.parquet`.qty) / COUNT(`orders.parquet`)", names)).toBe("DIVIDE(SUM('orders.parquet'[qty]), COUNTROWS('orders.parquet'))");
    expect(simpleFormulaToDax('CALCULATE(SUM(`orders.parquet`.qty), `orders.parquet`.region != "east")', names)).toBe("CALCULATE(SUM('orders.parquet'[qty]), 'orders.parquet'[region] <> \"east\")");
    // Two filters on one column are one argument, two on different columns are two.
    expect(simpleFormulaToDax("CALCULATE(SUM(`orders.parquet`.qty), `orders.parquet`.qty >= 4, `orders.parquet`.region = \"east\", `orders.parquet`.qty < 8)", names)).toBe(
      "CALCULATE(SUM('orders.parquet'[qty]), 'orders.parquet'[qty] >= 4 && 'orders.parquet'[qty] < 8, 'orders.parquet'[region] = \"east\")",
    );
  });
  it("matches the names without regard to case and writes them as the model has them", () => {
    expect(simpleFormulaToDax("SUM(`ORDERS.PARQUET`.QTY)", names)).toBe("SUM('orders.parquet'[qty])");
  });
  it("quotes an apostrophe in a table's name and a bracket in a column's", () => {
    expect(simpleFormulaToDax("SUM(`o'brien`.`a]b`)", [{ name: "o'brien", columns: ["a]b"] }])).toBe("SUM('o''brien'[a]]b])");
  });
  it("leaves what is not the simple language, or names what the model does not have, to the DAX engine", () => {
    expect(simpleFormulaToDax("SUM('orders.parquet'[qty])", names)).toBeNull();
    expect(simpleFormulaToDax("[Sales] * 2", names)).toBeNull();
    expect(simpleFormulaToDax("SUM(`orders.parquet`.missing)", names)).toBeNull();
    expect(simpleFormulaToDax("SUM(`nothing`.qty)", names)).toBeNull();
    expect(simpleFormulaToDax("SUM(`orders.parquet`.qty", names)).toBeNull();
  });

  const model = () => new SemanticModel(modelFromErd({ tables: [{ name: TABLE, df }], relationships: [], measures: FORMULAS.map((formula, i) => ({ name: `m${i}`, formula })) }));
  it("is what the model reads: the values a person adding the numbers up gets", () => {
    const m = model();
    const east = REGION.map((r, i) => (r === "east" ? QTY[i] : null));
    expect(m.scalar("[m0]")).toBe(sum(QTY));
    expect(m.scalar("[m1]")).toBeCloseTo(sum(QTY) / 5, 12);
    expect(m.scalar("[m2]")).toBe(2);
    expect(m.scalar("[m3]")).toBe(4);
    expect(m.scalar("[m4]")).toBe(6);
    expect(m.scalar("[m5]")).toBe(5);
    expect(m.scalar("[m6]")).toBeCloseTo(sum(QTY) / 6, 12);
    expect(m.scalar("[m7]")).toBe(sum(QTY) * 2 - 1);
    expect(m.scalar("[m8]")).toBe(-sum(QTY));
    expect(m.scalar("[m9]")).toBeNull();
    expect(m.scalar("[m10]")).toBe(sum(east));
    expect(m.scalar("[m11]")).toBe(3);
    expect(m.scalar("[m12]")).toBe(5 + 4);
    expect(m.scalar("[m13]")).toBeNull();
  });
  it("is what the pivot shows for each row", () => {
    const result = modelPivot(model(), { rows: [`'${TABLE}'[region]`], measures: ["m0", "m4"] });
    const byRegion = Object.fromEntries(result.chartData.map((row) => [String(row.name), row]));
    expect(byRegion.east).toMatchObject({ m0: 3 + 2 + 4, m4: 3 });
    expect(byRegion.west).toMatchObject({ m0: 5, m4: 2 });
    expect(byRegion.north).toMatchObject({ m0: 8, m4: 1 });
  });
  it("leaves a measure written as DAX as it is", () => {
    const def = modelFromErd({ tables: [{ name: TABLE, df }], relationships: [], measures: [{ name: "d", formula: "SUM('orders.parquet'[qty]) + 1" }] });
    expect(def.measures?.[0].expression).toBe("SUM('orders.parquet'[qty]) + 1");
  });
});

describe.runIf(DUCKDB_ENABLED && USING_WASM)("a measure in the simple language: the DAX and the SQL give the same value", () => {
  let engine: EngineHandle;
  beforeAll(async () => {
    engine = await realEngine();
    await engine.query(`CREATE TABLE "orders.parquet" (qty DOUBLE, "unit price" DOUBLE, region VARCHAR)`);
    const cell = (v: number | null) => (v === null ? "NULL" : String(v));
    await engine.query(`INSERT INTO "orders.parquet" VALUES ${QTY.map((q, i) => `(${cell(q)}, ${cell(PRICE[i])}, '${REGION[i]}')`).join(", ")}`);
  });
  afterAll(async () => {
    await engine?.close();
  });
  it("for every formula", async () => {
    const m = new SemanticModel(modelFromErd({ tables: [{ name: TABLE, df }], relationships: [], measures: FORMULAS.map((formula, i) => ({ name: `m${i}`, formula })) }));
    for (const [i, formula] of FORMULAS.entries()) {
      const parsed = parseFormula(formula);
      if (!parsed.ok) throw new Error(`${formula}: ${parsed.message}`);
      const compiled = compileFormula(parsed.node, { [TABLE]: `"orders.parquet"` });
      if (!compiled.ok) throw new Error(compiled.message);
      const viaSql = (await engine.query(`SELECT ${compiled.sql}`)).rows[0]?.[0] ?? null;
      const viaDax = m.scalar(`[m${i}]`);
      if (typeof viaSql === "number" && typeof viaDax === "number") expect(viaDax, formula).toBeCloseTo(viaSql, 9);
      else expect(viaDax === undefined ? null : viaDax, formula).toEqual(viaSql);
    }
  }, 60_000);
  it("is what the pivot shows when the data engine works it out", async () => {
    const m = new SemanticModel(modelFromErd({ tables: [{ name: TABLE, df }], relationships: [], measures: FORMULAS.map((formula, i) => ({ name: `m${i}`, formula })) }));
    const onEngine = new DaxOnEngine(m, { query: async (sql: string) => engine.query(sql) }, "simple_pivot");
    try {
      const spec = { rows: [`'${TABLE}'[region]`], measures: ["m0", "m1", "m4", "m6", "m10"] };
      const viaEngine = await modelPivotOnEngine(onEngine, spec);
      const viaJs = modelPivot(m, spec);
      expect(viaEngine.measureKeys).toEqual(viaJs.measureKeys);
      expect(viaEngine.chartData.length).toBe(viaJs.chartData.length);
      viaJs.chartData.forEach((row, i) => {
        for (const [k, v] of Object.entries(row)) {
          const got = viaEngine.chartData[i][k];
          if (typeof v === "number" && typeof got === "number") expect(got, `${String(row.name)} ${k}`).toBeCloseTo(v, 9);
          else expect(got, `${String(row.name)} ${k}`).toEqual(v);
        }
      });
    } finally {
      await onEngine.dispose();
    }
  }, 60_000);
});
