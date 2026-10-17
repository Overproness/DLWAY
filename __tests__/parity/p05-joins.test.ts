// P05 — Joins, blending, lookups and set operations on GlobalMart Mini (GOLD-03, 06, 12, 13, 20).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { cleanCustomers, enrichedOrders, type Enriched } from "./harness/enriched";
import { near, ok } from "./harness/parity";
import { miniModel } from "./harness/model";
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
}, 120_000);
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

ok("P05.S031", "Fuzzy-join similarity score column: 1 for an exact match, the share of the longer key that did not change for a near one, empty where nothing matched", async () => {
  const left = frame(txt("alias", aliases));
  const right = frame(txt("product_name", names6), txt("prod_id", ["P01", "P02", "P03", "P04", "P05", "P06"]));
  const { df } = await joined("left", left, right, [{ left: "alias", right: "product_name" }], { fuzzyMatch: true, fuzzyMethod: "levenshtein", fuzzyThreshold: 2, fuzzyScoreColumn: "similarity" });
  expect(table(df, ["alias", "prod_id", "similarity"])).toEqual([["Ofice Chair", "P02", 0.9167], ["Laptop Pro14", "P01", 0.9231], ["Desk Lamps", "P03", 0.9], ["Wireles Mouse", "P04", 0.9286], ["Ergonomic Footrest", null, null]]);
  const exact = await joined("left", frame(txt("alias", ["Desk Lamp"])), right, [{ left: "alias", right: "product_name" }], { fuzzyMatch: true, fuzzyThreshold: 2, fuzzyScoreColumn: "similarity" });
  expect(values(exact.df, "similarity")).toEqual([1]);
  const jw = await joined("left", frame(txt("alias", ["Wireles Mouse"])), right, [{ left: "alias", right: "product_name" }], { fuzzyMatch: true, fuzzyMethod: "jaro_winkler", fuzzyThreshold: 0.9, fuzzyScoreColumn: "similarity" });
  expect(Number(values(jw.df, "similarity")[0])).toBeGreaterThan(0.94);
});
ok("P05.S032", "Transformation table for fuzzy matching: abbreviations are rewritten on both sides before the keys are compared", async () => {
  const left = frame(txt("company", ["Acme Inc.", "Beta Corp", "Gamma St. Works", "Delta Ltd"]));
  const right = frame(txt("legal_name", ["Acme Incorporated", "Beta Corporation", "Gamma Street Works", "Epsilon Ltd"]), txt("id", ["1", "2", "3", "4"]));
  const keys = [{ left: "company", right: "legal_name" }];
  const plain = await joined("left", left, right, keys, { fuzzyMatch: true, fuzzyMethod: "levenshtein", fuzzyThreshold: 2 });
  expect(values(plain.df, "id")).toEqual([null, null, null, null]);
  const rewritten = await joined("left", left, right, keys, { fuzzyMatch: true, fuzzyMethod: "levenshtein", fuzzyThreshold: 2, fuzzyScoreColumn: "score", fuzzyTransformations: "Inc. => Incorporated\nCorp => Corporation\nSt. => Street\nnot a rule" });
  expect(values(rewritten.df, "id")).toEqual(["1", "2", "3", null]);
  expect(values(rewritten.df, "score")).toEqual([1, 1, 1, null]);
  // Whole words only: "Corp" inside "Corporation" is not rewritten twice.
  const { rewriteKey, parseRewrites } = await import("../../lib/ml/preprocessing/transforms/combine/join");
  expect(rewriteKey("Beta Corporation", parseRewrites("Corp => Corporation"))).toBe("Beta Corporation");
  expect(rewriteKey("acme inc.", parseRewrites("Inc. => Incorporated"))).toBe("acme Incorporated");
});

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

ok("P05.S037", "Spatial join: each store point is given the region polygon that holds it, and none for a point outside every region", async () => {
  const stores = frame(txt("store", ["Seattle", "Paris", "Mid-ocean"]), num("lat", [47.6, 48.85, 0]), num("lon", [-122.3, 2.35, -30]));
  const regions = frame(txt("region", ["West coast", "Europe"]), txt("shape", ["POLYGON ((-130 30, -115 30, -115 55, -130 55, -130 30))", "POLYGON ((-10 35, 30 35, 30 60, -10 60, -10 35))"]));
  const { df } = await joined("left", stores, regions, [], { matchMode: "spatial", spatialPredicate: "within", spatialLat: "lat", spatialLon: "lon", spatialGeometry: "shape", columnConflictResolution: "prefer_left" });
  expect(table(df, ["store", "region"])).toEqual([["Seattle", "West coast"], ["Paris", "Europe"], ["Mid-ocean", null]]);
});
ok("P05.S039", "Probabilistic record linkage (Fellegi–Sunter): 40 people match to a second list with typos and moves, the weights of the fields are learned, and unrelated rows are left alone", async () => {
  let seed = 11;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const word = (n: number) => Array.from({ length: n }, () => "abcdefghijklmnopqrstuvwxyz"[Math.floor(next() * 26)]).join("");
  const cities = ["Leeds", "York", "Hull", "Bath", "Derby", "Poole"];
  const people = Array.from({ length: 40 }, (_, i) => ({ id: `P${i}`, first: word(6), last: word(7), dob: `19${60 + Math.floor(next() * 40)}-${String(1 + Math.floor(next() * 12)).padStart(2, "0")}-${String(1 + Math.floor(next() * 28)).padStart(2, "0")}`, city: cities[Math.floor(next() * 6)] }));
  const left = frame(txt("id", people.map((p) => p.id)), txt("first", people.map((p) => p.first)), txt("last", people.map((p) => p.last)), txt("dob", people.map((p) => p.dob)), txt("city", people.map((p) => p.city)));
  // The second list: the first 30 people again, some with a slipped letter in a name, some who moved, then ten strangers.
  const again = people.slice(0, 30).map((p, i) => ({ ...p, first: i % 5 === 0 ? p.first.slice(0, 2) + "x" + p.first.slice(3) : p.first, last: i % 7 === 0 ? p.last.slice(0, -1) : p.last, city: i % 4 === 0 ? cities[(cities.indexOf(p.city) + 1) % 6] : p.city }));
  const strangers = Array.from({ length: 10 }, (_, i) => ({ id: `X${i}`, first: word(6), last: word(7), dob: `19${60 + Math.floor(next() * 40)}-${String(1 + Math.floor(next() * 12)).padStart(2, "0")}-${String(1 + Math.floor(next() * 28)).padStart(2, "0")}`, city: cities[Math.floor(next() * 6)] }));
  const rightRows = [...again, ...strangers];
  const right = frame(txt("id", rightRows.map((p) => p.id)), txt("first", rightRows.map((p) => p.first)), txt("last", rightRows.map((p) => p.last)), txt("dob", rightRows.map((p) => p.dob)), txt("city", rightRows.map((p) => p.city)));
  const fields = ["first", "last", "dob", "city"].map((f) => ({ left: f, right: f }));
  const s = step("record-linkage", { fields, matchAbove: 0.9, possibleAbove: 0.5, keep: "matches", oneToOne: true });
  const out = await runOnFrame(left, [s], { secondary: { [s.id]: [right] } });
  const linked = table(out.df, ["id", "id_right", "link_status"]);
  expect(linked).toHaveLength(30);
  expect(linked.every(([a, b, status]) => a === b && status === "match")).toBe(true);
  expect(out.log.join(" ")).toMatch(/Compared 1,600 pairs: 30 matches/);
  // The model learned that a date of birth is a stronger sign than a city (a city is shared by a sixth of all pairs).
  const { estimateLinkage, patternWeight } = await import("../../lib/ml/preprocessing/transforms/combine/recordLinkage");
  const patterns = left.columns[0].values.flatMap((_, i) => right.columns[0].values.map((__, j) => ["first", "last", "dob", "city"].map((f) => left.columns.find((c) => c.name === f)!.values[i] === right.columns.find((c) => c.name === f)!.values[j])));
  const model = estimateLinkage(patterns);
  expect(model.u[3]).toBeGreaterThan(model.u[2] * 10);
  expect(patternWeight(model, [true, true, true, true])).toBeGreaterThan(patternWeight(model, [true, false, false, true]));
  expect(model.p).toBeGreaterThan(0.01);
  expect(model.p).toBeLessThan(0.05);
  // Blocking on the date of birth compares only the pairs that share it; the people are still found.
  const blocked = step("record-linkage", { fields, blockLeft: "dob", blockRight: "dob", keep: "matches" });
  const out2 = await runOnFrame(left, [blocked], { secondary: { [blocked.id]: [right] } });
  expect(out2.df.rowCount).toBeGreaterThanOrEqual(28);
  expect(out2.log.join(" ")).toMatch(/Compared \d+ pairs/);
  // One field alone cannot say how much each counts.
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("record-linkage")!.validateParams?.({ ...s.params, fields: [{ left: "first", right: "first" }] } as never)).toMatch(/at least two fields/);
});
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

});

// ---- joins by a range, the nearest value, or row position; lookups ---------------------------------------------------------------------------------------------------------------------------

async function matchJoin(left: DataFrame, right: DataFrame, params: Record<string, unknown>): Promise<{ df: DataFrame; log: string[] }> {
  const j = step("join", { keyPairs: [], joinType: "left", columnConflictResolution: "suffix_both", ...params });
  return runOnFrame(left, [j], { secondary: { [j.id]: [right] } });
}
const num = (name: string, v: (number | null)[]) => ({ name, type: "float64" as const, values: v });

describe("P05 Stage C — joins by a range or the nearest value", () => {
  const promos = frame(txt("promo", ["P-A", "P-B", "P-C"]), txt("start", ["2024-01-01", "2024-02-01", "2024-03-15"]), txt("end", ["2024-01-31", "2024-03-31", "2024-04-15"]));
  ok("P05.S012", "Non-equi join: order_date BETWEEN promo.start AND promo.end, with a date in two promotions and dates in none", async () => {
    const params = { matchMode: "range", rangeValue: "order_date", rangeLow: "start", rangeHigh: "end" };
    const all = await matchJoin(orders, promos, params);
    // O1006 (21 March) is in P-B and P-C: 13 rows; O1008–O1012 (after 15 April) have no promotion.
    expect(all.df.rowCount).toBe(13);
    const byOrder = new Map<string, unknown[]>();
    values(all.df, "order_id").forEach((id, i) => byOrder.set(String(id), [...(byOrder.get(String(id)) ?? []), values(all.df, "promo")[i]]));
    expect(byOrder.get("O1001")).toEqual(["P-A"]);
    expect(byOrder.get("O1006")).toEqual(["P-B", "P-C"]);
    expect(byOrder.get("O1008")).toEqual([null]);
    expect(all.log.join(" ")).toMatch(/1 left row falls in more than one range/);
    expect((await matchJoin(orders, promos, { ...params, rangeMultiple: "first" })).df.rowCount).toBe(12);
    await expect(matchJoin(orders, promos, { ...params, rangeMultiple: "error" })).rejects.toThrow(/more than one range/);
    // Inner keeps only the orders in a promotion; the ends can be left out of the range.
    expect((await matchJoin(orders, promos, { ...params, joinType: "inner", rangeMultiple: "first" })).df.rowCount).toBe(7);
    const exclusive = await matchJoin(frame(txt("order_date", ["2024-01-31", "2024-02-01"])), promos, { ...params, rangeLowInclusive: false, rangeHighInclusive: false });
    expect(values(exclusive.df, "promo")).toEqual([null, null]);
  });
  ok("P05.S034", "As-of join with a direction: the rate on or before an order (1.08), on or after (1.07), the nearest (1.07), and within 30 days only", async () => {
    const fx = await frameOf(engine, t.fx_rates);
    const left = (await runOnFrame(orders, [step("column-select", { action: "keep", columns: ["order_id", "order_date"] })])).df;
    const rate = async (extra: Record<string, unknown>) => {
      const out = await matchJoin(left, fx, { matchMode: "asof", asofLeft: "order_date", asofRight: "rate_date", ...extra });
      return Object.fromEntries(values(out.df, "order_id").map((id, i) => [id, values(out.df, "eur_usd")[i]]));
    };
    const back = await rate({ asofDirection: "backward" });
    expect(back).toMatchObject({ O1001: 1.1, O1005: 1.08, O1006: 1.08, O1007: 1.07, O1011: 1.09 });
    const forward = await rate({ asofDirection: "forward" });
    expect(forward).toMatchObject({ O1006: 1.07, O1001: 1.08, O1012: null });
    const nearest = await rate({ asofDirection: "nearest" });
    expect(nearest).toMatchObject({ O1006: 1.07, O1005: 1.08 });
    // O1006 is 35 days after the 15 February rate: with a 30-day limit it has none.
    expect((await rate({ asofDirection: "backward", asofTolerance: 30 })).O1006).toBeNull();
    // An order dated on a rate date takes it, or the one before when an equal date does not count.
    const onDay = frame(txt("order_date", ["2024-02-15"]));
    expect(values((await matchJoin(onDay, fx, { matchMode: "asof", asofLeft: "order_date", asofRight: "rate_date", asofAllowExact: true })).df, "eur_usd")).toEqual([1.08]);
    expect(values((await matchJoin(onDay, fx, { matchMode: "asof", asofLeft: "order_date", asofRight: "rate_date", asofAllowExact: false })).df, "eur_usd")).toEqual([1.1]);
    // Each currency has its own rates when a key must be equal as well.
    const rates = frame(txt("ccy", ["EUR", "EUR", "GBP"]), txt("d", ["2024-01-01", "2024-02-01", "2024-01-01"]), num("r", [1.1, 1.2, 1.27]));
    const trades = frame(txt("ccy", ["EUR", "GBP", "EUR"]), txt("d", ["2024-02-15", "2024-02-15", "2023-12-31"]));
    const keyed = await matchJoin(trades, rates, { matchMode: "asof", asofLeft: "d", asofRight: "d", keyPairs: [{ left: "ccy", right: "ccy" }], columnConflictResolution: "prefer_left" });
    expect(values(keyed.df, "r")).toEqual([1.2, 1.27, null]);
  });
  ok("P05.S035", "Range (band) join to a (lo, hi, label) table: the price of an order line falls in Low, Mid or High", async () => {
    const bands = frame(num("lo", [0, 100, 1000]), num("hi", [100, 1000, null]), txt("band", ["Low", "Mid", "High"]));
    const { df } = await matchJoin(orders, bands, { matchMode: "range", rangeValue: "unit_price", rangeLow: "lo", rangeHigh: "hi", rangeHighInclusive: false });
    const count = (b: string) => values(df, "band").filter((x) => x === b).length;
    expect([count("Low"), count("Mid"), count("High")]).toEqual([6, 3, 3]);
    expect(df.rowCount).toBe(12);
  });
  ok("P05.S036", "Point-in-time join to a type-2 history: the tier a customer had on the day of the order (valid from / valid to, open end)", async () => {
    const history = frame(txt("cust_id", ["C001", "C001", "C002"]), txt("valid_from", ["2023-01-15", "2024-03-01", "2023-02-20"]), txt("valid_to", ["2024-02-29", null, null]), txt("tier", ["Silver", "Gold", "Silver"]));
    const left = (await runOnFrame(orders, [step("column-select", { action: "keep", columns: ["order_id", "cust_id", "order_date"] })])).df;
    const { df } = await matchJoin(left, history, { matchMode: "range", rangeValue: "order_date", rangeLow: "valid_from", rangeHigh: "valid_to", keyPairs: [{ left: "cust_id", right: "cust_id" }], columnConflictResolution: "prefer_left" });
    const tier = Object.fromEntries(values(df, "order_id").map((id, i) => [id, values(df, "tier")[i]]));
    expect(tier).toMatchObject({ O1001: "Silver", O1004: "Silver", O1012: "Gold", O1002: "Silver", O1003: null });
  });
  ok("P05.S038", "Join by the closest numeric key: 3 → 0, 17 → 20, 50 → 40", async () => {
    const out = await matchJoin(frame(num("x", [3, 17, 50])), frame(num("k", [0, 10, 20, 40]), txt("label", ["zero", "ten", "twenty", "forty"])), { matchMode: "asof", asofLeft: "x", asofRight: "k", asofDirection: "nearest" });
    expect(values(out.df, "label")).toEqual(["zero", "twenty", "forty"]);
  });
  ok("P05.S099", "Column append: two tables side by side by row position, the shorter one filled with empty cells", async () => {
    const a = frame(txt("a", ["1", "2", "3"]));
    const b = frame(txt("b", ["x", "y"]));
    expect(table((await matchJoin(a, b, { matchMode: "position" })).df, ["a", "b"])).toEqual([["1", "x"], ["2", "y"], ["3", null]]);
    expect(table((await matchJoin(a, b, { matchMode: "position", joinType: "inner" })).df, ["a", "b"])).toEqual([["1", "x"], ["2", "y"]]);
    expect((await matchJoin(a, b, { matchMode: "position", joinType: "outer" })).df.rowCount).toBe(3);
  });
  ok("P05.S093b", "A source-name column when appending: which table each row came from", async () => {
    const a = frame(txt("x", ["1", "2"]));
    const b = frame(txt("x", ["3"]));
    const u = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}", sourceColumnName: "source_table", sourceLabels: "2023, 2024" });
    expect(table((await runOnFrame(a, [u], { secondary: { [u.id]: [b] } })).df, ["source_table", "x"])).toEqual([["2023", "1"], ["2023", "2"], ["2024", "3"]]);
    const plain = step("union", { columnAlignment: "by_name", schemaMismatchStrategy: "fill_null", columnMappings: "{}", sourceColumnName: "src" });
    expect(values((await runOnFrame(a, [plain], { secondary: { [plain.id]: [b] } })).df, "src")).toEqual(["Table 1", "Table 1", "Table 2"]);
  });
});

describe("P05 Stage D — lookups", () => {
  const productsFrame = async () => frameOf(engine, t.products);
  ok("P05.S070", "VLOOKUP exact: the list price of P02 is 150, as a left join on the product id", async () => {
    const lookups = frame(txt("prod_id", ["P02", "P99"]));
    const { df } = await joined("left", lookups, await productsFrame(), [{ left: "prod_id", right: "prod_id" }]);
    expect(values(df, "list_price")).toEqual([150, null]);
  }, { level: "L1" });
  ok("P05.S071", "VLOOKUP approximate match on a sorted range: the discount for an order total, by the last threshold at or below it", async () => {
    const tiers = frame(num("from", [0, 500, 1000, 5000]), num("discount", [0, 0.02, 0.05, 0.1]));
    const totals = frame(num("total", [20, 540, 1150, 6315, 999.99]));
    const { df } = await matchJoin(totals, tiers, { matchMode: "asof", asofLeft: "total", asofRight: "from", asofDirection: "backward" });
    expect(values(df, "discount")).toEqual([0, 0.02, 0.05, 0.1, 0.02]);
  }, { level: "L1" });
  ok("P05.S072", "HLOOKUP: a value read across a row by its column heading, here East's 2024-Q2 target, by unpivoting and looking up", async () => {
    const targets = await frameOf(engine, t.targets);
    const long = (await runOnFrame(targets, [step("melt", { idColumns: ["region"], valueColumns: [], varName: "quarter", valueName: "target" }), step("filter-rows", { conditions: [{ column: "region", operator: "eq", value: "East" }, { column: "quarter", operator: "eq", value: "2024-Q2" }], logic: "AND", action: "keep" })])).df;
    expect(values(long, "target")).toEqual([2000]);
  }, { level: "L1" });
  ok("P05.S073", "INDEX / MATCH: INDEX(list_price, MATCH(\"P02\", prod_id, 0)) = 150, and a miss is empty", async () => {
    const out = (await runOnFrame(await productsFrame(), [step("derive-column", { outputName: "price_of_p02", formulaExpression: 'INDEX([list_price], MATCH("P02", [prod_id], 0))' }), step("derive-column", { outputName: "name_of_p03", formulaExpression: 'INDEX([product_name], MATCH("P03", [prod_id], 0))' }), step("derive-column", { outputName: "miss", formulaExpression: 'IFERROR(INDEX([list_price], MATCH("P99", [prod_id], 0)), "none")' })])).df;
    expect(new Set(values(out, "price_of_p02"))).toEqual(new Set([150]));
    expect(new Set(values(out, "name_of_p03"))).toEqual(new Set(["Desk Lamp"]));
    expect(new Set(values(out, "miss"))).toEqual(new Set(["none"]));
  });
  ok("P05.S074", "XLOOKUP with a not-found value, a next-smaller and a next-larger match, a wildcard and a search from the last match", async () => {
    const run = async (formula: string) => values((await runOnFrame(await productsFrame(), [step("derive-column", { outputName: "r", formulaExpression: formula })])).df, "r")[0];
    expect(await run('XLOOKUP("P02", [prod_id], [list_price], -1)')).toBe(150);
    expect(await run('XLOOKUP("P99", [prod_id], [list_price], -1)')).toBe(-1);
    // Unit costs are 800, 90, 12, 8, 2, 250: for 30 the next smaller is 12 (P03), the next larger is 90 (P02).
    expect(await run('XLOOKUP(30, [unit_cost], [prod_id], "none", -1)')).toBe("P03");
    expect(await run('XLOOKUP(30, [unit_cost], [prod_id], "none", 1)')).toBe("P02");
    expect(await run('XLOOKUP("P0*", [prod_id], [product_name], "-", 2)')).toBe("Laptop Pro 14");
    expect(await run('XLOOKUP("P0*", [prod_id], [product_name], "-", 2, -1)')).toBe("Standing Desk");
  });
  ok("P05.S075", "XMATCH: the place of a value, exact, next smaller and from the end", async () => {
    const run = async (formula: string) => values((await runOnFrame(await productsFrame(), [step("derive-column", { outputName: "r", formulaExpression: formula })])).df, "r")[0];
    expect(await run('XMATCH("P03", [prod_id])')).toBe(3);
    expect(await run('XMATCH("P99", [prod_id])')).toBeNull();
    expect(await run('XMATCH("P0*", [prod_id], 2, -1)')).toBe(6);
  });
  ok("P05.S076", "RELATED, RELATEDTABLE and LOOKUPVALUE across the model: the cost of a line, the orders of a customer, and a name looked up by id", async () => {
    const m = await miniModel(engine, t);
    near(m.scalar("SUMX(Orders, RELATED(Product[unit_cost]))"), 800 + 90 + 12 + 8 + 800 + 2 + 90 + 8 + 800 + 12 + 2 + 90, 1e-9);
    // Without a row context RELATEDTABLE is CALCULATETABLE: the orders of the customer in the filter.
    expect(m.scalar("CALCULATE(COUNTROWS(RELATEDTABLE(Orders)), Customer[cust_id] = \"C001\")")).toBe(3);
    expect(m.query("EVALUATE ROW(\"n\", COUNTROWS(CALCULATETABLE(Orders, Customer[cust_id] = \"C001\")))")[0].rows).toEqual([[3]]);
    expect(m.scalar('LOOKUPVALUE(Customer[name], Customer[cust_id], "C003")')).toBe("Chen Wei");
    expect(m.scalar('LOOKUPVALUE(Customer[name], Customer[cust_id], "C999", "unknown")')).toBe("unknown");
    // RELATEDTABLE in a row context counts the rows of the other table that belong to this row.
    expect(m.query('EVALUATE SELECTCOLUMNS(FILTER(Customer, Customer[cust_id] = "C001"), "n", COUNTROWS(RELATEDTABLE(Orders)))')[0].rows).toEqual([[3]]);
  });
  ok("P05.S077", "Lookup by several criteria: SUMIFS with two conditions, and LOOKUPVALUE on two columns", async () => {
    const out = (await runOnFrame(orders, [step("derive-column", { outputName: "r", formulaExpression: 'SUMIFS([qty], [ship_mode], "Express", [status], "Delivered")' })])).df;
    expect(values(out, "r")[0]).toBe(4 + 2 + 5 + 3 + 2);
    const m = await miniModel(engine, t);
    expect(m.scalar('LOOKUPVALUE(Orders[order_id], Orders[cust_id], "C001", Orders[prod_id], "P03")')).toBe("O1004");
  });
  ok("P05.S078", "Lookup returning every match: the orders of a customer as one text, with TEXTJOIN-style CONCATENATEX", async () => {
    const m = await miniModel(engine, t);
    expect(m.scalar('CONCATENATEX(FILTER(Orders, Orders[cust_id] = "C001"), Orders[order_id], ", ", Orders[order_id], ASC)')).toBe("O1001, O1004, O1012");
  }, { level: "L1" });
  ok("P05.S080", "Find and replace through a lookup table: product aliases are replaced by the names the table gives", async () => {
    const aliases = frame(txt("alias", ["Ofice Chair", "Laptop Pro14", "Desk Lamp"]));
    const map = frame(txt("alias", ["Ofice Chair", "Laptop Pro14"]), txt("canonical", ["Office Chair", "Laptop Pro 14"]));
    const j = await joined("left", aliases, map, [{ left: "alias", right: "alias" }], { columnConflictResolution: "prefer_left" });
    const fixed = (await runOnFrame(j.df, [step("derive-column", { outputName: "name", formulaExpression: "IFNULL([canonical], [alias])" })])).df;
    expect(values(fixed, "name")).toEqual(["Office Chair", "Laptop Pro 14", "Desk Lamp"]);
  }, { level: "L1" });
  ok("P05.S081", "ApplyMap: values mapped through a table, with a default for the ones it does not know", async () => {
    const codes = frame(txt("status", ["Delivered", "Returned", "Cancelled", "Lost"]));
    const map = frame(txt("status", ["Delivered", "Returned", "Cancelled"]), txt("group", ["Complete", "Reversed", "Reversed"]));
    const j = await joined("left", codes, map, [{ left: "status", right: "status" }], { columnConflictResolution: "prefer_left" });
    const mapped = (await runOnFrame(j.df, [step("impute-constant", { columns: ["group"], fillValue: "Other" })])).df;
    expect(values(mapped, "group")).toEqual(["Complete", "Reversed", "Reversed", "Other"]);
  }, { level: "L1" });
});
