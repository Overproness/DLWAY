// GlobalMart Full, made in DuckDB from a fixed seed (20240101): the big tables of 01-reference-datasets.md §2, at a scale a test can run, with the defects D01–D26 injected at EXACT rates.
// Everything is a pure function of the row number (`hash(i, k, seed)`), never of `random()`, so two runs make the same bytes; and each defect is put on the rows whose number leaves a given remainder, so its count is the rate times
// the rows, to the row. `orders` must be a multiple of 10,000 (5,000,000 is the real size) for every rate to be a whole number of rows.
//
// What is made, and how it differs from the spec (listed in feature-parity-pipelines/STATUS.md too):
//  - dim_customer: every row is current, and 3 near-duplicates per 1,000 customers copy the 500th person, not random people. The SCD Type 2 history is its own table, dim_customer_scd: all the rows of dim_customer, with one
//    earlier row (a different segment, valid until the day before the current row's valid_from) for 8% of the customers (2 in every 25).
//  - fact_inventory_snapshot is a sample of 100 (store, product) pairs on each of 2,190 days (219,000 rows at 100,000 orders; the spec samples 10M), dim_employee is a tree of orders / 1,000 people at most seven deep,
//    dim_geo has one postcode for every 125 orders (800; the spec 40,000) and support_tickets one ticket for every 10 orders (10,000; the spec 500,000). dim_date is not made (the tool makes it, P07).
//  - survey_responses: twelve languages (en, fr, es, de, it, pt, nl, sv, ru, zh, ja, ar) in turn; the rows with mojibake are French, since only a text with an accented e shows it.
//  - D11: the 5% of rows with a different date format rotate through four formats (dd/mm/yyyy, mm/dd/yyyy, d-Mon-yy and an Excel serial), not ISO, so the rows that are not ISO are exactly the defect.
//  - Customers are drawn by u³ (a heavy-tailed pick), not an exact Zipf(1.3); quantities follow Poisson(2) + 1 by its cumulative table.
import type { EngineHandle } from "../../../lib/dataHub/engine/types";

export const FULL_SEED = 20240101;

export interface FullCounts {
  orders: number;
  customers: number;
  products: number;
  stores: number;
  returns: number;
  sessions: number;
  surveys: number;
  /** The rows of dim_customer_scd: the customers and the history of 8% of them. */
  customerVersions: number;
  snapshots: number;
  employees: number;
  postcodes: number;
  tickets: number;
}

export const INVENTORY_DAYS = 2190;
export const INVENTORY_PAIRS = 100;
export const SURVEY_LANGUAGES = ["en", "fr", "es", "de", "it", "pt", "nl", "sv", "ru", "zh", "ja", "ar"] as const;
export const TICKET_CATEGORIES = ["Billing", "Delivery", "Product quality", "Account", "Returns"] as const;

export interface FullDefectCounts {
  /** What each defect should find, as a whole number of rows: the rate times the rows. */
  D01: number; D02: number; D03: number; D04: number; D05: number; D06: number; D07: number; D08: number; D09: number; D10: number; D11: number;
  D12: number; D13: number; D14: number; D16: number; D17: number; D18: number; D19: number; D20: number;
  D21: number; D22: number; D23: number; D24: number; D25: number;
}

export function fullCounts(orders: number): FullCounts {
  if (orders % 10_000 !== 0 || orders < 10_000) throw new Error("GlobalMart Full needs a number of orders that is a multiple of 10,000, so every defect rate is a whole number of rows.");
  const products = Math.max(1000, Math.round(orders / 250 / 1000) * 1000);
  return {
    orders, customers: orders / 5, products, stores: 500, returns: -1, sessions: orders * 4, surveys: Math.round(orders * 0.04),
    customerVersions: orders / 5 + (orders / 5 / 25) * 2, snapshots: INVENTORY_DAYS * INVENTORY_PAIRS, employees: Math.max(100, orders / 1000), postcodes: orders / 125, tickets: orders / 10,
  };
}

export function expectedDefects(orders: number): FullDefectCounts {
  const c = fullCounts(orders);
  const per = (rows: number, every: number, hits = 1) => (rows / every) * hits;
  return {
    D01: per(orders, 200), D02: per(orders, 2000), D03: per(orders, 500), D04: per(orders, 1000), D05: per(orders, 10_000), D06: per(orders, 5000), D07: per(orders, 10_000),
    D08: per(orders, 1000, 3), D09: per(orders, 100), D10: per(orders, 50), D11: per(orders, 20),
    D12: per(c.customers, 100, 3), D13: per(c.customers, 10), D14: per(c.customers, 200), D16: per(c.customers, 25), D17: per(c.customers, 100), D18: per(c.customers, 1000, 3), D19: per(c.customers, 500), D20: Math.round(c.customers * 0.15),
    D21: per(c.products, 100), D22: per(c.products, 1000), D23: per(c.stores, 20), D24: per(c.sessions, 2000), D25: per(c.surveys, 50),
  };
}

const q = (e: EngineHandle, sql: string) => e.query(sql);

/** Makes the tables in the engine and returns their sizes. */
export async function generateFull(engine: EngineHandle, orders: number): Promise<FullCounts> {
  const c = fullCounts(orders);
  const N = c.orders;
  const C = c.customers;
  const P = c.products;
  await q(engine, `CREATE OR REPLACE MACRO rnd(i, k) AS (hash(CAST(i AS BIGINT) * 7919 + CAST(k AS BIGINT) * 104729 + ${FULL_SEED}) % 1000000) / 1000000.0`);
  // a normal(0, 1) value: six uniforms add to variance 6/12, so the sum is scaled by √2
  await q(engine, `CREATE OR REPLACE MACRO norm(i, k) AS (rnd(i, k) + rnd(i, k + 1) + rnd(i, k + 2) + rnd(i, k + 3) + rnd(i, k + 4) + rnd(i, k + 5) - 3.0) * 1.4142135623730951`);

  // ── dim_store (500) ────────────────────────────────────────────────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE dim_store AS
    SELECT 'S' || lpad(CAST(i + 1 AS VARCHAR), 3, '0') AS store_id,
      CASE i % 4 WHEN 0 THEN 'East' WHEN 1 THEN 'West' WHEN 2 THEN 'Asia' ELSE 'Europe' END AS region,
      CASE i % 4 WHEN 0 THEN 'USA' WHEN 1 THEN 'USA' WHEN 2 THEN 'Japan' ELSE 'France' END AS country,
      'State' || CAST(i % 50 AS VARCHAR) AS state, 'City' || CAST(i % 120 AS VARCHAR) AS city,
      CASE WHEN i % 20 = 3 THEN CAST(1000 + (i * 37) % 9000 AS VARCHAR) ELSE CAST(10000 + (i * 7919) % 89999 AS VARCHAR) END AS postcode,
      round(25 + 25 * rnd(i, 1), 4) AS lat, round(-120 + 100 * rnd(i, 2), 4) AS lon,
      DATE '2005-01-01' + CAST(floor(rnd(i, 3) * 6000) AS INTEGER) AS opening_date, 500 + CAST(floor(rnd(i, 4) * 4500) AS INTEGER) AS sqft
    FROM range(500) r(i)`);

  // ── dim_product ────────────────────────────────────────────────────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE dim_product AS
    WITH b AS (SELECT i, exp(4 + 1.2 * norm(i, 10)) AS price FROM range(${P}) r(i))
    SELECT 'P' || lpad(CAST(i + 1 AS VARCHAR), 6, '0') AS prod_id,
      (CASE i % 5 WHEN 0 THEN 'Technology' WHEN 1 THEN 'Furniture' WHEN 2 THEN 'Office Supplies' WHEN 3 THEN 'Home' ELSE 'Sports' END) || CASE WHEN i % 100 = 11 THEN chr(160) ELSE '' END AS category,
      (CASE i % 5 WHEN 0 THEN 'Technology' WHEN 1 THEN 'Furniture' WHEN 2 THEN 'Office Supplies' WHEN 3 THEN 'Home' ELSE 'Sports' END) || '-' || CAST(i % 3 AS VARCHAR) AS sub_category,
      'Brand' || CAST(i % 10 AS VARCHAR) AS brand,
      CASE WHEN i % 1000 = 17 THEN 0.0 ELSE round(price, 2) END AS list_price,
      round(price * (0.45 + 0.35 * rnd(i, 11)), 2) AS unit_cost
    FROM b`);

  // ── dim_customer ───────────────────────────────────────────────────────────────────────────────────────────────
  const first = `['Alice','Bob','Carla','Dmitri','Elodie','Farah','Gustavo','Hana','Ivan','Jing','Kofi','Lena','Mateo','Nadia','Omar','Priya','Quinn','Rosa','Sven','Tariq']`;
  const last = `['Brown','Martin','Garcia','Ivanov','Chen','Okafor','Silva','Kim','Novak','Haddad','Rossi','Singh','Larsen','Mensah','Dubois','Yamada','Klein','Reyes','Walker','Zhang']`;
  await q(engine, `CREATE OR REPLACE TABLE dim_customer AS
    WITH b AS (
      SELECT i, 'C' || lpad(CAST(i + 1 AS VARCHAR), 7, '0') AS cust_id,
        ${first}[1 + i % 20] AS fn, ${last}[1 + (i * 7 + i // 20) % 20] AS ln,
        CASE WHEN rnd(i, 20) < 0.52 THEN 'Consumer' WHEN rnd(i, 20) < 0.82 THEN 'Corporate' ELSE 'Home Office' END AS segment,
        1 + CAST(floor(rnd(i, 21) * 500) AS INTEGER) AS store_no,
        least(2006, greatest(1940, CAST(round(1982 + 12 * norm(i, 30)) AS INTEGER))) AS byear,
        DATE '2018-01-01' + CAST(floor(rnd(i, 31) * 2556) AS INTEGER) AS signup_date,
        round(exp(10.5 + 0.5 * norm(i, 40))) AS income0,
        200 + i % 700 AS pa, 200 + (i * 7) % 700 AS pb, 1000 + (i * 13) % 9000 AS pc
      FROM range(${C}) r(i)
    ), s AS (
      SELECT b.*, st.region, st.country AS country0, st.city AS city0 FROM b JOIN dim_store st ON st.store_id = 'S' || lpad(CAST(b.store_no AS VARCHAR), 3, '0')
    ), mar AS (
      SELECT i, row_number() OVER (ORDER BY rnd(i, 50) - CASE segment WHEN 'Consumer' THEN 0.25 WHEN 'Home Office' THEN 0.05 ELSE -0.2 END) AS rk FROM s
    ), f AS (
      SELECT s.*, (s.fn || ' ' || s.ln) AS name0, lower(s.fn) || '.' || lower(s.ln) || CAST(s.i + 1 AS VARCHAR) || '@example.com' AS email0,
        mar.rk <= ${Math.round(C * 0.15)} AS income_null
      FROM s JOIN mar ON mar.i = s.i
    )
    SELECT f.cust_id,
      CASE WHEN f.i % 1000 IN (500, 501, 502) THEN substr(p.name0, 1, 3) || substr(p.name0, 5) || 'x'
           WHEN f.i % 100 = 10 THEN ' ' || f.name0 WHEN f.i % 100 = 11 THEN f.name0 || '  ' WHEN f.i % 100 = 12 THEN replace(f.name0, ' ', '  ')
           WHEN f.i % 10 = 5 THEN CASE WHEN (f.i // 10) % 2 = 0 THEN upper(f.name0) ELSE lower(f.name0) END ELSE f.name0 END AS name,
      CASE WHEN f.i % 1000 IN (500, 501, 502) THEN p.email0
           WHEN f.i % 200 = 33 THEN CASE (f.i // 200) % 4 WHEN 0 THEN 'not-an-email-' || f.i WHEN 1 THEN lower(f.fn) || f.i || '@@example.com' WHEN 2 THEN lower(f.fn) || f.i || '@' ELSE lower(f.fn) || f.i || ' example.com' END
           ELSE f.email0 END AS email,
      CASE f.i % 7 WHEN 0 THEN '(' || f.pa || ') ' || f.pb || '-' || f.pc WHEN 1 THEN f.pa || '-' || f.pb || '-' || f.pc WHEN 2 THEN f.pa || '.' || f.pb || '.' || f.pc
        WHEN 3 THEN '+1 ' || f.pa || ' ' || f.pb || ' ' || f.pc WHEN 4 THEN f.pa || ' ' || f.pb || ' ' || f.pc WHEN 5 THEN '+1-' || f.pa || '-' || f.pb || '-' || f.pc ELSE CAST(f.pa AS VARCHAR) || f.pb || f.pc END AS phone,
      f.segment, f.region,
      CASE WHEN f.i % 25 = 17 THEN CASE f.country0
          WHEN 'USA' THEN CASE (f.i // 25) % 4 WHEN 0 THEN 'U.S.A.' WHEN 1 THEN 'United States' WHEN 2 THEN 'US' ELSE 'us' END
          WHEN 'Japan' THEN CASE (f.i // 25) % 4 WHEN 0 THEN 'JPN' WHEN 1 THEN 'Japan ' WHEN 2 THEN 'japan' ELSE 'JP' END
          ELSE CASE (f.i // 25) % 4 WHEN 0 THEN 'FRA' WHEN 1 THEN 'France ' WHEN 2 THEN 'france' ELSE 'FR' END END
        ELSE f.country0 END AS country,
      CASE WHEN f.i % 100 = 51 THEN substr(f.city0, 1, 1) || substr(f.city0, 3, 1) || substr(f.city0, 2, 1) || substr(f.city0, 4) ELSE f.city0 END AS city,
      f.signup_date,
      CASE WHEN f.i % 500 = 77 THEN DATE '1900-01-01' ELSE make_date(f.byear, 1 + f.i % 12, 1 + f.i % 28) END AS birth_date,
      CASE WHEN f.income_null THEN NULL ELSE f.income0 END AS income,
      f.signup_date AS valid_from, CAST(NULL AS DATE) AS valid_to, TRUE AS is_current
    FROM f LEFT JOIN f p ON p.i = f.i - f.i % 1000 + 499 AND f.i % 1000 IN (500, 501, 502)
    ORDER BY f.i`);

  // ── the calendar the order dates are drawn from: November and December ×1.8, weekends ×0.7 ─────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE _cal AS
    WITH d AS (SELECT DATE '2019-01-01' + CAST(i AS INTEGER) AS day FROM range(2192) r(i)),
    w AS (SELECT day, (CASE WHEN month(day) >= 11 THEN 1.8 ELSE 1.0 END) * (CASE WHEN dayofweek(day) IN (0, 6) THEN 0.7 ELSE 1.0 END) AS wt FROM d)
    SELECT day, sum(wt) OVER (ORDER BY day) - wt AS lo, sum(wt) OVER () AS total FROM w`);

  // ── fact_orders: a clean table, then each defect on its own rows ───────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE _orders_base AS
    WITH g AS (SELECT i, rnd(i, 60) * (SELECT max(total) FROM _cal) AS x, rnd(i, 61) AS uc, rnd(i, 62) AS up, rnd(i, 63) AS us, rnd(i, 64) AS uq, rnd(i, 65) AS ud, rnd(i, 66) AS ush, rnd(i, 67) AS ust, rnd(i, 68) AS ut FROM range(${N}) r(i)),
    d AS (SELECT g.*, _cal.day FROM g ASOF JOIN _cal ON g.x >= _cal.lo),
    k AS (
      SELECT d.i, d.day,
        'C' || lpad(CAST(1 + least(${C} - 1, CAST(floor(${C} * pow(uc, 3.0)) AS BIGINT)) AS VARCHAR), 7, '0') AS cust0,
        'P' || lpad(CAST(1 + least(${P} - 1, CAST(floor(${P} * pow(up, 2.0)) AS BIGINT)) AS VARCHAR), 6, '0') AS prod_id,
        'S' || lpad(CAST(1 + least(499, CAST(floor(500 * us) AS BIGINT)) AS VARCHAR), 3, '0') AS store_id,
        1 + CASE WHEN uq < 0.1353 THEN 0 WHEN uq < 0.4060 THEN 1 WHEN uq < 0.6767 THEN 2 WHEN uq < 0.8571 THEN 3 WHEN uq < 0.9473 THEN 4 WHEN uq < 0.9834 THEN 5 ELSE 6 END AS qty0,
        CASE WHEN ud < 0.6 THEN 0.0 WHEN ud < 0.75 THEN 0.05 WHEN ud < 0.87 THEN 0.1 WHEN ud < 0.95 THEN 0.15 ELSE 0.2 END AS disc0,
        CASE WHEN ush < 0.7 THEN 'Standard' ELSE 'Express' END AS ship_mode, CASE WHEN ust < 0.05 THEN 'Cancelled' WHEN ust < 0.10 THEN 'Returned' ELSE 'Delivered' END AS status0, ush
      FROM d
    ),
    p AS (SELECT k.*, pr.list_price FROM k JOIN dim_product pr ON pr.prod_id = k.prod_id),
    x AS (
      SELECT p.*, CASE WHEN i % 100 = 41 THEN 'Delivered' ELSE status0 END AS status,
        CASE ship_mode WHEN 'Express' THEN 1 + CAST(floor(ush * 2) AS INTEGER) ELSE 3 + CAST(floor(ush * 5) AS INTEGER) END AS lead,
        CASE WHEN i % 10000 = 7777 THEN DATE '2025-01-02' + CAST(i % 300 AS INTEGER) ELSE day END AS od
      FROM p
    )
    SELECT i,
      'O' || lpad(CAST(CASE WHEN i % 2000 = 1500 THEN i ELSE i + 1 END AS VARCHAR), 8, '0') AS order_id,
      od AS order_day,
      CASE WHEN i % 1000 IN (211, 212, 213) THEN od - 3 WHEN i % 100 = 41 OR status = 'Cancelled' THEN CAST(NULL AS DATE) ELSE od + lead END AS ship_day,
      CASE WHEN i % 500 = 123 THEN 'C' || lpad(CAST(${C} + 1 + i AS VARCHAR), 7, '0') ELSE cust0 END AS cust_id,
      prod_id, store_id,
      CASE WHEN i % 1000 = 457 THEN -qty0 WHEN i % 10000 = 3331 THEN qty0 * 1000 ELSE qty0 END AS qty,
      list_price AS price, CASE WHEN i % 5000 = 2222 THEN 1.5 ELSE disc0 END AS discount, ship_mode, status, day, cust0, qty0, disc0
    FROM x`);
  await q(engine, `CREATE OR REPLACE TABLE _orders_typed AS
    SELECT i, order_id, cust_id, prod_id, store_id, qty, discount, ship_mode, status, order_day, ship_day, price,
      CASE WHEN i % 20 = 9 THEN CASE (i // 20) % 4 WHEN 0 THEN strftime(order_day, '%d/%m/%Y') WHEN 1 THEN strftime(order_day, '%m/%d/%Y')
        WHEN 2 THEN strftime(order_day, '%-d-%b-%y') ELSE CAST(date_diff('day', DATE '1899-12-30', order_day) AS VARCHAR) END
        ELSE CAST(order_day AS VARCHAR) END AS order_date,
      CASE WHEN i % 50 = 37 THEN CASE WHEN i % 100 = 37 THEN format('\${:,.2f}', price) ELSE replace(replace(replace(format('{:,.2f}', price), ',', '#'), '.', ','), '#', '.') || ' €' END ELSE CAST(round(price, 2) AS VARCHAR) END AS unit_price
    FROM _orders_base`);
  await q(engine, `CREATE OR REPLACE TABLE fact_orders AS
    SELECT b2.order_id, b2.order_date, CAST(b2.ship_day AS VARCHAR) AS ship_date, b2.cust_id, b2.prod_id, b2.store_id, b2.qty, b2.unit_price, b2.discount, b2.ship_mode, b2.status
    FROM _orders_typed b JOIN _orders_typed b2 ON b2.i = CASE WHEN b.i % 200 = 199 THEN b.i - 1 ELSE b.i END ORDER BY b.i`);

  // ── fact_returns: about 5% of the orders that shipped ──────────────────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE fact_returns AS
    SELECT 'R' || lpad(CAST(row_number() OVER (ORDER BY i) AS VARCHAR), 8, '0') AS return_id, order_id, ship_day + 1 + CAST(floor(rnd(i, 70) * 60) AS INTEGER) AS return_date,
      round(qty * price * (1 - discount) * (0.3 + 0.7 * rnd(i, 71)), 2) AS refund_amount
    FROM _orders_base WHERE i % 20 = 7 AND ship_day IS NOT NULL AND qty > 0`);

  // ── ref_fx_daily: 10 currencies on business days, three business days missing for every currency (D26) ──────────────
  await q(engine, `CREATE OR REPLACE TABLE ref_fx_daily AS
    WITH days AS (SELECT DATE '2018-01-01' + CAST(i AS INTEGER) AS rate_date FROM range(2557) r(i)),
    biz AS (SELECT rate_date, row_number() OVER (ORDER BY rate_date) AS n FROM days WHERE dayofweek(rate_date) BETWEEN 1 AND 5),
    gaps AS (SELECT rate_date FROM biz ORDER BY hash(n + ${FULL_SEED}) LIMIT 3)
    SELECT b.rate_date, ['EUR','GBP','JPY','CAD','AUD','CHF','CNY','INR','BRL','MXN'][1 + c] AS currency, round(1 + 0.3 * sin(b.n / 60.0 + c) + 0.01 * c, 5) AS rate_to_usd
    FROM biz b CROSS JOIN range(10) cc(c) WHERE b.rate_date NOT IN (SELECT rate_date FROM gaps)`);

  // ── fact_budget: 60 months × 50 regions × 30 categories (a different grain from the orders) ───────────────────────
  await q(engine, `CREATE OR REPLACE TABLE fact_budget AS
    SELECT DATE '2020-01-01' + INTERVAL (m) MONTH AS month, 'R' || lpad(CAST(r + 1 AS VARCHAR), 2, '0') AS region_id, 'Cat' || lpad(CAST(c + 1 AS VARCHAR), 2, '0') AS category,
      round(exp(9 + 0.6 * norm(m * 1500 + r * 30 + c, 80)), 0) AS budget
    FROM range(60) a(m) CROSS JOIN range(50) b(r) CROSS JOIN range(30) d(c)`);

  // ── customer_churn_label: ~12% positive, driven by recency, frequency, monetary, complaints and tenure ─────────────
  await q(engine, `CREATE OR REPLACE TABLE customer_churn_label AS
    WITH agg AS (SELECT cust0 AS cust_id, count(*) AS frequency, sum(qty0 * price * (1 - disc0)) AS monetary, max(day) AS last_day FROM _orders_base GROUP BY cust0),
    f AS (
      SELECT c.cust_id, c.signup_date, coalesce(a.frequency, 0) AS frequency, coalesce(a.monetary, 0) AS monetary,
        date_diff('day', coalesce(a.last_day, c.signup_date), DATE '2024-12-31') AS recency,
        CAST(floor(-ln(1 - rnd(CAST(substr(c.cust_id, 2) AS BIGINT), 90) * 0.999) * 0.6) AS INTEGER) AS complaints,
        date_diff('day', c.signup_date, DATE '2024-12-31') AS tenure, CAST(substr(c.cust_id, 2) AS BIGINT) AS n
      FROM dim_customer c LEFT JOIN agg a ON a.cust_id = c.cust_id
    ),
    z AS (
      SELECT *, (recency - avg(recency) OVER ()) / nullif(stddev_pop(recency) OVER (), 0) AS zr, (frequency - avg(frequency) OVER ()) / nullif(stddev_pop(frequency) OVER (), 0) AS zf,
        (monetary - avg(monetary) OVER ()) / nullif(stddev_pop(monetary) OVER (), 0) AS zm, (complaints - avg(complaints) OVER ()) / nullif(stddev_pop(complaints) OVER (), 0) AS zc,
        (tenure - avg(tenure) OVER ()) / nullif(stddev_pop(tenure) OVER (), 0) AS zt FROM f
    ),
    s AS (SELECT *, 1.5 * zr - 1.0 * zf - 0.3 * zm + 0.8 * zc - 0.2 * zt + 0.5 * norm(n, 95) AS score FROM z),
    r AS (SELECT *, row_number() OVER (ORDER BY score DESC) AS rk FROM s)
    SELECT cust_id, recency, frequency, round(monetary, 2) AS monetary, complaints, tenure, CASE WHEN rk <= ${Math.round(C * 0.12)} THEN 1 ELSE 0 END AS churned FROM r`);

  // ── fact_web_sessions: 4 per order, a nested JSON payload, 0.05% malformed (D24) ───────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE fact_web_sessions AS
    WITH s AS (SELECT i, 'C' || lpad(CAST(1 + least(${C} - 1, CAST(floor(${C} * pow(rnd(i, 100), 3.0)) AS BIGINT)) AS VARCHAR), 7, '0') AS cust_id,
      'P' || lpad(CAST(1 + least(${P} - 1, CAST(floor(${P} * pow(rnd(i, 101), 2.0)) AS BIGINT)) AS VARCHAR), 6, '0') AS sku,
      TIMESTAMP '2019-01-01 00:00:00' + INTERVAL (CAST(floor(rnd(i, 102) * 189216000) AS BIGINT)) SECOND AS session_start, CAST(floor(rnd(i, 103) * 900) AS INTEGER) AS ms FROM range(${c.sessions}) r(i)),
    j AS (SELECT *, '{"events":[{"type":"view","sku":"' || sku || '","ms":' || ms || '},{"type":"cart","sku":"' || sku || '"}],"utm":{"source":"' || (CASE i % 3 WHEN 0 THEN 'ads' WHEN 1 THEN 'email' ELSE 'direct' END) || '","campaign":"c' || (i % 9) || '"},"device":{"type":"' || (CASE i % 2 WHEN 0 THEN 'mobile' ELSE 'desktop' END) || '"}}' AS payload FROM s)
    SELECT 'W' || lpad(CAST(i + 1 AS VARCHAR), 9, '0') AS session_id, cust_id, session_start, CASE WHEN i % 2000 = 7 THEN substr(payload, 1, length(payload) - 9) ELSE payload END AS event_payload FROM j`);

  // ── survey_responses: templated sentences with a known sentiment, 2% with HTML, emoji or mojibake (D25) ───────────
  await q(engine, `CREATE OR REPLACE TABLE survey_responses AS
    WITH s AS (SELECT i, CASE WHEN rnd(i, 110) < 0.45 THEN 'positive' WHEN rnd(i, 110) < 0.75 THEN 'neutral' ELSE 'negative' END AS sentiment,
        CASE WHEN i % 50 = 3 AND (i // 50) % 3 = 2 THEN 1 ELSE i % 12 END AS lang FROM range(${c.surveys}) r(i)),
    t AS (SELECT *, CASE lang
        WHEN 0 THEN CASE sentiment WHEN 'positive' THEN 'I love this café, great service' WHEN 'neutral' THEN 'The order arrived on Tuesday' ELSE 'Terrible delivery, it broke at once' END
        WHEN 1 THEN CASE sentiment WHEN 'positive' THEN 'J''adore ce café, service excellent' WHEN 'neutral' THEN 'La commande est arrivée mardi' ELSE 'Livraison terrible, tout est cassé' END
        WHEN 2 THEN CASE sentiment WHEN 'positive' THEN 'Me encanta este café, servicio excelente' WHEN 'neutral' THEN 'El pedido llegó el martes' ELSE 'Entrega terrible, el paquete llegó roto' END
        WHEN 3 THEN CASE sentiment WHEN 'positive' THEN 'Ich liebe dieses Café, toller Service' WHEN 'neutral' THEN 'Die Bestellung kam am Dienstag an' ELSE 'Schreckliche Lieferung, alles war kaputt' END
        WHEN 4 THEN CASE sentiment WHEN 'positive' THEN 'Adoro questo caffè, servizio eccellente' WHEN 'neutral' THEN 'L''ordine è arrivato martedì' ELSE 'Consegna terribile, è arrivato rotto' END
        WHEN 5 THEN CASE sentiment WHEN 'positive' THEN 'Adoro este café, serviço excelente' WHEN 'neutral' THEN 'O pedido chegou na terça-feira' ELSE 'Entrega terrível, não gostei nada' END
        WHEN 6 THEN CASE sentiment WHEN 'positive' THEN 'Ik hou van dit café, geweldige service' WHEN 'neutral' THEN 'De bestelling kwam dinsdag aan' ELSE 'Vreselijke levering, alles was kapot' END
        WHEN 7 THEN CASE sentiment WHEN 'positive' THEN 'Jag älskar det här caféet, fantastisk service' WHEN 'neutral' THEN 'Jag fick beställningen på tisdag' ELSE 'Hemsk leverans, allt var trasigt' END
        WHEN 8 THEN CASE sentiment WHEN 'positive' THEN 'Мне нравится это кафе, отличный сервис' WHEN 'neutral' THEN 'Заказ пришёл во вторник' ELSE 'Ужасная доставка, всё сломано' END
        WHEN 9 THEN CASE sentiment WHEN 'positive' THEN '我喜欢这家咖啡馆，服务很好' WHEN 'neutral' THEN '订单星期二到达' ELSE '送货太糟糕了，东西全坏了' END
        WHEN 10 THEN CASE sentiment WHEN 'positive' THEN 'このカフェが大好きです、サービスが素晴らしい' WHEN 'neutral' THEN '注文は火曜日に届きました' ELSE '配達がひどく、すぐに壊れました' END
        ELSE CASE sentiment WHEN 'positive' THEN 'أحب هذا المقهى، الخدمة ممتازة' WHEN 'neutral' THEN 'وصل الطلب يوم الثلاثاء' ELSE 'توصيل سيئ للغاية، وصل مكسورًا' END END AS text FROM s)
    SELECT 'V' || lpad(CAST(i + 1 AS VARCHAR), 7, '0') AS response_id, 'C' || lpad(CAST(1 + (i * 7919) % ${C} AS VARCHAR), 7, '0') AS cust_id,
      CASE sentiment WHEN 'positive' THEN 4 + CAST(floor(rnd(i, 111) * 2) AS INTEGER) WHEN 'neutral' THEN 3 ELSE 1 + CAST(floor(rnd(i, 111) * 2) AS INTEGER) END AS rating,
      ([${SURVEY_LANGUAGES.map((l) => `'${l}'`).join(",")}])[1 + lang] AS language,
      CASE WHEN i % 50 = 3 THEN CASE (i // 50) % 3 WHEN 0 THEN '<p><b>' || text || '</b></p>' WHEN 1 THEN text || ' 😀' ELSE replace(text, 'é', 'Ã©') END ELSE text END AS comment, sentiment AS true_sentiment
    FROM t`);

  // ── dim_customer_scd: Slowly Changing Dimension type 2. 8% of the customers (2 in every 25) have an earlier row with another segment, valid until the day before the current row starts ──────────
  await q(engine, `CREATE OR REPLACE TABLE dim_customer_scd AS
    WITH h AS (SELECT cust_id, CAST(substr(cust_id, 2) AS BIGINT) - 1 AS i FROM dim_customer),
    hist AS (SELECT * FROM h WHERE i % 25 IN (3, 14)),
    since AS (SELECT c.cust_id, c.signup_date AS first_day, c.signup_date + 30 + CAST(h.i % 300 AS INTEGER) AS changed_on FROM dim_customer c JOIN hist h ON h.cust_id = c.cust_id)
    SELECT c.cust_id, c.name, CASE c.segment WHEN 'Consumer' THEN 'Home Office' WHEN 'Corporate' THEN 'Consumer' ELSE 'Corporate' END AS segment, c.region, c.country, c.city,
      s.first_day AS valid_from, s.changed_on - 1 AS valid_to, FALSE AS is_current
    FROM dim_customer c JOIN since s ON s.cust_id = c.cust_id
    UNION ALL
    SELECT c.cust_id, c.name, c.segment, c.region, c.country, c.city, coalesce(s.changed_on, c.signup_date) AS valid_from, CAST(NULL AS DATE) AS valid_to, TRUE AS is_current
    FROM dim_customer c LEFT JOIN since s ON s.cust_id = c.cust_id
    ORDER BY cust_id, valid_from`);

  // ── fact_inventory_snapshot: the stock on hand of 100 (store, product) pairs on each of 2,190 days ──────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE fact_inventory_snapshot AS
    SELECT DATE '2019-01-01' + CAST(d AS INTEGER) AS snapshot_date, 'S' || lpad(CAST(1 + (p * 5) % 500 AS VARCHAR), 3, '0') AS store_id, 'P' || lpad(CAST(1 + (p * 37) % ${P} AS VARCHAR), 6, '0') AS prod_id,
      20 + CAST((d * 7 + p * 13 + CAST(floor(rnd(d * 100 + p, 120) * 15) AS INTEGER)) % 60 AS INTEGER) AS on_hand
    FROM range(${INVENTORY_DAYS}) a(d) CROSS JOIN range(${INVENTORY_PAIRS}) b(p)`);

  // ── dim_employee: a ragged parent–child tree at most seven deep (the first seven people are a chain, the others report to anyone above the seventh level) ─────────────────────────────
  const people = c.employees;
  const parent: (number | null)[] = [null];
  const depth: number[] = [1];
  const roll = (i: number): number => { let a = (i * 2654435761 + FULL_SEED) | 0; a = Math.imul(a ^ (a >>> 15), 2246822507); a = Math.imul(a ^ (a >>> 13), 3266489909); return ((a ^ (a >>> 16)) >>> 0) / 4294967296; };
  for (let i = 1; i < people; i++) {
    if (i < 7) parent.push(i - 1);
    else {
      const open = depth.map((d, j) => (d < 7 ? j : -1)).filter((j) => j >= 0);
      parent.push(open[Math.floor(roll(i) * open.length)]);
    }
    depth.push(depth[parent[i]!] + 1);
  }
  const titles = ["CEO", "Vice president", "Director", "Senior manager", "Manager", "Team lead", "Associate"];
  await q(engine, `CREATE OR REPLACE TABLE dim_employee AS SELECT * FROM (VALUES ${parent.map((p, i) => `(${i + 1}, 'Employee ${i + 1}', ${p === null ? "NULL" : p + 1}, '${titles[depth[i] - 1]}', '${["East", "West", "Asia", "Europe"][i % 4]}')`).join(", ")}) t(emp_id, name, manager_id, title, region)`);

  // ── dim_geo: one postcode for every 125 orders, with the town it belongs to and where it is ───────────────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE dim_geo AS
    SELECT lpad(CAST((i * 7919) % 99999 AS VARCHAR), 5, '0') AS postcode, 'City' || CAST(i % 120 AS VARCHAR) AS city, 'State' || CAST(i % 50 AS VARCHAR) AS state,
      CASE i % 4 WHEN 0 THEN 'USA' WHEN 1 THEN 'USA' WHEN 2 THEN 'Japan' ELSE 'France' END AS country,
      round(25 + 25 * rnd(i, 130), 4) AS lat, round(-120 + 100 * rnd(i, 131), 4) AS lon
    FROM range(${c.postcodes}) r(i)`);

  // ── support_tickets: a text and the category it is labelled with (the target of a text classifier) ─────────────────────────────────────────────────────
  await q(engine, `CREATE OR REPLACE TABLE support_tickets AS
    WITH s AS (SELECT i, i % 5 AS k, i % 7 AS v FROM range(${c.tickets}) r(i))
    SELECT 'T' || lpad(CAST(i + 1 AS VARCHAR), 7, '0') AS ticket_id, 'C' || lpad(CAST(1 + (i * 7919) % ${C} AS VARCHAR), 7, '0') AS cust_id,
      TIMESTAMP '2019-01-01 08:00:00' + INTERVAL (CAST(floor(rnd(i, 140) * 189216000) AS BIGINT)) SECOND AS created_at,
      ['Billing','Delivery','Product quality','Account','Returns'][1 + k] AS category,
      CASE k
        WHEN 0 THEN ['I was charged twice for the same invoice', 'My invoice shows the wrong amount', 'Please refund the extra payment on my card', 'The discount was not applied to my bill', 'I need a copy of last month''s invoice', 'The payment failed but my card was charged', 'Why is there a surcharge on my bill'][1 + v]
        WHEN 1 THEN ['My parcel has not arrived yet', 'The delivery was three days late', 'The courier left the package at the wrong address', 'Tracking shows delivered but I have nothing', 'Can I change the delivery date', 'The box arrived damaged by the carrier', 'No one answered the door and the parcel went back'][1 + v]
        WHEN 2 THEN ['The chair arrived with a broken leg', 'The lamp stopped working after one week', 'The screen has a dead pixel', 'The desk wobbles and the screws are missing', 'The laptop battery drains in an hour', 'The mouse double clicks by itself', 'The notebook pages are printed upside down'][1 + v]
        WHEN 3 THEN ['I cannot log in to my account', 'Please change the email address on my account', 'I forgot my password and the reset mail never comes', 'Delete my account and my data', 'My loyalty points are missing', 'How do I update my phone number', 'The app logs me out every few minutes'][1 + v]
        ELSE ['I want to return the laptop I bought', 'How long do I have to send the chair back', 'Print me a return label please', 'The return was received but not refunded', 'Can I exchange the lamp for another colour', 'The shop refused my return without a reason', 'Where do I drop off the parcel for the return'][1 + v] END AS text
    FROM s`);

  const returns = Number((await q(engine, "SELECT count(*) FROM fact_returns")).rows[0][0]);
  return { ...c, returns };
}
