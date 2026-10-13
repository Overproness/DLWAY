# P02 — Profiling & Data Quality

**Goal:** understand every column before touching it, and codify quality rules that run on every refresh.
**Inspired by:** Power Query *Column quality / distribution / profile*, Tableau Prep *profile pane*, KNIME *Data Explorer, Statistics, Value Counter, Rule Engine, Data Validator*, Alteryx *Browse, Data Investigation tools*, Excel *Quick Analysis*.
**Input:** raw tables from P01.
**Output:** `profile_report`, `dq_rule_results`, `dq_quarantine` tables + a DQ dashboard (P13).

---

## Stage A — Column profiling (per column, per table)

| Step | Feature | Tools | Config | Expected on Mini |
|---|---|---|---|---|
| P02.S001 ★ | Column quality bar | [PQ][TP] | % valid / % error / % empty | `orders.ship_date`: 11 valid, 1 empty (8.3%) |
| P02.S002 ★ | Column distribution histogram | [PQ][TP][AX] | distinct vs unique counts | `orders.status`: 3 distinct, 2 unique (values appearing once: Returned, Cancelled) |
| P02.S003 ★ | Column profile statistics | [PQ][KN][AX] | count, nulls, distinct, unique, min, max, mean, median, std, zeros, NaN, empty string, error count | `orders.qty`: min 1, max 50, mean 8.4167 |
| P02.S004 | Profile on first 1000 rows vs entire dataset | [PQ] | toggle | Full: counts differ until toggled |
| P02.S005 | Value distribution (top-N value frequencies) | [PQ][KN Value Counter][TP] | top 10, bins for numeric | |
| P02.S006 | Length distribution for text | [TP][AX] | min/max/avg length, pattern profile (`AAA9999`) | `cust_id` pattern `A999` 100% |
| P02.S007 | Data type inference report | [KN][AX] | inferred type, confidence, conflicting values | D10: `unit_price` 98% numeric, 2% text |
| P02.S008 | Pattern / format detection | [AX][TP] | regex-like masks; % conforming | D11: 5 date formats detected |
| P02.S009 | Numeric distribution shape | [KN Data Explorer][AX] | skewness, kurtosis, histogram, box plot | sales skew 1.8646 (GOLD-30) |
| P02.S010 | Date column profile | [TP][KN] | min/max date, gaps, weekday histogram, future dates | D07 flagged |
| P02.S011 | Cardinality & key candidate detection | [KN][AX] | uniqueness ratio; suggests PK | `order_id` 100% unique → PK; `cust_id` in customers 87.5% unique (dup) |
| P02.S012 | Functional dependency detection | [AX][KN] | `city → country`, `sub_category → category` | both FDs hold on Mini |
| P02.S013 | Correlation matrix | [KN Linear Correlation / Rank Correlation][AX][XL ToolPak] | Pearson, Spearman, Kendall; numeric + nominal (Cramér's V) | `unit_price` vs `sales` r = 0.9105 (GOLD-31) |
| P02.S014 | Cross-table referential integrity check | [KN][AX] | FK→PK coverage | `orders.cust_id` → 1 orphan (`C009`) |
| P02.S015 | Missing-value pattern matrix | [KN Missing Value view][AX] | which columns are null together; MCAR/MAR hints | D20: income nulls concentrate in a segment |
| P02.S016 | Data Explorer interactive view | [KN] | sortable stats table with sparkline histograms | |
| P02.S017 | Summary statistics of whole table | [XL Descriptive Statistics][KN Statistics][AX Field Summary] | | matches GOLD-30 |
| P02.S018 | Profile drill: click a bar → filter preview | [TP][PQ] | brushing between columns | click `Asia` in region → orders profile shows 3 rows |
| P02.S019 | Profile export | [AX][KN] | as table / HTML / PDF | |

## Stage B — Quality rules (declarative)

Each rule has: `rule_id`, table, expression, severity (error/warn/info), action (fail run / quarantine row / flag / auto-fix).

| Step | Rule | Expression | Severity | Action | Expected hits on Mini |
|---|---|---|---|---|---|
| P02.S030 ★ | Not null | `order_id IS NOT NULL` | error | fail | 0 |
| P02.S031 ★ | Unique key | `COUNT(*) = COUNT(DISTINCT order_id)` | error | fail | 0 |
| P02.S032 ★ | Duplicate rows | full-row duplicate | warn | dedupe in P03 | customers: 1 |
| P02.S033 | Range | `qty BETWEEN 1 AND 1000` | error | quarantine | 0 (Full: D04+D05) |
| P02.S034 | Set membership | `status IN ('Delivered','Returned','Cancelled','Shipped','Pending')` | error | quarantine | 0 |
| P02.S035 | Regex | `email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'` (case-insensitive) | warn | flag | 0 (BOB@Y.COM passes ci) |
| P02.S036 | Cross-column | `ship_date >= order_date OR ship_date IS NULL` | error | quarantine | 0 (Full: D08) |
| P02.S037 | Conditional null | `ship_date IS NULL ⇒ status = 'Cancelled'` | warn | flag | 0 (Full: D09) |
| P02.S038 | Referential | `cust_id IN customers.cust_id` | warn | flag + "Unknown member" | 1 (`O1010`) |
| P02.S039 | Business rule | `unit_price <= list_price` | info | flag | 0 (O1009 is 1150 ≤ 1200) |
| P02.S040 | Business rule | `unit_price = list_price` | info | flag | 1 (`O1009`) |
| P02.S041 | Aggregate rule | `SUM(refund) <= SUM(sales)` per order | error | fail | 0 |
| P02.S042 | Freshness | `MAX(order_date) >= today() - 2` | warn | alert | (time-dependent) |
| P02.S043 | Volume | row count within ±20% of 7-day avg | warn | alert | |
| P02.S044 | Schema contract | expected columns/types; extra/missing → error | error | fail | X13 drift detected |
| P02.S045 | Distribution drift | PSI / KS vs baseline > 0.2 | warn | alert | |
| P02.S046 | Rule Engine (ordered if-then rules) | [KN Rule Engine] `$qty$ > 20 => "bulk"`; `TRUE => "normal"` | — | derive column | 1 bulk (`O1006`) |
| P02.S047 | Rule-based row filter / splitter | [KN Rule-based Row Splitter][AX Filter] | — | split pass/fail ports | |
| P02.S048 | Data Validator node (spec check) | [KN] | — | reference spec vs actual | |
| P02.S049 | Excel Data Validation as rule source | [XL] | list/whole number/date/length/custom formula | rules importable from an Excel validation range (see P14) |

## Stage C — Rule execution & reporting

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P02.S060 ★ | Rule results table | [KN][AX] | one row per rule × run: `rule_id, passed, failed_count, sample_failed_keys` |
| P02.S061 ★ | Quarantine output port | [KN][AX][TP] | failing rows routed to a separate table with `failed_rules` list column |
| P02.S062 | Error-row isolation (cell-level errors) | [PQ "Keep Errors"/"Remove Errors"/"Replace Errors"] | D10 conversion errors visible with error message & original value |
| P02.S063 | DQ score per table / column | [AX][KN] | weighted % passing |
| P02.S064 | DQ trend over runs | [PBI][TB] | stored history → line chart |
| P02.S065 | Fail-the-pipeline gate | [KN Breakpoint / Try-Catch][AX Test tool] | error-severity failures stop downstream, with a readable message |
| P02.S066 | Anomaly detection on metrics | [PBI anomaly detection][TB Pulse] | volume dip in Full 2022-07 (D30) flagged |
| P02.S067 | Notifications | [KN Send Email][PBI data alerts][TB data-driven alerts] | email/Teams/Slack with failure summary |

## Stage D — Investigation helpers

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P02.S080 | "View data" spreadsheet viewer with filter/sort/search | all | 5M rows scroll without freezing (virtualized) |
| P02.S081 | Row-level lineage: where did this row come from? | [TP][KN] | source file + line number |
| P02.S082 | Compare two tables (diff) | [KN Table Difference Checker][AX Expect Equal] | changed/added/removed rows with highlighted cells |
| P02.S083 | Explain a value (why is this null?) | [TB Explain Data] | see P19 |
| P02.S084 | Sample viewer with stratified sample | [AX][KN] | |
