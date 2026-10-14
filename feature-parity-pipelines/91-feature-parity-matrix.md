# 91 — Feature Parity Matrix

Auto-generated from every step table in `P01`–`P20` (re-generate if you add steps). Each row is one testable feature/step.

**Columns:** `XL` = Excel (grid + Power Query + Power Pivot) · `KN` = KNIME · `PBI` = Power BI (incl. Power Query, DAX/Analysis Services, Fabric) · `TB` = Tableau (Desktop, Prep, Server/Cloud) · `OT` = other incumbents only (Alteryx, Qlik, Looker, Google Sheets, SQL/dbt). `all` in a step's tool column counts for XL, KN, PBI and TB.

**Status** legend (fill in as you implement): `L0` missing · `L1` workaround · `L2` parity · `L3` parity + UX · `L4` better (see `00-conventions.md` §3). ★ = must reach L3.

**Status written by `scripts/parity-report.mjs`:** `L2` run and passing · `L1` reached by a workaround · `L0` missing · `†` only the code was checked, nothing was run · `*` part of the step is missing · `✗` a test of the step fails · `☐` no test. L3 and L4 are marked by hand.

## Summary

| Metric | Count |
|---|---|
| Total steps / features | 1276 |
| ★ critical | 366 |
| Features present in Excel | 524 (★ 200) |
| Features present in KNIME | 631 (★ 186) |
| Features present in Power BI | 653 (★ 220) |
| Features present in Tableau | 600 (★ 224) |
| Features present in Other incumbents | 416 (★ 113) |

### Per pipeline

| Pipeline | Steps | ★ | XL | KN | PBI | TB | OT |
|---|---|---|---|---|---|---|---|
| [P01 — Ingestion & Connectivity](P01-ingestion-connectivity.md) | 95 | 14 | 59 | 77 | 69 | 57 | 33 |
| [P02 — Profiling & Data Quality](P02-profiling-data-quality.md) | 52 | 8 | 11 | 41 | 11 | 14 | 36 |
| [P03 — Cleansing & Standardization](P03-cleansing-standardization.md) | 68 | 16 | 30 | 54 | 33 | 34 | 31 |
| [P04 — Transformation & Reshaping](P04-transformation-reshaping.md) | 65 | 11 | 37 | 46 | 37 | 28 | 25 |
| [P05 — Joins, Blending, Lookups & Set Operations](P05-joins-blending-setops.md) | 60 | 18 | 29 | 37 | 27 | 31 | 27 |
| [P06 — Calculations & Formula Engine](P06-calculations-formula-engine.md) | 119 | 44 | 76 | 16 | 30 | 17 | 5 |
| [P07 — Semantic Data Modeling](P07-semantic-data-modeling.md) | 70 | 18 | 32 | 8 | 63 | 43 | 10 |
| [P08 — Analytical Calculations (Window, Table Calcs, LOD, Time Intelligence, Business Patterns)](P08-analytical-calculations.md) | 70 | 22 | 23 | 29 | 53 | 59 | 12 |
| [P09 — Statistics, Forecasting, What-If & Optimization](P09-statistics-whatif-optimization.md) | 66 | 18 | 36 | 31 | 13 | 19 | 18 |
| [P10 — Machine Learning & Advanced Analytics](P10-machine-learning.md) | 69 | 20 | 0 | 68 | 9 | 6 | 53 |
| [P11 — Specialty Processing: Text, Geospatial, Time Series, Graph, Documents & Images](P11-specialty-text-geo-timeseries-graph.md) | 58 | 17 | 6 | 54 | 13 | 15 | 41 |
| [P12 — Visualization](P12-visualization.md) | 99 | 37 | 47 | 32 | 83 | 84 | 0 |
| [P13 — Dashboards, Interactivity & Storytelling](P13-dashboards-interactivity.md) | 66 | 28 | 13 | 7 | 50 | 50 | 2 |
| [P14 — Spreadsheet Grid Features](P14-spreadsheet-grid.md) | 75 | 29 | 75 | 0 | 2 | 0 | 20 |
| [P15 — Workflow Orchestration & Automation](P15-workflow-orchestration-automation.md) | 71 | 20 | 12 | 61 | 15 | 22 | 45 |
| [P16 — Output, Publishing, Sharing & Embedding](P16-output-publishing-sharing.md) | 54 | 17 | 4 | 22 | 43 | 39 | 22 |
| [P17 — Governance, Security & Collaboration](P17-governance-security-collaboration.md) | 49 | 14 | 8 | 15 | 41 | 36 | 17 |
| [P18 — Performance & Scale](P18-performance-scale.md) | 36 | 8 | 11 | 18 | 29 | 24 | 12 |
| [P19 — AI-Assisted Analytics](P19-ai-assisted-analytics.md) | 34 | 7 | 15 | 15 | 32 | 22 | 7 |

### Parity score template

| Incumbent | Features | ≥ L2 | Parity % | ★ at L3 |
|---|---|---|---|---|
| Excel | 524 | 283 | 54.0% | 0 / 200 (marked by hand) |
| KNIME | 631 | 343 | 54.4% | 0 / 186 (marked by hand) |
| Power BI | 653 | 303 | 46.4% | 0 / 220 (marked by hand) |
| Tableau | 600 | 298 | 49.7% | 0 / 224 (marked by hand) |


## P01 — Ingestion & Connectivity


### Stage A — Flat files

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S001 | CSV import | ★ | ● | ● | ● | ● |  | L2 |
| P01.S002 | Delimiter detection & override |  | ● | ● | ● | ● |  | L2* |
| P01.S003 | Quote char & escape |  | ● | ● | ● | ● | ● | L2 |
| P01.S004 | Embedded newlines in quoted field |  | ● | ● | ● |  |  | L2 |
| P01.S005 | Encoding detection | ★ | ● | ● | ● | ● |  | L2 |
| P01.S006 | Locale / culture for parsing | ★ | ● | ● | ● | ● |  | L2 |
| P01.S007 | Header row handling |  | ● | ● | ● | ● |  | L2 |
| P01.S008 | Skip rows top / bottom |  | ● | ● | ● | ● | ● | L2 |
| P01.S009 | Comment lines |  |  | ● |  |  | ● | L2 |
| P01.S010 | Column type inference |  | ● | ● | ● | ● |  | L2 |
| P01.S011 | Leading-zero preservation |  | ● | ● | ● | ● |  | L2 |
| P01.S012 | Column selection at import |  |  | ● |  | ● | ● | L2 |
| P01.S013 | Row limit / sampling at import |  |  | ● |  | ● | ● | L2 |
| P01.S014 | Fixed-width import |  | ● | ● | ● |  | ● | L2 |
| P01.S015 | Ragged lines |  | ● | ● | ● |  |  | L2 |
| P01.S016 | Excel Text Import Wizard |  | ● |  |  |  |  | L1 |
| P01.S017 | Compressed archives |  |  | ● |  | ● | ● | L2* |
| P01.S018 | Text / log file line reader |  | ● | ● | ● |  |  | L1 |

### Stage B — Spreadsheet sources

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S020 | Excel workbook connector | ★ | ● | ● | ● | ● |  | L2 |
| P01.S021 | Object navigator |  | ● | ● | ● | ● |  | L2 |
| P01.S022 | Cell range import |  |  | ● |  | ● | ● | L2 |
| P01.S023 | Merged-cell header handling |  |  | ● |  | ● |  | L2 |
| P01.S024 | Formulas vs cached values |  |  | ● |  |  |  | L2 |
| P01.S025 | Read cell comments / hyperlinks / formatting |  |  | ● |  |  |  | L2* |
| P01.S026 | Data Interpreter |  |  |  |  | ● |  | L2 |
| P01.S027 | Multi-sheet union on import |  | ● |  | ● | ● | ● | L2 |
| P01.S028 | Password-protected workbook |  |  | ● |  |  | ● | L0 |
| P01.S029 | Google Sheets connector |  |  | ● | ● | ● | ● | L0 |
| P01.S030 | Excel "Get Data from Table/Range" |  | ● |  | ● |  |  | L2 |

### Stage C — Folders, multiple files, schema drift

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S040 | Folder connector / combine files | ★ | ● | ● | ● | ● | ● | L2 |
| P01.S041 | Sample-file transform applied to all |  | ● |  | ● |  |  | L1 |
| P01.S042 | Wildcard union |  |  |  |  | ● |  | L2 |
| P01.S043 | Source filename / path / modified-date column |  | ● | ● | ● | ● |  | L2 |
| P01.S044 | Schema drift | ★ | ● | ● | ● | ● | ● | L2 |
| P01.S045 | Missing partition detection |  |  | ● |  |  | ● | L2 |
| P01.S046 | Loop-over-files ingestion |  |  | ● |  |  |  | L1 |
| P01.S047 | SharePoint / OneDrive folder |  | ● |  | ● |  |  | L0 |
| P01.S048 | Cloud object storage |  |  | ● | ● | ● | ● | L0 |

### Stage D — Semi-structured

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S060 | JSON import | ★ | ● | ● | ● | ● |  | L2 |
| P01.S061 | Expand record (object) |  | ● | ● | ● | ● |  | L2 |
| P01.S062 | Expand list (array) to rows |  | ● | ● | ● | ● |  | L2 |
| P01.S063 | Expand list to columns |  | ● | ● | ● |  |  | L2 |
| P01.S064 | JSONPath extraction |  |  | ● |  |  | ● | L2 |
| P01.S065 | NDJSON |  | ● | ● | ● | ● |  | L2 |
| P01.S066 | Malformed JSON handling |  | ● | ● | ● |  |  | L2 |
| P01.S067 | XML import |  | ● | ● | ● | ● | ● | L2 |
| P01.S068 | XPath queries |  |  | ● |  |  |  | L2 |
| P01.S069 | Parse JSON/XML stored in a text column |  | ● | ● | ● | ● |  | L2 |
| P01.S070 | Statistical formats |  |  | ● |  | ● | ● | L1* |
| P01.S071 | Columnar formats |  |  | ● | ● | ● | ● | L2* |
| P01.S072 | Hyper / TDE extract read |  |  |  |  | ● |  | L0 |
| P01.S073 | PBIX / dataset (semantic model) as source |  | ● |  | ● |  |  | L0 |

### Stage E — Databases & warehouses

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S080 | Relational DB connectors | ★ | ● | ● | ● | ● |  | L2* |
| P01.S081 | Cloud warehouses | ★ | ● | ● | ● | ● |  | L2†* |
| P01.S082 | Generic ODBC / JDBC |  | ● | ● | ● | ● |  | L0 |
| P01.S083 | Navigator: schema → table → preview |  | ● | ● | ● | ● |  | L2† |
| P01.S084 | Native/custom SQL | ★ | ● | ● | ● | ● |  | L0 |
| P01.S085 | Stored procedures & table-valued functions |  |  | ● | ● | ● | ● | L0 |
| P01.S086 | Connection mode |  |  |  | ● | ● |  | L1† |
| P01.S087 | DB-side processing nodes |  |  | ● |  |  | ● | L0 |
| P01.S088 | Query folding indicator |  | ● |  | ● |  |  | L2 |
| P01.S089 | Auth methods |  | ● | ● | ● | ● |  | L1†* |
| P01.S090 | SSL / SSH tunnel / proxy / gateway |  | ● | ● | ● | ● |  | L1†* |
| P01.S091 | NoSQL |  |  | ● | ● | ● | ● | L1†* |
| P01.S092 | Big-data engines |  |  | ● |  |  | ● | L0 |
| P01.S093 | OLAP cubes / MDX |  | ● |  | ● | ● |  | L0 |

### Stage F — Web, APIs, SaaS

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S100 | Web page tables |  | ● | ● | ● |  |  | L2* |
| P01.S101 | REST API connector | ★ | ● | ● | ● | ● | ● | L2 |
| P01.S102 | Pagination | ★ | ● | ● | ● |  | ● | L2 |
| P01.S103 | Rate limiting & retry |  |  | ● |  |  | ● | L2 |
| P01.S104 | GraphQL |  |  | ● |  |  |  | L1 |
| P01.S105 | OData feed |  | ● | ● | ● | ● |  | L2 |
| P01.S106 | SaaS connectors |  | ● | ● | ● | ● |  | L0 |
| P01.S107 | Web Data Connector / custom connector SDK |  |  |  | ● | ● |  | L0 |
| P01.S108 | Email / IMAP / attachment ingestion |  |  | ● |  |  | ● | L0 |
| P01.S109 | FTP / SFTP / HTTP file |  | ● | ● | ● |  | ● | L1†* |
| P01.S110 | Excel "Data Types" (stocks, geography) |  | ● |  |  |  |  | L0 |

### Stage G — Manual, generated and in-tool data

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S120 | Enter Data / manual table | ★ | ● | ● | ● |  | ● | L2 |
| P01.S121 | Paste from clipboard with type detect |  | ● |  | ● | ● |  | L2 |
| P01.S122 | Generate sequence / date list |  | ● | ● | ● |  | ● | L2 |
| P01.S123 | Random data generator |  |  | ● |  |  | ● | L0 |
| P01.S124 | Blank / empty table with schema |  | ● | ● | ● |  |  | L0 |
| P01.S125 | Table from parameter/list |  | ● | ● | ● |  |  | L1 |

### Stage H — Streaming & real-time

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S130 | Streaming source |  |  | ● | ● |  | ● | L0 |
| P01.S131 | Push dataset / push API |  |  |  | ● |  |  | L0 |
| P01.S132 | Windowed aggregation on stream |  |  | ● | ● |  |  | L1* |
| P01.S133 | Auto page refresh / change detection |  |  |  | ● | ● |  | L0 |

### Stage I — Connection management (cross-cutting)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S140 | Saved/shared connections & credentials | ★ | ● | ● | ● | ● |  | L1†* |
| P01.S141 | Parameterized source |  | ● | ● | ● | ● |  | L2 |
| P01.S142 | Data source change / repoint |  | ● | ● | ● | ● |  | L0 |
| P01.S143 | Refresh: manual, on open, scheduled, incremental |  | ● | ● | ● | ● |  | L1† |
| P01.S144 | Data source certification & description |  |  |  | ● | ● |  | L1† |
| P01.S145 | Multiple connections in one source (cross-DB join) |  |  | ● |  | ● | ● | L2 |
| P01.S146 | Import metadata only (schema discovery) |  | ● | ● | ● |  |  | L1 |
| P01.S147 | Source-level filter pushdown |  | ● | ● | ● | ● |  | L2 |

## P02 — Profiling & Data Quality


### Stage A — Column profiling (per column, per table)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S001 | Column quality bar | ★ | ● |  | ● | ● |  | L2 |
| P02.S002 | Column distribution histogram | ★ | ● |  | ● | ● | ● | L2 |
| P02.S003 | Column profile statistics | ★ | ● | ● | ● |  | ● | L2 |
| P02.S004 | Profile on first 1000 rows vs entire dataset |  | ● |  | ● |  |  | L0 |
| P02.S005 | Value distribution (top-N value frequencies) |  | ● | ● | ● | ● |  | L2 |
| P02.S006 | Length distribution for text |  |  |  |  | ● | ● | L0 |
| P02.S007 | Data type inference report |  |  | ● |  |  | ● | L0 |
| P02.S008 | Pattern / format detection |  |  |  |  | ● | ● | L0 |
| P02.S009 | Numeric distribution shape |  |  | ● |  |  | ● | L2* |
| P02.S010 | Date column profile |  |  | ● |  | ● |  | L0 |
| P02.S011 | Cardinality & key candidate detection |  |  | ● |  |  | ● | L2 |
| P02.S012 | Functional dependency detection |  |  | ● |  |  | ● | L0 |
| P02.S013 | Correlation matrix |  | ● | ● |  |  | ● | L2* |
| P02.S014 | Cross-table referential integrity check |  |  | ● |  |  | ● | L2 |
| P02.S015 | Missing-value pattern matrix |  |  | ● |  |  | ● | L0 |
| P02.S016 | Data Explorer interactive view |  |  | ● |  |  |  | L1† |
| P02.S017 | Summary statistics of whole table |  | ● | ● |  |  | ● | L2 |
| P02.S018 | Profile drill: click a bar → filter preview |  | ● |  | ● | ● |  | L0 |
| P02.S019 | Profile export |  |  | ● |  |  | ● | L0 |

### Stage B — Quality rules (declarative)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S030 | Not null | ★ |  | ● |  |  | ● | L2 |
| P02.S031 | Unique key | ★ |  | ● |  |  | ● | L2 |
| P02.S032 | Duplicate rows | ★ |  | ● |  |  | ● | L2 |
| P02.S033 | Range |  |  | ● |  |  | ● | L2 |
| P02.S034 | Set membership |  |  | ● |  |  | ● | L1 |
| P02.S035 | Regex |  |  | ● |  |  | ● | L1 |
| P02.S036 | Cross-column |  |  | ● |  |  | ● | L1 |
| P02.S037 | Conditional null |  |  | ● |  |  | ● | L1 |
| P02.S038 | Referential |  |  | ● |  |  | ● | L1 |
| P02.S039 | Business rule |  |  | ● |  |  | ● | L0 |
| P02.S040 | Business rule |  |  | ● |  |  | ● | L1 |
| P02.S041 | Aggregate rule |  |  | ● |  |  | ● | L1 |
| P02.S042 | Freshness |  |  | ● |  |  | ● | L0 |
| P02.S043 | Volume |  |  | ● |  |  | ● | L0 |
| P02.S044 | Schema contract |  |  | ● |  |  | ● | L2 |
| P02.S045 | Distribution drift |  |  | ● |  |  | ● | L2 |
| P02.S046 | Rule Engine (ordered if-then rules) |  |  | ● |  |  |  | L2 |
| P02.S047 | Rule-based row filter / splitter |  |  | ● |  |  | ● | L2 |
| P02.S048 | Data Validator node (spec check) |  |  | ● |  |  |  | L2 |
| P02.S049 | Excel Data Validation as rule source |  | ● |  |  |  |  | L0 |

### Stage C — Rule execution & reporting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S060 | Rule results table | ★ |  | ● |  |  | ● | L2 |
| P02.S061 | Quarantine output port | ★ |  | ● |  | ● | ● | L0 |
| P02.S062 | Error-row isolation (cell-level errors) |  | ● |  | ● |  |  | L2 |
| P02.S063 | DQ score per table / column |  |  | ● |  |  | ● | L0 |
| P02.S064 | DQ trend over runs |  |  |  | ● | ● |  | L0 |
| P02.S065 | Fail-the-pipeline gate |  |  | ● |  |  | ● | L2 |
| P02.S066 | Anomaly detection on metrics |  |  |  | ● | ● |  | L0 |
| P02.S067 | Notifications |  |  | ● | ● | ● |  | L0 |

### Stage D — Investigation helpers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S080 | "View data" spreadsheet viewer with filter/sort/search |  | ● | ● | ● | ● |  | L1 |
| P02.S081 | Row-level lineage: where did this row come from? |  |  | ● |  | ● |  | L0 |
| P02.S082 | Compare two tables (diff) |  |  | ● |  |  | ● | L0 |
| P02.S083 | Explain a value (why is this null?) |  |  |  |  | ● |  | L0 |
| P02.S084 | Sample viewer with stratified sample |  |  | ● |  |  | ● | L0 |

## P03 — Cleansing & Standardization


### Stage A — Types & conversion

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S001 | Change type | ★ | ● | ● | ● | ● |  | L2* |
| P03.S002 | Change type *using locale* | ★ | ● | ● | ● | ● |  | L2 |
| P03.S003 | Parse currency text |  | ● | ● | ● |  | ● | L2 |
| P03.S004 | Multi-format date parsing | ★ |  | ● |  | ● | ● | L2 |
| P03.S005 | Ambiguous date resolution |  |  | ● |  |  | ● | L2 |
| P03.S006 | Date → parts / parts → date |  | ● | ● | ● | ● |  | L2 |
| P03.S007 | Unix epoch ↔ datetime |  | ● | ● | ● | ● |  | L2 |
| P03.S008 | Time zones |  | ● | ● | ● | ● |  | L2 |
| P03.S009 | Number ↔ text with format |  | ● | ● | ● | ● |  | L2 |
| P03.S010 | Boolean parsing |  | ● | ● | ● |  |  | L2 |
| P03.S011 | Error handling on conversion |  | ● | ● | ● |  |  | L2 |
| P03.S012 | Auto-detect types on whole table |  | ● |  | ● | ● |  | L2 |

### Stage B — Missing values

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S020 | Replace null with constant | ★ | ● | ● | ● | ● |  | L2 |
| P03.S021 | Replace empty string with null (and vice versa) |  | ● | ● | ● | ● |  | L1 |
| P03.S022 | Missing Value node (per-type strategies) | ★ |  | ● |  |  | ● | L2 |
| P03.S023 | Group-wise imputation |  |  | ● |  | ● | ● | L1 |
| P03.S024 | Fill down / fill up |  | ● |  | ● | ● | ● | L2 |
| P03.S025 | Interpolation in time series |  |  | ● |  |  | ● | L2 |
| P03.S026 | Model-based imputation |  |  | ● |  |  | ● | L0 |
| P03.S027 | Missing indicator column |  |  | ● |  |  | ● | L2 |
| P03.S028 | Drop rows/columns by null threshold |  |  | ● |  |  | ● | L2 |
| P03.S029 | Sentinel values to null |  |  | ● |  |  | ● | L1 |
| P03.S030 | Null-aware semantics check |  |  |  |  |  |  | L2 |

### Stage C — Duplicates

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S040 | Remove exact duplicate rows | ★ | ● | ● | ● | ● |  | L2 |
| P03.S041 | Remove duplicates by key | ★ | ● | ● | ● | ● |  | L2 |
| P03.S042 | Duplicate Row Filter with chooser |  |  | ● |  |  |  | L0 |
| P03.S043 | Flag duplicates instead of removing |  |  | ● |  |  | ● | L2 |
| P03.S044 | Fuzzy / near-duplicate detection | ★ | ● | ● | ● | ● | ● | L2 |
| P03.S045 | Survivorship rules (golden record) |  |  | ● |  |  | ● | L0 |
| P03.S046 | Blocking / candidate generation for fuzzy |  |  | ● |  |  | ● | L0 |

### Stage D — Text cleaning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S060 | Trim | ★ | ● | ● | ● | ● |  | L2 |
| P03.S061 | Clean (remove non-printables) |  | ● |  | ● | ● |  | L2 |
| P03.S062 | Case: UPPER / lower / Proper / Title | ★ | ● | ● | ● | ● |  | L2 |
| P03.S063 | Remove punctuation / letters / numbers / whitespace |  |  |  |  | ● | ● | L2 |
| P03.S064 | Collapse whitespace |  |  |  |  | ● | ● | L1 |
| P03.S065 | Replace values | ★ | ● | ● | ● | ● |  | L2 |
| P03.S066 | Regex replace / extract / match | ★ | ● | ● | ● | ● | ● | L2 |
| P03.S067 | Pad / truncate |  | ● | ● | ● |  |  | L2 |
| P03.S068 | Accent / diacritic removal & Unicode normalization |  |  | ● |  |  | ● | L1 |
| P03.S069 | Mojibake repair |  |  | ● |  |  |  | L2 |
| P03.S070 | HTML strip / unescape |  |  | ● |  |  | ● | L2 |
| P03.S071 | Emoji handling |  |  | ● |  |  |  | L2 |
| P03.S072 | Standardize via lookup / mapping table |  |  | ● |  | ● | ● | L2 |
| P03.S073 | Group and Replace by pronunciation / common characters / spelling |  |  |  |  | ● |  | L2 |
| P03.S074 | Flash Fill / column from examples |  | ● |  | ● | ● |  | L0 |
| P03.S075 | Phone / address / email standardization |  |  | ● |  |  | ● | L2 |
| P03.S076 | Spell-check / dictionary replace |  |  | ● |  |  |  | L0 |
| P03.S077 | Sort-order collation |  |  |  |  |  |  | L1 |

### Stage E — Column hygiene

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S090 | Rename columns (single, bulk, by regex, prefix/suffix) | ★ | ● | ● | ● | ● |  | L2 |
| P03.S091 | Remove / keep columns (incl. "remove other columns") | ★ | ● | ● | ● | ● |  | L2 |
| P03.S092 | Reorder columns, move to beginning/end |  | ● | ● | ● | ● |  | L2 |
| P03.S093 | Duplicate column |  | ● | ● | ● | ● |  | L2 |
| P03.S094 | Column filter by type / pattern |  |  | ● |  |  | ● | L0 |
| P03.S095 | Column descriptions / metadata tags |  |  | ● | ● | ● |  | L1† |
| P03.S096 | Assign semantic role (geographic, URL, image, currency) |  |  |  | ● | ● |  | L1† |
| P03.S097 | Default number format / currency per column |  | ● |  | ● | ● |  | L2 |
| P03.S098 | Hide field from end users |  |  |  | ● | ● |  | L1† |

### Stage F — Outliers & invalid values

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S110 | IQR outlier detection | ★ |  | ● |  |  | ● | L2 |
| P03.S111 | Z-score detection |  |  | ● |  |  | ● | L2 |
| P03.S112 | Treatment: remove / cap (winsorize) / replace with null / flag |  |  | ● |  |  | ● | L2 |
| P03.S113 | Domain clipping |  | ● | ● | ● | ● |  | L2 |
| P03.S114 | Negative-to-absolute or to-null |  |  |  |  |  | ● | L2 |
| P03.S115 | Multivariate outliers |  |  | ● |  |  |  | L2 |

### Stage G — Slowly changing dimensions & keys

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S130 | Surrogate key generation |  | ● | ● | ● |  | ● | L2 |
| P03.S131 | Hash key / checksum column |  |  | ● |  |  | ● | L1 |
| P03.S132 | SCD Type 1 (overwrite) |  |  | ● |  |  | ● | L0 |
| P03.S133 | SCD Type 2 (history) | ★ |  | ● |  |  | ● | L0 |
| P03.S134 | Unknown member row |  |  |  |  |  |  | L1 |

## P04 — Transformation & Reshaping


### Stage A — Row operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S001 | Filter rows by condition | ★ | ● | ● | ● | ● |  | L2 |
| P04.S002 | Compound filter (AND/OR groups) | ★ | ● | ● | ● | ● |  | L2* |
| P04.S003 | Filter by wildcard / condition / top N in Tableau's filter dialog |  |  |  |  | ● |  | L2 |
| P04.S004 | Keep / remove top N, bottom N, alternate rows, range of rows |  | ● |  | ● |  |  | L2 |
| P04.S005 | Row Splitter (two outputs: match / non-match) |  |  | ● |  |  | ● | L2 |
| P04.S006 | Sort (multi-key, asc/desc, custom order) | ★ | ● | ● | ● | ● |  | L2* |
| P04.S007 | Remove blank rows |  | ● |  | ● | ● | ● | L2 |
| P04.S008 | Keep errors / remove errors |  | ● |  | ● |  |  | L2 |
| P04.S009 | Sampling |  |  | ● |  | ● | ● | L1 |
| P04.S010 | Partition (train/test) |  |  | ● |  |  | ● | L1 |
| P04.S011 | Row ID / index column |  | ● | ● | ● | ● |  | L2 |
| P04.S012 | Generate rows (loop expression) |  | ● |  | ● |  | ● | L2 |
| P04.S013 | Expand row by date range |  | ● |  | ● | ● | ● | L2 |
| P04.S014 | Data densification / scaffold |  |  |  |  | ● |  | L1 |

### Stage B — Column operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S020 | Calculated / custom column | ★ | ● | ● | ● | ● |  | L2 |
| P04.S021 | Conditional column (if/else-if UI builder) | ★ | ● | ● | ● | ● | ● | L2 |
| P04.S022 | Column from examples |  | ● |  | ● |  |  | L0 |
| P04.S023 | Split column by delimiter | ★ | ● | ● | ● | ● |  | L2 |
| P04.S024 | Split by number of characters / positions |  | ● |  | ● |  |  | L2 |
| P04.S025 | Split by case transition / digit↔non-digit |  | ● |  | ● |  |  | L0 |
| P04.S026 | Split by regex |  |  | ● |  |  | ● | L2 |
| P04.S027 | Merge / concatenate columns | ★ | ● | ● | ● | ● |  | L2 |
| P04.S028 | Extract: first/last N chars, range, text before/after delimiter, length |  | ● |  | ● |  |  | L2 |
| P04.S029 | Math column ops (scientific, trig, rounding, info) |  | ● | ● | ● |  |  | L2 |
| P04.S030 | Date column ops |  | ● |  | ● | ● |  | L2 |
| P04.S031 | Binning |  |  | ● | ● | ● | ● | L2 |
| P04.S032 | Grouping categories (manual groups) |  |  |  | ● | ● |  | L2 |
| P04.S033 | Lag / lead / running across rows |  | ● | ● | ● |  | ● | L2 |
| P04.S034 | Column expressions with multiple outputs |  |  | ● |  |  |  | L0 |
| P04.S035 | Type-cast all columns matching pattern |  |  | ● |  |  |  | L0 |
| P04.S036 | Normalize / scale columns |  |  | ● |  |  | ● | L2 |
| P04.S037 | One-hot / dummy encoding |  |  | ● |  |  | ● | L2 |
| P04.S038 | Category → number (label encoding) & back |  |  | ● |  |  |  | L2 |
| P04.S039 | Lookup-replace column via dictionary |  |  | ● |  |  | ● | L2 |

### Stage C — Aggregation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S050 | Group By (single & multiple keys) | ★ | ● | ● | ● | ● |  | L2 |
| P04.S051 | Aggregation functions | ★ | ● | ● | ● | ● |  | L2 |
| P04.S052 | Multiple aggregations per column |  | ● | ● | ● |  | ● | L2 |
| P04.S053 | Grouping by pattern / type (all numeric columns) |  |  | ● |  |  |  | L0 |
| P04.S054 | Group by producing nested tables, then operate per group |  | ● | ● | ● |  |  | L0 |
| P04.S055 | Aggregate with filters (conditional aggregation) |  |  | ● |  | ● | ● | L1 |
| P04.S056 | Rollup / subtotals / cube / grouping sets |  | ● | ● |  |  |  | L0 |
| P04.S057 | Running/cumulative aggregates |  |  | ● |  |  | ● | L2 |
| P04.S058 | Aggregate to change level of detail in prep |  |  |  |  | ● |  | L2 |
| P04.S059 | Fixed-LOD join-back in prep |  |  |  |  | ● |  | L2 |

### Stage D — Pivot / unpivot / transpose

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S070 | Pivot (rows → columns) | ★ | ● | ● | ● | ● |  | L2* |
| P04.S071 | Unpivot columns (columns → rows) | ★ | ● | ● | ● | ● |  | L2 |
| P04.S072 | Wildcard unpivot |  |  |  |  | ● |  | L2 |
| P04.S073 | Pivot with multiple value fields |  |  | ● |  |  | ● | L0 |
| P04.S074 | Pivot with null column header |  | ● | ● | ● |  |  | L0 |
| P04.S075 | Transpose |  | ● | ● | ● |  | ● | L2 |
| P04.S076 | Unpivot pairs of columns (`Q1_target, Q1_actual…`) |  |  | ● |  |  | ● | L0 |
| P04.S077 | Columns to rows with key parsing |  |  | ● |  | ● |  | L2 |
| P04.S078 | Excel PivotTable layouts |  | ● |  |  |  |  | L0 |

### Stage E — Nested & list data

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S090 | Collection/list columns |  | ● | ● | ● |  |  | L0 |
| P04.S091 | Explode list to rows |  | ● | ● | ● | ● |  | L2 |
| P04.S092 | Aggregate rows into list / JSON |  |  | ● |  |  | ● | L1 |
| P04.S093 | Build JSON/XML from table |  |  | ● |  |  | ● | L0 |
| P04.S094 | Record ↔ table conversions |  | ● |  | ● |  |  | L0 |

### Stage F — Table-level

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S100 | Reference vs duplicate query |  | ● |  | ● |  |  | L0 |
| P04.S101 | Branching a flow into several outputs |  |  | ● |  | ● | ● | L2 |
| P04.S102 | Custom function from a query |  | ● | ● | ● |  |  | L0 |
| P04.S103 | Invoke custom function per row |  | ● | ● | ● |  |  | L0 |
| P04.S104 | Script step |  | ● | ● | ● | ● | ● | L1 |
| P04.S105 | Group-level script (apply per partition) |  |  | ● |  |  | ● | L0 |
| P04.S106 | Cache / checkpoint output |  |  | ● |  |  | ● | L1† |

## P05 — Joins, Blending, Lookups & Set Operations


### Stage A — Physical joins (row-level)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S001 | Inner | ★ | ● | ● | ● | ● |  | L2 |
| P05.S002 | Left outer | ★ | ● | ● | ● | ● |  | L2 |
| P05.S003 | Right outer | ★ | ● | ● | ● | ● |  | L2 |
| P05.S004 | Full outer | ★ | ● | ● | ● | ● |  | L2 |
| P05.S005 | Left anti | ★ | ● | ● | ● | ● | ● | L2 |
| P05.S006 | Right anti | ★ | ● | ● | ● | ● | ● | L2 |
| P05.S007 | Left semi (exists) |  |  | ● |  | ● | ● | L1 |
| P05.S008 | Cross join (Cartesian) |  | ● | ● | ● | ● | ● | L1 |
| P05.S009 | Self join |  | ● | ● | ● | ● |  | L2 |
| P05.S010 | Multi-key join | ★ | ● | ● | ● | ● |  | L2 |
| P05.S011 | Join on expression / calculated key |  |  | ● |  | ● | ● | L1 |
| P05.S012 | Non-equi / inequality join |  |  | ● |  | ● | ● | L2 |
| P05.S013 | Fan-out detection | ★ |  | ● |  | ● | ● | L2 |
| P05.S014 | Join diagnostics / summary |  |  |  |  | ● | ● | L2 |
| P05.S015 | Join clause editor & type change after creation |  | ● |  | ● | ● |  | L1† |
| P05.S016 | Join on null keys |  |  |  |  |  |  | L1 |
| P05.S017 | Join with case-insensitive / trimmed keys |  | ● | ● | ● |  |  | L1 |
| P05.S018 | Join column selection & suffixes for collisions |  | ● | ● | ● | ● |  | L2 |
| P05.S019 | Multiple joins chained, visual join canvas |  |  | ● |  | ● | ● | L2 |
| P05.S020 | Join columns of different types (int vs text) |  | ● |  | ● | ● |  | L2 |
| P05.S021 | Merge as nested table then expand / aggregate |  | ● |  | ● |  |  | L1 |
| P05.S022 | In-database joins |  |  | ● |  |  | ● | L2 |

### Stage B — Specialty joins

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S030 | Fuzzy join | ★ | ● | ● | ● | ● | ● | L2 |
| P05.S031 | Fuzzy-join similarity score column output |  | ● | ● | ● |  | ● | L0 |
| P05.S032 | Transformation table for fuzzy |  | ● |  | ● |  |  | L0 |
| P05.S033 | As-of join (most recent ≤) | ★ | ● | ● | ● |  | ● | L2 |
| P05.S034 | As-of with tolerance / direction (backward, forward, nearest) |  |  | ● |  |  |  | L2 |
| P05.S035 | Range / band join |  |  | ● |  | ● | ● | L2 |
| P05.S036 | Point-in-time join to SCD2 |  |  | ● |  |  | ● | L2 |
| P05.S037 | Spatial join |  |  | ● |  | ● | ● | L0 |
| P05.S038 | Join by closest key (nearest numeric) |  |  | ● |  |  |  | L2 |
| P05.S039 | Record linkage with probabilistic model |  |  | ● |  |  | ● | L0 |

### Stage C — Logical layer: relationships & blending

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S050 | Relationships ("noodles") instead of joins | ★ |  |  | ● | ● |  | L2 |
| P05.S051 | Cardinality & referential integrity settings | ★ |  |  | ● | ● |  | L1 |
| P05.S052 | Data blending (primary/secondary sources) | ★ |  |  |  | ● |  | L0 |
| P05.S053 | Cross-database join |  |  | ● |  | ● | ● | L0 |
| P05.S054 | Composite models (import + DirectQuery) |  |  |  | ● |  |  | L0 |
| P05.S055 | Multiple fact tables with conformed dimensions |  |  |  | ● | ● | ● | L2 |

### Stage D — Lookups (spreadsheet-style)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S070 | VLOOKUP exact | ★ | ● |  |  |  | ● | L1 |
| P05.S071 | VLOOKUP approximate (sorted, range lookup) |  | ● |  |  |  |  | L1 |
| P05.S072 | HLOOKUP |  | ● |  |  |  |  | L1 |
| P05.S073 | INDEX/MATCH (two-way) | ★ | ● |  |  |  |  | L2 |
| P05.S074 | XLOOKUP with not-found, match mode (exact/next smaller/next larger/wildcard), search mode (first/last/binary) | ★ | ● |  |  |  |  | L2 |
| P05.S075 | XMATCH |  | ● |  |  |  |  | L2 |
| P05.S076 | LOOKUPVALUE / RELATED / RELATEDTABLE |  |  |  | ● |  |  | L2 |
| P05.S077 | Lookup by multiple criteria |  | ● |  | ● |  |  | L2 |
| P05.S078 | Lookup returning array (all matches) |  | ● |  |  |  | ● | L1 |
| P05.S079 | Tableau `LOOKUP()` (table calc offset — not a key lookup) |  |  |  |  | ● |  | L1 |
| P05.S080 | Find & Replace via lookup table |  |  | ● |  |  | ● | L1 |
| P05.S081 | `ApplyMap` / mapping load |  |  |  |  |  | ● | L1 |

### Stage E — Union / append / set operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S090 | Append / union (2 tables) | ★ | ● | ● | ● | ● |  | L2 |
| P05.S091 | Append 3+ tables | ★ | ● | ● | ● | ● |  | L2 |
| P05.S092 | Union with mismatched columns |  | ● | ● | ● | ● |  | L2 |
| P05.S093 | Add "Table Names" / source column on union |  |  | ● |  | ● |  | L2 |
| P05.S094 | Union with type conflict |  |  |  |  |  |  | L1 |
| P05.S095 | Intersect (rows in both) |  |  | ● |  |  | ● | L1 |
| P05.S096 | Except / minus |  |  | ● |  |  | ● | L1 |
| P05.S097 | Union distinct vs union all |  |  | ● |  |  | ● | L1 |
| P05.S098 | Reference Row Filter / Splitter (include/exclude by list) |  |  | ● |  |  |  | L1 |
| P05.S099 | Column append (zip tables side-by-side by row position) |  |  | ● |  |  | ● | L2 |

## P06 — Calculations & Formula Engine


### Stage A — Expression editor UX (applies to every language)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S001 | Autocomplete of functions, fields, parameters | ★ | ● | ● | ● | ● |  | L2 |
| P06.S002 | Inline signature help & docs | ★ | ● | ● | ● | ● |  | L2 |
| P06.S003 | Syntax validation as you type ("The calculation is valid") | ★ |  | ● | ● | ● |  | L2 |
| P06.S004 | Syntax highlighting, bracket matching, multi-line, comments (`//`, `/* */`) |  | ● | ● | ● | ● |  | L2 |
| P06.S005 | Drag fields into editor |  |  | ● |  | ● |  | L0 |
| P06.S006 | Ad-hoc calcs typed directly into shelves/pills |  |  |  |  | ● |  | L0 |
| P06.S007 | Variables inside an expression |  | ● | ● | ● |  |  | L2 |
| P06.S008 | User-defined functions |  | ● | ● | ● |  |  | L0 |
| P06.S009 | Evaluate formula step-by-step |  | ● |  | ● |  |  | L0 |
| P06.S010 | Formula auditing: trace precedents/dependents |  | ● |  |  |  |  | L0 |
| P06.S011 | Error values and propagation |  |  |  |  |  |  | L2 |

### Stage B — Excel worksheet function library (by category)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S020 | SUM, SUMIF, SUMIFS | ★ | ● |  |  |  |  | L2 |
| P06.S021 | SUMPRODUCT | ★ | ● |  |  |  |  | L2 |
| P06.S022 | PRODUCT, POWER, SQRT, EXP, LN, LOG, LOG10, ABS, SIGN, MOD, QUOTIENT, GCD, LCM, FACT, COMBIN, PERMUT |  | ● |  |  |  |  | L2 |
| P06.S023 | ROUND, ROUNDUP, ROUNDDOWN, MROUND, CEILING.MATH, FLOOR.MATH, TRUNC, INT, EVEN, ODD | ★ | ● |  |  |  |  | L2 |
| P06.S024 | RAND, RANDBETWEEN, RANDARRAY (+ seed control in your tool) |  | ● |  |  |  |  | L1 |
| P06.S025 | SUBTOTAL / AGGREGATE (ignore hidden rows / errors) |  | ● |  |  |  |  | L0 |
| P06.S026 | SUMSQ, SERIESSUM, MMULT, MINVERSE, MDETERM |  | ● |  |  |  |  | L2* |
| P06.S027 | Trig: SIN, COS, TAN, ASIN, ACOS, ATAN2, RADIANS, DEGREES, PI |  | ● |  |  |  |  | L2 |
| P06.S028 | BASE, DECIMAL, ROMAN, ARABIC |  | ● |  |  |  |  | L2 |
| P06.S030 | COUNT, COUNTA, COUNTBLANK, COUNTIF(S) | ★ | ● |  |  |  |  | L2 |
| P06.S031 | AVERAGE, AVERAGEIF(S), MEDIAN, MODE.SNGL, MODE.MULT | ★ | ● |  |  |  |  | L2 |
| P06.S032 | MIN, MAX, MINIFS, MAXIFS, LARGE, SMALL | ★ | ● |  |  |  |  | L2 |
| P06.S033 | STDEV.S, STDEV.P, VAR.S, VAR.P | ★ | ● |  |  |  |  | L2 |
| P06.S034 | QUARTILE.INC/EXC, PERCENTILE.INC/EXC, PERCENTRANK.INC | ★ | ● |  |  |  |  | L2 |
| P06.S035 | RANK.EQ, RANK.AVG |  | ● |  |  |  |  | L2 |
| P06.S036 | GEOMEAN, HARMEAN, TRIMMEAN, AVEDEV, DEVSQ |  | ● |  |  |  |  | L2 |
| P06.S037 | SKEW, KURT, SKEW.P |  | ● |  |  |  |  | L2 |
| P06.S038 | CORREL, PEARSON, COVARIANCE.S/P, RSQ, SLOPE, INTERCEPT, STEYX | ★ | ● |  |  |  |  | L2 |
| P06.S039 | FORECAST.LINEAR, TREND, GROWTH, LINEST, LOGEST | ★ | ● |  |  |  |  | L2 |
| P06.S040 | FORECAST.ETS, .CONFINT, .SEASONALITY, .STAT |  | ● |  |  |  |  | L0 |
| P06.S041 | Distributions: NORM.DIST/INV, NORM.S.DIST, T.DIST(.2T/.RT), T.INV, CHISQ.DIST/TEST, F.DIST, BINOM.DIST, POISSON.DIST, EXPON.DIST, LOGNORM, GAMMA, BETA, WEIBULL, HYPGEOM |  | ● |  |  |  |  | L2 |
| P06.S042 | Tests: T.TEST, Z.TEST, F.TEST, CHISQ.TEST, CONFIDENCE.NORM/T |  | ● |  |  |  |  | L2 |
| P06.S043 | FREQUENCY (array), PROB, STANDARDIZE |  | ● |  |  |  |  | L2* |
| P06.S050 | XLOOKUP, VLOOKUP, HLOOKUP, LOOKUP, INDEX, MATCH, XMATCH | ★ | ● |  |  |  |  | L2* |
| P06.S051 | FILTER | ★ | ● |  |  |  |  | L0 |
| P06.S052 | UNIQUE, SORT, SORTBY | ★ | ● |  |  |  |  | L0 |
| P06.S053 | SEQUENCE, RANDARRAY, MAKEARRAY |  | ● |  |  |  |  | L1 |
| P06.S054 | TAKE, DROP, CHOOSEROWS, CHOOSECOLS, EXPAND, VSTACK, HSTACK, TOROW, TOCOL, WRAPROWS, WRAPCOLS |  | ● |  |  |  |  | L0 |
| P06.S055 | GROUPBY, PIVOTBY, PERCENTOF |  | ● |  |  |  |  | L0 |
| P06.S056 | OFFSET, INDIRECT, ADDRESS, ROW(S), COLUMN(S), AREAS, CHOOSE, TRANSPOSE, HYPERLINK, FORMULATEXT |  | ● |  |  |  |  | L0 |
| P06.S057 | Spill ranges `A2#`, implicit intersection `@` |  | ● |  |  |  |  | L0 |
| P06.S058 | LAMBDA helpers: MAP, REDUCE, SCAN, BYROW, BYCOL, ISOMITTED |  | ● |  |  |  |  | L0 |
| P06.S059 | TRIMRANGE / trim refs (`A:.A`) |  | ● |  |  |  |  | L0 |
| P06.S060 | LEFT, RIGHT, MID, LEN, FIND (case-sens.), SEARCH (wildcards) | ★ | ● |  |  |  |  | L2 |
| P06.S061 | TRIM, CLEAN, UPPER, LOWER, PROPER | ★ | ● |  |  |  |  | L2 |
| P06.S062 | CONCAT, CONCATENATE, `&`, TEXTJOIN | ★ | ● |  |  |  |  | L2 |
| P06.S063 | TEXTBEFORE, TEXTAFTER, TEXTSPLIT |  | ● |  |  |  |  | L2 |
| P06.S064 | SUBSTITUTE (nth instance), REPLACE, REPT, EXACT, CHAR, CODE, UNICHAR, UNICODE |  | ● |  |  |  |  | L2 |
| P06.S065 | TEXT, VALUE, NUMBERVALUE (locale), FIXED, DOLLAR | ★ | ● |  |  |  |  | L2 |
| P06.S066 | REGEXTEST, REGEXEXTRACT, REGEXREPLACE |  | ● |  |  |  |  | L2 |
| P06.S067 | ARRAYTOTEXT, VALUETOTEXT |  | ● |  |  |  |  | L0 |
| P06.S068 | TRANSLATE, DETECTLANGUAGE (Excel 365) / COPILOT() / AI functions |  | ● |  |  |  |  | L0 |
| P06.S070 | DATE, YEAR, MONTH, DAY, TODAY, NOW, TIME, HOUR, MINUTE, SECOND | ★ | ● |  |  |  |  | L2 |
| P06.S071 | EOMONTH, EDATE | ★ | ● |  |  |  |  | L2 |
| P06.S072 | WEEKDAY (return types 1/2/3/11–17), WEEKNUM (types 1/2/11–17/21), ISOWEEKNUM | ★ | ● |  |  |  |  | L2 |
| P06.S073 | NETWORKDAYS, NETWORKDAYS.INTL (weekend mask `"0000011"`), WORKDAY, WORKDAY.INTL, holidays list | ★ | ● |  |  |  |  | L2 |
| P06.S074 | DATEDIF ("Y","M","D","YM","MD","YD"), YEARFRAC (basis 0–4), DAYS, DAYS360 |  | ● |  |  |  |  | L2 |
| P06.S075 | DATEVALUE, TIMEVALUE, serial numbers |  | ● |  |  |  |  | L2 |
| P06.S080 | IF, IFS, SWITCH, AND, OR, NOT, XOR, TRUE, FALSE | ★ | ● |  |  |  |  | L2 |
| P06.S081 | IFERROR, IFNA, ISERROR, ISNA, ISBLANK, ISNUMBER, ISTEXT, ISLOGICAL, ISEVEN, ISODD, ISREF, ISFORMULA, ERROR.TYPE, N, T, TYPE, CELL, INFO, SHEET(S) | ★ | ● |  |  |  |  | L2 |
| P06.S082 | LET + LAMBDA composition |  | ● |  |  |  |  | L2 |
| P06.S090 | PMT, IPMT, PPMT, PV, FV, NPER, RATE | ★ | ● |  |  |  |  | L2 |
| P06.S091 | NPV, XNPV, IRR, XIRR, MIRR | ★ | ● |  |  |  |  | L2 |
| P06.S092 | SLN, DB, DDB, SYD, VDB |  | ● |  |  |  |  | L2 |
| P06.S093 | CUMIPMT, CUMPRINC, EFFECT, NOMINAL, PRICE, YIELD, DURATION, ACCRINT, COUPDAYS… |  | ● |  |  |  |  | L2* |
| P06.S094 | STOCKHISTORY, Data Types fields |  | ● |  |  |  |  | L0 |
| P06.S100 | DSUM, DAVERAGE, DCOUNT, DGET, DMAX (criteria ranges) |  | ● |  |  |  |  | L0 |
| P06.S101 | CONVERT, BIN2DEC, HEX2DEC, BITAND, COMPLEX, IMSUM, DELTA, ERF |  | ● |  |  |  |  | L0 |
| P06.S102 | WEBSERVICE, FILTERXML, ENCODEURL |  | ● |  |  |  |  | L0 |
| P06.S103 | CUBEVALUE, CUBEMEMBER, CUBESET (formulas against the data model) |  | ● |  |  |  |  | L0 |
| P06.S104 | GETPIVOTDATA |  | ● |  |  |  |  | L0 |

### Stage C — Power Query M

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S120 | `Table.*` (AddColumn, SelectRows, Group, Pivot, Unpivot, NestedJoin, Buffer, TransformColumns, ReplaceValue, Distinct, Sort, FillDown, Combine, Profile) | ★ | ● |  | ● |  |  | L0 |
| P06.S121 | `Text.*` (Trim, Proper, Split, BeforeDelimiter, PadStart, Contains, Select, Remove) |  | ● |  | ● |  |  | L0 |
| P06.S122 | `Number.*`, `Date.*`, `DateTime.*`, `DateTimeZone.*`, `Duration.*` |  | ● |  | ● |  |  | L0 |
| P06.S123 | `List.*` (Generate, Accumulate, Dates, Sum, Distinct, Zip, Transform) |  | ● |  | ● |  |  | L0 |
| P06.S124 | `Record.*`, `Json.*`, `Xml.*`, `Binary.*`, `Csv.*`, `Web.Contents` |  | ● |  | ● |  |  | L0 |
| P06.S125 | `try … otherwise`, `error`, `each`/`_`, `let … in`, `@` recursion |  | ● |  | ● |  |  | L0 |
| P06.S126 | Type system: `type table [a = number]`, `Value.Type`, metadata (`meta`) |  | ● |  | ● |  |  | L0 |
| P06.S127 | `Splitter.*`, `Combiner.*`, `Comparer.*`, `Culture` args |  | ● |  | ● |  |  | L0 |

### Stage D — DAX (Power BI / Power Pivot)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S140 | Aggregators: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTROWS, DISTINCTCOUNT, DISTINCTCOUNTNOBLANK | ★ |  |  | ● |  |  | L2 |
| P06.S141 | Iterators: SUMX, AVERAGEX, MINX, MAXX, COUNTX, RANKX, CONCATENATEX, PRODUCTX, MEDIANX, PERCENTILEX.INC | ★ |  |  | ● |  |  | L2 |
| P06.S142 | CALCULATE + filter modifiers: ALL, ALLEXCEPT, ALLSELECTED, REMOVEFILTERS, KEEPFILTERS, USERELATIONSHIP, CROSSFILTER, TREATAS | ★ |  |  | ● |  |  | L2 |
| P06.S143 | Table functions: FILTER, VALUES, DISTINCT, SUMMARIZE, SUMMARIZECOLUMNS, ADDCOLUMNS, SELECTCOLUMNS, GENERATE, CROSSJOIN, UNION, INTERSECT, EXCEPT, TOPN, DATATABLE, GROUPBY, NATURALINNERJOIN | ★ |  |  | ● |  |  | L0 |
| P06.S144 | Context functions: HASONEVALUE, SELECTEDVALUE, ISFILTERED, ISCROSSFILTERED, ISINSCOPE, EARLIER, RELATED, RELATEDTABLE, LOOKUPVALUE | ★ |  |  | ● |  |  | L0 |
| P06.S145 | Time intelligence: TOTALYTD/QTD/MTD, DATESYTD, SAMEPERIODLASTYEAR, DATEADD, PARALLELPERIOD, PREVIOUSMONTH, DATESINPERIOD, DATESBETWEEN, OPENINGBALANCE*, CLOSINGBALANCE*, ENDOFMONTH, FIRSTDATE, LASTNONBLANK | ★ |  |  | ● |  |  | L0 |
| P06.S146 | Window functions: OFFSET, INDEX, WINDOW, RANK, ROWNUMBER, ORDERBY, PARTITIONBY, MATCHBY |  |  |  | ● |  |  | L0 |
| P06.S147 | Visual calculations: RUNNINGSUM, MOVINGAVERAGE, PREVIOUS, NEXT, FIRST, LAST, COLLAPSE, EXPAND |  |  |  | ● |  |  | L2 |
| P06.S148 | Parent-child: PATH, PATHITEM, PATHLENGTH, PATHCONTAINS |  |  |  | ● |  |  | L0 |
| P06.S149 | Info/logic: IF, SWITCH(TRUE()), COALESCE, ISBLANK, BLANK, IFERROR, DIVIDE (alt result), USERPRINCIPALNAME, USERCULTURE |  |  |  | ● |  |  | L2 |
| P06.S150 | Text/date/math: FORMAT, CONCATENATE, COMBINEVALUES, DATEDIFF, EOMONTH, CALENDAR, CALENDARAUTO, ROUND, MROUND, CONVERT |  |  |  | ● |  |  | L1 |
| P06.S151 | Statistical: STDEV.S, VAR.P, NORM.DIST, SAMPLE, PERCENTILE.INC, GEOMEAN |  |  |  | ● |  |  | L2* |
| P06.S152 | NAMEOF, SELECTEDMEASURE, SELECTEDMEASURENAME (calc groups), ISSELECTEDMEASURE |  |  |  | ● |  |  | L1 |
| P06.S153 | DAX query view: `EVALUATE`, `DEFINE MEASURE`, `ORDER BY` |  |  |  | ● |  |  | L0 |
| P06.S154 | Quick measures (UI-generated DAX templates) |  |  |  | ● |  |  | L0 |

### Stage E — Tableau calculation language

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S170 | Aggregate: SUM, AVG, COUNT, COUNTD, MIN, MAX, MEDIAN, PERCENTILE, STDEV, STDEVP, VAR, ATTR, COLLECT | ★ |  |  |  | ● |  | L2 |
| P06.S171 | Logical: IF/ELSEIF/ELSE/END, IIF, CASE/WHEN, IFNULL, ZN, ISNULL, ISDATE, IN | ★ |  |  |  | ● |  | L2 |
| P06.S172 | String: CONTAINS, STARTSWITH, SPLIT, LEFT, MID, FIND, FINDNTH, REPLACE, TRIM, UPPER, PROPER (2023+), REGEXP_EXTRACT, REGEXP_MATCH, REGEXP_REPLACE, REGEXP_EXTRACT_NTH | ★ |  |  |  | ● |  | L2 |
| P06.S173 | Date: DATEADD, DATEDIFF, DATENAME, DATEPART, DATETRUNC, DATEPARSE, MAKEDATE, TODAY, ISOWEEK, ISOYEAR, week_start parameter | ★ |  |  |  | ● |  | L2 |
| P06.S174 | LOD: `{FIXED …}`, `{INCLUDE …}`, `{EXCLUDE …}`, table-scoped `{MIN([date])}` | ★ |  |  |  | ● |  | L0 |
| P06.S175 | Table calcs: RUNNING_SUM, WINDOW_SUM/AVG/…, LOOKUP, PREVIOUS_VALUE, INDEX, FIRST, LAST, SIZE, RANK, RANK_DENSE, RANK_MODIFIED, RANK_UNIQUE, RANK_PERCENTILE, TOTAL, SCRIPT_REAL/STR/INT/BOOL (analytics extension) | ★ |  |  |  | ● |  | L0 |
| P06.S176 | Type conversion: INT, FLOAT, STR, DATE, DATETIME |  |  |  |  | ● |  | L2 |
| P06.S177 | Spatial: MAKEPOINT, MAKELINE, DISTANCE, BUFFER, AREA, INTERSECTS, OUTLINE, SHAPETYPE |  |  |  |  | ● |  | L0 |
| P06.S178 | User functions: USERNAME, FULLNAME, ISMEMBEROF, USERDOMAIN |  |  |  |  | ● |  | L0 |
| P06.S179 | Pass-through: RAWSQL_*, RAWSQLAGG_* |  |  |  |  | ● |  | L0 |
| P06.S180 | Model functions: MODEL_QUANTILE, MODEL_PERCENTILE |  |  |  |  | ● |  | L0 |

### Stage F — KNIME expression nodes

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S190 | Math Formula | ★ |  | ● |  |  |  | L2 |
| P06.S191 | String Manipulation | ★ |  | ● |  |  |  | L2 |
| P06.S192 | Rule Engine / Rule Engine Dictionary | ★ |  | ● |  |  |  | L2 |
| P06.S193 | Column Expressions (multi-column, multi-line JS-like) |  |  | ● |  |  |  | L0 |
| P06.S194 | Expression node (new KNIME 5 expression language) |  |  | ● |  |  |  | L1 |
| P06.S195 | Date&Time nodes: Date&Time Shift, Difference, Extract Fields, Round |  |  | ● |  |  |  | L1 |
| P06.S196 | Java Snippet, Python Script, R Snippet |  |  | ● |  |  |  | L1†* |
| P06.S197 | Flow-variable-driven expressions |  |  | ● |  |  |  | L0 |

### Stage G — Other engines worth matching

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S210 | Set analysis `{<Year={2024}>}` |  |  |  |  |  | ● | L0 |
| P06.S211 | LookML measures/dimensions, `sql_trigger`, derived tables, Liquid templating |  |  |  |  |  | ● | L0 |
| P06.S212 | Alteryx Formula with multi-field formula (apply to many columns) |  |  |  |  |  | ● | L1 |
| P06.S213 | Google Sheets QUERY() (SQL-like over a range), ARRAYFORMULA, IMPORTRANGE, GOOGLEFINANCE |  |  |  |  |  | ● | L0 |
| P06.S214 | SQL as a first-class calc language (SQL Executor on in-memory tables) |  |  | ● |  |  | ● | L2 |

## P07 — Semantic Data Modeling


### Stage A — Model structure

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S001 | Model diagram view | ★ | ● |  | ● | ● | ● | L2 |
| P07.S002 | Create relationship by drag | ★ | ● | ● | ● | ● |  | L2 |
| P07.S003 | Cardinality | ★ | ● |  | ● | ● |  | L2 |
| P07.S004 | Cross-filter direction | ★ |  |  | ● |  |  | L2 |
| P07.S005 | Active vs inactive relationships |  | ● |  | ● |  |  | L2 |
| P07.S006 | Role-playing dimension (duplicate `Date` as `Ship Date`) |  |  |  | ● | ● | ● | L2 |
| P07.S007 | Many-to-many via bridge table |  |  |  | ● | ● |  | L2 |
| P07.S008 | Limited (weak) relationships across source groups |  |  |  | ● |  |  | L0 |
| P07.S009 | Auto-detect relationships |  | ● |  | ● | ● |  | L2 |
| P07.S010 | Relationship integrity check (orphans → blank row) |  |  |  | ● | ● |  | L2 |
| P07.S011 | Snowflake handling (Product → SubCategory → Category tables) |  | ● | ● | ● | ● |  | L2 |
| P07.S012 | Fact tables at different grain (Orders daily vs Budget monthly × region × category) |  |  |  | ● | ● | ● | L2 |
| P07.S013 | Semi-additive facts |  | ● |  | ● | ● |  | L2 |
| P07.S014 | Degenerate dimensions & junk dimensions |  |  |  |  |  |  | L2 |
| P07.S015 | Data model in Excel (Power Pivot) |  | ● |  | ● |  |  | L0 |

### Stage B — Date dimension

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S020 | Generate date table | ★ | ● | ● | ● | ● |  | L2 |
| P07.S021 | Mark as date table | ★ | ● |  | ● |  |  | L2 |
| P07.S022 | Standard attributes | ★ | ● | ● | ● | ● |  | L2 |
| P07.S023 | Fiscal calendar | ★ |  | ● | ● | ● |  | L2 |
| P07.S024 | 4-4-5 / 4-5-4 / 5-4-4 retail calendars, ISO 8601 week-years, 53-week years |  |  |  |  | ● | ● | L2 |
| P07.S025 | Relative date columns |  |  |  | ● | ● |  | L2 |
| P07.S026 | Sort-by-column (Month name by Month #) |  | ● |  | ● | ● |  | L2 |
| P07.S027 | Auto date/time (hidden per-column date tables) |  |  |  | ● |  |  | L2 |
| P07.S028 | Holiday table import + business-day math |  |  | ● | ● |  |  | L2 |

### Stage C — Hierarchies & attributes

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S040 | User-defined hierarchy | ★ | ● | ● | ● | ● |  | L2 |
| P07.S041 | Parent–child hierarchy flattening | ★ | ● | ● | ● |  |  | L2 |
| P07.S042 | Ragged hierarchy / hide blank members |  | ● |  | ● |  |  | L2 |
| P07.S043 | Unbalanced hierarchy rollups with own-value |  | ● |  | ● |  |  | L2 |
| P07.S044 | Hierarchies in Tableau (drag to create; drill +/−) |  |  |  |  | ● |  | L2 |
| P07.S045 | Groups and bins as model objects |  |  |  | ● | ● |  | L0 |
| P07.S046 | Sets (dynamic & fixed) |  |  |  |  | ● |  | L2 |
| P07.S047 | Combined sets (union/intersection/except) |  |  |  |  | ● |  | L2 |

### Stage D — Measures

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S060 | `[Gross Sales]` | ★ | ● |  | ● | ● |  | L2 |
| P07.S061 | `[Sales]` | ★ | ● |  | ● | ● |  | L2 |
| P07.S062 | `[Sales (excl. cancelled)]` | ★ | ● |  | ● | ● |  | L2 |
| P07.S063 | `[Cost]` | ★ | ● |  | ● | ● |  | L2 |
| P07.S064 | `[Profit]` / `[Margin %]` | ★ | ● |  | ● | ● |  | L2 |
| P07.S065 | `[Refunds]` / `[Net Sales]` |  | ● |  | ● | ● |  | L2 |
| P07.S066 | `[Orders]` / `[Customers]` / `[AOV]` |  | ● |  | ● | ● |  | L2 |
| P07.S067 | `[Return Rate]` |  | ● |  | ● | ● |  | L2 |
| P07.S068 | `[% of Grand Total]` |  | ● |  | ● | ● |  | L2 |
| P07.S069 | `[% of Parent]` (hierarchy-aware with ISINSCOPE) |  | ● |  | ● | ● |  | L2 |
| P07.S070 | `[Target]` / `[Attainment]` |  | ● |  | ● | ● |  | L2 |
| P07.S071 | `[Avg Ship Days]` |  | ● |  | ● | ● |  | L2 |
| P07.S072 | `[Sales per sqft]` |  | ● |  | ● | ● |  | L2 |
| P07.S073 | Measure formatting |  | ● |  | ● | ● |  | L2 |
| P07.S074 | Measure folders / display folders / descriptions / synonyms (for Q&A) |  |  |  | ● | ● | ● | L2 |
| P07.S075 | Implicit vs explicit measures; discourage implicit |  |  |  | ● |  |  | L2 |
| P07.S076 | KPIs (base measure, target, status thresholds, icon) |  | ● |  | ● |  |  | L2 |
| P07.S077 | Calculated columns vs measures (row context vs filter context) |  | ● |  | ● |  |  | L2 |
| P07.S078 | Calculated tables |  |  |  | ● |  |  | L2 |

### Stage E — Advanced model features

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S090 | Calculation groups | ★ |  |  | ● |  |  | L2 |
| P07.S091 | Field parameters | ★ |  |  | ● |  |  | L2 |
| P07.S092 | What-if parameters (numeric range → table + measure) | ★ |  |  | ● | ● |  | L2 |
| P07.S093 | Perspectives |  |  |  | ● |  |  | L2 |
| P07.S094 | Translations / culture metadata |  |  |  | ● |  |  | L2 |
| P07.S095 | Aggregation tables (user-defined aggs) & auto-aggs |  |  |  | ● |  |  | L0 |
| P07.S096 | Incremental refresh policy on model table |  |  |  | ● |  |  | L0 |
| P07.S097 | Hybrid tables (import + DirectQuery partition) |  |  |  | ● |  |  | L0 |
| P07.S098 | Object-level security (hide `Cost`, `Profit` from Sales role) |  |  |  | ● |  |  | L2 |
| P07.S099 | Row-level security roles (static and dynamic via `USERPRINCIPALNAME()`) |  |  |  | ● | ● | ● | L2 |
| P07.S100 | Model metadata: descriptions, data categories (Address, City, Country, Lat/Long, URL, Image URL, Barcode), summarize-by default, hidden flags, key column flags |  |  |  | ● | ● |  | L2 |
| P07.S101 | Linguistic schema for Q&A |  |  |  | ● |  |  | L0 |
| P07.S102 | Shared/published data source and "Thin report" pattern |  |  |  | ● | ● | ● | L0 |
| P07.S103 | Model as code |  |  |  | ● | ● | ● | L1 |
| P07.S104 | Model documentation export |  |  |  | ● |  |  | L2 |
| P07.S105 | Best-practice analyzer |  |  |  | ● |  |  | L2 |
| P07.S106 | Associative model behaviour (green/white/grey selection states) |  |  |  |  |  | ● | L2 |
| P07.S107 | Default aggregation & "Don't summarize" for numeric IDs |  |  |  | ● | ● |  | L2 |
| P07.S108 | Explore/view definitions (curated join paths) |  |  |  |  | ● | ● | L0 |

## P08 — Analytical Calculations (Window, Table Calcs, LOD, Time Intelligence, Business Patterns)


### Stage A — Table-calculation addressing & partitioning (the core mechanic)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S001 | "Compute using": Table (across / down / across then down / down then across), Pane (…), Cell, specific dimensions | ★ |  |  |  | ● |  | L2 |
| P08.S002 | Partition vs addressing fields selection with "Restarting every" | ★ |  |  | ● | ● | ● | L2 |
| P08.S003 | Sort order inside the window (specific field, custom) |  |  |  | ● | ● | ● | L2 |
| P08.S004 | Nested table calcs, each with its own addressing |  |  |  |  | ● |  | L2 |
| P08.S005 | Secondary calculation (quick table calc on top of quick table calc) |  |  |  |  | ● |  | L2 |
| P08.S006 | Table calc filter (hide marks without changing calc) |  |  |  | ● | ● |  | L2 |
| P08.S007 | Visual calculations in the visual's matrix (ROWS/COLUMNS/ROWS COLUMNS axis) |  |  |  | ● |  |  | L2 |
| P08.S008 | PivotTable "Show Values As" |  | ● |  |  |  |  | L2 |

### Stage B — Quick table calcs / standard window functions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S020 | Running total | ★ | ● | ● | ● | ● |  | L2 |
| P08.S021 | Difference from previous | ★ | ● | ● | ● | ● |  | L2 |
| P08.S022 | Percent difference (MoM %) | ★ | ● | ● | ● | ● |  | L2 |
| P08.S023 | Percent of total | ★ | ● | ● | ● | ● |  | L2 |
| P08.S024 | Moving average (3, current + 2 previous) — strict | ★ | ● | ● | ● | ● |  | L2 |
| P08.S025 | Moving average — allow partial window |  |  |  | ● | ● |  | L2 |
| P08.S026 | Rank (competition, dense, unique/row number, modified, percentile) on order sales | ★ | ● | ● | ● | ● |  | L2 |
| P08.S027 | Percentile rank |  | ● |  | ● | ● |  | L2 |
| P08.S028 | Year-over-year growth / compound growth rate |  | ● | ● | ● | ● |  | L2 |
| P08.S029 | YTD total, YTD growth |  |  |  | ● | ● |  | L2 |
| P08.S030 | First / Last / Index / Size |  |  |  | ● | ● |  | L2 |
| P08.S031 | Lookup offset (−1, +1, first, last) |  |  | ● | ● | ● | ● | L2 |
| P08.S032 | Previous value recursion (`PREVIOUS_VALUE`) |  |  |  |  | ● | ● | L2 |
| P08.S033 | Window min/max/median/stdev/var/percentile |  |  | ● |  | ● |  | L2 |
| P08.S034 | Days since previous order per customer |  |  | ● |  |  | ● | L2 |
| P08.S035 | Running distinct count |  |  |  | ● | ● | ● | L2 |
| P08.S036 | Cumulative distribution / Lorenz & Gini |  |  | ● |  | ● |  | L2 |
| P08.S037 | Ranking with ties & Top N filter by rank inside partition |  | ● | ● | ● | ● |  | L2 |

### Stage C — Level-of-detail (LOD) expressions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S050 | FIXED at dimension | ★ |  |  | ● | ● | ● | L2 |
| P08.S051 | FIXED with no dimension (table-scoped) | ★ |  |  | ● | ● |  | L2 |
| P08.S052 | INCLUDE (finer than view) | ★ |  |  | ● | ● |  | L2 |
| P08.S053 | EXCLUDE (coarser than view) | ★ |  |  | ● | ● |  | L2 |
| P08.S054 | Nested LOD |  |  |  |  | ● |  | L2 |
| P08.S055 | LOD × filter order of operations |  |  |  |  | ● |  | L2 |
| P08.S056 | Order-count-per-customer histogram | ★ |  |  |  | ● |  | L2 |
| P08.S057 | Customer acquisition cohort |  |  |  | ● | ● | ● | L1 |
| P08.S058 | Proportional brushing (% of selection vs total) |  |  |  |  | ● |  | L2 |
| P08.S059 | DAX equivalents via CALCULATE context transition |  |  |  | ● |  |  | L2 |

### Stage D — Time intelligence

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S070 | YTD | ★ | ● | ● | ● | ● |  | L2 |
| P08.S071 | QTD | ★ | ● | ● | ● | ● |  | L2 |
| P08.S072 | MTD (daily grain) | ★ | ● | ● | ● | ● |  | L2 |
| P08.S073 | Prior period (previous month / quarter / year) | ★ | ● | ● | ● | ● |  | L2 |
| P08.S074 | Same period last year / YoY % | ★ | ● | ● | ● | ● |  | L2 |
| P08.S075 | Parallel period / shifted windows (DATEADD −3 months) |  |  |  | ● | ● |  | L2 |
| P08.S076 | Rolling 12 months / trailing N days |  | ● | ● | ● | ● |  | L2 |
| P08.S077 | Fiscal YTD (FY starts April) |  |  |  | ● | ● |  | L2 |
| P08.S078 | Week-to-date with ISO weeks |  |  |  |  |  |  | L2 |
| P08.S079 | Period-over-period with incomplete current period (prorate / compare same # of days) |  |  |  | ● | ● |  | L2 |
| P08.S080 | Semi-additive: opening/closing balance, average balance |  |  |  | ● |  |  | L2 |
| P08.S081 | Date-relative filter (last N complete months, anchored to a date) |  |  |  | ● | ● |  | L2 |
| P08.S082 | Custom calendar time intelligence (4-4-5) |  |  |  | ● | ● |  | L2 |

### Stage E — Business analytics patterns

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S100 | Pareto / ABC classification (80/15/5) | ★ | ● | ● | ● | ● |  | L2 |
| P08.S101 | Top N with "Others" bucket | ★ |  |  | ● | ● | ● | L2 |
| P08.S102 | Cohort retention matrix | ★ | ● | ● | ● | ● |  | L2 |
| P08.S103 | RFM scoring (as of 2024-06-30, excl. cancelled) | ★ | ● | ● | ● | ● |  | L2 |
| P08.S104 | Customer lifetime value (simple: AOV × freq × margin × lifespan) |  | ● | ● | ● | ● |  | L1 |
| P08.S105 | Basket / market-basket co-occurrence |  |  | ● |  |  | ● | L1 |
| P08.S106 | New vs returning vs lost customers per period |  | ● | ● | ● | ● |  | L2 |
| P08.S107 | Budget vs actual with variance & variance % |  | ● | ● | ● | ● |  | L2 |
| P08.S108 | Price-volume-mix (PVM) bridge |  |  |  | ● | ● |  | L1 |
| P08.S109 | Contribution / "what drove the change" decomposition |  |  |  | ● | ● |  | L1 |
| P08.S110 | Weighted average (margin weighted by sales) |  | ● | ● | ● | ● |  | L2 |
| P08.S111 | Ratio of sums vs sum of ratios trap |  |  |  |  |  |  | L2 |
| P08.S112 | Dynamic segmentation (customers into bands by measure, re-evaluated with filters) |  |  |  | ● | ● |  | L1 |
| P08.S113 | Event-in-progress (orders open on date X) |  |  |  | ● | ● |  | L2 |
| P08.S114 | Funnel conversion rates |  |  |  | ● | ● |  | L1 |
| P08.S115 | Inventory days-of-supply, turnover |  |  |  | ● |  |  | L0 |
| P08.S116 | Currency conversion with as-of rate |  |  | ● | ● | ● |  | L2 |
| P08.S117 | Allocation (top-down budget split by sales share) |  |  |  | ● | ● |  | L2 |
| P08.S118 | Statistical process control (mean ± 3σ control limits) |  |  |  | ● | ● |  | L2 |
| P08.S119 | Survival / time-to-event (time to second order) |  |  | ● |  |  | ● | L1 |
| P08.S120 | Sessionization (gap > 30 min = new session) |  |  | ● |  |  | ● | L2 |

## P09 — Statistics, Forecasting, What-If & Optimization


### Stage A — Descriptive statistics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S001 | Descriptive Statistics report | ★ | ● | ● |  |  | ● | L2 |
| P09.S002 | Confidence level for mean |  | ● |  |  |  |  | L0 |
| P09.S003 | Quartiles under each method | ★ | ● | ● | ● | ● |  | L2 |
| P09.S004 | Histogram with bins (ToolPak Histogram incl. Pareto-sorted & cumulative %) |  | ● | ● |  | ● |  | L1 |
| P09.S005 | Rank and Percentile tool |  | ● |  |  |  |  | L2 |
| P09.S006 | Frequency tables & crosstabs with χ² |  |  | ● |  |  | ● | L2 |
| P09.S007 | Correlation & covariance matrices |  | ● | ● |  |  |  | L2 |
| P09.S008 | Box-and-whisker stats |  | ● |  | ● | ● |  | L2 |
| P09.S009 | Weighted statistics |  |  | ● |  |  | ● | L1 |
| P09.S010 | Distribution fitting (normal, lognormal, Poisson) + QQ plot |  |  | ● |  |  | ● | L0 |

### Stage B — Inferential statistics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S020 | t-Test: two-sample, unequal variances (Welch) | ★ | ● | ● |  |  |  | L2 |
| P09.S021 | t-Test: two-sample, equal variances | ★ | ● | ● |  |  |  | L2 |
| P09.S022 | t-Test: paired |  | ● | ● |  |  |  | L2 |
| P09.S023 | One-sample t-test (μ₀ = 300) |  |  | ● |  |  |  | L2 |
| P09.S024 | z-Test two sample for means (known variances) |  | ● |  |  |  |  | L2 |
| P09.S025 | F-Test two-sample for variances |  | ● |  |  |  |  | L2 |
| P09.S026 | ANOVA single factor | ★ | ● | ● |  |  |  | L2 |
| P09.S027 | ANOVA two-factor with/without replication |  | ● |  |  |  |  | L2 |
| P09.S028 | Chi-square test of independence / goodness of fit |  | ● | ● |  |  |  | L2 |
| P09.S029 | Non-parametric: Mann-Whitney U, Wilcoxon, Kruskal-Wallis, Kolmogorov-Smirnov, Shapiro-Wilk |  |  | ● |  |  |  | L2 |
| P09.S030 | Fisher's exact test, McNemar, proportion z-test |  |  | ● |  |  | ● | L2 |
| P09.S031 | Multiple comparison correction (Bonferroni, Holm, BH-FDR) |  |  | ● |  |  |  | L2 |
| P09.S032 | A/B test calculator (sample size, power, MDE) |  |  |  |  |  | ● | L2 |
| P09.S033 | Bootstrap confidence intervals |  |  | ● |  |  |  | L2 |

### Stage C — Regression & modelling (statistical)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S040 | Simple linear regression (ToolPak Regression output: coefficients, SE, t, p, R², adj R², ANOVA table, residuals, standardized residuals, line-fit plot, normal probability plot) | ★ | ● | ● |  |  |  | L2 |
| P09.S041 | Multiple linear regression | ★ | ● | ● |  |  | ● | L2 |
| P09.S042 | Polynomial regression |  | ● | ● |  |  |  | L2 |
| P09.S043 | Logistic regression (with odds ratios) |  |  | ● |  |  | ● | L2 |
| P09.S044 | Regularized (ridge/lasso/elastic net) |  |  | ● |  |  | ● | L2 |
| P09.S045 | Stepwise feature selection |  |  | ● |  |  | ● | L0 |
| P09.S046 | Regression diagnostics: VIF, Durbin-Watson, Cook's distance, leverage, heteroscedasticity tests |  |  | ● |  |  | ● | L2* |
| P09.S047 | Chart trendlines: linear, exponential, logarithmic, polynomial, power, moving average; show equation & R² on chart; forecast forward/backward; set intercept | ★ | ● |  | ● | ● |  | L0 |
| P09.S048 | Trend per pane / per colour |  |  |  |  | ● |  | L0 |

### Stage D — Forecasting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S060 | Forecast Sheet / exponential smoothing (AAA ETS) | ★ | ● |  | ● | ● |  | L2 |
| P09.S061 | Model type choice: additive / multiplicative trend & season |  |  |  |  | ● |  | L2 |
| P09.S062 | Describe forecast (model params, quality metrics: RMSE, MAE, MASE, MAPE, AIC) |  |  |  |  | ● |  | L2 |
| P09.S063 | Ignore last N periods (incomplete) |  |  |  | ● | ● |  | L2 |
| P09.S064 | ARIMA / auto-ARIMA / Prophet-like |  |  | ● | ● |  | ● | L0 |
| P09.S065 | Seasonal decomposition (trend/season/residual) |  |  | ● |  |  | ● | L2 |
| P09.S066 | Back-testing / holdout evaluation |  |  | ● |  |  | ● | L2 |
| P09.S067 | Forecast on Mini (degenerate case: 6 points) |  | ● |  |  |  |  | L2 |

### Stage E — What-if analysis

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S080 | Goal Seek | ★ | ● |  |  |  |  | L2 |
| P09.S081 | Goal Seek on a row-level target | ★ | ● |  |  |  |  | L2 |
| P09.S082 | Data Table (one-variable) | ★ | ● |  |  |  |  | L2 |
| P09.S083 | Data Table (two-variable) |  | ● |  |  |  |  | L2 |
| P09.S084 | Scenario Manager + Scenario Summary / Scenario PivotTable report | ★ | ● |  |  |  |  | L1 |
| P09.S085 | What-if parameter driving a measure | ★ |  |  | ● | ● |  | L0 |
| P09.S086 | Parameter actions (pick parameter value by clicking a mark) |  |  |  |  | ● |  | L0 |
| P09.S087 | Sensitivity / tornado analysis |  |  |  |  |  | ● | L0 |
| P09.S088 | Monte Carlo simulation |  | ● | ● |  |  | ● | L1 |
| P09.S089 | Break-even analysis chart |  | ● |  |  | ● |  | L2 |

### Stage F — Optimization

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S100 | Solver — Simplex LP | ★ | ● | ● |  |  | ● | L2 |
| P09.S101 | Integer / binary constraints |  | ● |  |  |  | ● | L2 |
| P09.S102 | GRG Nonlinear |  | ● |  |  |  |  | L1 |
| P09.S103 | Evolutionary solver (non-smooth) |  | ● |  |  |  |  | L1 |
| P09.S104 | Solver reports: Answer, Sensitivity (shadow prices, reduced costs), Limits |  | ● |  |  |  |  | L2 |
| P09.S105 | Save/load solver model; multiple models per sheet |  | ● |  |  |  |  | L0 |
| P09.S106 | Optimization loops / parameter optimization |  |  | ● |  |  |  | L0 |

### Stage G — Analytics pane (chart-overlaid statistics)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S120 | Constant line, average line, median line, min/max line, percentile line | ★ | ● |  | ● | ● |  | L0 |
| P09.S121 | Reference band (between two values or ±σ) | ★ |  |  | ● | ● |  | L1* |
| P09.S122 | Distribution band (confidence interval, standard deviation, quantiles) |  |  |  |  | ● |  | L0 |
| P09.S123 | Totals & subtotals |  |  |  | ● | ● |  | L2 |
| P09.S124 | Box plot overlay |  |  |  |  | ● |  | L0 |
| P09.S125 | Clustering (k-means, auto k with Calinski-Harabasz) | ★ |  | ● | ● | ● |  | L1 |
| P09.S126 | Error bars |  | ● |  | ● |  |  | L0 |
| P09.S127 | Symmetry / X-Y constant lines, quadrant chart |  |  |  | ● | ● |  | L0 |

## P10 — Machine Learning & Advanced Analytics


### Stage A — Feature engineering

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S001 | Join label to feature table | ★ |  | ● |  |  |  | L2 |
| P10.S002 | Derived features (RFM, tenure, AOV, return rate, days-since-last, order velocity) | ★ |  | ● |  |  | ● | L1 |
| P10.S003 | Date feature expansion (dow, month, is_weekend, days_to_holiday) |  |  | ● |  |  | ● | L1 |
| P10.S004 | Categorical encoding: one-hot, ordinal, target/mean encoding (with CV to avoid leakage), frequency, hashing | ★ |  | ● |  |  | ● | L2* |
| P10.S005 | Scaling: min-max, z-score, robust, log, Box-Cox / Yeo-Johnson | ★ |  | ● |  |  | ● | L2 |
| P10.S006 | Binning / discretization (equal width, equal freq, MDL supervised) |  |  | ● |  |  | ● | L2* |
| P10.S007 | Interaction & polynomial features |  |  | ● |  |  | ● | L2 |
| P10.S008 | Text features: TF-IDF, embeddings |  |  | ● |  |  | ● | L2 |
| P10.S009 | Lag/rolling features for time series |  |  | ● |  |  | ● | L2 |
| P10.S010 | Feature selection: low variance filter, high correlation filter, missing-value ratio filter, chi², mutual information, RFE, backward/forward elimination |  |  | ● |  |  | ● | L2* |
| P10.S011 | Dimensionality reduction: PCA (+ apply), LDA, t-SNE, UMAP, MDS |  |  | ● |  |  | ● | L2* |
| P10.S012 | Imbalance handling: SMOTE, undersampling, class weights |  |  | ● |  |  | ● | L2 |
| P10.S013 | Feature store / reusable transformation pipeline (save fitted preprocessing as a model) |  |  | ● |  |  | ● | L2 |

### Stage B — Data partitioning & validation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S020 | Train / test split | ★ |  | ● |  |  | ● | L2 |
| P10.S021 | Train / validation / test (3-way) |  |  | ● |  |  | ● | L2 |
| P10.S022 | k-fold cross-validation | ★ |  | ● |  |  | ● | L2* |
| P10.S023 | Time-based split / rolling-origin |  |  | ● |  |  | ● | L2 |
| P10.S024 | Group-aware split (no customer in both) |  |  | ● |  |  |  | L2 |

### Stage C — Supervised learning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S040 | Logistic regression | ★ |  | ● | ● |  | ● | L2 |
| P10.S041 | Decision tree (CART/C4.5; gini/entropy; pruning; max depth) + tree view | ★ |  | ● |  | ● | ● | L2 |
| P10.S042 | Random forest / tree ensemble | ★ |  | ● |  |  | ● | L2* |
| P10.S043 | Gradient boosting (XGBoost, LightGBM, H2O GBM) | ★ |  | ● |  |  | ● | L0 |
| P10.S044 | Naive Bayes |  |  | ● |  |  | ● | L2 |
| P10.S045 | k-NN |  |  | ● |  |  | ● | L2 |
| P10.S046 | SVM (linear/RBF/poly) |  |  | ● |  |  | ● | L2 |
| P10.S047 | Neural networks (MLP, Keras/TensorFlow/ONNX deep learning) |  |  | ● |  |  | ● | L2† |
| P10.S048 | Linear / polynomial / GLM / Poisson / gamma regression |  |  | ● |  |  | ● | L2* |
| P10.S049 | Regression trees & ensembles |  |  | ● |  |  | ● | L2 |
| P10.S050 | Rule induction / Fuzzy rules |  |  | ● |  |  |  | L0 |
| P10.S051 | AutoML (algorithm + hyperparameter search, leaderboard) |  |  | ● | ● |  | ● | L0 |
| P10.S052 | Scripted models (Python scikit-learn, R) inside workflow |  |  | ● | ● | ● | ● | L1† |
| P10.S053 | External ML service call (Azure ML, SageMaker, Vertex, OpenAI) |  |  | ● | ● | ● | ● | L0 |

### Stage D — Unsupervised learning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S070 | k-Means (k chosen by elbow / silhouette / Calinski-Harabasz) | ★ |  | ● | ● | ● | ● | L2 |
| P10.S071 | Hierarchical clustering + dendrogram |  |  | ● |  |  | ● | L2* |
| P10.S072 | DBSCAN / OPTICS |  |  | ● |  |  |  | L2 |
| P10.S073 | Gaussian mixture |  |  | ● |  |  | ● | L2 |
| P10.S074 | Self-organizing maps |  |  | ● |  |  |  | L0 |
| P10.S075 | Association rules / market basket (Apriori, FP-growth): support, confidence, lift | ★ |  | ● |  |  | ● | L2 |
| P10.S076 | Sequential pattern mining |  |  | ● |  |  |  | L0 |
| P10.S077 | Anomaly detection (isolation forest, one-class SVM, LOF, autoencoder) |  |  | ● | ● |  | ● | L2* |
| P10.S078 | Cluster profiling (centroid table, cluster vs feature heat map) |  |  | ● |  | ● |  | L1 |

### Stage E — Evaluation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S090 | Scorer: confusion matrix, accuracy, Cohen's κ, precision, recall, F1, specificity per class | ★ |  | ● |  |  | ● | L2 |
| P10.S091 | ROC curve + AUC, PR curve + AP | ★ |  | ● |  |  | ● | L2 |
| P10.S092 | Lift / gains chart, KS statistic |  |  | ● |  |  | ● | L2 |
| P10.S093 | Calibration curve, Brier score |  |  | ● |  |  |  | L2 |
| P10.S094 | Regression metrics: R², MAE, MSE, RMSE, MAPE, residual plots | ★ |  | ● |  |  | ● | L2 |
| P10.S095 | Threshold optimization (cost matrix, max F1, Youden) |  |  | ● |  |  |  | L2 |
| P10.S096 | Model comparison table across algorithms |  |  | ● |  |  | ● | L2† |
| P10.S097 | Clustering metrics: silhouette, Davies-Bouldin |  |  | ● |  |  |  | L2 |

### Stage F — Tuning & explainability

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S110 | Hyperparameter optimization: grid, random, Bayesian (TPE), hill climbing | ★ |  | ● |  |  | ● | L2* |
| P10.S111 | Early stopping |  |  | ● |  |  |  | L2 |
| P10.S112 | Global feature importance (permutation, gain) | ★ |  | ● | ● |  | ● | L2 |
| P10.S113 | Local explanation: SHAP, LIME, Shapley values, counterfactuals | ★ |  | ● |  |  | ● | L2* |
| P10.S114 | Partial dependence / ICE plots |  |  | ● |  |  | ● | L2 |
| P10.S115 | Fairness / bias metrics per group |  |  | ● |  |  |  | L2 |
| P10.S116 | Surrogate decision tree |  |  | ● |  |  |  | L2 |

### Stage G — Deployment & lifecycle

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S130 | Predictor node: apply saved model to new data | ★ |  | ● |  |  | ● | L2 |
| P10.S131 | Save / load models | ★ |  | ● |  |  | ● | L2 |
| P10.S132 | PMML / ONNX export & import |  |  | ● |  |  | ● | L0 |
| P10.S133 | Model as REST service |  |  | ● |  |  | ● | L0 |
| P10.S134 | Batch scoring schedule |  |  | ● | ● |  | ● | L2† |
| P10.S135 | Scoring inside BI (call model from a calc) |  |  |  | ● | ● |  | L1† |
| P10.S136 | Model registry, versioning, champion/challenger |  |  | ● |  |  | ● | L1†* |
| P10.S137 | Drift monitoring & retraining trigger |  |  | ● |  |  | ● | L2 |
| P10.S138 | Model card / documentation export |  |  | ● |  |  | ● | L2 |

### Stage H — Deep learning & AI building blocks

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S150 | Keras/TensorFlow/PyTorch network editor (layer nodes) |  |  | ● |  |  |  | L2† |
| P10.S151 | Image classification / transfer learning |  |  | ● |  |  |  | L2† |
| P10.S152 | LLM prompt nodes, embeddings, vector store, RAG, agents |  |  | ● |  |  | ● | L1† |
| P10.S153 | Fine-tune small model from table |  |  | ● |  |  | ● | L2† |

## P11 — Specialty Processing: Text, Geospatial, Time Series, Graph, Documents & Images


### Stage A — Text mining & NLP

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S001 | Strings → Documents (title, body, metadata) | ★ |  | ● |  |  |  | L2 |
| P11.S002 | Tokenization (word, sentence; language-specific incl. CJK) | ★ |  | ● |  |  | ● | L2 |
| P11.S003 | Preprocessing: lowercase, punctuation erasure, stop-word filter (built-in & custom lists, 12 languages), number filter, N-chars filter | ★ |  | ● |  |  | ● | L2 |
| P11.S004 | Stemming (Porter, Snowball) / lemmatization |  |  | ● |  |  | ● | L2 |
| P11.S005 | POS tagging, NER (person, org, location), dictionary tagger |  |  | ● |  |  | ● | L0 |
| P11.S006 | Bag of words, term frequency, TF-IDF, document vectors | ★ |  | ● |  |  | ● | L2 |
| P11.S007 | N-grams, keyword extraction (chi², Keygraph, RAKE) |  |  | ● |  |  | ● | L2 |
| P11.S008 | Word cloud / tag cloud | ★ |  | ● | ● | ● |  | L2† |
| P11.S009 | Sentiment analysis (lexicon-based & ML; AI service) | ★ |  | ● | ● |  | ● | L2 |
| P11.S010 | Language detection |  |  | ● | ● |  | ● | L2 |
| P11.S011 | Topic modelling (LDA) |  |  | ● |  |  | ● | L2 |
| P11.S012 | Text classification (support ticket category) |  |  | ● |  |  | ● | L2 |
| P11.S013 | Document similarity / clustering / dedupe |  |  | ● |  |  |  | L2 |
| P11.S014 | Embeddings + semantic search |  |  | ● |  |  | ● | L1† |
| P11.S015 | Translation |  | ● | ● | ● |  |  | L0 |
| P11.S016 | Regex parsing of logs / free text into fields |  |  | ● |  |  | ● | L2 |
| P11.S017 | Summarization / LLM extraction to columns |  | ● | ● |  |  | ● | L1† |

### Stage B — Geospatial

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S030 | Geographic role assignment & built-in geocoding (country, state, city, postcode, airport, area code, CBSA) | ★ |  |  | ● | ● |  | L2 |
| P11.S031 | Custom geocoding import |  |  | ● |  | ● | ● | L0 |
| P11.S032 | Address geocoding & reverse geocoding | ★ |  | ● |  |  | ● | L0 |
| P11.S033 | Read spatial files: Shapefile, GeoJSON, KML, TopoJSON, GeoPackage, MapInfo, Esri gdb, WKT/WKB | ★ |  | ● | ● | ● | ● | L2 |
| P11.S034 | Create point from lat/long | ★ |  | ● |  | ● | ● | L2 |
| P11.S035 | Lines between points / flight paths |  |  |  |  | ● | ● | L1 |
| P11.S036 | Distance (great-circle) | ★ |  | ● |  | ● | ● | L2 |
| P11.S037 | Buffer / radius / trade area | ★ |  | ● |  | ● | ● | L2 |
| P11.S038 | Spatial join (point-in-polygon, intersects, within, contains) | ★ |  | ● |  | ● | ● | L2 |
| P11.S039 | Spatial aggregation (dissolve/union polygons) |  |  | ● |  | ● | ● | L0 |
| P11.S040 | Nearest neighbour (find nearest store per customer) |  |  | ● |  |  | ● | L2 |
| P11.S041 | Drive-time / isochrones / routing |  |  | ● |  |  | ● | L0 |
| P11.S042 | Spatial grids: H3 hexbin, geohash, Tableau `HEXBINX/HEXBINY` |  |  | ● |  | ● | ● | L2 |
| P11.S043 | Coordinate reference system reprojection (EPSG:4326 ↔ 3857) |  |  | ● |  |  | ● | L2 |
| P11.S044 | Area / perimeter / centroid / simplify |  |  | ● |  | ● | ● | L2 |
| P11.S045 | Spatial autocorrelation (Moran's I), hot-spot (Getis-Ord) |  |  | ● |  |  |  | L2* |
| P11.S046 | Demographic enrichment (census data join) |  |  |  |  | ● | ● | L0 |

### Stage C — Time series processing

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S060 | Resample / aggregate to period (day → week → month) | ★ | ● | ● | ● | ● |  | L2 |
| P11.S061 | Fill gaps / regularize series (date scaffold) | ★ |  | ● |  | ● | ● | L2 |
| P11.S062 | Interpolation (linear / previous / next) |  |  | ● |  |  | ● | L2 |
| P11.S063 | Lag, lead, differencing, seasonal differencing | ★ |  | ● |  |  | ● | L2 |
| P11.S064 | Rolling statistics (window by rows vs by time span) |  |  | ● |  |  | ● | L2 |
| P11.S065 | Seasonality / autocorrelation (ACF/PACF) plot |  |  | ● |  |  |  | L2 |
| P11.S066 | Decomposition (STL) |  |  | ● |  |  | ● | L2 |
| P11.S067 | Change-point detection |  |  | ● | ● |  |  | L2 |
| P11.S068 | Time-zone-aware bucketing |  | ● | ● | ● |  |  | L2 |
| P11.S069 | Sessionization (gap rule) |  |  | ● |  |  | ● | L2 |
| P11.S070 | Event sequence / path analysis (Sankey of page paths) |  |  | ● | ● |  |  | L2 |

### Stage D — Graph / network analysis

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S080 | Build graph from edge table (X18) |  |  | ● |  |  | ● | L2 |
| P11.S081 | Centrality: degree, betweenness, closeness, PageRank |  |  | ● |  |  |  | L2 |
| P11.S082 | Community detection |  |  | ● |  |  |  | L2 |
| P11.S083 | Shortest path |  |  | ● |  |  | ● | L2 |
| P11.S084 | Network visualization (force-directed) |  |  | ● | ● |  |  | L1† |
| P11.S085 | Recursive hierarchy traversal (org chart from employees) |  | ● | ● | ● |  |  | L1 |

### Stage E — Documents & images

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S100 | PDF table extraction | ★ | ● | ● | ● |  | ● | L2 |
| P11.S101 | PDF text extraction with layout |  |  | ● |  |  |  | L2 |
| P11.S102 | OCR on images / scanned PDFs |  |  | ● |  |  | ● | L2† |
| P11.S103 | Image read / metadata / resize / features |  |  | ● |  |  |  | L2† |
| P11.S104 | Image classification (pretrained) |  |  | ● |  |  | ● | L2† |
| P11.S105 | Barcode / QR decode |  |  |  |  |  | ● | L0 |
| P11.S106 | Word / PowerPoint document reading & generation |  |  | ● |  |  | ● | L2† |

## P12 — Visualization


### Stage A — Authoring paradigm

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S001 | Drag fields onto shelves / wells (Rows, Columns, Values, Legend, Axis, Tooltips, Small multiples) | ★ |  |  | ● | ● |  | L2 |
| P12.S002 | Marks card: Color, Size, Label/Text, Detail, Tooltip, Shape, Path, Angle | ★ |  |  |  | ● |  | L2 |
| P12.S003 | Show Me / visual recommendation from selected fields | ★ | ● |  | ● | ● |  | L1† |
| P12.S004 | Discrete vs continuous fields (blue/green pills) → headers vs axes | ★ |  |  |  | ● |  | L2 |
| P12.S005 | Dimension vs measure, aggregation change on pill (SUM/AVG/COUNTD/…) | ★ |  |  | ● | ● |  | L2 |
| P12.S006 | Measure Names / Measure Values (multiple measures in one pane) |  |  |  |  | ● |  | L2 |
| P12.S007 | Dual axis / combined axis, synchronize axis |  | ● |  | ● | ● |  | L2 |
| P12.S008 | Mark type override (automatic, bar, line, area, square, circle, shape, text, map, pie, Gantt, polygon, density) |  |  |  |  | ● |  | L2 |
| P12.S009 | Chart from PivotTable (PivotChart) with field buttons |  | ● |  |  |  |  | L0 |
| P12.S010 | Chart from selected cell range with auto series detection (rows vs columns) |  | ● |  |  |  |  | L0 |
| P12.S011 | Spec/grammar-based custom visual (Vega-Lite / Deneb, D3, Plotly, ggplot) |  |  | ● | ● | ● |  | L1† |

### Stage B — Chart catalog

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S020 | Clustered column/bar | ★ | ● | ● | ● | ● |  | L2 |
| P12.S021 | Stacked column/bar | ★ | ● | ● | ● | ● |  | L2 |
| P12.S022 | 100% stacked column/bar | ★ | ● | ● | ● | ● |  | L2 |
| P12.S023 | Line (single / multi-series, markers, step line, smoothed) | ★ | ● | ● | ● | ● |  | L2 |
| P12.S024 | Area / stacked area / 100% area | ★ | ● | ● | ● | ● |  | L2 |
| P12.S025 | Combo (column + line, dual axis) | ★ | ● | ● | ● | ● |  | L2 |
| P12.S026 | Pie / donut | ★ | ● | ● | ● | ● |  | L2 |
| P12.S027 | Scatter / bubble (size, colour, play axis animation) | ★ | ● | ● | ● | ● |  | L2 |
| P12.S028 | Histogram | ★ | ● | ● | ● | ● |  | L2 |
| P12.S029 | Box & whisker | ★ | ● | ● | ● | ● |  | L2 |
| P12.S030 | Heat map / highlight table | ★ | ● |  | ● | ● |  | L2 |
| P12.S031 | Treemap | ★ | ● | ● | ● | ● |  | L2 |
| P12.S032 | Sunburst |  | ● | ● | ● |  |  | L0 |
| P12.S033 | Waterfall / bridge | ★ | ● |  | ● | ● |  | L2 |
| P12.S034 | Funnel | ★ | ● |  | ● | ● |  | L2 |
| P12.S035 | Gauge / bullet chart / KPI card / multi-row card | ★ | ● |  | ● | ● |  | L2 |
| P12.S036 | Table & matrix / crosstab with subtotals & grand totals, stepped layout | ★ | ● | ● | ● | ● |  | L2 |
| P12.S037 | Filled (choropleth) map | ★ | ● | ● | ● | ● |  | L2 |
| P12.S038 | Symbol / bubble map | ★ | ● | ● | ● | ● |  | L2 |
| P12.S039 | Density / heat map on map |  |  |  | ● | ● |  | L0 |
| P12.S040 | Shape map / custom polygons / background image map |  |  |  | ● | ● |  | L0 |
| P12.S041 | Flow / origin-destination map |  |  |  | ● | ● |  | L0 |
| P12.S042 | Map layers (multiple marks layers, Tableau 2020.4+) |  |  |  | ● | ● |  | L0 |
| P12.S043 | Gantt | ★ |  |  | ● | ● |  | L2 |
| P12.S044 | Bullet graph |  |  |  | ● | ● |  | L2† |
| P12.S045 | Pareto chart (bars + cumulative % line) |  | ● |  | ● | ● |  | L1 |
| P12.S046 | Radar / spider |  | ● |  | ● |  |  | L0 |
| P12.S047 | Stock / candlestick / OHLC |  | ● |  | ● |  |  | L0 |
| P12.S048 | Surface / 3-D / contour |  | ● |  |  |  |  | L0 |
| P12.S049 | Ribbon chart |  |  |  | ● |  |  | L2 |
| P12.S050 | Decomposition tree / key influencers |  |  |  | ● |  |  | L2† |
| P12.S051 | Sankey / chord / alluvial |  |  |  | ● | ● |  | L0 |
| P12.S052 | Slope chart, dumbbell, lollipop |  |  |  | ● | ● |  | L0 |
| P12.S053 | Bump chart |  |  |  |  | ● |  | L0 |
| P12.S054 | Sparklines (in-cell / in-table) |  | ● |  | ● | ● |  | L0 |
| P12.S055 | Small multiples / trellis / facet |  |  | ● | ● | ● |  | L1 |
| P12.S056 | Calendar heat map |  |  |  | ● | ● |  | L0 |
| P12.S057 | Word cloud |  |  | ● | ● | ● |  | L2† |
| P12.S058 | Violin / beeswarm / strip / jitter |  |  | ● | ● | ● |  | L2 |
| P12.S059 | Population pyramid / butterfly |  | ● |  |  | ● |  | L0 |
| P12.S060 | Marimekko / mosaic |  |  |  | ● | ● |  | L0 |
| P12.S061 | Control chart (SPC) |  |  |  | ● | ● |  | L1 |
| P12.S062 | Network / graph |  |  | ● | ● |  |  | L2† |
| P12.S063 | Org chart / hierarchy tree |  |  | ● | ● |  |  | L1† |
| P12.S064 | Text table / big number / multi-row card / new card visual |  | ● | ● | ● | ● |  | L2 |
| P12.S065 | Image / web content / video tiles |  |  |  | ● | ● |  | L1† |
| P12.S066 | Scatter matrix (SPLOM) / parallel coordinates |  |  | ● |  | ● |  | L0 |
| P12.S067 | ROC / lift / confusion matrix views |  |  | ● |  |  |  | L1† |
| P12.S068 | Paginated table (pixel-perfect, repeat headers) |  |  |  | ● |  |  | L1† |
| P12.S069 | Slicer as visual (list, dropdown, between-slider, relative date, hierarchy, button/tile slicer) |  | ● |  | ● | ● |  | L2† |

### Stage C — Encodings & mark controls

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S080 | Colour by dimension (categorical palette) and measure (sequential/diverging, stepped, centre value, reversed) | ★ | ● | ● | ● | ● |  | L2 |
| P12.S081 | Custom palettes, per-member colour assignment persists across sheets | ★ |  |  | ● | ● |  | L2† |
| P12.S082 | Opacity, borders, halos, mark size slider |  |  |  |  | ● |  | L1* |
| P12.S083 | Shape palettes & custom shapes |  | ● |  |  | ● |  | L1 |
| P12.S084 | Data labels: show/hide, position, font, number format, show only min/max/most recent, label overlap avoidance | ★ | ● | ● | ● | ● |  | L2 |
| P12.S085 | Sort axis by measure / alphabetical / manual drag / by field | ★ | ● | ● | ● | ● |  | L2 |
| P12.S086 | Axis: range (auto/uniform/independent/fixed), log scale, reversed, tick marks, gridlines, zero line, date axis vs category axis, axis titles | ★ | ● | ● | ● | ● |  | L2 |
| P12.S087 | Break/gap handling on line charts (show missing values as gaps, zero, or connect) |  | ● |  | ● | ● |  | L0 |
| P12.S088 | Binned continuous axis vs categorical axis for dates |  |  |  | ● | ● |  | L0 |
| P12.S089 | Concatenate labels / hierarchical axis |  | ● |  | ● |  |  | L0 |
| P12.S090 | Error bars / confidence bands |  | ● |  | ● |  |  | L2* |
| P12.S091 | Annotations (mark, point, area) and callouts |  | ● |  | ● | ● |  | L2 |
| P12.S092 | Rich tooltips: field list, custom text, viz-in-tooltip / report-page tooltip |  |  |  | ● | ● |  | L1† |
| P12.S093 | Animation (play axis, transitions) |  |  |  | ● | ● |  | L0 |

### Stage D — Formatting & theming

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S100 | Theme files (JSON) / workbook themes / chart styles & colour sets | ★ | ● |  | ● | ● |  | L2† |
| P12.S101 | Title, subtitle, dynamic title from measure (`"Sales for " & SELECTEDVALUE(region)`) | ★ |  |  | ● | ● |  | L2 |
| P12.S102 | Conditional formatting: background, font colour, data bars, icons, web URL, rules vs gradient vs field value | ★ | ● |  | ● | ● |  | L2* |
| P12.S103 | Number formats (custom, K/M/B auto units, currency, %, locale) |  | ● | ● | ● | ● |  | L2 |
| P12.S104 | Fonts, padding, borders, shadows, background images, transparency |  | ● | ● | ● | ● |  | L1† |
| P12.S105 | Format painter |  | ● |  | ● | ● |  | L0 |
| P12.S106 | Grid lines / zebra banding / row dividers in tables |  | ● | ● | ● | ● |  | L1 |
| P12.S107 | Accessibility: alt text, tab order, high-contrast mode, colour-blind safe palette, screen-reader table view |  |  |  | ● | ● |  | L1† |
| P12.S108 | Responsive visuals (auto-hide labels on resize) |  |  |  | ● |  |  | L0 |
| P12.S109 | Localization of number/date formats per viewer locale |  |  |  | ● | ● |  | L0 |

### Stage E — Analytics overlays (charts)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S120 | Min/max/average markers on line |  |  |  | ● | ● |  | L2 |
| P12.S121 | Target line per category (reference line per cell / per pane) |  |  |  |  | ● |  | L2 |
| P12.S122 | "Show missing values" / "show empty rows" |  |  |  | ● | ● |  | L2 |
| P12.S123 | Null indicator ("1 null" badge) |  |  |  |  | ● |  | L0 |

### Stage F — Chart interaction primitives (used by P13)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S140 | Hover tooltip | ★ | ● | ● | ● | ● |  | L2† |
| P12.S141 | Select marks (click, ctrl-click, lasso/rectangle/radial) | ★ |  |  | ● | ● |  | L2† |
| P12.S142 | Keep only / exclude from selection | ★ |  |  | ● | ● |  | L2† |
| P12.S143 | Drill down / up / expand next level / drill mode toggle | ★ |  |  | ● | ● |  | L2 |
| P12.S144 | View data / see records behind a mark | ★ |  |  | ● | ● |  | L1 |
| P12.S145 | Zoom / pan (maps & axes), map search |  |  |  | ● | ● |  | L2† |
| P12.S146 | Create group/set from selection |  |  |  |  | ● |  | L0 |
| P12.S147 | Focus mode / pop-out visual |  |  |  | ● | ● |  | L1† |
| P12.S148 | Copy visual as image / copy data |  |  |  | ● | ● |  | L2† |
| P12.S149 | Export underlying / summarized data from a visual |  |  |  | ● | ● |  | L2† |

## P13 — Dashboards, Interactivity & Storytelling


### Stage A — Layout & containers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S001 | Canvas size presets & custom (fixed, automatic, range; 16:9, letter, custom px) | ★ |  |  | ● | ● |  | L2* |
| P13.S002 | Tiled vs floating objects, z-order, snap-to-grid, alignment & distribution tools | ★ |  |  | ● | ● |  | L2* |
| P13.S003 | Layout containers (horizontal/vertical), distribute evenly, padding/margins | ★ |  |  |  | ● |  | L0 |
| P13.S004 | Grouping visuals, selection pane, layer visibility |  |  |  | ● | ● |  | L0 |
| P13.S005 | Text boxes, images, shapes, web page object, blank/spacer, navigation buttons, download buttons | ★ |  |  | ● | ● |  | L1†* |
| P13.S006 | Multiple pages / tabs, hidden pages, page navigation | ★ | ● |  | ● | ● |  | L2 |
| P13.S007 | Device-specific / mobile layout | ★ |  |  | ● | ● |  | L0 |
| P13.S008 | Dashboard extensions / custom objects |  |  |  | ● | ● |  | L1† |
| P13.S009 | Show/hide container toggle button |  |  |  | ● | ● |  | L0 |
| P13.S010 | Templates (report templates `.pbit`, Tableau accelerators) |  |  |  | ● | ● |  | L0 |

### Stage B — Filtering

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S020 | Filter scopes: visual / page / report(all pages) / drill-through; Tableau: this sheet / selected sheets / all using this data source / all using related data sources | ★ |  |  | ● | ● |  | L2* |
| P13.S021 | Filter types: basic list, advanced (contains/starts with/is blank), Top N (by measure), relative date, relative time, include/exclude, wildcard, condition | ★ |  |  | ● | ● |  | L2* |
| P13.S022 | Slicers: list, dropdown, tile/buttons, between-range slider, relative date, hierarchy slicer, single vs multi select, "select all", search box | ★ | ● |  | ● | ● |  | L2* |
| P13.S023 | Timeline slicer | ★ | ● |  | ● | ● |  | L1* |
| P13.S024 | Sync slicers across pages | ★ |  |  | ● |  |  | L0 |
| P13.S025 | Quick filter display modes: single value list/dropdown/slider, multiple values list/dropdown/custom list, wildcard match, "only relevant values" vs "all values in database" vs "all values in context" | ★ |  |  |  | ● |  | L2* |
| P13.S026 | Context filters (order of operations, Top N within context) | ★ |  |  |  | ● |  | L2* |
| P13.S027 | Data source filters & extract filters |  |  |  |  | ● |  | L0 |
| P13.S028 | Cascading / dependent filters |  | ● | ● | ● | ● |  | L2 |
| P13.S029 | Filter on measure (value filter) |  | ● | ● | ● | ● |  | L2 |
| P13.S030 | Locked / hidden filters for viewers |  |  |  | ● |  |  | L0 |
| P13.S031 | "Apply" button on filters (deferred apply) |  |  |  | ● | ● |  | L0 |
| P13.S032 | Persistent filters per viewer |  |  |  | ● | ● |  | L0 |
| P13.S033 | Filter via URL parameters |  |  |  | ● | ● |  | L0 |
| P13.S034 | Excel AutoFilter / Advanced Filter (criteria range) on grid |  | ● |  |  |  |  | L2 |

### Stage C — Interactions between visuals

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S040 | Cross-filter vs cross-highlight (per visual pair configurable: filter / highlight / none) | ★ |  |  | ● |  |  | L2* |
| P13.S041 | Filter action (source sheets, target sheets, run on hover/select/menu, clearing behaviour: show all/keep/exclude) | ★ |  |  |  | ● |  | L1* |
| P13.S042 | Highlight action | ★ |  |  |  | ● |  | L0 |
| P13.S043 | URL action (with field placeholders) | ★ |  |  | ● | ● |  | L2* |
| P13.S044 | Go-to-sheet / page navigation action | ★ |  |  | ● | ● |  | L1† |
| P13.S045 | Parameter actions | ★ |  |  |  | ● |  | L0 |
| P13.S046 | Set actions (assign/add/remove values to set) | ★ |  |  |  | ● |  | L0 |
| P13.S047 | Change-set-values on hover for drill-down-in-place |  |  |  |  | ● |  | L0 |
| P13.S048 | Multi-select across visuals (ctrl-click) |  |  |  | ● | ● |  | L0 |
| P13.S049 | Associative selection states (selected / possible / excluded / alternative) |  |  |  |  |  | ● | L0 |
| P13.S050 | Selection bar showing current selections with clear |  |  |  | ● |  | ● | L0 |

### Stage D — Drill & navigation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S060 | Drill-down / drill-up / expand-all-down / drill mode | ★ | ● |  | ● | ● |  | L2* |
| P13.S061 | Drill-through to detail page (keep all filters option, back button, cross-report drill-through) | ★ |  |  | ● |  |  | L2* |
| P13.S062 | Tooltip page / viz-in-tooltip | ★ |  |  | ● | ● |  | L0 |
| P13.S063 | Bookmarks (data, display, current page, selected visuals), bookmark navigator, bookmark groups, slide-show | ★ |  |  | ● |  |  | L2* |
| P13.S064 | Story points / data stories |  |  | ● | ● | ● |  | L2 |
| P13.S065 | Show-as-table / underlying data |  |  |  | ● | ● |  | L1 |
| P13.S066 | Q&A / ask a question box on dashboard |  |  |  | ● | ● |  | L0 |
| P13.S067 | Personalize visuals (end user changes chart type/fields) |  |  |  | ● |  |  | L0 |
| P13.S068 | Custom views / personal bookmarks |  |  |  | ● | ● |  | L0 |
| P13.S069 | Breadcrumbs / navigation menu / page navigator visual |  |  |  | ● | ● |  | L1† |

### Stage E — Parameters & dynamic content

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S080 | Parameter types: float/int/string/bool/date/datetime; list/range/all; dynamic list refreshed from field; default value from calc on open | ★ | ● |  | ● | ● |  | L1* |
| P13.S081 | Swap measure via parameter | ★ |  |  | ● | ● |  | L2 |
| P13.S082 | Swap dimension via parameter | ★ |  |  | ● | ● |  | L2 |
| P13.S083 | Dynamic Top N via parameter | ★ |  |  | ● | ● |  | L2 |
| P13.S084 | Dynamic reference line via parameter |  |  |  | ● | ● |  | L0 |
| P13.S085 | Dynamic zone visibility (show/hide containers by field/parameter value) |  |  |  | ● | ● |  | L0 |
| P13.S086 | Dynamic titles / text / images (by measure) |  |  |  | ● | ● |  | L1* |
| P13.S087 | Conditional visibility of visuals |  |  |  | ● | ● |  | L0 |
| P13.S088 | Calculation-group-driven formatting / measure switch |  |  |  | ● |  |  | L0 |

### Stage G — Performance & UX on dashboards

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S100 | Performance analyzer / recording (per-visual query + render time) |  |  |  | ● | ● |  | L0 |
| P13.S101 | Query reduction options (apply buttons, disable cross-highlight) |  |  |  | ● |  |  | L0 |
| P13.S102 | Loading indicators, cancel long query |  | ● | ● | ● | ● |  | L1† |
| P13.S103 | Keyboard navigation & screen reader |  |  |  | ● | ● |  | L1 |
| P13.S104 | Undo/redo on canvas, version history |  | ● | ● | ● | ● |  | L0 |
| P13.S105 | Dark/light mode |  |  |  | ● | ● |  | L1† |

### Stage H — Excel-style dashboards & KNIME data apps

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S120 | Slicers & timelines connected to multiple PivotTables (Report Connections) |  | ● |  |  |  |  | L2 |
| P13.S121 | Form controls (combo box, scroll bar, option buttons, check boxes) linked to cells |  | ● |  |  |  |  | L0 |
| P13.S122 | Camera tool / linked picture |  | ● |  |  |  |  | L0 |
| P13.S123 | KNIME Data App (component composite view with widgets: dropdown, slider, date, file upload, refresh button, text output, re-execution on change) |  |  | ● |  |  |  | L0 |
| P13.S124 | Widget nodes → flow variables → re-execute downstream |  |  | ● |  |  |  | L0 |

## P14 — Spreadsheet Grid Features


### Stage A — Cells, references & recalculation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S001 | A1 and R1C1 reference styles | ★ | ● |  |  |  |  | L0 |
| P14.S002 | Relative / absolute / mixed refs (`A1`, `$A$1`, `A$1`, `$A1`), F4 cycling | ★ | ● |  |  |  | ● | L0 |
| P14.S003 | Cross-sheet & cross-workbook references, 3-D refs (`Sheet1:Sheet3!A1`) | ★ | ● |  |  |  |  | L0 |
| P14.S004 | Named ranges (workbook/sheet scope), named constants, named formulas | ★ | ● |  |  |  |  | L0 |
| P14.S005 | Structured references to Tables (`tblOrders[@qty]`, `tblOrders[#Totals]`) | ★ | ● |  |  |  |  | L1† |
| P14.S006 | Dynamic array spill & `#` spill reference | ★ | ● |  |  |  | ● | L0 |
| P14.S007 | Automatic vs manual calc, F9, iterative calculation (circular refs with max iterations/change) | ★ | ● |  |  |  |  | L0 |
| P14.S008 | Volatile functions recalc rules (NOW, RAND, OFFSET, INDIRECT) |  | ● |  |  |  |  | L0 |
| P14.S009 | Multi-threaded calc / large-sheet perf (1M rows × 20 cols) |  | ● |  |  |  |  | L0 |
| P14.S010 | Precision as displayed / 15-digit precision limit |  | ● |  |  |  |  | L1* |
| P14.S011 | 1900 vs 1904 date system; 1900 leap-year bug (serial 60 = 1900-02-29) |  | ● |  |  |  |  | L1* |
| P14.S012 | Array formulas (legacy CSE) |  | ● |  |  |  |  | L0 |
| P14.S013 | External links / edit links / break links |  | ● |  |  |  |  | L0 |

### Stage B — Editing productivity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S020 | Autofill (series: numbers, dates by day/weekday/month/year, custom lists, growth trend) | ★ | ● |  |  |  | ● | L0 |
| P14.S021 | Flash Fill | ★ | ● |  |  |  |  | L0 |
| P14.S022 | Copy / paste special (values, formats, formulas, transpose, skip blanks, operations add/multiply, paste link, column widths) | ★ | ● |  |  |  | ● | L2* |
| P14.S023 | Find & replace (in formulas/values/comments, match case, whole cell, wildcards `* ? ~`, formats) | ★ | ● |  |  |  | ● | L1* |
| P14.S024 | Go To Special (blanks, constants, formulas, errors, visible cells only, row differences) | ★ | ● |  |  |  |  | L0 |
| P14.S025 | Insert/delete rows/cols/cells with shift, hide/unhide, group/outline (+/−) |  | ● |  |  |  | ● | L0 |
| P14.S026 | Freeze panes, split window, new window/arrange, zoom | ★ | ● |  |  |  | ● | L1† |
| P14.S027 | Text to Columns |  | ● |  |  |  |  | L2 |
| P14.S028 | Remove Duplicates (grid) |  | ● |  |  |  |  | L2 |
| P14.S029 | Sort (multi-level, by colour/icon, left-to-right, custom list) |  | ● |  |  |  |  | L2* |
| P14.S030 | AutoFilter (text/number/date filters, by colour, search, top 10, above average) | ★ | ● |  |  |  | ● | L2* |
| P14.S031 | Advanced Filter (criteria range, unique records only, copy to another location) |  | ● |  |  |  |  | L0 |
| P14.S032 | Subtotal (Data → Subtotal) with outline levels |  | ● |  |  |  |  | L1 |
| P14.S033 | Consolidate (by position / category across sheets) |  | ● |  |  |  |  | L0 |
| P14.S034 | Status bar aggregates (sum, average, count, min, max) on selection |  | ● |  |  |  | ● | L2 |
| P14.S035 | Quick Analysis (formatting, charts, totals, tables, sparklines) |  | ● |  |  |  |  | L0 |
| P14.S036 | Cell styles, number formats (custom `0.0,,"M"`, `[Red]`, conditional sections `[>1000]`), merge/center, wrap, orientation, borders |  | ● |  |  |  | ● | L2* |
| P14.S037 | Comments (threaded) & notes, @mentions |  | ● |  |  |  | ● | L0 |
| P14.S038 | Hyperlinks, images in cells (`IMAGE()`), checkboxes in cells |  | ● |  |  |  | ● | L0 |
| P14.S039 | Spell check, thesaurus, translate |  | ● |  |  |  |  | L0 |
| P14.S040 | Keyboard shortcuts parity (Ctrl+Arrow, Ctrl+Shift+L, Alt+=, Ctrl+T, F2, F4…) |  | ● |  |  |  |  | L1* |

### Stage C — Excel Tables

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S050 | Format as Table (Ctrl+T), table name, header row, banded rows | ★ | ● |  |  |  |  | L1† |
| P14.S051 | Calculated column auto-fill | ★ | ● |  |  |  |  | L1 |
| P14.S052 | Total row with per-column aggregate dropdown (uses SUBTOTAL) | ★ | ● |  |  |  |  | L1 |
| P14.S053 | Auto-expand on paste/typing |  | ● |  |  |  |  | L0 |
| P14.S054 | Table slicers |  | ● |  |  |  |  | L0 |
| P14.S055 | Convert to range / resize table |  | ● |  |  |  |  | L0 |

### Stage D — Data validation & protection

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S060 | Data validation types: any, whole number, decimal, list (static / range / dynamic spill), date, time, text length, custom formula | ★ | ● |  |  |  | ● | L1* |
| P14.S061 | Input message & error alert (stop/warning/information) |  | ● |  |  |  |  | L0 |
| P14.S062 | Circle invalid data |  | ● |  |  |  |  | L1† |
| P14.S063 | Dependent dropdowns (INDIRECT / FILTER) |  | ● |  |  |  |  | L0 |
| P14.S064 | Protect sheet (allow specific actions), lock/unlock cells, allow edit ranges, protect workbook structure, file encryption | ★ | ● |  |  |  | ● | L0 |
| P14.S065 | Hide formulas |  | ● |  |  |  |  | L0 |
| P14.S066 | Sensitivity labels |  | ● |  | ● |  |  | L0 |

### Stage E — Conditional formatting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S070 | Highlight cell rules (>, <, between, equal, text contains, date occurring, duplicate/unique) | ★ | ● |  |  |  | ● | L2* |
| P14.S071 | Top/bottom rules (top 10 items/%, above/below average) | ★ | ● |  |  |  |  | L2* |
| P14.S072 | Data bars (gradient/solid, negative axis), colour scales (2/3-colour), icon sets (thresholds by number/percent/percentile/formula) | ★ | ● |  |  |  | ● | L2* |
| P14.S073 | Formula-based rule (`=$K2="Cancelled"` → grey row) | ★ | ● |  |  |  | ● | L0 |
| P14.S074 | Rule manager: precedence, stop if true, applies-to ranges |  | ● |  |  |  |  | L0 |

### Stage F — PivotTables & PivotCharts

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S080 | Create PivotTable from range/table/data model/external | ★ | ● |  |  |  | ● | L1† |
| P14.S081 | Rows / Columns / Values / Filters areas; multiple value fields; Σ Values position | ★ | ● |  |  |  |  | L2 |
| P14.S082 | Value field settings: Sum/Count/Average/Max/Min/Product/Count Numbers/StdDev/Var, **Distinct Count** (data model only) | ★ | ● |  |  |  |  | L2* |
| P14.S083 | Show Values As (P08.S008) | ★ | ● |  |  |  |  | L2 |
| P14.S084 | Grouping: dates (years/quarters/months/days), numbers (start/end/by), manual selection groups | ★ | ● |  |  |  |  | L1* |
| P14.S085 | Calculated field & calculated item | ★ | ● |  |  |  |  | L2* |
| P14.S086 | Report layout (compact/outline/tabular), repeat item labels, blank rows, subtotals top/bottom/off, grand totals on/off |  | ● |  |  |  |  | L1* |
| P14.S087 | Sort & filter in pivot (label filter, value filter, top 10) |  | ● |  |  |  |  | L2 |
| P14.S088 | Drill-down (double-click value → new sheet with records) |  | ● |  |  |  |  | L1 |
| P14.S089 | Show report filter pages |  | ● |  |  |  |  | L0 |
| P14.S090 | Refresh, refresh on open, change data source, preserve formatting |  | ● |  |  |  |  | L1† |
| P14.S091 | GETPIVOTDATA auto-generation |  | ● |  |  |  |  | L0 |
| P14.S092 | PivotTable from Power Pivot model with measures (DAX), KPIs, hierarchies |  | ● |  | ● |  |  | L0 |
| P14.S093 | Convert pivot to CUBE formulas |  | ● |  |  |  |  | L0 |
| P14.S094 | Recommended PivotTables |  | ● |  |  |  |  | L0 |
| P14.S095 | Pivot styles |  | ● |  |  |  |  | L0 |

### Stage G — Collaboration & file behaviour

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S100 | Real-time co-authoring with presence |  | ● |  |  |  | ● | L0 |
| P14.S101 | Version history / restore |  | ● |  |  |  | ● | L1† |
| P14.S102 | Sheet views (personal filter/sort without affecting others) |  | ● |  |  |  |  | L0 |
| P14.S103 | Track changes / show changes |  | ● |  |  |  |  | L0 |
| P14.S104 | Inspect document, accessibility checker |  | ● |  |  |  |  | L0 |
| P14.S105 | Print setup (areas, titles, page breaks, headers/footers, fit to page) & PDF export |  | ● |  |  |  |  | L0 |
| P14.S106 | File formats: xlsx/xlsm/xlsb/xls/csv/ods/pdf/xps/html |  | ● |  |  |  |  | L0 |

## P15 — Workflow Orchestration & Automation


### Stage A — Visual DAG fundamentals

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S001 | Node/tool palette with search, favourites, recently used | ★ |  | ● |  | ● | ● | L1†* |
| P15.S002 | Drag-connect ports; typed ports (data table, model, flow variable, DB connection, image, PMML) with incompatible-port prevention | ★ |  | ● |  |  | ● | L2 |
| P15.S003 | Node states: not configured (red) / configured (yellow) / executed (green) / error / warning | ★ |  | ● |  | ● | ● | L2 |
| P15.S004 | Execute node / execute all / execute to here / cancel / reset | ★ |  | ● |  | ● | ● | L2 |
| P15.S005 | Inspect output at every port (data, spec, flow variables) | ★ |  | ● |  | ● | ● | L2 |
| P15.S006 | Node annotations, workflow annotations (colour boxes), node labels |  |  | ● |  | ● | ● | L1†* |
| P15.S007 | Auto-layout, alignment, grid snapping, minimap |  |  | ● |  |  | ● | L1† |
| P15.S008 | Copy/paste nodes between workflows (with config) |  |  | ● |  | ● | ● | L2 |
| P15.S009 | Node descriptions / help panel |  |  | ● |  |  | ● | L1† |
| P15.S010 | Streaming execution (row-wise between nodes) vs batch |  |  | ● |  |  | ● | L0 |
| P15.S011 | Parallel branch execution |  |  | ● |  |  | ● | L0 |
| P15.S012 | Caching per node (KNIME memory/disk, Alteryx Cache & Run) |  |  | ● |  |  | ● | L1* |

### Stage B — Reuse & modularity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S020 | Metanode (collapse sub-graph) | ★ |  | ● |  | ● | ● | L0 |
| P15.S021 | Component (encapsulated, configurable dialog, own view, versioned, shareable) | ★ | ● | ● | ● | ● | ● | L2 |
| P15.S022 | Linked/shared components with update notifications | ★ |  | ● |  |  |  | L0 |
| P15.S023 | Standard macro / batch macro / iterative macro / location optimizer macro |  |  |  |  |  | ● | L0 |
| P15.S024 | Call workflow (sub-workflow invocation, local or remote) |  |  | ● |  |  | ● | L2 |
| P15.S025 | Templates / starter workflows |  |  | ● |  | ● | ● | L2 |
| P15.S026 | Prep flows reused as steps in other flows |  |  |  |  | ● |  | L1† |

### Stage C — Flow variables & parameters

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S040 | Create flow variable (string/int/double/bool/date/path/credentials) | ★ | ● | ● | ● |  | ● | L2 |
| P15.S041 | Override any node setting with a variable | ★ |  | ● |  |  | ● | L2 |
| P15.S042 | Table row → variables; variables → table row | ★ |  | ● |  |  |  | L0 |
| P15.S043 | Variable expressions / string manipulation on variables |  |  | ● |  |  | ● | L0 |
| P15.S044 | Global (workflow) variables, environment-specific values (dev/test/prod) |  | ● | ● | ● |  | ● | L2 |
| P15.S045 | Credentials as variables (never shown in logs) |  |  | ● |  |  | ● | L1† |
| P15.S046 | Configuration nodes / widgets exposed as component dialog |  |  | ● |  |  |  | L0 |
| P15.S047 | Run-time prompts (analytic app inputs) |  |  | ● |  |  | ● | L1† |

### Stage D — Control flow

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S060 | Counting loop (N iterations) | ★ |  | ● |  |  | ● | L0 |
| P15.S061 | Chunk loop (process table in chunks of N rows) | ★ |  | ● |  |  |  | L0 |
| P15.S062 | Group loop (one iteration per group) | ★ |  | ● |  |  | ● | L1 |
| P15.S063 | Table-row-to-variable loop (one iteration per row of a control table) | ★ |  | ● |  |  | ● | L1 |
| P15.S064 | Column list loop |  |  | ● |  |  |  | L0 |
| P15.S065 | Recursive loop (output fed back as input; stop condition) |  |  | ● |  |  | ● | L0 |
| P15.S066 | Generic loop with variable condition (while) |  |  | ● |  |  |  | L0 |
| P15.S067 | Loop end collectors: concatenate, by column, variable, conditional |  |  | ● |  |  |  | L0 |
| P15.S068 | Parallel chunk loop |  |  | ● |  |  |  | L0 |
| P15.S069 | Parameter optimization loop / feature selection loop / cross-validation loop |  |  | ● |  |  |  | L1† |
| P15.S070 | IF switch / CASE switch (activate one branch) + End IF / End CASE | ★ |  | ● |  |  | ● | L2 |
| P15.S071 | Empty table switch |  |  | ● |  |  |  | L2 |
| P15.S072 | Inactive branch semantics (downstream of inactive branch skipped, not failed) |  |  | ● |  |  |  | L2 |
| P15.S073 | Wait / timer / file-exists trigger |  |  | ● |  |  | ● | L2* |

### Stage E — Error handling

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S080 | Try / Catch errors (with default fallback output and error message variables) | ★ |  | ● |  |  |  | L0 |
| P15.S081 | Breakpoint (stop when condition) |  |  | ● |  |  | ● | L0 |
| P15.S082 | Fail on DQ error severity |  |  | ● |  |  | ● | L2 |
| P15.S083 | Retry with backoff |  |  | ● | ● |  | ● | L2 |
| P15.S084 | Warnings vs errors, error log with node path |  | ● | ● | ● | ● |  | L2 |
| P15.S085 | Partial results & resume from failed node |  |  | ● |  | ● |  | L2 |

### Stage F — Scripting & extensibility

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S100 | Python script node (input tables → output tables, conda env management) | ★ | ● | ● | ● | ● | ● | L1† |
| P15.S101 | R script node |  | ● | ● | ● | ● | ● | L0 |
| P15.S102 | Java / JavaScript snippet |  |  | ● |  |  |  | L1† |
| P15.S103 | SQL executor over tables |  |  | ● |  |  | ● | L2 |
| P15.S104 | Command-line execution |  |  | ● |  |  | ● | L0 |
| P15.S105 | Custom node/tool SDK (Python-based nodes, Java, HTML GUI SDK) |  |  | ● |  |  | ● | L1† |
| P15.S106 | VBA macros, macro recorder, UDFs, events (Worksheet_Change) |  | ● |  |  |  |  | L0 |
| P15.S107 | Office Scripts (TypeScript) + Power Automate |  | ● |  |  |  |  | L0 |
| P15.S108 | Python in Excel (`=PY()`) |  | ● |  |  |  |  | L0 |
| P15.S109 | Apps Script |  |  |  |  |  | ● | L0 |
| P15.S110 | Tableau Extensions API / Hyper API / REST API / Metadata API |  |  |  |  | ● |  | L0 |
| P15.S111 | Power BI REST API / XMLA endpoint / Semantic Link (sempy) |  |  |  | ● |  |  | L0 |

### Stage G — Scheduling & deployment of workflows

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S120 | Schedule (cron-like, timezone, calendar, business days) | ★ |  | ● | ● | ● | ● | L2* |
| P15.S121 | Event triggers (file arrival, upstream success, webhook, API call) | ★ |  | ● | ● |  | ● | L2* |
| P15.S122 | Dependency chains between flows/jobs |  |  |  | ● | ● |  | L1† |
| P15.S123 | Run history, logs, duration, row counts per run |  | ● | ● | ● | ● |  | L2 |
| P15.S124 | Execution environments (local, server, cloud, Spark/Databricks) |  |  | ● |  | ● | ● | L0 |
| P15.S125 | Run-as / service accounts / secrets |  | ● | ● | ● | ● |  | L0 |
| P15.S126 | Notifications on success/failure (email, Teams, Slack, webhook) |  | ● | ● | ● | ● |  | L2 |
| P15.S127 | Workflow as REST service (sync/async jobs) |  |  | ● |  |  | ● | L0 |
| P15.S128 | Batch execution from CLI / headless |  |  | ● |  | ● | ● | L0 |
| P15.S129 | Concurrency limits & queues |  |  | ● |  |  | ● | L1 |
| P15.S130 | Workflow versioning, compare/diff two versions |  |  | ● |  |  | ● | L2 |
| P15.S131 | Data pipelines/ETL orchestration (copy activity, notebooks, dataflow Gen2) |  |  |  | ● |  |  | L1† |

## P16 — Output, Publishing, Sharing & Embedding


### Stage A — Data writers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S001 | CSV writer | ★ | ● | ● | ● | ● |  | L2* |
| P16.S002 | Excel writer | ★ |  | ● | ● | ● | ● | L0 |
| P16.S003 | Excel cell-level writer / formatting (KNIME Excel Cell Formatter, Alteryx Render) |  |  | ● |  |  | ● | L0 |
| P16.S004 | Parquet / Avro / ORC / JSON / NDJSON / XML / Arrow writers | ★ |  | ● |  | ● | ● | L2* |
| P16.S005 | Database writer | ★ |  | ● |  | ● | ● | L2 |
| P16.S006 | Bulk loaders (Snowflake COPY, BigQuery load, Redshift COPY) |  |  | ● |  |  | ● | L0 |
| P16.S007 | Hyper extract writer / publish data source |  |  | ● |  | ● | ● | L0 |
| P16.S008 | Push to Power BI dataset / OneLake / Lakehouse tables |  |  | ● | ● |  | ● | L0 |
| P16.S009 | Cloud storage writers (S3, ADLS, GCS, SharePoint) |  |  | ● | ● |  | ● | L0 |
| P16.S010 | Write-back from report (users edit values in a dashboard → DB) |  |  |  | ● | ● |  | L0 |
| P16.S011 | Model writers (PMML/ONNX/pickle) |  |  | ● |  |  | ● | L0 |
| P16.S012 | Image / chart file writer (PNG/SVG/PDF) |  |  | ● |  |  | ● | L1† |
| P16.S013 | Email with attachments |  |  | ● | ● |  | ● | L0 |
| P16.S014 | Dynamic output file names from field values (one file per region) |  |  | ● |  | ● | ● | L0 |
| P16.S015 | Write SCD2 / incremental append with watermark |  |  | ● | ● |  | ● | L2* |

### Stage B — Reports & document generation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S030 | Export dashboard to PDF (current view / all pages / with filters applied / hidden pages excluded) | ★ | ● |  | ● | ● |  | L1†* |
| P16.S031 | Export to PowerPoint (live/linked or static image per page) | ★ |  |  | ● | ● |  | L0 |
| P16.S032 | Export to image (PNG) / crosstab to Excel / data to CSV | ★ |  |  | ● | ● |  | L0 |
| P16.S033 | Export underlying / summarized data from visual with limits (150k / 30k rows) | ★ |  |  | ● | ● |  | L0 |
| P16.S034 | Paginated (pixel-perfect) reports: header/footer, page numbers, groups with page breaks, parameters, subreports, Report Builder |  |  | ● | ● |  | ● | L0 |
| P16.S035 | Print layout / print to PDF of workbook |  | ● |  |  | ● |  | L0 |
| P16.S036 | Word/PowerPoint generation from templates with placeholders |  |  | ● |  |  | ● | L0 |
| P16.S037 | Analyze in Excel (connect pivot to published model) |  |  |  | ● |  |  | L0 |
| P16.S038 | Live PowerPoint embed (live interactive report in slides) |  |  |  | ● |  |  | L0 |

### Stage C — Publishing & content management

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S050 | Publish report/workbook to server/cloud workspace/project | ★ |  | ● | ● | ● | ● | L2 |
| P16.S051 | Workspaces / projects / folders with roles (Admin, Member, Contributor, Viewer; Creator/Explorer/Viewer) | ★ |  |  | ● | ● |  | L0 |
| P16.S052 | Apps / audiences (package content for consumers) | ★ |  |  | ● | ● |  | L0 |
| P16.S053 | Embed credentials vs prompt user |  |  |  | ● | ● |  | L0 |
| P16.S054 | Scheduled data refresh for published content | ★ |  | ● | ● | ● | ● | L2 |
| P16.S055 | Deployment pipelines (Dev → Test → Prod) with rules (swap data source per stage) & compare |  |  | ● | ● | ● |  | L1* |
| P16.S056 | Content endorsement (promoted, certified) |  |  |  | ● | ● |  | L0 |
| P16.S057 | Favourites, recents, search, collections, tags |  |  |  | ● | ● |  | L1* |
| P16.S058 | Usage metrics per report (views, viewers, load time) |  |  |  | ● | ● |  | L0 |
| P16.S059 | Templates / template apps |  |  |  | ● | ● |  | L1† |
| P16.S060 | Shared dashboards (pinned tiles from multiple reports, Q&A tile) |  |  |  | ● |  |  | L0 |
| P16.S061 | Metrics / scorecards / goals with check-ins and status rules |  |  |  | ● | ● |  | L0 |
| P16.S062 | Mobile apps (offline, annotate & share, push notifications) |  |  |  | ● | ● |  | L0 |
| P16.S063 | Teams/Slack/SharePoint integration (tabs, link unfurl, share chart in chat) |  |  |  | ● | ● |  | L0 |

### Stage D — Distribution

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S080 | Share link (people in org / specific people / anyone with link) with permission options (reshare, build) | ★ | ● |  | ● | ● | ● | L0 |
| P16.S081 | Subscriptions (email snapshot on schedule or after refresh; with current filters; attachment PDF/PPT/PNG; to others) | ★ |  |  | ● | ● |  | L0 |
| P16.S082 | Data-driven alerts (threshold on KPI/card/gauge; frequency) | ★ |  |  | ● | ● |  | L1 |
| P16.S083 | Dynamic per-recipient subscriptions (filters by recipient field) |  |  |  | ● | ● |  | L0 |
| P16.S084 | Burst distribution (one report per region via loop) |  |  | ● | ● |  | ● | L0 |
| P16.S085 | Comments with @mentions on reports |  |  |  | ● | ● |  | L0 |
| P16.S086 | Publish to web (public, anonymous) with admin control |  |  |  | ● | ● |  | L0 |

### Stage E — Embedding & APIs

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S100 | Secure embed in internal portal (SSO, iframe) | ★ |  |  | ● | ● |  | L1† |
| P16.S101 | App-owns-data / embed for customers with token generation and RLS identity | ★ |  |  | ● | ● |  | L0 |
| P16.S102 | JavaScript embedding API: set filters, listen to events (selection, page change), export, bookmarks |  |  |  | ● | ● |  | L0 |
| P16.S103 | Web components / React components for embedding |  |  |  | ● | ● |  | L0 |
| P16.S104 | REST APIs for content management, refresh trigger, export-to-file, user management |  |  | ● | ● | ● | ● | L0 |
| P16.S105 | Query API over semantic model (XMLA / DAX execute queries / VizQL Data Service / Looker API / semantic layer SQL) |  |  |  | ● | ● | ● | L0 |
| P16.S106 | Workflow as REST endpoint with JSON input/output |  |  | ● |  |  | ● | L0 |
| P16.S107 | Webhooks on events (refresh complete, content published) |  |  |  | ● | ● |  | L0 |
| P16.S108 | White-labelling / custom theming of embedded experience |  |  |  | ● | ● |  | L0 |

## P17 — Governance, Security & Collaboration


### Stage A — Authentication & identity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S001 | SSO (SAML, OIDC, Entra ID/Azure AD, Okta) | ★ |  | ● | ● | ● | ● | L0 |
| P17.S002 | Users, groups, group sync (SCIM / AD) | ★ | ● | ● | ● | ● |  | L0 |
| P17.S003 | Service principals / bot accounts / personal access tokens |  |  | ● | ● | ● |  | L0 |
| P17.S004 | MFA, conditional access, IP allow-lists |  |  |  | ● | ● |  | L1* |
| P17.S005 | Guest / external users (B2B) |  |  |  | ● | ● |  | L0 |
| P17.S006 | Multi-tenancy / sites |  |  |  | ● | ● |  | L0 |

### Stage B — Authorization: content permissions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S020 | Role-based workspace/project permissions | ★ |  | ● | ● | ● | ● | L0 |
| P17.S021 | Item-level permissions (view, edit, share, download, web edit, build/reuse model) | ★ |  |  | ● | ● |  | L0 |
| P17.S022 | Permission inheritance & locked project permissions |  |  |  |  | ● |  | L0 |
| P17.S023 | Effective-permission viewer ("who can see this and why") |  |  |  | ● | ● |  | L0 |
| P17.S024 | Download/export restrictions per item |  |  |  | ● | ● |  | L0 |

### Stage C — Data security

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S040 | Static RLS role | ★ | ● |  | ● | ● | ● | L2 |
| P17.S041 | Dynamic RLS via security table + `USERPRINCIPALNAME()` / `USERNAME()` / `ISMEMBEROF()` | ★ |  |  | ● | ● | ● | L2 |
| P17.S042 | RLS on orphan facts | ★ |  |  |  |  |  | L2 |
| P17.S043 | Hierarchical RLS (manager sees reports' data via PATHCONTAINS) |  |  |  | ● |  |  | L2 |
| P17.S044 | "View as role" / "View as user" testing |  |  |  | ● | ● |  | L1 |
| P17.S045 | Object-level security (hide table/column) |  |  |  | ● | ● |  | L2 |
| P17.S046 | Column masking / dynamic data masking |  |  |  | ● |  | ● | L1* |
| P17.S047 | Data policies on virtual connections |  |  |  |  | ● |  | L0 |
| P17.S048 | RLS in DirectQuery passed to source (single sign-on to DB) |  |  |  | ● | ● |  | L0 |
| P17.S049 | Sensitivity labels (MIP) inherited down to exports |  | ● |  | ● |  |  | L0 |
| P17.S050 | Encryption at rest / BYOK, data residency |  |  |  | ● | ● |  | L1† |
| P17.S051 | PII detection & classification of columns |  |  | ● | ● |  | ● | L1* |

### Stage D — Lineage, catalog & metadata

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S060 | End-to-end lineage graph (source → dataflow → model → report → dashboard → app) | ★ |  | ● | ● | ● |  | L2 |
| P17.S061 | Column-level lineage & impact analysis ("what breaks if I drop `discount`?") | ★ |  |  | ● | ● |  | L2* |
| P17.S062 | Data catalog: search, descriptions, owners, tags, glossary terms |  |  | ● | ● | ● |  | L1† |
| P17.S063 | Data quality warnings on assets (stale, deprecated, sensitive, under maintenance) |  |  |  |  | ● |  | L0 |
| P17.S064 | Certification / endorsement workflow |  |  |  | ● | ● |  | L0 |
| P17.S065 | Freshness metadata ("data as of …") shown on report |  |  |  | ● | ● |  | L1† |
| P17.S066 | Metadata API / scanner API |  |  |  | ● | ● |  | L0 |

### Stage E — Audit & compliance

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S080 | Activity / audit log (view, export, share, edit, refresh, permission change) | ★ |  | ● | ● | ● |  | L0 |
| P17.S081 | Admin portal: tenant settings, feature switches, capacity management |  |  |  | ● | ● |  | L0 |
| P17.S082 | Usage analytics / adoption dashboards |  |  |  | ● | ● |  | L0 |
| P17.S083 | Data retention & deletion (GDPR right to erasure) |  | ● | ● | ● | ● |  | L0 |
| P17.S084 | Workflow run provenance (input hashes, versions, parameters per run) |  |  | ● |  |  | ● | L2 |

### Stage F — Versioning & change management

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S100 | Version history with restore | ★ | ● | ● | ● | ● | ● | L2 |
| P17.S101 | Git integration (text-based project formats) | ★ |  | ● | ● | ● | ● | L1 |
| P17.S102 | Branching / merge for semantic models & reports |  |  |  | ● |  | ● | L0 |
| P17.S103 | Compare two versions of a workflow / report |  |  | ● |  | ● |  | L1† |
| P17.S104 | Promotion with approval gates |  |  | ● | ● |  | ● | L0 |
| P17.S105 | Developer mode / sandbox |  |  |  | ● |  | ● | L0 |
| P17.S106 | Automated tests on models (BPA rules, DAX unit tests, data tests) |  |  |  | ● |  | ● | L1† |

### Stage G — Collaboration

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S120 | Comments on reports/visuals with @mentions and threads | ★ | ● |  | ● | ● | ● | L0 |
| P17.S121 | Real-time co-authoring | ★ | ● |  | ● |  | ● | L0 |
| P17.S122 | Annotations on charts saved per user/shared |  |  |  | ● | ● |  | L1† |
| P17.S123 | Workflow sharing via hub / gallery, with ratings and descriptions |  |  | ● |  |  | ● | L0 |
| P17.S124 | Request access flow |  |  |  | ● | ● |  | L0 |
| P17.S125 | Notifications center |  |  |  | ● | ● |  | L0 |
| P17.S126 | Presence indicators |  | ● |  |  |  | ● | L0 |

## P18 — Performance & Scale


### Stage B — Engine features

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S001 | In-memory columnar compressed storage (dictionary/RLE encoding) | ★ |  |  | ● | ● | ● | L2 |
| P18.S002 | Extracts / imported snapshots vs live/DirectQuery mode toggle | ★ |  |  | ● | ● |  | L1 |
| P18.S003 | Query folding / pushdown of transformations to source | ★ | ● | ● | ● | ● | ● | L2* |
| P18.S004 | Incremental refresh (range parameters, refresh last N days, archive N years, detect data changes) | ★ |  | ● | ● | ● | ● | L2 |
| P18.S005 | Partitions (manual, by date) & partial refresh |  |  |  | ● | ● |  | L2 |
| P18.S006 | Aggregation tables (user-defined & automatic) with transparent query redirection | ★ |  |  | ● | ● | ● | L0 |
| P18.S007 | Materialized views / derived tables / PDTs |  |  |  | ● |  | ● | L1† |
| P18.S008 | Result caching (query cache, visual cache), cache invalidation on refresh | ★ |  |  | ● | ● | ● | L0 |
| P18.S009 | Dual storage mode / hybrid tables |  |  |  | ● |  |  | L0 |
| P18.S010 | Direct Lake (read Delta/Parquet directly) |  |  |  | ● |  |  | L0 |
| P18.S011 | Large dataset storage format / scale-out read replicas |  |  |  | ● |  |  | L0 |
| P18.S012 | Parallel / multi-threaded execution of workflow nodes |  |  | ● |  |  | ● | L0 |
| P18.S013 | Spark / Databricks pushdown for workflows |  |  | ● |  |  | ● | L0 |
| P18.S014 | Streaming / chunked processing for data larger than memory |  |  | ● |  |  | ● | L1† |
| P18.S015 | Sampling mode while designing, full run on execute |  |  | ● |  | ● | ● | L1† |
| P18.S016 | Column pruning & predicate pushdown on Parquet/DB |  | ● | ● | ● | ● |  | L1 |
| P18.S017 | Data reduction: remove unused columns, reduce cardinality (split datetime), integer keys |  |  |  | ● | ● |  | L1 |
| P18.S018 | Hide unused fields before extract |  |  |  |  | ● |  | L0 |
| P18.S019 | Query reduction & batching of visual queries |  |  |  | ● | ● |  | L0 |
| P18.S020 | Capacity/back-end autoscale |  |  |  | ● | ● |  | L0 |

### Stage C — Diagnostics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S040 | Performance analyzer (per visual: DAX query, visual display, other) | ★ |  |  | ● |  |  | L0 |
| P18.S041 | Performance recording (Tableau): query, layout, render events timeline | ★ |  |  |  | ● |  | L0 |
| P18.S042 | Query diagnostics (Power Query step timings, folding info) |  | ● |  | ● |  |  | L1† |
| P18.S043 | Model size analyzer (VertiPaq Analyzer: per-column size, cardinality, encoding) |  |  |  | ● |  |  | L0 |
| P18.S044 | Workflow node timing / profiling |  |  | ● |  |  | ● | L1† |
| P18.S045 | Execution plan view for in-DB / DirectQuery SQL |  |  | ● | ● |  | ● | L0 |
| P18.S046 | Workbook optimizer (best-practice advisor) |  |  |  | ● | ● |  | L1† |
| P18.S047 | Refresh history with durations & failures |  |  | ● | ● | ● |  | L1† |

### Stage D — Scale correctness tests (results must equal Mini semantics)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S060 | Distinct count exactness at 1M customers |  | ● | ● | ● | ● |  | L2 |
| P18.S061 | Floating-point stable summation (Kahan / decimal) of 5M sales |  | ● | ● | ● | ● |  | L2 |
| P18.S062 | Sort stability on ties at scale |  | ● | ● | ● | ● |  | L2 |
| P18.S063 | Median/percentile at scale |  | ● | ● | ● | ● |  | L2 |
| P18.S064 | Chunked vs unchunked execution equivalence |  | ● | ● | ● | ● |  | L2 |
| P18.S065 | Extract vs live result equivalence |  | ● | ● | ● | ● |  | L1 |
| P18.S066 | Incremental vs full refresh equivalence |  | ● | ● | ● | ● |  | L1† |
| P18.S067 | Memory ceiling: graceful spill / error message, not crash |  | ● | ● | ● | ● |  | L1† |

## P19 — AI-Assisted Analytics


### Stage A — Natural-language query

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S001 | NL question → visual | ★ | ● |  | ● | ● | ● | L0 |
| P19.S002 | Synonyms & linguistic schema | ★ |  |  | ● |  |  | L0 |
| P19.S003 | Suggested questions |  |  |  | ● | ● |  | L0 |
| P19.S004 | Time understanding |  | ● | ● | ● | ● |  | L0 |
| P19.S005 | Superlatives / top-N |  | ● | ● | ● | ● |  | L0 |
| P19.S006 | Comparisons |  | ● | ● | ● | ● |  | L0 |
| P19.S007 | Teach Q&A (define unknown terms) |  |  |  | ● |  |  | L0 |
| P19.S008 | Show generated query (DAX/SQL/VizQL) |  | ● | ● | ● | ● |  | L0 |
| P19.S009 | NL → calculation / measure authoring |  | ● | ● | ● | ● |  | L1† |
| P19.S010 | NL → data-prep steps |  |  | ● | ● | ● | ● | L1† |
| P19.S011 | NL → whole report page |  |  |  | ● | ● |  | L0 |

### Stage B — Automated insights

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S020 | Explain a data point (why is this value high/low?) | ★ |  |  | ● | ● |  | L1* |
| P19.S021 | Key influencers (what drives a metric up/down; segments) | ★ |  |  | ● |  |  | L1† |
| P19.S022 | Decomposition tree with AI splits ("high value", "low value") | ★ |  |  | ● |  |  | L0 |
| P19.S023 | Anomaly detection on time series with explanations | ★ |  | ● | ● | ● |  | L0 |
| P19.S024 | Smart narrative / auto-generated text summary that updates with filters |  | ● |  | ● | ● |  | L2 |
| P19.S025 | Quick insights / Ideas (scan dataset for outliers, correlations, trends, majority) |  | ● |  | ● |  |  | L1* |
| P19.S026 | Metric digests / proactive insights pushed to users |  |  |  | ● | ● |  | L0 |
| P19.S027 | Forecast explanation in natural language |  |  |  | ● | ● |  | L0 |
| P19.S028 | Clustering / segmentation suggestions |  |  |  | ● | ● |  | L1† |

### Stage C — Generative assistance in authoring

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S040 | Explain this formula / DAX / M / workflow |  | ● | ● | ● |  | ● | L0 |
| P19.S041 | Fix formula error suggestions |  | ● |  | ● |  |  | L0 |
| P19.S042 | Generate descriptions for measures/columns (model documentation) |  |  |  | ● | ● |  | L0 |
| P19.S043 | Suggest synonyms for Q&A |  |  |  | ● |  |  | L0 |
| P19.S044 | Generate code in script nodes (Python/R) |  |  | ● | ● |  | ● | L1† |
| P19.S045 | Generate chart from description / restyle |  | ● |  | ● | ● |  | L0 |
| P19.S046 | AI functions in formulas (`COPILOT()` in Excel, `AI.*` in Fabric, LLM prompt node in KNIME) over table rows |  | ● | ● | ● |  | ● | L1* |
| P19.S047 | Chat with your data (multi-turn, remembers context) |  |  | ● | ● | ● | ● | L1† |

### Stage D — AI governance

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S060 | AI respects RLS/OLS | ★ | ● | ● | ● | ● |  | L0 |
| P19.S061 | Admin on/off switches per tenant/workspace |  |  |  | ● | ● |  | L0 |
| P19.S062 | Data never leaves boundary / model choice (bring-your-own model) |  |  | ● |  |  | ● | L1† |
| P19.S063 | Prompt/response audit logging |  | ● | ● | ● | ● |  | L1† |
| P19.S064 | Citation of numbers back to visuals/queries |  | ● | ● | ● | ● |  | L0 |
| P19.S065 | Hallucination test set |  |  |  |  |  |  | L0 |
