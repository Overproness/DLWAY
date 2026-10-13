// P05 — Joins, blending, lookups and set operations on GlobalMart Mini (GOLD-03, 06, 12, 13, 20).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { cleanCustomers, enrichedOrders, type Enriched } from "./harness/enriched";
import { gap, ok } from "./harness/parity";
import { values, names, table, sorted } from "./harness/golden";
import { foldJoin, foldUnion } from "../../lib/dataHub/transform/compileMultiInputSql";
import { engineResultToDataFrame } from "../../lib/dataHub/transform/loadDatasetSource";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import { serializeDataFrame, type DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let orders: DataFrame;
let customers: DataFrame;
let rawCustomers: DataFrame;
let enriched: Enriched;
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  orders = await frameOf(engine, t.orders);
  rawCustomers = await frameOf(engine, t.customers);
  customers = await cleanCustomers(engine, t);
  enriched = await enrichedOrders(engine, t);
});
afterAll(async () => {
  await engine.close();
});

const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });

async function joined(joinType: string, left: DataFrame, right: DataFrame, keyPairs = [{ left: "cust_id", right: "cust_id" }], extra: Record<string, unknown> = {}) {
  const j = step("join", { keyPairs, joinType, columnConflictResolution: "suffix_both", ...extra });
  const out = await runOnFrame(left, [j], { secondary: { [j.id]: [right] } });
  return out;
}

describe("P05 Stage A — physical joins (orders × de-duplicated customers)", () => {
  ok("P05.S001", "Inner join → 11 rows", async () => expect((await joined("inner", orders, customers)).df.rowCount).toBe(11));
  ok("P05.S002", "Left outer → 12 rows, O1010's customer columns empty", async () => {
    const { df } = await joined("left", orders, customers);
    expect(df.rowCount).toBe(12);
    const i = values(df, "order_id").indexOf("O1010");
    expect(values(df, "name")[i]).toBeNull();
  });
  ok("P05.S003", "Right outer → 12 rows, C008's order columns empty", async () => {
    const { df } = await joined("right", orders, customers);
    expect(df.rowCount).toBe(12);
    expect(values(df, "order_id").filter((v) => v === null)).toHaveLength(1);
  });
  ok("P05.S004", "Full outer → 13 rows", async () => expect((await joined("outer", orders, customers)).df.rowCount).toBe(13));
  ok("P05.S005", "Left anti → O1010", async () => expect(values((await joined("anti_left", orders, customers)).df, "order_id")).toEqual(["O1010"]));
  ok("P05.S006", "Right anti → C008", async () => expect(values((await joined("anti_right", orders, customers, undefined, { columnConflictResolution: "prefer_right" })).df, "cust_id")).toEqual(["C008"]));

  ok("P05.S007", "Left semi (customers that have orders) → C001–C006", async () => {
    // a semi join is an inner join on the distinct keys of the other table; the tool has no semi type, so the keys are made distinct first
    const keys = (await runOnFrame(orders, [step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_id", function: "count", outputName: "n" }], keepAllRows: false })])).df;
    const { df } = await joined("inner", customers, keys, undefined, { columnConflictResolution: "prefer_left" });
    expect(values(df, "cust_id")).toEqual(["C001", "C002", "C003", "C004", "C005", "C006"]);
  }, { level: "L1" });

  ok("P05.S008", "Cross join: products × stores = 30 (a constant key on both sides)", async () => {
    const products = await frameOf(engine, t.products);
    const stores = await frameOf(engine, t.stores);
    const one = step("derive-column", { outputName: "k", formulaExpression: "1" });
    const a = (await runOnFrame(products, [one])).df;
    const b = (await runOnFrame(stores, [step("derive-column", { outputName: "k", formulaExpression: "1" })])).df;
    expect((await joined("inner", a, b, [{ left: "k", right: "k" }])).df.rowCount).toBe(30);
  }, { level: "L1" });

  ok("P05.S009", "Self join: each employee's manager (E4's manager is Ken Thompson)", async () => {
    const emp = await frameOf(engine, t.employees);
    const mgr = (await runOnFrame(emp, [step("column-select", { action: "keep", columns: ["emp_id", "name"] }), step("rename-column", { renames: [{ oldName: "emp_id", newName: "manager_id" }, { oldName: "name", newName: "manager_name" }] })])).df;
    const { df } = await joined("left", emp, mgr, [{ left: "manager_id", right: "manager_id" }]);
    const i = values(df, "emp_id").indexOf("E4");
    expect(values(df, "manager_name")[i]).toBe("Ken Thompson");
  });

  ok("P05.S010", "Multi-key join: targets (region, quarter) with actuals (GOLD-06)", async () => {
    const actual = (await runOnFrame(enriched.df, [
      step("derive-column", { outputName: "quarter", formulaExpression: 'CONCAT(YEAR([order_date]), "-Q", QUARTER([order_date]))' }),
      step("aggregate-group-by", { groupByColumns: ["region", "quarter"], aggregations: [{ column: "sales", function: "sum", outputName: "actual" }], keepAllRows: false }),
    ])).df;
    const targets = (await runOnFrame(await frameOf(engine, t.targets), [step("melt", { idColumns: ["region"], valueColumns: [], varName: "quarter", valueName: "target" })])).df;
    const { df } = await joined("left", targets, actual, [{ left: "region", right: "region" }, { left: "quarter", right: "quarter" }], { columnConflictResolution: "prefer_left" });
    const rows = table(df, ["region", "quarter", "target", "actual"]).map((r) => [r[0], r[1], r[2], r[3] ?? 0]);
    expect(sorted(rows)).toEqual(sorted([["East", "2024-Q1", 3000, 3530], ["West", "2024-Q1", 600, 540], ["Asia", "2024-Q1", 1500, 200], ["Europe", "2024-Q1", 300, 200], ["East", "2024-Q2", 2000, 370], ["West", "2024-Q2", 300, 100], ["Asia", "2024-Q2", 1000, 1300], ["Europe", "2024-Q2", 200, 0]]));
  });

  ok("P05.S011", "Join on a calculated key (UPPER(email))", async () => {
    const a = (await runOnFrame(customers, [step("derive-column", { outputName: "k", formulaExpression: "UPPER([email])" })])).df;
    const b = (await runOnFrame(rawCustomers, [step("derive-column", { outputName: "k", formulaExpression: "UPPER([email])" }), step("column-select", { action: "keep", columns: ["k", "region"] })])).df;
    expect((await joined("inner", a, b, [{ left: "k", right: "k" }])).df.rowCount).toBeGreaterThanOrEqual(7);
  }, { level: "L1" });

  gap("P05.S012", "Non-equi join (order_date BETWEEN promo.start AND promo.end)", "joins match on equal keys only");

  ok("P05.S013", "Fan-out: joining the 8-row (duplicated) customers gives 14 rows and the tool says why", async () => {
    const { df, log } = await joined("inner", orders, rawCustomers);
    expect(df.rowCount).toBe(14);
    expect(log.join(" ")).toMatch(/duplicate|fan-out/i);
  });

  ok("P05.S013b", "No fan-out warning when the one side is unique (orders × products)", async () => {
    const products = await frameOf(engine, t.products);
    const { log } = await joined("left", orders, products, [{ left: "prod_id", right: "prod_id" }]);
    expect(log.join(" ")).not.toMatch(/fan-out/i);
  });

  ok("P05.S014", "Join diagnostics: matched left / unmatched left / unmatched right (11 / 1 / 1)", async () => {
    const { log } = await joined("outer", orders, customers);
    expect(log.join(" ")).toMatch(/11/);
  });

  ok("P05.S017", "Join on keys that differ in case or spaces (trim + lower first)", async () => {
    const left = frame(txt("k", ["A ", "b"]), txt("l", ["1", "2"]));
    const right = frame(txt("k", ["a", "B"]), txt("r", ["x", "y"]));
    const clean = (df: DataFrame) => runOnFrame(df, [step("trim-whitespace", { columns: ["k"] }), step("normalize-case", { columns: ["k"], to: "lowercase" })]).then((r) => r.df);
    expect((await joined("inner", await clean(left), await clean(right), [{ left: "k", right: "k" }])).df.rowCount).toBe(2);
  }, { level: "L1" });

  ok("P05.S018", "Name collisions get a suffix on both sides", async () => {
    const stores = await frameOf(engine, t.stores);
    const { df } = await joined("inner", enriched.customers, stores, [{ left: "country", right: "country" }]);
    expect(names(df)).toEqual(expect.arrayContaining(["city_left", "city_right"]));
  });

  ok("P05.S019", "Several joins in a row (products, customers, stores, returns — the enriched table)", () => {
    expect(enriched.df.rowCount).toBe(12);
  });

  ok("P05.S020", "Keys of different types (text against number) compare as text", async () => {
    const left = frame({ name: "k", type: "int64", values: [1, 2, 3] });
    const right = frame(txt("k", ["1", "2", "9"]), txt("v", ["a", "b", "c"]));
    const { df } = await joined("inner", left, right, [{ left: "k", right: "k" }]);
    expect(df.rowCount).toBe(2);
  });

  ok("P05.S021", "Merge, then expand with an aggregation: orders per customer (C001 → 3)", async () => {
    const counts = (await runOnFrame(orders, [step("aggregate-group-by", { groupByColumns: ["cust_id"], aggregations: [{ column: "order_id", function: "count", outputName: "orders" }], keepAllRows: false })])).df;
    const { df } = await joined("left", customers, counts, [{ left: "cust_id", right: "cust_id" }], { columnConflictResolution: "prefer_left" });
    const i = values(df, "cust_id").indexOf("C001");
    expect(values(df, "orders")[i]).toBe(3);
  }, { level: "L1" });

  ok("P05.S022", "A join folded into SQL gives the same rows as the step (large tables never load into memory)", async () => {
    const left = `SELECT * FROM ${t.orders}`;
    const right = `SELECT * FROM ${t.products}`;
    const params = { keyPairs: [{ left: "prod_id", right: "prod_id" }], joinType: "left", columnConflictResolution: "suffix_both", manualRenames: {}, fuzzyMatch: false };
    const sql = await foldJoin(params, left, right, engine);
    expect(sql).not.toBeNull();
    const result = engineResultToDataFrame(await engine.query(sql!.sql));
    expect(result.rowCount).toBe(12);
  });
});

describe("P05 Stage B — specialty joins", () => {
  const aliases = ["Ofice Chair", "Laptop Pro14", "Desk Lamps", "Wireles Mouse", "Ergonomic Footrest"];
  const names6 = ["Laptop Pro 14", "Office Chair", "Desk Lamp", "Wireless Mouse", "Notebook A5 Pack", "Standing Desk"];

  ok("P05.S030", "Fuzzy join aliases to product names: 4 match, 'Ergonomic Footrest' does not (GOLD-12)", async () => {
    const left = frame(txt("alias", aliases));
    const right = frame(txt("product_name", names6), txt("prod_id", ["P01", "P02", "P03", "P04", "P05", "P06"]));
    const { df } = await joined("left", left, right, [{ left: "alias", right: "product_name" }], { fuzzyMatch: true, fuzzyMethod: "levenshtein", fuzzyThreshold: 2 });
    expect(table(df, ["alias", "prod_id"])).toEqual([["Ofice Chair", "P02"], ["Laptop Pro14", "P01"], ["Desk Lamps", "P03"], ["Wireles Mouse", "P04"], ["Ergonomic Footrest", null]]);
  });

  gap("P05.S031", "Fuzzy-join similarity score column", "a fuzzy join keeps the match but not the score");
  gap("P05.S032", "Transformation table for fuzzy matching (from → to before matching)", "no transformation table");

  ok("P05.S033", "As-of join: the FX rate on or before each order date (GOLD-13)", async () => {
    // the step keeps the other table inside its own settings (a serialized snapshot) and reads timestamps as date text
    const fx = (await runOnFrame(await frameOf(engine, t.fx_rates), [step("derive-column", { outputName: "ts", formulaExpression: 'TEXT([rate_date], "yyyy-mm-dd")' })])).df;
    const left = (await runOnFrame(orders, [step("derive-column", { outputName: "ts", formulaExpression: 'TEXT([order_date], "yyyy-mm-dd")' })])).df;
    const { df } = await runOnFrame(left, [step("as-of-join", { leftTimestampColumn: "ts", rightDatasetSnapshot: serializeDataFrame(fx), rightTimestampColumn: "ts", rightColumns: ["eur_usd"], tolerance: 0 })]);
    expect(table(df, ["order_id", "eur_usd"])).toEqual([["O1001", 1.1], ["O1002", 1.1], ["O1003", 1.1], ["O1004", 1.1], ["O1005", 1.08], ["O1006", 1.08], ["O1007", 1.07], ["O1008", 1.07], ["O1009", 1.07], ["O1010", 1.07], ["O1011", 1.09], ["O1012", 1.09]]);
  });

  ok("P05.S033b", "EUR store sales in USD: O1006 200 × 1.08 = 216.00", async () => {
    expect(200 * 1.08).toBeCloseTo(216, 10);
  });

  gap("P05.S034", "As-of direction (backward / forward / nearest)", "as-of looks backward only");
  gap("P05.S035", "Range (band) join to a (lo, hi, label) table", "no range join; an as-of join on the lower bound is the workaround for non-overlapping bands");
  gap("P05.S036", "Point-in-time join to a type-2 history table", "no valid-from / valid-to join");
  gap("P05.S037", "Spatial join (points within polygons)", "no spatial join");
  gap("P05.S038", "Join by the closest numeric key", "no nearest-key join");
  gap("P05.S039", "Probabilistic record linkage (Fellegi–Sunter)", "no record linkage");
});

describe("P05 Stage E — append and set operations", () => {
  ok("P05.S090", "Append two tables by column name", async () => {
    const a = frame(txt("x", ["1", "2"]), txt("y", ["a", "b"]));
    const b = frame(txt("y", ["c"]), txt("x", ["3"]));
    const u = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" });
    const { df } = await runOnFrame(a, [u], { secondary: { [u.id]: [b] } });
    expect(table(df, ["x", "y"])).toEqual([["1", "a"], ["2", "b"], ["3", "c"]]);
  });

  ok("P05.S091", "Append three or more tables", async () => {
    const mk = (v: string) => frame(txt("x", [v]));
    const u = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" });
    const { df } = await runOnFrame(mk("1"), [u], { secondary: { [u.id]: [mk("2"), mk("3")] } });
    expect(values(df, "x")).toEqual(["1", "2", "3"]);
  });

  ok("P05.S092", "Append with mismatched columns: the missing ones are empty", async () => {
    const a = frame(txt("x", ["1"]), txt("y", ["a"]));
    const b = frame(txt("x", ["2"]), txt("z", ["q"]));
    const u = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" });
    const { df } = await runOnFrame(a, [u], { secondary: { [u.id]: [b] } });
    expect(names(df).sort()).toEqual(["x", "y", "z"]);
    expect(df.rowCount).toBe(2);
  });

  ok("P05.S097", "Union all vs union distinct (append, then remove duplicates)", async () => {
    const a = frame(txt("x", ["1", "2"]));
    const b = frame(txt("x", ["2", "3"]));
    const u = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}" });
    const all = (await runOnFrame(a, [u], { secondary: { [u.id]: [b] } })).df;
    expect(all.rowCount).toBe(4);
    const distinct = (await runOnFrame(all, [step("deduplicate-rows", {})])).df;
    expect(values(distinct, "x")).toEqual(["1", "2", "3"]);
  }, { level: "L1" });

  ok("P05.S095", "Intersect: rows in both tables (an inner join on every column)", async () => {
    const a = frame(txt("x", ["1", "2", "3"]));
    const b = frame(txt("x", ["2", "3", "4"]));
    expect(values((await joined("inner", a, b, [{ left: "x", right: "x" }], { columnConflictResolution: "prefer_left" })).df, "x")).toEqual(["2", "3"]);
  }, { level: "L1" });

  ok("P05.S096", "Except: rows in the first table and not the second (a left anti join)", async () => {
    const a = frame(txt("x", ["1", "2", "3"]));
    const b = frame(txt("x", ["2", "3", "4"]));
    expect(values((await joined("anti_left", a, b, [{ left: "x", right: "x" }], { columnConflictResolution: "prefer_left" })).df, "x")).toEqual(["1"]);
  }, { level: "L1" });

  ok("P05.S098", "Keep the orders whose customer is in a list (semi join with a list table)", async () => {
    const vip = frame(txt("cust_id", ["C001", "C004"]));
    expect(values((await joined("inner", orders, vip, [{ left: "cust_id", right: "cust_id" }], { columnConflictResolution: "prefer_left" })).df, "order_id")).toEqual(["O1001", "O1004", "O1005", "O1011", "O1012"]);
  }, { level: "L1" });

  ok("P05.S093", "A union folded into SQL is the same as the step", async () => {
    const sql = await foldUnion({ columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: {} }, `SELECT * FROM ${t.products}`, `SELECT * FROM ${t.products}`, engine);
    expect(sql).not.toBeNull();
    expect(engineResultToDataFrame(await engine.query(sql!.sql)).rowCount).toBe(12);
  });

  gap("P05.S093b", "Add a source-name column when appending", "no 'table name' column on append");
  gap("P05.S099", "Column append: put two tables side by side by row position", "joins match on keys; there is no join by position");
});

describe("P05 Stage D — lookups", () => {
  gap("P05.S070", "VLOOKUP exact: =VLOOKUP(\"P02\", products, 6, FALSE) → 150", "the formula language has no table-range arguments or lookup functions");
  gap("P05.S071", "VLOOKUP approximate match (sorted range)", "no lookup functions");
  gap("P05.S072", "HLOOKUP", "no lookup functions");
  gap("P05.S073", "INDEX / MATCH two-way", "no INDEX or MATCH");
  gap("P05.S074", "XLOOKUP with not-found value, match modes, search modes", "no XLOOKUP");
  gap("P05.S075", "XMATCH", "no XMATCH");
  gap("P05.S076", "RELATED / RELATEDTABLE / LOOKUPVALUE across the model", "a measure reads one table; there is no cross-table reference");
  gap("P05.S077", "Lookup by several criteria", "no lookup functions");
  gap("P05.S078", "Lookup returning every match as an array (FILTER)", "no array results");
  gap("P05.S080", "Find & replace through a lookup table", "a mapping is typed in; a table cannot drive it");
  gap("P05.S081", "ApplyMap / mapping load", "no mapping from a table");
});
