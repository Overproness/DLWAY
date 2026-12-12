// The semantic model's DAX lowered to SQL (lib/model/dax/sql.ts) gives the numbers the JavaScript evaluator gives (docs/native-port/19 Part B step 2):
// every measure of the GlobalMart Mini model of the P07/P08 suites and of the small model of dax.test.ts, and more forms of CALCULATE, the iterators and
// time intelligence, each grouped several ways, run on both paths in DuckDB-WASM and compared row by row. What does not lower is listed with its reason.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openEngine, loadMini } from "../parity/harness/engine";
import { miniModel, MEASURES } from "../parity/harness/model";
import { SemanticModel } from "../../lib/model/semantic";
import { tableFromRows } from "../../lib/model/fromFrames";
import { DaxSqlRefusal, loadModelIntoEngine, lowerSummarizeColumns, runLowered, type ModelInEngine } from "../../lib/model/dax/sql";
import { tupleKey } from "../../lib/model/dax/value";
import type { Cell, ModelDefinition } from "../../lib/model/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let mini: SemanticModel;
let miniLoaded: ModelInEngine;
let small: SemanticModel;
let smallLoaded: ModelInEngine;

const runner = () => ({ query: async (sql: string) => engine.query(sql) });
// DLWAY_DAX_BULK_FROM=0 writes every table of the models as JSON text, so this whole suite runs on the bulk path too (the default writes small tables with INSERT).
const bulkFrom = process.env.DLWAY_DAX_BULK_FROM === undefined ? undefined : Number(process.env.DLWAY_DAX_BULK_FROM);

beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  mini = await miniModel(engine, t);
  miniLoaded = await loadModelIntoEngine(mini.model, runner(), "dax_mini", { bulkFrom });
  small = new SemanticModel(SMALL);
  smallLoaded = await loadModelIntoEngine(small.model, runner(), "dax_small", { bulkFrom });
}, 180_000);
afterAll(async () => {
  await engine.close();
});

const SMALL: ModelDefinition = {
  tables: [
    tableFromRows("Customer", [
      { cust_id: "C1", name: "Ann", region: "East" },
      { cust_id: "C2", name: "Bob", region: "West" },
      { cust_id: "C3", name: "Cy", region: "East" },
    ]),
    tableFromRows(
      "Orders",
      [
        { id: 1, cust_id: "C1", qty: 2, price: 10, day: "2024-01-05", status: "ok" },
        { id: 2, cust_id: "C2", qty: 1, price: 50, day: "2024-01-20", status: "ok" },
        { id: 3, cust_id: "C1", qty: 5, price: 4, day: "2024-02-10", status: "cancelled" },
        { id: 4, cust_id: "C9", qty: 3, price: 5, day: "2024-03-01", status: "ok" },
        { id: 5, cust_id: "C3", qty: 1, price: 100, day: "2024-03-15", status: "ok" },
      ],
      { dates: ["day"] },
    ),
  ],
  relationships: [{ many: { table: "Orders", column: "cust_id" }, one: { table: "Customer", column: "cust_id" } }],
  measures: [
    { name: "Sales", expression: "SUMX(Orders, Orders[qty] * Orders[price])" },
    { name: "Orders Count", expression: "COUNTROWS(Orders)" },
    { name: "Sales ok", expression: 'CALCULATE([Sales], Orders[status] <> "cancelled")' },
    { name: "Share", expression: "DIVIDE([Sales], CALCULATE([Sales], ALL(Customer)))" },
  ],
  calculatedColumns: [{ table: "Orders", name: "Line", expression: "Orders[qty] * Orders[price]" }],
};

/** More forms than the models' own measures: each filter argument of CALCULATE, the iterators, the aggregations, the period functions. */
const MORE_MINI = [
  // Two filter arguments on one column intersect (they did replace one another before).
  'CALCULATE([Sales], Customer[region] = "East", Customer[region] = "West")',
  'CALCULATE([Sales], Customer[region] IN {"East", "West"}, Customer[region] <> "West")',
  "CALCULATE([Sales], Orders[qty] > 1, Orders[qty] < 5)",
  'CALCULATE([Sales], Customer[region] = "East", VALUES(Customer[region]))',
  'CALCULATE([Sales], VALUES(Customer[region]), Customer[region] <> "East")',
  'CALCULATE([Sales], FILTER(ALL(Customer[region]), Customer[region] <> "West"), Customer[region] <> "East")',
  "CALCULATE([Sales], FILTER(Orders, Orders[qty] > 1), FILTER(Orders, Orders[discount] > 0))",
  "CALCULATE([Sales], FILTER(ALL(Orders), Orders[qty] > 1), Orders[discount] > 0)",
  "CALCULATE([Sales], Customer[region] = \"East\" && Customer[segment] = \"Corporate\", Customer[segment] = \"Consumer\")",
  "CALCULATE([Sales], 'Date'[Year] = 2024, DATESYTD('Date'[Date]))",
  "CALCULATE([Sales], DATESYTD('Date'[Date]), 'Date'[Month #] > 1)",
  'CALCULATE([Sales], KEEPFILTERS(Customer[region] = "East"))',
  'CALCULATE([Sales], FILTER(ALL(Customer[region]), Customer[region] <> "West"))',
  'CALCULATE([Sales], FILTER(VALUES(Customer[region]), Customer[region] <> "West"))',
  'CALCULATE([Sales], VALUES(Customer[segment]))',
  "CALCULATE([Sales], FILTER(Orders, Orders[qty] > 2))",
  "CALCULATE([Sales], FILTER(ALL(Orders), Orders[qty] > 2))",
  "CALCULATE([Sales], ALLEXCEPT(Customer, Customer[segment]))",
  "CALCULATE([Sales], REMOVEFILTERS())",
  "CALCULATE([Sales], ALL(Customer[region]))",
  "CALCULATE([Sales], ALL('Date'))",
  'CALCULATE([Sales], Customer[region] = "East", Product[category] = "Furniture")',
  'CALCULATE([Sales], Customer[region] = "East" || Customer[segment] = "Corporate")',
  'CALCULATE([Sales], Orders[status] IN {"Delivered", "Returned"})',
  'CALCULATE(COUNTROWS(Orders), NOT(Orders[ship_mode] = "Express"))',
  "CALCULATE([Sales], Orders[discount] > 0)",
  "CALCULATE([Sales], Orders[ship_date] = BLANK())",
  "AVERAGEX(Orders, Orders[qty] * Orders[unit_price])",
  'MAXX(FILTER(Orders, Orders[status] <> "Cancelled"), Orders[qty])',
  "MINX(Orders, Orders[unit_price] - RELATED(Product[unit_cost]))",
  "COUNTX(Orders, Orders[ship_date])",
  "SUMX(FILTER(Orders, RELATED(Customer[segment]) = \"Consumer\"), Orders[qty])",
  "MIN(Orders[qty])",
  "MAX(Orders[order_date])",
  "MAX(Customer[name])",
  "COUNT(Orders[ship_date])",
  "COUNTA(Orders[status])",
  "COUNTBLANK(Customer[loyalty_tier])",
  "DISTINCTCOUNT(Customer[region])",
  "DISTINCTCOUNTNOBLANK(Orders[ship_date])",
  "COUNTROWS(Customer)",
  "COUNTROWS(FILTER(Orders, Orders[qty] >= 3))",
  "SUM(Store[sqft])",
  "AVERAGE(Product[list_price])",
  "CALCULATE([Sales (excl. cancelled)], DATESYTD('Date'[Date]))",
  "CALCULATE([Sales (excl. cancelled)], DATESQTD('Date'[Date]))",
  "CALCULATE([Sales], DATEADD('Date'[Date], -1, MONTH))",
  "CALCULATE([Sales], DATEADD('Date'[Date], -1, QUARTER))",
  "CALCULATE([Sales], DATEADD('Date'[Date], 7, DAY))",
  "CALCULATE([Sales], PREVIOUSYEAR('Date'[Date]))",
  "CALCULATE([Sales], NEXTMONTH('Date'[Date]))",
  "CALCULATE([Sales], DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -3, MONTH))",
  "CALCULATE([Sales], DATESINPERIOD('Date'[Date], MIN('Date'[Date]), 10, DAY))",
  "CALCULATE([Sales], FILTER(ALL('Date'), 'Date'[Date] <= MAX('Date'[Date])))",
  "CALCULATE([Sales PY], ALL(Customer))",
  "TOTALYTD([Sales], 'Date'[Date], Customer[region] = \"East\")",
  "VAR s = [Sales] RETURN IF(s > 1000, s, BLANK())",
  "VAR s = [Sales] RETURN CALCULATE(DIVIDE(s, [Sales]), ALL(Customer))",
  "DIVIDE([Sales] - [Cost], [Sales], 0)",
  "[Sales] / [Orders]",
  "-[Refunds]",
  "IF(ISBLANK([Refunds]), 0, [Refunds])",
  "MAX([Sales], [Cost])",
  "ABS([Profit] - 2000)",
];

const MINI_GROUPS = [
  [],
  ["Customer[region]"],
  ["'Date'[Year]"],
  ["'Date'[Year-Month]"],
  ["Product[category]"],
  ["Store[store_id]"],
  ["Region[region]"],
  ["Orders[status]"],
  ["Quarters[Year-Quarter]"],
  ["'Date'[Year]", "Customer[region]"],
  ["Customer[region]", "Customer[segment]"],
];

const quoteName = (s: string): string => `"${s.replace(/"/g, '""')}"`;

const near = (a: Cell, b: Cell): boolean => {
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return a === b;
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  return a === b;
};

interface Outcome {
  lowered: boolean;
  reason?: string;
}

/** Both paths for one measure and one grouping: the evaluator's rows and the SQL's, matched by their group values. */
async function compare(model: SemanticModel, loaded: ModelInEngine, groups: string[], expr: string): Promise<Outcome> {
  const dax = `EVALUATE SUMMARIZECOLUMNS(${[...groups, `${quoteName("v")}, ${expr}`].join(", ")})`;
  let expected: Cell[][];
  try {
    expected = model.query(dax)[0].rows;
  } catch (error) {
    return { lowered: false, reason: `the evaluator: ${(error as Error).message}` };
  }
  let lowered;
  try {
    lowered = lowerSummarizeColumns(model.model, loaded, dax);
  } catch (error) {
    if (error instanceof DaxSqlRefusal) return { lowered: false, reason: error.message };
    throw error;
  }
  let got: Cell[][];
  try {
    got = await runLowered(runner(), lowered);
  } catch (error) {
    throw new Error(`${dax}\nSQL failed: ${(error as Error).message}\n${lowered.sql}`);
  }
  const g = groups.length;
  const keyed = (rows: Cell[][]) => new Map(rows.map((r) => [tupleKey(r.slice(0, g)), r]));
  const want = keyed(expected);
  const have = keyed(got);
  const problems: string[] = [];
  for (const [k, row] of want) {
    const other = have.get(k);
    if (!other) problems.push(`missing ${JSON.stringify(row)}`);
    else if (!row.every((v, i) => near(v, other[i]))) problems.push(`want ${JSON.stringify(row)} got ${JSON.stringify(other)}`);
  }
  for (const [k, row] of have) if (!want.has(k)) problems.push(`extra ${JSON.stringify(row)}`);
  if (got.length !== have.size) problems.push(`duplicate groups in the SQL rows (${got.length} rows, ${have.size} groups)`);
  if (problems.length) throw new Error(`${dax}\n${problems.slice(0, 8).join("\n")}\n${lowered.sql}`);
  return { lowered: true };
}

describe("DAX as SQL gives the evaluator's numbers", () => {
  it("every measure of the Mini model, and more forms, by every grouping", async () => {
    const refused = new Map<string, string>();
    let lowered = 0;
    const exprs = [...MEASURES.map((m) => `[${m.name}]`), ...MORE_MINI];
    for (const expr of exprs) {
      for (const groups of MINI_GROUPS) {
        const out = await compare(mini, miniLoaded, groups, expr);
        if (out.lowered) lowered++;
        else refused.set(`${expr} by ${groups.join(", ") || "nothing"}`, out.reason ?? "");
      }
    }
    // What is refused, and why (the list docs/native-port/19 Part B asks for).
    const reasons = [...new Set(refused.values())];
    console.log(`DAX as SQL, Mini model: ${lowered} lowered and equal, ${refused.size} refused: ${reasons.join(" | ")}`);
    // Every one of them lowers (every form by every grouping).
    expect([...refused]).toEqual([]);
    expect(lowered).toBe(exprs.length * MINI_GROUPS.length);
  }, 600_000);

  it("the small model of dax.test.ts, the blank member of a customer that does not exist included", async () => {
    let lowered = 0;
    const exprs = ["[Sales]", "[Orders Count]", "[Sales ok]", "[Share]", "SUM(Orders[Line])", "DISTINCTCOUNT(Orders[cust_id])", "COUNTROWS(Customer)", 'CALCULATE([Sales], Customer[region] = "East")', 'CALCULATE([Sales], Customer[region] IN {"East", "West"}, Customer[region] <> "West")', "CALCULATE([Sales], Orders[qty] > 1, Orders[qty] < 5)"];
    for (const expr of exprs) {
      for (const groups of [[], ["Customer[region]"], ["Customer[name]"], ["Orders[status]"], ["Customer[region]", "Orders[status]"]]) {
        const out = await compare(small, smallLoaded, groups, expr);
        expect(out, `${expr} by ${groups.join(", ")}`).toEqual({ lowered: true });
        lowered++;
      }
    }
    expect(lowered).toBe(50);
  }, 120_000);

  it("refuses what it does not lower, with the reason", () => {
    const refusal = (dax: string): string => {
      try {
        lowerSummarizeColumns(mini.model, miniLoaded, dax);
        return "lowered";
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(refusal('SUMMARIZECOLUMNS(Customer[region], "v", RANKX(ALL(Customer[region]), [Sales]))')).toMatch(/RANKX/);
    expect(refusal('SUMMARIZECOLUMNS(Customer[region], "v", SUMX(VALUES(Customer[region]), [Sales]))')).toMatch(/iteration over a table expression/);
    expect(refusal('SUMMARIZECOLUMNS(Customer[region], "v", SUMX(Customer, [Sales]))')).toMatch(/context transition/);
    expect(refusal('SUMMARIZECOLUMNS(Customer[region], "v", CALCULATE([Sales], TREATAS({"East"}, Customer[region])))')).toMatch(/TREATAS/);
    expect(refusal('SUMMARIZECOLUMNS(Customer[region], "v", ROUND([Sales], 2))')).toMatch(/ROUND/);
    expect(refusal('EVALUATE SUMMARIZECOLUMNS(Customer[region], "v", [Sales]) ORDER BY Customer[region]')).toMatch(/ORDER BY/);
  });

  it("a month further keeps the day or the month's last one, as the evaluator's dates do", async () => {
    // 2024-01-31 + 1 month = 2024-02-29; 2024-03-31 - 1 month = 2024-02-29; 2023-05-31 + 1 quarter = 2023-08-31.
    const r = await engine.query(
      "SELECT CAST(CAST(DATE '2024-01-31' + to_months(1) AS DATE) AS VARCHAR), CAST(CAST(DATE '2024-03-31' + to_months(-1) AS DATE) AS VARCHAR), CAST(CAST(DATE '2023-05-31' + to_months(3) AS DATE) AS VARCHAR)",
    );
    expect(r.rows[0].map(String)).toEqual(["2024-02-29", "2024-02-29", "2023-08-31"]);
  });
});
