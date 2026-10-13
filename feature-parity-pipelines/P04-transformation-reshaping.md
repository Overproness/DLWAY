# P04 — Transformation & Reshaping

**Goal:** every row/column/shape operation in Power Query, Tableau Prep, KNIME *Manipulation* category, Alteryx *Preparation/Transform* palettes and Excel.
**Input:** `clean_*` tables from P03.
**Output:** `stg_orders_enriched`, `stg_targets_long`, `stg_monthly`, and reshaped side tables.

---

## Stage A — Row operations

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P04.S001 ★ | Filter rows by condition | all | =, ≠, <, >, between, in list, contains, starts/ends with, is null, is not null, regex, top/bottom N, date relative (last N days, this quarter, YTD) | `status <> 'Cancelled'` → 11 rows |
| P04.S002 ★ | Compound filter (AND/OR groups) | all | nested groups | |
| P04.S003 | Filter by wildcard / condition / top N in Tableau's filter dialog | [TB] | General / Wildcard / Condition / Top tabs | |
| P04.S004 | Keep / remove top N, bottom N, alternate rows, range of rows | [PQ] | `Table.AlternateRows` | |
| P04.S005 | Row Splitter (two outputs: match / non-match) | [KN][AX Filter T/F] | | 11 / 1 |
| P04.S006 ★ | Sort (multi-key, asc/desc, custom order) | all | custom list `Jan,Feb,…`, sort by another column (PBI "Sort by column") | stable sort preserved (SEM-09) |
| P04.S007 | Remove blank rows | [PQ][TP][AX] | | |
| P04.S008 | Keep errors / remove errors | [PQ] | | |
| P04.S009 | Sampling | [KN Row Sampling][AX Sample][TP] | first N, random N/%, stratified by column, systematic every k-th, with seed | stratified 50% by region keeps proportions |
| P04.S010 | Partition (train/test) | [KN Partitioning][AX Create Samples] | absolute/relative, random/stratified/linear/draw first | used again in P10 |
| P04.S011 | Row ID / index column | all | from 0/1, custom start & increment, per group (`ROW_NUMBER() OVER(PARTITION BY)`) | |
| P04.S012 | Generate rows (loop expression) | [AX Generate Rows][PQ List.Generate] | `i=1; i<=qty; i+1` → one row per unit | Mini: 101 rows from 12 orders (Σqty=101) |
| P04.S013 | Expand row by date range | [AX][TP][PQ] | one row per day between `order_date` and `ship_date` | used for "orders in transit per day" |
| P04.S014 | Data densification / scaffold | [TB (domain padding)][TP New Rows] | fill missing months with 0 | months with no sales appear |

## Stage B — Column operations

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P04.S020 ★ | Calculated / custom column | all | formula editor with IntelliSense, type annotation | `sales = qty*unit_price*(1-discount)` (GOLD-02) |
| P04.S021 ★ | Conditional column (if/else-if UI builder) | [PQ][TP][AX][KN Rule Engine] | | `size = if qty>20 then "bulk" else if qty>=5 then "medium" else "small"` → bulk 1 / medium 3 / small 8 |
| P04.S022 | Column from examples | [PQ][XL Flash Fill] | see P03.S074 | |
| P04.S023 ★ | Split column by delimiter | all | first / last / each occurrence; into columns vs rows; quote-aware | `product_name` by space |
| P04.S024 | Split by number of characters / positions | [PQ][XL Text-to-Columns] | | |
| P04.S025 | Split by case transition / digit↔non-digit | [PQ] | `"Pro14"` → `Pro`, `14` | |
| P04.S026 | Split by regex | [KN Regex Split][AX RegEx tokenize] | | |
| P04.S027 ★ | Merge / concatenate columns | all | separator, skip nulls option | `city & ", " & country` |
| P04.S028 | Extract: first/last N chars, range, text before/after delimiter, length | [PQ][XL] | | `email` after `@` |
| P04.S029 | Math column ops (scientific, trig, rounding, info) | [PQ ribbon][KN Math Formula] | add/multiply by constant, %, mod, abs, sqrt, log, round up/down/to | |
| P04.S030 | Date column ops | [PQ ribbon][TP] | year, quarter, month, week, day, day name, start/end of period, age, subtract dates | ages (GOLD-41) |
| P04.S031 | Binning | [TB bins][TP][KN Numeric Binner / Auto-Binner][PBI groups → bins][AX Tile] | fixed width, custom edges, equal frequency (quantile), N bins | GOLD-20 |
| P04.S032 | Grouping categories (manual groups) | [TB Groups][PBI groups][TP] | `Consumer+Home Office` → `B2C` | |
| P04.S033 | Lag / lead / running across rows | [KN Lag Column][AX Multi-Row Formula][PQ index-join] | | see P08 |
| P04.S034 | Column expressions with multiple outputs | [KN Column Expressions] | JS-like multi-line | |
| P04.S035 | Type-cast all columns matching pattern | [KN] | | |
| P04.S036 | Normalize / scale columns | [KN Normalizer][AX] | min-max, z-score, decimal scaling; save model to apply later | |
| P04.S037 | One-hot / dummy encoding | [KN One to Many][AX] | | `ship_mode` → 2 columns |
| P04.S038 | Category → number (label encoding) & back | [KN Category to Number / Number to Category] | | |
| P04.S039 | Lookup-replace column via dictionary | [KN Cell Replacer][AX Find Replace] | | |

## Stage C — Aggregation

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P04.S050 ★ | Group By (single & multiple keys) | all | | `region` → GOLD-04 |
| P04.S051 ★ | Aggregation functions | all | sum, count, count rows, count non-null, count distinct, min, max, mean, median, mode, std (s/p), var (s/p), first, last, concatenate (with separator, distinct, sorted), list/collect, percentile, range, skewness, kurtosis, product, geometric mean, "all rows" (nested table) | `cust` distinct count per region (GOLD-04) |
| P04.S052 | Multiple aggregations per column | [PQ Advanced][KN GroupBy][AX Summarize] | | |
| P04.S053 | Grouping by pattern / type (all numeric columns) | [KN] | | |
| P04.S054 | Group by producing nested tables, then operate per group | [PQ "All Rows"][KN Group Loop] | rank within group via nested table | |
| P04.S055 | Aggregate with filters (conditional aggregation) | [KN][AX][TB] | `SUM(IF status='Delivered' THEN sales END)` → 3835 (GOLD-04) | |
| P04.S056 | Rollup / subtotals / cube / grouping sets | [XL Subtotal][XL PivotTable][KN Pivot "grand totals"] | | |
| P04.S057 | Running/cumulative aggregates | [AX Running Total][KN Moving Aggregation] | | GOLD-08 |
| P04.S058 | Aggregate to change level of detail in prep | [TP Aggregate step] | | |
| P04.S059 | Fixed-LOD join-back in prep | [TP] | aggregate + join back | equals P08 LOD results |

## Stage D — Pivot / unpivot / transpose

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P04.S070 ★ | Pivot (rows → columns) | all | value column, aggregation (incl. "don't aggregate" with error on duplicates), column ordering | region × category sales (GOLD-05) |
| P04.S071 ★ | Unpivot columns (columns → rows) | all | selected columns; "unpivot other columns" (robust to new columns); "unpivot only selected" | `targets` 4×2 → 8 rows (GOLD-06) |
| P04.S072 | Wildcard unpivot | [TP] | all columns matching `2024-*` | new quarter column auto-included |
| P04.S073 | Pivot with multiple value fields | [KN Pivot][AX Cross Tab] | sum sales & sum qty | |
| P04.S074 | Pivot with null column header | [PQ][KN] | null category → "(blank)" column | |
| P04.S075 | Transpose | [PQ][XL TRANSPOSE/Paste Special][KN Transpose][AX] | | |
| P04.S076 | Unpivot pairs of columns (`Q1_target, Q1_actual…`) | [KN Unpivot + Split][AX] | | |
| P04.S077 | Columns to rows with key parsing | [TP][KN] | `2024-Q1` → `year`, `quarter` columns | |
| P04.S078 | Excel PivotTable layouts | [XL] | compact/outline/tabular; repeat labels | see P14 |

## Stage E — Nested & list data

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P04.S090 | Collection/list columns | [KN Create Collection Column / Ungroup][PQ lists] | |
| P04.S091 | Explode list to rows | [PQ][KN Ungroup][TB Prep] | |
| P04.S092 | Aggregate rows into list / JSON | [KN][AX] | |
| P04.S093 | Build JSON/XML from table | [KN Table to JSON][AX] | round-trip with P01.S060 |
| P04.S094 | Record ↔ table conversions | [PQ] | |

## Stage F — Table-level

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P04.S100 | Reference vs duplicate query | [PQ] | reference shares upstream; duplicate copies steps |
| P04.S101 | Branching a flow into several outputs | [TP][KN][AX] | one source, many branches |
| P04.S102 | Custom function from a query | [PQ "Create Function"][KN Component] | `fnCleanName(text)` reused across tables |
| P04.S103 | Invoke custom function per row | [PQ][KN] | |
| P04.S104 | Script step | [PQ R/Python][KN Python/R/Java Snippet][TP Script][AX Python/R] | Python step outputs same as UI steps |
| P04.S105 | Group-level script (apply per partition) | [KN Group Loop + Python][AX Batch Macro] | |
| P04.S106 | Cache / checkpoint output | [KN][AX] | |

## Checkpoint

`stg_orders_enriched` = orders ⨝ products ⨝ customers(dedup, left) ⨝ stores ⨝ returns(left) with derived columns `gross, sales, cost, profit, margin, ship_days, month, quarter, net_sales` — 12 rows; totals in GOLD-02 / GOLD-21.
