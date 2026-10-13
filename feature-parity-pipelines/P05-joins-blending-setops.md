# P05 — Joins, Blending, Lookups & Set Operations

**Goal:** every way two or more tables are combined: physical joins, logical relationships, blends, lookups, unions, set operations, and the specialty joins (fuzzy, as-of, range, spatial).
**Input:** `clean_*` tables.
**Output:** `stg_orders_enriched` (checkpoint of P04), plus diagnostic join outputs.

---

## Stage A — Physical joins (row-level)

All joins below use `orders` (12 rows) and `customers` **after** dedupe (7 rows) unless stated.

| Step | Join kind | Tools | Expected rows | Gold |
|---|---|---|---|---|
| P05.S001 ★ | Inner | all | 11 | GOLD-03 |
| P05.S002 ★ | Left outer | all | 12 (`O1010` has null customer fields) | GOLD-03 |
| P05.S003 ★ | Right outer | all | 12 (`C008` with null order fields) | GOLD-03 |
| P05.S004 ★ | Full outer | all | 13 | GOLD-03 |
| P05.S005 ★ | Left anti | [PQ][KN][TP][AX J/L ports] | 1 → `O1010` | GOLD-03 |
| P05.S006 ★ | Right anti | [PQ][KN][TP][AX] | 1 → `C008` | GOLD-03 |
| P05.S007 | Left semi (exists) | [KN][SQL][TP via filter] | 6 customers `C001–C006` | GOLD-03 |
| P05.S008 | Cross join (Cartesian) | [PQ][KN Cross Joiner][AX Append Fields][TB (1=1)] | products × stores = 30 | GOLD-03 |
| P05.S009 | Self join | all | employees → manager name | E4's manager = Ken Thompson |
| P05.S010 ★ | Multi-key join | all | `(region, quarter)` targets vs actuals | GOLD-06 |
| P05.S011 | Join on expression / calculated key | [TB join calcs][KN][AX] | `LEFT(order_id,1)='O'`, `UPPER(email)` | |
| P05.S012 | Non-equi / inequality join | [TB (<,>,<=,>=,<>)][KN][SQL] | `orders.order_date BETWEEN promo.start AND promo.end` | |
| P05.S013 ★ | Fan-out detection | [TB relationships warn][KN][AX] | joining orders to **un-deduplicated** customers → 14 rows (C001's 3 orders doubled) — tool must warn about duplicate keys on the "one" side | GOLD-03 |
| P05.S014 | Join diagnostics / summary | [TP join summary][AX J/L/R counts] | matched L, unmatched L, unmatched R counts + Venn | 11 / 1 / 1 |
| P05.S015 | Join clause editor & type change after creation | [TB][TP][PQ] | change inner → left without rebuilding | |
| P05.S016 | Join on null keys | — | SEM-02: null = null? (SQL: no; PQ: yes; pandas: yes) | |
| P05.S017 | Join with case-insensitive / trimmed keys | [PQ (comparer)][KN (option)] | `Comparer.OrdinalIgnoreCase` | |
| P05.S018 | Join column selection & suffixes for collisions | all | `city` exists in both customers and stores → `city_cust`, `city_store` | |
| P05.S019 | Multiple joins chained, visual join canvas | [TB][TP][KN][AX] | | |
| P05.S020 | Join columns of different types (int vs text) | [TB][PQ] | error or auto-cast — define (SEM-02) | |
| P05.S021 | Merge as nested table then expand / aggregate | [PQ] | expand with aggregation: count of orders per customer | C001 → 3 |
| P05.S022 | In-database joins | [KN DB Joiner][AX In-DB] | SQL generated, no data movement | |

## Stage B — Specialty joins

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P05.S030 ★ | Fuzzy join | [PQ fuzzy merge][AX Fuzzy Match][KN Similarity Search / String Matcher][TP] | algorithm, threshold, ignore case, ignore spaces, max matches per row, transformation table | `product_aliases` @0.80 Levenshtein-ratio: 4 matched, `Ergonomic Footrest` unmatched (GOLD-12) |
| P05.S031 | Fuzzy-join similarity score column output | [PQ][AX][KN] | | scores in GOLD-12 |
| P05.S032 | Transformation table for fuzzy | [PQ] | from→to pairs applied before matching | |
| P05.S033 ★ | As-of join (most recent ≤) | [KN][AX][PQ via sort+fill][SQL] | match each order to latest fx rate on or before `order_date` | GOLD-13 |
| P05.S034 | As-of with tolerance / direction (backward, forward, nearest) | [KN] | | |
| P05.S035 | Range / band join | [AX][KN][TB inequality] | qty bins table `(lo,hi,label)` | equals GOLD-20 |
| P05.S036 | Point-in-time join to SCD2 | [AX][KN] | `order_date BETWEEN valid_from AND valid_to` | each order gets segment at time of order |
| P05.S037 | Spatial join | [TB (INTERSECTS)][AX Spatial Match][KN Geo] | stores (points) within regions (polygons) | see P11 |
| P05.S038 | Join by closest key (nearest numeric) | [KN] | | |
| P05.S039 | Record linkage with probabilistic model | [AX][KN] | Fellegi-Sunter weights | |

## Stage C — Logical layer: relationships & blending

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P05.S050 ★ | Relationships ("noodles") instead of joins | [TB logical layer][PBI model] | tables stay at native grain; join type decided per query | `targets` (region×quarter) and `orders` (line) related on `region`; **no duplication** of target values when viewing by category |
| P05.S051 ★ | Cardinality & referential integrity settings | [TB "performance options"][PBI] | many-to-one, one-to-one, many-to-many; "all records match" vs "some records match" | |
| P05.S052 ★ | Data blending (primary/secondary sources) | [TB] | linking fields (auto/manual), secondary aggregated to linking level before left-join, `*` when ambiguous | blend `targets` (secondary) on `region` → East target 5000 when no quarter in view |
| P05.S053 | Cross-database join | [TB][KN][AX] | Postgres + Excel | |
| P05.S054 | Composite models (import + DirectQuery) | [PBI] | | |
| P05.S055 | Multiple fact tables with conformed dimensions | [PBI][TB][LK] | `orders` + `budget` both related to `dim_date`, `dim_region` | budget vs actual visual works (P07) |

## Stage D — Lookups (spreadsheet-style)

| Step | Feature | Tools | Example | Expected |
|---|---|---|---|---|
| P05.S070 ★ | VLOOKUP exact | [XL][GS] | `=VLOOKUP("P02",products,6,FALSE)` | 150 |
| P05.S071 | VLOOKUP approximate (sorted, range lookup) | [XL] | discount band lookup | |
| P05.S072 | HLOOKUP | [XL] | | |
| P05.S073 ★ | INDEX/MATCH (two-way) | [XL] | `=INDEX(pivot, MATCH("East",regions,0), MATCH("Technology",cats,0))` | 3480 (GOLD-05) |
| P05.S074 ★ | XLOOKUP with not-found, match mode (exact/next smaller/next larger/wildcard), search mode (first/last/binary) | [XL] | `=XLOOKUP("C009",cust_id,name,"Unknown")` | `Unknown` |
| P05.S075 | XMATCH | [XL] | | |
| P05.S076 | LOOKUPVALUE / RELATED / RELATEDTABLE | [PBI DAX] | `RELATED(products[category])` | |
| P05.S077 | Lookup by multiple criteria | [XL (FILTER / XLOOKUP with &)][DAX] | | |
| P05.S078 | Lookup returning array (all matches) | [XL FILTER][GS] | all orders of C001 → 3 rows | |
| P05.S079 | Tableau `LOOKUP()` (table calc offset — not a key lookup) | [TB] | see P08 | |
| P05.S080 | Find & Replace via lookup table | [AX][KN] | | |
| P05.S081 | `ApplyMap` / mapping load | [QK] | | |

## Stage E — Union / append / set operations

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P05.S090 ★ | Append / union (2 tables) | all | by column name vs by position | |
| P05.S091 ★ | Append 3+ tables | all | | |
| P05.S092 | Union with mismatched columns | [TP merge mismatched fields][PQ][KN Concatenate (union vs intersection of columns)] | | X13 |
| P05.S093 | Add "Table Names" / source column on union | [TB][TP][KN] | | |
| P05.S094 | Union with type conflict | — | `qty` int in one, text in another → supertype or error (SEM-02) | |
| P05.S095 | Intersect (rows in both) | [KN][SQL][AX] | | |
| P05.S096 | Except / minus | [KN Reference Row Filter][SQL] | | |
| P05.S097 | Union distinct vs union all | [SQL][KN] | | |
| P05.S098 | Reference Row Filter / Splitter (include/exclude by list) | [KN] | keep orders whose cust in VIP list | |
| P05.S099 | Column append (zip tables side-by-side by row position) | [KN Column Appender][AX Join by record position] | | |

## Checkpoint

The enriched fact table must have 12 rows (left joins from orders), with `region = Unknown` for `O1010` after unknown-member substitution, matching GOLD-04 aggregates.
