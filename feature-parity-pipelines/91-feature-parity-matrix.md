# 91 — Feature Parity Matrix

Auto-generated from every step table in `P01`–`P20` (re-generate if you add steps). Each row is one testable feature/step.

**Columns:** `XL` = Excel (grid + Power Query + Power Pivot) · `KN` = KNIME · `PBI` = Power BI (incl. Power Query, DAX/Analysis Services, Fabric) · `TB` = Tableau (Desktop, Prep, Server/Cloud) · `OT` = other incumbents only (Alteryx, Qlik, Looker, Google Sheets, SQL/dbt). `all` in a step's tool column counts for XL, KN, PBI and TB.

**Status** legend (fill in as you implement): `L0` missing · `L1` workaround · `L2` parity · `L3` parity + UX · `L4` better (see `00-conventions.md` §3). ★ = must reach L3.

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
| Excel | 524 | | | / 200 |
| KNIME | 631 | | | / 186 |
| Power BI | 653 | | | / 220 |
| Tableau | 600 | | | / 224 |


## P01 — Ingestion & Connectivity


### Stage A — Flat files

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S001 | CSV import | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S002 | Delimiter detection & override |  | ● | ● | ● | ● |  | ☐ |
| P01.S003 | Quote char & escape |  | ● | ● | ● | ● | ● | ☐ |
| P01.S004 | Embedded newlines in quoted field |  | ● | ● | ● |  |  | ☐ |
| P01.S005 | Encoding detection | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S006 | Locale / culture for parsing | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S007 | Header row handling |  | ● | ● | ● | ● |  | ☐ |
| P01.S008 | Skip rows top / bottom |  | ● | ● | ● | ● | ● | ☐ |
| P01.S009 | Comment lines |  |  | ● |  |  | ● | ☐ |
| P01.S010 | Column type inference |  | ● | ● | ● | ● |  | ☐ |
| P01.S011 | Leading-zero preservation |  | ● | ● | ● | ● |  | ☐ |
| P01.S012 | Column selection at import |  |  | ● |  | ● | ● | ☐ |
| P01.S013 | Row limit / sampling at import |  |  | ● |  | ● | ● | ☐ |
| P01.S014 | Fixed-width import |  | ● | ● | ● |  | ● | ☐ |
| P01.S015 | Ragged lines |  | ● | ● | ● |  |  | ☐ |
| P01.S016 | Excel Text Import Wizard |  | ● |  |  |  |  | ☐ |
| P01.S017 | Compressed archives |  |  | ● |  | ● | ● | ☐ |
| P01.S018 | Text / log file line reader |  | ● | ● | ● |  |  | ☐ |

### Stage B — Spreadsheet sources

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S020 | Excel workbook connector | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S021 | Object navigator |  | ● | ● | ● | ● |  | ☐ |
| P01.S022 | Cell range import |  |  | ● |  | ● | ● | ☐ |
| P01.S023 | Merged-cell header handling |  |  | ● |  | ● |  | ☐ |
| P01.S024 | Formulas vs cached values |  |  | ● |  |  |  | ☐ |
| P01.S025 | Read cell comments / hyperlinks / formatting |  |  | ● |  |  |  | ☐ |
| P01.S026 | Data Interpreter |  |  |  |  | ● |  | ☐ |
| P01.S027 | Multi-sheet union on import |  | ● |  | ● | ● | ● | ☐ |
| P01.S028 | Password-protected workbook |  |  | ● |  |  | ● | ☐ |
| P01.S029 | Google Sheets connector |  |  | ● | ● | ● | ● | ☐ |
| P01.S030 | Excel "Get Data from Table/Range" |  | ● |  | ● |  |  | ☐ |

### Stage C — Folders, multiple files, schema drift

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S040 | Folder connector / combine files | ★ | ● | ● | ● | ● | ● | ☐ |
| P01.S041 | Sample-file transform applied to all |  | ● |  | ● |  |  | ☐ |
| P01.S042 | Wildcard union |  |  |  |  | ● |  | ☐ |
| P01.S043 | Source filename / path / modified-date column |  | ● | ● | ● | ● |  | ☐ |
| P01.S044 | Schema drift | ★ | ● | ● | ● | ● | ● | ☐ |
| P01.S045 | Missing partition detection |  |  | ● |  |  | ● | ☐ |
| P01.S046 | Loop-over-files ingestion |  |  | ● |  |  |  | ☐ |
| P01.S047 | SharePoint / OneDrive folder |  | ● |  | ● |  |  | ☐ |
| P01.S048 | Cloud object storage |  |  | ● | ● | ● | ● | ☐ |

### Stage D — Semi-structured

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S060 | JSON import | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S061 | Expand record (object) |  | ● | ● | ● | ● |  | ☐ |
| P01.S062 | Expand list (array) to rows |  | ● | ● | ● | ● |  | ☐ |
| P01.S063 | Expand list to columns |  | ● | ● | ● |  |  | ☐ |
| P01.S064 | JSONPath extraction |  |  | ● |  |  | ● | ☐ |
| P01.S065 | NDJSON |  | ● | ● | ● | ● |  | ☐ |
| P01.S066 | Malformed JSON handling |  | ● | ● | ● |  |  | ☐ |
| P01.S067 | XML import |  | ● | ● | ● | ● | ● | ☐ |
| P01.S068 | XPath queries |  |  | ● |  |  |  | ☐ |
| P01.S069 | Parse JSON/XML stored in a text column |  | ● | ● | ● | ● |  | ☐ |
| P01.S070 | Statistical formats |  |  | ● |  | ● | ● | ☐ |
| P01.S071 | Columnar formats |  |  | ● | ● | ● | ● | ☐ |
| P01.S072 | Hyper / TDE extract read |  |  |  |  | ● |  | ☐ |
| P01.S073 | PBIX / dataset (semantic model) as source |  | ● |  | ● |  |  | ☐ |

### Stage E — Databases & warehouses

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S080 | Relational DB connectors | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S081 | Cloud warehouses | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S082 | Generic ODBC / JDBC |  | ● | ● | ● | ● |  | ☐ |
| P01.S083 | Navigator: schema → table → preview |  | ● | ● | ● | ● |  | ☐ |
| P01.S084 | Native/custom SQL | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S085 | Stored procedures & table-valued functions |  |  | ● | ● | ● | ● | ☐ |
| P01.S086 | Connection mode |  |  |  | ● | ● |  | ☐ |
| P01.S087 | DB-side processing nodes |  |  | ● |  |  | ● | ☐ |
| P01.S088 | Query folding indicator |  | ● |  | ● |  |  | ☐ |
| P01.S089 | Auth methods |  | ● | ● | ● | ● |  | ☐ |
| P01.S090 | SSL / SSH tunnel / proxy / gateway |  | ● | ● | ● | ● |  | ☐ |
| P01.S091 | NoSQL |  |  | ● | ● | ● | ● | ☐ |
| P01.S092 | Big-data engines |  |  | ● |  |  | ● | ☐ |
| P01.S093 | OLAP cubes / MDX |  | ● |  | ● | ● |  | ☐ |

### Stage F — Web, APIs, SaaS

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S100 | Web page tables |  | ● | ● | ● |  |  | ☐ |
| P01.S101 | REST API connector | ★ | ● | ● | ● | ● | ● | ☐ |
| P01.S102 | Pagination | ★ | ● | ● | ● |  | ● | ☐ |
| P01.S103 | Rate limiting & retry |  |  | ● |  |  | ● | ☐ |
| P01.S104 | GraphQL |  |  | ● |  |  |  | ☐ |
| P01.S105 | OData feed |  | ● | ● | ● | ● |  | ☐ |
| P01.S106 | SaaS connectors |  | ● | ● | ● | ● |  | ☐ |
| P01.S107 | Web Data Connector / custom connector SDK |  |  |  | ● | ● |  | ☐ |
| P01.S108 | Email / IMAP / attachment ingestion |  |  | ● |  |  | ● | ☐ |
| P01.S109 | FTP / SFTP / HTTP file |  | ● | ● | ● |  | ● | ☐ |
| P01.S110 | Excel "Data Types" (stocks, geography) |  | ● |  |  |  |  | ☐ |

### Stage G — Manual, generated and in-tool data

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S120 | Enter Data / manual table | ★ | ● | ● | ● |  | ● | ☐ |
| P01.S121 | Paste from clipboard with type detect |  | ● |  | ● | ● |  | ☐ |
| P01.S122 | Generate sequence / date list |  | ● | ● | ● |  | ● | ☐ |
| P01.S123 | Random data generator |  |  | ● |  |  | ● | ☐ |
| P01.S124 | Blank / empty table with schema |  | ● | ● | ● |  |  | ☐ |
| P01.S125 | Table from parameter/list |  | ● | ● | ● |  |  | ☐ |

### Stage H — Streaming & real-time

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S130 | Streaming source |  |  | ● | ● |  | ● | ☐ |
| P01.S131 | Push dataset / push API |  |  |  | ● |  |  | ☐ |
| P01.S132 | Windowed aggregation on stream |  |  | ● | ● |  |  | ☐ |
| P01.S133 | Auto page refresh / change detection |  |  |  | ● | ● |  | ☐ |

### Stage I — Connection management (cross-cutting)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P01.S140 | Saved/shared connections & credentials | ★ | ● | ● | ● | ● |  | ☐ |
| P01.S141 | Parameterized source |  | ● | ● | ● | ● |  | ☐ |
| P01.S142 | Data source change / repoint |  | ● | ● | ● | ● |  | ☐ |
| P01.S143 | Refresh: manual, on open, scheduled, incremental |  | ● | ● | ● | ● |  | ☐ |
| P01.S144 | Data source certification & description |  |  |  | ● | ● |  | ☐ |
| P01.S145 | Multiple connections in one source (cross-DB join) |  |  | ● |  | ● | ● | ☐ |
| P01.S146 | Import metadata only (schema discovery) |  | ● | ● | ● |  |  | ☐ |
| P01.S147 | Source-level filter pushdown |  | ● | ● | ● | ● |  | ☐ |

## P02 — Profiling & Data Quality


### Stage A — Column profiling (per column, per table)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S001 | Column quality bar | ★ | ● |  | ● | ● |  | ☐ |
| P02.S002 | Column distribution histogram | ★ | ● |  | ● | ● | ● | ☐ |
| P02.S003 | Column profile statistics | ★ | ● | ● | ● |  | ● | ☐ |
| P02.S004 | Profile on first 1000 rows vs entire dataset |  | ● |  | ● |  |  | ☐ |
| P02.S005 | Value distribution (top-N value frequencies) |  | ● | ● | ● | ● |  | ☐ |
| P02.S006 | Length distribution for text |  |  |  |  | ● | ● | ☐ |
| P02.S007 | Data type inference report |  |  | ● |  |  | ● | ☐ |
| P02.S008 | Pattern / format detection |  |  |  |  | ● | ● | ☐ |
| P02.S009 | Numeric distribution shape |  |  | ● |  |  | ● | ☐ |
| P02.S010 | Date column profile |  |  | ● |  | ● |  | ☐ |
| P02.S011 | Cardinality & key candidate detection |  |  | ● |  |  | ● | ☐ |
| P02.S012 | Functional dependency detection |  |  | ● |  |  | ● | ☐ |
| P02.S013 | Correlation matrix |  | ● | ● |  |  | ● | ☐ |
| P02.S014 | Cross-table referential integrity check |  |  | ● |  |  | ● | ☐ |
| P02.S015 | Missing-value pattern matrix |  |  | ● |  |  | ● | ☐ |
| P02.S016 | Data Explorer interactive view |  |  | ● |  |  |  | ☐ |
| P02.S017 | Summary statistics of whole table |  | ● | ● |  |  | ● | ☐ |
| P02.S018 | Profile drill: click a bar → filter preview |  | ● |  | ● | ● |  | ☐ |
| P02.S019 | Profile export |  |  | ● |  |  | ● | ☐ |

### Stage B — Quality rules (declarative)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S030 | Not null | ★ |  | ● |  |  | ● | ☐ |
| P02.S031 | Unique key | ★ |  | ● |  |  | ● | ☐ |
| P02.S032 | Duplicate rows | ★ |  | ● |  |  | ● | ☐ |
| P02.S033 | Range |  |  | ● |  |  | ● | ☐ |
| P02.S034 | Set membership |  |  | ● |  |  | ● | ☐ |
| P02.S035 | Regex |  |  | ● |  |  | ● | ☐ |
| P02.S036 | Cross-column |  |  | ● |  |  | ● | ☐ |
| P02.S037 | Conditional null |  |  | ● |  |  | ● | ☐ |
| P02.S038 | Referential |  |  | ● |  |  | ● | ☐ |
| P02.S039 | Business rule |  |  | ● |  |  | ● | ☐ |
| P02.S040 | Business rule |  |  | ● |  |  | ● | ☐ |
| P02.S041 | Aggregate rule |  |  | ● |  |  | ● | ☐ |
| P02.S042 | Freshness |  |  | ● |  |  | ● | ☐ |
| P02.S043 | Volume |  |  | ● |  |  | ● | ☐ |
| P02.S044 | Schema contract |  |  | ● |  |  | ● | ☐ |
| P02.S045 | Distribution drift |  |  | ● |  |  | ● | ☐ |
| P02.S046 | Rule Engine (ordered if-then rules) |  |  | ● |  |  |  | ☐ |
| P02.S047 | Rule-based row filter / splitter |  |  | ● |  |  | ● | ☐ |
| P02.S048 | Data Validator node (spec check) |  |  | ● |  |  |  | ☐ |
| P02.S049 | Excel Data Validation as rule source |  | ● |  |  |  |  | ☐ |

### Stage C — Rule execution & reporting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S060 | Rule results table | ★ |  | ● |  |  | ● | ☐ |
| P02.S061 | Quarantine output port | ★ |  | ● |  | ● | ● | ☐ |
| P02.S062 | Error-row isolation (cell-level errors) |  | ● |  | ● |  |  | ☐ |
| P02.S063 | DQ score per table / column |  |  | ● |  |  | ● | ☐ |
| P02.S064 | DQ trend over runs |  |  |  | ● | ● |  | ☐ |
| P02.S065 | Fail-the-pipeline gate |  |  | ● |  |  | ● | ☐ |
| P02.S066 | Anomaly detection on metrics |  |  |  | ● | ● |  | ☐ |
| P02.S067 | Notifications |  |  | ● | ● | ● |  | ☐ |

### Stage D — Investigation helpers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P02.S080 | "View data" spreadsheet viewer with filter/sort/search |  | ● | ● | ● | ● |  | ☐ |
| P02.S081 | Row-level lineage: where did this row come from? |  |  | ● |  | ● |  | ☐ |
| P02.S082 | Compare two tables (diff) |  |  | ● |  |  | ● | ☐ |
| P02.S083 | Explain a value (why is this null?) |  |  |  |  | ● |  | ☐ |
| P02.S084 | Sample viewer with stratified sample |  |  | ● |  |  | ● | ☐ |

## P03 — Cleansing & Standardization


### Stage A — Types & conversion

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S001 | Change type | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S002 | Change type *using locale* | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S003 | Parse currency text |  | ● | ● | ● |  | ● | ☐ |
| P03.S004 | Multi-format date parsing | ★ |  | ● |  | ● | ● | ☐ |
| P03.S005 | Ambiguous date resolution |  |  | ● |  |  | ● | ☐ |
| P03.S006 | Date → parts / parts → date |  | ● | ● | ● | ● |  | ☐ |
| P03.S007 | Unix epoch ↔ datetime |  | ● | ● | ● | ● |  | ☐ |
| P03.S008 | Time zones |  | ● | ● | ● | ● |  | ☐ |
| P03.S009 | Number ↔ text with format |  | ● | ● | ● | ● |  | ☐ |
| P03.S010 | Boolean parsing |  | ● | ● | ● |  |  | ☐ |
| P03.S011 | Error handling on conversion |  | ● | ● | ● |  |  | ☐ |
| P03.S012 | Auto-detect types on whole table |  | ● |  | ● | ● |  | ☐ |

### Stage B — Missing values

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S020 | Replace null with constant | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S021 | Replace empty string with null (and vice versa) |  | ● | ● | ● | ● |  | ☐ |
| P03.S022 | Missing Value node (per-type strategies) | ★ |  | ● |  |  | ● | ☐ |
| P03.S023 | Group-wise imputation |  |  | ● |  | ● | ● | ☐ |
| P03.S024 | Fill down / fill up |  | ● |  | ● | ● | ● | ☐ |
| P03.S025 | Interpolation in time series |  |  | ● |  |  | ● | ☐ |
| P03.S026 | Model-based imputation |  |  | ● |  |  | ● | ☐ |
| P03.S027 | Missing indicator column |  |  | ● |  |  | ● | ☐ |
| P03.S028 | Drop rows/columns by null threshold |  |  | ● |  |  | ● | ☐ |
| P03.S029 | Sentinel values to null |  |  | ● |  |  | ● | ☐ |
| P03.S030 | Null-aware semantics check |  |  |  |  |  |  | ☐ |

### Stage C — Duplicates

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S040 | Remove exact duplicate rows | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S041 | Remove duplicates by key | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S042 | Duplicate Row Filter with chooser |  |  | ● |  |  |  | ☐ |
| P03.S043 | Flag duplicates instead of removing |  |  | ● |  |  | ● | ☐ |
| P03.S044 | Fuzzy / near-duplicate detection | ★ | ● | ● | ● | ● | ● | ☐ |
| P03.S045 | Survivorship rules (golden record) |  |  | ● |  |  | ● | ☐ |
| P03.S046 | Blocking / candidate generation for fuzzy |  |  | ● |  |  | ● | ☐ |

### Stage D — Text cleaning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S060 | Trim | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S061 | Clean (remove non-printables) |  | ● |  | ● | ● |  | ☐ |
| P03.S062 | Case: UPPER / lower / Proper / Title | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S063 | Remove punctuation / letters / numbers / whitespace |  |  |  |  | ● | ● | ☐ |
| P03.S064 | Collapse whitespace |  |  |  |  | ● | ● | ☐ |
| P03.S065 | Replace values | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S066 | Regex replace / extract / match | ★ | ● | ● | ● | ● | ● | ☐ |
| P03.S067 | Pad / truncate |  | ● | ● | ● |  |  | ☐ |
| P03.S068 | Accent / diacritic removal & Unicode normalization |  |  | ● |  |  | ● | ☐ |
| P03.S069 | Mojibake repair |  |  | ● |  |  |  | ☐ |
| P03.S070 | HTML strip / unescape |  |  | ● |  |  | ● | ☐ |
| P03.S071 | Emoji handling |  |  | ● |  |  |  | ☐ |
| P03.S072 | Standardize via lookup / mapping table |  |  | ● |  | ● | ● | ☐ |
| P03.S073 | Group and Replace by pronunciation / common characters / spelling |  |  |  |  | ● |  | ☐ |
| P03.S074 | Flash Fill / column from examples |  | ● |  | ● | ● |  | ☐ |
| P03.S075 | Phone / address / email standardization |  |  | ● |  |  | ● | ☐ |
| P03.S076 | Spell-check / dictionary replace |  |  | ● |  |  |  | ☐ |
| P03.S077 | Sort-order collation |  |  |  |  |  |  | ☐ |

### Stage E — Column hygiene

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S090 | Rename columns (single, bulk, by regex, prefix/suffix) | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S091 | Remove / keep columns (incl. "remove other columns") | ★ | ● | ● | ● | ● |  | ☐ |
| P03.S092 | Reorder columns, move to beginning/end |  | ● | ● | ● | ● |  | ☐ |
| P03.S093 | Duplicate column |  | ● | ● | ● | ● |  | ☐ |
| P03.S094 | Column filter by type / pattern |  |  | ● |  |  | ● | ☐ |
| P03.S095 | Column descriptions / metadata tags |  |  | ● | ● | ● |  | ☐ |
| P03.S096 | Assign semantic role (geographic, URL, image, currency) |  |  |  | ● | ● |  | ☐ |
| P03.S097 | Default number format / currency per column |  | ● |  | ● | ● |  | ☐ |
| P03.S098 | Hide field from end users |  |  |  | ● | ● |  | ☐ |

### Stage F — Outliers & invalid values

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S110 | IQR outlier detection | ★ |  | ● |  |  | ● | ☐ |
| P03.S111 | Z-score detection |  |  | ● |  |  | ● | ☐ |
| P03.S112 | Treatment: remove / cap (winsorize) / replace with null / flag |  |  | ● |  |  | ● | ☐ |
| P03.S113 | Domain clipping |  | ● | ● | ● | ● |  | ☐ |
| P03.S114 | Negative-to-absolute or to-null |  |  |  |  |  | ● | ☐ |
| P03.S115 | Multivariate outliers |  |  | ● |  |  |  | ☐ |

### Stage G — Slowly changing dimensions & keys

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P03.S130 | Surrogate key generation |  | ● | ● | ● |  | ● | ☐ |
| P03.S131 | Hash key / checksum column |  |  | ● |  |  | ● | ☐ |
| P03.S132 | SCD Type 1 (overwrite) |  |  | ● |  |  | ● | ☐ |
| P03.S133 | SCD Type 2 (history) | ★ |  | ● |  |  | ● | ☐ |
| P03.S134 | Unknown member row |  |  |  |  |  |  | ☐ |

## P04 — Transformation & Reshaping


### Stage A — Row operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S001 | Filter rows by condition | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S002 | Compound filter (AND/OR groups) | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S003 | Filter by wildcard / condition / top N in Tableau's filter dialog |  |  |  |  | ● |  | ☐ |
| P04.S004 | Keep / remove top N, bottom N, alternate rows, range of rows |  | ● |  | ● |  |  | ☐ |
| P04.S005 | Row Splitter (two outputs: match / non-match) |  |  | ● |  |  | ● | ☐ |
| P04.S006 | Sort (multi-key, asc/desc, custom order) | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S007 | Remove blank rows |  | ● |  | ● | ● | ● | ☐ |
| P04.S008 | Keep errors / remove errors |  | ● |  | ● |  |  | ☐ |
| P04.S009 | Sampling |  |  | ● |  | ● | ● | ☐ |
| P04.S010 | Partition (train/test) |  |  | ● |  |  | ● | ☐ |
| P04.S011 | Row ID / index column |  | ● | ● | ● | ● |  | ☐ |
| P04.S012 | Generate rows (loop expression) |  | ● |  | ● |  | ● | ☐ |
| P04.S013 | Expand row by date range |  | ● |  | ● | ● | ● | ☐ |
| P04.S014 | Data densification / scaffold |  |  |  |  | ● |  | ☐ |

### Stage B — Column operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S020 | Calculated / custom column | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S021 | Conditional column (if/else-if UI builder) | ★ | ● | ● | ● | ● | ● | ☐ |
| P04.S022 | Column from examples |  | ● |  | ● |  |  | ☐ |
| P04.S023 | Split column by delimiter | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S024 | Split by number of characters / positions |  | ● |  | ● |  |  | ☐ |
| P04.S025 | Split by case transition / digit↔non-digit |  | ● |  | ● |  |  | ☐ |
| P04.S026 | Split by regex |  |  | ● |  |  | ● | ☐ |
| P04.S027 | Merge / concatenate columns | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S028 | Extract: first/last N chars, range, text before/after delimiter, length |  | ● |  | ● |  |  | ☐ |
| P04.S029 | Math column ops (scientific, trig, rounding, info) |  | ● | ● | ● |  |  | ☐ |
| P04.S030 | Date column ops |  | ● |  | ● | ● |  | ☐ |
| P04.S031 | Binning |  |  | ● | ● | ● | ● | ☐ |
| P04.S032 | Grouping categories (manual groups) |  |  |  | ● | ● |  | ☐ |
| P04.S033 | Lag / lead / running across rows |  | ● | ● | ● |  | ● | ☐ |
| P04.S034 | Column expressions with multiple outputs |  |  | ● |  |  |  | ☐ |
| P04.S035 | Type-cast all columns matching pattern |  |  | ● |  |  |  | ☐ |
| P04.S036 | Normalize / scale columns |  |  | ● |  |  | ● | ☐ |
| P04.S037 | One-hot / dummy encoding |  |  | ● |  |  | ● | ☐ |
| P04.S038 | Category → number (label encoding) & back |  |  | ● |  |  |  | ☐ |
| P04.S039 | Lookup-replace column via dictionary |  |  | ● |  |  | ● | ☐ |

### Stage C — Aggregation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S050 | Group By (single & multiple keys) | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S051 | Aggregation functions | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S052 | Multiple aggregations per column |  | ● | ● | ● |  | ● | ☐ |
| P04.S053 | Grouping by pattern / type (all numeric columns) |  |  | ● |  |  |  | ☐ |
| P04.S054 | Group by producing nested tables, then operate per group |  | ● | ● | ● |  |  | ☐ |
| P04.S055 | Aggregate with filters (conditional aggregation) |  |  | ● |  | ● | ● | ☐ |
| P04.S056 | Rollup / subtotals / cube / grouping sets |  | ● | ● |  |  |  | ☐ |
| P04.S057 | Running/cumulative aggregates |  |  | ● |  |  | ● | ☐ |
| P04.S058 | Aggregate to change level of detail in prep |  |  |  |  | ● |  | ☐ |
| P04.S059 | Fixed-LOD join-back in prep |  |  |  |  | ● |  | ☐ |

### Stage D — Pivot / unpivot / transpose

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S070 | Pivot (rows → columns) | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S071 | Unpivot columns (columns → rows) | ★ | ● | ● | ● | ● |  | ☐ |
| P04.S072 | Wildcard unpivot |  |  |  |  | ● |  | ☐ |
| P04.S073 | Pivot with multiple value fields |  |  | ● |  |  | ● | ☐ |
| P04.S074 | Pivot with null column header |  | ● | ● | ● |  |  | ☐ |
| P04.S075 | Transpose |  | ● | ● | ● |  | ● | ☐ |
| P04.S076 | Unpivot pairs of columns (`Q1_target, Q1_actual…`) |  |  | ● |  |  | ● | ☐ |
| P04.S077 | Columns to rows with key parsing |  |  | ● |  | ● |  | ☐ |
| P04.S078 | Excel PivotTable layouts |  | ● |  |  |  |  | ☐ |

### Stage E — Nested & list data

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S090 | Collection/list columns |  | ● | ● | ● |  |  | ☐ |
| P04.S091 | Explode list to rows |  | ● | ● | ● | ● |  | ☐ |
| P04.S092 | Aggregate rows into list / JSON |  |  | ● |  |  | ● | ☐ |
| P04.S093 | Build JSON/XML from table |  |  | ● |  |  | ● | ☐ |
| P04.S094 | Record ↔ table conversions |  | ● |  | ● |  |  | ☐ |

### Stage F — Table-level

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P04.S100 | Reference vs duplicate query |  | ● |  | ● |  |  | ☐ |
| P04.S101 | Branching a flow into several outputs |  |  | ● |  | ● | ● | ☐ |
| P04.S102 | Custom function from a query |  | ● | ● | ● |  |  | ☐ |
| P04.S103 | Invoke custom function per row |  | ● | ● | ● |  |  | ☐ |
| P04.S104 | Script step |  | ● | ● | ● | ● | ● | ☐ |
| P04.S105 | Group-level script (apply per partition) |  |  | ● |  |  | ● | ☐ |
| P04.S106 | Cache / checkpoint output |  |  | ● |  |  | ● | ☐ |

## P05 — Joins, Blending, Lookups & Set Operations


### Stage A — Physical joins (row-level)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S001 | Inner | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S002 | Left outer | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S003 | Right outer | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S004 | Full outer | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S005 | Left anti | ★ | ● | ● | ● | ● | ● | ☐ |
| P05.S006 | Right anti | ★ | ● | ● | ● | ● | ● | ☐ |
| P05.S007 | Left semi (exists) |  |  | ● |  | ● | ● | ☐ |
| P05.S008 | Cross join (Cartesian) |  | ● | ● | ● | ● | ● | ☐ |
| P05.S009 | Self join |  | ● | ● | ● | ● |  | ☐ |
| P05.S010 | Multi-key join | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S011 | Join on expression / calculated key |  |  | ● |  | ● | ● | ☐ |
| P05.S012 | Non-equi / inequality join |  |  | ● |  | ● | ● | ☐ |
| P05.S013 | Fan-out detection | ★ |  | ● |  | ● | ● | ☐ |
| P05.S014 | Join diagnostics / summary |  |  |  |  | ● | ● | ☐ |
| P05.S015 | Join clause editor & type change after creation |  | ● |  | ● | ● |  | ☐ |
| P05.S016 | Join on null keys |  |  |  |  |  |  | ☐ |
| P05.S017 | Join with case-insensitive / trimmed keys |  | ● | ● | ● |  |  | ☐ |
| P05.S018 | Join column selection & suffixes for collisions |  | ● | ● | ● | ● |  | ☐ |
| P05.S019 | Multiple joins chained, visual join canvas |  |  | ● |  | ● | ● | ☐ |
| P05.S020 | Join columns of different types (int vs text) |  | ● |  | ● | ● |  | ☐ |
| P05.S021 | Merge as nested table then expand / aggregate |  | ● |  | ● |  |  | ☐ |
| P05.S022 | In-database joins |  |  | ● |  |  | ● | ☐ |

### Stage B — Specialty joins

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S030 | Fuzzy join | ★ | ● | ● | ● | ● | ● | ☐ |
| P05.S031 | Fuzzy-join similarity score column output |  | ● | ● | ● |  | ● | ☐ |
| P05.S032 | Transformation table for fuzzy |  | ● |  | ● |  |  | ☐ |
| P05.S033 | As-of join (most recent ≤) | ★ | ● | ● | ● |  | ● | ☐ |
| P05.S034 | As-of with tolerance / direction (backward, forward, nearest) |  |  | ● |  |  |  | ☐ |
| P05.S035 | Range / band join |  |  | ● |  | ● | ● | ☐ |
| P05.S036 | Point-in-time join to SCD2 |  |  | ● |  |  | ● | ☐ |
| P05.S037 | Spatial join |  |  | ● |  | ● | ● | ☐ |
| P05.S038 | Join by closest key (nearest numeric) |  |  | ● |  |  |  | ☐ |
| P05.S039 | Record linkage with probabilistic model |  |  | ● |  |  | ● | ☐ |

### Stage C — Logical layer: relationships & blending

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S050 | Relationships ("noodles") instead of joins | ★ |  |  | ● | ● |  | ☐ |
| P05.S051 | Cardinality & referential integrity settings | ★ |  |  | ● | ● |  | ☐ |
| P05.S052 | Data blending (primary/secondary sources) | ★ |  |  |  | ● |  | ☐ |
| P05.S053 | Cross-database join |  |  | ● |  | ● | ● | ☐ |
| P05.S054 | Composite models (import + DirectQuery) |  |  |  | ● |  |  | ☐ |
| P05.S055 | Multiple fact tables with conformed dimensions |  |  |  | ● | ● | ● | ☐ |

### Stage D — Lookups (spreadsheet-style)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S070 | VLOOKUP exact | ★ | ● |  |  |  | ● | ☐ |
| P05.S071 | VLOOKUP approximate (sorted, range lookup) |  | ● |  |  |  |  | ☐ |
| P05.S072 | HLOOKUP |  | ● |  |  |  |  | ☐ |
| P05.S073 | INDEX/MATCH (two-way) | ★ | ● |  |  |  |  | ☐ |
| P05.S074 | XLOOKUP with not-found, match mode (exact/next smaller/next larger/wildcard), search mode (first/last/binary) | ★ | ● |  |  |  |  | ☐ |
| P05.S075 | XMATCH |  | ● |  |  |  |  | ☐ |
| P05.S076 | LOOKUPVALUE / RELATED / RELATEDTABLE |  |  |  | ● |  |  | ☐ |
| P05.S077 | Lookup by multiple criteria |  | ● |  | ● |  |  | ☐ |
| P05.S078 | Lookup returning array (all matches) |  | ● |  |  |  | ● | ☐ |
| P05.S079 | Tableau `LOOKUP()` (table calc offset — not a key lookup) |  |  |  |  | ● |  | ☐ |
| P05.S080 | Find & Replace via lookup table |  |  | ● |  |  | ● | ☐ |
| P05.S081 | `ApplyMap` / mapping load |  |  |  |  |  | ● | ☐ |

### Stage E — Union / append / set operations

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P05.S090 | Append / union (2 tables) | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S091 | Append 3+ tables | ★ | ● | ● | ● | ● |  | ☐ |
| P05.S092 | Union with mismatched columns |  | ● | ● | ● | ● |  | ☐ |
| P05.S093 | Add "Table Names" / source column on union |  |  | ● |  | ● |  | ☐ |
| P05.S094 | Union with type conflict |  |  |  |  |  |  | ☐ |
| P05.S095 | Intersect (rows in both) |  |  | ● |  |  | ● | ☐ |
| P05.S096 | Except / minus |  |  | ● |  |  | ● | ☐ |
| P05.S097 | Union distinct vs union all |  |  | ● |  |  | ● | ☐ |
| P05.S098 | Reference Row Filter / Splitter (include/exclude by list) |  |  | ● |  |  |  | ☐ |
| P05.S099 | Column append (zip tables side-by-side by row position) |  |  | ● |  |  | ● | ☐ |

## P06 — Calculations & Formula Engine


### Stage A — Expression editor UX (applies to every language)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S001 | Autocomplete of functions, fields, parameters | ★ | ● | ● | ● | ● |  | ☐ |
| P06.S002 | Inline signature help & docs | ★ | ● | ● | ● | ● |  | ☐ |
| P06.S003 | Syntax validation as you type ("The calculation is valid") | ★ |  | ● | ● | ● |  | ☐ |
| P06.S004 | Syntax highlighting, bracket matching, multi-line, comments (`//`, `/* */`) |  | ● | ● | ● | ● |  | ☐ |
| P06.S005 | Drag fields into editor |  |  | ● |  | ● |  | ☐ |
| P06.S006 | Ad-hoc calcs typed directly into shelves/pills |  |  |  |  | ● |  | ☐ |
| P06.S007 | Variables inside an expression |  | ● | ● | ● |  |  | ☐ |
| P06.S008 | User-defined functions |  | ● | ● | ● |  |  | ☐ |
| P06.S009 | Evaluate formula step-by-step |  | ● |  | ● |  |  | ☐ |
| P06.S010 | Formula auditing: trace precedents/dependents |  | ● |  |  |  |  | ☐ |
| P06.S011 | Error values and propagation |  |  |  |  |  |  | ☐ |

### Stage B — Excel worksheet function library (by category)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S020 | SUM, SUMIF, SUMIFS | ★ | ● |  |  |  |  | ☐ |
| P06.S021 | SUMPRODUCT | ★ | ● |  |  |  |  | ☐ |
| P06.S022 | PRODUCT, POWER, SQRT, EXP, LN, LOG, LOG10, ABS, SIGN, MOD, QUOTIENT, GCD, LCM, FACT, COMBIN, PERMUT |  | ● |  |  |  |  | ☐ |
| P06.S023 | ROUND, ROUNDUP, ROUNDDOWN, MROUND, CEILING.MATH, FLOOR.MATH, TRUNC, INT, EVEN, ODD | ★ | ● |  |  |  |  | ☐ |
| P06.S024 | RAND, RANDBETWEEN, RANDARRAY (+ seed control in your tool) |  | ● |  |  |  |  | ☐ |
| P06.S025 | SUBTOTAL / AGGREGATE (ignore hidden rows / errors) |  | ● |  |  |  |  | ☐ |
| P06.S026 | SUMSQ, SERIESSUM, MMULT, MINVERSE, MDETERM |  | ● |  |  |  |  | ☐ |
| P06.S027 | Trig: SIN, COS, TAN, ASIN, ACOS, ATAN2, RADIANS, DEGREES, PI |  | ● |  |  |  |  | ☐ |
| P06.S028 | BASE, DECIMAL, ROMAN, ARABIC |  | ● |  |  |  |  | ☐ |
| P06.S030 | COUNT, COUNTA, COUNTBLANK, COUNTIF(S) | ★ | ● |  |  |  |  | ☐ |
| P06.S031 | AVERAGE, AVERAGEIF(S), MEDIAN, MODE.SNGL, MODE.MULT | ★ | ● |  |  |  |  | ☐ |
| P06.S032 | MIN, MAX, MINIFS, MAXIFS, LARGE, SMALL | ★ | ● |  |  |  |  | ☐ |
| P06.S033 | STDEV.S, STDEV.P, VAR.S, VAR.P | ★ | ● |  |  |  |  | ☐ |
| P06.S034 | QUARTILE.INC/EXC, PERCENTILE.INC/EXC, PERCENTRANK.INC | ★ | ● |  |  |  |  | ☐ |
| P06.S035 | RANK.EQ, RANK.AVG |  | ● |  |  |  |  | ☐ |
| P06.S036 | GEOMEAN, HARMEAN, TRIMMEAN, AVEDEV, DEVSQ |  | ● |  |  |  |  | ☐ |
| P06.S037 | SKEW, KURT, SKEW.P |  | ● |  |  |  |  | ☐ |
| P06.S038 | CORREL, PEARSON, COVARIANCE.S/P, RSQ, SLOPE, INTERCEPT, STEYX | ★ | ● |  |  |  |  | ☐ |
| P06.S039 | FORECAST.LINEAR, TREND, GROWTH, LINEST, LOGEST | ★ | ● |  |  |  |  | ☐ |
| P06.S040 | FORECAST.ETS, .CONFINT, .SEASONALITY, .STAT |  | ● |  |  |  |  | ☐ |
| P06.S041 | Distributions: NORM.DIST/INV, NORM.S.DIST, T.DIST(.2T/.RT), T.INV, CHISQ.DIST/TEST, F.DIST, BINOM.DIST, POISSON.DIST, EXPON.DIST, LOGNORM, GAMMA, BETA, WEIBULL, HYPGEOM |  | ● |  |  |  |  | ☐ |
| P06.S042 | Tests: T.TEST, Z.TEST, F.TEST, CHISQ.TEST, CONFIDENCE.NORM/T |  | ● |  |  |  |  | ☐ |
| P06.S043 | FREQUENCY (array), PROB, STANDARDIZE |  | ● |  |  |  |  | ☐ |
| P06.S050 | XLOOKUP, VLOOKUP, HLOOKUP, LOOKUP, INDEX, MATCH, XMATCH | ★ | ● |  |  |  |  | ☐ |
| P06.S051 | FILTER | ★ | ● |  |  |  |  | ☐ |
| P06.S052 | UNIQUE, SORT, SORTBY | ★ | ● |  |  |  |  | ☐ |
| P06.S053 | SEQUENCE, RANDARRAY, MAKEARRAY |  | ● |  |  |  |  | ☐ |
| P06.S054 | TAKE, DROP, CHOOSEROWS, CHOOSECOLS, EXPAND, VSTACK, HSTACK, TOROW, TOCOL, WRAPROWS, WRAPCOLS |  | ● |  |  |  |  | ☐ |
| P06.S055 | GROUPBY, PIVOTBY, PERCENTOF |  | ● |  |  |  |  | ☐ |
| P06.S056 | OFFSET, INDIRECT, ADDRESS, ROW(S), COLUMN(S), AREAS, CHOOSE, TRANSPOSE, HYPERLINK, FORMULATEXT |  | ● |  |  |  |  | ☐ |
| P06.S057 | Spill ranges `A2#`, implicit intersection `@` |  | ● |  |  |  |  | ☐ |
| P06.S058 | LAMBDA helpers: MAP, REDUCE, SCAN, BYROW, BYCOL, ISOMITTED |  | ● |  |  |  |  | ☐ |
| P06.S059 | TRIMRANGE / trim refs (`A:.A`) |  | ● |  |  |  |  | ☐ |
| P06.S060 | LEFT, RIGHT, MID, LEN, FIND (case-sens.), SEARCH (wildcards) | ★ | ● |  |  |  |  | ☐ |
| P06.S061 | TRIM, CLEAN, UPPER, LOWER, PROPER | ★ | ● |  |  |  |  | ☐ |
| P06.S062 | CONCAT, CONCATENATE, `&`, TEXTJOIN | ★ | ● |  |  |  |  | ☐ |
| P06.S063 | TEXTBEFORE, TEXTAFTER, TEXTSPLIT |  | ● |  |  |  |  | ☐ |
| P06.S064 | SUBSTITUTE (nth instance), REPLACE, REPT, EXACT, CHAR, CODE, UNICHAR, UNICODE |  | ● |  |  |  |  | ☐ |
| P06.S065 | TEXT, VALUE, NUMBERVALUE (locale), FIXED, DOLLAR | ★ | ● |  |  |  |  | ☐ |
| P06.S066 | REGEXTEST, REGEXEXTRACT, REGEXREPLACE |  | ● |  |  |  |  | ☐ |
| P06.S067 | ARRAYTOTEXT, VALUETOTEXT |  | ● |  |  |  |  | ☐ |
| P06.S068 | TRANSLATE, DETECTLANGUAGE (Excel 365) / COPILOT() / AI functions |  | ● |  |  |  |  | ☐ |
| P06.S070 | DATE, YEAR, MONTH, DAY, TODAY, NOW, TIME, HOUR, MINUTE, SECOND | ★ | ● |  |  |  |  | ☐ |
| P06.S071 | EOMONTH, EDATE | ★ | ● |  |  |  |  | ☐ |
| P06.S072 | WEEKDAY (return types 1/2/3/11–17), WEEKNUM (types 1/2/11–17/21), ISOWEEKNUM | ★ | ● |  |  |  |  | ☐ |
| P06.S073 | NETWORKDAYS, NETWORKDAYS.INTL (weekend mask `"0000011"`), WORKDAY, WORKDAY.INTL, holidays list | ★ | ● |  |  |  |  | ☐ |
| P06.S074 | DATEDIF ("Y","M","D","YM","MD","YD"), YEARFRAC (basis 0–4), DAYS, DAYS360 |  | ● |  |  |  |  | ☐ |
| P06.S075 | DATEVALUE, TIMEVALUE, serial numbers |  | ● |  |  |  |  | ☐ |
| P06.S080 | IF, IFS, SWITCH, AND, OR, NOT, XOR, TRUE, FALSE | ★ | ● |  |  |  |  | ☐ |
| P06.S081 | IFERROR, IFNA, ISERROR, ISNA, ISBLANK, ISNUMBER, ISTEXT, ISLOGICAL, ISEVEN, ISODD, ISREF, ISFORMULA, ERROR.TYPE, N, T, TYPE, CELL, INFO, SHEET(S) | ★ | ● |  |  |  |  | ☐ |
| P06.S082 | LET + LAMBDA composition |  | ● |  |  |  |  | ☐ |
| P06.S090 | PMT, IPMT, PPMT, PV, FV, NPER, RATE | ★ | ● |  |  |  |  | ☐ |
| P06.S091 | NPV, XNPV, IRR, XIRR, MIRR | ★ | ● |  |  |  |  | ☐ |
| P06.S092 | SLN, DB, DDB, SYD, VDB |  | ● |  |  |  |  | ☐ |
| P06.S093 | CUMIPMT, CUMPRINC, EFFECT, NOMINAL, PRICE, YIELD, DURATION, ACCRINT, COUPDAYS… |  | ● |  |  |  |  | ☐ |
| P06.S094 | STOCKHISTORY, Data Types fields |  | ● |  |  |  |  | ☐ |
| P06.S100 | DSUM, DAVERAGE, DCOUNT, DGET, DMAX (criteria ranges) |  | ● |  |  |  |  | ☐ |
| P06.S101 | CONVERT, BIN2DEC, HEX2DEC, BITAND, COMPLEX, IMSUM, DELTA, ERF |  | ● |  |  |  |  | ☐ |
| P06.S102 | WEBSERVICE, FILTERXML, ENCODEURL |  | ● |  |  |  |  | ☐ |
| P06.S103 | CUBEVALUE, CUBEMEMBER, CUBESET (formulas against the data model) |  | ● |  |  |  |  | ☐ |
| P06.S104 | GETPIVOTDATA |  | ● |  |  |  |  | ☐ |

### Stage C — Power Query M

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S120 | `Table.*` (AddColumn, SelectRows, Group, Pivot, Unpivot, NestedJoin, Buffer, TransformColumns, ReplaceValue, Distinct, Sort, FillDown, Combine, Profile) | ★ | ● |  | ● |  |  | ☐ |
| P06.S121 | `Text.*` (Trim, Proper, Split, BeforeDelimiter, PadStart, Contains, Select, Remove) |  | ● |  | ● |  |  | ☐ |
| P06.S122 | `Number.*`, `Date.*`, `DateTime.*`, `DateTimeZone.*`, `Duration.*` |  | ● |  | ● |  |  | ☐ |
| P06.S123 | `List.*` (Generate, Accumulate, Dates, Sum, Distinct, Zip, Transform) |  | ● |  | ● |  |  | ☐ |
| P06.S124 | `Record.*`, `Json.*`, `Xml.*`, `Binary.*`, `Csv.*`, `Web.Contents` |  | ● |  | ● |  |  | ☐ |
| P06.S125 | `try … otherwise`, `error`, `each`/`_`, `let … in`, `@` recursion |  | ● |  | ● |  |  | ☐ |
| P06.S126 | Type system: `type table [a = number]`, `Value.Type`, metadata (`meta`) |  | ● |  | ● |  |  | ☐ |
| P06.S127 | `Splitter.*`, `Combiner.*`, `Comparer.*`, `Culture` args |  | ● |  | ● |  |  | ☐ |

### Stage D — DAX (Power BI / Power Pivot)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S140 | Aggregators: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTROWS, DISTINCTCOUNT, DISTINCTCOUNTNOBLANK | ★ |  |  | ● |  |  | ☐ |
| P06.S141 | Iterators: SUMX, AVERAGEX, MINX, MAXX, COUNTX, RANKX, CONCATENATEX, PRODUCTX, MEDIANX, PERCENTILEX.INC | ★ |  |  | ● |  |  | ☐ |
| P06.S142 | CALCULATE + filter modifiers: ALL, ALLEXCEPT, ALLSELECTED, REMOVEFILTERS, KEEPFILTERS, USERELATIONSHIP, CROSSFILTER, TREATAS | ★ |  |  | ● |  |  | ☐ |
| P06.S143 | Table functions: FILTER, VALUES, DISTINCT, SUMMARIZE, SUMMARIZECOLUMNS, ADDCOLUMNS, SELECTCOLUMNS, GENERATE, CROSSJOIN, UNION, INTERSECT, EXCEPT, TOPN, DATATABLE, GROUPBY, NATURALINNERJOIN | ★ |  |  | ● |  |  | ☐ |
| P06.S144 | Context functions: HASONEVALUE, SELECTEDVALUE, ISFILTERED, ISCROSSFILTERED, ISINSCOPE, EARLIER, RELATED, RELATEDTABLE, LOOKUPVALUE | ★ |  |  | ● |  |  | ☐ |
| P06.S145 | Time intelligence: TOTALYTD/QTD/MTD, DATESYTD, SAMEPERIODLASTYEAR, DATEADD, PARALLELPERIOD, PREVIOUSMONTH, DATESINPERIOD, DATESBETWEEN, OPENINGBALANCE*, CLOSINGBALANCE*, ENDOFMONTH, FIRSTDATE, LASTNONBLANK | ★ |  |  | ● |  |  | ☐ |
| P06.S146 | Window functions: OFFSET, INDEX, WINDOW, RANK, ROWNUMBER, ORDERBY, PARTITIONBY, MATCHBY |  |  |  | ● |  |  | ☐ |
| P06.S147 | Visual calculations: RUNNINGSUM, MOVINGAVERAGE, PREVIOUS, NEXT, FIRST, LAST, COLLAPSE, EXPAND |  |  |  | ● |  |  | ☐ |
| P06.S148 | Parent-child: PATH, PATHITEM, PATHLENGTH, PATHCONTAINS |  |  |  | ● |  |  | ☐ |
| P06.S149 | Info/logic: IF, SWITCH(TRUE()), COALESCE, ISBLANK, BLANK, IFERROR, DIVIDE (alt result), USERPRINCIPALNAME, USERCULTURE |  |  |  | ● |  |  | ☐ |
| P06.S150 | Text/date/math: FORMAT, CONCATENATE, COMBINEVALUES, DATEDIFF, EOMONTH, CALENDAR, CALENDARAUTO, ROUND, MROUND, CONVERT |  |  |  | ● |  |  | ☐ |
| P06.S151 | Statistical: STDEV.S, VAR.P, NORM.DIST, SAMPLE, PERCENTILE.INC, GEOMEAN |  |  |  | ● |  |  | ☐ |
| P06.S152 | NAMEOF, SELECTEDMEASURE, SELECTEDMEASURENAME (calc groups), ISSELECTEDMEASURE |  |  |  | ● |  |  | ☐ |
| P06.S153 | DAX query view: `EVALUATE`, `DEFINE MEASURE`, `ORDER BY` |  |  |  | ● |  |  | ☐ |
| P06.S154 | Quick measures (UI-generated DAX templates) |  |  |  | ● |  |  | ☐ |

### Stage E — Tableau calculation language

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S170 | Aggregate: SUM, AVG, COUNT, COUNTD, MIN, MAX, MEDIAN, PERCENTILE, STDEV, STDEVP, VAR, ATTR, COLLECT | ★ |  |  |  | ● |  | ☐ |
| P06.S171 | Logical: IF/ELSEIF/ELSE/END, IIF, CASE/WHEN, IFNULL, ZN, ISNULL, ISDATE, IN | ★ |  |  |  | ● |  | ☐ |
| P06.S172 | String: CONTAINS, STARTSWITH, SPLIT, LEFT, MID, FIND, FINDNTH, REPLACE, TRIM, UPPER, PROPER (2023+), REGEXP_EXTRACT, REGEXP_MATCH, REGEXP_REPLACE, REGEXP_EXTRACT_NTH | ★ |  |  |  | ● |  | ☐ |
| P06.S173 | Date: DATEADD, DATEDIFF, DATENAME, DATEPART, DATETRUNC, DATEPARSE, MAKEDATE, TODAY, ISOWEEK, ISOYEAR, week_start parameter | ★ |  |  |  | ● |  | ☐ |
| P06.S174 | LOD: `{FIXED …}`, `{INCLUDE …}`, `{EXCLUDE …}`, table-scoped `{MIN([date])}` | ★ |  |  |  | ● |  | ☐ |
| P06.S175 | Table calcs: RUNNING_SUM, WINDOW_SUM/AVG/…, LOOKUP, PREVIOUS_VALUE, INDEX, FIRST, LAST, SIZE, RANK, RANK_DENSE, RANK_MODIFIED, RANK_UNIQUE, RANK_PERCENTILE, TOTAL, SCRIPT_REAL/STR/INT/BOOL (analytics extension) | ★ |  |  |  | ● |  | ☐ |
| P06.S176 | Type conversion: INT, FLOAT, STR, DATE, DATETIME |  |  |  |  | ● |  | ☐ |
| P06.S177 | Spatial: MAKEPOINT, MAKELINE, DISTANCE, BUFFER, AREA, INTERSECTS, OUTLINE, SHAPETYPE |  |  |  |  | ● |  | ☐ |
| P06.S178 | User functions: USERNAME, FULLNAME, ISMEMBEROF, USERDOMAIN |  |  |  |  | ● |  | ☐ |
| P06.S179 | Pass-through: RAWSQL_*, RAWSQLAGG_* |  |  |  |  | ● |  | ☐ |
| P06.S180 | Model functions: MODEL_QUANTILE, MODEL_PERCENTILE |  |  |  |  | ● |  | ☐ |

### Stage F — KNIME expression nodes

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S190 | Math Formula | ★ |  | ● |  |  |  | ☐ |
| P06.S191 | String Manipulation | ★ |  | ● |  |  |  | ☐ |
| P06.S192 | Rule Engine / Rule Engine Dictionary | ★ |  | ● |  |  |  | ☐ |
| P06.S193 | Column Expressions (multi-column, multi-line JS-like) |  |  | ● |  |  |  | ☐ |
| P06.S194 | Expression node (new KNIME 5 expression language) |  |  | ● |  |  |  | ☐ |
| P06.S195 | Date&Time nodes: Date&Time Shift, Difference, Extract Fields, Round |  |  | ● |  |  |  | ☐ |
| P06.S196 | Java Snippet, Python Script, R Snippet |  |  | ● |  |  |  | ☐ |
| P06.S197 | Flow-variable-driven expressions |  |  | ● |  |  |  | ☐ |

### Stage G — Other engines worth matching

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P06.S210 | Set analysis `{<Year={2024}>}` |  |  |  |  |  | ● | ☐ |
| P06.S211 | LookML measures/dimensions, `sql_trigger`, derived tables, Liquid templating |  |  |  |  |  | ● | ☐ |
| P06.S212 | Alteryx Formula with multi-field formula (apply to many columns) |  |  |  |  |  | ● | ☐ |
| P06.S213 | Google Sheets QUERY() (SQL-like over a range), ARRAYFORMULA, IMPORTRANGE, GOOGLEFINANCE |  |  |  |  |  | ● | ☐ |
| P06.S214 | SQL as a first-class calc language (SQL Executor on in-memory tables) |  |  | ● |  |  | ● | ☐ |

## P07 — Semantic Data Modeling


### Stage A — Model structure

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S001 | Model diagram view | ★ | ● |  | ● | ● | ● | ☐ |
| P07.S002 | Create relationship by drag | ★ | ● | ● | ● | ● |  | ☐ |
| P07.S003 | Cardinality | ★ | ● |  | ● | ● |  | ☐ |
| P07.S004 | Cross-filter direction | ★ |  |  | ● |  |  | ☐ |
| P07.S005 | Active vs inactive relationships |  | ● |  | ● |  |  | ☐ |
| P07.S006 | Role-playing dimension (duplicate `Date` as `Ship Date`) |  |  |  | ● | ● | ● | ☐ |
| P07.S007 | Many-to-many via bridge table |  |  |  | ● | ● |  | ☐ |
| P07.S008 | Limited (weak) relationships across source groups |  |  |  | ● |  |  | ☐ |
| P07.S009 | Auto-detect relationships |  | ● |  | ● | ● |  | ☐ |
| P07.S010 | Relationship integrity check (orphans → blank row) |  |  |  | ● | ● |  | ☐ |
| P07.S011 | Snowflake handling (Product → SubCategory → Category tables) |  | ● | ● | ● | ● |  | ☐ |
| P07.S012 | Fact tables at different grain (Orders daily vs Budget monthly × region × category) |  |  |  | ● | ● | ● | ☐ |
| P07.S013 | Semi-additive facts |  | ● |  | ● | ● |  | ☐ |
| P07.S014 | Degenerate dimensions & junk dimensions |  |  |  |  |  |  | ☐ |
| P07.S015 | Data model in Excel (Power Pivot) |  | ● |  | ● |  |  | ☐ |

### Stage B — Date dimension

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S020 | Generate date table | ★ | ● | ● | ● | ● |  | ☐ |
| P07.S021 | Mark as date table | ★ | ● |  | ● |  |  | ☐ |
| P07.S022 | Standard attributes | ★ | ● | ● | ● | ● |  | ☐ |
| P07.S023 | Fiscal calendar | ★ |  | ● | ● | ● |  | ☐ |
| P07.S024 | 4-4-5 / 4-5-4 / 5-4-4 retail calendars, ISO 8601 week-years, 53-week years |  |  |  |  | ● | ● | ☐ |
| P07.S025 | Relative date columns |  |  |  | ● | ● |  | ☐ |
| P07.S026 | Sort-by-column (Month name by Month #) |  | ● |  | ● | ● |  | ☐ |
| P07.S027 | Auto date/time (hidden per-column date tables) |  |  |  | ● |  |  | ☐ |
| P07.S028 | Holiday table import + business-day math |  |  | ● | ● |  |  | ☐ |

### Stage C — Hierarchies & attributes

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S040 | User-defined hierarchy | ★ | ● | ● | ● | ● |  | ☐ |
| P07.S041 | Parent–child hierarchy flattening | ★ | ● | ● | ● |  |  | ☐ |
| P07.S042 | Ragged hierarchy / hide blank members |  | ● |  | ● |  |  | ☐ |
| P07.S043 | Unbalanced hierarchy rollups with own-value |  | ● |  | ● |  |  | ☐ |
| P07.S044 | Hierarchies in Tableau (drag to create; drill +/−) |  |  |  |  | ● |  | ☐ |
| P07.S045 | Groups and bins as model objects |  |  |  | ● | ● |  | ☐ |
| P07.S046 | Sets (dynamic & fixed) |  |  |  |  | ● |  | ☐ |
| P07.S047 | Combined sets (union/intersection/except) |  |  |  |  | ● |  | ☐ |

### Stage D — Measures

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S060 | `[Gross Sales]` | ★ | ● |  | ● | ● |  | ☐ |
| P07.S061 | `[Sales]` | ★ | ● |  | ● | ● |  | ☐ |
| P07.S062 | `[Sales (excl. cancelled)]` | ★ | ● |  | ● | ● |  | ☐ |
| P07.S063 | `[Cost]` | ★ | ● |  | ● | ● |  | ☐ |
| P07.S064 | `[Profit]` / `[Margin %]` | ★ | ● |  | ● | ● |  | ☐ |
| P07.S065 | `[Refunds]` / `[Net Sales]` |  | ● |  | ● | ● |  | ☐ |
| P07.S066 | `[Orders]` / `[Customers]` / `[AOV]` |  | ● |  | ● | ● |  | ☐ |
| P07.S067 | `[Return Rate]` |  | ● |  | ● | ● |  | ☐ |
| P07.S068 | `[% of Grand Total]` |  | ● |  | ● | ● |  | ☐ |
| P07.S069 | `[% of Parent]` (hierarchy-aware with ISINSCOPE) |  | ● |  | ● | ● |  | ☐ |
| P07.S070 | `[Target]` / `[Attainment]` |  | ● |  | ● | ● |  | ☐ |
| P07.S071 | `[Avg Ship Days]` |  | ● |  | ● | ● |  | ☐ |
| P07.S072 | `[Sales per sqft]` |  | ● |  | ● | ● |  | ☐ |
| P07.S073 | Measure formatting |  | ● |  | ● | ● |  | ☐ |
| P07.S074 | Measure folders / display folders / descriptions / synonyms (for Q&A) |  |  |  | ● | ● | ● | ☐ |
| P07.S075 | Implicit vs explicit measures; discourage implicit |  |  |  | ● |  |  | ☐ |
| P07.S076 | KPIs (base measure, target, status thresholds, icon) |  | ● |  | ● |  |  | ☐ |
| P07.S077 | Calculated columns vs measures (row context vs filter context) |  | ● |  | ● |  |  | ☐ |
| P07.S078 | Calculated tables |  |  |  | ● |  |  | ☐ |

### Stage E — Advanced model features

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P07.S090 | Calculation groups | ★ |  |  | ● |  |  | ☐ |
| P07.S091 | Field parameters | ★ |  |  | ● |  |  | ☐ |
| P07.S092 | What-if parameters (numeric range → table + measure) | ★ |  |  | ● | ● |  | ☐ |
| P07.S093 | Perspectives |  |  |  | ● |  |  | ☐ |
| P07.S094 | Translations / culture metadata |  |  |  | ● |  |  | ☐ |
| P07.S095 | Aggregation tables (user-defined aggs) & auto-aggs |  |  |  | ● |  |  | ☐ |
| P07.S096 | Incremental refresh policy on model table |  |  |  | ● |  |  | ☐ |
| P07.S097 | Hybrid tables (import + DirectQuery partition) |  |  |  | ● |  |  | ☐ |
| P07.S098 | Object-level security (hide `Cost`, `Profit` from Sales role) |  |  |  | ● |  |  | ☐ |
| P07.S099 | Row-level security roles (static and dynamic via `USERPRINCIPALNAME()`) |  |  |  | ● | ● | ● | ☐ |
| P07.S100 | Model metadata: descriptions, data categories (Address, City, Country, Lat/Long, URL, Image URL, Barcode), summarize-by default, hidden flags, key column flags |  |  |  | ● | ● |  | ☐ |
| P07.S101 | Linguistic schema for Q&A |  |  |  | ● |  |  | ☐ |
| P07.S102 | Shared/published data source and "Thin report" pattern |  |  |  | ● | ● | ● | ☐ |
| P07.S103 | Model as code |  |  |  | ● | ● | ● | ☐ |
| P07.S104 | Model documentation export |  |  |  | ● |  |  | ☐ |
| P07.S105 | Best-practice analyzer |  |  |  | ● |  |  | ☐ |
| P07.S106 | Associative model behaviour (green/white/grey selection states) |  |  |  |  |  | ● | ☐ |
| P07.S107 | Default aggregation & "Don't summarize" for numeric IDs |  |  |  | ● | ● |  | ☐ |
| P07.S108 | Explore/view definitions (curated join paths) |  |  |  |  | ● | ● | ☐ |

## P08 — Analytical Calculations (Window, Table Calcs, LOD, Time Intelligence, Business Patterns)


### Stage A — Table-calculation addressing & partitioning (the core mechanic)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S001 | "Compute using": Table (across / down / across then down / down then across), Pane (…), Cell, specific dimensions | ★ |  |  |  | ● |  | ☐ |
| P08.S002 | Partition vs addressing fields selection with "Restarting every" | ★ |  |  | ● | ● | ● | ☐ |
| P08.S003 | Sort order inside the window (specific field, custom) |  |  |  | ● | ● | ● | ☐ |
| P08.S004 | Nested table calcs, each with its own addressing |  |  |  |  | ● |  | ☐ |
| P08.S005 | Secondary calculation (quick table calc on top of quick table calc) |  |  |  |  | ● |  | ☐ |
| P08.S006 | Table calc filter (hide marks without changing calc) |  |  |  | ● | ● |  | ☐ |
| P08.S007 | Visual calculations in the visual's matrix (ROWS/COLUMNS/ROWS COLUMNS axis) |  |  |  | ● |  |  | ☐ |
| P08.S008 | PivotTable "Show Values As" |  | ● |  |  |  |  | ☐ |

### Stage B — Quick table calcs / standard window functions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S020 | Running total | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S021 | Difference from previous | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S022 | Percent difference (MoM %) | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S023 | Percent of total | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S024 | Moving average (3, current + 2 previous) — strict | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S025 | Moving average — allow partial window |  |  |  | ● | ● |  | ☐ |
| P08.S026 | Rank (competition, dense, unique/row number, modified, percentile) on order sales | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S027 | Percentile rank |  | ● |  | ● | ● |  | ☐ |
| P08.S028 | Year-over-year growth / compound growth rate |  | ● | ● | ● | ● |  | ☐ |
| P08.S029 | YTD total, YTD growth |  |  |  | ● | ● |  | ☐ |
| P08.S030 | First / Last / Index / Size |  |  |  | ● | ● |  | ☐ |
| P08.S031 | Lookup offset (−1, +1, first, last) |  |  | ● | ● | ● | ● | ☐ |
| P08.S032 | Previous value recursion (`PREVIOUS_VALUE`) |  |  |  |  | ● | ● | ☐ |
| P08.S033 | Window min/max/median/stdev/var/percentile |  |  | ● |  | ● |  | ☐ |
| P08.S034 | Days since previous order per customer |  |  | ● |  |  | ● | ☐ |
| P08.S035 | Running distinct count |  |  |  | ● | ● | ● | ☐ |
| P08.S036 | Cumulative distribution / Lorenz & Gini |  |  | ● |  | ● |  | ☐ |
| P08.S037 | Ranking with ties & Top N filter by rank inside partition |  | ● | ● | ● | ● |  | ☐ |

### Stage C — Level-of-detail (LOD) expressions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S050 | FIXED at dimension | ★ |  |  | ● | ● | ● | ☐ |
| P08.S051 | FIXED with no dimension (table-scoped) | ★ |  |  | ● | ● |  | ☐ |
| P08.S052 | INCLUDE (finer than view) | ★ |  |  | ● | ● |  | ☐ |
| P08.S053 | EXCLUDE (coarser than view) | ★ |  |  | ● | ● |  | ☐ |
| P08.S054 | Nested LOD |  |  |  |  | ● |  | ☐ |
| P08.S055 | LOD × filter order of operations |  |  |  |  | ● |  | ☐ |
| P08.S056 | Order-count-per-customer histogram | ★ |  |  |  | ● |  | ☐ |
| P08.S057 | Customer acquisition cohort |  |  |  | ● | ● | ● | ☐ |
| P08.S058 | Proportional brushing (% of selection vs total) |  |  |  |  | ● |  | ☐ |
| P08.S059 | DAX equivalents via CALCULATE context transition |  |  |  | ● |  |  | ☐ |

### Stage D — Time intelligence

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S070 | YTD | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S071 | QTD | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S072 | MTD (daily grain) | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S073 | Prior period (previous month / quarter / year) | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S074 | Same period last year / YoY % | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S075 | Parallel period / shifted windows (DATEADD −3 months) |  |  |  | ● | ● |  | ☐ |
| P08.S076 | Rolling 12 months / trailing N days |  | ● | ● | ● | ● |  | ☐ |
| P08.S077 | Fiscal YTD (FY starts April) |  |  |  | ● | ● |  | ☐ |
| P08.S078 | Week-to-date with ISO weeks |  |  |  |  |  |  | ☐ |
| P08.S079 | Period-over-period with incomplete current period (prorate / compare same # of days) |  |  |  | ● | ● |  | ☐ |
| P08.S080 | Semi-additive: opening/closing balance, average balance |  |  |  | ● |  |  | ☐ |
| P08.S081 | Date-relative filter (last N complete months, anchored to a date) |  |  |  | ● | ● |  | ☐ |
| P08.S082 | Custom calendar time intelligence (4-4-5) |  |  |  | ● | ● |  | ☐ |

### Stage E — Business analytics patterns

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P08.S100 | Pareto / ABC classification (80/15/5) | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S101 | Top N with "Others" bucket | ★ |  |  | ● | ● | ● | ☐ |
| P08.S102 | Cohort retention matrix | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S103 | RFM scoring (as of 2024-06-30, excl. cancelled) | ★ | ● | ● | ● | ● |  | ☐ |
| P08.S104 | Customer lifetime value (simple: AOV × freq × margin × lifespan) |  | ● | ● | ● | ● |  | ☐ |
| P08.S105 | Basket / market-basket co-occurrence |  |  | ● |  |  | ● | ☐ |
| P08.S106 | New vs returning vs lost customers per period |  | ● | ● | ● | ● |  | ☐ |
| P08.S107 | Budget vs actual with variance & variance % |  | ● | ● | ● | ● |  | ☐ |
| P08.S108 | Price-volume-mix (PVM) bridge |  |  |  | ● | ● |  | ☐ |
| P08.S109 | Contribution / "what drove the change" decomposition |  |  |  | ● | ● |  | ☐ |
| P08.S110 | Weighted average (margin weighted by sales) |  | ● | ● | ● | ● |  | ☐ |
| P08.S111 | Ratio of sums vs sum of ratios trap |  |  |  |  |  |  | ☐ |
| P08.S112 | Dynamic segmentation (customers into bands by measure, re-evaluated with filters) |  |  |  | ● | ● |  | ☐ |
| P08.S113 | Event-in-progress (orders open on date X) |  |  |  | ● | ● |  | ☐ |
| P08.S114 | Funnel conversion rates |  |  |  | ● | ● |  | ☐ |
| P08.S115 | Inventory days-of-supply, turnover |  |  |  | ● |  |  | ☐ |
| P08.S116 | Currency conversion with as-of rate |  |  | ● | ● | ● |  | ☐ |
| P08.S117 | Allocation (top-down budget split by sales share) |  |  |  | ● | ● |  | ☐ |
| P08.S118 | Statistical process control (mean ± 3σ control limits) |  |  |  | ● | ● |  | ☐ |
| P08.S119 | Survival / time-to-event (time to second order) |  |  | ● |  |  | ● | ☐ |
| P08.S120 | Sessionization (gap > 30 min = new session) |  |  | ● |  |  | ● | ☐ |

## P09 — Statistics, Forecasting, What-If & Optimization


### Stage A — Descriptive statistics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S001 | Descriptive Statistics report | ★ | ● | ● |  |  | ● | ☐ |
| P09.S002 | Confidence level for mean |  | ● |  |  |  |  | ☐ |
| P09.S003 | Quartiles under each method | ★ | ● | ● | ● | ● |  | ☐ |
| P09.S004 | Histogram with bins (ToolPak Histogram incl. Pareto-sorted & cumulative %) |  | ● | ● |  | ● |  | ☐ |
| P09.S005 | Rank and Percentile tool |  | ● |  |  |  |  | ☐ |
| P09.S006 | Frequency tables & crosstabs with χ² |  |  | ● |  |  | ● | ☐ |
| P09.S007 | Correlation & covariance matrices |  | ● | ● |  |  |  | ☐ |
| P09.S008 | Box-and-whisker stats |  | ● |  | ● | ● |  | ☐ |
| P09.S009 | Weighted statistics |  |  | ● |  |  | ● | ☐ |
| P09.S010 | Distribution fitting (normal, lognormal, Poisson) + QQ plot |  |  | ● |  |  | ● | ☐ |

### Stage B — Inferential statistics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S020 | t-Test: two-sample, unequal variances (Welch) | ★ | ● | ● |  |  |  | ☐ |
| P09.S021 | t-Test: two-sample, equal variances | ★ | ● | ● |  |  |  | ☐ |
| P09.S022 | t-Test: paired |  | ● | ● |  |  |  | ☐ |
| P09.S023 | One-sample t-test (μ₀ = 300) |  |  | ● |  |  |  | ☐ |
| P09.S024 | z-Test two sample for means (known variances) |  | ● |  |  |  |  | ☐ |
| P09.S025 | F-Test two-sample for variances |  | ● |  |  |  |  | ☐ |
| P09.S026 | ANOVA single factor | ★ | ● | ● |  |  |  | ☐ |
| P09.S027 | ANOVA two-factor with/without replication |  | ● |  |  |  |  | ☐ |
| P09.S028 | Chi-square test of independence / goodness of fit |  | ● | ● |  |  |  | ☐ |
| P09.S029 | Non-parametric: Mann-Whitney U, Wilcoxon, Kruskal-Wallis, Kolmogorov-Smirnov, Shapiro-Wilk |  |  | ● |  |  |  | ☐ |
| P09.S030 | Fisher's exact test, McNemar, proportion z-test |  |  | ● |  |  | ● | ☐ |
| P09.S031 | Multiple comparison correction (Bonferroni, Holm, BH-FDR) |  |  | ● |  |  |  | ☐ |
| P09.S032 | A/B test calculator (sample size, power, MDE) |  |  |  |  |  | ● | ☐ |
| P09.S033 | Bootstrap confidence intervals |  |  | ● |  |  |  | ☐ |

### Stage C — Regression & modelling (statistical)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S040 | Simple linear regression (ToolPak Regression output: coefficients, SE, t, p, R², adj R², ANOVA table, residuals, standardized residuals, line-fit plot, normal probability plot) | ★ | ● | ● |  |  |  | ☐ |
| P09.S041 | Multiple linear regression | ★ | ● | ● |  |  | ● | ☐ |
| P09.S042 | Polynomial regression |  | ● | ● |  |  |  | ☐ |
| P09.S043 | Logistic regression (with odds ratios) |  |  | ● |  |  | ● | ☐ |
| P09.S044 | Regularized (ridge/lasso/elastic net) |  |  | ● |  |  | ● | ☐ |
| P09.S045 | Stepwise feature selection |  |  | ● |  |  | ● | ☐ |
| P09.S046 | Regression diagnostics: VIF, Durbin-Watson, Cook's distance, leverage, heteroscedasticity tests |  |  | ● |  |  | ● | ☐ |
| P09.S047 | Chart trendlines: linear, exponential, logarithmic, polynomial, power, moving average; show equation & R² on chart; forecast forward/backward; set intercept | ★ | ● |  | ● | ● |  | ☐ |
| P09.S048 | Trend per pane / per colour |  |  |  |  | ● |  | ☐ |

### Stage D — Forecasting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S060 | Forecast Sheet / exponential smoothing (AAA ETS) | ★ | ● |  | ● | ● |  | ☐ |
| P09.S061 | Model type choice: additive / multiplicative trend & season |  |  |  |  | ● |  | ☐ |
| P09.S062 | Describe forecast (model params, quality metrics: RMSE, MAE, MASE, MAPE, AIC) |  |  |  |  | ● |  | ☐ |
| P09.S063 | Ignore last N periods (incomplete) |  |  |  | ● | ● |  | ☐ |
| P09.S064 | ARIMA / auto-ARIMA / Prophet-like |  |  | ● | ● |  | ● | ☐ |
| P09.S065 | Seasonal decomposition (trend/season/residual) |  |  | ● |  |  | ● | ☐ |
| P09.S066 | Back-testing / holdout evaluation |  |  | ● |  |  | ● | ☐ |
| P09.S067 | Forecast on Mini (degenerate case: 6 points) |  | ● |  |  |  |  | ☐ |

### Stage E — What-if analysis

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S080 | Goal Seek | ★ | ● |  |  |  |  | ☐ |
| P09.S081 | Goal Seek on a row-level target | ★ | ● |  |  |  |  | ☐ |
| P09.S082 | Data Table (one-variable) | ★ | ● |  |  |  |  | ☐ |
| P09.S083 | Data Table (two-variable) |  | ● |  |  |  |  | ☐ |
| P09.S084 | Scenario Manager + Scenario Summary / Scenario PivotTable report | ★ | ● |  |  |  |  | ☐ |
| P09.S085 | What-if parameter driving a measure | ★ |  |  | ● | ● |  | ☐ |
| P09.S086 | Parameter actions (pick parameter value by clicking a mark) |  |  |  |  | ● |  | ☐ |
| P09.S087 | Sensitivity / tornado analysis |  |  |  |  |  | ● | ☐ |
| P09.S088 | Monte Carlo simulation |  | ● | ● |  |  | ● | ☐ |
| P09.S089 | Break-even analysis chart |  | ● |  |  | ● |  | ☐ |

### Stage F — Optimization

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S100 | Solver — Simplex LP | ★ | ● | ● |  |  | ● | ☐ |
| P09.S101 | Integer / binary constraints |  | ● |  |  |  | ● | ☐ |
| P09.S102 | GRG Nonlinear |  | ● |  |  |  |  | ☐ |
| P09.S103 | Evolutionary solver (non-smooth) |  | ● |  |  |  |  | ☐ |
| P09.S104 | Solver reports: Answer, Sensitivity (shadow prices, reduced costs), Limits |  | ● |  |  |  |  | ☐ |
| P09.S105 | Save/load solver model; multiple models per sheet |  | ● |  |  |  |  | ☐ |
| P09.S106 | Optimization loops / parameter optimization |  |  | ● |  |  |  | ☐ |

### Stage G — Analytics pane (chart-overlaid statistics)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P09.S120 | Constant line, average line, median line, min/max line, percentile line | ★ | ● |  | ● | ● |  | ☐ |
| P09.S121 | Reference band (between two values or ±σ) | ★ |  |  | ● | ● |  | ☐ |
| P09.S122 | Distribution band (confidence interval, standard deviation, quantiles) |  |  |  |  | ● |  | ☐ |
| P09.S123 | Totals & subtotals |  |  |  | ● | ● |  | ☐ |
| P09.S124 | Box plot overlay |  |  |  |  | ● |  | ☐ |
| P09.S125 | Clustering (k-means, auto k with Calinski-Harabasz) | ★ |  | ● | ● | ● |  | ☐ |
| P09.S126 | Error bars |  | ● |  | ● |  |  | ☐ |
| P09.S127 | Symmetry / X-Y constant lines, quadrant chart |  |  |  | ● | ● |  | ☐ |

## P10 — Machine Learning & Advanced Analytics


### Stage A — Feature engineering

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S001 | Join label to feature table | ★ |  | ● |  |  |  | ☐ |
| P10.S002 | Derived features (RFM, tenure, AOV, return rate, days-since-last, order velocity) | ★ |  | ● |  |  | ● | ☐ |
| P10.S003 | Date feature expansion (dow, month, is_weekend, days_to_holiday) |  |  | ● |  |  | ● | ☐ |
| P10.S004 | Categorical encoding: one-hot, ordinal, target/mean encoding (with CV to avoid leakage), frequency, hashing | ★ |  | ● |  |  | ● | ☐ |
| P10.S005 | Scaling: min-max, z-score, robust, log, Box-Cox / Yeo-Johnson | ★ |  | ● |  |  | ● | ☐ |
| P10.S006 | Binning / discretization (equal width, equal freq, MDL supervised) |  |  | ● |  |  | ● | ☐ |
| P10.S007 | Interaction & polynomial features |  |  | ● |  |  | ● | ☐ |
| P10.S008 | Text features: TF-IDF, embeddings |  |  | ● |  |  | ● | ☐ |
| P10.S009 | Lag/rolling features for time series |  |  | ● |  |  | ● | ☐ |
| P10.S010 | Feature selection: low variance filter, high correlation filter, missing-value ratio filter, chi², mutual information, RFE, backward/forward elimination |  |  | ● |  |  | ● | ☐ |
| P10.S011 | Dimensionality reduction: PCA (+ apply), LDA, t-SNE, UMAP, MDS |  |  | ● |  |  | ● | ☐ |
| P10.S012 | Imbalance handling: SMOTE, undersampling, class weights |  |  | ● |  |  | ● | ☐ |
| P10.S013 | Feature store / reusable transformation pipeline (save fitted preprocessing as a model) |  |  | ● |  |  | ● | ☐ |

### Stage B — Data partitioning & validation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S020 | Train / test split | ★ |  | ● |  |  | ● | ☐ |
| P10.S021 | Train / validation / test (3-way) |  |  | ● |  |  | ● | ☐ |
| P10.S022 | k-fold cross-validation | ★ |  | ● |  |  | ● | ☐ |
| P10.S023 | Time-based split / rolling-origin |  |  | ● |  |  | ● | ☐ |
| P10.S024 | Group-aware split (no customer in both) |  |  | ● |  |  |  | ☐ |

### Stage C — Supervised learning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S040 | Logistic regression | ★ |  | ● | ● |  | ● | ☐ |
| P10.S041 | Decision tree (CART/C4.5; gini/entropy; pruning; max depth) + tree view | ★ |  | ● |  | ● | ● | ☐ |
| P10.S042 | Random forest / tree ensemble | ★ |  | ● |  |  | ● | ☐ |
| P10.S043 | Gradient boosting (XGBoost, LightGBM, H2O GBM) | ★ |  | ● |  |  | ● | ☐ |
| P10.S044 | Naive Bayes |  |  | ● |  |  | ● | ☐ |
| P10.S045 | k-NN |  |  | ● |  |  | ● | ☐ |
| P10.S046 | SVM (linear/RBF/poly) |  |  | ● |  |  | ● | ☐ |
| P10.S047 | Neural networks (MLP, Keras/TensorFlow/ONNX deep learning) |  |  | ● |  |  | ● | ☐ |
| P10.S048 | Linear / polynomial / GLM / Poisson / gamma regression |  |  | ● |  |  | ● | ☐ |
| P10.S049 | Regression trees & ensembles |  |  | ● |  |  | ● | ☐ |
| P10.S050 | Rule induction / Fuzzy rules |  |  | ● |  |  |  | ☐ |
| P10.S051 | AutoML (algorithm + hyperparameter search, leaderboard) |  |  | ● | ● |  | ● | ☐ |
| P10.S052 | Scripted models (Python scikit-learn, R) inside workflow |  |  | ● | ● | ● | ● | ☐ |
| P10.S053 | External ML service call (Azure ML, SageMaker, Vertex, OpenAI) |  |  | ● | ● | ● | ● | ☐ |

### Stage D — Unsupervised learning

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S070 | k-Means (k chosen by elbow / silhouette / Calinski-Harabasz) | ★ |  | ● | ● | ● | ● | ☐ |
| P10.S071 | Hierarchical clustering + dendrogram |  |  | ● |  |  | ● | ☐ |
| P10.S072 | DBSCAN / OPTICS |  |  | ● |  |  |  | ☐ |
| P10.S073 | Gaussian mixture |  |  | ● |  |  | ● | ☐ |
| P10.S074 | Self-organizing maps |  |  | ● |  |  |  | ☐ |
| P10.S075 | Association rules / market basket (Apriori, FP-growth): support, confidence, lift | ★ |  | ● |  |  | ● | ☐ |
| P10.S076 | Sequential pattern mining |  |  | ● |  |  |  | ☐ |
| P10.S077 | Anomaly detection (isolation forest, one-class SVM, LOF, autoencoder) |  |  | ● | ● |  | ● | ☐ |
| P10.S078 | Cluster profiling (centroid table, cluster vs feature heat map) |  |  | ● |  | ● |  | ☐ |

### Stage E — Evaluation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S090 | Scorer: confusion matrix, accuracy, Cohen's κ, precision, recall, F1, specificity per class | ★ |  | ● |  |  | ● | ☐ |
| P10.S091 | ROC curve + AUC, PR curve + AP | ★ |  | ● |  |  | ● | ☐ |
| P10.S092 | Lift / gains chart, KS statistic |  |  | ● |  |  | ● | ☐ |
| P10.S093 | Calibration curve, Brier score |  |  | ● |  |  |  | ☐ |
| P10.S094 | Regression metrics: R², MAE, MSE, RMSE, MAPE, residual plots | ★ |  | ● |  |  | ● | ☐ |
| P10.S095 | Threshold optimization (cost matrix, max F1, Youden) |  |  | ● |  |  |  | ☐ |
| P10.S096 | Model comparison table across algorithms |  |  | ● |  |  | ● | ☐ |
| P10.S097 | Clustering metrics: silhouette, Davies-Bouldin |  |  | ● |  |  |  | ☐ |

### Stage F — Tuning & explainability

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S110 | Hyperparameter optimization: grid, random, Bayesian (TPE), hill climbing | ★ |  | ● |  |  | ● | ☐ |
| P10.S111 | Early stopping |  |  | ● |  |  |  | ☐ |
| P10.S112 | Global feature importance (permutation, gain) | ★ |  | ● | ● |  | ● | ☐ |
| P10.S113 | Local explanation: SHAP, LIME, Shapley values, counterfactuals | ★ |  | ● |  |  | ● | ☐ |
| P10.S114 | Partial dependence / ICE plots |  |  | ● |  |  | ● | ☐ |
| P10.S115 | Fairness / bias metrics per group |  |  | ● |  |  |  | ☐ |
| P10.S116 | Surrogate decision tree |  |  | ● |  |  |  | ☐ |

### Stage G — Deployment & lifecycle

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S130 | Predictor node: apply saved model to new data | ★ |  | ● |  |  | ● | ☐ |
| P10.S131 | Save / load models | ★ |  | ● |  |  | ● | ☐ |
| P10.S132 | PMML / ONNX export & import |  |  | ● |  |  | ● | ☐ |
| P10.S133 | Model as REST service |  |  | ● |  |  | ● | ☐ |
| P10.S134 | Batch scoring schedule |  |  | ● | ● |  | ● | ☐ |
| P10.S135 | Scoring inside BI (call model from a calc) |  |  |  | ● | ● |  | ☐ |
| P10.S136 | Model registry, versioning, champion/challenger |  |  | ● |  |  | ● | ☐ |
| P10.S137 | Drift monitoring & retraining trigger |  |  | ● |  |  | ● | ☐ |
| P10.S138 | Model card / documentation export |  |  | ● |  |  | ● | ☐ |

### Stage H — Deep learning & AI building blocks

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P10.S150 | Keras/TensorFlow/PyTorch network editor (layer nodes) |  |  | ● |  |  |  | ☐ |
| P10.S151 | Image classification / transfer learning |  |  | ● |  |  |  | ☐ |
| P10.S152 | LLM prompt nodes, embeddings, vector store, RAG, agents |  |  | ● |  |  | ● | ☐ |
| P10.S153 | Fine-tune small model from table |  |  | ● |  |  | ● | ☐ |

## P11 — Specialty Processing: Text, Geospatial, Time Series, Graph, Documents & Images


### Stage A — Text mining & NLP

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S001 | Strings → Documents (title, body, metadata) | ★ |  | ● |  |  |  | ☐ |
| P11.S002 | Tokenization (word, sentence; language-specific incl. CJK) | ★ |  | ● |  |  | ● | ☐ |
| P11.S003 | Preprocessing: lowercase, punctuation erasure, stop-word filter (built-in & custom lists, 12 languages), number filter, N-chars filter | ★ |  | ● |  |  | ● | ☐ |
| P11.S004 | Stemming (Porter, Snowball) / lemmatization |  |  | ● |  |  | ● | ☐ |
| P11.S005 | POS tagging, NER (person, org, location), dictionary tagger |  |  | ● |  |  | ● | ☐ |
| P11.S006 | Bag of words, term frequency, TF-IDF, document vectors | ★ |  | ● |  |  | ● | ☐ |
| P11.S007 | N-grams, keyword extraction (chi², Keygraph, RAKE) |  |  | ● |  |  | ● | ☐ |
| P11.S008 | Word cloud / tag cloud | ★ |  | ● | ● | ● |  | ☐ |
| P11.S009 | Sentiment analysis (lexicon-based & ML; AI service) | ★ |  | ● | ● |  | ● | ☐ |
| P11.S010 | Language detection |  |  | ● | ● |  | ● | ☐ |
| P11.S011 | Topic modelling (LDA) |  |  | ● |  |  | ● | ☐ |
| P11.S012 | Text classification (support ticket category) |  |  | ● |  |  | ● | ☐ |
| P11.S013 | Document similarity / clustering / dedupe |  |  | ● |  |  |  | ☐ |
| P11.S014 | Embeddings + semantic search |  |  | ● |  |  | ● | ☐ |
| P11.S015 | Translation |  | ● | ● | ● |  |  | ☐ |
| P11.S016 | Regex parsing of logs / free text into fields |  |  | ● |  |  | ● | ☐ |
| P11.S017 | Summarization / LLM extraction to columns |  | ● | ● |  |  | ● | ☐ |

### Stage B — Geospatial

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S030 | Geographic role assignment & built-in geocoding (country, state, city, postcode, airport, area code, CBSA) | ★ |  |  | ● | ● |  | ☐ |
| P11.S031 | Custom geocoding import |  |  | ● |  | ● | ● | ☐ |
| P11.S032 | Address geocoding & reverse geocoding | ★ |  | ● |  |  | ● | ☐ |
| P11.S033 | Read spatial files: Shapefile, GeoJSON, KML, TopoJSON, GeoPackage, MapInfo, Esri gdb, WKT/WKB | ★ |  | ● | ● | ● | ● | ☐ |
| P11.S034 | Create point from lat/long | ★ |  | ● |  | ● | ● | ☐ |
| P11.S035 | Lines between points / flight paths |  |  |  |  | ● | ● | ☐ |
| P11.S036 | Distance (great-circle) | ★ |  | ● |  | ● | ● | ☐ |
| P11.S037 | Buffer / radius / trade area | ★ |  | ● |  | ● | ● | ☐ |
| P11.S038 | Spatial join (point-in-polygon, intersects, within, contains) | ★ |  | ● |  | ● | ● | ☐ |
| P11.S039 | Spatial aggregation (dissolve/union polygons) |  |  | ● |  | ● | ● | ☐ |
| P11.S040 | Nearest neighbour (find nearest store per customer) |  |  | ● |  |  | ● | ☐ |
| P11.S041 | Drive-time / isochrones / routing |  |  | ● |  |  | ● | ☐ |
| P11.S042 | Spatial grids: H3 hexbin, geohash, Tableau `HEXBINX/HEXBINY` |  |  | ● |  | ● | ● | ☐ |
| P11.S043 | Coordinate reference system reprojection (EPSG:4326 ↔ 3857) |  |  | ● |  |  | ● | ☐ |
| P11.S044 | Area / perimeter / centroid / simplify |  |  | ● |  | ● | ● | ☐ |
| P11.S045 | Spatial autocorrelation (Moran's I), hot-spot (Getis-Ord) |  |  | ● |  |  |  | ☐ |
| P11.S046 | Demographic enrichment (census data join) |  |  |  |  | ● | ● | ☐ |

### Stage C — Time series processing

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S060 | Resample / aggregate to period (day → week → month) | ★ | ● | ● | ● | ● |  | ☐ |
| P11.S061 | Fill gaps / regularize series (date scaffold) | ★ |  | ● |  | ● | ● | ☐ |
| P11.S062 | Interpolation (linear / previous / next) |  |  | ● |  |  | ● | ☐ |
| P11.S063 | Lag, lead, differencing, seasonal differencing | ★ |  | ● |  |  | ● | ☐ |
| P11.S064 | Rolling statistics (window by rows vs by time span) |  |  | ● |  |  | ● | ☐ |
| P11.S065 | Seasonality / autocorrelation (ACF/PACF) plot |  |  | ● |  |  |  | ☐ |
| P11.S066 | Decomposition (STL) |  |  | ● |  |  | ● | ☐ |
| P11.S067 | Change-point detection |  |  | ● | ● |  |  | ☐ |
| P11.S068 | Time-zone-aware bucketing |  | ● | ● | ● |  |  | ☐ |
| P11.S069 | Sessionization (gap rule) |  |  | ● |  |  | ● | ☐ |
| P11.S070 | Event sequence / path analysis (Sankey of page paths) |  |  | ● | ● |  |  | ☐ |

### Stage D — Graph / network analysis

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S080 | Build graph from edge table (X18) |  |  | ● |  |  | ● | ☐ |
| P11.S081 | Centrality: degree, betweenness, closeness, PageRank |  |  | ● |  |  |  | ☐ |
| P11.S082 | Community detection |  |  | ● |  |  |  | ☐ |
| P11.S083 | Shortest path |  |  | ● |  |  | ● | ☐ |
| P11.S084 | Network visualization (force-directed) |  |  | ● | ● |  |  | ☐ |
| P11.S085 | Recursive hierarchy traversal (org chart from employees) |  | ● | ● | ● |  |  | ☐ |

### Stage E — Documents & images

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P11.S100 | PDF table extraction | ★ | ● | ● | ● |  | ● | ☐ |
| P11.S101 | PDF text extraction with layout |  |  | ● |  |  |  | ☐ |
| P11.S102 | OCR on images / scanned PDFs |  |  | ● |  |  | ● | ☐ |
| P11.S103 | Image read / metadata / resize / features |  |  | ● |  |  |  | ☐ |
| P11.S104 | Image classification (pretrained) |  |  | ● |  |  | ● | ☐ |
| P11.S105 | Barcode / QR decode |  |  |  |  |  | ● | ☐ |
| P11.S106 | Word / PowerPoint document reading & generation |  |  | ● |  |  | ● | ☐ |

## P12 — Visualization


### Stage A — Authoring paradigm

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S001 | Drag fields onto shelves / wells (Rows, Columns, Values, Legend, Axis, Tooltips, Small multiples) | ★ |  |  | ● | ● |  | ☐ |
| P12.S002 | Marks card: Color, Size, Label/Text, Detail, Tooltip, Shape, Path, Angle | ★ |  |  |  | ● |  | ☐ |
| P12.S003 | Show Me / visual recommendation from selected fields | ★ | ● |  | ● | ● |  | ☐ |
| P12.S004 | Discrete vs continuous fields (blue/green pills) → headers vs axes | ★ |  |  |  | ● |  | ☐ |
| P12.S005 | Dimension vs measure, aggregation change on pill (SUM/AVG/COUNTD/…) | ★ |  |  | ● | ● |  | ☐ |
| P12.S006 | Measure Names / Measure Values (multiple measures in one pane) |  |  |  |  | ● |  | ☐ |
| P12.S007 | Dual axis / combined axis, synchronize axis |  | ● |  | ● | ● |  | ☐ |
| P12.S008 | Mark type override (automatic, bar, line, area, square, circle, shape, text, map, pie, Gantt, polygon, density) |  |  |  |  | ● |  | ☐ |
| P12.S009 | Chart from PivotTable (PivotChart) with field buttons |  | ● |  |  |  |  | ☐ |
| P12.S010 | Chart from selected cell range with auto series detection (rows vs columns) |  | ● |  |  |  |  | ☐ |
| P12.S011 | Spec/grammar-based custom visual (Vega-Lite / Deneb, D3, Plotly, ggplot) |  |  | ● | ● | ● |  | ☐ |

### Stage B — Chart catalog

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S020 | Clustered column/bar | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S021 | Stacked column/bar | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S022 | 100% stacked column/bar | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S023 | Line (single / multi-series, markers, step line, smoothed) | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S024 | Area / stacked area / 100% area | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S025 | Combo (column + line, dual axis) | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S026 | Pie / donut | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S027 | Scatter / bubble (size, colour, play axis animation) | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S028 | Histogram | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S029 | Box & whisker | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S030 | Heat map / highlight table | ★ | ● |  | ● | ● |  | ☐ |
| P12.S031 | Treemap | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S032 | Sunburst |  | ● | ● | ● |  |  | ☐ |
| P12.S033 | Waterfall / bridge | ★ | ● |  | ● | ● |  | ☐ |
| P12.S034 | Funnel | ★ | ● |  | ● | ● |  | ☐ |
| P12.S035 | Gauge / bullet chart / KPI card / multi-row card | ★ | ● |  | ● | ● |  | ☐ |
| P12.S036 | Table & matrix / crosstab with subtotals & grand totals, stepped layout | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S037 | Filled (choropleth) map | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S038 | Symbol / bubble map | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S039 | Density / heat map on map |  |  |  | ● | ● |  | ☐ |
| P12.S040 | Shape map / custom polygons / background image map |  |  |  | ● | ● |  | ☐ |
| P12.S041 | Flow / origin-destination map |  |  |  | ● | ● |  | ☐ |
| P12.S042 | Map layers (multiple marks layers, Tableau 2020.4+) |  |  |  | ● | ● |  | ☐ |
| P12.S043 | Gantt | ★ |  |  | ● | ● |  | ☐ |
| P12.S044 | Bullet graph |  |  |  | ● | ● |  | ☐ |
| P12.S045 | Pareto chart (bars + cumulative % line) |  | ● |  | ● | ● |  | ☐ |
| P12.S046 | Radar / spider |  | ● |  | ● |  |  | ☐ |
| P12.S047 | Stock / candlestick / OHLC |  | ● |  | ● |  |  | ☐ |
| P12.S048 | Surface / 3-D / contour |  | ● |  |  |  |  | ☐ |
| P12.S049 | Ribbon chart |  |  |  | ● |  |  | ☐ |
| P12.S050 | Decomposition tree / key influencers |  |  |  | ● |  |  | ☐ |
| P12.S051 | Sankey / chord / alluvial |  |  |  | ● | ● |  | ☐ |
| P12.S052 | Slope chart, dumbbell, lollipop |  |  |  | ● | ● |  | ☐ |
| P12.S053 | Bump chart |  |  |  |  | ● |  | ☐ |
| P12.S054 | Sparklines (in-cell / in-table) |  | ● |  | ● | ● |  | ☐ |
| P12.S055 | Small multiples / trellis / facet |  |  | ● | ● | ● |  | ☐ |
| P12.S056 | Calendar heat map |  |  |  | ● | ● |  | ☐ |
| P12.S057 | Word cloud |  |  | ● | ● | ● |  | ☐ |
| P12.S058 | Violin / beeswarm / strip / jitter |  |  | ● | ● | ● |  | ☐ |
| P12.S059 | Population pyramid / butterfly |  | ● |  |  | ● |  | ☐ |
| P12.S060 | Marimekko / mosaic |  |  |  | ● | ● |  | ☐ |
| P12.S061 | Control chart (SPC) |  |  |  | ● | ● |  | ☐ |
| P12.S062 | Network / graph |  |  | ● | ● |  |  | ☐ |
| P12.S063 | Org chart / hierarchy tree |  |  | ● | ● |  |  | ☐ |
| P12.S064 | Text table / big number / multi-row card / new card visual |  | ● | ● | ● | ● |  | ☐ |
| P12.S065 | Image / web content / video tiles |  |  |  | ● | ● |  | ☐ |
| P12.S066 | Scatter matrix (SPLOM) / parallel coordinates |  |  | ● |  | ● |  | ☐ |
| P12.S067 | ROC / lift / confusion matrix views |  |  | ● |  |  |  | ☐ |
| P12.S068 | Paginated table (pixel-perfect, repeat headers) |  |  |  | ● |  |  | ☐ |
| P12.S069 | Slicer as visual (list, dropdown, between-slider, relative date, hierarchy, button/tile slicer) |  | ● |  | ● | ● |  | ☐ |

### Stage C — Encodings & mark controls

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S080 | Colour by dimension (categorical palette) and measure (sequential/diverging, stepped, centre value, reversed) | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S081 | Custom palettes, per-member colour assignment persists across sheets | ★ |  |  | ● | ● |  | ☐ |
| P12.S082 | Opacity, borders, halos, mark size slider |  |  |  |  | ● |  | ☐ |
| P12.S083 | Shape palettes & custom shapes |  | ● |  |  | ● |  | ☐ |
| P12.S084 | Data labels: show/hide, position, font, number format, show only min/max/most recent, label overlap avoidance | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S085 | Sort axis by measure / alphabetical / manual drag / by field | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S086 | Axis: range (auto/uniform/independent/fixed), log scale, reversed, tick marks, gridlines, zero line, date axis vs category axis, axis titles | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S087 | Break/gap handling on line charts (show missing values as gaps, zero, or connect) |  | ● |  | ● | ● |  | ☐ |
| P12.S088 | Binned continuous axis vs categorical axis for dates |  |  |  | ● | ● |  | ☐ |
| P12.S089 | Concatenate labels / hierarchical axis |  | ● |  | ● |  |  | ☐ |
| P12.S090 | Error bars / confidence bands |  | ● |  | ● |  |  | ☐ |
| P12.S091 | Annotations (mark, point, area) and callouts |  | ● |  | ● | ● |  | ☐ |
| P12.S092 | Rich tooltips: field list, custom text, viz-in-tooltip / report-page tooltip |  |  |  | ● | ● |  | ☐ |
| P12.S093 | Animation (play axis, transitions) |  |  |  | ● | ● |  | ☐ |

### Stage D — Formatting & theming

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S100 | Theme files (JSON) / workbook themes / chart styles & colour sets | ★ | ● |  | ● | ● |  | ☐ |
| P12.S101 | Title, subtitle, dynamic title from measure (`"Sales for " & SELECTEDVALUE(region)`) | ★ |  |  | ● | ● |  | ☐ |
| P12.S102 | Conditional formatting: background, font colour, data bars, icons, web URL, rules vs gradient vs field value | ★ | ● |  | ● | ● |  | ☐ |
| P12.S103 | Number formats (custom, K/M/B auto units, currency, %, locale) |  | ● | ● | ● | ● |  | ☐ |
| P12.S104 | Fonts, padding, borders, shadows, background images, transparency |  | ● | ● | ● | ● |  | ☐ |
| P12.S105 | Format painter |  | ● |  | ● | ● |  | ☐ |
| P12.S106 | Grid lines / zebra banding / row dividers in tables |  | ● | ● | ● | ● |  | ☐ |
| P12.S107 | Accessibility: alt text, tab order, high-contrast mode, colour-blind safe palette, screen-reader table view |  |  |  | ● | ● |  | ☐ |
| P12.S108 | Responsive visuals (auto-hide labels on resize) |  |  |  | ● |  |  | ☐ |
| P12.S109 | Localization of number/date formats per viewer locale |  |  |  | ● | ● |  | ☐ |

### Stage E — Analytics overlays (charts)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S120 | Min/max/average markers on line |  |  |  | ● | ● |  | ☐ |
| P12.S121 | Target line per category (reference line per cell / per pane) |  |  |  |  | ● |  | ☐ |
| P12.S122 | "Show missing values" / "show empty rows" |  |  |  | ● | ● |  | ☐ |
| P12.S123 | Null indicator ("1 null" badge) |  |  |  |  | ● |  | ☐ |

### Stage F — Chart interaction primitives (used by P13)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P12.S140 | Hover tooltip | ★ | ● | ● | ● | ● |  | ☐ |
| P12.S141 | Select marks (click, ctrl-click, lasso/rectangle/radial) | ★ |  |  | ● | ● |  | ☐ |
| P12.S142 | Keep only / exclude from selection | ★ |  |  | ● | ● |  | ☐ |
| P12.S143 | Drill down / up / expand next level / drill mode toggle | ★ |  |  | ● | ● |  | ☐ |
| P12.S144 | View data / see records behind a mark | ★ |  |  | ● | ● |  | ☐ |
| P12.S145 | Zoom / pan (maps & axes), map search |  |  |  | ● | ● |  | ☐ |
| P12.S146 | Create group/set from selection |  |  |  |  | ● |  | ☐ |
| P12.S147 | Focus mode / pop-out visual |  |  |  | ● | ● |  | ☐ |
| P12.S148 | Copy visual as image / copy data |  |  |  | ● | ● |  | ☐ |
| P12.S149 | Export underlying / summarized data from a visual |  |  |  | ● | ● |  | ☐ |

## P13 — Dashboards, Interactivity & Storytelling


### Stage A — Layout & containers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S001 | Canvas size presets & custom (fixed, automatic, range; 16:9, letter, custom px) | ★ |  |  | ● | ● |  | ☐ |
| P13.S002 | Tiled vs floating objects, z-order, snap-to-grid, alignment & distribution tools | ★ |  |  | ● | ● |  | ☐ |
| P13.S003 | Layout containers (horizontal/vertical), distribute evenly, padding/margins | ★ |  |  |  | ● |  | ☐ |
| P13.S004 | Grouping visuals, selection pane, layer visibility |  |  |  | ● | ● |  | ☐ |
| P13.S005 | Text boxes, images, shapes, web page object, blank/spacer, navigation buttons, download buttons | ★ |  |  | ● | ● |  | ☐ |
| P13.S006 | Multiple pages / tabs, hidden pages, page navigation | ★ | ● |  | ● | ● |  | ☐ |
| P13.S007 | Device-specific / mobile layout | ★ |  |  | ● | ● |  | ☐ |
| P13.S008 | Dashboard extensions / custom objects |  |  |  | ● | ● |  | ☐ |
| P13.S009 | Show/hide container toggle button |  |  |  | ● | ● |  | ☐ |
| P13.S010 | Templates (report templates `.pbit`, Tableau accelerators) |  |  |  | ● | ● |  | ☐ |

### Stage B — Filtering

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S020 | Filter scopes: visual / page / report(all pages) / drill-through; Tableau: this sheet / selected sheets / all using this data source / all using related data sources | ★ |  |  | ● | ● |  | ☐ |
| P13.S021 | Filter types: basic list, advanced (contains/starts with/is blank), Top N (by measure), relative date, relative time, include/exclude, wildcard, condition | ★ |  |  | ● | ● |  | ☐ |
| P13.S022 | Slicers: list, dropdown, tile/buttons, between-range slider, relative date, hierarchy slicer, single vs multi select, "select all", search box | ★ | ● |  | ● | ● |  | ☐ |
| P13.S023 | Timeline slicer | ★ | ● |  | ● | ● |  | ☐ |
| P13.S024 | Sync slicers across pages | ★ |  |  | ● |  |  | ☐ |
| P13.S025 | Quick filter display modes: single value list/dropdown/slider, multiple values list/dropdown/custom list, wildcard match, "only relevant values" vs "all values in database" vs "all values in context" | ★ |  |  |  | ● |  | ☐ |
| P13.S026 | Context filters (order of operations, Top N within context) | ★ |  |  |  | ● |  | ☐ |
| P13.S027 | Data source filters & extract filters |  |  |  |  | ● |  | ☐ |
| P13.S028 | Cascading / dependent filters |  | ● | ● | ● | ● |  | ☐ |
| P13.S029 | Filter on measure (value filter) |  | ● | ● | ● | ● |  | ☐ |
| P13.S030 | Locked / hidden filters for viewers |  |  |  | ● |  |  | ☐ |
| P13.S031 | "Apply" button on filters (deferred apply) |  |  |  | ● | ● |  | ☐ |
| P13.S032 | Persistent filters per viewer |  |  |  | ● | ● |  | ☐ |
| P13.S033 | Filter via URL parameters |  |  |  | ● | ● |  | ☐ |
| P13.S034 | Excel AutoFilter / Advanced Filter (criteria range) on grid |  | ● |  |  |  |  | ☐ |

### Stage C — Interactions between visuals

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S040 | Cross-filter vs cross-highlight (per visual pair configurable: filter / highlight / none) | ★ |  |  | ● |  |  | ☐ |
| P13.S041 | Filter action (source sheets, target sheets, run on hover/select/menu, clearing behaviour: show all/keep/exclude) | ★ |  |  |  | ● |  | ☐ |
| P13.S042 | Highlight action | ★ |  |  |  | ● |  | ☐ |
| P13.S043 | URL action (with field placeholders) | ★ |  |  | ● | ● |  | ☐ |
| P13.S044 | Go-to-sheet / page navigation action | ★ |  |  | ● | ● |  | ☐ |
| P13.S045 | Parameter actions | ★ |  |  |  | ● |  | ☐ |
| P13.S046 | Set actions (assign/add/remove values to set) | ★ |  |  |  | ● |  | ☐ |
| P13.S047 | Change-set-values on hover for drill-down-in-place |  |  |  |  | ● |  | ☐ |
| P13.S048 | Multi-select across visuals (ctrl-click) |  |  |  | ● | ● |  | ☐ |
| P13.S049 | Associative selection states (selected / possible / excluded / alternative) |  |  |  |  |  | ● | ☐ |
| P13.S050 | Selection bar showing current selections with clear |  |  |  | ● |  | ● | ☐ |

### Stage D — Drill & navigation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S060 | Drill-down / drill-up / expand-all-down / drill mode | ★ | ● |  | ● | ● |  | ☐ |
| P13.S061 | Drill-through to detail page (keep all filters option, back button, cross-report drill-through) | ★ |  |  | ● |  |  | ☐ |
| P13.S062 | Tooltip page / viz-in-tooltip | ★ |  |  | ● | ● |  | ☐ |
| P13.S063 | Bookmarks (data, display, current page, selected visuals), bookmark navigator, bookmark groups, slide-show | ★ |  |  | ● |  |  | ☐ |
| P13.S064 | Story points / data stories |  |  | ● | ● | ● |  | ☐ |
| P13.S065 | Show-as-table / underlying data |  |  |  | ● | ● |  | ☐ |
| P13.S066 | Q&A / ask a question box on dashboard |  |  |  | ● | ● |  | ☐ |
| P13.S067 | Personalize visuals (end user changes chart type/fields) |  |  |  | ● |  |  | ☐ |
| P13.S068 | Custom views / personal bookmarks |  |  |  | ● | ● |  | ☐ |
| P13.S069 | Breadcrumbs / navigation menu / page navigator visual |  |  |  | ● | ● |  | ☐ |

### Stage E — Parameters & dynamic content

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S080 | Parameter types: float/int/string/bool/date/datetime; list/range/all; dynamic list refreshed from field; default value from calc on open | ★ | ● |  | ● | ● |  | ☐ |
| P13.S081 | Swap measure via parameter | ★ |  |  | ● | ● |  | ☐ |
| P13.S082 | Swap dimension via parameter | ★ |  |  | ● | ● |  | ☐ |
| P13.S083 | Dynamic Top N via parameter | ★ |  |  | ● | ● |  | ☐ |
| P13.S084 | Dynamic reference line via parameter |  |  |  | ● | ● |  | ☐ |
| P13.S085 | Dynamic zone visibility (show/hide containers by field/parameter value) |  |  |  | ● | ● |  | ☐ |
| P13.S086 | Dynamic titles / text / images (by measure) |  |  |  | ● | ● |  | ☐ |
| P13.S087 | Conditional visibility of visuals |  |  |  | ● | ● |  | ☐ |
| P13.S088 | Calculation-group-driven formatting / measure switch |  |  |  | ● |  |  | ☐ |

### Stage G — Performance & UX on dashboards

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S100 | Performance analyzer / recording (per-visual query + render time) |  |  |  | ● | ● |  | ☐ |
| P13.S101 | Query reduction options (apply buttons, disable cross-highlight) |  |  |  | ● |  |  | ☐ |
| P13.S102 | Loading indicators, cancel long query |  | ● | ● | ● | ● |  | ☐ |
| P13.S103 | Keyboard navigation & screen reader |  |  |  | ● | ● |  | ☐ |
| P13.S104 | Undo/redo on canvas, version history |  | ● | ● | ● | ● |  | ☐ |
| P13.S105 | Dark/light mode |  |  |  | ● | ● |  | ☐ |

### Stage H — Excel-style dashboards & KNIME data apps

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P13.S120 | Slicers & timelines connected to multiple PivotTables (Report Connections) |  | ● |  |  |  |  | ☐ |
| P13.S121 | Form controls (combo box, scroll bar, option buttons, check boxes) linked to cells |  | ● |  |  |  |  | ☐ |
| P13.S122 | Camera tool / linked picture |  | ● |  |  |  |  | ☐ |
| P13.S123 | KNIME Data App (component composite view with widgets: dropdown, slider, date, file upload, refresh button, text output, re-execution on change) |  |  | ● |  |  |  | ☐ |
| P13.S124 | Widget nodes → flow variables → re-execute downstream |  |  | ● |  |  |  | ☐ |

## P14 — Spreadsheet Grid Features


### Stage A — Cells, references & recalculation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S001 | A1 and R1C1 reference styles | ★ | ● |  |  |  |  | ☐ |
| P14.S002 | Relative / absolute / mixed refs (`A1`, `$A$1`, `A$1`, `$A1`), F4 cycling | ★ | ● |  |  |  | ● | ☐ |
| P14.S003 | Cross-sheet & cross-workbook references, 3-D refs (`Sheet1:Sheet3!A1`) | ★ | ● |  |  |  |  | ☐ |
| P14.S004 | Named ranges (workbook/sheet scope), named constants, named formulas | ★ | ● |  |  |  |  | ☐ |
| P14.S005 | Structured references to Tables (`tblOrders[@qty]`, `tblOrders[#Totals]`) | ★ | ● |  |  |  |  | ☐ |
| P14.S006 | Dynamic array spill & `#` spill reference | ★ | ● |  |  |  | ● | ☐ |
| P14.S007 | Automatic vs manual calc, F9, iterative calculation (circular refs with max iterations/change) | ★ | ● |  |  |  |  | ☐ |
| P14.S008 | Volatile functions recalc rules (NOW, RAND, OFFSET, INDIRECT) |  | ● |  |  |  |  | ☐ |
| P14.S009 | Multi-threaded calc / large-sheet perf (1M rows × 20 cols) |  | ● |  |  |  |  | ☐ |
| P14.S010 | Precision as displayed / 15-digit precision limit |  | ● |  |  |  |  | ☐ |
| P14.S011 | 1900 vs 1904 date system; 1900 leap-year bug (serial 60 = 1900-02-29) |  | ● |  |  |  |  | ☐ |
| P14.S012 | Array formulas (legacy CSE) |  | ● |  |  |  |  | ☐ |
| P14.S013 | External links / edit links / break links |  | ● |  |  |  |  | ☐ |

### Stage B — Editing productivity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S020 | Autofill (series: numbers, dates by day/weekday/month/year, custom lists, growth trend) | ★ | ● |  |  |  | ● | ☐ |
| P14.S021 | Flash Fill | ★ | ● |  |  |  |  | ☐ |
| P14.S022 | Copy / paste special (values, formats, formulas, transpose, skip blanks, operations add/multiply, paste link, column widths) | ★ | ● |  |  |  | ● | ☐ |
| P14.S023 | Find & replace (in formulas/values/comments, match case, whole cell, wildcards `* ? ~`, formats) | ★ | ● |  |  |  | ● | ☐ |
| P14.S024 | Go To Special (blanks, constants, formulas, errors, visible cells only, row differences) | ★ | ● |  |  |  |  | ☐ |
| P14.S025 | Insert/delete rows/cols/cells with shift, hide/unhide, group/outline (+/−) |  | ● |  |  |  | ● | ☐ |
| P14.S026 | Freeze panes, split window, new window/arrange, zoom | ★ | ● |  |  |  | ● | ☐ |
| P14.S027 | Text to Columns |  | ● |  |  |  |  | ☐ |
| P14.S028 | Remove Duplicates (grid) |  | ● |  |  |  |  | ☐ |
| P14.S029 | Sort (multi-level, by colour/icon, left-to-right, custom list) |  | ● |  |  |  |  | ☐ |
| P14.S030 | AutoFilter (text/number/date filters, by colour, search, top 10, above average) | ★ | ● |  |  |  | ● | ☐ |
| P14.S031 | Advanced Filter (criteria range, unique records only, copy to another location) |  | ● |  |  |  |  | ☐ |
| P14.S032 | Subtotal (Data → Subtotal) with outline levels |  | ● |  |  |  |  | ☐ |
| P14.S033 | Consolidate (by position / category across sheets) |  | ● |  |  |  |  | ☐ |
| P14.S034 | Status bar aggregates (sum, average, count, min, max) on selection |  | ● |  |  |  | ● | ☐ |
| P14.S035 | Quick Analysis (formatting, charts, totals, tables, sparklines) |  | ● |  |  |  |  | ☐ |
| P14.S036 | Cell styles, number formats (custom `0.0,,"M"`, `[Red]`, conditional sections `[>1000]`), merge/center, wrap, orientation, borders |  | ● |  |  |  | ● | ☐ |
| P14.S037 | Comments (threaded) & notes, @mentions |  | ● |  |  |  | ● | ☐ |
| P14.S038 | Hyperlinks, images in cells (`IMAGE()`), checkboxes in cells |  | ● |  |  |  | ● | ☐ |
| P14.S039 | Spell check, thesaurus, translate |  | ● |  |  |  |  | ☐ |
| P14.S040 | Keyboard shortcuts parity (Ctrl+Arrow, Ctrl+Shift+L, Alt+=, Ctrl+T, F2, F4…) |  | ● |  |  |  |  | ☐ |

### Stage C — Excel Tables

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S050 | Format as Table (Ctrl+T), table name, header row, banded rows | ★ | ● |  |  |  |  | ☐ |
| P14.S051 | Calculated column auto-fill | ★ | ● |  |  |  |  | ☐ |
| P14.S052 | Total row with per-column aggregate dropdown (uses SUBTOTAL) | ★ | ● |  |  |  |  | ☐ |
| P14.S053 | Auto-expand on paste/typing |  | ● |  |  |  |  | ☐ |
| P14.S054 | Table slicers |  | ● |  |  |  |  | ☐ |
| P14.S055 | Convert to range / resize table |  | ● |  |  |  |  | ☐ |

### Stage D — Data validation & protection

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S060 | Data validation types: any, whole number, decimal, list (static / range / dynamic spill), date, time, text length, custom formula | ★ | ● |  |  |  | ● | ☐ |
| P14.S061 | Input message & error alert (stop/warning/information) |  | ● |  |  |  |  | ☐ |
| P14.S062 | Circle invalid data |  | ● |  |  |  |  | ☐ |
| P14.S063 | Dependent dropdowns (INDIRECT / FILTER) |  | ● |  |  |  |  | ☐ |
| P14.S064 | Protect sheet (allow specific actions), lock/unlock cells, allow edit ranges, protect workbook structure, file encryption | ★ | ● |  |  |  | ● | ☐ |
| P14.S065 | Hide formulas |  | ● |  |  |  |  | ☐ |
| P14.S066 | Sensitivity labels |  | ● |  | ● |  |  | ☐ |

### Stage E — Conditional formatting

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S070 | Highlight cell rules (>, <, between, equal, text contains, date occurring, duplicate/unique) | ★ | ● |  |  |  | ● | ☐ |
| P14.S071 | Top/bottom rules (top 10 items/%, above/below average) | ★ | ● |  |  |  |  | ☐ |
| P14.S072 | Data bars (gradient/solid, negative axis), colour scales (2/3-colour), icon sets (thresholds by number/percent/percentile/formula) | ★ | ● |  |  |  | ● | ☐ |
| P14.S073 | Formula-based rule (`=$K2="Cancelled"` → grey row) | ★ | ● |  |  |  | ● | ☐ |
| P14.S074 | Rule manager: precedence, stop if true, applies-to ranges |  | ● |  |  |  |  | ☐ |

### Stage F — PivotTables & PivotCharts

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S080 | Create PivotTable from range/table/data model/external | ★ | ● |  |  |  | ● | ☐ |
| P14.S081 | Rows / Columns / Values / Filters areas; multiple value fields; Σ Values position | ★ | ● |  |  |  |  | ☐ |
| P14.S082 | Value field settings: Sum/Count/Average/Max/Min/Product/Count Numbers/StdDev/Var, **Distinct Count** (data model only) | ★ | ● |  |  |  |  | ☐ |
| P14.S083 | Show Values As (P08.S008) | ★ | ● |  |  |  |  | ☐ |
| P14.S084 | Grouping: dates (years/quarters/months/days), numbers (start/end/by), manual selection groups | ★ | ● |  |  |  |  | ☐ |
| P14.S085 | Calculated field & calculated item | ★ | ● |  |  |  |  | ☐ |
| P14.S086 | Report layout (compact/outline/tabular), repeat item labels, blank rows, subtotals top/bottom/off, grand totals on/off |  | ● |  |  |  |  | ☐ |
| P14.S087 | Sort & filter in pivot (label filter, value filter, top 10) |  | ● |  |  |  |  | ☐ |
| P14.S088 | Drill-down (double-click value → new sheet with records) |  | ● |  |  |  |  | ☐ |
| P14.S089 | Show report filter pages |  | ● |  |  |  |  | ☐ |
| P14.S090 | Refresh, refresh on open, change data source, preserve formatting |  | ● |  |  |  |  | ☐ |
| P14.S091 | GETPIVOTDATA auto-generation |  | ● |  |  |  |  | ☐ |
| P14.S092 | PivotTable from Power Pivot model with measures (DAX), KPIs, hierarchies |  | ● |  | ● |  |  | ☐ |
| P14.S093 | Convert pivot to CUBE formulas |  | ● |  |  |  |  | ☐ |
| P14.S094 | Recommended PivotTables |  | ● |  |  |  |  | ☐ |
| P14.S095 | Pivot styles |  | ● |  |  |  |  | ☐ |

### Stage G — Collaboration & file behaviour

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P14.S100 | Real-time co-authoring with presence |  | ● |  |  |  | ● | ☐ |
| P14.S101 | Version history / restore |  | ● |  |  |  | ● | ☐ |
| P14.S102 | Sheet views (personal filter/sort without affecting others) |  | ● |  |  |  |  | ☐ |
| P14.S103 | Track changes / show changes |  | ● |  |  |  |  | ☐ |
| P14.S104 | Inspect document, accessibility checker |  | ● |  |  |  |  | ☐ |
| P14.S105 | Print setup (areas, titles, page breaks, headers/footers, fit to page) & PDF export |  | ● |  |  |  |  | ☐ |
| P14.S106 | File formats: xlsx/xlsm/xlsb/xls/csv/ods/pdf/xps/html |  | ● |  |  |  |  | ☐ |

## P15 — Workflow Orchestration & Automation


### Stage A — Visual DAG fundamentals

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S001 | Node/tool palette with search, favourites, recently used | ★ |  | ● |  | ● | ● | ☐ |
| P15.S002 | Drag-connect ports; typed ports (data table, model, flow variable, DB connection, image, PMML) with incompatible-port prevention | ★ |  | ● |  |  | ● | ☐ |
| P15.S003 | Node states: not configured (red) / configured (yellow) / executed (green) / error / warning | ★ |  | ● |  | ● | ● | ☐ |
| P15.S004 | Execute node / execute all / execute to here / cancel / reset | ★ |  | ● |  | ● | ● | ☐ |
| P15.S005 | Inspect output at every port (data, spec, flow variables) | ★ |  | ● |  | ● | ● | ☐ |
| P15.S006 | Node annotations, workflow annotations (colour boxes), node labels |  |  | ● |  | ● | ● | ☐ |
| P15.S007 | Auto-layout, alignment, grid snapping, minimap |  |  | ● |  |  | ● | ☐ |
| P15.S008 | Copy/paste nodes between workflows (with config) |  |  | ● |  | ● | ● | ☐ |
| P15.S009 | Node descriptions / help panel |  |  | ● |  |  | ● | ☐ |
| P15.S010 | Streaming execution (row-wise between nodes) vs batch |  |  | ● |  |  | ● | ☐ |
| P15.S011 | Parallel branch execution |  |  | ● |  |  | ● | ☐ |
| P15.S012 | Caching per node (KNIME memory/disk, Alteryx Cache & Run) |  |  | ● |  |  | ● | ☐ |

### Stage B — Reuse & modularity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S020 | Metanode (collapse sub-graph) | ★ |  | ● |  | ● | ● | ☐ |
| P15.S021 | Component (encapsulated, configurable dialog, own view, versioned, shareable) | ★ | ● | ● | ● | ● | ● | ☐ |
| P15.S022 | Linked/shared components with update notifications | ★ |  | ● |  |  |  | ☐ |
| P15.S023 | Standard macro / batch macro / iterative macro / location optimizer macro |  |  |  |  |  | ● | ☐ |
| P15.S024 | Call workflow (sub-workflow invocation, local or remote) |  |  | ● |  |  | ● | ☐ |
| P15.S025 | Templates / starter workflows |  |  | ● |  | ● | ● | ☐ |
| P15.S026 | Prep flows reused as steps in other flows |  |  |  |  | ● |  | ☐ |

### Stage C — Flow variables & parameters

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S040 | Create flow variable (string/int/double/bool/date/path/credentials) | ★ | ● | ● | ● |  | ● | ☐ |
| P15.S041 | Override any node setting with a variable | ★ |  | ● |  |  | ● | ☐ |
| P15.S042 | Table row → variables; variables → table row | ★ |  | ● |  |  |  | ☐ |
| P15.S043 | Variable expressions / string manipulation on variables |  |  | ● |  |  | ● | ☐ |
| P15.S044 | Global (workflow) variables, environment-specific values (dev/test/prod) |  | ● | ● | ● |  | ● | ☐ |
| P15.S045 | Credentials as variables (never shown in logs) |  |  | ● |  |  | ● | ☐ |
| P15.S046 | Configuration nodes / widgets exposed as component dialog |  |  | ● |  |  |  | ☐ |
| P15.S047 | Run-time prompts (analytic app inputs) |  |  | ● |  |  | ● | ☐ |

### Stage D — Control flow

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S060 | Counting loop (N iterations) | ★ |  | ● |  |  | ● | ☐ |
| P15.S061 | Chunk loop (process table in chunks of N rows) | ★ |  | ● |  |  |  | ☐ |
| P15.S062 | Group loop (one iteration per group) | ★ |  | ● |  |  | ● | ☐ |
| P15.S063 | Table-row-to-variable loop (one iteration per row of a control table) | ★ |  | ● |  |  | ● | ☐ |
| P15.S064 | Column list loop |  |  | ● |  |  |  | ☐ |
| P15.S065 | Recursive loop (output fed back as input; stop condition) |  |  | ● |  |  | ● | ☐ |
| P15.S066 | Generic loop with variable condition (while) |  |  | ● |  |  |  | ☐ |
| P15.S067 | Loop end collectors: concatenate, by column, variable, conditional |  |  | ● |  |  |  | ☐ |
| P15.S068 | Parallel chunk loop |  |  | ● |  |  |  | ☐ |
| P15.S069 | Parameter optimization loop / feature selection loop / cross-validation loop |  |  | ● |  |  |  | ☐ |
| P15.S070 | IF switch / CASE switch (activate one branch) + End IF / End CASE | ★ |  | ● |  |  | ● | ☐ |
| P15.S071 | Empty table switch |  |  | ● |  |  |  | ☐ |
| P15.S072 | Inactive branch semantics (downstream of inactive branch skipped, not failed) |  |  | ● |  |  |  | ☐ |
| P15.S073 | Wait / timer / file-exists trigger |  |  | ● |  |  | ● | ☐ |

### Stage E — Error handling

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S080 | Try / Catch errors (with default fallback output and error message variables) | ★ |  | ● |  |  |  | ☐ |
| P15.S081 | Breakpoint (stop when condition) |  |  | ● |  |  | ● | ☐ |
| P15.S082 | Fail on DQ error severity |  |  | ● |  |  | ● | ☐ |
| P15.S083 | Retry with backoff |  |  | ● | ● |  | ● | ☐ |
| P15.S084 | Warnings vs errors, error log with node path |  | ● | ● | ● | ● |  | ☐ |
| P15.S085 | Partial results & resume from failed node |  |  | ● |  | ● |  | ☐ |

### Stage F — Scripting & extensibility

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S100 | Python script node (input tables → output tables, conda env management) | ★ | ● | ● | ● | ● | ● | ☐ |
| P15.S101 | R script node |  | ● | ● | ● | ● | ● | ☐ |
| P15.S102 | Java / JavaScript snippet |  |  | ● |  |  |  | ☐ |
| P15.S103 | SQL executor over tables |  |  | ● |  |  | ● | ☐ |
| P15.S104 | Command-line execution |  |  | ● |  |  | ● | ☐ |
| P15.S105 | Custom node/tool SDK (Python-based nodes, Java, HTML GUI SDK) |  |  | ● |  |  | ● | ☐ |
| P15.S106 | VBA macros, macro recorder, UDFs, events (Worksheet_Change) |  | ● |  |  |  |  | ☐ |
| P15.S107 | Office Scripts (TypeScript) + Power Automate |  | ● |  |  |  |  | ☐ |
| P15.S108 | Python in Excel (`=PY()`) |  | ● |  |  |  |  | ☐ |
| P15.S109 | Apps Script |  |  |  |  |  | ● | ☐ |
| P15.S110 | Tableau Extensions API / Hyper API / REST API / Metadata API |  |  |  |  | ● |  | ☐ |
| P15.S111 | Power BI REST API / XMLA endpoint / Semantic Link (sempy) |  |  |  | ● |  |  | ☐ |

### Stage G — Scheduling & deployment of workflows

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P15.S120 | Schedule (cron-like, timezone, calendar, business days) | ★ |  | ● | ● | ● | ● | ☐ |
| P15.S121 | Event triggers (file arrival, upstream success, webhook, API call) | ★ |  | ● | ● |  | ● | ☐ |
| P15.S122 | Dependency chains between flows/jobs |  |  |  | ● | ● |  | ☐ |
| P15.S123 | Run history, logs, duration, row counts per run |  | ● | ● | ● | ● |  | ☐ |
| P15.S124 | Execution environments (local, server, cloud, Spark/Databricks) |  |  | ● |  | ● | ● | ☐ |
| P15.S125 | Run-as / service accounts / secrets |  | ● | ● | ● | ● |  | ☐ |
| P15.S126 | Notifications on success/failure (email, Teams, Slack, webhook) |  | ● | ● | ● | ● |  | ☐ |
| P15.S127 | Workflow as REST service (sync/async jobs) |  |  | ● |  |  | ● | ☐ |
| P15.S128 | Batch execution from CLI / headless |  |  | ● |  | ● | ● | ☐ |
| P15.S129 | Concurrency limits & queues |  |  | ● |  |  | ● | ☐ |
| P15.S130 | Workflow versioning, compare/diff two versions |  |  | ● |  |  | ● | ☐ |
| P15.S131 | Data pipelines/ETL orchestration (copy activity, notebooks, dataflow Gen2) |  |  |  | ● |  |  | ☐ |

## P16 — Output, Publishing, Sharing & Embedding


### Stage A — Data writers

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S001 | CSV writer | ★ | ● | ● | ● | ● |  | ☐ |
| P16.S002 | Excel writer | ★ |  | ● | ● | ● | ● | ☐ |
| P16.S003 | Excel cell-level writer / formatting (KNIME Excel Cell Formatter, Alteryx Render) |  |  | ● |  |  | ● | ☐ |
| P16.S004 | Parquet / Avro / ORC / JSON / NDJSON / XML / Arrow writers | ★ |  | ● |  | ● | ● | ☐ |
| P16.S005 | Database writer | ★ |  | ● |  | ● | ● | ☐ |
| P16.S006 | Bulk loaders (Snowflake COPY, BigQuery load, Redshift COPY) |  |  | ● |  |  | ● | ☐ |
| P16.S007 | Hyper extract writer / publish data source |  |  | ● |  | ● | ● | ☐ |
| P16.S008 | Push to Power BI dataset / OneLake / Lakehouse tables |  |  | ● | ● |  | ● | ☐ |
| P16.S009 | Cloud storage writers (S3, ADLS, GCS, SharePoint) |  |  | ● | ● |  | ● | ☐ |
| P16.S010 | Write-back from report (users edit values in a dashboard → DB) |  |  |  | ● | ● |  | ☐ |
| P16.S011 | Model writers (PMML/ONNX/pickle) |  |  | ● |  |  | ● | ☐ |
| P16.S012 | Image / chart file writer (PNG/SVG/PDF) |  |  | ● |  |  | ● | ☐ |
| P16.S013 | Email with attachments |  |  | ● | ● |  | ● | ☐ |
| P16.S014 | Dynamic output file names from field values (one file per region) |  |  | ● |  | ● | ● | ☐ |
| P16.S015 | Write SCD2 / incremental append with watermark |  |  | ● | ● |  | ● | ☐ |

### Stage B — Reports & document generation

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S030 | Export dashboard to PDF (current view / all pages / with filters applied / hidden pages excluded) | ★ | ● |  | ● | ● |  | ☐ |
| P16.S031 | Export to PowerPoint (live/linked or static image per page) | ★ |  |  | ● | ● |  | ☐ |
| P16.S032 | Export to image (PNG) / crosstab to Excel / data to CSV | ★ |  |  | ● | ● |  | ☐ |
| P16.S033 | Export underlying / summarized data from visual with limits (150k / 30k rows) | ★ |  |  | ● | ● |  | ☐ |
| P16.S034 | Paginated (pixel-perfect) reports: header/footer, page numbers, groups with page breaks, parameters, subreports, Report Builder |  |  | ● | ● |  | ● | ☐ |
| P16.S035 | Print layout / print to PDF of workbook |  | ● |  |  | ● |  | ☐ |
| P16.S036 | Word/PowerPoint generation from templates with placeholders |  |  | ● |  |  | ● | ☐ |
| P16.S037 | Analyze in Excel (connect pivot to published model) |  |  |  | ● |  |  | ☐ |
| P16.S038 | Live PowerPoint embed (live interactive report in slides) |  |  |  | ● |  |  | ☐ |

### Stage C — Publishing & content management

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S050 | Publish report/workbook to server/cloud workspace/project | ★ |  | ● | ● | ● | ● | ☐ |
| P16.S051 | Workspaces / projects / folders with roles (Admin, Member, Contributor, Viewer; Creator/Explorer/Viewer) | ★ |  |  | ● | ● |  | ☐ |
| P16.S052 | Apps / audiences (package content for consumers) | ★ |  |  | ● | ● |  | ☐ |
| P16.S053 | Embed credentials vs prompt user |  |  |  | ● | ● |  | ☐ |
| P16.S054 | Scheduled data refresh for published content | ★ |  | ● | ● | ● | ● | ☐ |
| P16.S055 | Deployment pipelines (Dev → Test → Prod) with rules (swap data source per stage) & compare |  |  | ● | ● | ● |  | ☐ |
| P16.S056 | Content endorsement (promoted, certified) |  |  |  | ● | ● |  | ☐ |
| P16.S057 | Favourites, recents, search, collections, tags |  |  |  | ● | ● |  | ☐ |
| P16.S058 | Usage metrics per report (views, viewers, load time) |  |  |  | ● | ● |  | ☐ |
| P16.S059 | Templates / template apps |  |  |  | ● | ● |  | ☐ |
| P16.S060 | Shared dashboards (pinned tiles from multiple reports, Q&A tile) |  |  |  | ● |  |  | ☐ |
| P16.S061 | Metrics / scorecards / goals with check-ins and status rules |  |  |  | ● | ● |  | ☐ |
| P16.S062 | Mobile apps (offline, annotate & share, push notifications) |  |  |  | ● | ● |  | ☐ |
| P16.S063 | Teams/Slack/SharePoint integration (tabs, link unfurl, share chart in chat) |  |  |  | ● | ● |  | ☐ |

### Stage D — Distribution

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S080 | Share link (people in org / specific people / anyone with link) with permission options (reshare, build) | ★ | ● |  | ● | ● | ● | ☐ |
| P16.S081 | Subscriptions (email snapshot on schedule or after refresh; with current filters; attachment PDF/PPT/PNG; to others) | ★ |  |  | ● | ● |  | ☐ |
| P16.S082 | Data-driven alerts (threshold on KPI/card/gauge; frequency) | ★ |  |  | ● | ● |  | ☐ |
| P16.S083 | Dynamic per-recipient subscriptions (filters by recipient field) |  |  |  | ● | ● |  | ☐ |
| P16.S084 | Burst distribution (one report per region via loop) |  |  | ● | ● |  | ● | ☐ |
| P16.S085 | Comments with @mentions on reports |  |  |  | ● | ● |  | ☐ |
| P16.S086 | Publish to web (public, anonymous) with admin control |  |  |  | ● | ● |  | ☐ |

### Stage E — Embedding & APIs

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P16.S100 | Secure embed in internal portal (SSO, iframe) | ★ |  |  | ● | ● |  | ☐ |
| P16.S101 | App-owns-data / embed for customers with token generation and RLS identity | ★ |  |  | ● | ● |  | ☐ |
| P16.S102 | JavaScript embedding API: set filters, listen to events (selection, page change), export, bookmarks |  |  |  | ● | ● |  | ☐ |
| P16.S103 | Web components / React components for embedding |  |  |  | ● | ● |  | ☐ |
| P16.S104 | REST APIs for content management, refresh trigger, export-to-file, user management |  |  | ● | ● | ● | ● | ☐ |
| P16.S105 | Query API over semantic model (XMLA / DAX execute queries / VizQL Data Service / Looker API / semantic layer SQL) |  |  |  | ● | ● | ● | ☐ |
| P16.S106 | Workflow as REST endpoint with JSON input/output |  |  | ● |  |  | ● | ☐ |
| P16.S107 | Webhooks on events (refresh complete, content published) |  |  |  | ● | ● |  | ☐ |
| P16.S108 | White-labelling / custom theming of embedded experience |  |  |  | ● | ● |  | ☐ |

## P17 — Governance, Security & Collaboration


### Stage A — Authentication & identity

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S001 | SSO (SAML, OIDC, Entra ID/Azure AD, Okta) | ★ |  | ● | ● | ● | ● | ☐ |
| P17.S002 | Users, groups, group sync (SCIM / AD) | ★ | ● | ● | ● | ● |  | ☐ |
| P17.S003 | Service principals / bot accounts / personal access tokens |  |  | ● | ● | ● |  | ☐ |
| P17.S004 | MFA, conditional access, IP allow-lists |  |  |  | ● | ● |  | ☐ |
| P17.S005 | Guest / external users (B2B) |  |  |  | ● | ● |  | ☐ |
| P17.S006 | Multi-tenancy / sites |  |  |  | ● | ● |  | ☐ |

### Stage B — Authorization: content permissions

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S020 | Role-based workspace/project permissions | ★ |  | ● | ● | ● | ● | ☐ |
| P17.S021 | Item-level permissions (view, edit, share, download, web edit, build/reuse model) | ★ |  |  | ● | ● |  | ☐ |
| P17.S022 | Permission inheritance & locked project permissions |  |  |  |  | ● |  | ☐ |
| P17.S023 | Effective-permission viewer ("who can see this and why") |  |  |  | ● | ● |  | ☐ |
| P17.S024 | Download/export restrictions per item |  |  |  | ● | ● |  | ☐ |

### Stage C — Data security

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S040 | Static RLS role | ★ | ● |  | ● | ● | ● | ☐ |
| P17.S041 | Dynamic RLS via security table + `USERPRINCIPALNAME()` / `USERNAME()` / `ISMEMBEROF()` | ★ |  |  | ● | ● | ● | ☐ |
| P17.S042 | RLS on orphan facts | ★ |  |  |  |  |  | ☐ |
| P17.S043 | Hierarchical RLS (manager sees reports' data via PATHCONTAINS) |  |  |  | ● |  |  | ☐ |
| P17.S044 | "View as role" / "View as user" testing |  |  |  | ● | ● |  | ☐ |
| P17.S045 | Object-level security (hide table/column) |  |  |  | ● | ● |  | ☐ |
| P17.S046 | Column masking / dynamic data masking |  |  |  | ● |  | ● | ☐ |
| P17.S047 | Data policies on virtual connections |  |  |  |  | ● |  | ☐ |
| P17.S048 | RLS in DirectQuery passed to source (single sign-on to DB) |  |  |  | ● | ● |  | ☐ |
| P17.S049 | Sensitivity labels (MIP) inherited down to exports |  | ● |  | ● |  |  | ☐ |
| P17.S050 | Encryption at rest / BYOK, data residency |  |  |  | ● | ● |  | ☐ |
| P17.S051 | PII detection & classification of columns |  |  | ● | ● |  | ● | ☐ |

### Stage D — Lineage, catalog & metadata

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S060 | End-to-end lineage graph (source → dataflow → model → report → dashboard → app) | ★ |  | ● | ● | ● |  | ☐ |
| P17.S061 | Column-level lineage & impact analysis ("what breaks if I drop `discount`?") | ★ |  |  | ● | ● |  | ☐ |
| P17.S062 | Data catalog: search, descriptions, owners, tags, glossary terms |  |  | ● | ● | ● |  | ☐ |
| P17.S063 | Data quality warnings on assets (stale, deprecated, sensitive, under maintenance) |  |  |  |  | ● |  | ☐ |
| P17.S064 | Certification / endorsement workflow |  |  |  | ● | ● |  | ☐ |
| P17.S065 | Freshness metadata ("data as of …") shown on report |  |  |  | ● | ● |  | ☐ |
| P17.S066 | Metadata API / scanner API |  |  |  | ● | ● |  | ☐ |

### Stage E — Audit & compliance

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S080 | Activity / audit log (view, export, share, edit, refresh, permission change) | ★ |  | ● | ● | ● |  | ☐ |
| P17.S081 | Admin portal: tenant settings, feature switches, capacity management |  |  |  | ● | ● |  | ☐ |
| P17.S082 | Usage analytics / adoption dashboards |  |  |  | ● | ● |  | ☐ |
| P17.S083 | Data retention & deletion (GDPR right to erasure) |  | ● | ● | ● | ● |  | ☐ |
| P17.S084 | Workflow run provenance (input hashes, versions, parameters per run) |  |  | ● |  |  | ● | ☐ |

### Stage F — Versioning & change management

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S100 | Version history with restore | ★ | ● | ● | ● | ● | ● | ☐ |
| P17.S101 | Git integration (text-based project formats) | ★ |  | ● | ● | ● | ● | ☐ |
| P17.S102 | Branching / merge for semantic models & reports |  |  |  | ● |  | ● | ☐ |
| P17.S103 | Compare two versions of a workflow / report |  |  | ● |  | ● |  | ☐ |
| P17.S104 | Promotion with approval gates |  |  | ● | ● |  | ● | ☐ |
| P17.S105 | Developer mode / sandbox |  |  |  | ● |  | ● | ☐ |
| P17.S106 | Automated tests on models (BPA rules, DAX unit tests, data tests) |  |  |  | ● |  | ● | ☐ |

### Stage G — Collaboration

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P17.S120 | Comments on reports/visuals with @mentions and threads | ★ | ● |  | ● | ● | ● | ☐ |
| P17.S121 | Real-time co-authoring | ★ | ● |  | ● |  | ● | ☐ |
| P17.S122 | Annotations on charts saved per user/shared |  |  |  | ● | ● |  | ☐ |
| P17.S123 | Workflow sharing via hub / gallery, with ratings and descriptions |  |  | ● |  |  | ● | ☐ |
| P17.S124 | Request access flow |  |  |  | ● | ● |  | ☐ |
| P17.S125 | Notifications center |  |  |  | ● | ● |  | ☐ |
| P17.S126 | Presence indicators |  | ● |  |  |  | ● | ☐ |

## P18 — Performance & Scale


### Stage B — Engine features

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S001 | In-memory columnar compressed storage (dictionary/RLE encoding) | ★ |  |  | ● | ● | ● | ☐ |
| P18.S002 | Extracts / imported snapshots vs live/DirectQuery mode toggle | ★ |  |  | ● | ● |  | ☐ |
| P18.S003 | Query folding / pushdown of transformations to source | ★ | ● | ● | ● | ● | ● | ☐ |
| P18.S004 | Incremental refresh (range parameters, refresh last N days, archive N years, detect data changes) | ★ |  | ● | ● | ● | ● | ☐ |
| P18.S005 | Partitions (manual, by date) & partial refresh |  |  |  | ● | ● |  | ☐ |
| P18.S006 | Aggregation tables (user-defined & automatic) with transparent query redirection | ★ |  |  | ● | ● | ● | ☐ |
| P18.S007 | Materialized views / derived tables / PDTs |  |  |  | ● |  | ● | ☐ |
| P18.S008 | Result caching (query cache, visual cache), cache invalidation on refresh | ★ |  |  | ● | ● | ● | ☐ |
| P18.S009 | Dual storage mode / hybrid tables |  |  |  | ● |  |  | ☐ |
| P18.S010 | Direct Lake (read Delta/Parquet directly) |  |  |  | ● |  |  | ☐ |
| P18.S011 | Large dataset storage format / scale-out read replicas |  |  |  | ● |  |  | ☐ |
| P18.S012 | Parallel / multi-threaded execution of workflow nodes |  |  | ● |  |  | ● | ☐ |
| P18.S013 | Spark / Databricks pushdown for workflows |  |  | ● |  |  | ● | ☐ |
| P18.S014 | Streaming / chunked processing for data larger than memory |  |  | ● |  |  | ● | ☐ |
| P18.S015 | Sampling mode while designing, full run on execute |  |  | ● |  | ● | ● | ☐ |
| P18.S016 | Column pruning & predicate pushdown on Parquet/DB |  | ● | ● | ● | ● |  | ☐ |
| P18.S017 | Data reduction: remove unused columns, reduce cardinality (split datetime), integer keys |  |  |  | ● | ● |  | ☐ |
| P18.S018 | Hide unused fields before extract |  |  |  |  | ● |  | ☐ |
| P18.S019 | Query reduction & batching of visual queries |  |  |  | ● | ● |  | ☐ |
| P18.S020 | Capacity/back-end autoscale |  |  |  | ● | ● |  | ☐ |

### Stage C — Diagnostics

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S040 | Performance analyzer (per visual: DAX query, visual display, other) | ★ |  |  | ● |  |  | ☐ |
| P18.S041 | Performance recording (Tableau): query, layout, render events timeline | ★ |  |  |  | ● |  | ☐ |
| P18.S042 | Query diagnostics (Power Query step timings, folding info) |  | ● |  | ● |  |  | ☐ |
| P18.S043 | Model size analyzer (VertiPaq Analyzer: per-column size, cardinality, encoding) |  |  |  | ● |  |  | ☐ |
| P18.S044 | Workflow node timing / profiling |  |  | ● |  |  | ● | ☐ |
| P18.S045 | Execution plan view for in-DB / DirectQuery SQL |  |  | ● | ● |  | ● | ☐ |
| P18.S046 | Workbook optimizer (best-practice advisor) |  |  |  | ● | ● |  | ☐ |
| P18.S047 | Refresh history with durations & failures |  |  | ● | ● | ● |  | ☐ |

### Stage D — Scale correctness tests (results must equal Mini semantics)

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P18.S060 | Distinct count exactness at 1M customers |  | ● | ● | ● | ● |  | ☐ |
| P18.S061 | Floating-point stable summation (Kahan / decimal) of 5M sales |  | ● | ● | ● | ● |  | ☐ |
| P18.S062 | Sort stability on ties at scale |  | ● | ● | ● | ● |  | ☐ |
| P18.S063 | Median/percentile at scale |  | ● | ● | ● | ● |  | ☐ |
| P18.S064 | Chunked vs unchunked execution equivalence |  | ● | ● | ● | ● |  | ☐ |
| P18.S065 | Extract vs live result equivalence |  | ● | ● | ● | ● |  | ☐ |
| P18.S066 | Incremental vs full refresh equivalence |  | ● | ● | ● | ● |  | ☐ |
| P18.S067 | Memory ceiling: graceful spill / error message, not crash |  | ● | ● | ● | ● |  | ☐ |

## P19 — AI-Assisted Analytics


### Stage A — Natural-language query

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S001 | NL question → visual | ★ | ● |  | ● | ● | ● | ☐ |
| P19.S002 | Synonyms & linguistic schema | ★ |  |  | ● |  |  | ☐ |
| P19.S003 | Suggested questions |  |  |  | ● | ● |  | ☐ |
| P19.S004 | Time understanding |  | ● | ● | ● | ● |  | ☐ |
| P19.S005 | Superlatives / top-N |  | ● | ● | ● | ● |  | ☐ |
| P19.S006 | Comparisons |  | ● | ● | ● | ● |  | ☐ |
| P19.S007 | Teach Q&A (define unknown terms) |  |  |  | ● |  |  | ☐ |
| P19.S008 | Show generated query (DAX/SQL/VizQL) |  | ● | ● | ● | ● |  | ☐ |
| P19.S009 | NL → calculation / measure authoring |  | ● | ● | ● | ● |  | ☐ |
| P19.S010 | NL → data-prep steps |  |  | ● | ● | ● | ● | ☐ |
| P19.S011 | NL → whole report page |  |  |  | ● | ● |  | ☐ |

### Stage B — Automated insights

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S020 | Explain a data point (why is this value high/low?) | ★ |  |  | ● | ● |  | ☐ |
| P19.S021 | Key influencers (what drives a metric up/down; segments) | ★ |  |  | ● |  |  | ☐ |
| P19.S022 | Decomposition tree with AI splits ("high value", "low value") | ★ |  |  | ● |  |  | ☐ |
| P19.S023 | Anomaly detection on time series with explanations | ★ |  | ● | ● | ● |  | ☐ |
| P19.S024 | Smart narrative / auto-generated text summary that updates with filters |  | ● |  | ● | ● |  | ☐ |
| P19.S025 | Quick insights / Ideas (scan dataset for outliers, correlations, trends, majority) |  | ● |  | ● |  |  | ☐ |
| P19.S026 | Metric digests / proactive insights pushed to users |  |  |  | ● | ● |  | ☐ |
| P19.S027 | Forecast explanation in natural language |  |  |  | ● | ● |  | ☐ |
| P19.S028 | Clustering / segmentation suggestions |  |  |  | ● | ● |  | ☐ |

### Stage C — Generative assistance in authoring

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S040 | Explain this formula / DAX / M / workflow |  | ● | ● | ● |  | ● | ☐ |
| P19.S041 | Fix formula error suggestions |  | ● |  | ● |  |  | ☐ |
| P19.S042 | Generate descriptions for measures/columns (model documentation) |  |  |  | ● | ● |  | ☐ |
| P19.S043 | Suggest synonyms for Q&A |  |  |  | ● |  |  | ☐ |
| P19.S044 | Generate code in script nodes (Python/R) |  |  | ● | ● |  | ● | ☐ |
| P19.S045 | Generate chart from description / restyle |  | ● |  | ● | ● |  | ☐ |
| P19.S046 | AI functions in formulas (`COPILOT()` in Excel, `AI.*` in Fabric, LLM prompt node in KNIME) over table rows |  | ● | ● | ● |  | ● | ☐ |
| P19.S047 | Chat with your data (multi-turn, remembers context) |  |  | ● | ● | ● | ● | ☐ |

### Stage D — AI governance

| Step | Feature | ★ | XL | KN | PBI | TB | OT | Status |
|---|---|---|---|---|---|---|---|---|
| P19.S060 | AI respects RLS/OLS | ★ | ● | ● | ● | ● |  | ☐ |
| P19.S061 | Admin on/off switches per tenant/workspace |  |  |  | ● | ● |  | ☐ |
| P19.S062 | Data never leaves boundary / model choice (bring-your-own model) |  |  | ● |  |  | ● | ☐ |
| P19.S063 | Prompt/response audit logging |  | ● | ● | ● | ● |  | ☐ |
| P19.S064 | Citation of numbers back to visuals/queries |  | ● | ● | ● | ● |  | ☐ |
| P19.S065 | Hallucination test set |  |  |  |  |  |  | ☐ |
