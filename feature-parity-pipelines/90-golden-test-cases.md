# 90 — Golden Test Cases (GlobalMart Mini)

Exact expected outputs for the Mini dataset in `01-reference-datasets.md`. Every value was computed programmatically (pandas/numpy, with hand-written t/F distributions) and cross-checked against Excel semantics. Appendix A has the reference script.

**Conventions**
- `sales = qty × unit_price × (1 − discount)`; `cost = qty × products.unit_cost`; `profit = sales − cost`.
- Unless stated, **all statuses** (incl. the cancelled `O1006`) are included. "Non-cancelled" excludes `O1006`.
- `O1010` (customer `C009`) has no customer; its region/segment is reported as `Unknown` (or `(Blank)` if your tool does not add an unknown member — document which).
- Tolerance: money ±0.005, ratios ±0.00005, statistics ±0.0001 unless stated.

---

## GOLD-01 — Cleaned customers

Steps: remove exact duplicates → trim → proper case `name` → lower case `email` → null `loyalty_tier` → `Unknown`.

| cust_id | name | email | loyalty_tier |
|---|---|---|---|
| C001 | Alice Brown | alice@x.com | Gold |
| C002 | Bob Smith | bob@y.com | Silver |
| C003 | Chen Wei | chen@z.cn | Unknown |
| C004 | Diana Prince | diana@x.com | Gold |
| C005 | Élodie Martin | elodie@fr.fr | Bronze |
| C006 | Farid Khan | farid@pk.pk | Silver |
| C008 | Gina Lopez | gina@x.com | Bronze |

Rows before 8, exact duplicate rows 1, after 7. Raw `C002` name length 12, trimmed length 9.

## GOLD-02 — Row-level calculations

| order_id | qty | unit_price | discount | gross | sales | cost | profit | margin | ship_days | month |
|---|---|---|---|---|---|---|---|---|---|---|
| O1001 | 1 | 1200 | 0.00 | 1200 | 1200.00 | 800 | 400.00 | 0.3333 | 2 | 2024-01 |
| O1002 | 4 | 150 | 0.10 | 600 | 540.00 | 360 | 180.00 | 0.3333 | 1 | 2024-01 |
| O1003 | 10 | 20 | 0.00 | 200 | 200.00 | 80 | 120.00 | 0.6000 | 4 | 2024-02 |
| O1004 | 2 | 25 | 0.00 | 50 | 50.00 | 24 | 26.00 | 0.5200 | 1 | 2024-02 |
| O1005 | 2 | 1200 | 0.05 | 2400 | 2280.00 | 1600 | 680.00 | 0.2982 | 5 | 2024-03 |
| O1006 | 50 | 5 | 0.20 | 250 | 200.00 | 100 | 100.00 | 0.5000 | null | 2024-03 |
| O1007 | 1 | 150 | 0.00 | 150 | 150.00 | 90 | 60.00 | 0.4000 | 2 | 2024-04 |
| O1008 | 5 | 20 | 0.00 | 100 | 100.00 | 40 | 60.00 | 0.6000 | 2 | 2024-04 |
| O1009 | 1 | 1150 | 0.00 | 1150 | 1150.00 | 800 | 350.00 | 0.3043 | 5 | 2024-05 |
| O1010 | 3 | 25 | 0.00 | 75 | 75.00 | 36 | 39.00 | 0.5200 | 1 | 2024-05 |
| O1011 | 20 | 5 | 0.00 | 100 | 100.00 | 40 | 60.00 | 0.6000 | 2 | 2024-06 |
| O1012 | 2 | 150 | 0.10 | 300 | 270.00 | 180 | 90.00 | 0.3333 | 2 | 2024-06 |

Totals: gross 6575 · sales 6315 · cost 4150 · profit 2165 · margin 34.28% · Σqty 101.
Non-cancelled: sales 6115 · cost 4050 · profit 2065 · 11 orders.
`ship_days`: mean 2.4545 (11 non-null), median 2. Discount amount total 260.
Size band (`>20` bulk, `5–20` medium, else small): bulk 1 · medium 3 · small 8.

## GOLD-03 — Joins (orders 12 rows × deduplicated customers 7 rows on `cust_id`)

| Join | Rows | Notes |
|---|---|---|
| Inner | 11 | |
| Left outer | 12 | `O1010` customer columns null |
| Right outer | 12 | `C008` order columns null |
| Full outer | 13 | |
| Left anti | 1 | `O1010` |
| Right anti | 1 | `C008` |
| Left semi (customers having orders) | 6 | C001–C006 |
| Inner with **un-deduplicated** customers (8 rows) | 14 | fan-out: C001's 3 orders doubled — tool should warn |
| Cross join products × stores | 30 | |
| Products never sold | 1 | P06 |
| Stores never sold | 1 | S5 |

## GOLD-04 — Aggregations

By customer region (all statuses):

| region | sales | orders | qty | distinct customers |
|---|---|---|---|---|
| Asia | 1500 | 3 | 12 | 2 |
| East | 3900 | 5 | 27 | 2 |
| Europe | 200 | 1 | 50 | 1 |
| Unknown | 75 | 1 | 3 | 1 |
| West | 640 | 2 | 9 | 1 |

By category: Furniture sales 1085 / profit 395 / qty 12 · Office Supplies 300 / 160 / 70 · Technology 4930 / 1610 / 19.
By month (sales, orders): Jan 1740, 2 · Feb 250, 2 · Mar 2480, 2 · Apr 250, 2 · May 1225, 2 · Jun 370, 2.
By ship mode: Express 1035 (avg ship days 1.40) · Standard 5280 (avg ship days 3.3333, 6 non-null).
By status: Cancelled 200 (1) · Delivered 3835 (10) · Returned 2280 (1).
By segment: Consumer 3020 / profit 1046 / margin 34.64% · Corporate 840 / 340 / 40.48% · Home Office 2380 / 740 / 31.09% · Unknown 75 / 39 / 52.00%.
Distinct `cust_id` in orders: 7.

## GOLD-05 — Pivot: Region × Category, Sum of sales (with grand totals)

| region | Furniture | Office Supplies | Technology | Grand Total |
|---|---|---|---|---|
| Asia | 150 | 0 | 1350 | 1500 |
| East | 320 | 100 | 3480 | 3900 |
| Europe | 0 | 200 | 0 | 200 |
| Unknown | 75 | 0 | 0 | 75 |
| West | 540 | 0 | 100 | 640 |
| **Grand Total** | **1085** | **300** | **4930** | **6315** |

Empty cells: `0` when "fill empty with 0" is on, **blank** otherwise (default in Excel / Power BI / Tableau is blank).

Same pivot with Sum of qty: Asia 1/0/11 (12) · East 4/20/3 (27) · Europe 0/50/0 (50) · Unknown 3/0/0 (3) · West 4/0/5 (9) · Total 12/70/19 (101).

## GOLD-06 — Unpivot targets + attainment

Unpivoted: 8 rows (`region, quarter, target`).

| region | quarter | target | actual sales (all statuses) | attainment |
|---|---|---|---|---|
| East | 2024-Q1 | 3000 | 3530 | 117.67% |
| West | 2024-Q1 | 600 | 540 | 90.00% |
| Asia | 2024-Q1 | 1500 | 200 | 13.33% |
| Europe | 2024-Q1 | 300 | 200 | 66.67% |
| East | 2024-Q2 | 2000 | 370 | 18.50% |
| West | 2024-Q2 | 300 | 100 | 33.33% |
| Asia | 2024-Q2 | 1000 | 1300 | 130.00% |
| Europe | 2024-Q2 | 200 | 0 | 0.00% |

Total target 8900. `Unknown` (75) has no target → excluded by the join (left join from targets) — it must not disappear from total actuals elsewhere. Tableau blend with no quarter in view: East target = 5000.

## GOLD-07 — Window functions per customer (GOLD-07a)

Partition by `cust_id`, order by `order_date`.

| cust_id | order_id | sales | running | order_seq | prev_sales | days_since_prev |
|---|---|---|---|---|---|---|
| C001 | O1001 | 1200 | 1200 | 1 | null | null |
| C001 | O1004 | 50 | 1250 | 2 | 1200 | 40 |
| C001 | O1012 | 270 | 1520 | 3 | 50 | 132 |
| C002 | O1002 | 540 | 540 | 1 | null | null |
| C002 | O1008 | 100 | 640 | 2 | 540 | 104 |
| C003 | O1003 | 200 | 200 | 1 | null | null |
| C003 | O1009 | 1150 | 1350 | 2 | 200 | 103 |
| C004 | O1005 | 2280 | 2280 | 1 | null | null |
| C004 | O1011 | 100 | 2380 | 2 | 2280 | 99 |
| C005 | O1006 | 200 | 200 | 1 | null | null |
| C006 | O1007 | 150 | 150 | 1 | null | null |
| C009 | O1010 | 75 | 75 | 1 | null | null |

## GOLD-08 — Monthly window calculations (all statuses)

| month | sales | running | diff prev | MoM % | MA3 strict | MA3 partial | % of total |
|---|---|---|---|---|---|---|---|
| 2024-01 | 1740 | 1740 | null | null | null | 1740.00 | 27.55% |
| 2024-02 | 250 | 1990 | −1490 | −85.63% | null | 995.00 | 3.96% |
| 2024-03 | 2480 | 4470 | 2230 | 892.00% | 1490.00 | 1490.00 | 39.27% |
| 2024-04 | 250 | 4720 | −2230 | −89.92% | 993.33 | 993.33 | 3.96% |
| 2024-05 | 1225 | 5945 | 975 | 390.00% | 1318.33 | 1318.33 | 19.40% |
| 2024-06 | 370 | 6315 | −855 | −69.80% | 615.00 | 615.00 | 5.86% |

## GOLD-09 — Ranking order sales (descending)

| order_id | sales | dense | competition (min) | row_number | percent_rank `(min−1)/(n−1)` | % of total |
|---|---|---|---|---|---|---|
| O1005 | 2280 | 1 | 1 | 1 | 0.0000 | 36.10% |
| O1001 | 1200 | 2 | 2 | 2 | 0.0909 | 19.00% |
| O1009 | 1150 | 3 | 3 | 3 | 0.1818 | 18.21% |
| O1002 | 540 | 4 | 4 | 4 | 0.2727 | 8.55% |
| O1012 | 270 | 5 | 5 | 5 | 0.3636 | 4.28% |
| O1003 | 200 | 6 | 6 | 6 | 0.4545 | 3.17% |
| O1006 | 200 | 6 | 6 | 7 | 0.4545 | 3.17% |
| O1007 | 150 | 7 | 8 | 8 | 0.6364 | 2.38% |
| O1008 | 100 | 8 | 9 | 9 | 0.7273 | 1.58% |
| O1011 | 100 | 8 | 9 | 10 | 0.7273 | 1.58% |
| O1010 | 75 | 9 | 11 | 11 | 0.9091 | 1.19% |
| O1004 | 50 | 10 | 12 | 12 | 1.0000 | 0.79% |

Ties broken for row_number by original order (`O1003` before `O1006`, `O1008` before `O1011`) — SEM-09. Tableau `RANK_MODIFIED` for the 200s = 7; `RANK_AVG`/Excel `RANK.AVG` = 6.5.

## GOLD-10 — LOD

**10a** FIXED first order date per customer: C001 2024-01-05 · C002 2024-01-17 · C003 2024-02-02 · C004 2024-03-03 · C005 2024-03-21 · C006 2024-04-09 · C009 2024-05-28.
**10b** INCLUDE customer, average per-customer sales by region: Asia 750 · East 1950 · Europe 200 · Unknown 75 · West 640.
**10c** Orders-per-customer histogram: 1 order → 3 customers (C005, C006, C009) · 2 orders → 3 (C002, C003, C004) · 3 orders → 1 (C001).
EXCLUDE region denominator: 6315 (East share 61.76%).

## GOLD-11 — Cohort retention (cohort = month of first order; all statuses; distinct customers)

| cohort | size | M+0 | M+1 | M+2 | M+3 | M+4 | M+5 |
|---|---|---|---|---|---|---|---|
| 2024-01 | 2 | 2 | 1 | 0 | 1 | 0 | 1 |
| 2024-02 | 1 | 1 | 0 | 0 | 1 | — | — |
| 2024-03 | 2 | 2 | 0 | 0 | 1 | — | — |
| 2024-04 | 1 | 1 | 0 | 0 | — | — | — |
| 2024-05 | 1 | 1 | 0 | — | — | — | — |

As %: 2024-01 → 100%, 50%, 0%, 50%, 0%, 50%. `—` = period not yet observable (should render blank, not 0).

## GOLD-12 — Fuzzy join `product_aliases` → `products.product_name`

Similarity = `1 − Levenshtein(lower(a), lower(b)) / max(len(a), len(b))`, threshold 0.80.

| alias | best match | distance | similarity | matched? |
|---|---|---|---|---|
| Ofice Chair | Office Chair | 1 | 0.9167 | yes |
| Laptop Pro14 | Laptop Pro 14 | 1 | 0.9231 | yes |
| Desk Lamps | Desk Lamp | 1 | 0.9000 | yes |
| Wireles Mouse | Wireless Mouse | 1 | 0.9286 | yes |
| Ergonomic Footrest | Standing Desk | 16 | 0.2222 | no |

Note: Power Query fuzzy merge uses Jaccard-based similarity, so its scores differ; the **match set** must be identical at threshold 0.80.

## GOLD-13 — As-of FX join (rate on or before `order_date`)

| order_id | order_date | eur_usd |
|---|---|---|
| O1001–O1004 | 2024-01-05 … 2024-02-14 | 1.10 |
| O1005, O1006 | 2024-03-03, 2024-03-21 | 1.08 |
| O1007–O1010 | 2024-04-09 … 2024-05-28 | 1.07 |
| O1011, O1012 | 2024-06-10, 2024-06-25 | 1.09 |

Note O1004 (2024-02-14) gets 1.10 — the 2024-02-15 rate is one day later. Only store `S4` (Paris) transacts in EUR: `O1006` 200 EUR × 1.08 = **216.00 USD**.

## GOLD-14 — Parent–child hierarchy

| emp_id | path | depth | Level1 | Level2 | Level3 | Level4 |
|---|---|---|---|---|---|---|
| E1 | E1 | 1 | Grace Hopper | | | |
| E2 | E1\|E2 | 2 | Grace Hopper | Ken Thompson | | |
| E3 | E1\|E3 | 2 | Grace Hopper | Ada Lovelace | | |
| E4 | E1\|E2\|E4 | 3 | Grace Hopper | Ken Thompson | Linus Torvalds | |
| E5 | E1\|E2\|E5 | 3 | Grace Hopper | Ken Thompson | Margaret Hamilton | |
| E6 | E1\|E2\|E6 | 3 | Grace Hopper | Ken Thompson | Tim Berners-Lee | |
| E7 | E1\|E3\|E7 | 3 | Grace Hopper | Ada Lovelace | Barbara Liskov | |
| E8 | E1\|E2\|E4\|E8 | 4 | Grace Hopper | Ken Thompson | Linus Torvalds | Dennis Ritchie |

Max depth 4. Hierarchical RLS: E2 sees East + West + Asia = 6040.

## GOLD-15 — Pareto / ABC by customer (A ≤ 80% cumulative, B ≤ 95%, else C)

| cust_id | sales | cumulative % | class |
|---|---|---|---|
| C004 | 2380 | 37.69% | A |
| C001 | 1520 | 61.76% | A |
| C003 | 1350 | 83.14% | B |
| C002 | 640 | 93.27% | B |
| C005 | 200 | 96.44% | C |
| C006 | 150 | 98.81% | C |
| C009 | 75 | 100.00% | C |

(SEM-13: some tools classify the row that *crosses* 80% as A — then C003 would be A. Pick one and document.)

## GOLD-16 — Running distinct customers by month

| month | active | new | cumulative distinct |
|---|---|---|---|
| 2024-01 | 2 | 2 | 2 |
| 2024-02 | 2 | 1 | 3 |
| 2024-03 | 2 | 2 | 5 |
| 2024-04 | 2 | 1 | 6 |
| 2024-05 | 2 | 1 | 7 |
| 2024-06 | 2 | 0 | 7 |

## GOLD-17 — Time intelligence (non-cancelled)

| month | sales | YTD | QTD | FYTD (FY from April) |
|---|---|---|---|---|
| 2024-01 | 1740 | 1740 | 1740 | (FY2024 running; needs 2023 data) |
| 2024-02 | 250 | 1990 | 1990 | |
| 2024-03 | 2280 | 4270 | 4270 | |
| 2024-04 | 250 | 4520 | 250 | 250 |
| 2024-05 | 1225 | 5745 | 1475 | 1475 |
| 2024-06 | 370 | 6115 | 1845 | 1845 |

MTD on 2024-05-20 = 1150. Previous-quarter for Q2 = 4270.

## GOLD-18 — Top 3 products + Others (all statuses)

Product totals: Laptop Pro 14 4630 · Office Chair 960 · Notebook A5 Pack 300 · Wireless Mouse 300 · Desk Lamp 125.

Expected Top 3 + Others: Laptop Pro 14 4630 · Office Chair 960 · Notebook A5 Pack 300 · **Others 425** (Wireless Mouse 300 + Desk Lamp 125). Grand total still 6315.

> Tie rule (SEM-09): Notebook A5 Pack and Wireless Mouse both have 300. With "sort by sales desc, then name asc", Notebook A5 Pack is #3. Others = Desk Lamp 125 + Wireless Mouse 300 = 425. With `TOPN` in DAX, **both** tied items are returned (4 rows) and Others = 125 — your tool must document which behaviour it uses.

## GOLD-19 — RFM (as of 2024-06-30, non-cancelled)

Scoring rule: R ≤30 d → 3, ≤60 → 2, else 1 · F ≥3 → 3, 2 → 2, 1 → 1 · M ≥1500 → 3, ≥500 → 2, else 1.

| cust_id | last order | R (days) | F | M | RFM |
|---|---|---|---|---|---|
| C001 | 2024-06-25 | 5 | 3 | 1520 | 333 |
| C002 | 2024-04-30 | 61 | 2 | 640 | 122 |
| C003 | 2024-05-15 | 46 | 2 | 1350 | 222 |
| C004 | 2024-06-10 | 20 | 2 | 2380 | 323 |
| C006 | 2024-04-09 | 82 | 1 | 150 | 111 |
| C009 | 2024-05-28 | 33 | 1 | 75 | 211 |

C005 has only a cancelled order → absent.

## GOLD-20 — Binning `qty`

Custom edges (0,1], (1,5], (5,20], (20,∞) labelled `1`, `2-5`, `6-20`, `21+`: 3 · 6 · 2 · 1. (= Excel `FREQUENCY(qty,{1,5,20})` → {3,6,2,1}.)
Equal-frequency 4 bins on sales (pandas `qcut`, linear quantiles): (49.999,100] 4 · (100,200] 3 · (200,692.5] 2 · (692.5,2280] 3 — SEM-04: tie handling makes bins unequal.
Fixed width 500 on sales: [0,500) 8 · [500,1000) 1 · [1000,1500) 2 · [1500,2000) 0 · [2000,2500) 1.

## GOLD-21 — Returns & net sales

| order_id | sales | refund | net |
|---|---|---|---|
| O1003 | 200 | 40 | 160 |
| O1005 | 2280 | 2280 | 0 |
| all others | sales | 0 | sales |

Refunds 2320 · Net sales (non-cancelled) 3795 · Return rate (returned orders / non-cancelled orders) 2/11 = 18.18% · refunds / non-cancelled sales = 37.94%.

## GOLD-22 — Store productivity

| store | sales | sqft | sales/sqft |
|---|---|---|---|
| S1 NYC Flagship | 3900 | 12000 | 0.3250 |
| S2 Seattle Hub | 715 | 8000 | 0.0894 |
| S3 Shanghai Mall | 1500 | 10000 | 0.1500 |
| S4 Paris Rive | 200 | 5000 | 0.0400 |
| S5 Berlin Popup | 0 | 2000 | 0.0000 |

S5 must appear (left join from stores / "show items with no data").

---

## GOLD-30 — Descriptive statistics on `sales` (n = 12)

sorted: 50, 75, 100, 100, 150, 200, 200, 270, 540, 1150, 1200, 2280

| Stat | Value |
|---|---|
| sum / mean / median | 6315 / 526.25 / 200 |
| mode (first occurring, Excel MODE.SNGL) | 200 (100 and 200 both appear twice) |
| min / max / range | 50 / 2280 / 2230 |
| STDEV.S / STDEV.P | 683.0917 / 654.0105 |
| VAR.S / VAR.P | 466614.2045 / 427729.6875 |
| standard error | 197.1916 |
| 95% CI half-width (t, df 11) | 434.0 |
| SKEW / KURT (excess, bias-corrected) | 1.8646 / 3.2205 |
| AVEDEV / TRIMMEAN(20%) | 510.8333 / 398.5 |
| Q1/Q3 QUARTILE.INC (linear) | 100 / 692.5 |
| Q1/Q3 QUARTILE.EXC (n+1) | 100 / 997.5 |
| Q3 under lower / higher / midpoint / nearest | 540 / 1150 / 845 / 540 |
| PERCENTILE.INC 0.9 / PERCENTILE.EXC 0.9 | 1195 / 1956 |
| PERCENTRANK.INC(200) | 0.454 (Excel truncates to 3 significant digits) |
| qty: geometric mean / harmonic mean / SUMSQ | 3.6039 / 2.2005 / 3065 |

## GOLD-31 — Correlation

Pearson r(qty, sales) = −0.2679 · r(unit_price, sales) = 0.9105.

## GOLD-32 — Two-sample tests (Express vs Standard sales)

Express {540, 50, 100, 75, 270}: mean 207.00 · Standard {1200, 200, 2280, 200, 150, 1150, 100}: mean 754.2857.

| Test | Statistic | df | p |
|---|---|---|---|
| Welch t (unequal var) | t = −1.6824 | 7.0036 | 0.1363 (two-tail) |
| Student t (pooled) | t = −1.4322 | 10 | 0.1826 (two-tail) |
| F-test variances (Std/Exp) | F = 16.1966 | (6, 4) | 0.0089 (one-tail) |
| One-sample t vs 300 (all 12) | t = 1.1474 | 11 | 0.2756 |
| One-way ANOVA by category | F = 2.4684 (SSB 1,818,156.25; SSW 3,314,600) | (2, 9) | 0.1398 |

Excel `T.TEST(express, standard, 2, 3)` = 0.1363; `T.TEST(…,2,2)` = 0.1826.

## GOLD-33 — Outliers on sales

IQR (QUARTILE.INC, k=1.5): fences −788.75 / 1581.25 → outlier `O1005`.
Z-score (sample std): `O1005` z = 2.567 (only |z| > 2). Full z list in GOLD-02 order: 0.986, 0.020, −0.478, −0.697, 2.567, −0.478, −0.551, −0.624, 0.913, −0.661, −0.624, −0.375.

## GOLD-34 — Chi-square of independence

Contingency `ship_mode × is_Technology`: Express [Tech 1, Non-tech 4], Standard [Tech 4, Non-tech 3]. χ² = 1.6555 (no Yates correction), df 1, p = 0.1982.

## GOLD-35 — Simple regression & linear forecast

Monthly sales (all statuses) vs month index 1..6: slope −175.8571 · intercept 1668.0000 · R² 0.1260 · FORECAST.LINEAR(7) = 437.00.

## GOLD-36 — Multiple regression

`sales ~ qty + unit_price` (OLS, 12 rows): b₀ 77.4343 · b_qty 2.7995 · b_unit_price 1.2446 · R² 0.8320 · adjusted R² 0.7947.

## GOLD-37 — What-if (non-cancelled: sales 6115, cost 4050)

`profit(u) = 6115(1 − u) − 4050`

| u | 0% | 5% | 10% | 15% | 20% | 25% | 30% |
|---|---|---|---|---|---|---|---|
| profit | 2065.00 | 1759.25 | 1453.50 | 1147.75 | 842.00 | 536.25 | 230.50 |

Goal Seek profit = 0 → u = 33.77% (0.337694…). Row-level: O1001 profit 300 → discount 8.33%.
Scenarios: Base 2065.00 · Promo (10%) 1453.50 · Deep (25%) 536.25.

## GOLD-38 — Solver LP

max `60x + 13y + 200z` s.t. `2x + 0.5y + 5z ≤ 100`, `4x + y + 12z ≤ 220`, `z ≤ 10`, `x, y, z ≥ 0` → **x = 25, y = 0, z = 10, objective = 3500** (both constraints 1 and 2 and the bound on z are binding). Same with integer constraints.

---

## GOLD-40 — Date serials

Excel 1900 system: `2024-01-05` = 45296. `DATEVALUE("2024-01-05")` = 45296. Epoch for conversion: 1899-12-30.

## GOLD-41 — Ages & tenure (as of 2024-06-30)

| cust | age | tenure days |
|---|---|---|
| C001 | 39 | 532 |
| C002 | 33 | 496 |
| C003 | 45 | 483 |
| C004 | 32 | 470 |
| C005 | 36 | 456 |
| C006 | 23 | 415 |
| C008 | 28 | 366 |

`DATEDIF("1985-03-02","2024-06-30","Y")` = 39, `"YM"` = 3.

## GOLD-42 — Week numbers & weekdays of order dates

| order | date | weekday | Excel WEEKNUM (type 1, Sun start) | ISO week | day of year |
|---|---|---|---|---|---|
| O1001 | 2024-01-05 | Friday | 1 | 1 | 5 |
| O1002 | 2024-01-17 | Wednesday | 3 | 3 | 17 |
| O1003 | 2024-02-02 | Friday | 5 | 5 | 33 |
| O1004 | 2024-02-14 | Wednesday | 7 | 7 | 45 |
| **O1005** | **2024-03-03** | **Sunday** | **10** | **9** | 63 |
| O1006 | 2024-03-21 | Thursday | 12 | 12 | 81 |
| O1007 | 2024-04-09 | Tuesday | 15 | 15 | 100 |
| O1008 | 2024-04-30 | Tuesday | 18 | 18 | 121 |
| O1009 | 2024-05-15 | Wednesday | 20 | 20 | 136 |
| O1010 | 2024-05-28 | Tuesday | 22 | 22 | 149 |
| O1011 | 2024-06-10 | Monday | 24 | 24 | 162 |
| O1012 | 2024-06-25 | Tuesday | 26 | 26 | 177 |

NETWORKDAYS(order_date, ship_date) inclusive: O1001 1 · O1002 2 · O1003 3 · O1004 2 · O1005 5 · O1006 null · O1007 3 · O1008 3 · O1009 4 · O1010 2 · O1011 3 · O1012 3.
`WORKDAY("2024-05-24", 3, {"2024-05-27"})` = 2024-05-30. `EOMONTH("2024-02-14",0)` = 2024-02-29. `EDATE("2024-01-31",1)` = 2024-02-29.

## GOLD-43 — Fiscal calendar (FY starts April; FY named by end year)

O1001–O1006 (Jan–Mar 2024) → FY2024, fiscal Q4. O1007–O1012 (Apr–Jun 2024) → FY2025, fiscal Q1.

---

## GOLD-50…59 — Function-library checks

| ID | Expression | Expected |
|---|---|---|
| GOLD-50 | `SUMIFS(sales, ship_mode,"Express")` · `SUMPRODUCT(qty,unit_price)` · `MOD(-7,3)` · `ROUND(2.5,0)` · `ROUND(-2.5,0)` · `ROUND(0.125,2)` · `ROMAN(2024)` | 1035 · 6575 · 2 · 3 · −3 · 0.13 · MMXXIV |
| GOLD-51 | `COUNTBLANK(ship_date)` · `COUNTIFS(status,"Delivered")` · `AVERAGEIFS(sales,ship_mode,"Standard")` · `MAXIFS(sales,status,"Delivered")` · `LARGE(sales,3)` · `SMALL(sales,2)` · `RANK.EQ(200,sales)` · `RANK.AVG(200,sales)` · `NORM.S.INV(0.975)` | 1 · 10 · 754.2857 · 1200 · 1150 · 75 · 6 · 6.5 · 1.959964 |
| GOLD-52 | `ROWS(FILTER(tbl,qty>=10))` · `COUNTA(UNIQUE(cust_id))` · `TAKE(SORTBY(order_id,sales,-1),3)` · `GROUPBY(ship_mode,sales,SUM)` · `XLOOKUP("C009",cust_id,name,"Unknown")` · `VLOOKUP("P02",products,6,FALSE)` | 3 · 7 · {O1005;O1001;O1009} · Express 1035 / Standard 5280 · Unknown · 150 |
| GOLD-53 | `FIND("@","alice@x.com")` · `PROPER(TRIM("  bob smith "))` · `TEXTAFTER("alice@x.com","@")` · `TEXT(DATE(2024,3,3),"dddd")` · `NUMBERVALUE("1.234,56",",",".")` · `REGEXEXTRACT("O1012","\d+")` · `TEXTJOIN(", ",TRUE,SORT(UNIQUE(region)))` (customers, excl. blank) | 6 · Bob Smith · x.com · Sunday · 1234.56 · 1012 · Asia, East, Europe, West |
| GOLD-54 | `WEEKNUM("2024-03-03")` · `ISOWEEKNUM("2024-03-03")` · `NETWORKDAYS("2024-03-03","2024-03-08")` · `DATEDIF(…,"Y")` | 10 · 9 · 5 · 39 |
| GOLD-55 | `IFS(qty>20,"bulk",qty>=5,"medium",TRUE,"small")` counts · `IFERROR(1/0,"n/a")` · `LET(s,sales,c,cost,SUM(s-c))` | 1/3/8 · n/a · 2165 |
| GOLD-56 | `PMT(5%/12,36,30000)` · `FV(4%/12,60,-200)` · `NPV(10%,3000,4200,6800)-10000` · `IRR({-10000,3000,4200,6800})` · `SLN(10000,1000,5)` · `DDB(10000,1000,5,1)` | −899.13 · 13,259.80 · 1,307.29 · 16.34% · 1800 · 4000 |
| GOLD-57 | DAX: `DISTINCTCOUNT(Orders[cust_id])` · `[Sales]` · East `% of total` · `TOTALYTD` at Jun (non-cancelled) · `PATH` E8 · `DIVIDE(1,0,-1)` | 7 · 6315 · 61.76% · 6115 · E1\|E2\|E4\|E8 · −1 |
| GOLD-58 | Tableau: `COUNTD([cust_id])` · `SPLIT([email],"@",2)` for alice · `{FIXED [cust_id]: MIN([order_date])}` for C004 · `WINDOW_AVG(SUM([Sales]),-2,0)` at May | 7 · x.com · 2024-03-03 · 1318.33 |
| GOLD-59 | M: `Date.EndOfMonth(#date(2024,2,14))` · `Text.Proper(Text.Trim("  bob smith "))` · `List.Sum({1,4,10,2,2,50,1,5,1,3,20,2})` | 2024-02-29 · Bob Smith · 101 |

---

## Appendix A — Reference computation script (pandas)

```python
import pandas as pd, numpy as np
# load the CSV blocks from 01-reference-datasets.md as customers, products, orders, stores, returns, targets
c = customers.drop_duplicates().copy()
c["name"] = c["name"].str.strip().str.title()
c["email"] = c["email"].str.lower()
c["loyalty_tier"] = c["loyalty_tier"].fillna("Unknown")

o = orders.merge(products[["prod_id","unit_cost","category","product_name"]], on="prod_id", how="left")
o["gross"]  = o.qty * o.unit_price
o["sales"]  = (o.qty * o.unit_price * (1 - o.discount)).round(2)
o["cost"]   = o.qty * o.unit_cost
o["profit"] = o.sales - o.cost
o["ship_days"] = (o.ship_date - o.order_date).dt.days
o["month"] = o.order_date.dt.to_period("M").astype(str)
oc = o.merge(c[["cust_id","segment","region","country"]], on="cust_id", how="left")
oc["region"] = oc["region"].fillna("Unknown")

pd.pivot_table(oc, index="region", columns="category", values="sales",
               aggfunc="sum", fill_value=0, margins=True)          # GOLD-05
targets.melt(id_vars="region", var_name="quarter", value_name="target")  # GOLD-06
m = oc.groupby("month").sales.sum()
m.cumsum(); m.pct_change(); m.rolling(3).mean()                     # GOLD-08
oc.sales.rank(method="dense", ascending=False)                      # GOLD-09
np.quantile(oc.sales, [.25,.75], method="linear")                   # QUARTILE.INC
np.quantile(oc.sales, [.25,.75], method="weibull")                  # QUARTILE.EXC
np.polyfit(np.arange(1,7), m.values, 1)                             # GOLD-35
pd.merge_asof(orders.sort_values("order_date"), fx.sort_values("rate_date"),
              left_on="order_date", right_on="rate_date")           # GOLD-13
```
