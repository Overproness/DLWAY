# P07 — Semantic Data Modeling

**Goal:** build a governed semantic model (star schema + measures + hierarchies + security) that matches what Power BI / Power Pivot / Analysis Services Tabular, Tableau's logical layer & published data sources, Looker's LookML and Qlik's associative model offer.
**Input:** `clean_*` and `stg_*` tables.
**Output:** semantic model `GlobalMart Model` with fact tables `Orders`, `Returns`, `Budget`, `Inventory`; dimensions `Date`, `Customer`, `Product`, `Store`, `Employee`, `Geography`; disconnected tables `Parameters`, `Measure Table`, `Calc Groups`.

---

## Stage A — Model structure

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P07.S001 ★ | Model diagram view | [PBI Model view][PP Diagram][TB logical layer][LK explore graph] | drag tables, layouts, multiple diagram tabs/layouts | star layout around `Orders` |
| P07.S002 ★ | Create relationship by drag | all | | |
| P07.S003 ★ | Cardinality | [PBI][TB][PP] | 1:*, *:1, 1:1, *:* | `Customer 1 — * Orders` |
| P07.S004 ★ | Cross-filter direction | [PBI] | single, both; security filter in both directions | default single |
| P07.S005 | Active vs inactive relationships | [PBI][PP] | `Orders[ship_date] → Date` inactive; activated with `USERELATIONSHIP` | "Sales by ship month" ≠ "Sales by order month" (Jan: 1740 by order date; by ship date Jan has O1001, O1002 → 1740 also; Feb by ship: O1003, O1004 → 250; Mar by ship: O1005 → 2280; O1006 has no ship date → **blank** member 200) |
| P07.S006 | Role-playing dimension (duplicate `Date` as `Ship Date`) | [PBI][TB][LK] | | |
| P07.S007 | Many-to-many via bridge table | [PBI][TB] | `Customer ⟷ CustomerGroup` bridge | no double counting in totals |
| P07.S008 | Limited (weak) relationships across source groups | [PBI composite] | | |
| P07.S009 | Auto-detect relationships | [PBI][TB][PP] | by name & type | `cust_id`, `prod_id`, `store_id` detected |
| P07.S010 | Relationship integrity check (orphans → blank row) | [PBI][TB] | | `O1010` goes to (Blank) customer → region shows **(Blank)** unless unknown member was added in P03.S134 |
| P07.S011 | Snowflake handling (Product → SubCategory → Category tables) | all | | flatten vs keep normalized — both must give same totals |
| P07.S012 | Fact tables at different grain (Orders daily vs Budget monthly × region × category) | [PBI][TB relationships][LK] | relate Budget to `Date[Month]` level via a month key | budget vs actual by month correct, by day = blank/allocated |
| P07.S013 | Semi-additive facts | [PBI LASTNONBLANK/CLOSINGBALANCE][PP][TB LOD] | Inventory stock-on-hand: sum across stores, **last** across time | quarterly stock = stock on last day of quarter |
| P07.S014 | Degenerate dimensions & junk dimensions | modeling | `order_id`, `ship_mode × status` junk dim | |
| P07.S015 | Data model in Excel (Power Pivot) | [XL][PP] | same model usable from PivotTables / CUBE functions | |

## Stage B — Date dimension

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P07.S020 ★ | Generate date table | [DAX CALENDAR/CALENDARAUTO][PQ List.Dates][TB built-in date hierarchy][KN] | 2018-01-01 … 2026-12-31 | 3,287 rows |
| P07.S021 ★ | Mark as date table | [PBI][PP] | | time-intelligence functions enabled |
| P07.S022 ★ | Standard attributes | all | Year, Quarter, Month #, Month name (short/long), Year-Month, Week (ISO + US), Day of week, Day of year, Is weekend, Is holiday, Is business day, Day of month | 2024-03-03: weekday Sunday, ISO wk 9, US wk 10 (GOLD-42) |
| P07.S023 ★ | Fiscal calendar | [PBI][TB fiscal year start][KN] | FY starts April; FY label convention (`FY2025` for Apr-2024…Mar-2025) | 2024-04-09 → FY2025 Q1; 2024-03-21 → FY2024 Q4 (GOLD-43) |
| P07.S024 | 4-4-5 / 4-5-4 / 5-4-4 retail calendars, ISO 8601 week-years, 53-week years | [TB ISO calendar][custom] | | |
| P07.S025 | Relative date columns | [PBI][TB] | `is_current_month`, `months_from_today`, `is_ytd` | |
| P07.S026 | Sort-by-column (Month name by Month #) | [PBI][PP][TB default sort] | | Jan…Dec order, not alphabetical |
| P07.S027 | Auto date/time (hidden per-column date tables) | [PBI] | toggle on/off | |
| P07.S028 | Holiday table import + business-day math | [KN][PBI] | | |

## Stage C — Hierarchies & attributes

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P07.S040 ★ | User-defined hierarchy | all | `Geography: Region › Country › City`; `Product: Category › Sub-category › Product`; `Date: Year › Quarter › Month › Day` |
| P07.S041 ★ | Parent–child hierarchy flattening | [DAX PATH][PQ recursion][KN recursive loop] | `Employee: Level1 › … › Level4` from `employees.csv` (GOLD-14) |
| P07.S042 | Ragged hierarchy / hide blank members | [PBI "Hide members"][PP] | E7 (depth 3) does not show a blank level 4 |
| P07.S043 | Unbalanced hierarchy rollups with own-value | [PP] | manager's own sales + subordinates |
| P07.S044 | Hierarchies in Tableau (drag to create; drill +/−) | [TB] | |
| P07.S045 | Groups and bins as model objects | [PBI][TB] | |
| P07.S046 | Sets (dynamic & fixed) | [TB] | "Top 3 customers by sales" set: C004, C001, C003 |
| P07.S047 | Combined sets (union/intersection/except) | [TB] | |

## Stage D — Measures

Define every measure in a dedicated measure table, with folder, description, format string.

| Step | Measure | Definition (DAX-ish) | Expected on Mini (whole model) |
|---|---|---|---|
| P07.S060 ★ | `[Gross Sales]` | `SUMX(Orders, qty*unit_price)` | 6575 |
| P07.S061 ★ | `[Sales]` | `SUMX(Orders, qty*unit_price*(1-discount))` | 6315 |
| P07.S062 ★ | `[Sales (excl. cancelled)]` | `CALCULATE([Sales], Orders[status] <> "Cancelled")` | 6115 |
| P07.S063 ★ | `[Cost]` | `SUMX(Orders, qty*RELATED(Product[unit_cost]))` | 4150 |
| P07.S064 ★ | `[Profit]` / `[Margin %]` | `[Sales]-[Cost]` / `DIVIDE([Profit],[Sales])` | 2165 / 34.28% |
| P07.S065 | `[Refunds]` / `[Net Sales]` | `SUM(Returns[refund_amount])` / `[Sales (excl. cancelled)] - [Refunds]` | 2320 / 3795 (GOLD-21) |
| P07.S066 | `[Orders]` / `[Customers]` / `[AOV]` | `COUNTROWS(Orders)` / `DISTINCTCOUNT(Orders[cust_id])` / `DIVIDE([Sales],[Orders])` | 12 / 7 / 526.25 |
| P07.S067 | `[Return Rate]` | `DIVIDE(COUNTROWS(Returns), [Orders excl. cancelled])` | 18.18% |
| P07.S068 | `[% of Grand Total]` | `DIVIDE([Sales], CALCULATE([Sales], ALL(Customer)))` (the region filter sits on Customer, so `ALL(Orders)` would not lift it) | East = 61.76% |
| P07.S069 | `[% of Parent]` (hierarchy-aware with ISINSCOPE) | | Laptop Pro 14 in Technology = 4630/4930 = 93.91% |
| P07.S070 | `[Target]` / `[Attainment]` | from unpivoted targets via region & quarter | East Q1: 3530/3000 = 117.67% (GOLD-06) |
| P07.S071 | `[Avg Ship Days]` | `AVERAGE(Orders[ship_days])` (blank-aware) | 2.4545 (11 non-null) |
| P07.S072 | `[Sales per sqft]` | store-level | S1 = 0.325 (GOLD-22) |
| P07.S073 | Measure formatting | format strings incl. dynamic format strings (`"$#,0.0,K"` when < 1M else `"$#,0.0,,M"`) | |
| P07.S074 | Measure folders / display folders / descriptions / synonyms (for Q&A) | [PBI][TB folders][LK group_label] | |
| P07.S075 | Implicit vs explicit measures; discourage implicit | [PBI "discourage implicit measures"] | |
| P07.S076 | KPIs (base measure, target, status thresholds, icon) | [PP KPIs][PBI KPI visual] | |
| P07.S077 | Calculated columns vs measures (row context vs filter context) | [PBI][PP] | `Orders[Profit Line] = …` stored per row |
| P07.S078 | Calculated tables | [DAX] | `TopCustomers = TOPN(3, …)` |

## Stage E — Advanced model features

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P07.S090 ★ | Calculation groups | [PBI/AS] | `Time Calc`: Current, PY, YoY, YoY %, YTD, QTD, MTD, 3M Avg; precedence; format string expressions | applying `YTD` item to `[Sales (excl. cancelled)]` at June → 6115 |
| P07.S091 ★ | Field parameters | [PBI] | user switches axis between Region / Category / Segment, or measure between Sales / Profit / Qty | one visual, three dimensions |
| P07.S092 ★ | What-if parameters (numeric range → table + measure) | [PBI][TB parameters] | `Discount Uplift` 0–30% step 5% | P09 |
| P07.S093 | Perspectives | [PBI/AS] | `Sales` perspective hides HR tables | |
| P07.S094 | Translations / culture metadata | [PBI/AS] | French captions | |
| P07.S095 | Aggregation tables (user-defined aggs) & auto-aggs | [PBI] | P18 | |
| P07.S096 | Incremental refresh policy on model table | [PBI] | P18 | |
| P07.S097 | Hybrid tables (import + DirectQuery partition) | [PBI] | | |
| P07.S098 | Object-level security (hide `Cost`, `Profit` from Sales role) | [PBI/AS OLS] | P17 | |
| P07.S099 | Row-level security roles (static and dynamic via `USERPRINCIPALNAME()`) | [PBI][TB user filters / data policies][LK access_filter][QK section access] | P17 | |
| P07.S100 | Model metadata: descriptions, data categories (Address, City, Country, Lat/Long, URL, Image URL, Barcode), summarize-by default, hidden flags, key column flags | [PBI][TB] | | |
| P07.S101 | Linguistic schema for Q&A | [PBI] | synonyms: `revenue → Sales`, `client → Customer` | P19 |
| P07.S102 | Shared/published data source and "Thin report" pattern | [PBI semantic model][TB published data source][LK] | many reports bind to one model | |
| P07.S103 | Model as code | [PBI TMDL / PBIP][LK LookML][TB .tds XML][dbt semantic layer] | model diffs in git | P17 |
| P07.S104 | Model documentation export | [PBI][3rd-party] | measures + DAX + descriptions to markdown | |
| P07.S105 | Best-practice analyzer | [Tabular Editor BPA] | rules: no bi-di unless needed, hide FKs, format strings set | |
| P07.S106 | Associative model behaviour (green/white/grey selection states) | [QK] | selecting `Asia` greys out `Europe` products | |
| P07.S107 | Default aggregation & "Don't summarize" for numeric IDs | [PBI][TB] | `store_id` not summed | |
| P07.S108 | Explore/view definitions (curated join paths) | [LK explores][TB data source] | | |

## Checkpoint (GOLD-05, GOLD-06, GOLD-17)

A matrix `Region × Category` with `[Sales]` must reproduce GOLD-05 exactly including the `Unknown` row (or `(Blank)` if unknown member not used — document which). Budget-vs-actual per region per quarter must reproduce GOLD-06.
