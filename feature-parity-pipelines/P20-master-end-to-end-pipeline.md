# P20 — Master End-to-End Pipeline: "GlobalMart Analytics Platform"

One DAG that chains every stage. Build it in your tool as a single project. If this runs end-to-end on **Mini** with all GOLD checks green and on **Full** within the P18 budget, your tool covers the incumbents' combined feature set.

Business story: GlobalMart's analytics team ingests messy multi-source data nightly, cleans it, builds a governed model, scores churn, publishes dashboards with row-level security, and emails regional managers a filtered PDF, with AI Q&A on top.

---

## 1. DAG overview

```mermaid
flowchart LR
  subgraph L0[Layer 0 - Sources]
    A1[orders CSV / DB]:::src
    A2[customers Excel]:::src
    A3[products API JSON]:::src
    A4[stores GeoJSON]:::src
    A5[returns SharePoint list]:::src
    A6[targets wide Excel]:::src
    A7[employees DB]:::src
    A8[fx rates REST]:::src
    A9[web sessions NDJSON]:::src
    A10[survey text]:::src
    A11[invoice PDFs]:::src
    A12[monthly folder CSVs]:::src
  end
  subgraph L1[Layer 1 - Raw / Bronze]
    B1[raw_* tables + ingestion metadata]
  end
  subgraph L2[Layer 2 - Quality gate]
    C1[Profile] --> C2[DQ rules] --> C3{error-severity fail?}
    C3 -- yes --> C4[Quarantine + alert + stop]
    C3 -- no --> D0
  end
  subgraph L3[Layer 3 - Clean / Silver]
    D0[Type & locale] --> D1[Nulls & sentinels] --> D2[Dedupe exact+fuzzy] --> D3[Text standardize] --> D4[Outliers] --> D5[SCD2 + surrogate keys]
  end
  subgraph L4[Layer 4 - Conformed / Gold]
    E1[Joins & lookups] --> E2[Reshape: unpivot targets, pivot views] --> E3[Derived columns] --> E4[Aggregates & snapshots]
  end
  subgraph L5[Layer 5 - Semantic model]
    F1[Star schema + Date dim] --> F2[Measures + calc groups + field params] --> F3[Hierarchies + RLS/OLS]
  end
  subgraph L6[Layer 6 - Advanced analytics]
    G1[Stats & tests] 
    G2[Forecast]
    G3[Churn ML + SHAP]
    G4[Segmentation + basket rules]
    G5[Text sentiment + topics]
    G6[Geo enrichment]
    G7[What-if + Solver]
  end
  subgraph L7[Layer 7 - Consumption]
    H1[Dashboards] --> H2[Story]
    H3[Paginated report]
    H4[Excel pivot via Analyze in Excel]
    H5[AI Q&A / Copilot]
  end
  subgraph L8[Layer 8 - Distribution & ops]
    I1[Publish + app] --> I2[Subscriptions per region] 
    I3[Alerts] 
    I4[Write-back scores to DB]
    I5[Lineage + audit + version tag]
  end
  L0 --> B1 --> C1
  D5 --> E1
  E4 --> F1
  F3 --> G1 & G2 & G3 & G4 & G5 & G6 & G7
  F3 --> H1 & H3 & H4 & H5
  G3 --> I4
  H1 --> I1
  I1 --> I3
  I1 --> I5
  classDef src fill:#eef,stroke:#88a
```

## 2. Global parameters (flow variables)

| Name | Type | Mini value | Full value | Used by |
|---|---|---|---|---|
| `env` | string | `dev` | `prod` | connection switching (P01.S141) |
| `as_of_date` | date | 2024-06-30 | 2024-12-31 | RFM, ages, relative filters |
| `fiscal_year_start_month` | int | 4 | 4 | date dim |
| `dq_fail_on` | string | `error` | `error` | gate |
| `fuzzy_threshold` | double | 0.80 | 0.85 | dedupe & fuzzy join |
| `outlier_iqr_k` | double | 1.5 | 1.5 | outlier step |
| `top_n` | int | 3 | 10 | top-N + others |
| `seed` | int | 42 | 42 | sampling, ML, Monte Carlo |
| `refresh_window_days` | int | 9999 | 3 | incremental refresh |

## 3. Node-by-node specification

Columns: **Node** (unique ID in your DAG) · **Does** · **Feature steps exercised** · **Mini check**.

### Layer 0–1: Ingest

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N001 | Read `orders.csv` with explicit schema, all-text fallback | P01.S001–S011 | 12 rows |
| N002 | Read `customers` from Excel Table `tblCustomers` in X01 | P01.S020–S021 | 8 rows |
| N003 | Read `products` from REST API, paginated JSON, expand records | P01.S101–S102, S060–S062 | 6 rows |
| N004 | Read `stores` GeoJSON, keep geometry | P01.S033 (P11) | 5 rows |
| N005 | Read `returns` from SharePoint list mock | P01.S106 | 2 rows |
| N006 | Read `targets` (wide) from manual entry table | P01.S120 | 4 rows × 3 cols |
| N007 | Read `employees` from SQLite via custom SQL | P01.S080, S084 | 8 rows |
| N008 | Read `fx_rates` from REST with API key | P01.S101 | 4 rows |
| N009 | Folder-combine monthly CSVs with schema drift (Full only) | P01.S040–S045 | missing-month alert (D30) |
| N010 | Read web sessions NDJSON, parse nested JSON (Full) | P01.S065–S069 | malformed rows retained (D24) |
| N011 | Read survey text (Full) | P01.S001 | |
| N012 | Extract invoice tables from PDFs (Full) | P11.S100 | |
| N013 | Stamp ingestion metadata (`_source`, `_loaded_at`, `_row_hash`) | P03.S131, P17.S084 | hash stable across runs |

### Layer 2: Quality gate

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N020 | Profile every raw table, persist profile | P02.S001–S019 | `ship_date` 1 null; `status` 3 distinct |
| N021 | Run DQ rule set (rules R01–R20) | P02.S030–S049 | dup customers 1; orphan FK 1; price≠list 1 |
| N022 | Rule results → history table | P02.S060, S064 | 1 run row per rule |
| N023 | Quarantine failed rows | P02.S061 | 0 error-severity rows on Mini |
| N024 | IF switch: error-severity failures > 0 → stop + email | P15.S070, S080, P02.S065–S067 | continues on Mini |

### Layer 3: Clean

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N030 | Types with locale, currency parsing, multi-format dates, Excel serials | P03.S001–S012 | all typed, 0 errors |
| N031 | Null policy per column, sentinel → null, missing indicators | P03.S020–S029 | tier `Unknown` |
| N032 | Exact dedupe customers | P03.S040 | 8 → 7 |
| N033 | Fuzzy dedupe + survivorship (Full) | P03.S044–S046 | |
| N034 | Text standardization component `fnCleanText` (trim, NBSP, proper, lower email, mapping table, accents) | P03.S060–S077, P15.S021 | GOLD-01 |
| N035 | Outlier flags (IQR & z) + capped copy column | P03.S110–S115 | O1005 flagged |
| N036 | Surrogate keys, unknown member row, SCD2 on customers | P03.S130–S134 | `UNKNOWN` customer row exists |

### Layer 4: Conform

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N040 | Orders ⟕ products ⟕ customers ⟕ stores ⟕ returns | P05.S001–S022 | 12 rows |
| N041 | Join diagnostics + fan-out guard (assert 1:many) | P05.S013–S014 | passes after dedupe |
| N042 | As-of FX join and USD conversion for EUR store | P05.S033, P08.S116 | GOLD-13 |
| N043 | Fuzzy-join product aliases | P05.S030–S032 | GOLD-12 |
| N044 | Derived columns (gross, sales, cost, profit, margin, ship_days, month, quarter, FY, net_sales, size band) | P04.S020–S031, P06 | GOLD-02 |
| N045 | Unpivot targets; parse `2024-Q1` into year/quarter | P04.S071, S077 | GOLD-06 |
| N046 | Flatten employee hierarchy (recursive) | P15.S065, P06.S148 | GOLD-14 |
| N047 | Generate date dimension (calendar + fiscal + ISO) | P07.S020–S028 | 3,287 rows; GOLD-42/43 |
| N048 | Monthly aggregate snapshot + densify missing months | P04.S050–S059, S014 | GOLD-08 |
| N049 | Write Gold tables to DB (upsert) and Parquet (partitioned) | P16.S001–S015 | idempotent |

### Layer 5: Semantic model

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N050 | Build star schema, relationships, role-playing Ship Date (inactive) | P07.S001–S015 | |
| N051 | Measures catalog (P07 Stage D) with folders/format strings | P07.S060–S078 | KPI values |
| N052 | Calculation group `Time Calc` + field parameters + what-if param | P07.S090–S092 | YTD June 6115 |
| N053 | Hierarchies (Geo, Product, Date, Employee) | P07.S040–S047 | |
| N054 | RLS roles (static + dynamic), OLS on cost | P17.S040–S049 | East 3900 |
| N055 | Synonyms/linguistic schema, descriptions | P07.S100–S101 | |
| N056 | Aggregation table + incremental refresh policy (Full) | P18.S004–S006 | |

### Layer 6: Advanced analytics

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N060 | Descriptive stats + tests (Welch, ANOVA, χ²) | P09.S001–S033 | GOLD-30…34 |
| N061 | Regression (simple, multiple) + trendlines | P09.S040–S048 | GOLD-35/36 |
| N062 | Forecast (ETS) with CI (Full) | P09.S060–S067 | |
| N063 | Goal Seek / data table / scenarios / Solver | P09.S080–S106 | GOLD-37/38 |
| N064 | RFM, Pareto/ABC, cohorts, LOD metrics | P08 | GOLD-10, 11, 15, 19 |
| N065 | Churn model: features → partition → AutoML → evaluate → SHAP → predictor | P10.S001–S137 | (Full) AUC reported |
| N066 | Segmentation (k-means) + basket rules | P10.S070–S078 | |
| N067 | Survey sentiment + topics + language | P11.S001–S017 | |
| N068 | Geo: distance to nearest store, trade areas, spatial join to regions | P11.S030–S046 | NYC→Paris ≈ 5,837 km |
| N069 | Write scores back to `customer_scores` table | P16.S005, S010 | |

### Layer 7: Consumption

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N070 | Executive Overview dashboard | P12, P13 Stage F | KPI row = 6315 · 2165 · 34.28% · 12 · 7 · 526.25 |
| N071 | Sales Explorer (cross-filter, drill, field params, decomposition tree) | P13.S040–S088, P19.S022 | click East → line = East monthly |
| N072 | Customer 360 drill-through | P13.S061 | C001: 3 orders, 1520 |
| N073 | DQ Monitor | P02 + P13 | |
| N074 | Story "H1 2024 Review" (5 points) | P13.S064 | |
| N075 | Paginated regional invoice report | P16.S034 | 1 page per region |
| N076 | Excel PivotTable connected to the published model; CUBE formulas | P14.S080–S095, P06.S103 | GETPIVOTDATA East = 3900 |
| N077 | AI Q&A + smart narrative + Explain Data | P19 | "top 3 customers" → C004, C001, C003 |

### Layer 8: Distribution & ops

| Node | Does | Exercises | Mini check |
|---|---|---|---|
| N080 | Publish to workspace `GlobalMart-Prod` via deployment pipeline (dev→test→prod) | P16.S050–S055 | |
| N081 | App with audiences (Exec / Regional / Analyst) | P16.S052 | |
| N082 | Dynamic per-recipient PDF subscription (each regional manager gets own region) | P16.S083 | West PDF shows 640 |
| N083 | Data alert: daily sales below threshold | P16.S082 | |
| N084 | Embed Sales Explorer in portal with token + RLS identity | P16.S100–S103 | |
| N085 | Lineage capture, certification, version tag, audit export | P17 | lineage `[Sales]` → 3 source columns |
| N086 | Schedule: nightly 02:00 local, retry 3×, notify on failure, incremental (Full) | P15.S120–S129, P18.S004 | |
| N087 | Regression test node: assert all GOLD checks (table diff vs expected) | P02.S082, P17.S106 | 100% pass |

## 4. Run modes to test

| Mode | What changes | Must hold |
|---|---|---|
| R1 Full rebuild on Mini | everything | all GOLD pass |
| R2 Full rebuild on Full | data size | P18 budgets |
| R3 Incremental (append 1 day) | only new partition | totals = R2 + new day |
| R4 Failure injection: corrupt `orders` (D06 at 5%) | DQ gate | pipeline stops at N024, email sent, prod untouched |
| R5 Schema drift: add column to monthly CSV | N009 | no failure; new column null-filled; drift warning |
| R6 Source swap dev→prod | `env` param | same DAG, no edits |
| R7 Security | run dashboards as `east.manager`, `west.manager`, `ceo` | 3900 / 640 / 6315 |
| R8 Determinism | run R1 twice | byte-identical outputs (hash compare) |
| R9 Rollback | restore previous model version | KPIs revert |
| R10 Offline/mobile | open Executive Overview on phone layout | KPIs + trend visible |
