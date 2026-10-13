# P08 — Analytical Calculations (Window, Table Calcs, LOD, Time Intelligence, Business Patterns)

**Goal:** everything that depends on *other rows* or a *different level of detail* than the current one — the hardest area to get exactly right and the one users test first.
**Inspired by:** Tableau table calculations & LOD expressions, Power BI DAX window functions / visual calculations / time intelligence, KNIME *Moving Aggregation, Lag Column, Cumulative*, Alteryx *Multi-Row Formula, Running Total*, SQL window functions, Excel PivotTable "Show Values As".
**Input:** GlobalMart model (P07) / `stg_orders_enriched`.

---

## Stage A — Table-calculation addressing & partitioning (the core mechanic)

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P08.S001 ★ | "Compute using": Table (across / down / across then down / down then across), Pane (…), Cell, specific dimensions | [TB] | changing addressing changes results predictably |
| P08.S002 ★ | Partition vs addressing fields selection with "Restarting every" | [TB][SQL PARTITION BY][DAX PARTITIONBY] | running sum restarts per customer (GOLD-07a) |
| P08.S003 | Sort order inside the window (specific field, custom) | [TB][SQL ORDER BY][DAX ORDERBY] | |
| P08.S004 | Nested table calcs, each with its own addressing | [TB] | |
| P08.S005 | Secondary calculation (quick table calc on top of quick table calc) | [TB] | % of total of running sum |
| P08.S006 | Table calc filter (hide marks without changing calc) | [TB `LOOKUP(ATTR(x),0)` filter trick][PBI visual-level filters on visual calcs] | hide Jan but Feb MoM still uses Jan |
| P08.S007 | Visual calculations in the visual's matrix (ROWS/COLUMNS/ROWS COLUMNS axis) | [PBI] | |
| P08.S008 | PivotTable "Show Values As" | [XL] | % of Grand/Column/Row/Parent total, Difference From, % Difference From, Running Total In, % Running Total, Rank Smallest/Largest, Index |

## Stage B — Quick table calcs / standard window functions

All on monthly `[Sales]` (all statuses) unless stated: `Jan 1740, Feb 250, Mar 2480, Apr 250, May 1225, Jun 370` (GOLD-08).

| Step | Calculation | Tools | Expected |
|---|---|---|---|
| P08.S020 ★ | Running total | all | 1740, 1990, 4470, 4720, 5945, 6315 |
| P08.S021 ★ | Difference from previous | all | —, −1490, 2230, −2230, 975, −855 |
| P08.S022 ★ | Percent difference (MoM %) | all | —, −85.63%, 892.00%, −89.92%, 390.00%, −69.80% |
| P08.S023 ★ | Percent of total | all | 27.55%, 3.96%, 39.27%, 3.96%, 19.40%, 5.86% |
| P08.S024 ★ | Moving average (3, current + 2 previous) — strict | all | —, —, 1490.00, 993.33, 1318.33, 615.00 |
| P08.S025 | Moving average — allow partial window | [TB default][DAX WINDOW] | 1740.00, 995.00, 1490.00, 993.33, 1318.33, 615.00 |
| P08.S026 ★ | Rank (competition, dense, unique/row number, modified, percentile) on order sales | all | GOLD-09 |
| P08.S027 | Percentile rank | [TB RANK_PERCENTILE][DAX][XL PERCENTRANK] | GOLD-09 |
| P08.S028 | Year-over-year growth / compound growth rate | all | on Full |
| P08.S029 | YTD total, YTD growth | [TB quick calc][DAX] | GOLD-17 |
| P08.S030 | First / Last / Index / Size | [TB][DAX INDEX] | |
| P08.S031 | Lookup offset (−1, +1, first, last) | [TB LOOKUP][DAX OFFSET][SQL LAG/LEAD][KN Lag Column] | per-customer `prev_sales` (GOLD-07a) |
| P08.S032 | Previous value recursion (`PREVIOUS_VALUE`) | [TB][AX Multi-Row] | compound balance |
| P08.S033 | Window min/max/median/stdev/var/percentile | [TB WINDOW_*][KN Moving Aggregation] | |
| P08.S034 | Days since previous order per customer | [SQL][KN][AX] | C001: —, 40, 132 (GOLD-07a) |
| P08.S035 | Running distinct count | [TB (LOD trick)][DAX][SQL] | new customers per month: 2,1,2,1,1,0; cumulative 2,3,5,6,7,7 (GOLD-16) |
| P08.S036 | Cumulative distribution / Lorenz & Gini | [TB][KN] | |
| P08.S037 | Ranking with ties & Top N filter by rank inside partition | all | top 1 order per customer |

## Stage C — Level-of-detail (LOD) expressions

| Step | Feature | Tools | Example | Expected |
|---|---|---|---|---|
| P08.S050 ★ | FIXED at dimension | [TB][DAX ALLEXCEPT / CALCULATE][LK derived table][TP aggregate+join] | `{FIXED [cust_id] : MIN([order_date])}` | first-order dates (GOLD-10a) |
| P08.S051 ★ | FIXED with no dimension (table-scoped) | [TB `{SUM([Sales])}`][DAX ALL] | grand total on every row | 6315 |
| P08.S052 ★ | INCLUDE (finer than view) | [TB][DAX AVERAGEX(VALUES(cust),[Sales])] | `AVG({INCLUDE [cust_id] : SUM([Sales])})` by region | Asia 750, East 1950, Europe 200, West 640, Unknown 75 (GOLD-10b) |
| P08.S053 ★ | EXCLUDE (coarser than view) | [TB][DAX ALL(col)] | region sales vs `{EXCLUDE [region] : SUM(Sales)}` | denominator 6315 |
| P08.S054 | Nested LOD | [TB] | `{FIXED [region] : AVG({FIXED [cust_id] : SUM([Sales])})}` | same as INCLUDE result |
| P08.S055 | LOD × filter order of operations | [TB] | Extract/data-source filters → context filters → FIXED → dimension filters → INCLUDE/EXCLUDE → measure filters → table calcs | FIXED ignores dimension filter on `ship_mode` unless made a **context filter** — must replicate |
| P08.S056 ★ | Order-count-per-customer histogram | [TB "bin on LOD"] | `{FIXED cust_id : COUNTD(order_id)}` binned | 1 order: 3 custs, 2 orders: 3, 3 orders: 1 (GOLD-10c) |
| P08.S057 | Customer acquisition cohort | [TB][DAX][SQL] | cohort = month of first order | GOLD-11 |
| P08.S058 | Proportional brushing (% of selection vs total) | [TB] | | |
| P08.S059 | DAX equivalents via CALCULATE context transition | [PBI] | `CALCULATE(MIN(Orders[order_date]), ALLEXCEPT(Orders, Orders[cust_id]))` | same as S050 |

## Stage D — Time intelligence

Non-cancelled sales by month: `Jan 1740, Feb 250, Mar 2280, Apr 250, May 1225, Jun 370` (GOLD-17).

| Step | Calculation | Tools | Expected |
|---|---|---|---|
| P08.S070 ★ | YTD | all | 1740, 1990, 4270, 4520, 5745, 6115 |
| P08.S071 ★ | QTD | all | 1740, 1990, 4270, 250, 1475, 1845 |
| P08.S072 ★ | MTD (daily grain) | all | on 2024-05-20: 1150 (O1009 only, excl. O1008 on 04-30) |
| P08.S073 ★ | Prior period (previous month / quarter / year) | all | Q2 vs Q1: 1845 vs 4270 |
| P08.S074 ★ | Same period last year / YoY % | all | on Full |
| P08.S075 | Parallel period / shifted windows (DATEADD −3 months) | [DAX][TB DATEADD] | |
| P08.S076 | Rolling 12 months / trailing N days | all | |
| P08.S077 | Fiscal YTD (FY starts April) | [DAX TOTALYTD(…,"03-31")][TB fiscal start] | on 2024-06-30 FYTD = Apr+May+Jun = 1845 |
| P08.S078 | Week-to-date with ISO weeks | | |
| P08.S079 | Period-over-period with incomplete current period (prorate / compare same # of days) | [TB][PBI] | |
| P08.S080 | Semi-additive: opening/closing balance, average balance | [DAX] | P07.S013 |
| P08.S081 | Date-relative filter (last N complete months, anchored to a date) | [TB relative date filter with anchor][PBI relative date slicer] | anchor 2024-06-30, last 3 months → Apr–Jun |
| P08.S082 | Custom calendar time intelligence (4-4-5) | [DAX custom][TB] | |

## Stage E — Business analytics patterns

| Step | Pattern | Tools | Expected |
|---|---|---|---|
| P08.S100 ★ | Pareto / ABC classification (80/15/5) | all | A: C004, C001; B: C003, C002; C: C005, C006, C009 (GOLD-15) |
| P08.S101 ★ | Top N with "Others" bucket | [TB sets][PBI TOPN + Others pattern][QK dimension limits] | Top 3 products: Laptop Pro 14 4630, Office Chair 960, Notebook A5 Pack 300, Others 425 (GOLD-18) |
| P08.S102 ★ | Cohort retention matrix | all | GOLD-11 |
| P08.S103 ★ | RFM scoring (as of 2024-06-30, excl. cancelled) | all | GOLD-19 |
| P08.S104 | Customer lifetime value (simple: AOV × freq × margin × lifespan) | all | |
| P08.S105 | Basket / market-basket co-occurrence | [KN Association Rules][AX MB] | P10 |
| P08.S106 | New vs returning vs lost customers per period | all | Jun: 0 new, 2 returning |
| P08.S107 | Budget vs actual with variance & variance % | all | GOLD-06 |
| P08.S108 | Price-volume-mix (PVM) bridge | [PBI waterfall][TB] | |
| P08.S109 | Contribution / "what drove the change" decomposition | [PBI decomposition tree][TB Explain Data] | P19 |
| P08.S110 | Weighted average (margin weighted by sales) | all | 2165 / 6315 = 34.28% (≠ simple avg of row margins 44.52%) |
| P08.S111 | Ratio of sums vs sum of ratios trap | — | SEM-11 |
| P08.S112 | Dynamic segmentation (customers into bands by measure, re-evaluated with filters) | [DAX pattern][TB LOD+bins] | |
| P08.S113 | Event-in-progress (orders open on date X) | [DAX][TB] | open on 2024-03-05: O1005 (ordered 03-03, shipped 03-08) → 1 |
| P08.S114 | Funnel conversion rates | [TB][PBI] | web sessions on Full |
| P08.S115 | Inventory days-of-supply, turnover | [DAX] | Full |
| P08.S116 | Currency conversion with as-of rate | [DAX][TB][KN] | O1006 (EUR store S4): 200 × 1.08 = 216 USD (GOLD-13) |
| P08.S117 | Allocation (top-down budget split by sales share) | [DAX][TB] | Q1 East target 3000 split by category sales share |
| P08.S118 | Statistical process control (mean ± 3σ control limits) | [TB reference bands][PBI] | |
| P08.S119 | Survival / time-to-event (time to second order) | [KN][AX] | |
| P08.S120 | Sessionization (gap > 30 min = new session) | [KN][AX Multi-Row][SQL] | Full web events |
