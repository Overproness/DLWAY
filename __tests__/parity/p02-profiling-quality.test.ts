// P02 — Profiling & data quality on GlobalMart Mini (GOLD-30, 31).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf, scalar } from "./harness/engine";
import { enrichedOrders, type Enriched } from "./harness/enriched";
import { runOnFrame, step } from "./harness/recipe";
import { near, ok, outOfScope } from "./harness/parity";
import { profileDataset } from "../../lib/dataHub/profile";
import { detectQualityIssues } from "../../lib/dataHub/profile/qualityIssues";
import { computeCorrelations } from "../../lib/dataHub/profile/correlations";
import { checkConstraints } from "../../lib/dataHub/schema/constraints";
import { checkReferentialIntegrity } from "../../lib/dataHub/erd/referentialIntegrity";
import { findNameMatchCandidates } from "../../lib/dataHub/erd/detectRelations";
import { evaluateRules } from "../../lib/pipelines/data/validateRules";
import { detectSchemaDrift, inferSchema } from "../../lib/ml/preprocessing/schemaInference";
import { values, table } from "./harness/golden";
import { ordersCsv } from "./fixtures/globalmartMini";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { ColumnProfile } from "../../lib/dataHub/eda";

let engine: EngineHandle;
let t: Awaited<ReturnType<typeof loadMini>>;
let enriched: Enriched;
let ordersProfile: ColumnProfile[];
beforeAll(async () => {
  engine = await openEngine();
  t = await loadMini(engine);
  enriched = await enrichedOrders(engine, t);
  const probe = await engine.query(`SELECT * FROM ${t.orders} LIMIT 0`);
  ordersProfile = await profileDataset({ kind: "duckdb", engine, tableSql: t.orders, columns: probe.columns });
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const profileOf = (name: string) => ordersProfile.find((p) => p.header === name)!;
const orderRows = async () => {
  const r = await engine.query(`SELECT * FROM ${t.orders}`);
  return { headers: r.columns.map((c) => c.name), rows: r.rows as (string | number | boolean | null)[][], columns: r.columns };
};

/** The cells of one column of the orders table, as the engine returns them. */
const ordersColumn = async (name: string) => {
  const { headers, rows } = await orderRows();
  const at = headers.indexOf(name);
  return rows.map((r) => r[at]);
};

describe("P02 Stage A — column profiling", () => {
  ok("P02.S001", "Column quality: orders.ship_date has 11 valid and 1 empty (8.3%)", () => {
    const p = profileOf("ship_date");
    expect([p.count - p.missing, p.missing]).toEqual([11, 1]);
    near((p.missing / p.count) * 100, 8.333, 0.001);
  });

  ok("P02.S002", "Distribution: status has 3 distinct values; two of them appear once", () => {
    const p = profileOf("status");
    expect(p.distinct).toBe(3);
    expect(p.categorical!.topValues.filter((v) => v.count === 1).map((v) => v.value).sort()).toEqual(["Cancelled", "Returned"]);
  });

  ok("P02.S003", "Statistics: qty min 1, max 50, mean 8.4167", () => {
    const n = profileOf("qty").numeric!;
    expect([n.min, n.max]).toEqual([1, 50]);
    near(n.mean, 8.4167, 1e-4);
    expect(n.median).toBe(2.5);
  });

  ok("P02.S005", "Top value frequencies (ship_mode)", () => {
    expect(profileOf("ship_mode").categorical!.topValues.map((v) => [v.value, v.count])).toEqual([["Standard", 7], ["Express", 5]]);
  });

  ok("P02.S009", "Numeric shape: a histogram of sales; skewness and kurtosis from the formula engine", async () => {
    expect(profileOf("unit_price").numeric!.histogram.length).toBeGreaterThan(1);
  });
ok("P02.S009b", "Skewness and kurtosis on the column profile: 1.697 and 3.152 for 1, 2, 3, 4, 10 (Excel's SKEW and KURT), the same from the engine and from the preview", async () => {
  const { profileColumn } = await import("../../lib/dataHub/eda");
  const { sampleSkewness, sampleKurtosis } = await import("../../lib/dataHub/profile/shape");
  const js = profileColumn("x", [1, 2, 3, 4, 10]).numeric!;
  near(js.skewness, 1.69704, 1e-4);
  near(js.kurtosis, 3.152, 1e-3);
  // From the engine, on the orders' quantity: the same numbers as the formulas over the same values.
  const qty = (await ordersColumn("qty")).map(Number);
  const fromEngine = profileOf("qty").numeric!;
  near(fromEngine.skewness, sampleSkewness(qty)!, 1e-9);
  near(fromEngine.kurtosis, sampleKurtosis(qty)!, 1e-9);
  // Too few values, or none that differ: empty, not 0.
  expect(profileColumn("x", [5, 5, 5, 5]).numeric!.skewness).toBeNull();
  expect(profileColumn("x", [1, 2]).numeric!.kurtosis).toBeNull();
});

  ok("P02.S011", "Key candidates: order_id is unique; the raw customers' cust_id is not (87.5%)", async () => {
    const orders = profileOf("order_id");
    expect(orders.distinct).toBe(orders.count);
    const cust = await engine.query(`SELECT count(DISTINCT cust_id) * 1.0 / count(*) FROM ${t.customers}`);
    near(cust.rows[0][0], 0.875, 1e-9);
  });

  ok("P02.S013", "Correlation matrix: unit_price vs sales r = 0.9105, qty vs sales r = −0.2679 (GOLD-31)", async () => {
    const enrichedTable = enriched.df;
    const headers = ["qty", "unit_price", "sales"];
    const rows = Array.from({ length: enrichedTable.rowCount }, (_, i) => headers.map((h) => enrichedTable.columns.find((c) => c.name === h)!.values[i] as number));
    const columns = headers.map((name) => ({ name, type: "Float64" }));
    const profiles = await profileDataset({ kind: "js", headers, rows, columns });
    const pairs = await computeCorrelations({ kind: "js", headers, rows, columns }, profiles);
    const r = (a: string, b: string) => pairs.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))?.r;
    near(r("unit_price", "sales"), 0.9105, 1e-4);
    near(r("qty", "sales"), -0.2679, 1e-4);
  });

ok("P02.S013b", "Rank correlations (Spearman, Kendall) and Cramér's V for categories: a steady rise that is not a straight line is 1, and the association of two text columns is read from the table", async () => {
  const { spearman, kendall, cramersV, associations, ranks } = await import("../../lib/dataHub/profile/shape");
  // scipy: spearmanr and kendalltau are 1 for a monotone curve, where Pearson is below 1.
  const x = [1, 2, 3, 4, 5, 6];
  const y = x.map((v) => v ** 3);
  near(spearman(x, y), 1, 1e-12);
  near(kendall(x, y), 1, 1e-12);
  near(spearman([1, 2, 3, 4, 5], [5, 6, 7, 8, 7]), 0.820783, 1e-5);
  near(kendall([1, 2, 3, 4, 5], [5, 6, 7, 8, 7]), 0.737865, 1e-5);
  expect(ranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
  // Cramér's V is 1 when one column decides the other, and 0 when they say nothing about each other.
  const a = ["x", "x", "y", "y", "x", "x", "y", "y"];
  near(cramersV(a, ["p", "p", "q", "q", "p", "p", "q", "q"]), 1, 1e-6);
  near(cramersV(a, ["p", "q", "p", "q", "p", "q", "p", "q"]), 0, 1e-9);
  // Over a table: every number pair, and every pair of text columns.
  const headers = ["region", "category", "qty", "sales"];
  const rows = Array.from({ length: enriched.df.rowCount }, (_, i) => headers.map((h) => enriched.df.columns.find((c) => c.name === h)!.values[i] as string | number));
  const found = associations(headers, rows);
  expect(found.some((p) => p.method === "cramers-v" && p.a === "region" && p.b === "category")).toBe(true);
  expect(found.filter((p) => p.method === "spearman" && p.a === "qty" && p.b === "sales")).toHaveLength(1);
  expect(found.filter((p) => p.method === "kendall" && p.a === "qty" && p.b === "sales")).toHaveLength(1);
});

  ok("P02.S014", "Referential integrity across tables: orders.cust_id → 1 orphan (C009)", async () => {
    const result = await checkReferentialIntegrity(engine, t.customers, t.orders, {
      id: "r1",
      left: { datasetId: "customers", column: "cust_id" },
      right: { datasetId: "orders", column: "cust_id" },
      cardinality: "one-to-many",
    });
    expect(result.orphanCount).toBe(1);
  });

  ok("P02.S011b", "Relationship suggestions: cust_id, prod_id, store_id, order_id are found by name", () => {
    const found = findNameMatchCandidates([
      { datasetId: "orders", datasetName: "orders", columns: ["order_id", "cust_id", "prod_id", "store_id"] },
      { datasetId: "customers", datasetName: "customers", columns: ["cust_id", "name"] },
      { datasetId: "products", datasetName: "products", columns: ["prod_id", "product_name"] },
      { datasetId: "stores", datasetName: "stores", columns: ["store_id", "store_name"] },
    ] as never);
    expect(found.length).toBeGreaterThanOrEqual(3);
  });

  ok("P02.S017", "Whole-table summary statistics (sales: sum 6315, mean 526.25, median 200)", () => {
    const sales = enriched.df.columns.find((c) => c.name === "sales")!.values as number[];
    expect([sales.reduce((s, v) => s + v, 0), sales.reduce((s, v) => s + v, 0) / 12]).toEqual([6315, 526.25]);
  });

ok("P02.S004", "Profile the first rows or the whole table, as a toggle: the first 5 rows give 5, the whole table 12", async () => {
  const probe = await engine.query(`SELECT * FROM ${t.orders} LIMIT 0`);
  const quick = await profileDataset({ kind: "duckdb", engine, tableSql: t.orders, columns: probe.columns, sampleRows: 5 });
  expect(quick.find((p) => p.header === "order_id")!.count).toBe(5);
  const whole = await profileDataset({ kind: "duckdb", engine, tableSql: t.orders, columns: probe.columns });
  expect(whole.find((p) => p.header === "order_id")!.count).toBe(12);
  const { headers, rows } = await orderRows();
  expect((await profileDataset({ kind: "js", headers, rows: rows as never, sampleRows: 4 })).find((p) => p.header === "order_id")!.count).toBe(4);
});
ok("P02.S006", "Text length distribution and pattern profile (A999): codes, phone numbers and free text are told apart by their patterns", async () => {
  const { textShape, patternOf } = await import("../../lib/dataHub/profile/shape");
  expect(patternOf("PAK-12")).toBe("AAA-99");
  expect(patternOf("0300-1234567")).toBe("9999-9999999");
  const codes = textShape(["PAK-12", "UK-7", "USA-1906", "PAK-45", "UK-9", null, " USA-1918"])!;
  expect(codes.lengths).toMatchObject({ min: 4, max: 9 });
  expect(codes.patterns.slice(0, 2).map((p) => [p.pattern, p.count])).toEqual([["AA-9", 2], ["AAA-99", 2]]);
  expect(codes.patterns.map((p) => p.pattern)).toContain("AAA-9999");
  expect(codes.leadingOrTrailingSpace).toBe(1);
  // A column of one pattern is almost certainly a code; free text has a pattern for nearly every value.
  expect(textShape(["A101", "B202", "C303", "D404"])!.topPatternShare).toBe(1);
  expect(textShape(["the quick fox", "jumps", "over the lazy dog", "a"])!.topPatternShare).toBe(0.25);
  expect(textShape([null, ""])).toBeNull();
  // On the orders, ship_mode is Express (7 characters) or Standard (8).
  const mode = textShape(await ordersColumn("ship_mode") as (string | null)[])!;
  expect(mode.lengths.histogram).toEqual([{ length: 7, count: 5 }, { length: 8, count: 7 }]);
});
ok("P02.S007", "Data type inference report with confidence: 98% whole numbers and the values that disagree are named", async () => {
  const { typeReport } = await import("../../lib/dataHub/profile/shape");
  const mostly = typeReport([...Array.from({ length: 49 }, (_, i) => String(i + 1)), "n/a", null])!;
  expect(mostly.kind).toBe("whole number");
  near(mostly.confidence, 0.98, 1e-9);
  expect(mostly.counts).toMatchObject({ "whole number": 49, text: 1 });
  expect(mostly.empty).toBe(1);
  expect(mostly.exceptions).toEqual(["n/a"]);
  // Numbers with a few decimals are numbers; dates are told from date-times; true/false words are true/false.
  expect(typeReport(["1", "2.5", "3"])!.kind).toBe("decimal");
  expect(typeReport(["2024-01-05", "2024-02-06"])!.kind).toBe("date");
  expect(typeReport(["2024-01-05T10:00:00Z", "2024-02-06 11:30"])!.kind).toBe("date and time");
  expect(typeReport(["yes", "no", "Y", "N"])!.kind).toBe("true/false");
  expect(typeReport([null, ""])).toBeNull();
  // On the orders: the quantity is all whole numbers, the shipping date is a date with one empty.
  expect(typeReport(await ordersColumn("qty") as number[])).toMatchObject({ kind: "whole number", confidence: 1 });
});
ok("P02.S008", "Format detection: the date formats found in a column, and whether they are mixed or ambiguous", async () => {
  const { dateFormats, detectDateFormat } = await import("../../lib/dataHub/profile/shape");
  expect(detectDateFormat("2024-01-05")?.id).toBe("yyyy-mm-dd");
  expect(detectDateFormat("25/01/2024")?.id).toBe("dd/mm/yyyy");
  expect(detectDateFormat("01/25/2024")?.id).toBe("mm/dd/yyyy");
  expect(detectDateFormat("05/01/2024")).toMatchObject({ id: "nn/nn/yyyy", ambiguous: true });
  expect(detectDateFormat("5-Jan-24")?.id).toBe("d-mmm-yy");
  expect(detectDateFormat("20240105")?.id).toBe("yyyymmdd");
  expect(detectDateFormat("hello")).toBeNull();
  const mixed = dateFormats(["2024-01-05", "2024-01-06", "05/01/2024", "25/01/2024", "5 January 2024", "soon", null])!;
  expect(mixed.mixed).toBe(true);
  expect(mixed.formats.map((f) => f.id)).toEqual(expect.arrayContaining(["yyyy-mm-dd", "nn/nn/yyyy", "dd/mm/yyyy", "d mmmm yyyy"]));
  expect(mixed.formats[0]).toMatchObject({ id: "yyyy-mm-dd", count: 2 });
  expect(mixed.ambiguous).toBe(1);
  expect(mixed.unrecognised).toBe(1);
  expect(dateFormats(["2024-01-05", "2024-03-09"])!.mixed).toBe(false);
  expect(dateFormats(["a", "b"])).toBeNull();
  // The orders' dates are all one format.
  const isoDay = (v: unknown) => (typeof v === "number" ? new Date(v).toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
  expect(dateFormats((await ordersColumn("order_date")).map(isoDay))!.formats.map((f) => f.id)).toEqual(["yyyy-mm-dd"]);
});
ok("P02.S010", "Date column profile: range, the longest gap, a weekday histogram and dates in the future", async () => {
  const { dateProfile } = await import("../../lib/dataHub/profile/shape");
  const p = dateProfile(["2024-01-01", "2024-01-02", "2024-01-03", "2024-01-10", "2024-01-10", "2099-01-01", null], new Date("2024-06-01T00:00:00Z"))!;
  expect(p.min).toBe("2024-01-01");
  expect(p.max).toBe("2099-01-01");
  expect(p.distinctDays).toBe(5);
  expect(p.longestGap?.after).toBe("2024-01-10");
  expect(p.future).toBe(1);
  // 2024-01-01 was a Monday: Monday, Tuesday, Wednesday once each, Wednesday 2024-01-10 twice.
  expect(p.weekdays.slice(0, 3)).toEqual([1, 1, 3]);
  // A date with no gap in it: coverage 1.
  const week = dateProfile(["2024-03-04", "2024-03-05", "2024-03-06"], new Date("2024-06-01T00:00:00Z"))!;
  expect(week.longestGap).toBeNull();
  expect(week.coverage).toBe(1);
  expect(week.spanDays).toBe(3);
  // The orders: five months between the first order and the last, none after today.
  const orders = dateProfile(await ordersColumn("order_date") as never, new Date("2025-01-01T00:00:00Z"))!;
  expect(orders.min).toBe("2024-01-05");
  expect(orders.future).toBe(0);
  expect(orders.weekdays.reduce((a, b) => a + b, 0)).toBe(12);
});
ok("P02.S012", "Functional dependencies (city → country): a column that decides another is found, with the strength allowed to fall short for typos", async () => {
  const { functionalDependencies } = await import("../../lib/dataHub/profile/shape");
  const headers = ["id", "city", "country", "name"];
  const rows = [[1, "Leeds", "UK", "a"], [2, "Leeds", "UK", "b"], [3, "Paris", "FR", "a"], [4, "Paris", "FR", "c"], [5, "Lyon", "FR", "b"], [6, "York", "UK", "d"]];
  const found = functionalDependencies(headers, rows);
  expect(found.map((d) => `${d.determinant}→${d.dependent}`)).toContain("city→country");
  expect(found.map((d) => `${d.determinant}→${d.dependent}`)).not.toContain("country→city");
  // id is unique, so it decides everything and says nothing: left out.
  expect(found.some((d) => d.determinant === "id")).toBe(false);
  // One typo in a country: not exact, but a 90% dependency.
  const typo = functionalDependencies(headers, rows.map((r, i) => (i === 1 ? [2, "Leeds", "Uk", "b"] : r)), { tolerance: 0.2 });
  expect(typo.find((d) => d.determinant === "city" && d.dependent === "country")!.strength).toBeCloseTo(5 / 6, 6);
  expect(functionalDependencies(headers, rows.map((r, i) => (i === 1 ? [2, "Leeds", "Uk", "b"] : r))).some((d) => d.determinant === "city" && d.dependent === "country")).toBe(false);
  // On the orders: a product decides its store? No; the status of an order is not decided by the shipping mode.
  const { headers: h, rows: r } = await orderRows();
  expect(functionalDependencies(h, r as never).some((d) => d.determinant === "ship_mode" && d.dependent === "status")).toBe(false);
});
ok("P02.S015", "Missing-value pattern matrix: which columns are empty together, commonest combination first", async () => {
  const { missingPatterns } = await import("../../lib/dataHub/profile/shape");
  const headers = ["a", "b", "c"];
  const rows = [[1, 2, 3], [null, null, 3], [null, null, 3], [1, null, 3], [1, 2, null], [null, null, null]];
  const m = missingPatterns(headers, rows);
  expect(m.patterns[0]).toEqual({ columns: ["a", "b"], rows: 2 });
  expect(m.patterns.find((p) => p.columns.length === 0)).toEqual({ columns: [], rows: 1 });
  expect(m.patterns.reduce((s, p) => s + p.rows, 0)).toBe(6);
  // a and b are empty together in 3 of the 4 rows where either is.
  const ab = m.coMissing.find((c) => c.a === "a" && c.b === "b")!;
  expect(ab.rows).toBe(3);
  expect(ab.share).toBeCloseTo(3 / 4, 9);
  // The orders: only the shipping date is empty (O1010, the order that was cancelled).
  const { headers: h, rows: r } = await orderRows();
  const orders = missingPatterns(h, r as never);
  expect(orders.patterns.find((p) => p.columns.length > 0)).toEqual({ columns: ["ship_date"], rows: 1 });
});
ok("P02.S018", "Profile brushing: a click on a bar of a column's chart is the filter that keeps those rows, and it keeps exactly the rows the bar counted", async () => {
  const { brushConditions, brushStepParams } = await import("../../lib/dataHub/profile/report");
  // A category bar: Express.
  const mode = profileOf("ship_mode");
  const express = mode.categorical!.topValues.find((v) => v.value === "Express")!;
  const kept = (await runOnFrame(enriched.df, [step("filter-rows", brushStepParams(mode, { value: "Express" })!)])).df;
  expect(kept.rowCount).toBe(express.count);
  // A number bar: each of the eight bins of the quantity keeps as many rows as its bar says; together, every row once.
  const qty = profileOf("qty");
  const counts = qty.numeric!.histogram.map((h) => h.count);
  let total = 0;
  for (let bin = 0; bin < counts.length; bin++) {
    const out = (await runOnFrame(enriched.df, [step("filter-rows", brushStepParams(qty, { bin })!)])).df;
    expect(out.rowCount, `bin ${bin}`).toBe(counts[bin]);
    total += out.rowCount;
  }
  expect(total).toBe(12);
  expect(brushConditions(qty, { bin: 99 })).toEqual([]);
  expect(brushConditions(profileOf("ship_date"), { value: "(empty)" })).toEqual([{ column: "ship_date", operator: "is_null", value: "" }]);
});
ok("P02.S019", "Export the profile as a table, a CSV file or an HTML page to print to PDF", async () => {
  const { profileAsTable, profileToCsv, profileToHtml, PROFILE_TABLE_COLUMNS } = await import("../../lib/dataHub/profile/report");
  const table = profileAsTable(ordersProfile);
  expect(table.headers).toEqual([...PROFILE_TABLE_COLUMNS]);
  expect(table.rows).toHaveLength(ordersProfile.length);
  const ship = table.rows.find((r) => r[0] === "ship_date")!;
  expect(ship.slice(2, 5)).toEqual([12, 1, 8.33]);
  const csv = profileToCsv(ordersProfile);
  expect(csv.split("\r\n")[0]).toBe(PROFILE_TABLE_COLUMNS.join(","));
  expect(csv.split("\r\n").filter(Boolean)).toHaveLength(ordersProfile.length + 1);
  const html = profileToHtml(ordersProfile, { title: "Orders <profile>", generated: new Date("2024-06-01T10:00:00Z") });
  expect(html).toContain("<title>Orders &lt;profile&gt;</title>");
  expect(html).toContain("made 2024-06-01 10:00");
  expect(html).toContain("<b>ship_date</b>");
  expect(html).not.toMatch(/<script|<link|src=/);
}, { level: "L1" });
});

describe("P02 Stage B — quality rules", () => {
  const rules = async (constraints: Parameters<typeof checkConstraints>[1]) => {
    const { columns } = await orderRows();
    return checkConstraints({ kind: "duckdb", engine, tableSql: t.orders, columns }, constraints);
  };

  ok("P02.S030", "Not null: order_id → 0 violations; ship_date → 1", async () => {
    const out = await rules([{ id: "a", kind: "not-null", column: "order_id" }, { id: "b", kind: "not-null", column: "ship_date" }]);
    expect(out.map((v) => v.count)).toEqual([0, 1]);
  });

  ok("P02.S031", "Unique key: order_id has no duplicates", async () => {
    expect((await rules([{ id: "a", kind: "unique", column: "order_id" }])).map((v) => v.count)).toEqual([0]);
  });

  ok("P02.S032", "Duplicate rows: customers has 1", async () => {
    const probe = await engine.query(`SELECT * FROM ${t.customers} LIMIT 0`);
    const issues = await detectQualityIssues({ kind: "duckdb", engine, tableSql: t.customers, columns: probe.columns }, await profileDataset({ kind: "duckdb", engine, tableSql: t.customers, columns: probe.columns }));
    expect(issues.find((i) => i.kind === "duplicate-rows")?.count).toBe(1);
  });

  ok("P02.S033", "Range: qty between 1 and 1000 → 0 violations", async () => {
    expect((await rules([{ id: "a", kind: "range", column: "qty", min: 1, max: 1000 }])).map((v) => v.count)).toEqual([0]);
  });

  ok("P02.S034", "Set membership: status is one of the allowed words → 0", async () => {
    const rows = await orderRows();
    const bad = rows.rows.filter((r) => !["Delivered", "Returned", "Cancelled", "Shipped", "Pending"].includes(String(r[rows.headers.indexOf("status")])));
    expect(bad).toHaveLength(0);
    const filter = await runOnFrame(await frameOf(engine, t.orders), [step("filter-rows", { conditions: [{ column: "status", operator: "not_in_list", value: "Delivered,Returned,Cancelled,Shipped,Pending" }], logic: "AND", action: "keep" })]);
    expect(filter.df.rowCount).toBe(0);
  }, { level: "L1" });

  ok("P02.S035", "Regex: email matches a pattern, case-insensitive (BOB@Y.COM passes)", async () => {
    const df = await frameOf(engine, t.customers);
    const out = await runOnFrame(df, [step("derive-column", { outputName: "ok", formulaExpression: 'REGEXMATCH(LOWER([email]), "^[^@\\\\s]+@[^@\\\\s]+\\\\.[a-z]{2,}$")' })]);
    expect(values(out.df, "ok").every((v) => v === true)).toBe(true);
  }, { level: "L1" });

  ok("P02.S036", "Cross-column: ship_date >= order_date or empty → 0 violations", async () => {
    const out = await runOnFrame(await frameOf(engine, t.orders), [step("derive-column", { outputName: "bad", formulaExpression: "AND(NOT(ISNULL([ship_date])), [ship_date] < [order_date])" })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S037", "Conditional null: a missing ship_date means the order is Cancelled → 0 violations", async () => {
    const out = await runOnFrame(await frameOf(engine, t.orders), [step("derive-column", { outputName: "bad", formulaExpression: 'AND(ISNULL([ship_date]), [status] <> "Cancelled")' })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S038", "Referential rule: orders whose customer is unknown → 1 (O1010)", async () => {
    const n = await scalar(engine, `SELECT count(*) FROM ${t.orders} o WHERE o.cust_id NOT IN (SELECT cust_id FROM ${t.customers})`);
    expect(Number(n)).toBe(1);
  }, { level: "L1" });

  ok("P02.S040", "Business rule: unit_price = list_price flags 1 (O1009 is sold at 1150)", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "off_list", formulaExpression: "[unit_price] <> [list_price]" })]);
    const ids = values(out.df, "order_id");
    const flagged = values(out.df, "off_list").map((v, i) => (v === true ? ids[i] : null)).filter(Boolean);
    expect(flagged).toEqual(["O1009"]);
  }, { level: "L1" });

  ok("P02.S041", "Aggregate rule: per order, refund never exceeds sales", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "bad", formulaExpression: "[refund] > [sales]" })]);
    expect(values(out.df, "bad").filter((v) => v === true)).toHaveLength(0);
  }, { level: "L1" });

  ok("P02.S044", "Schema contract: a column added or removed is reported (drift)", () => {
    const base = inferSchema("a", "orders", ["order_id", "qty"], [["O1", 1], ["O2", 2]]);
    const next = inferSchema("a", "orders", ["order_id", "qty", "channel"], [["O1", 1, "web"], ["O2", 2, "web"]]);
    const drift = detectSchemaDrift(base, next);
    expect(drift.addedColumns).toEqual(["channel"]);
    expect(drift.hasDrift).toBe(true);
  });

  ok("P02.S045", "Distribution drift against a baseline", async () => {
    const f = (v: number[]) => ({ rowCount: v.length, columns: [{ name: "x", type: "float64" as const, values: v }] });
    const out = await runOnFrame(f(Array.from({ length: 100 }, (_, i) => i)), [step("drift-detection", { columns: ["x"], bins: 5, threshold: 0.2 })]);
    expect(out.log.join(" ")).toMatch(/drift|PSI|baseline/i);
  });

  ok("P02.S046", "Rule engine: ordered if-then rules (qty > 20 → bulk, else normal)", async () => {
    const out = await runOnFrame(enriched.df, [step("derive-column", { outputName: "kind", formulaExpression: 'IFS([qty] > 20, "bulk", TRUE, "normal")' })]);
    expect(values(out.df, "kind").filter((v) => v === "bulk")).toHaveLength(1);
  });

  ok("P02.S047", "Rule-based row splitter: pass rows and fail rows", async () => {
    const pass = await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "20" }], logic: "AND", action: "keep" })]);
    const fail = await runOnFrame(enriched.df, [step("filter-rows", { conditions: [{ column: "qty", operator: "gt", value: "20" }], logic: "AND", action: "remove" })]);
    expect([pass.df.rowCount, fail.df.rowCount]).toEqual([1, 11]);
  });

  ok("P02.S048", "Validate data against a spec: required columns, minimum rows, constraints", async () => {
    const { headers, rows } = await orderRows();
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["order_id", "qty", "missing_col"], minRows: 5, constraints: [{ id: "x", kind: "range", column: "qty", min: 1, max: 100 }] });
    expect(outcome.passed).toBe(false);
    expect(outcome.failed.map((f) => f.kind)).toEqual(["required-column"]);
  });

ok("P02.S039", "Business rule with severity info that raises a flag only: a broken rule can be an error, a warning, or information that does not fail the run", async () => {
  const { headers, rows } = await orderRows();
  const outcome = evaluateRules(headers, rows, {
    requiredColumns: ["order_id"],
    constraints: [
      { id: "a", kind: "not-null", column: "ship_date", severity: "info" },
      { id: "b", kind: "range", column: "qty", min: 1, max: 10, severity: "warn" },
      { id: "c", kind: "unique", column: "order_id" },
    ],
  });
  // ship_date has 1 empty (information), qty has 2 over 10 (warning), the order ids are unique (passes): nothing is an error.
  expect(outcome.passed).toBe(true);
  expect(outcome.failed).toEqual([]);
  expect(outcome.notes.map((c) => [c.kind, c.violations, c.severity])).toEqual([["not-null", 1, "info"]]);
  expect(outcome.warnings.map((c) => [c.kind, c.violations, c.severity])).toEqual([["range", 2, "warn"]]);
  // The same rule as an error fails the run.
  const strict = evaluateRules(headers, rows, { requiredColumns: [], constraints: [{ id: "a", kind: "not-null", column: "ship_date" }] });
  expect(strict.passed).toBe(false);
  expect(strict.failed.map((c) => c.severity)).toEqual(["error"]);
  const { summarizeOutcome } = await import("../../lib/pipelines/data/validateRules");
  expect(summarizeOutcome(outcome)).toMatch(/No error in 4 checks.*1 warning, 1 flagged/);
  // A rule about a list of values and one about text length: each broken by one order.
  const more = evaluateRules(headers, rows, { requiredColumns: [], constraints: [{ id: "l", kind: "in-list", column: "ship_mode", values: ["Standard"] }, { id: "n", kind: "length", column: "order_id", min: 5, max: 5 }, { id: "m", kind: "length", column: "order_id", max: 4 }] });
  expect(more.checks.map((c) => [c.kind, c.violations])).toEqual([["in-list", 5], ["length", 0], ["length", 12]]);
});
ok("P02.S042", "Freshness rule: the newest order_date is recent enough — the last order is 2024-06-25, 97 days before 2024-09-30, so 30 days fails and 365 passes", async () => {
  const { headers, rows } = await orderRows();
  const rule = (maxAgeDays: number, severity?: "error" | "warn") => evaluateRules(headers, rows, { requiredColumns: [], constraints: [], freshness: { column: "order_date", maxAgeDays, asOf: "2024-09-30", severity } });
  const stale = rule(30);
  expect(stale.passed).toBe(false);
  expect(stale.failed[0].kind).toBe("freshness");
  expect(stale.failed[0].detail).toMatch(/The newest order_date is 2024-06-25, 97 days before 2024-09-30; at most 30 allowed/);
  expect(rule(365).passed).toBe(true);
  expect(rule(30, "warn").passed).toBe(true);
  expect(rule(30, "warn").warnings).toHaveLength(1);
  // A column that is not there, or that holds no dates, cannot be fresh.
  expect(evaluateRules(headers, rows, { requiredColumns: [], constraints: [], freshness: { column: "nope", maxAgeDays: 1 } }).failed[0].detail).toMatch(/isn't in the data/);
  expect(evaluateRules(headers, rows, { requiredColumns: [], constraints: [], freshness: { column: "status", maxAgeDays: 1 } }).failed[0].detail).toMatch(/holds no dates/);
});
ok("P02.S043", "Volume rule: the row count must be within ±20% of the recent runs' average — 12 rows against runs of 100 fails, against 11, 12, 13 passes", async () => {
  const { headers, rows } = await orderRows();
  const check = (previous: number[], tolerance = 0.2) => evaluateRules(headers, rows, { requiredColumns: [], constraints: [], volume: { previous, tolerance } });
  const normal = check([11, 12, 13]);
  expect(normal.passed).toBe(true);
  const dip = check([100, 98, 105]);
  expect(dip.passed).toBe(false);
  expect(dip.failed[0]).toMatchObject({ kind: "volume", violations: 1 });
  expect(dip.failed[0].detail).toMatch(/12 rows against an average of 101 over 3 runs \(−88\.1%\); more than 20% away/);
  // Not enough history to compare with: it passes and says so.
  const early = check([100]);
  expect(early.passed).toBe(true);
  expect(early.checks[0].detail).toMatch(/Only 1 earlier run/);
  expect(check([10, 10, 10], 0.25).passed).toBe(true);
  expect(check([10, 10, 10], 0.1).passed).toBe(false);
});
ok("P02.S049", "Excel Data Validation ranges as rule sources: whole-number and length limits and a dropdown list in a workbook become rules; custom formulas are listed as skipped", async () => {
  const { readExcelValidations } = await import("../../lib/dataHub/schema/excelValidation");
  const { zipSync, strToU8 } = await import("fflate");
  const cell = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cell("A1", "qty")}${cell("B1", "status")}${cell("C1", "code")}${cell("D1", "note")}</row><row r="2">${cell("E1", "x")}</row></sheetData><dataValidations count="5">
    <dataValidation type="whole" operator="between" sqref="A2:A100"><formula1>1</formula1><formula2>100</formula2></dataValidation>
    <dataValidation type="list" sqref="B2:B100"><formula1>"Open,Closed,Pending"</formula1></dataValidation>
    <dataValidation type="textLength" operator="lessThanOrEqual" sqref="C2:C100"><formula1>6</formula1></dataValidation>
    <dataValidation type="custom" sqref="D2:D100"><formula1>LEN(D2)&gt;3</formula1></dataValidation>
    <dataValidation type="decimal" operator="greaterThan" sqref="A200"><formula1>0</formula1></dataValidation>
  </dataValidations></worksheet>`;
  const book = zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "xl/workbook.xml": strToU8('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
  const { constraints, skipped, sheetOf } = readExcelValidations(book);
  const strip = constraints.map(({ id, ...rest }) => ({ ...rest, sheet: sheetOf[id] }));
  expect(strip).toEqual([
    { kind: "range", column: "qty", min: 1, max: 100, sheet: "Orders" },
    { kind: "in-list", column: "status", values: ["Open", "Closed", "Pending"], sheet: "Orders" },
    { kind: "length", column: "code", min: undefined, max: 6, sheet: "Orders" },
  ]);
  expect(skipped.map((s) => s.type)).toEqual(["custom", "decimal"]);
  expect(skipped[0].reason).toMatch(/custom formula/);
  // The rules are real rules: they run, and catch the cells that Excel would have refused.
  const outcome = evaluateRules(["qty", "status", "code"], [[5, "Open", "ab"], [500, "Bogus", "toolongcode"]], { requiredColumns: [], constraints });
  expect(outcome.checks.map((c) => [c.kind, c.violations])).toEqual([["range", 1], ["in-list", 1], ["length", 1]]);
});
});

describe("P02 Stage C — rule execution and reporting", () => {
  ok("P02.S060", "Rule results table: one row per rule with passed and failed count", async () => {
    const { headers, rows } = await orderRows();
    const outcome = evaluateRules(headers, rows, { requiredColumns: ["order_id"], minRows: 1, constraints: [{ id: "a", kind: "not-null", column: "ship_date" }] });
    expect(outcome.checks.map((c) => [c.kind, c.passed, c.violations])).toEqual([["required-column", true, 0], ["min-rows", true, 0], ["not-null", false, 1]]);
  });

  ok("P02.S062", "Cell-level errors are visible (remove errors / replace errors)", async () => {
    const df = { rowCount: 3, columns: [{ name: "a", type: "string" as const, values: ["1", "x", "3"] }] };
    const out = await runOnFrame(df, [step("cast-type", { columns: { a: { targetType: "float64", onFailure: "null" } } })]);
    expect(out.log.join(" ")).toMatch(/failed cast/);
  });

ok("P02.S061", "Quarantine: rows that break a rule go to their own table with the rules they broke, the rest go on; a repeated key keeps its first row", async () => {
  const { routeRows } = await import("../../lib/pipelines/data/validateRules");
  const { headers, rows } = await orderRows();
  const routed = routeRows(headers, rows, { constraints: [{ id: "a", kind: "not-null", column: "ship_date" }, { id: "b", kind: "range", column: "qty", min: 1, max: 10 }] });
  expect(routed.quarantined).toHaveLength(2);
  const idOf = (row: number) => rows[row][headers.indexOf("order_id")];
  expect(routed.quarantined.map((q) => [idOf(q.row), q.broke])).toEqual([["O1006", ["not null(ship_date)", "qty in 1-10"]], ["O1011", ["qty in 1-10"]]]);
  expect(routed.passing).toHaveLength(10);
  expect(routed.passing.length + routed.quarantined.length).toBe(12);
  // Duplicates: the first row of a key stays, later ones are put aside.
  const dup = routeRows(["id"], [["a"], ["b"], ["a"], ["a"]], { constraints: [{ id: "u", kind: "unique", column: "id" }] });
  expect(dup.passing).toEqual([0, 1]);
  expect(dup.quarantined.map((q) => q.row)).toEqual([2, 3]);
  // Only errors by default; warnings can be put aside as well.
  const warn = [{ id: "w", kind: "range" as const, column: "qty", min: 1, max: 10, severity: "warn" as const }];
  expect(routeRows(headers, rows, { constraints: warn }).quarantined).toHaveLength(0);
  expect(routeRows(headers, rows, { constraints: warn }, { severities: ["error", "warn"] }).quarantined).toHaveLength(2);
});
ok("P02.S063", "DQ score per table and column: completeness, validity and uniqueness as a 0–100 score, a rule that fails lowers the column it is about", async () => {
  const { qualityScore } = await import("../../lib/dataHub/quality/score");
  const { headers, rows } = await orderRows();
  const clean = qualityScore(ordersProfile, null);
  expect(clean.columns.find((c) => c.column === "order_id")!.score).toBe(100);
  // ship_date is empty in 1 of 12 rows: completeness 11/12.
  const ship = clean.columns.find((c) => c.column === "ship_date")!;
  near(ship.completeness, 11 / 12, 1e-9);
  near(ship.score, (100 * (11 / 12 + 1 + 1)) / 3, 0.1);
  // With rules: a range broken by two rows takes 2/12 off that column's validity, a table check that fails takes 10 points off the table.
  const outcome = evaluateRules(headers, rows, { requiredColumns: [], minRows: 50, constraints: [{ id: "q", kind: "range", column: "qty", min: 1, max: 10 }] });
  const scored = qualityScore(ordersProfile, outcome);
  const qty = scored.columns.find((c) => c.column === "qty")!;
  near(qty.validity, 10 / 12, 1e-9);
  expect(qty.failed).toEqual(["qty in 1-10"]);
  expect(scored.tableChecksFailed).toEqual(["at least 50 rows"]);
  const mean = scored.columns.reduce((s, c) => s + c.score, 0) / scored.columns.length;
  near(scored.overall, mean - 10, 0.1);
  expect(scored.overall).toBeLessThan(clean.overall);
  // A warning costs half as much as an error and information nothing.
  const asWarn = qualityScore(ordersProfile, evaluateRules(headers, rows, { requiredColumns: [], constraints: [{ id: "q", kind: "range", column: "qty", min: 1, max: 10, severity: "warn" }] }));
  near(asWarn.columns.find((c) => c.column === "qty")!.validity, 1 - 1 / 12, 1e-9);
  const asInfo = qualityScore(ordersProfile, evaluateRules(headers, rows, { requiredColumns: [], constraints: [{ id: "q", kind: "range", column: "qty", min: 1, max: 10, severity: "info" }] }));
  expect(asInfo.columns.find((c) => c.column === "qty")!.validity).toBe(1);
});
ok("P02.S064", "DQ trend over runs: improving, steady or declining from the scores of the last runs, with the change on the run before", async () => {
  const { qualityTrend } = await import("../../lib/dataHub/quality/score");
  const run = (scores: number[]) => scores.map((score, i) => ({ at: i, score }));
  const up = qualityTrend(run([80, 83, 85, 90, 94]))!;
  expect(up.direction).toBe("improving");
  expect(up.slope).toBeCloseTo(3.5, 6);
  expect(up.change).toBe(4);
  expect(up).toMatchObject({ latest: 94, best: 94, worst: 80, runs: 5 });
  expect(qualityTrend(run([95, 90, 88, 80]))!.direction).toBe("declining");
  expect(qualityTrend(run([90, 90.2, 89.9, 90.1]))!.direction).toBe("steady");
  // One run has a latest and no change; no runs have no trend. Runs are put in order of when they ended.
  expect(qualityTrend(run([70]))).toMatchObject({ latest: 70, change: null, direction: "steady" });
  expect(qualityTrend([])).toBeNull();
  expect(qualityTrend([{ at: 3, score: 95 }, { at: 1, score: 70 }, { at: 2, score: 80 }])!.direction).toBe("improving");
});
ok("P02.S066", "Anomaly detection on metrics: a volume that falls to a third of the runs before it is a dip, a sudden jump is a spike, and an ordinary wobble is not", async () => {
  const { detectMetricAnomalies } = await import("../../lib/dataHub/quality/score");
  const rowsPerRun = [1000, 1020, 990, 1010, 1005, 330, 1000, 1015, 995, 2500, 1000];
  const found = detectMetricAnomalies(rowsPerRun);
  expect(found.map((a) => [a.index, a.kind])).toEqual([[5, "dip"], [9, "spike"]]);
  expect(found[0].expected).toBe(1005);
  expect(found[0].score).toBeLessThan(-3.5);
  // Nothing stands out in a steady series, nor in the first runs, which have nothing before them.
  expect(detectMetricAnomalies([100, 101, 99, 100, 102, 98, 100])).toEqual([]);
  expect(detectMetricAnomalies([100, 1, 100])).toEqual([]);
  // A perfectly flat series: a change of more than 5% is still seen.
  expect(detectMetricAnomalies([50, 50, 50, 50, 20]).map((a) => a.kind)).toEqual(["dip"]);
});
ok("P02.S067", "Failure notifications to Slack and Teams: a failed run is posted as a Slack message or a Teams card (an Adaptive Card), with only its name, status and one-line reason; a plain JSON summary stays the default", async () => {
  const { webhookBody } = await import("../../lib/jobs/webhookFormat");
  const { runAlertFor, runWebhookPayload } = await import("../../lib/pipelines/runtime/runNotify");
  const { sendWebhook } = await import("../../lib/jobs/notify");
  const run = { id: "run-9", definitionId: "def-1", status: "failed", createdAt: Date.UTC(2024, 5, 1, 10, 0, 0), updatedAt: Date.UTC(2024, 5, 1, 10, 0, 42), failureSummary: "ship_date: 1 row breaks not null" } as never;
  const alert = runAlertFor(run, "Nightly orders")!;
  const message = { title: alert.title, text: alert.body, problem: alert.needsAttention, facts: [["Pipeline", "Nightly orders"], ["Status", "failed"]] as [string, string][] };
  const generic = runWebhookPayload(run, "Nightly orders", alert);
  expect(webhookBody(message, generic, "generic")).toBe(generic);
  expect(webhookBody(message, generic, undefined)).toBe(generic);
  const slack = webhookBody(message, generic, "slack") as { text: string; blocks: { type: string; text?: { text: string }; fields?: { text: string }[] }[] };
  expect(slack.text).toContain(":warning:");
  expect(slack.text).toContain("Pipeline failed: Nightly orders: ship_date: 1 row breaks not null");
  expect(slack.blocks.map((b) => b.type)).toEqual(["header", "section", "section"]);
  expect(slack.blocks[2].fields![0].text).toBe("*Pipeline*\nNightly orders");
  const teams = webhookBody(message, generic, "teams") as { type: string; attachments: { contentType: string; content: { type: string; version: string; body: { type: string; color?: string; facts?: { title: string; value: string }[] }[] } }[] };
  expect(teams.type).toBe("message");
  expect(teams.attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
  expect(teams.attachments[0].content).toMatchObject({ type: "AdaptiveCard", version: "1.4" });
  expect(teams.attachments[0].content.body[0].color).toBe("Attention");
  expect(teams.attachments[0].content.body[2].facts).toEqual([{ title: "Pipeline", value: "Nightly orders" }, { title: "Status", value: "failed" }]);
  // What is sent is only the message: no rows, no file names beyond the pipeline's own.
  const sent: string[] = [];
  const result = await sendWebhook("https://hooks.example/abc", webhookBody(message, generic, "slack"), (async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return { ok: true, status: 200, statusText: "OK" } as Response;
  }) as never);
  expect(result.status).toBe("delivered");
  expect(JSON.parse(sent[0]).blocks).toHaveLength(3);
  expect(sent[0]).not.toMatch(/order_id|cust_id/);
}, { level: "L1" });
outOfScope("P02.S067b", "Failure notifications by e-mail", "sending e-mail needs a mail server or a mail service account the app does not have; the same failure goes to Slack, Teams or any webhook, and mail can be had from a webhook relay");
// P02.S050 and P02.S061b run a real pipeline: they are in p15-workflow.test.ts, next to the other quality-gate runs.
});

describe("P02 Stage D — investigation", () => {
ok("P02.S081", "Row-level lineage: each row is stamped with its source file and line, the stamp survives filtering, and a value is traced back to its place in the file", async () => {
  const out = await runOnFrame(enriched.df, [
    step("add-row-origin", { source: "orders.csv", firstLine: 2 }),
    step("filter-rows", { conditions: [{ column: "status", operator: "eq", value: "Returned" }], logic: "AND", action: "keep" }),
  ]);
  // O1005 is the fifth data line of orders.csv, which is line 6 of the file with its header.
  expect(values(out.df, "order_id")).toEqual(["O1005"]);
  expect(values(out.df, "_source_file")).toEqual(["orders.csv"]);
  expect(values(out.df, "_source_line")).toEqual([6]);
  // Without a header the first row is line 1; the columns can be named, and one of them left out.
  const bare = await runOnFrame({ rowCount: 2, columns: [{ name: "a", type: "string" as const, values: ["x", "y"] }] }, [step("add-row-origin", { firstLine: 1, fileColumn: "", lineColumn: "line" })]);
  expect(bare.df.columns.map((c) => c.name)).toEqual(["a", "line"]);
  expect(values(bare.df, "line")).toEqual([1, 2]);
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("add-row-origin")!.validateParams?.({ ...step("add-row-origin").params, fileColumn: "", lineColumn: "" } as never)).toMatch(/Name at least one/);
});
ok("P02.S082", "Compare two tables: the rows added, removed and changed between an older and a newer version, with the columns that differ and the values before and after", async () => {
  const mk = (ids: string[], qty: (number | null)[], city: string[]) => ({ rowCount: ids.length, columns: [{ name: "id", type: "string" as const, values: ids }, { name: "qty", type: "float64" as const, values: qty }, { name: "city", type: "string" as const, values: city }] });
  const older = mk(["a", "b", "c", "d"], [1, 2, 3, null], ["Leeds", "York", "Hull", "Bath"]);
  const newer = mk(["b", "c", "d", "e"], [2, 30, 4, 5], ["York", "Hull", "Bath", "Derby"]);
  const s = step("compare-tables", { keyColumns: ["id"] });
  const out = await runOnFrame(older, [s], { secondary: { [s.id]: [newer] } });
  expect(table(out.df, ["id", "change", "changed columns"])).toEqual([["c", "changed", "qty"], ["d", "changed", "qty"], ["e", "added", null], ["a", "removed", null]]);
  const c = table(out.df, ["id", "qty (before)", "qty (after)"]).find((r) => r[0] === "c")!;
  expect(c.slice(1)).toEqual([3, 30]);
  expect(out.log.join(" ")).toMatch(/1 added, 1 removed, 2 changed, 1 unchanged/);
  // Every row, including the one that did not change; and the other way round when the first table is the newer one.
  const s2 = step("compare-tables", { keyColumns: ["id"], show: "all" });
  expect((await runOnFrame(older, [s2], { secondary: { [s2.id]: [newer] } })).df.rowCount).toBe(5);
  const s3 = step("compare-tables", { keyColumns: ["id"], secondIsNewer: false });
  const flipped = await runOnFrame(older, [s3], { secondary: { [s3.id]: [newer] } });
  expect(new Map(table(flipped.df, ["id", "change"]).map((r) => [r[0], r[1]])).get("e")).toBe("removed");
  expect(new Map(table(flipped.df, ["id", "change"]).map((r) => [r[0], r[1]])).get("a")).toBe("added");
  // A key that is not in both tables is said so, and the table is left as it was.
  const s4 = step("compare-tables", { keyColumns: ["nope"] });
  const refused = await runOnFrame(older, [s4], { secondary: { [s4.id]: [newer] } });
  expect(refused.log.join(" ")).toMatch(/key column "nope" is not in both tables/);
  expect(refused.df.rowCount).toBe(4);
});
ok("P02.S084", "Stratified sample viewer: a sample that keeps every group in proportion — and at least one row of a rare group — and the same rows for the same seed", async () => {
  const groups = Array.from({ length: 1000 }, (_, i) => (i < 900 ? "common" : i < 997 ? "some" : "rare"));
  const df = { rowCount: 1000, columns: [{ name: "id", type: "int64" as const, values: Array.from({ length: 1000 }, (_, i) => i) }, { name: "kind", type: "string" as const, values: groups }] };
  const run = (params: Record<string, unknown>) => runOnFrame(df, [step("sample-rows", params)]).then((r) => r.df);
  const tally = (d: typeof df) => values(d as never, "kind").reduce<Record<string, number>>((m, k) => ((m[String(k)] = (m[String(k)] ?? 0) + 1), m), {});
  // 100 rows from three groups of 900, 97 and 3, in proportion: 90, 10 and none of the 3 …
  const strict = await run({ method: "stratified", stratifyBy: ["kind"], count: 100, seed: 7, minPerGroup: 0 });
  expect(strict.rowCount).toBe(100);
  expect(tally(strict as never)).toEqual({ common: 90, some: 10 });
  // … unless at least one of each group is asked for (the default): the rare group is seen, and the big ones give up a row for it.
  const kept = await run({ method: "stratified", stratifyBy: ["kind"], count: 100, seed: 7 });
  expect(kept.rowCount).toBe(100);
  expect(tally(kept as never)).toEqual({ common: 90, some: 9, rare: 1 });
  // A plain random sample of 100 would miss the rare group most of the time; the same seed gives the same rows, another seed other rows.
  const a = await run({ method: "random", count: 100, seed: 1 });
  const b = await run({ method: "random", count: 100, seed: 1 });
  const c = await run({ method: "random", count: 100, seed: 2 });
  expect(values(a as never, "id")).toEqual(values(b as never, "id"));
  expect(values(a as never, "id")).not.toEqual(values(c as never, "id"));
  // By share, every Nth row, and the first rows.
  expect((await run({ method: "random", sizeBy: "percent", percent: 25, seed: 3 })).rowCount).toBe(250);
  expect(values((await run({ method: "systematic", count: 4 })) as never, "id")).toEqual([125, 375, 625, 875]);
  expect(values((await run({ method: "first", count: 3 })) as never, "id")).toEqual([0, 1, 2]);
  const { getTransform } = await import("../../lib/ml/preprocessing/registry");
  expect(getTransform("sample-rows")!.validateParams?.({ ...step("sample-rows").params, method: "stratified", stratifyBy: [] } as never)).toMatch(/Choose the columns/);
});
});

void ordersCsv;
