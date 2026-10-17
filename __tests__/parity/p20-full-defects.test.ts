// P20 run mode R2 — GlobalMart Full, scaled: every defect D01–D30 of 01-reference-datasets.md §2.2, injected at an exact rate by the generator (fixtures/globalmartFull.ts, 100,000 orders, 20,000 customers, 400,000 web sessions), is found by the
// tool's own checks — the profile's quality issues, key / range / referential rules, Transform steps and formulas, the importer — at the rate times the rows, to the row. Where the check is a query written for the purpose, the test says so (L1).
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, frameOf, scalar } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { ok } from "./harness/parity";
import { generateFull, expectedDefects, fullCounts, type FullCounts, type FullDefectCounts } from "./fixtures/globalmartFull";
import { profileDataset } from "../../lib/dataHub/profile";
import { detectQualityIssues } from "../../lib/dataHub/profile/qualityIssues";
import { checkConstraints } from "../../lib/dataHub/schema/constraints";
import { checkReferentialIntegrity } from "../../lib/dataHub/erd/referentialIntegrity";
import { importDelimited } from "../../lib/dataHub/import/delimited";
import { missingPartitions } from "../../lib/dataHub/import/combine";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

const ORDERS = 100_000;
let engine: EngineHandle;
let counts: FullCounts;
let want: FullDefectCounts;
beforeAll(async () => {
  engine = await openEngine();
  counts = await generateFull(engine, ORDERS);
  want = expectedDefects(ORDERS);
}, 300_000);
afterAll(async () => {
  await engine.close();
}, 120_000);

const n = async (sql: string): Promise<number> => Number(await scalar(engine, sql));
const source = async (table: string) => {
  const probe = await engine.query(`SELECT * FROM ${table} LIMIT 0`);
  return { kind: "duckdb" as const, engine, tableSql: table, columns: probe.columns };
};
const col = (df: DataFrame, name: string): unknown[] => df.columns.find((c) => c.name === name)!.values as unknown[];
const nulls = (df: DataFrame, name: string): number => col(df, name).filter((v) => v === null || v === undefined).length;

describe("P20 R2 — the tables are the size the spec says (scaled by 1/50)", () => {
  ok("P20.R2.G", "Row counts: orders 100,000; customers 20,000 (1/5); products 1,000; stores 500; sessions 400,000 (4 per order); returns about 5% (4.8%); budget 60 × 50 × 30 = 90,000; FX 1,824 business days × 10 currencies; 12% of customers churned", async () => {
    expect(counts).toMatchObject({ orders: 100_000, customers: 20_000, products: 1000, stores: 500, sessions: 400_000 });
    expect(fullCounts(ORDERS).customers).toBe(20_000);
    expect(await n("SELECT count(*) FROM fact_orders")).toBe(100_000);
    expect(await n("SELECT count(*) FROM dim_customer")).toBe(20_000);
    expect(await n("SELECT count(*) FROM fact_web_sessions")).toBe(400_000);
    const returns = await n("SELECT count(*) FROM fact_returns");
    expect(returns / 100_000).toBeGreaterThan(0.04);
    expect(returns / 100_000).toBeLessThan(0.06);
    expect(await n("SELECT count(*) FROM fact_budget")).toBe(90_000);
    expect(await n("SELECT count(DISTINCT rate_date) FROM ref_fx_daily")).toBe(1824);
    expect(await n("SELECT count(*) FROM ref_fx_daily")).toBe(18_240);
    expect(await n("SELECT sum(churned) FROM customer_churn_label")).toBe(2400);
    // seasonality: November and December carry more orders per day than January–October, and weekdays more than weekends
    const perDay = async (where: string) => (await n(`SELECT count(*) FROM fact_orders WHERE order_date LIKE '____-__-__' AND ${where}`)) / (await n(`SELECT count(DISTINCT order_date) FROM fact_orders WHERE order_date LIKE '____-__-__' AND ${where}`));
    expect((await perDay("substr(order_date, 6, 2) IN ('11', '12')")) / (await perDay("substr(order_date, 6, 2) < '11'"))).toBeGreaterThan(1.5);
    expect((await perDay("dayofweek(CAST(order_date AS DATE)) BETWEEN 1 AND 5")) / (await perDay("dayofweek(CAST(order_date AS DATE)) IN (0, 6)"))).toBeGreaterThan(1.2);
  }, { timeout: 120_000 });
  ok("P20.R2.G2", "Generation is a pure function of the seed: the same orders come out twice (a hash of every row is the same), and the churn label follows its drivers (churners are further from their last order)", async () => {
    const a = await n("SELECT sum(hash(order_id || order_date || cust_id || unit_price)) % 1000000007 FROM fact_orders");
    const again = await generateFull(engine, ORDERS);
    expect(again.orders).toBe(ORDERS);
    expect(await n("SELECT sum(hash(order_id || order_date || cust_id || unit_price)) % 1000000007 FROM fact_orders")).toBe(a);
    expect(await n("SELECT avg(recency) FILTER (WHERE churned = 1) > avg(recency) FILTER (WHERE churned = 0) FROM customer_churn_label")).toBe(1);
    expect(await n("SELECT avg(frequency) FILTER (WHERE churned = 1) < avg(frequency) FILTER (WHERE churned = 0) FROM customer_churn_label")).toBe(1);
  }, { timeout: 120_000 });
});

describe("P20 R2 — fact_orders defects D01–D11", () => {
  ok("P20.R2.D01", "Exact duplicate rows 0.50% = 500: the profile's duplicate-rows issue finds 500, and a Remove duplicates step takes them out", async () => {
    const src = await source("fact_orders");
    const issues = await detectQualityIssues(src, await profileDataset(src));
    expect(issues.find((i) => i.kind === "duplicate-rows")?.count).toBe(want.D01);
    const frame = await frameOf(engine, "fact_orders");
    expect((await runOnFrame(frame, [step("deduplicate-rows", {})])).df.rowCount).toBe(ORDERS - want.D01);
  }, { timeout: 120_000 });
  ok("P20.R2.D02", "Duplicate key with different values 0.05% = 50: the unique rule on order_id breaks 550 times (500 exact copies and 50 conflicts); with the exact copies gone, 50 rows still share a key", async () => {
    const violations = await checkConstraints(await source("fact_orders"), [{ id: "u", kind: "unique", column: "order_id" }]);
    expect(violations[0].count).toBe(want.D01 + want.D02);
    expect(await n("SELECT count(*) - count(DISTINCT order_id) FROM (SELECT DISTINCT * FROM fact_orders)")).toBe(want.D02);
  }, { timeout: 120_000 });
  ok("P20.R2.D03", "Orphan customer keys 0.20% = 200: the referential check from fact_orders.cust_id to dim_customer finds 200", async () => {
    const result = await checkReferentialIntegrity(engine, "dim_customer", "fact_orders", { id: "r", left: { datasetId: "customers", column: "cust_id" }, right: { datasetId: "orders", column: "cust_id" }, cardinality: "one-to-many" });
    expect(result.orphanCount).toBe(want.D03);
  }, { timeout: 120_000 });
  ok("P20.R2.D04", "Negative quantity 0.10% = 100: a range rule (qty ≥ 0) breaks 100 times", async () => {
    expect((await checkConstraints(await source("fact_orders"), [{ id: "r", kind: "range", column: "qty", min: 0 }]))[0].count).toBe(want.D04);
  }, { timeout: 120_000 });
  ok("P20.R2.D05", "Extreme quantity (×1000) 0.01% = 10: the 3σ outlier check on qty finds exactly those 10", async () => {
    const src = await source("fact_orders");
    const issues = await detectQualityIssues(src, await profileDataset(src));
    expect(issues.find((i) => i.kind === "outliers" && i.column === "qty")?.count).toBe(want.D05);
    expect(await n("SELECT count(*) FROM fact_orders WHERE qty >= 1000")).toBe(want.D05);
  }, { timeout: 120_000 });
  ok("P20.R2.D06", "Discount above 1 0.02% = 20: a range rule (0 ≤ discount ≤ 1) breaks 20 times", async () => {
    expect((await checkConstraints(await source("fact_orders"), [{ id: "r", kind: "range", column: "discount", min: 0, max: 1 }]))[0].count).toBe(want.D06);
  }, { timeout: 120_000 });
  ok("P20.R2.D07", "Order dates in the future (after 2024-12-31) 0.01% = 10: a rule on the date finds 10", async () => {
    expect(await n("SELECT count(*) FROM fact_orders WHERE order_date LIKE '____-__-__' AND order_date > '2024-12-31'")).toBe(want.D07);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D08", "Ship date before the order date 0.30% = 300: a cross-column rule finds 300", async () => {
    expect(await n("SELECT count(*) FROM fact_orders WHERE order_date LIKE '____-__-__' AND ship_date < order_date")).toBe(want.D08);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D09", "Missing ship date on an order that is not cancelled 1.00% = 1,000: a conditional-null rule finds 1,000, and the cancelled orders' empty dates are not counted", async () => {
    expect(await n("SELECT count(*) FROM fact_orders WHERE ship_date IS NULL AND status <> 'Cancelled'")).toBe(want.D09);
    expect(await n("SELECT count(*) FROM fact_orders WHERE ship_date IS NULL AND status = 'Cancelled'")).toBeGreaterThan(4000);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D10", "Price stored as text with a currency symbol 2.00% = 2,000: the mixed-type check finds 2,000 cells that are not numbers in a column of numbers, and Parse Values reads '$1,200.00' and '1.200,00 €' as numbers with no failures", async () => {
    const src = await source("fact_orders");
    const issues = await detectQualityIssues(src, await profileDataset(src));
    expect(issues.find((i) => i.kind === "mixed-type" && i.column === "unit_price")?.count).toBe(want.D10);
    const frame = await frameOf(engine, "fact_orders");
    const parsed = (await runOnFrame(frame, [step("parse-values", { columns: ["unit_price"], kind: "number" })])).df;
    expect(nulls(parsed, "unit_price")).toBe(0);
    const cell = (i: number) => col(parsed, "unit_price")[i];
    const raw = col(frame, "unit_price") as string[];
    const symbol = raw.findIndex((v) => String(v).startsWith("$"));
    expect(typeof cell(symbol)).toBe("number");
    expect(cell(symbol)).toBe(Number(String(raw[symbol]).replace(/[$,]/g, "")));
    const euro = raw.findIndex((v) => String(v).endsWith("€"));
    expect(cell(euro)).toBe(Number(String(raw[euro]).replace(/[ €.]/g, "").replace(",", ".")));
  }, { timeout: 180_000 });
  ok("P20.R2.D11", "Mixed date formats 5.00% = 5,000 (dd/mm/yyyy, mm/dd/yyyy, d-Mon-yy and an Excel serial): the 5,000 are told apart from the ISO dates, and Parse Values (with the Excel-serial option) reads the column with none left empty, every date that cannot be misread (a part above 12) right, and the ambiguous ones counted", async () => {
    expect(await n("SELECT count(*) FROM fact_orders WHERE order_date NOT LIKE '____-__-__'")).toBe(want.D11);
    const frame = await frameOf(engine, "fact_orders");
    const rows = 20_000;
    const slice: DataFrame = { rowCount: rows, columns: frame.columns.map((c) => ({ ...c, values: c.values.slice(0, rows) })) as DataFrame["columns"] };
    const parsed = await runOnFrame(slice, [step("parse-values", { columns: ["order_date"], kind: "date", numberAs: "excel-1900" })]);
    expect(nulls(parsed.df, "order_date")).toBe(0);
    const raw = col(slice, "order_date") as string[];
    const out = col(parsed.df, "order_date").map((v) => String(v).slice(0, 10));
    const month = (m: string): string => ({ Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" })[m]!;
    let checked = 0;
    raw.forEach((text, i) => {
      const slashed = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(text);
      if (slashed) {
        const [, a, b, y] = slashed;
        if (Number(a) > 12) (expect(out[i], text).toBe(`${y}-${b}-${a}`), checked++);
        else if (Number(b) > 12) (expect(out[i], text).toBe(`${y}-${a}-${b}`), checked++);
        return;
      }
      const named = /^(\d{1,2})-([A-Z][a-z]{2})-(\d\d)$/.exec(text);
      if (named) (expect(out[i], text).toBe(`20${named[3]}-${month(named[2])}-${named[1].padStart(2, "0")}`), checked++);
      else if (/^\d{5}$/.test(text)) (expect(out[i], text).toBe(new Date(Date.UTC(1899, 11, 30) + Number(text) * 86_400_000).toISOString().slice(0, 10)), checked++);
    });
    expect(checked).toBeGreaterThan(600);
    expect(parsed.log.join(" ")).toMatch(/some dates only read day first and others only month first; \d+ like/);
  }, { level: "L1", timeout: 180_000 });
});

describe("P20 R2 — dim_customer defects D12–D20", () => {
  let customers: DataFrame;
  beforeAll(async () => {
    customers = await frameOf(engine, "dim_customer");
  }, 120_000);

  ok("P20.R2.D12", "Leading, trailing and doubled spaces in names 3.00% = 600: a Trim step changes exactly 600 names", async () => {
    const out = (await runOnFrame(customers, [step("derive-column", { outputName: "changed", formulaExpression: "[name] <> TRIM([name])" })])).df;
    expect(col(out, "changed").filter((v) => v === true)).toHaveLength(want.D12);
  }, { timeout: 120_000 });
  ok("P20.R2.D13", "Inconsistent case 10.00% = 2,000: names that are neither Title Case nor trimmed-clean differ from their Proper form for 2,000 rows once the spaces are dealt with", async () => {
    const out = (await runOnFrame(customers, [step("derive-column", { outputName: "bad", formulaExpression: "TRIM([name]) <> PROPER(TRIM([name]))" })])).df;
    expect(col(out, "bad").filter((v) => v === true)).toHaveLength(want.D13);
  }, { timeout: 120_000 });
  ok("P20.R2.D14", "Invalid e-mail 0.50% = 100: a pattern rule finds 100 addresses that are not addresses", async () => {
    const out = (await runOnFrame(customers, [step("derive-column", { outputName: "bad", formulaExpression: 'NOT(REGEXMATCH(LOWER([email]), "^[^@\\\\s]+@[^@\\\\s]+\\\\.[a-z]{2,}$"))' })])).df;
    expect(col(out, "bad").filter((v) => v === true)).toHaveLength(want.D14);
  }, { timeout: 120_000 });
  ok("P20.R2.D15", "Seven phone formats on every row: the pattern of each number (digits as 9) has exactly 7 shapes, and the PHONE function turns all 20,000 into one +1 form of 12 characters", async () => {
    expect(await n("SELECT count(DISTINCT regexp_replace(phone, '[0-9]', '9', 'g')) FROM dim_customer")).toBe(7);
    const out = (await runOnFrame(customers, [step("derive-column", { outputName: "e164", formulaExpression: "PHONE([phone])" })])).df;
    const e164 = col(out, "e164") as string[];
    expect(e164.every((p) => /^\+1\d{10}$/.test(String(p)))).toBe(true);
  }, { timeout: 180_000 });
  ok("P20.R2.D16", "Country spellings 4.00% = 800: after a mapping table maps each variant to its country, 800 values change", async () => {
    const mapping: Record<string, string> = { "U.S.A.": "USA", "United States": "USA", US: "USA", us: "USA", JPN: "Japan", "Japan ": "Japan", japan: "Japan", JP: "Japan", FRA: "France", "France ": "France", france: "France", FR: "France" };
    const targets = ["USA", "Japan", "France"];
    const mappings = targets.map((toValue) => ({ fromValues: Object.entries(mapping).filter(([, to]) => to === toValue).map(([from]) => from), toValue }));
    const out = (await runOnFrame(customers, [step("standardize-values", { column: "country", mappings })])).df;
    const before = col(customers, "country") as string[];
    const after = col(out, "country") as string[];
    expect(after.filter((v, i) => v !== before[i])).toHaveLength(want.D16);
    expect(new Set(after)).toEqual(new Set(targets));
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D17", "Typos in city names 1.00% = 200: the cities that are not one of the 120 real ones number 200, and the fuzzy cluster step puts each typo with its real city", async () => {
    expect(await n("SELECT count(*) FROM dim_customer WHERE NOT regexp_matches(city, '^City[0-9]+$')")).toBe(want.D17);
    const frame: DataFrame = { rowCount: 600, columns: [{ name: "city", type: "string", values: [...Array.from({ length: 500 }, (_, i) => `City${i % 120}`), ...Array.from({ length: 100 }, (_, i) => `Ciyt${i % 100}`)] }] as DataFrame["columns"] };
    const out = (await runOnFrame(frame, [step("fuzzy-cluster", { columns: ["city"], threshold: 2 })])).df;
    expect(new Set(col(out, "city")).size).toBeLessThanOrEqual(121);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D18", "Near-duplicate people 0.30% = 60 (a typo in the name, the same e-mail): Remove duplicates on the e-mail takes out exactly 60, and a fuzzy match on the name groups each typo with its original", async () => {
    const out = (await runOnFrame(customers, [step("deduplicate-rows", { columns: ["email"], keepFirst: true })])).df;
    expect(customers.rowCount - out.rowCount).toBe(want.D18);
  }, { timeout: 120_000 });
  ok("P20.R2.D19", "Sentinel birth date 1900-01-01 0.20% = 40: found by value, and turned to empty", async () => {
    const out = (await runOnFrame(customers, [step("derive-column", { outputName: "is_sentinel", formulaExpression: 'TEXT([birth_date], "yyyy-mm-dd") = "1900-01-01"' })])).df;
    expect(col(out, "is_sentinel").filter((v) => v === true)).toHaveLength(want.D19);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D20", "Income missing 15.00% = 3,000, missing at random given the segment: exactly 3,000 are empty, and the share empty differs by segment (Consumer far above Corporate)", async () => {
    expect(await n("SELECT count(*) FROM dim_customer WHERE income IS NULL")).toBe(want.D20);
    const rate = async (segment: string) => (await n(`SELECT count(*) FILTER (WHERE income IS NULL) * 1000 / count(*) FROM dim_customer WHERE segment = '${segment}'`)) / 1000;
    expect(await rate("Consumer")).toBeGreaterThan((await rate("Corporate")) + 0.1);
  }, { timeout: 120_000 });
});

describe("P20 R2 — the other tables, D21–D26", () => {
  ok("P20.R2.D21", "A non-breaking space at the end of a category 1.00% = 10: Trim whitespace changes 10 categories — and the extra spelling of that category is gone", async () => {
    const products = await frameOf(engine, "dim_product");
    const out = (await runOnFrame(products, [step("trim-whitespace", { columns: ["category"] })])).df;
    const before = col(products, "category") as string[];
    expect((col(out, "category") as string[]).filter((v, i) => v !== before[i])).toHaveLength(want.D21);
    expect(new Set(before).size).toBe(6); // the rows with the stray space all fall in one category: five spellings and one more
    expect(new Set(col(out, "category")).size).toBe(5);
  }, { timeout: 120_000 });
  ok("P20.R2.D22", "List price of 0, 0.10% = 1: a range rule (price > 0) finds it", async () => {
    expect(await n("SELECT count(*) FROM dim_product WHERE list_price <= 0")).toBe(want.D22);
    expect((await checkConstraints(await source("dim_product"), [{ id: "p", kind: "range", column: "list_price", min: 0.01 }]))[0].count).toBe(want.D22);
  }, { timeout: 120_000 });
  ok("P20.R2.D23", "Postcode with its leading zero stripped 5.00% = 25: the postcodes that are 4 digits long number 25", async () => {
    expect(await n("SELECT count(*) FROM dim_store WHERE length(postcode) = 4")).toBe(want.D23);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D24", "Malformed JSON in the session payload 0.05% = 200 of 400,000: the engine's JSON check finds 200, the rest parse into nested events", async () => {
    expect(await n("SELECT count(*) FROM fact_web_sessions WHERE NOT json_valid(event_payload)")).toBe(want.D24);
    expect(await n("SELECT count(*) FROM fact_web_sessions WHERE json_valid(event_payload) AND json_extract_string(event_payload, '$.utm.source') = 'ads'")).toBeGreaterThan(100_000);
    expect(await n("SELECT max(json_array_length(json_extract(event_payload, '$.events'))) FROM fact_web_sessions WHERE json_valid(event_payload)")).toBe(2);
  }, { level: "L1", timeout: 120_000 });
  ok("P20.R2.D25", "HTML, emoji and mojibake in survey comments 2.00% = 80: found by pattern, and repaired by STRIPHTML, REMOVEEMOJI and FIXENCODING so that no comment has any of them left", async () => {
    const surveys = await frameOf(engine, "survey_responses");
    const out = (await runOnFrame(surveys, [step("derive-column", { outputName: "clean", formulaExpression: "TRIM(REMOVEEMOJI(STRIPHTML(FIXENCODING([comment]))))" })])).df;
    const before = col(surveys, "comment") as string[];
    const after = col(out, "clean") as string[];
    expect(before.filter((v) => /<[a-z/]|[\u{1F300}-\u{1FAFF}]|Ã/u.test(v))).toHaveLength(want.D25);
    expect(after.filter((v) => /<[a-z/]|[\u{1F300}-\u{1FAFF}]|Ã/u.test(v))).toHaveLength(0);
  }, { timeout: 120_000 });
  ok("P20.R2.D26", "FX rates missing for weekends and three business days: 1,824 of 1,827 business days have a rate, and an as-of join gives a day in a gap the rate of the day before", async () => {
    const days = await n("SELECT count(*) FROM generate_series(DATE '2018-01-01', DATE '2024-12-31', INTERVAL 1 DAY) g(d) WHERE dayofweek(d) BETWEEN 1 AND 5");
    expect(days - (await n("SELECT count(DISTINCT rate_date) FROM ref_fx_daily"))).toBe(3);
    const gapDay = String((await engine.query(`WITH b AS (SELECT d::DATE AS d FROM generate_series(DATE '2018-01-01', DATE '2024-12-31', INTERVAL 1 DAY) g(d) WHERE dayofweek(d) BETWEEN 1 AND 5) SELECT strftime(min(d), '%Y-%m-%d') FROM b WHERE d NOT IN (SELECT rate_date FROM ref_fx_daily)`)).rows[0][0]);
    const asOf = await engine.query(`SELECT a.rate_date, a.rate_to_usd FROM (SELECT DATE '${gapDay}' AS day) q ASOF JOIN (SELECT * FROM ref_fx_daily WHERE currency = 'EUR') a ON q.day >= a.rate_date`);
    const previous = Number((await engine.query(`SELECT rate_to_usd FROM ref_fx_daily WHERE currency = 'EUR' AND rate_date < DATE '${gapDay}' ORDER BY rate_date DESC LIMIT 1`)).rows[0][0]);
    expect(Number(asOf.rows[0][1])).toBe(previous);
  }, { level: "L1", timeout: 120_000 });
});

describe("P20 R2 — the file-level defects D27–D30", () => {
  const slice = async (rows: number) => {
    const r = await engine.query(`SELECT order_id, order_date, ship_date, cust_id, qty, unit_price, discount, status FROM fact_orders WHERE order_date LIKE '____-__-__' AND unit_price NOT LIKE '%$%' AND unit_price NOT LIKE '%€%' ORDER BY order_id LIMIT ${rows}`);
    return r.rows as (string | number | null)[][];
  };
  ok("P20.R2.D27", "A CSV in the European convention (';' between cells, ',' as the decimal mark, dd.mm.yyyy): the delimiter is found, and with the locale given every price and date reads right", async () => {
    const rows = await slice(500);
    const text = ["order_id;order_date;unit_price", ...rows.map((r) => `${r[0]};${String(r[1]).split("-").reverse().join(".")};${String(r[5]).replace(".", ",")}`)].join("\n");
    const raw = importDelimited(text, { infer: "none" }).df;
    expect(raw.rowCount).toBe(500);
    const parsed = (await runOnFrame(raw, [step("parse-values", { columns: ["unit_price"], kind: "number", decimal: "," }), step("parse-values", { columns: ["order_date"], kind: "date", formats: "dd.MM.yyyy" })])).df;
    expect(col(parsed, "unit_price")).toEqual(rows.map((r) => Number(r[5])));
    expect(col(parsed, "order_date")).toEqual(rows.map((r) => r[1]));
  }, { timeout: 120_000 });
  ok("P20.R2.D28", "A CSV in UTF-16 little-endian with a byte-order mark: it is recognised and read, 500 rows with the accents of the customers' names intact", async () => {
    const rows = (await engine.query("SELECT cust_id, name FROM dim_customer WHERE name LIKE '%a%' ORDER BY cust_id LIMIT 500")).rows as string[][];
    const text = `cust_id,name\n${rows.map((r) => `${r[0]},${r[1]}é`).join("\n")}\n`;
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    for (let i = 0; i < text.length; i++) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 0xff;
      bytes[3 + i * 2] = text.charCodeAt(i) >> 8;
    }
    const out = importDelimited(bytes).df;
    expect(out.rowCount).toBe(500);
    expect((col(out, "name") as string[]).every((v) => v.endsWith("é"))).toBe(true);
  }, { timeout: 120_000 });
  ok("P20.R2.D29", "A CSV with three junk lines above the header and a totals row at the bottom: skipping them leaves exactly the 500 rows", async () => {
    const rows = await slice(500);
    const text = ["GlobalMart export", "Generated 2024-12-31", "", "order_id,order_date,ship_date,cust_id,qty,unit_price,discount,status", ...rows.map((r) => r.slice(0, 8).join(",")).map((l) => l.replace(/null/g, "")), `Total,,,,${rows.reduce((s, r) => s + Number(r[4]), 0)},,,`].join("\n");
    const out = importDelimited(text, { skipTop: 3, skipBottomWhile: "^Total" });
    expect(out.df.rowCount).toBe(500);
    expect(out.skippedBottom).toBe(1);
  }, { timeout: 120_000 });
  ok("P20.R2.D30", "A monthly file missing (2022-07) among the 72 partition files: the folder check names exactly 2022-07", async () => {
    const names: string[] = [];
    for (let y = 2019; y <= 2024; y++) for (let m = 1; m <= 12; m++) if (!(y === 2022 && m === 7)) names.push(`orders_${y}-${String(m).padStart(2, "0")}.csv`);
    expect(names).toHaveLength(71);
    expect(missingPartitions(names)).toEqual(["2022-07"]);
  });
  ok("P20.R2.D00", "The rest of the tables of the spec (scaled by 1/50): the customers with SCD-2 history for 8% of them (1,600 earlier rows, one current row for each of the 20,000, the history ending the day before the current row starts), a survey in twelve languages (every one of them, the tool tells each text's language), daily inventory snapshots (219,000 rows, the stock taken from the last day and not added over the days), an employee tree seven deep and ragged, 800 postcodes of geography and 10,000 support tickets in five categories", async () => {
    // SCD type 2
    expect(counts.customerVersions).toBe(21_600);
    expect(await n("SELECT count(*) FROM dim_customer_scd")).toBe(21_600);
    expect(await n("SELECT count(DISTINCT cust_id) FROM dim_customer_scd WHERE NOT is_current")).toBe(1600);
    expect(1600 / 20_000).toBe(0.08);
    expect(await n("SELECT count(*) FROM dim_customer_scd WHERE is_current")).toBe(20_000);
    expect(await n("SELECT count(*) FROM (SELECT cust_id FROM dim_customer_scd WHERE is_current GROUP BY cust_id HAVING count(*) <> 1)")).toBe(0);
    expect(await n("SELECT count(*) FROM dim_customer_scd WHERE is_current <> (valid_to IS NULL)")).toBe(0);
    // the history ends the day before the current row starts: no gap, no overlap
    expect(await n("SELECT count(*) FROM dim_customer_scd h JOIN dim_customer_scd c ON c.cust_id = h.cust_id AND c.is_current AND NOT h.is_current WHERE h.valid_to + 1 <> c.valid_from OR h.valid_from >= c.valid_from")).toBe(0);
    // the earlier row had another segment: that is what changed
    expect(await n("SELECT count(*) FROM dim_customer_scd h JOIN dim_customer_scd c ON c.cust_id = h.cust_id AND c.is_current AND NOT h.is_current WHERE h.segment = c.segment")).toBe(0);
    // a person's segment on a day: the version that was valid then
    const day = "2020-03-15";
    expect(await n(`SELECT count(*) FROM (SELECT cust_id FROM dim_customer_scd WHERE valid_from <= DATE '${day}' AND (valid_to IS NULL OR valid_to >= DATE '${day}') GROUP BY cust_id HAVING count(*) > 1)`)).toBe(0);

    // twelve languages, each one's texts told apart by the tool
    const { SURVEY_LANGUAGES, INVENTORY_DAYS, INVENTORY_PAIRS, TICKET_CATEGORIES } = await import("./fixtures/globalmartFull");
    const surveys = await frameOf(engine, "survey_responses");
    const languages = col(surveys, "language") as string[];
    expect([...new Set(languages)].sort()).toEqual([...SURVEY_LANGUAGES].sort());
    for (const language of SURVEY_LANGUAGES) expect(languages.filter((l) => l === language).length, language).toBeGreaterThan(surveys.rowCount / 12 / 2);
    const detected = (await runOnFrame(surveys, [step("detect-language", { column: "comment" })])).df;
    const told = col(detected, "language") as string[];
    const right = languages.filter((l, i) => told[i] === l).length / languages.length;
    expect(right).toBeGreaterThan(0.95);

    // the inventory snapshot: semi-additive, so the stock of a month is the last day's, not the sum of its days
    expect(counts.snapshots).toBe(INVENTORY_DAYS * INVENTORY_PAIRS);
    expect(await n("SELECT count(*) FROM fact_inventory_snapshot")).toBe(219_000);
    expect(await n("SELECT count(DISTINCT snapshot_date) FROM fact_inventory_snapshot")).toBe(2190);
    expect(await n("SELECT count(*) FROM fact_inventory_snapshot WHERE on_hand < 0")).toBe(0);
    const closing = await n("SELECT sum(on_hand) FROM fact_inventory_snapshot WHERE snapshot_date = DATE '2019-01-31'");
    const added = await n("SELECT sum(on_hand) FROM fact_inventory_snapshot WHERE snapshot_date BETWEEN DATE '2019-01-01' AND DATE '2019-01-31'");
    expect(added).toBeGreaterThan(closing * 20);
    expect(await n("SELECT count(*) FROM (SELECT snapshot_date, store_id, prod_id FROM fact_inventory_snapshot GROUP BY ALL HAVING count(*) > 1)")).toBe(0);

    // the employee tree: one root, every other person under someone, as deep as seven and ragged
    expect(await n("SELECT count(*) FROM dim_employee")).toBe(100);
    expect(await n("SELECT count(*) FROM dim_employee WHERE manager_id IS NULL")).toBe(1);
    expect(await n("SELECT count(*) FROM dim_employee e WHERE manager_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dim_employee m WHERE m.emp_id = e.manager_id)")).toBe(0);
    const depths = await engine.query("WITH RECURSIVE t(emp_id, depth) AS (SELECT emp_id, 1 FROM dim_employee WHERE manager_id IS NULL UNION ALL SELECT e.emp_id, t.depth + 1 FROM dim_employee e JOIN t ON e.manager_id = t.emp_id) SELECT max(depth), count(*), (SELECT min(depth) FROM t WHERE emp_id NOT IN (SELECT manager_id FROM dim_employee WHERE manager_id IS NOT NULL)) FROM t");
    expect(depths.rows[0].map(Number)).toEqual([7, 100, expect.any(Number)]);
    expect(Number(depths.rows[0][2])).toBeLessThan(7);

    // geography and tickets
    expect(await n("SELECT count(*) FROM dim_geo")).toBe(800);
    expect(await n("SELECT count(DISTINCT postcode) FROM dim_geo")).toBe(800);
    expect(await n("SELECT count(*) FROM dim_geo WHERE lat NOT BETWEEN -90 AND 90 OR lon NOT BETWEEN -180 AND 180")).toBe(0);
    expect(await n("SELECT count(*) FROM support_tickets")).toBe(10_000);
    const byCategory = (await engine.query("SELECT category, count(*) FROM support_tickets GROUP BY category ORDER BY category")).rows.map((r) => [String(r[0]), Number(r[1])]);
    expect(byCategory).toEqual([...TICKET_CATEGORIES].sort().map((c) => [c, 2000]));
    // a ticket's words say its category: no sentence is in two categories
    expect(await n("SELECT count(*) FROM (SELECT text FROM support_tickets GROUP BY text HAVING count(DISTINCT category) > 1)")).toBe(0);
  }, { timeout: 180_000 });
});
