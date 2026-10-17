// P07 — Semantic data modeling on GlobalMart Mini: a star model, a Date table, hierarchies, the measures of the P07 table, calculation groups, security (GOLD-05, GOLD-06, GOLD-14, GOLD-17, GOLD-42, GOLD-43).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { expectTable, values } from "./harness/golden";
import { miniModel, miniDefinition } from "./harness/model";
import { generateDateTable } from "../../lib/model/dateTable";
import { withAutoDateTime } from "../../lib/model/autoDate";
import { tableFromRows } from "../../lib/model/fromFrames";
import { parseDate } from "../../lib/model/dax/dates";
import { modelDocumentation } from "../../lib/model/docs";
import { whatIfParameter } from "../../lib/model/whatIf";
import { analyzeModel } from "../../lib/model/analyzer";
import { modelToCode, modelFromCode, modelToTmdl } from "../../lib/model/modelAsCode";
import { associativeStates } from "../../lib/model/associative";
import { near, ok, MONEY, RATIO, STAT, outOfScope } from "./harness/parity";
import { SemanticModel } from "../../lib/model/semantic";
import { materializeAggregation, suggestAggregations, summarize, type AggregationDef, type SummarizeRequest, type SummarizeValue } from "../../lib/model/aggregations";
import { planRefresh, refreshByPolicy, refreshPolicyProblem, rowsOfParts, windowAt } from "../../lib/model/refreshPolicy";
import { buildStar, sumWhere } from "./harness/aggModel";
import type { Cell, ModelDefinition } from "../../lib/model/types";
import type { EngineHandle } from "../../lib/dataHub/engine/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let m: SemanticModel;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  m = await miniModel(engine, t);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const rows = (dax: string) => m.query(dax)[0].objects();
const byRegion = (measure: string) => Object.fromEntries(rows(`EVALUATE SUMMARIZECOLUMNS(Customer[region], "v", [${measure}])`).map((r) => [r.region ?? "(Blank)", r.v]));

describe("P07 — the model builds", () => {
  ok("P07.S001", "The model has its tables and builds without diagnostics", () => {
    expect(m.diagnostics).toEqual([]);
    expect([...m.model.tables.values()].map((x) => x.name).sort()).toEqual(["Customer", "Date", "Employee", "Orders", "Product", "Quarters", "Region", "Returns", "Security", "Store", "Targets"]);
  });
});

describe("P07 Stage D — measures on the whole model", () => {
  ok("P07.S060", "[Gross Sales] = SUMX(Orders, qty*unit_price) = 6575", () => near(m.scalar("[Gross Sales]"), 6575, MONEY));
  ok("P07.S061", "[Sales] = 6315", () => near(m.scalar("[Sales]"), 6315, MONEY));
  ok("P07.S062", "[Sales (excl. cancelled)] = CALCULATE([Sales], status <> Cancelled) = 6115", () => near(m.scalar("[Sales (excl. cancelled)]"), 6115, MONEY));
  ok("P07.S063", "[Cost] with RELATED = 4150", () => near(m.scalar("[Cost]"), 4150, MONEY));
  ok("P07.S064", "[Profit] 2165 and [Margin %] 34.28%", () => {
    near(m.scalar("[Profit]"), 2165, MONEY);
    near(m.scalar("[Margin %]"), 0.3428, RATIO * 10);
  });
  ok("P07.S065", "[Refunds] 2320 and [Net Sales] 3795 (GOLD-21)", () => {
    near(m.scalar("[Refunds]"), 2320, MONEY);
    near(m.scalar("[Net Sales]"), 3795, MONEY);
  });
  ok("P07.S066", "[Orders] 12, [Customers] 7, [AOV] 526.25", () => {
    expect(m.scalar("[Orders]")).toBe(12);
    expect(m.scalar("[Customers]")).toBe(7);
    near(m.scalar("[AOV]"), 526.25, MONEY);
  });
  ok("P07.S067", "[Return Rate] = 2 returns / 11 orders not cancelled = 18.18%", () => near(m.scalar("[Return Rate]"), 2 / 11, RATIO));
  ok("P07.S068", "[% of Grand Total]: East = 61.76% (ALL over the Customer table lifts the region filter)", () => {
    const pct = byRegion("% of Grand Total");
    near(pct.East, 3900 / 6315, RATIO);
    near(Object.values(pct).reduce((a: number, b) => a + (b as number), 0), 1, RATIO);
  });
  ok("P07.S071", "[Avg Ship Days] = 2.4545 over the 11 orders that have a ship date", () => near(m.scalar("[Avg Ship Days]"), 27 / 11, STAT));
  ok("P07.S072", "[Sales per sqft]: S1 = 0.325 (GOLD-22)", () => {
    const r = Object.fromEntries(rows('EVALUATE SUMMARIZECOLUMNS(Store[store_id], "v", [Sales per sqft])').map((x) => [x.store_id, x.v]));
    near(r.S1, 0.325, RATIO);
  });
});

describe("P07 Stage A — model structure", () => {
  ok("P07.S002", "Relationships between key columns; the many side points at the one side", () => {
    const rels = m.model.relationships().map((r) => `${r.many.table.name}[${r.many.name}] -> ${r.one.table.name}[${r.one.name}]`);
    expect(rels).toContain("Orders[cust_id] -> Customer[cust_id]");
    expect(rels).toContain("Orders[prod_id] -> Product[prod_id]");
    expect(rels).toContain("Orders[store_id] -> Store[store_id]");
    expect(rels).toContain("Returns[order_id] -> Orders[order_id]");
  });
  ok("P07.S003", "Cardinality many-to-one: one customer, many orders, and a duplicate key on the one side is reported", () => {
    const rel = m.model.relationships().find((r) => r.id === "orders-customer")!;
    expect(rel.kind).toBe("many-to-one");
    expect(rel.duplicateKeys).toBe(0);
    expect(rel.hasOrphans).toBe(true);
  });
  ok("P07.S004", "Cross-filter direction: single by default, both when the relationship says so", async () => {
    // Single: a filter on Orders does not reach Customer (the 7 customers and the blank member are still all there).
    expect(m.scalar('CALCULATE(COUNTROWS(Customer), Orders[status] = "Cancelled")')).toBe(8);
    const def = { ...m.def, relationships: m.def.relationships.map((r) => (r.id === "orders-customer" ? { ...r, crossFilter: "both" as const } : r)) };
    const bi = new SemanticModel(def, { today: 45473 });
    // Both: only the customers that have a cancelled order remain (C005), and the blank member does not.
    expect(bi.scalar('CALCULATE(COUNTROWS(Customer), Orders[status] = "Cancelled")')).toBe(1);
  });
  ok("P07.S005", "Inactive relationship (ship date) used with USERELATIONSHIP: 1740, 250, 2280 and a blank member of 200", () => {
    const byOrder = Object.fromEntries(rows('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [Sales])').map((r) => [r["Year-Month"], r.v]));
    expect(byOrder["2024-01"]).toBe(1740);
    expect(byOrder["2024-03"]).toBe(2480);
    const byShip = Object.fromEntries(rows('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "v", [Sales by Ship Date])').map((r) => [r["Year-Month"] ?? "(Blank)", r.v]));
    expect(byShip["2024-01"]).toBe(1740);
    expect(byShip["2024-02"]).toBe(250);
    expect(byShip["2024-03"]).toBe(2280);
    expect(byShip["(Blank)"]).toBe(200);
  });
  ok("P07.S006", "Role-playing dimension: the same Date table filters by order date or ship date", () => {
    const orderDate = m.scalar("CALCULATE([Sales], 'Date'[Year-Month] = \"2024-04\")");
    const shipDate = m.scalar("CALCULATE([Sales by Ship Date], 'Date'[Year-Month] = \"2024-04\")");
    expect(orderDate).toBe(250); // April orders: O1007 150 and O1008 100
    near(shipDate, 150, MONEY);
  });
  ok("P07.S010", "Orphan keys: O1010 (customer C009 does not exist) goes to the blank member of Customer", () => {
    const r = byRegion("Sales");
    expect(r["(Blank)"]).toBe(75);
    near(Object.values(r).reduce((a: number, b) => a + (b as number), 0), 6315, MONEY);
    expect(m.model.relationships().find((x) => x.id === "orders-customer")!.orphans.length).toBe(1);
  });
});

describe("P07 Stage B — date dimension", () => {
  ok("P07.S020", "CALENDAR(2018-01-01, 2026-12-31) gives 3,287 days", () => expect(m.scalar("COUNTROWS('Date')")).toBe(3287));
  ok("P07.S021", "Marked as date table: time intelligence reaches back across the month filter (YTD at June = 6115)", () => {
    const r = Object.fromEntries(rows('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "ytd", [Sales YTD]) ORDER BY \'Date\'[Year-Month]').map((x) => [x["Year-Month"], x.ytd]));
    expect(r["2024-06"]).toBe(6115);
  });
  ok("P07.S022", "Standard attributes: 2024-03-03 is a Sunday, ISO week 9, US week 10, day 63 (GOLD-42)", () => {
    const r = rows("EVALUATE FILTER('Date', 'Date'[Date] = DATE(2024, 3, 3))")[0];
    expect(r.Weekday).toBe("Sunday");
    expect(r["ISO Week"]).toBe(9);
    expect(r["US Week"]).toBe(10);
    expect(r["Day of Year"]).toBe(63);
    expect(r["Is Weekend"]).toBe(true);
    expect(r["Month Long"]).toBe("March");
  });
  ok("P07.S023", "Fiscal calendar (year starts in April, named by its end year): 2024-04-09 is FY2025 Q1, 2024-03-21 is FY2024 Q4 (GOLD-43)", () => {
    const fy = (d: string) => rows(`EVALUATE SELECTCOLUMNS(FILTER('Date', 'Date'[Date] = DATE(${d})), "fy", 'Date'[Fiscal Year], "q", 'Date'[Fiscal Quarter])`)[0];
    expect(fy("2024, 4, 9")).toEqual({ fy: "FY2025", q: "Q1" });
    expect(fy("2024, 3, 21")).toEqual({ fy: "FY2024", q: "Q4" });
  });
  ok("P07.S025", "Relative date columns: months from today, current month, YTD flag, with a fixed 'today'", () => {
    const dm = new SemanticModel({ ...m.def, calculatedColumns: [...(m.def.calculatedColumns ?? []), { table: "Date", name: "Is Current Month", expression: "EOMONTH([Date], 0) = EOMONTH(TODAY(), 0)" }, { table: "Date", name: "Months From Today", expression: "DATEDIFF(TODAY(), [Date], MONTH)" }] }, { today: 45473 });
    expect(dm.scalar("CALCULATE(COUNTROWS('Date'), 'Date'[Is Current Month] = TRUE())")).toBe(30);
    expect(dm.scalar("CALCULATE(MIN('Date'[Date]), 'Date'[Months From Today] = -1)")).toBe(45413); // 2024-05-01
  });
  ok("P07.S026", "Sort-by-column: month names come out in calendar order, not alphabetical", () => {
    const months = m.sortedValues("Date", "Month").slice(0, 12);
    expect(months).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(m.sortedValues("Date", "Weekday")).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  });
});

describe("P07 checkpoint — GOLD-05, GOLD-06, GOLD-17 from the model", () => {
  ok("P07.S900", "GOLD-05: Region x Category matrix of [Sales] with the blank member where the Unknown row was", () => {
    const r = rows('EVALUATE SUMMARIZECOLUMNS(Customer[region], Product[category], "Sales", [Sales]) ORDER BY Customer[region], Product[category]');
    const grid: Record<string, Record<string, number>> = {};
    for (const x of r) (grid[(x.region as string) ?? "(Blank)"] ??= {})[x.category as string] = x.Sales as number;
    expect(grid).toEqual({
      "(Blank)": { Furniture: 75 },
      Asia: { Furniture: 150, Technology: 1350 },
      East: { "Office Supplies": 100, Furniture: 320, Technology: 3480 },
      Europe: { "Office Supplies": 200 },
      West: { Furniture: 540, Technology: 100 },
    });
    const total = r.reduce((a, x) => a + (x.Sales as number), 0);
    near(total, 6315, MONEY);
  });
  ok("P07.S901", "GOLD-05: the same matrix by quantity, with row and column totals from the model", () => {
    const withQty = new SemanticModel({ ...m.def, measures: [...(m.def.measures ?? []), { name: "Qty", expression: "SUM(Orders[qty])" }] });
    const grand = withQty.scalar("[Qty]");
    expect(grand).toBe(101);
    const byRegion = Object.fromEntries(withQty.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], "q", [Qty])')[0].objects().map((x) => [x.region ?? "(Blank)", x.q]));
    expect(byRegion).toEqual({ Asia: 12, East: 27, Europe: 50, West: 9, "(Blank)": 3 });
    const byCategory = Object.fromEntries(withQty.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "q", [Qty])')[0].objects().map((x) => [x.category, x.q]));
    expect(byCategory).toEqual({ Furniture: 12, "Office Supplies": 70, Technology: 19 });
  });
  ok("P07.S070", "GOLD-06: [Target] and [Attainment] by region and quarter (East Q1: 3530 / 3000 = 117.67%)", () => {
    const r = rows('EVALUATE SUMMARIZECOLUMNS(Region[region], Quarters[Year-Quarter], "Sales", [Sales], "Target", [Target], "Attainment", [Attainment]) ORDER BY Quarters[Year-Quarter], Region[region]');
    const cell = (reg: string, q: string) => r.find((x) => x.region === reg && x["Year-Quarter"] === q)!;
    expect(cell("East", "2024-Q1")).toMatchObject({ Sales: 3530, Target: 3000 });
    near(cell("East", "2024-Q1").Attainment, 3530 / 3000, RATIO);
    near(cell("West", "2024-Q1").Attainment, 0.9, RATIO);
    near(cell("Asia", "2024-Q1").Attainment, 200 / 1500, RATIO);
    near(cell("Europe", "2024-Q1").Attainment, 200 / 300, RATIO);
    near(cell("East", "2024-Q2").Attainment, 0.185, RATIO);
    near(cell("West", "2024-Q2").Attainment, 100 / 300, RATIO);
    near(cell("Asia", "2024-Q2").Attainment, 1.3, RATIO);
    near(cell("Europe", "2024-Q2").Attainment ?? 0, 0, RATIO);
    // Total target 8900; the Unknown/blank region (75) has no target and stays in the actuals.
    near(m.scalar("[Target]"), 8900, MONEY);
    near(m.scalar("[Sales]"), 6315, MONEY);
  });
  ok("P07.S012", "A fact at a coarser grain (targets by quarter): by month the target is not repeated when the measure checks the level", async () => {
    const grain = new SemanticModel({ ...m.def, measures: [...(m.def.measures ?? []), { name: "Target (quarter grain)", expression: "IF(ISINSCOPE('Date'[Year-Month]) || ISINSCOPE('Date'[Date]), BLANK(), [Target])" }] });
    const byMonth = grain.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "t", [Target (quarter grain)], "s", [Sales]) ORDER BY \'Date\'[Year-Month]')[0].objects();
    expect(byMonth.every((x) => x.t === null)).toBe(true);
    expect(byMonth.map((x) => x["Year-Month"])).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    const byQuarter = grain.query('EVALUATE SUMMARIZECOLUMNS(Quarters[Year-Quarter], "t", [Target (quarter grain)]) ORDER BY Quarters[Year-Quarter]')[0].objects();
    expect(byQuarter.map((x) => x.t)).toEqual([5400, 3500]);
  });
  ok("P07.S902", "GOLD-17: YTD, QTD and fiscal YTD by month (non-cancelled)", () => {
    const r: Record<string, Record<string, Cell>> = Object.fromEntries(rows('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], FILTER(ALL(\'Date\'[Year-Month]), \'Date\'[Year-Month] >= "2024-01" && \'Date\'[Year-Month] <= "2024-06"), "s", [Sales (excl. cancelled)], "ytd", [Sales YTD], "qtd", [Sales QTD], "fytd", [Sales FYTD]) ORDER BY \'Date\'[Year-Month]').map((x) => [x["Year-Month"], x]));
    expect(Object.keys(r)).toEqual(["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    expect(Object.values(r).map((x) => x.s)).toEqual([1740, 250, 2280, 250, 1225, 370]);
    expect(Object.values(r).map((x) => x.ytd)).toEqual([1740, 1990, 4270, 4520, 5745, 6115]);
    expect(Object.values(r).map((x) => x.qtd)).toEqual([1740, 1990, 4270, 250, 1475, 1845]);
    // Fiscal year from April: April 250, May 1475, June 1845; the first quarter of the calendar year belongs to the fiscal year before.
    expect(r["2024-04"].fytd).toBe(250);
    expect(r["2024-05"].fytd).toBe(1475);
    expect(r["2024-06"].fytd).toBe(1845);
  });
  ok("P07.S903", "GOLD-17: MTD on 2024-05-20 is 1150, previous quarter of Q2 is 4270, same period last year and previous month", () => {
    expect(m.scalar("CALCULATE([Sales MTD], 'Date'[Date] = DATE(2024, 5, 20))")).toBe(1150);
    expect(m.scalar("CALCULATE([Sales PQ], 'Date'[Year-Quarter] = \"2024-Q2\")")).toBe(4270);
    expect(m.scalar("CALCULATE([Sales PM], 'Date'[Year-Month] = \"2024-05\")")).toBe(250);
    // No data a year earlier.
    expect(m.scalar("CALCULATE([Sales PY], 'Date'[Year-Month] = \"2024-05\")")).toBeNull();
  });
});

// ---- the pieces below build their own small models -------------------------------------------------------------------------------------------------------------------------

const asRecord = (r: { objects(): Record<string, Cell>[] }, key: string, value: string): Record<string, Cell> => Object.fromEntries(r.objects().map((x) => [String(x[key] ?? "(Blank)"), x[value]]));

describe("P07 Stage A — more structure", () => {
  ok("P07.S007", "Many-to-many through a bridge table: each group sees its customers, and the grand total does not count anyone twice", () => {
    const bridge = tableFromRows("CustomerGroupBridge", [
      { cust_id: "C001", group_id: "A" }, { cust_id: "C001", group_id: "B" }, { cust_id: "C002", group_id: "A" }, { cust_id: "C003", group_id: "B" }, { cust_id: "C004", group_id: "A" },
    ]);
    const groups = tableFromRows("CustomerGroup", [{ group_id: "A", group_name: "Strategic" }, { group_id: "B", group_name: "Growth" }]);
    const def = {
      ...m.def,
      tables: [...m.def.tables, bridge, groups],
      relationships: [
        ...m.def.relationships,
        { many: { table: "CustomerGroupBridge", column: "group_id" }, one: { table: "CustomerGroup", column: "group_id" } },
        { many: { table: "CustomerGroupBridge", column: "cust_id" }, one: { table: "Customer", column: "cust_id" }, crossFilter: "both" as const },
      ],
    };
    const bm = new SemanticModel(def, { today: 45473 });
    const byGroup = asRecord(bm.query('EVALUATE SUMMARIZECOLUMNS(CustomerGroup[group_name], "s", [Sales])')[0], "group_name", "s");
    // Strategic = C001 + C002 + C004 = 1520 + 640 + 2380; Growth = C001 + C003 = 1520 + 1350.
    expect(byGroup).toEqual({ Strategic: 4540, Growth: 2870 });
    // C001 is in both groups, so the groups add up to more than the total; the total itself is still 6315.
    near(bm.scalar("[Sales]"), 6315, MONEY);
    expect(Number(byGroup.Strategic) + Number(byGroup.Growth)).toBeGreaterThan(6315);
  });
  outOfScope("P07.S008", "Limited (weak) relationships across source groups (composite models)", "a model has one source and every table is an import held in the browser, so there are no source groups for a limited (weak) relationship to cross");
  ok("P07.S009", "Auto-detect relationships by name: cust_id, prod_id and store_id are found between the tables", async () => {
    const { findNameMatchCandidates } = await import("../../lib/dataHub/erd/detectRelations");
    const tables = [...m.model.tables.values()].filter((x) => x.def !== null).map((x) => ({ datasetId: x.name, datasetName: x.name, columns: x.cols.map((c) => c.name) }));
    const found = findNameMatchCandidates(tables).map((c) => `${c.colA}`);
    for (const key of ["cust_id", "prod_id", "store_id", "order_id"]) expect(found, key).toContain(key);
  });
  ok("P07.S011", "Snowflake: Product -> SubCategory -> Category gives the same totals as the flattened product table", () => {
    const sub = tableFromRows("SubCategory", [...new Set(["Computers|Technology", "Chairs|Furniture", "Lighting|Furniture", "Accessories|Technology", "Paper|Office Supplies", "Desks|Furniture"])].map((s) => ({ sub_category: s.split("|")[0], category_name: s.split("|")[1] })));
    const cat = tableFromRows("Category", [{ category_name: "Technology" }, { category_name: "Furniture" }, { category_name: "Office Supplies" }]);
    const def = {
      ...m.def,
      tables: [...m.def.tables, sub, cat],
      relationships: [
        ...m.def.relationships,
        { many: { table: "Product", column: "sub_category" }, one: { table: "SubCategory", column: "sub_category" } },
        { many: { table: "SubCategory", column: "category_name" }, one: { table: "Category", column: "category_name" } },
      ],
    };
    const sm = new SemanticModel(def, { today: 45473 });
    const flat = asRecord(sm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "s", [Sales])')[0], "category", "s");
    const snow = asRecord(sm.query('EVALUATE SUMMARIZECOLUMNS(Category[category_name], "s", [Sales])')[0], "category_name", "s");
    expect(snow).toEqual(flat);
    expect(flat).toEqual({ Furniture: 1085, "Office Supplies": 300, Technology: 4930 });
    // Two levels up from the fact: a filter on the sub-category table reaches orders.
    expect(sm.scalar("CALCULATE([Sales], SubCategory[sub_category] = \"Chairs\")")).toBe(960); // the office chair: 540 + 150 + 270
  });
  ok("P07.S013", "Semi-additive stock: summed across stores, the last value across time (quarter = stock on its last day)", () => {
    const inv = tableFromRows("Inventory", [
      ...["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31", "2024-06-30"].flatMap((d, i) => [
        { date: d, store_id: "S1", stock: 100 - i * 10 },
        { date: d, store_id: "S2", stock: 50 - i * 5 },
      ]),
    ], { dates: ["date"] });
    const def = {
      ...m.def,
      tables: [...m.def.tables, inv],
      relationships: [
        ...m.def.relationships,
        { many: { table: "Inventory", column: "date" }, one: { table: "Date", column: "Date" } },
        { many: { table: "Inventory", column: "store_id" }, one: { table: "Store", column: "store_id" } },
      ],
      measures: [
        ...(m.def.measures ?? []),
        { name: "Stock (summed)", expression: "SUM(Inventory[stock])" },
        { name: "Closing stock", expression: "CLOSINGBALANCEQUARTER(SUM(Inventory[stock]), 'Date'[Date])" },
        { name: "Closing stock (last snapshot)", expression: "CALCULATE(SUM(Inventory[stock]), LASTNONBLANK('Date'[Date], CALCULATE(COUNTROWS(Inventory))))" },
        { name: "Opening stock", expression: "OPENINGBALANCEQUARTER(SUM(Inventory[stock]), 'Date'[Date])" },
        { name: "Average stock", expression: "AVERAGEX(VALUES('Date'[Year-Month]), CALCULATE(SUM(Inventory[stock])))" },
      ],
    };
    const sm = new SemanticModel(def, { today: 45473 });
    const q = Object.fromEntries(sm.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Quarter], FILTER(ALL(\'Date\'[Year-Quarter]), \'Date\'[Year-Quarter] = "2024-Q1" || \'Date\'[Year-Quarter] = "2024-Q2"), "sum", [Stock (summed)], "close", [Closing stock], "last", [Closing stock (last snapshot)], "open", [Opening stock]) ORDER BY \'Date\'[Year-Quarter]')[0].objects().map((x) => [x["Year-Quarter"], x]));
    // Q1: January + February + March, both stores: (100+50)+(90+45)+(80+40) = 405. The closing stock is March: 120.
    expect(q["2024-Q1"].sum).toBe(405);
    expect(q["2024-Q1"].close).toBe(120);
    expect(q["2024-Q1"].last).toBe(120);
    expect(q["2024-Q2"].close).toBe(75);
    // Opening stock of Q2 is the stock on the day before it started: 31 March.
    expect(q["2024-Q2"].open).toBe(120);
    // Across stores it adds up; one store at the end of Q1 is 80.
    expect(sm.scalar("CALCULATE([Closing stock], Store[store_id] = \"S1\", 'Date'[Year-Quarter] = \"2024-Q1\")")).toBe(80);
  });
  ok("P07.S014", "Degenerate and junk dimensions: order_id groups on the fact table, ship mode x status is a table of its own", () => {
    const perOrder = m.query('EVALUATE SUMMARIZECOLUMNS(Orders[order_id], "s", [Sales])')[0].rows;
    expect(perOrder).toHaveLength(12);
    const junk = m.table("SUMMARIZE(Orders, Orders[ship_mode], Orders[status])").objects();
    expect(junk.map((r) => `${r.ship_mode}/${r.status}`).sort()).toEqual(["Express/Delivered", "Standard/Cancelled", "Standard/Delivered", "Standard/Returned"]);
  });
  outOfScope("P07.S015", "Data model in Excel (Power Pivot): the same model used from PivotTables and CUBE functions", "belongs to another product's own application, language or file model, which this tool does not embed");
});

describe("P07 Stage B — date table made by the tool", () => {
  ok("P07.S020", "Generate date table: 2018-01-01 to 2026-12-31 has 3,287 rows and the model uses it as its Date table", async () => {
    const dt = generateDateTable({ start: "2018-01-01", end: "2026-12-31", fiscalYearStartMonth: 4, holidays: [{ date: "2024-05-27", name: "Memorial Day" }], today: "2024-06-30" });
    expect(dt.rowCount).toBe(3287);
    const gm = await miniModel(engine, t, {}, { dateTable: dt });
    expect(gm.diagnostics).toEqual([]);
    expect(gm.scalar("COUNTROWS('Date')")).toBe(3287);
    // The model made with the generated table gives the same numbers as the one made with DAX.
    expect(gm.scalar("CALCULATE([Sales YTD], 'Date'[Year-Month] = \"2024-06\")")).toBe(6115);
    const fy = gm.query("EVALUATE SELECTCOLUMNS(FILTER('Date', 'Date'[Date] = DATE(2024, 4, 9)), \"fy\", 'Date'[Fiscal Year], \"q\", 'Date'[Fiscal Quarter], \"iso\", 'Date'[ISO Week], \"us\", 'Date'[US Week])")[0].objects()[0];
    expect(fy).toEqual({ fy: "FY2025", q: "Q1", iso: 15, us: 15 });
    const mar3 = gm.query("EVALUATE SELECTCOLUMNS(FILTER('Date', 'Date'[Date] = DATE(2024, 3, 3)), \"iso\", 'Date'[ISO Week], \"us\", 'Date'[US Week], \"wd\", 'Date'[Weekday], \"doy\", 'Date'[Day of Year])")[0].objects()[0];
    expect(mar3).toEqual({ iso: 9, us: 10, wd: "Sunday", doy: 63 });
  });
  ok("P07.S024", "ISO week-years, 53-week years and a 4-5-4 retail calendar (FY2023 has 53 weeks)", () => {
    const dt = generateDateTable({ start: "2020-12-01", end: "2025-02-28", retail: { pattern: "4-5-4", yearEnd: { month: 1, weekday: 6, mode: "nearest" } } });
    const at = (d: string, col: string): Cell => {
      const i = (dt.columns.find((c) => c.name === "Date")!.values as number[]).indexOf(Math.floor(parseDate(d) as number));
      return dt.columns.find((c) => c.name === col)!.values[i];
    };
    // ISO 8601: 31 Dec 2020 and 3 Jan 2021 are in week 53 of 2020; 30 Dec 2024 is in week 1 of 2025.
    expect([at("2020-12-31", "ISO Year"), at("2020-12-31", "ISO Week")]).toEqual([2020, 53]);
    expect([at("2021-01-03", "ISO Year"), at("2021-01-03", "ISO Week")]).toEqual([2020, 53]);
    expect([at("2024-12-30", "ISO Year"), at("2024-12-30", "ISO Week")]).toEqual([2025, 1]);
    // The retail year 2022 ends on 28 Jan 2023, 2023 starts 29 Jan 2023 and ends 3 Feb 2024 after 53 weeks.
    expect([at("2023-01-28", "Retail Year"), at("2023-01-29", "Retail Year")]).toEqual([2022, 2023]);
    expect(at("2023-01-29", "Retail Week of Year")).toBe(1);
    expect(at("2023-01-29", "Retail Year Weeks")).toBe(53);
    expect(at("2024-02-03", "Retail Week of Year")).toBe(53);
    expect(at("2024-02-04", "Retail Year")).toBe(2024);
    expect(at("2024-02-04", "Retail Year Weeks")).toBe(52);
    // 4-5-4: period 1 is 4 weeks (29 Jan to 25 Feb), period 2 is 5 weeks (26 Feb to 1 Apr), period 3 is 4 weeks.
    expect([at("2023-02-25", "Retail Period"), at("2023-02-26", "Retail Period"), at("2023-04-01", "Retail Period"), at("2023-04-02", "Retail Period")]).toEqual([1, 2, 2, 3]);
    expect([at("2023-03-04", "Retail Week of Period"), at("2023-03-05", "Retail Week of Period")]).toEqual([1, 2]);
    // The 53rd week is added to the last period.
    expect([at("2024-01-27", "Retail Period"), at("2024-02-03", "Retail Period")]).toEqual([12, 12]);
  });
  ok("P07.S027", "Auto date/time: a hidden date table is made for every date column, so a date column has a Year > Quarter > Month > Day hierarchy at once", () => {
    const am = new SemanticModel(withAutoDateTime({ ...m.def, relationships: m.def.relationships }, { columns: [{ table: "Orders", column: "order_date" }] }), { today: 45473 });
    expect(am.diagnostics).toEqual([]);
    expect(am.scalar("CALCULATE([Sales], LocalDateTable_Orders_order_date[Year] = 2024)")).toBe(6315);
    const byQuarter = asRecord(am.query('EVALUATE SUMMARIZECOLUMNS(LocalDateTable_Orders_order_date[Quarter], "s", [Sales])')[0], "Quarter", "s");
    expect(byQuarter).toEqual({ Q1: 4470, Q2: 1845 });
    expect(am.def.hierarchies?.find((h) => h.table === "LocalDateTable_Orders_order_date")?.levels).toEqual(["Year", "Quarter", "Month", "Day"]);
  });
  ok("P07.S028", "Holiday table and business-day math: NETWORKDAYS of an order and WORKDAY with a holiday (GOLD-42)", async () => {
    const dt = generateDateTable({ start: "2018-01-01", end: "2026-12-31", holidays: [{ date: "2024-05-27", name: "Memorial Day" }] });
    const gm = await miniModel(engine, t, {
      calculatedColumns: [
        ...(await miniDefinition(engine, t, { dateTable: dt })).calculatedColumns!,
        { table: "Orders", name: "Net Workdays", expression: "COUNTROWS(FILTER('Date', 'Date'[Date] >= Orders[order_date] && 'Date'[Date] <= Orders[ship_date] && 'Date'[Is Business Day]))" },
      ],
    }, { dateTable: dt });
    const r = Object.fromEntries(gm.query("EVALUATE SELECTCOLUMNS(Orders, \"id\", Orders[order_id], \"n\", Orders[Net Workdays])")[0].objects().map((x) => [x.id, x.n]));
    expect(r).toMatchObject({ O1001: 1, O1002: 2, O1003: 3, O1004: 2, O1005: 5, O1007: 3, O1008: 3, O1009: 4, O1010: 2, O1011: 3, O1012: 3 });
    // O1006 has no ship date: the count is empty, not zero.
    expect(r.O1006).toBeNull();
    // WORKDAY("2024-05-24", 3, {"2024-05-27"}) = 2024-05-30.
    const third = gm.scalar("MAXX(TOPN(3, FILTER('Date', 'Date'[Date] > DATE(2024, 5, 24) && 'Date'[Is Business Day]), 'Date'[Date], ASC), 'Date'[Date])");
    expect(third).toBe(45442); // 2024-05-30
  });
});

describe("P07 Stage C — hierarchies and attributes", () => {
  const withHierarchies = (): SemanticModel =>
    new SemanticModel({
      ...m.def,
      hierarchies: [
        { table: "Product", name: "Product", levels: ["category", "sub_category", "product_name"] },
        { table: "Customer", name: "Geography", levels: ["region", "country", "city"] },
        { table: "Date", name: "Calendar", levels: ["Year", "Quarter", "Month", "Day"] },
      ],
    }, { today: 45473 });

  ok("P07.S040", "User-defined hierarchy: Category > Sub-category > Product with the sales of every member, drilled from the top", () => {
    const h = withHierarchies();
    const rows = h.hierarchyRows("Product", ["Sales"]);
    const at = (...path: string[]) => rows.find((r) => r.path.length === path.length && r.path.every((p, i) => p === path[i]))!;
    expect(rows.filter((r) => r.level === 1).map((r) => [r.label, r.values.Sales])).toEqual([["Furniture", 1085], ["Office Supplies", 300], ["Technology", 4930]]);
    expect(at("Technology", "Computers").values.Sales).toBe(4630);
    expect(at("Technology", "Computers", "Laptop Pro 14").values.Sales).toBe(4630);
    expect(at("Furniture", "Desks")).toBeUndefined();
    // Depth-first order: a parent is followed by its own children.
    expect(rows.slice(0, 4).map((r) => r.path.join(" > "))).toEqual(["Furniture", "Furniture > Chairs", "Furniture > Chairs > Office Chair", "Furniture > Lighting"]);
    // Date: Year > Quarter > Month in calendar order (month names sorted by month number).
    const cal = h.hierarchyRows("Calendar", ["Sales"], { depth: 3 }).filter((r) => r.path[0] === 2024);
    expect(cal.filter((r) => r.level === 3).map((r) => r.label)).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun"]);
  });
  ok("P07.S041", "Parent-child hierarchy flattened with PATH: path, depth and Level1…Level4 of the employees (GOLD-14)", async () => {
    const levelColumns = [1, 2, 3, 4].map((n) => ({ table: "Employee", name: `Level${n}`, expression: `LOOKUPVALUE(Employee[name], Employee[emp_id], PATHITEM(Employee[Path], ${n}))` }));
    const em = new SemanticModel({ ...m.def, calculatedColumns: [...(m.def.calculatedColumns ?? []), { table: "Employee", name: "Depth", expression: "PATHLENGTH(Employee[Path])" }, ...levelColumns] }, { today: 45473 });
    expect(em.diagnostics).toEqual([]);
    const r = em.query("EVALUATE SELECTCOLUMNS(Employee, \"emp_id\", Employee[emp_id], \"path\", Employee[Path], \"depth\", Employee[Depth], \"l1\", Employee[Level1], \"l2\", Employee[Level2], \"l3\", Employee[Level3], \"l4\", Employee[Level4]) ORDER BY [emp_id]")[0].rows;
    expect(r).toEqual([
      ["E1", "E1", 1, "Grace Hopper", null, null, null],
      ["E2", "E1|E2", 2, "Grace Hopper", "Ken Thompson", null, null],
      ["E3", "E1|E3", 2, "Grace Hopper", "Ada Lovelace", null, null],
      ["E4", "E1|E2|E4", 3, "Grace Hopper", "Ken Thompson", "Linus Torvalds", null],
      ["E5", "E1|E2|E5", 3, "Grace Hopper", "Ken Thompson", "Margaret Hamilton", null],
      ["E6", "E1|E2|E6", 3, "Grace Hopper", "Ken Thompson", "Tim Berners-Lee", null],
      ["E7", "E1|E3|E7", 3, "Grace Hopper", "Ada Lovelace", "Barbara Liskov", null],
      ["E8", "E1|E2|E4|E8", 4, "Grace Hopper", "Ken Thompson", "Linus Torvalds", "Dennis Ritchie"],
    ]);
    expect(em.scalar("MAX(Employee[Depth])")).toBe(4);
  });
  ok("P07.S042", "Ragged hierarchy: E7 (depth 3) has no blank fourth level when blank members are hidden", () => {
    const levelColumns = [1, 2, 3, 4].map((n) => ({ table: "Employee", name: `Level${n}`, expression: `LOOKUPVALUE(Employee[name], Employee[emp_id], PATHITEM(Employee[Path], ${n}))` }));
    const em = new SemanticModel({
      ...m.def,
      calculatedColumns: [...(m.def.calculatedColumns ?? []), ...levelColumns],
      measures: [...(m.def.measures ?? []), { name: "People", expression: "COUNTROWS(Employee)" }],
      hierarchies: [{ table: "Employee", name: "Org", levels: ["Level1", "Level2", "Level3", "Level4"] }],
    }, { today: 45473 });
    const shown = em.hierarchyRows("Org", ["People"], { hideBlank: true });
    expect(shown.some((r) => r.path.some((p) => p === null))).toBe(false);
    expect(shown.filter((r) => r.level === 4).map((r) => r.label)).toEqual(["Dennis Ritchie"]);
    const raw = em.hierarchyRows("Org", ["People"]);
    expect(raw.some((r) => r.level === 4 && r.label === null)).toBe(true);
  });
  ok("P07.S043", "Unbalanced hierarchy roll-up with a manager's own value: what E2's team sells (regions of E4, E5, E6 and E8)", () => {
    const rolled = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        {
          name: "Team Sales",
          expression:
            'VAR team = FILTER(ALL(Employee), PATHCONTAINS(Employee[Path], SELECTEDVALUE(Employee[emp_id]))) ' +
            "VAR regions = SELECTCOLUMNS(FILTER(team, NOT ISBLANK(Employee[region_responsibility])), \"region\", Employee[region_responsibility]) " +
            "RETURN CALCULATE([Sales], TREATAS(regions, Region[region]))",
        },
      ],
    }, { today: 45473 });
    const r = Object.fromEntries(rolled.query('EVALUATE SUMMARIZECOLUMNS(Employee[emp_id], "t", [Team Sales]) ORDER BY Employee[emp_id]')[0].rows.map((x) => [x[0], x[1]]));
    // E2's team is E2, E4, E5, E6 and E8: East, West and Asia (the East rep and manager are one region, counted once).
    expect(r.E2).toBe(3900 + 640 + 1500);
    expect(r.E1).toBe(6040);
    expect(r.E4).toBe(3900);
    expect(r.E8).toBe(3900);
    expect(r.E3).toBeUndefined(); // nothing to show for E3: a blank row is not listed
  });
  ok("P07.S044", "Drill down and up a hierarchy in a visual: the same rows read level by level", () => {
    const h = withHierarchies();
    const level1 = h.hierarchyRows("Geography", ["Sales"], { depth: 1 });
    const level2 = h.hierarchyRows("Geography", ["Sales"], { depth: 2 }).filter((r) => r.level === 2 && r.path[0] === "East");
    expect(level1.map((r) => r.label)).toEqual([null, "Asia", "East", "Europe", "West"]);
    expect(level2.map((r) => [r.label, r.values.Sales])).toEqual([["USA", 3900]]);
  });
  ok("P07.S046", "Dynamic set: the top 3 customers by sales (C004, C001, C003) as a filter and as a table", () => {
    const top = m.query('EVALUATE TOPN(3, SUMMARIZE(Customer, Customer[cust_id], "s", [Sales]), [s], DESC)')[0].rows;
    expect(top.map((r) => r[0])).toEqual(["C004", "C001", "C003"]);
    expect(m.scalar("CALCULATE([Sales], TOPN(3, ALL(Customer), [Sales], DESC))")).toBe(2380 + 1520 + 1350);
    // A fixed set is a calculated table: its members no longer move when the filters do.
    const fixed = new SemanticModel({ ...m.def, calculatedTables: [...(m.def.calculatedTables ?? []), { name: "Top3", expression: "SELECTCOLUMNS(TOPN(3, ALL(Customer), [Sales], DESC), \"cust_id\", Customer[cust_id])" }] }, { today: 45473 });
    expect(fixed.scalar("CALCULATE([Sales], TREATAS(VALUES(Top3[cust_id]), Customer[cust_id]), Orders[status] = \"Delivered\")")).toBe(1200 + 50 + 270 + 1150 + 200 + 100);
  });
  ok("P07.S047", "Combined sets: union, intersection and except of two sets", () => {
    const big = "FILTER(ALL(Customer[cust_id]), [Sales] >= 1000)";
    const frequent = "FILTER(ALL(Customer[cust_id]), CALCULATE(COUNTROWS(Orders)) >= 2)";
    const ids = (dax: string) => m.table(dax).rows.map((r) => r[0]).sort();
    expect(ids(big)).toEqual(["C001", "C003", "C004"]);
    expect(ids(frequent)).toEqual(["C001", "C002", "C003", "C004"]);
    expect(ids(`UNION(${big}, ${frequent})`)).toEqual(["C001", "C001", "C002", "C003", "C003", "C004", "C004"]);
    expect(ids(`INTERSECT(${big}, ${frequent})`)).toEqual(["C001", "C003", "C004"]);
    expect(ids(`EXCEPT(${frequent}, ${big})`)).toEqual(["C002"]);
  });
  ok("P07.S045", "Groups and bins as model objects: a group column puts the regions into Americas (East, West), Asia-Pacific (Asia) and 'Other' for the rest, and a bin column cuts the list price into bands of 500 (named by its lower edge or by its range) — both are columns of the model's tables that any report slices by, their sales add up to the total, a column that is not there is reported as a sentence without stopping the model, and the documentation lists them", () => {
    const def: ModelDefinition = {
      ...m.def,
      groups: [{ table: "Customer", name: "Region group", column: "region", groups: [{ name: "Americas", members: ["East", "West"] }, { name: "Asia-Pacific", members: ["Asia"] }] }],
      bins: [{ table: "Product", name: "Price band", column: "list_price", size: 500 }, { table: "Product", name: "Price range", column: "list_price", size: 500, label: "range" }],
    };
    const gm = new SemanticModel(def, { today: 45473 });
    expect(gm.diagnostics).toEqual([]);
    // sales by the group are the sums of the sales by region
    const perRegion = byRegion("Sales") as Record<string, number>;
    const grouped = Object.fromEntries(gm.query('EVALUATE SUMMARIZECOLUMNS(Customer[Region group], "v", [Sales])')[0].objects().map((r) => [r["Region group"] ?? "(Blank)", r.v])) as Record<string, number>;
    expect(grouped.Americas).toBe(perRegion.East + perRegion.West);
    expect(grouped["Asia-Pacific"]).toBe(perRegion.Asia);
    const others = Object.entries(perRegion).filter(([region]) => !["East", "West", "Asia"].includes(region)).reduce((s, [, v]) => s + v, 0);
    expect((grouped.Other ?? 0) + (grouped["(Blank)"] ?? 0)).toBe(others);
    expect(Object.values(grouped).reduce((s, v) => s + v, 0)).toBe(Object.values(perRegion).reduce((s, v) => s + v, 0));
    // the bins: the list prices 1200, 450, 150, 25, 20, 5 fall in the bands 1000, 0, 0, 0, 0, 0
    const bands = Object.fromEntries(gm.query("EVALUATE SUMMARIZE(Product, Product[product_name], Product[list_price], Product[Price band], Product[Price range])")[0].objects().map((r) => [r.product_name, [r.list_price, r["Price band"], r["Price range"]]]));
    expect(bands["Laptop Pro 14"]).toEqual([1200, 1000, "1000–1500"]);
    expect(bands["Standing Desk"]).toEqual([450, 0, "0–500"]);
    expect(bands["Desk Lamp"]).toEqual([25, 0, "0–500"]);
    const byBand = Object.fromEntries(gm.query('EVALUATE SUMMARIZECOLUMNS(Product[Price band], "v", [Sales])')[0].objects().map((r) => [String(r["Price band"]), r.v])) as Record<string, number>;
    expect(byBand["1000"]).toBe(m.scalar('CALCULATE([Sales], Product[product_name] = "Laptop Pro 14")'));
    expect(Object.values(byBand).reduce((s, v) => s + v, 0)).toBe(Object.values(perRegion).reduce((s, v) => s + v, 0));
    // a bin that starts elsewhere
    const shifted = new SemanticModel({ ...m.def, bins: [{ table: "Product", name: "Band", column: "list_price", size: 100, start: 50 }] }, { today: 45473 });
    expect(shifted.query("EVALUATE SUMMARIZE(Product, Product[list_price], Product[Band])")[0].objects().find((r) => r.list_price === 150)!.Band).toBe(150);
    expect(shifted.query("EVALUATE SUMMARIZE(Product, Product[list_price], Product[Band])")[0].objects().find((r) => r.list_price === 25)!.Band).toBe(-50);
    // what is wrong is said, and the rest of the model still builds
    const broken = new SemanticModel({ ...m.def, groups: [{ table: "Customer", name: "Bad", column: "nope", groups: [{ name: "x", members: ["y"] }] }], bins: [{ table: "Product", name: "Flat", column: "list_price", size: 0 }] }, { today: 45473 });
    expect(broken.diagnostics.map((d) => d.message)).toEqual(["The group Bad reads Customer[nope], which does not exist.", "The bin Flat needs a size above 0."]);
    expect(broken.scalar("[Sales]")).toBe(m.scalar("[Sales]"));
    // part of the model: the documentation names them, and a measure can use the new column
    expect(modelDocumentation(def)).toMatch(/Groups and bins[\s\S]*Customer\[Region group\]\*\* groups Customer\[region\]: Americas \(East, West\); Asia-Pacific \(Asia\); the rest is Other/);
    expect(modelDocumentation(def)).toMatch(/Product\[Price band\]\*\* cuts Product\[list_price\] into bins of 500/);
    // and it travels with the model as code
    const back = modelFromCode(modelToCode(def));
    expect([back.groups, back.bins]).toEqual([def.groups, def.bins]);
  });
});

describe("P07 Stage D — more measures", () => {
  ok("P07.S069", "[% of Parent] with ISINSCOPE: Laptop Pro 14 in Technology = 4630 / 4930 = 93.91%", () => {
    const pm = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        {
          name: "% of Parent",
          expression:
            "VAR parent = IF(ISINSCOPE(Product[product_name]), CALCULATE([Sales], ALLEXCEPT(Product, Product[category], Product[sub_category])), IF(ISINSCOPE(Product[sub_category]), CALCULATE([Sales], ALLEXCEPT(Product, Product[category])), CALCULATE([Sales], ALL(Product)))) " +
            "RETURN DIVIDE([Sales], parent)",
        },
      ],
    }, { today: 45473 });
    const r = pm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], Product[sub_category], Product[product_name], "p", [% of Parent])')[0].objects();
    const laptop = r.find((x) => x.product_name === "Laptop Pro 14")!;
    near(laptop.p, 4630 / 4630, RATIO); // alone in its sub-category
    const byCategory = pm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], "p", [% of Parent])')[0].objects();
    near(byCategory.find((x) => x.category === "Technology")!.p, 4930 / 6315, RATIO);
    const bySub = pm.query('EVALUATE SUMMARIZECOLUMNS(Product[category], Product[sub_category], "p", [% of Parent])')[0].objects();
    near(bySub.find((x) => x.sub_category === "Computers")!.p, 4630 / 4930, RATIO);
  });
  ok("P07.S073", "Measure formatting: a format string, and a dynamic format string that picks K or M by size", () => {
    const fm = new SemanticModel({
      ...m.def,
      measures: [
        ...(m.def.measures ?? []),
        { name: "Sales (auto)", expression: "[Sales]", formatExpression: 'IF([Sales] < 1000000, "$#,0.0,K", "$#,0.0,,M")' },
        { name: "Big", expression: "[Sales] * 1000", formatExpression: 'IF([Big] < 1000000, "$#,0.0,K", "$#,0.0,,M")' },
      ],
    }, { today: 45473 });
    expect(fm.formatted("Sales")).toBe("$6,315");
    expect(fm.formatted("Margin %")).toBe("34.28%");
    expect(fm.formatted("Sales (auto)")).toBe("$6.3K");
    expect(fm.formatted("Big")).toBe("$6.3M");
  });
  ok("P07.S074", "Measure folders, descriptions and synonyms are kept with the measure and written to the documentation", () => {
    const dm = new SemanticModel({ ...m.def, measures: [{ name: "Revenue", expression: "[Sales]", displayFolder: "Sales\\Core", description: "Sales after discount", synonyms: ["income", "turnover"], format: "$#,0" }, ...(m.def.measures ?? [])] }, { today: 45473 });
    const doc = modelDocumentation(dm.def);
    expect(doc).toContain("#### Revenue");
    expect(doc).toContain("Sales after discount");
    expect(doc).toContain("also called income, turnover");
    expect(doc).toContain("### Sales\\Core");
  });
  ok("P07.S075", "Implicit measures: a number column dropped on a visual is summed, an id is not, and a model can forbid them", () => {
    expect(m.implicitMeasure("Orders", "qty")).toEqual({ aggregation: "sum", expression: "SUM(Orders[qty])", name: "Sum of qty" });
    expect(m.implicitMeasure("Orders", "order_id")).toBeNull();
    expect(m.implicitMeasure("Store", "sqft")?.expression).toBe("SUM(Store[sqft])");
    const strict = new SemanticModel({ ...m.def, discourageImplicitMeasures: true }, { today: 45473 });
    expect(strict.implicitMeasure("Orders", "qty")).toBeNull();
  });
  ok("P07.S076", "KPI: value against target, the ratio and a status from two thresholds (East at 78% of its target is amber)", () => {
    const km = new SemanticModel({
      ...m.def,
      measures: [...(m.def.measures ?? []), { name: "Sales vs Target", expression: "[Sales]", kpi: { target: "Target", thresholds: [0.75, 0.95] } }],
      roles: [{ name: "East region", tableFilters: [{ table: "Region", expression: 'Region[region] = "East"' }] }],
    }, { today: 45473 });
    const all = km.kpi("Sales vs Target");
    expect(all.status).toBe(-1);
    near(all.ratio, 6315 / 8900, RATIO);
    const east = km.kpi("Sales vs Target", { roles: ["East region"] });
    expect([east.value, east.target]).toEqual([3900, 5000]);
    expect(east.status).toBe(0);
  });
  ok("P07.S077", "Calculated column and measure: a column stored per row adds up to the measure, and row context differs from filter context", () => {
    near(m.scalar("SUM(Orders[Profit Line])"), 2165, MONEY);
    near(m.scalar("[Profit]"), 2165, MONEY);
    // A measure used in a row context is evaluated for that row alone (context transition).
    const perRow = m.query('EVALUATE SELECTCOLUMNS(FILTER(Orders, Orders[order_id] = "O1005"), "id", Orders[order_id], "line", Orders[Profit Line], "m", [Profit])')[0].rows[0];
    expect(perRow[0]).toBe("O1005");
    near(perRow[1], 2280 - 1600, MONEY);
    near(perRow[2], 2280 - 1600, MONEY);
  });
  ok("P07.S078", "Calculated table: TopCustomers = TOPN(3, …) is a table of the model", () => {
    const tm = new SemanticModel({ ...m.def, calculatedTables: [...(m.def.calculatedTables ?? []), { name: "TopCustomers", expression: 'SELECTCOLUMNS(TOPN(3, ALL(Customer), [Sales], DESC), "cust_id", Customer[cust_id], "name", Customer[name])' }] }, { today: 45473 });
    expect(tm.diagnostics).toEqual([]);
    expect(tm.query("EVALUATE TopCustomers ORDER BY [cust_id]")[0].objects()).toEqual([
      { cust_id: "C001", name: "Alice Brown" }, { cust_id: "C003", name: "Chen Wei" }, { cust_id: "C004", name: "Diana Prince" },
    ]);
  });
});

describe("P07 Stage E — advanced model features", () => {
  const timeCalc = {
    name: "Time Calc",
    precedence: 20,
    items: [
      { name: "Current", expression: "SELECTEDMEASURE()", ordinal: 0 },
      { name: "YTD", expression: "CALCULATE(SELECTEDMEASURE(), DATESYTD('Date'[Date]))", ordinal: 1 },
      { name: "QTD", expression: "CALCULATE(SELECTEDMEASURE(), DATESQTD('Date'[Date]))", ordinal: 2 },
      { name: "MTD", expression: "CALCULATE(SELECTEDMEASURE(), DATESMTD('Date'[Date]))", ordinal: 3 },
      { name: "PY", expression: "CALCULATE(SELECTEDMEASURE(), SAMEPERIODLASTYEAR('Date'[Date]))", ordinal: 4 },
      { name: "YoY", expression: "SELECTEDMEASURE() - CALCULATE(SELECTEDMEASURE(), SAMEPERIODLASTYEAR('Date'[Date]))", ordinal: 5 },
      { name: "YoY %", expression: "DIVIDE(SELECTEDMEASURE() - CALCULATE(SELECTEDMEASURE(), SAMEPERIODLASTYEAR('Date'[Date])), CALCULATE(SELECTEDMEASURE(), SAMEPERIODLASTYEAR('Date'[Date])))", formatExpression: '"0.0%"', ordinal: 6 },
      { name: "3M Avg", expression: "DIVIDE(CALCULATE(SELECTEDMEASURE(), DATESINPERIOD('Date'[Date], MAX('Date'[Date]), -3, MONTH)), 3)", ordinal: 7 },
    ],
  };
  const currency = { name: "Currency", precedence: 10, items: [{ name: "USD", expression: "SELECTEDMEASURE()" }, { name: "EUR", expression: "DIVIDE(SELECTEDMEASURE(), 1.08)" }] };
  const groupModel = (): SemanticModel => new SemanticModel({ ...m.def, calculationGroups: [timeCalc, currency] }, { today: 45473 });

  ok("P07.S090", "Calculation group: the YTD item applied to [Sales (excl. cancelled)] at June gives 6115", () => {
    const g = groupModel();
    expect(g.diagnostics).toEqual([]);
    expect(g.scalar("CALCULATE([Sales (excl. cancelled)], 'Time Calc'[Time Calc] = \"YTD\", 'Date'[Year-Month] = \"2024-06\")")).toBe(6115);
    expect(g.scalar("CALCULATE([Sales (excl. cancelled)], 'Time Calc'[Time Calc] = \"QTD\", 'Date'[Year-Month] = \"2024-06\")")).toBe(1845);
    expect(g.scalar("CALCULATE([Sales (excl. cancelled)], 'Time Calc'[Time Calc] = \"3M Avg\", 'Date'[Year-Month] = \"2024-06\")")).toBe(615);
    expect(g.scalar("CALCULATE([Sales (excl. cancelled)], 'Time Calc'[Time Calc] = \"MTD\", 'Date'[Date] = DATE(2024, 5, 20))")).toBe(1150);
    // Any measure takes the item, not only the one the item was tried on.
    expect(g.scalar("CALCULATE([Refunds], 'Time Calc'[Time Calc] = \"YTD\", 'Date'[Year-Month] = \"2024-06\")")).toBe(2320);
    expect(g.scalar("CALCULATE([Sales], 'Time Calc'[Time Calc] = \"YTD\", 'Date'[Year-Month] = \"2024-06\")")).toBe(6315);
    // As a column of a visual: one row per month and item.
    const r = g.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], \'Time Calc\'[Time Calc], FILTER(ALL(\'Date\'[Year-Month]), \'Date\'[Year-Month] = "2024-03" || \'Date\'[Year-Month] = "2024-04"), FILTER(ALL(\'Time Calc\'[Time Calc]), \'Time Calc\'[Time Calc] = "Current" || \'Time Calc\'[Time Calc] = "YTD" || \'Time Calc\'[Time Calc] = "3M Avg"), "v", [Sales (excl. cancelled)]) ORDER BY \'Date\'[Year-Month], \'Time Calc\'[Time Calc]')[0].objects();
    expect(r.map((x) => [x["Year-Month"], x["Time Calc"], x.v])).toEqual([
      ["2024-03", "3M Avg", (1740 + 250 + 2280) / 3], ["2024-03", "Current", 2280], ["2024-03", "YTD", 4270],
      ["2024-04", "3M Avg", (250 + 2280 + 250) / 3], ["2024-04", "Current", 250], ["2024-04", "YTD", 4520],
    ]);
  });
  ok("P07.S090b", "Calculation groups with precedence: the higher one wraps the lower (YTD of the euro amount)", () => {
    const g = groupModel();
    const v = g.scalar("CALCULATE([Sales (excl. cancelled)], 'Time Calc'[Time Calc] = \"YTD\", Currency[Currency] = \"EUR\", 'Date'[Year-Month] = \"2024-06\")");
    near(v, 6115 / 1.08, MONEY);
  });
  ok("P07.S091", "Field parameters: one visual definition, the axis switched between Region, Category and Segment, the measure between Sales, Profit and Qty", () => {
    const fp = new SemanticModel({
      ...m.def,
      measures: [...(m.def.measures ?? []), { name: "Qty", expression: "SUM(Orders[qty])" }],
      fieldParameters: [
        { name: "Axis", items: [{ label: "Region", field: "Customer[region]" }, { label: "Category", field: "Product[category]" }, { label: "Segment", field: "Customer[segment]" }] },
        { name: "Metric", items: [{ label: "Sales", field: "[Sales]" }, { label: "Profit", field: "[Profit]" }, { label: "Qty", field: "[Qty]" }] },
      ],
    }, { today: 45473 });
    const visual = (axis: string, metric: string) => {
      const a = fp.fieldParameter("Axis", [axis]);
      const mm = fp.fieldParameter("Metric", [metric]);
      const [res] = fp.query(`EVALUATE SUMMARIZECOLUMNS(${a.columns[0]}, "v", ${mm.measures[0]})`);
      return res.rows.reduce((sum, r) => sum + (r[1] as number), 0);
    };
    for (const axis of ["Region", "Category", "Segment"]) {
      near(visual(axis, "Sales"), 6315, MONEY);
      near(visual(axis, "Profit"), 2165, MONEY);
      expect(visual(axis, "Qty")).toBe(101);
    }
    expect(() => fp.fieldParameter("Axis", ["Colour"])).toThrow(/no item/);
    // The parameter is also a table of the model, ordered as declared.
    expect(fp.table("Axis").objects().map((r) => r.Axis)).toEqual(["Region", "Category", "Segment"]);
  });
  ok("P07.S092", "What-if parameter: Discount Uplift 0–30% step 5% is a table and a measure the scenario reads", () => {
    const { table, measure } = whatIfParameter({ name: "Discount Uplift", min: 0, max: 0.3, step: 0.05, defaultValue: 0 });
    const wm = new SemanticModel({
      ...m.def,
      calculatedTables: [...(m.def.calculatedTables ?? []), table],
      measures: [...(m.def.measures ?? []), measure, { name: "Sales (scenario)", expression: "SUMX(Orders, Orders[qty] * Orders[unit_price] * (1 - (Orders[discount] + [Discount Uplift Value])))" }],
    }, { today: 45473 });
    expect(wm.diagnostics).toEqual([]);
    expect(wm.table("'Discount Uplift'").rows.map((r) => r[0])).toEqual([0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]);
    near(wm.scalar("[Sales (scenario)]"), 6315, MONEY);
    near(wm.scalar("CALCULATE([Sales (scenario)], 'Discount Uplift'[Discount Uplift] = 0.1)"), 6575 - 260 - 657.5, MONEY);
    near(wm.scalar("CALCULATE([Sales (scenario)], 'Discount Uplift'[Discount Uplift] = 0.3)"), 6575 - 260 - 1972.5, MONEY);
  });
  ok("P07.S093", "Perspectives: the Sales perspective hides the HR tables", () => {
    const pm = new SemanticModel({ ...m.def, perspectives: [{ name: "Sales", tables: ["Orders", "Customer", "Product", "Store", "Date", "Returns", "Region", "Targets", "Quarters"] }] }, { today: 45473 });
    const tables = pm.perspectiveTables("Sales");
    expect(tables).not.toContain("Employee");
    expect(tables).not.toContain("Security");
    expect(tables).toContain("Orders");
    expect(pm.perspectiveTables("Everything")).toHaveLength(m.def.tables.length);
  });
  ok("P07.S094", "Translations: French captions for a measure, a column and a table, with the base name as the fallback", () => {
    const tm = new SemanticModel({ ...m.def, translations: { fr: { Sales: "Ventes", "Customer[region]": "Région", Customer: "Client" } } }, { today: 45473 });
    expect(tm.translate("Sales", "fr")).toBe("Ventes");
    expect(tm.translate("Customer[region]", "fr")).toBe("Région");
    expect(tm.translate("Customer", "fr")).toBe("Client");
    expect(tm.translate("Profit", "fr")).toBe("Profit");
    expect(tm.translate("Customer[segment]", "fr")).toBe("segment");
  });
  ok("P07.S095", "Aggregation tables, user-defined and automatic: a summary of the 20,000 sales lines by date and customer (3,640 rows) answers the questions its columns can — sales by year and region, filtered to 2024, a minimum, a maximum, a count of lines and an average made of a sum and a count — with exactly the numbers the detail table gives, says which table it read, and leaves what it can't answer to the detail table (a question by line, by quantity, a count of different values); of two summaries the smaller that can answer is used; from the questions people asked, the model suggests the summary to build (the one answering most with fewest rows), builds it with the relationships of the detail table and the question is then answered from it", () => {
    const star = buildStar();
    const quantity = (v: SummarizeValue["agg"], column: string): SummarizeValue => ({ name: "v", agg: v, column });
    const request: SummarizeRequest = { groupBy: ["Date[Year]", "Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }], orderBy: [{ column: "Date[Year]" }, { column: "Customer[region]" }] };
    const aggregation: AggregationDef = {
      table: "SalesByDayCustomer",
      detail: "Sales",
      groupBy: [{ column: "date_key", detail: "date_key" }, { column: "cust", detail: "cust" }],
      summaries: [{ column: "amount_sum", summarization: "sum", detail: "amount" }, { column: "amount_min", summarization: "min", detail: "amount" }, { column: "amount_max", summarization: "max", detail: "amount" }, { column: "rows", summarization: "count" }],
    };
    // without the summary: the detail table answers
    const direct = summarize(star.model, request);
    expect(direct.servedBy).toBe("Sales");
    expect(direct.rowsOfTable).toBe(20_000);
    // the summary, built from the detail rows and related to the dimensions the way Sales is
    const built = materializeAggregation(star.def, star.rows, aggregation);
    expect(built.table.rowCount).toBeLessThan(3650 + 1);
    expect(built.relationships).toHaveLength(2);
    const withSummary: ModelDefinition = { ...star.def, tables: [...star.def.tables, built.table], relationships: [...star.def.relationships, ...built.relationships], aggregations: [aggregation] };
    const model = new SemanticModel(withSummary);
    const answered = summarize(model, request);
    expect(answered.servedBy).toBe("SalesByDayCustomer");
    expect(answered.rowsOfTable).toBe(built.table.rowCount);
    expect(answered.rowsOfTable).toBeLessThan(20_000 / 5);
    expect(answered.result.rows).toEqual(direct.result.rows); // the same numbers, row for row
    expect(answered.result.rows.length).toBe(8);
    // checked by hand over the lines
    for (const [year, region, total] of answered.result.rows as [number, string, number][]) expect(total).toBe(sumWhere(star, "amount", (d, r) => d.Year === year && r === region));
    // other questions it can answer
    const same = (r: SummarizeRequest) => {
      const fast = summarize(model, r);
      const slow = summarize(star.model, r);
      expect(fast.result.rows, JSON.stringify(r)).toEqual(slow.result.rows);
      return fast;
    };
    expect(same({ groupBy: ["Date[Year]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }], filters: ["Customer[region] = \"East\""] }).servedBy).toBe("SalesByDayCustomer");
    expect(same({ groupBy: ["Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }], filters: ["Date[Year] = 2024"] }).servedBy).toBe("SalesByDayCustomer");
    expect(same({ groupBy: ["Customer[region]"], values: [quantity("min", "Sales[amount]"), { name: "w", agg: "max", column: "Sales[amount]" }, { name: "Lines", agg: "count", table: "Sales" }] }).servedBy).toBe("SalesByDayCustomer");
    expect(same({ groupBy: ["Customer[region]"], values: [{ name: "Average", agg: "average", column: "Sales[amount]" }] }).servedBy).toBe("SalesByDayCustomer");
    // what it can't answer goes to the detail table, and says why
    const byLine = summarize(model, { groupBy: ["Sales[line]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }] });
    expect(byLine.servedBy).toBe("Sales");
    expect(byLine.reasons[0]).toContain("it is not grouped by line");
    expect(summarize(model, { groupBy: ["Customer[region]"], values: [{ name: "Quantity", agg: "sum", column: "Sales[qty]" }] }).reasons[0]).toContain("Sales[qty] is not summed in it");
    expect(summarize(model, { groupBy: ["Customer[region]"], values: [{ name: "Customers", agg: "distinctcount", column: "Sales[cust]" }] }).servedBy).toBe("Sales");
    expect(summarize(model, { groupBy: ["Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }], filters: ["Sales[qty] > 2"] }).servedBy).toBe("Sales");
    // of two summaries, the smaller that can answer
    const coarse: AggregationDef = { table: "SalesByCustomer", detail: "Sales", groupBy: [{ column: "cust", detail: "cust" }], summaries: [{ column: "amount_sum", summarization: "sum", detail: "amount" }] };
    const second = materializeAggregation(star.def, star.rows, coarse);
    const both = new SemanticModel({ ...withSummary, tables: [...withSummary.tables, second.table], relationships: [...withSummary.relationships, ...second.relationships], aggregations: [aggregation, coarse] });
    expect(summarize(both, { groupBy: ["Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }] }).servedBy).toBe("SalesByCustomer"); // 40 rows against 3,640
    expect(summarize(both, request).servedBy).toBe("SalesByDayCustomer"); // the year needs the dates
    // automatic: from the questions asked, the summary to build
    const asked: SummarizeRequest[] = [request, request, { groupBy: ["Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }] }, { groupBy: ["Customer[region]"], values: [{ name: "Amount", agg: "sum", column: "Sales[amount]" }, { name: "Lines", agg: "count", table: "Sales" }] }, { groupBy: ["Sales[line]"], values: [{ name: "Customers", agg: "distinctcount", column: "Sales[cust]" }] }];
    const suggested = suggestAggregations(star.def, "Sales", asked, star.rows);
    expect(suggested.map((s) => s.def.groupBy.map((g) => g.column))).toEqual([["cust"], ["cust", "date_key"]]); // the question with a count of different values can't be summarised
    expect(suggested[0]).toMatchObject({ answers: 2, rows: 40, detailRows: 20_000 });
    expect(suggested[0].def.summaries.map((s) => s.column).sort()).toEqual(["amount_sum", "row_count"]);
    const auto = materializeAggregation(star.def, star.rows, suggested[0].def);
    const automatic = new SemanticModel({ ...star.def, tables: [...star.def.tables, auto.table], relationships: [...star.def.relationships, ...auto.relationships], aggregations: [suggested[0].def] });
    const viaAuto = summarize(automatic, asked[3]);
    expect(viaAuto.servedBy).toBe(suggested[0].def.table);
    expect(viaAuto.result.rows).toEqual(summarize(star.model, asked[3]).result.rows);
  });
  ok("P07.S096", "Incremental refresh policy on a model table: a table cut by month, kept for 12 months and read again for the last 2, loads all 12 months the first time, then on each refresh asks the source for the last two months only (the older ones stay as they were, so a change made at the source to an old month is not picked up, and one to a recent month is), a new month adds a part and drops the oldest, a part still being filled can be left out, and the rows of the table are the parts in order; a policy that makes no sense is refused", async () => {
    const at = (iso: string) => Date.parse(iso);
    const policy = { grain: "month" as const, keep: 12, refresh: 2 };
    // the window at a moment
    const window = windowAt(policy, at("2024-06-15T10:00:00Z"));
    expect(window.map((p) => p.key)).toEqual(["2023-07", "2023-08", "2023-09", "2023-10", "2023-11", "2023-12", "2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]);
    expect(window[0].from).toBe(at("2023-07-01T00:00:00Z"));
    expect(window[11].to).toBe(at("2024-07-01T00:00:00Z"));
    // a source with a row for every day, whose rows can be changed
    const source = new Map<string, number>();
    const rowsOf = (from: number, to: number) => {
      const out: { day: string; sales: number }[] = [];
      for (let t = from; t < to; t += 86_400_000) out.push({ day: new Date(t).toISOString().slice(0, 10), sales: source.get(new Date(t).toISOString().slice(0, 10)) ?? 1 });
      return out;
    };
    const asked: string[] = [];
    const fetchRange = async (r: { from: number; to: number; key: string }) => {
      asked.push(r.key);
      return rowsOf(r.from, r.to);
    };
    const first = await refreshByPolicy(policy, at("2024-06-15T10:00:00Z"), new Map(), fetchRange);
    expect(asked).toHaveLength(12); // nothing there yet: every part is read
    expect(first.parts.size).toBe(12);
    const total = (parts: ReadonlyMap<string, { sales: number }[]>) => rowsOfParts(parts).reduce((s, r) => s + r.sales, 0);
    const baseline = total(first.parts);
    // the next day: only the last two months are asked for
    asked.length = 0;
    source.set("2023-09-10", 1000); // a change to an old month at the source
    source.set("2024-05-10", 500); // and one to a recent month
    const second = await refreshByPolicy(policy, at("2024-06-16T10:00:00Z"), first.parts, fetchRange);
    expect(asked).toEqual(["2024-05", "2024-06"]);
    expect(second.plan.archive).toHaveLength(10);
    expect(total(second.parts)).toBe(baseline + 499); // the recent change is in, the old one is not
    // the old month is picked up only when it is read again
    asked.length = 0;
    const third = await refreshByPolicy({ ...policy, refresh: 12 }, at("2024-06-16T10:00:00Z"), second.parts, fetchRange);
    expect(asked).toHaveLength(12);
    expect(total(third.parts)).toBe(baseline + 499 + 999);
    // a new month: its part is added, the oldest falls out, and the two latest are read
    asked.length = 0;
    const july = await refreshByPolicy(policy, at("2024-07-02T10:00:00Z"), third.parts, fetchRange);
    expect(asked).toEqual(["2024-06", "2024-07"]);
    expect(july.plan.drop).toEqual(["2023-07"]);
    expect([...july.parts.keys()][0]).toBe("2023-08");
    expect([...july.parts.keys()].at(-1)).toBe("2024-07");
    expect(july.parts.size).toBe(12);
    // a part that is still being filled can be left out
    expect(planRefresh({ ...policy, completeOnly: true }, at("2024-07-02T10:00:00Z"), [...july.parts.keys()]).refresh.map((p) => p.key)).toEqual(["2024-06"]);
    // rows in order, parts by day and by year
    const rows = rowsOfParts(july.parts);
    expect(rows[0].day).toBe("2023-08-01");
    expect(rows.at(-1)!.day).toBe("2024-07-31");
    expect(windowAt({ grain: "day", keep: 3 }, at("2024-03-01T08:00:00Z")).map((p) => p.key)).toEqual(["2024-02-28", "2024-02-29", "2024-03-01"]);
    expect(windowAt({ grain: "year", keep: 2 }, at("2024-03-01T08:00:00Z")).map((p) => p.key)).toEqual(["2023", "2024"]);
    // refused
    expect(refreshPolicyProblem({ table: "Sales", column: "date", grain: "month", keep: 12, refresh: 2 })).toBeNull();
    expect(refreshPolicyProblem({ table: "Sales", column: "date", grain: "month", keep: 2, refresh: 5 })).toMatch(/more parts than the table keeps/);
    expect(refreshPolicyProblem({ table: "Sales", column: "date", grain: "week" as never, keep: 2, refresh: 1 })).toMatch(/days, months or years/);
    expect(refreshPolicyProblem({ table: "Sales", grain: "month", keep: 2, refresh: 1 })).toMatch(/date column/);
  });
  outOfScope("P07.S097", "Hybrid tables (import + DirectQuery partition)", "a table in DLWAY is always an import held in the browser; there is no live-query (DirectQuery) partition to combine with an imported one");
  ok("P07.S098", "Object-level security: a role that hides Cost and Profit cannot read them, even through another measure; [Sales] still works", () => {
    const om = new SemanticModel({ ...m.def, roles: [{ name: "Sales team", tableFilters: [], hidden: ["[Cost]", "[Profit]", "Product[unit_cost]"] }] }, { today: 45473 });
    const session = { roles: ["Sales team"] };
    near(om.scalar("[Sales]", session), 6315, MONEY);
    expect(() => om.scalar("[Profit]", session)).toThrow(/hidden from your role/);
    expect(() => om.scalar("[Margin %]", session)).toThrow(/hidden from your role/);
    expect(() => om.scalar("SUM(Product[unit_cost])", session)).toThrow(/hidden from your role/);
    near(om.scalar("[Profit]"), 2165, MONEY);
  });
  ok("P07.S099", "Row-level security: a static role, a dynamic role by USERPRINCIPALNAME() and the hierarchical role (E2 sees East + West + Asia = 6040, GOLD-14)", () => {
    const sm = new SemanticModel({
      ...m.def,
      roles: [
        { name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] },
        { name: "Regional manager", tableFilters: [{ table: "Region", expression: "Region[region] = LOOKUPVALUE(Security[region], Security[user_email], USERPRINCIPALNAME())" }] },
        { name: "Org chart", tableFilters: [{ table: "Region", expression: "CONTAINS(FILTER(ALL(Employee), PATHCONTAINS(Employee[Path], USERPRINCIPALNAME())), Employee[region_responsibility], Region[region])" }] },
      ],
    }, { today: 45473 });
    expect(sm.scalar("[Sales]", { roles: ["East"] })).toBe(3900);
    // The dynamic role: each manager sees one region, and a user who is not in the table sees nothing.
    expect(sm.scalar("[Sales]", { roles: ["Regional manager"], user: "west.manager@globalmart.test" })).toBe(640);
    expect(sm.scalar("[Sales]", { roles: ["Regional manager"], user: "asia.manager@globalmart.test" })).toBe(1500);
    expect(sm.scalar("[Sales]", { roles: ["Regional manager"], user: "nobody@globalmart.test" })).toBeNull();
    expect(sm.scalar("[Target]", { roles: ["Regional manager"], user: "west.manager@globalmart.test" })).toBe(900);
    // The hierarchy: E1 sees everything with a region, E2 the three regions of the team, E4 and E8 only East, E3 nothing.
    expect(sm.scalar("[Sales]", { roles: ["Org chart"], user: "E1" })).toBe(6040);
    expect(sm.scalar("[Sales]", { roles: ["Org chart"], user: "E2" })).toBe(6040);
    expect(sm.scalar("[Sales]", { roles: ["Org chart"], user: "E4" })).toBe(3900);
    expect(sm.scalar("[Sales]", { roles: ["Org chart"], user: "E8" })).toBe(3900);
    expect(sm.scalar("[Sales]", { roles: ["Org chart"], user: "E3" })).toBeNull();
    // A formula inside the role cannot lift the filter.
    expect(sm.scalar("CALCULATE([Sales], ALL(Region), ALL(Customer))", { roles: ["East"] })).toBe(3900);
    expect(() => sm.scalar("[Sales]", { roles: ["Nope"] })).toThrow(/no role/);
  });
  ok("P07.S100", "Model metadata: descriptions, data categories, summarize-by, hidden flags and key flags are kept and documented", () => {
    const customers = tableFromRows("Place", [{ place_id: 1, city: "Paris", lat: 48.85, lon: 2.35, url: "https://x.test" }]);
    customers.description = "Where things are";
    customers.columns.find((c) => c.name === "city")!.dataCategory = "City";
    customers.columns.find((c) => c.name === "lat")!.dataCategory = "Latitude";
    customers.columns.find((c) => c.name === "lon")!.dataCategory = "Longitude";
    customers.columns.find((c) => c.name === "url")!.dataCategory = "WebUrl";
    customers.columns.find((c) => c.name === "place_id")!.isKey = true;
    customers.columns.find((c) => c.name === "place_id")!.summarizeBy = "none";
    customers.columns.find((c) => c.name === "lon")!.hidden = true;
    const doc = modelDocumentation({ tables: [customers], relationships: [] });
    expect(doc).toContain("Where things are");
    expect(doc).toContain("category City");
    expect(doc).toContain("category Latitude");
    expect(doc).toContain("| place_id | number | key; summarize: none |");
    expect(doc).toContain("| lon | number | hidden; category Longitude |");
  });
  ok("P07.S101", "Linguistic schema for Q&A: the model carries the words its fields go by and the terms of its own — Sales is also “money in”, the region is the “patch” (and the Region group the “turf”), 'domestic' means the customer's country is the USA — so 'money in by patch' is answered with the same figures as Sales by region, 'domestic money in by patch' only for the American customers, and the same questions are not understood by the model without the schema", async () => {
    const { askModel, schemaFromModel } = await import("../../components/studio/dashboard/qa/modelBackend");
    const now = new Date("2024-07-01T00:00:00Z");
    const def: ModelDefinition = {
      ...m.def,
      tables: m.def.tables.map((t) => (t.name === "Customer" ? { ...t, columns: t.columns.map((c) => (c.name === "region" ? { ...c, synonyms: ["patch"] } : c)) } : t)),
      measures: (m.def.measures ?? []).map((x) => (x.name === "Sales" ? { ...x, synonyms: ["money in"] } : x)),
      groups: [{ table: "Customer", name: "Region group", column: "region", groups: [{ name: "Americas", members: ["East", "West"] }], synonyms: ["turf"] }],
      linguistic: { terms: [{ phrase: "domestic", conditions: [{ field: "Customer[country]", op: "in", values: ["USA"] }] }] },
    };
    const linguistic = new SemanticModel(def, { today: 45473 });
    const schema = schemaFromModel(linguistic);
    expect(schema.fields.find((f) => f.id === "Customer[region]")!.synonyms).toEqual(["patch"]);
    expect(schema.fields.find((f) => f.id === "Customer[Region group]")!.synonyms).toEqual(["turf"]);
    expect(schema.fields.find((f) => f.id === "[Sales]")!.synonyms).toEqual(["money in"]);
    expect(schema.terms.map((t) => t.phrase)).toEqual(["domestic"]);
    // the synonyms stand for the fields: the same rows as the question in the model's own names
    const rowsOf = (model: SemanticModel, question: string) => {
      const asked = askModel(question, model, {}, { now });
      expect(asked.parse.ok, question).toBe(true);
      return asked.result!.rows.map((r) => [r.keys[0], r.values[0]]);
    };
    expect(rowsOf(linguistic, "money in by patch")).toEqual(rowsOf(linguistic, "sales by region"));
    expect(rowsOf(linguistic, "money in by patch").length).toBeGreaterThan(2);
    expect(rowsOf(linguistic, "money in by turf")).toEqual(rowsOf(linguistic, "sales by region group"));
    // the term of the model: only the customers of the USA
    const domestic = rowsOf(linguistic, "domestic money in by patch");
    const usa = Object.fromEntries(m.query('EVALUATE SUMMARIZECOLUMNS(Customer[region], FILTER(ALL(Customer[country]), Customer[country] = "USA"), "v", [Sales])')[0].objects().filter((r) => r.v !== null).map((r) => [r.region, r.v]));
    expect(Object.fromEntries(domestic)).toEqual(usa);
    expect(Object.keys(usa).sort()).toEqual(["East", "West"]);
    // without the schema the words are not known
    for (const question of ["money in by patch", "domestic money in by patch"]) expect(askModel(question, m, {}, { now }).parse.ok, question).toBe(false);
    // the schema is part of the model as code
    expect(modelFromCode(modelToCode(def)).linguistic).toEqual(def.linguistic);
  });
  outOfScope("P07.S102", "Shared/published semantic model with thin reports", "needs a server or a hosted service of the tool's own (accounts, permissions, storage, an API or scheduled delivery) that a single-user browser app does not run");
  ok("P07.S103", "Model as code: canonical JSON that reads back to the same model, and a TMDL-style listing for review", () => {
    const code = modelToCode(m.def);
    const back = modelFromCode(code);
    expect(back.tables.map((x) => x.name)).toEqual(m.def.tables.map((x) => x.name));
    expect(back.relationships).toEqual(m.def.relationships);
    expect(back.measures).toEqual(m.def.measures);
    // Writing it again gives the same text, so a change to one measure is a one-line diff.
    expect(modelToCode(back)).toBe(code);
    expect(code).not.toContain("O1001");
    const edited = modelToCode({ ...m.def, measures: m.def.measures!.map((x) => (x.name === "Profit" ? { ...x, expression: "[Sales] - [Cost] - 1" } : x)) });
    const diff = code.split("\n").filter((line, i) => line !== edited.split("\n")[i]);
    expect(diff).toHaveLength(1);
    const tmdl = modelToTmdl(m.def);
    expect(tmdl).toContain("table Orders");
    expect(tmdl).toContain("measure Profit = [Sales] - [Cost]");
    expect(tmdl).toContain("relationship orders-shipdate");
    expect(tmdl).toContain("isActive: false");
  }, { level: "L1" });
  ok("P07.S104", "Model documentation export: every measure with its DAX, the relationships and the roles, as Markdown", () => {
    const doc = modelDocumentation({ ...m.def, roles: [{ name: "East", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }] });
    expect(doc).toContain("## Relationships");
    expect(doc).toContain("| Orders[ship_date] | Date[Date] | many-to-one | single | no |");
    expect(doc).toContain("#### Gross Sales");
    expect(doc).toContain("SUMX(Orders, Orders[qty] * Orders[unit_price])");
    expect(doc).toContain("### East");
  });
  ok("P07.S105", "Best-practice analyzer: foreign keys not hidden, measures without a description, a two-way relationship, a column that aggregates", () => {
    const findings = analyzeModel(m.def);
    const rules = new Set(findings.map((f) => f.rule));
    expect(rules.has("hide-foreign-keys")).toBe(true);
    expect(rules.has("measure-description")).toBe(true);
    expect(rules.has("measure-format")).toBe(true);
    expect(rules.has("avoid-bidirectional")).toBe(false);
    expect(rules.has("unused-inactive-relationship")).toBe(false);
    const risky = analyzeModel({
      ...m.def,
      relationships: m.def.relationships.map((r) => (r.id === "orders-product" ? { ...r, crossFilter: "both" as const } : r)),
      measures: [...(m.def.measures ?? []), { name: "Ratio", expression: "[Sales] / [Orders]" }],
      calculatedColumns: [...(m.def.calculatedColumns ?? []), { table: "Customer", name: "Total", expression: "SUM(Orders[qty])" }],
    });
    const r2 = new Set(risky.map((f) => f.rule));
    expect(r2.has("avoid-bidirectional")).toBe(true);
    expect(r2.has("use-divide")).toBe(true);
    expect(r2.has("calculated-column-aggregates")).toBe(true);
    expect(analyzeModel({ ...m.def, relationships: m.def.relationships.filter((r) => r.id !== "orders-date") }).some((f) => f.rule === "mark-date-table")).toBe(false);
  });
  ok("P07.S106", "Associative selection states: selecting Asia leaves the products Asia bought possible and greys out the rest", () => {
    const states = associativeStates(m.model, [{ table: "Customer", column: "region", values: ["Asia"] }], { table: "Product", column: "product_name" });
    const byState = (s: string) => states.filter((x) => x.state === s).map((x) => x.value).sort();
    expect(byState("possible")).toEqual(["Laptop Pro 14", "Office Chair", "Wireless Mouse"]);
    expect(byState("excluded")).toEqual(["Desk Lamp", "Notebook A5 Pack", "Standing Desk"]);
    const own = associativeStates(m.model, [{ table: "Customer", column: "region", values: ["Asia"] }], { table: "Customer", column: "region" });
    expect(own.find((x) => x.value === "Asia")!.state).toBe("selected");
    expect(own.find((x) => x.value === "East")!.state).toBe("alternative"); // a value of the same field that another click could have chosen
  });
  ok("P07.S107", "Default aggregation: numeric ids and keys are not summed ('Don't summarize')", () => {
    const dim = tableFromRows("Codes", [{ code_id: 1, amount: 10 }, { code_id: 2, amount: 20 }]);
    dim.columns.find((c) => c.name === "code_id")!.summarizeBy = "none";
    const cm = new SemanticModel({ tables: [dim], relationships: [] });
    expect(cm.implicitMeasure("Codes", "code_id")).toBeNull();
    expect(cm.implicitMeasure("Codes", "amount")?.aggregation).toBe("sum");
    const key = tableFromRows("Keys", [{ store_key: 1, units: 3 }]);
    expect(new SemanticModel({ tables: [key], relationships: [] }).implicitMeasure("Keys", "store_key")).toBeNull();
  });
  ok("P07.S108", "Explores, the curated join paths of a model: 'Orders by order date' (Orders with Customer, Product and the Date table joined by the order date) and 'Shipments by ship date' (the same Orders and Date joined by the ship date) are two models over the same data — the months of sales in the second are the months the orders left, equal to the main model's USERELATIONSHIP figures — a question asked in an explore can only touch its tables, an explore that leaves out a table a security role filters is refused, and one that names a join that is not there is reported", async () => {
    const { exploreProblems, exploreDefinition, exploreOf } = await import("../../lib/model/explores");
    const { askModel } = await import("../../components/studio/dashboard/qa/modelBackend");
    const def: ModelDefinition = {
      ...m.def,
      explores: [
        { name: "Orders by order date", base: "Orders", joins: [{ table: "Customer", relationship: "orders-customer" }, { table: "Product", relationship: "orders-product" }, { table: "Date", relationship: "orders-date" }] },
        { name: "Shipments by ship date", base: "Orders", joins: [{ table: "Date", relationship: "orders-shipdate" }] },
      ],
    };
    const model = new SemanticModel(def, { today: 45473 });
    expect(def.explores!.flatMap((e) => exploreProblems(def, e))).toEqual([]);
    const placed = exploreOf(model, "Orders by order date");
    const shipped = exploreOf(model, "Shipments by ship date");
    // the tables of an explore are the ones it names; the others are not there
    expect([...placed.model.tables.values()].map((t) => t.name).sort()).toEqual(["Customer", "Date", "Orders", "Product"]);
    expect([...shipped.model.tables.values()].map((t) => t.name).sort()).toEqual(["Date", "Orders"]);
    expect(placed.diagnostics).toEqual([]);
    expect(shipped.diagnostics).toEqual([]);
    // the measures that can be worked out from the tables are kept
    expect(placed.def.measures!.map((x) => x.name)).toContain("Sales");
    expect(shipped.def.measures!.map((x) => x.name)).not.toContain("Customer count");
    // two paths from the same table to the same table: the order date in one explore, the ship date in the other
    const byMonth = (sm: SemanticModel) => Object.fromEntries(sm.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "s", [Sales])')[0].objects().filter((r) => r.s !== null).map((r) => [r["Year-Month"], r.s])) as Record<string, number>;
    const viaShip = Object.fromEntries(model.query('EVALUATE SUMMARIZECOLUMNS(\'Date\'[Year-Month], "s", CALCULATE([Sales], USERELATIONSHIP(Orders[ship_date], \'Date\'[Date])))')[0].objects().filter((r) => r.s !== null).map((r) => [r["Year-Month"], r.s]));
    expect(byMonth(shipped)).toEqual(viaShip);
    expect(byMonth(placed)).toEqual(byMonth(model));
    expect(byMonth(shipped)).not.toEqual(byMonth(placed));
    // asked in words, in the explore
    const asked = askModel("sales by month", model, {}, { now: new Date("2024-07-01T00:00:00Z"), explore: "Shipments by ship date" });
    expect(asked.parse.ok).toBe(true);
    const outside = askModel("sales by region", model, {}, { now: new Date("2024-07-01T00:00:00Z"), explore: "Shipments by ship date" }).parse;
    expect(outside.ok && outside.query.unresolved).toEqual(["region"]);
    const inside = askModel("sales by region", model, {}, { now: new Date("2024-07-01T00:00:00Z") }).parse;
    expect(inside.ok && inside.query.unresolved).toEqual([]);
    // what an explore leaves out cannot be asked: Customer is not in the shipments
    expect(() => shipped.scalar("COUNTROWS(Customer)")).toThrow();
    // an explore cannot take a security filter away: the role filters Customer, which the shipments leave out
    const secured: ModelDefinition = { ...def, roles: [{ name: "East only", tableFilters: [{ table: "Customer", expression: 'Customer[region] = "East"' }] }] };
    expect(exploreProblems(secured, secured.explores![1])).toEqual(["The role East only filters Customer, which the explore Shipments by ship date leaves out, so the explore could show what the role must not see."]);
    expect(() => exploreDefinition(secured, "Shipments by ship date")).toThrow(/East only filters Customer/);
    expect(exploreProblems(secured, secured.explores![0])).toEqual([]);
    // what is wrong with a definition is said
    const broken = { name: "Broken", base: "Orders", joins: [{ table: "Customer", relationship: "orders-product" }, { table: "Nowhere" }, { table: "Date", relationship: "no-such" }] };
    expect(exploreProblems(def, broken)).toEqual([
      "The relationship orders-product does not join Customer.",
      "The explore Broken joins Nowhere, which is not a table of the model.",
      "The explore Broken joins Date by the relationship no-such, which the model does not have.",
    ]);
    expect(exploreProblems(def, { name: "Lost", base: "Orders", joins: [{ table: "Region" }] })).toEqual(["Region is not joined to anything else in the explore Lost."]);
    expect(exploreProblems(def, { name: "Ghost", base: "Ghost", joins: [] })).toEqual(["The explore Ghost is about Ghost, which is not a table of the model."]);
    expect(() => exploreOf(model, "Nothing")).toThrow("The model has no explore called Nothing.");
    // part of the model as code
    expect(modelFromCode(modelToCode(def)).explores).toEqual(def.explores);
  });
});

describe("P07 — the tools that make the model's tables (Transform window)", () => {
  ok("P07.S041", "Flatten Hierarchy turns employees and manager ids into path, depth and Level1…Level4 (GOLD-14)", async () => {
    const employees = await frameOf(engine, t.employees);
    const out = (await runOnFrame(employees, [step("flatten-hierarchy", { idColumn: ["emp_id"], parentColumn: ["manager_id"], labelColumn: ["name"] })])).df;
    expectTable(out, ["emp_id", "path", "depth", "Level1", "Level2", "Level3", "Level4", "is_leaf"], [
      ["E1", "E1", 1, "Grace Hopper", null, null, null, false],
      ["E2", "E1|E2", 2, "Grace Hopper", "Ken Thompson", null, null, false],
      ["E3", "E1|E3", 2, "Grace Hopper", "Ada Lovelace", null, null, false],
      ["E4", "E1|E2|E4", 3, "Grace Hopper", "Ken Thompson", "Linus Torvalds", null, false],
      ["E5", "E1|E2|E5", 3, "Grace Hopper", "Ken Thompson", "Margaret Hamilton", null, true],
      ["E6", "E1|E2|E6", 3, "Grace Hopper", "Ken Thompson", "Tim Berners-Lee", null, true],
      ["E7", "E1|E3|E7", 3, "Grace Hopper", "Ada Lovelace", "Barbara Liskov", null, true],
      ["E8", "E1|E2|E4|E8", 4, "Grace Hopper", "Ken Thompson", "Linus Torvalds", "Dennis Ritchie", true],
    ]);
    expect(Math.max(...(values(out, "depth") as number[]))).toBe(4);
    // A parent that is not in the table is told about, and the row becomes a root.
    const loose = await runOnFrame({ rowCount: 2, columns: [{ name: "id", type: "string", values: ["a", "b"] }, { name: "up", type: "string", values: [null, "zzz"] }] }, [step("flatten-hierarchy", { idColumn: ["id"], parentColumn: ["up"] })]);
    expect(loose.log.join("\n")).toMatch(/not in the table/);
    // A loop is an error.
    await expect(runOnFrame({ rowCount: 2, columns: [{ name: "id", type: "string", values: ["a", "b"] }, { name: "up", type: "string", values: ["b", "a"] }] }, [step("flatten-hierarchy", { idColumn: ["id"], parentColumn: ["up"] })])).rejects.toThrow(/loops/);
  });
  ok("P07.S020", "Generate Date Table makes the Date table in Transform: 3,287 days, the attributes of GOLD-42 and the fiscal year of GOLD-43", async () => {
    const out = (await runOnFrame({ rowCount: 0, columns: [] }, [step("generate-date-table", { startDate: "2018-01-01", endDate: "2026-12-31", fiscalStartMonth: "4", fiscalNaming: "end", holidays: "2024-05-27 Memorial Day" })])).df;
    expect(out.rowCount).toBe(3287);
    const row = (d: string) => {
      const i = (values(out, "Date") as string[]).indexOf(d);
      return Object.fromEntries(out.columns.map((c) => [c.name, c.values[i]]));
    };
    expect(row("2024-03-03")).toMatchObject({ Weekday: "Sunday", "ISO Week": 9, "US Week": 10, "Day of Year": 63, "Is Weekend": true });
    expect(row("2024-04-09")).toMatchObject({ "Fiscal Year": "FY2025", "Fiscal Quarter": "Q1" });
    expect(row("2024-03-21")).toMatchObject({ "Fiscal Year": "FY2024", "Fiscal Quarter": "Q4" });
    expect(row("2024-05-27")).toMatchObject({ "Is Holiday": true, "Holiday Name": "Memorial Day", "Is Business Day": false });
    expect(out.columns.find((c) => c.name === "Date")!.type).toBe("datetime");
  });
});
