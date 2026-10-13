# P01 — Ingestion & Connectivity

**Goal:** every way data can enter Excel/Power Query, KNIME, Power BI and Tableau, with every import option those tools expose.
**Inputs:** GlobalMart Mini, side datasets X01–X24, GlobalMart Full.
**Output of this pipeline:** a set of raw, untyped-or-auto-typed tables registered in your tool's catalog: `raw_orders`, `raw_customers`, `raw_products`, `raw_stores`, `raw_returns`, `raw_targets`, `raw_employees`, `raw_fx`, plus side-format tables.

---

## Stage A — Flat files

| Step | Feature | Tools | Config to test | Expected |
|---|---|---|---|---|
| P01.S001 ★ | CSV import | all | file picker, drag-drop, path/URL | `orders.csv` → 12 rows × 11 cols |
| P01.S002 | Delimiter detection & override | all | auto, `,` `;` `\t` `|`, custom multi-char (`||`), "split on regex" | X04 auto-detects `;` |
| P01.S003 | Quote char & escape | [PQ][KN][TP][AX] | `"` vs `'`, doubled-quote escape vs backslash escape, "ignore quotes" | field `"Smith, John"` stays one cell |
| P01.S004 | Embedded newlines in quoted field | [PQ][KN] | QuoteStyle.Csv vs None | multi-line address stays 1 row |
| P01.S005 ★ | Encoding detection | all | UTF-8, UTF-8 BOM, UTF-16 LE/BE (D28), Windows-1252, ISO-8859-1, Shift-JIS, GB18030; manual "File origin" override | `Élodie` and `上海` intact |
| P01.S006 ★ | Locale / culture for parsing | [PQ][KN][TB] | "Using Locale" en-US vs de-DE vs fr-FR | X04: `1.234,56` → 1234.56; `05.01.2024` → 2024-01-05 |
| P01.S007 | Header row handling | all | first row = header, no header (auto `Column1..n`), header on row N, promote/demote headers, multi-row headers concatenated | D29 file: skip 3 junk lines |
| P01.S008 | Skip rows top / bottom | [PQ][KN][TP][AX] | skip N, skip until pattern, remove bottom N (totals footer) | D29 totals row removed |
| P01.S009 | Comment lines | [KN][AX] | lines starting with `#` ignored | |
| P01.S010 | Column type inference | all | sample first 200 rows vs full scan vs "do not detect" (all text) | `discount` → decimal, `order_date` → date, `cust_id` → text |
| P01.S011 | Leading-zero preservation | all | force column as text on import | postcode `02134` keeps zero (D23 fix at source) |
| P01.S012 | Column selection at import | [KN][TP][AX] | include/exclude columns, rename on import | |
| P01.S013 | Row limit / sampling at import | [KN][TP][AX] | first N, random N, random %, every Nth | |
| P01.S014 | Fixed-width import | [PQ][KN][AX][XL] | column break positions via ruler UI, positions list `{0,5,15}` | X05 parsed |
| P01.S015 | Ragged lines | [PQ][KN] | short rows padded with null, long rows → error or extra column | error count = injected count |
| P01.S016 | Excel Text Import Wizard | [XL] | Delimited/Fixed, start at row, per-column format (General/Text/Date DMY/Skip) | legacy flow |
| P01.S017 | Compressed archives | [KN][AX][TP] | `.zip`, `.gz`, `.tar.gz`, `.7z`, list entries, choose entry | X23 |
| P01.S018 | Text / log file line reader | [KN][PQ] | one row per line, then parse with regex | |

## Stage B — Spreadsheet sources

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S020 ★ | Excel workbook connector | all | `.xlsx`, `.xlsm`, `.xls` (X02), `.xlsb` (X03), `.ods` | all variants load |
| P01.S021 | Object navigator | [PQ][TB][KN] | list sheets, named ranges, Excel Tables, hidden sheets (X01) | 3 sheets + `tblOrders` + 1 named range + hidden sheet flagged |
| P01.S022 | Cell range import | [KN][AX][TP] | `A5:K200`, "read until first empty row" | |
| P01.S023 | Merged-cell header handling | [TP][KN] | fill merged value across | |
| P01.S024 | Formulas vs cached values | [KN] | read formula text vs evaluated value | |
| P01.S025 | Read cell comments / hyperlinks / formatting | [KN] | extra columns for comment, link URL, font colour | |
| P01.S026 | Data Interpreter | [TB][TP] | auto-detect sub-tables, skip titles/footnotes in messy sheets | D29 cleaned automatically |
| P01.S027 | Multi-sheet union on import | [TB][TP][PQ][AX] | wildcard sheet name `Orders*`, add `Sheet Name` column | |
| P01.S028 | Password-protected workbook | [KN][AX] | supply password | |
| P01.S029 | Google Sheets connector | [TB][PBI][KN][GS] | OAuth, sheet/range | X24 |
| P01.S030 | Excel "Get Data from Table/Range" | [XL][PQ] | load from in-workbook table | round-trip with P14 |

## Stage C — Folders, multiple files, schema drift

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S040 ★ | Folder connector / combine files | [PQ][TP][KN][AX] | path, recursive, filter by extension/name/date-modified | X13: 12 files → one table |
| P01.S041 | Sample-file transform applied to all | [PQ] | "Transform Sample File" function generated | edits on sample propagate |
| P01.S042 | Wildcard union | [TB][TP] | `2024-*.csv`, match pattern in subfolders | |
| P01.S043 | Source filename / path / modified-date column | all | add as column | 12 distinct filenames |
| P01.S044 ★ | Schema drift | [TP][KN][PQ][AX] | union by name vs by position; extra column → null-filled; renamed column → "merge mismatched fields" | X13: 1 extra column with nulls in 11 files; renamed column mapped |
| P01.S045 | Missing partition detection | [KN][AX] | expected files list vs found | D30: 2022-07 flagged |
| P01.S046 | Loop-over-files ingestion | [KN] (List Files + Table Row to Variable Loop) | flow variable per file | same result as S040 |
| P01.S047 | SharePoint / OneDrive folder | [PBI][PQ] | site URL, library | |
| P01.S048 | Cloud object storage | [KN][PBI][TB][AX] | S3, Azure Blob/ADLS Gen2, GCS; key/SAS/IAM auth | |

## Stage D — Semi-structured

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S060 ★ | JSON import | all | file / URL / column; root path selection | X06 loads |
| P01.S061 | Expand record (object) | [PQ][TP][KN] | choose fields, prefix with parent name | |
| P01.S062 | Expand list (array) to rows | [PQ][TP][KN] | explode; keep empty arrays as null row vs drop | row count = sum of array lengths (+ empties if kept) |
| P01.S063 | Expand list to columns | [PQ][KN] | `items.0`, `items.1`… | |
| P01.S064 | JSONPath extraction | [KN][AX] | `$.orders[*].lines[?(@.qty>2)]` | |
| P01.S065 | NDJSON | [KN][TB][PQ] | X07 | |
| P01.S066 | Malformed JSON handling | [KN][PQ] | fail vs error-row vs skip | D24: 0.05% error rows retained |
| P01.S067 | XML import | [PQ][KN][TB][AX] | namespaces, attributes vs elements, XPath | X08 |
| P01.S068 | XPath queries | [KN] | `//order[@status='Returned']/id` | |
| P01.S069 | Parse JSON/XML stored in a text column | [PQ][KN][TB] | `Json.Document([col])` | D24 column parsed |
| P01.S070 | Statistical formats | [KN][TB][AX] | SAS, SPSS (value labels preserved), Stata | X16; SPSS value labels → text |
| P01.S071 | Columnar formats | [KN][PBI][TB][AX] | Parquet (column pruning, predicate pushdown), Avro, ORC, Arrow/Feather, Delta, Iceberg | X09 |
| P01.S072 | Hyper / TDE extract read | [TB][TP] | open existing extract | |
| P01.S073 | PBIX / dataset (semantic model) as source | [PBI][XL] | Analyze in Excel, live connection | |

## Stage E — Databases & warehouses

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S080 ★ | Relational DB connectors | all | PostgreSQL, MySQL/MariaDB, SQL Server, Oracle, SQLite, DB2, Teradata, SAP HANA | |
| P01.S081 ★ | Cloud warehouses | all | Snowflake, BigQuery, Redshift, Databricks/Spark SQL, Synapse/Fabric, ClickHouse | |
| P01.S082 | Generic ODBC / JDBC | all | DSN, connection string, driver upload | |
| P01.S083 | Navigator: schema → table → preview | all | search, multi-select tables, select related tables | `orders` + related `customers`, `products` auto-selected |
| P01.S084 ★ | Native/custom SQL | all | SQL editor, parameters in SQL, initial SQL / session settings | |
| P01.S085 | Stored procedures & table-valued functions | [TB][PBI][KN][AX] | params | |
| P01.S086 | Connection mode | [PBI][TB] | Import vs DirectQuery vs Live vs Dual vs Direct Lake; Tableau Live vs Extract | P18 compares |
| P01.S087 | DB-side processing nodes | [KN] (DB nodes) [AX] (In-DB tools) | DB Row Filter, DB GroupBy, DB Joiner — generate SQL, execute in DB, "DB Reader" materializes | generated SQL viewable |
| P01.S088 | Query folding indicator | [PQ] | per step folded / not folded, "View Native Query" | folded steps listed |
| P01.S089 | Auth methods | all | user/pass, Windows/Kerberos, OAuth/SSO, key-pair, service principal, IAM | |
| P01.S090 | SSL / SSH tunnel / proxy / gateway | all | on-prem data gateway (PBI), Tableau Bridge | |
| P01.S091 | NoSQL | [KN][TB][PBI][AX] | MongoDB (with nested docs), Cassandra, Elasticsearch, DynamoDB, Cosmos DB, Neo4j | |
| P01.S092 | Big-data engines | [KN][AX] | Spark (create Spark context, Spark nodes), Hive, Impala | |
| P01.S093 | OLAP cubes / MDX | [XL][PBI][TB] | SSAS Multidimensional, Tabular (DAX/MDX), Essbase | |

## Stage F — Web, APIs, SaaS

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S100 | Web page tables | [PQ][XL][KN] | URL, table list, "Add table using examples" (by-example scraping) | X14: 3 tables |
| P01.S101 ★ | REST API connector | [PQ][KN][AX][TB WDC] | GET/POST, headers, query params, body, auth (none/basic/API key/OAuth2 client-creds/auth code) | X15 |
| P01.S102 ★ | Pagination | [PQ][KN][AX] | offset/limit, page number, cursor/next link, Link header; stop condition | all pages fetched, no dupes |
| P01.S103 | Rate limiting & retry | [KN][AX] | backoff, max retries, respect `Retry-After` | no 429 failures |
| P01.S104 | GraphQL | [KN] | query + variables | |
| P01.S105 | OData feed | [PQ][TB][KN] | `$filter`, `$select`, `$expand` pushed down | |
| P01.S106 | SaaS connectors | all | Salesforce, Dynamics, SAP, Google Analytics, Google Ads, HubSpot, ServiceNow, Jira, SharePoint List (X24), Dataverse | |
| P01.S107 | Web Data Connector / custom connector SDK | [TB][PBI] | plugin interface for 3rd-party sources | your tool exposes an SDK |
| P01.S108 | Email / IMAP / attachment ingestion | [KN][AX] | X22 | attachment CSV loaded |
| P01.S109 | FTP / SFTP / HTTP file | [KN][AX][PQ] | | |
| P01.S110 | Excel "Data Types" (stocks, geography) | [XL] | linked rich types, extract `.Population` | |

## Stage G — Manual, generated and in-tool data

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S120 ★ | Enter Data / manual table | [PBI][PQ][KN Table Creator][AX Text Input] | grid entry, paste from clipboard | `targets.csv` typed in by hand |
| P01.S121 | Paste from clipboard with type detect | [XL][PBI][TB] | Tableau: paste creates data source | |
| P01.S122 | Generate sequence / date list | [PQ `List.Dates`][KN][AX Generate Rows] | start, count, step | 2018-01-01…2026-12-31 → 3,287 rows |
| P01.S123 | Random data generator | [KN][AX] | distributions, seed | Full dataset generator |
| P01.S124 | Blank / empty table with schema | [KN][PQ `#table`] | | |
| P01.S125 | Table from parameter/list | [PQ][KN] | | |

## Stage H — Streaming & real-time

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S130 | Streaming source | [PBI streaming/Real-Time Intelligence][KN Kafka][AX] | Kafka (X19), Event Hubs, MQTT, WebSocket | |
| P01.S131 | Push dataset / push API | [PBI] | POST rows → visual updates | latency < 5 s |
| P01.S132 | Windowed aggregation on stream | [KN][Fabric] | tumbling / hopping / session windows | |
| P01.S133 | Auto page refresh / change detection | [PBI][TB] | every N seconds, or when a "change detection" measure changes | |

## Stage I — Connection management (cross-cutting)

| Step | Feature | Tools | Config | Expected |
|---|---|---|---|---|
| P01.S140 ★ | Saved/shared connections & credentials | all | credential vault, per-user vs shared, privacy levels (PQ: Public/Organizational/Private) | privacy firewall blocks Private→Public fold |
| P01.S141 | Parameterized source | [PQ][KN][TB] | `ServerName`, `FilePath`, `StartDate` params | switch dev→prod by param |
| P01.S142 | Data source change / repoint | [PQ][TB "Replace Data Source"][KN] | swap source, keep downstream | all downstream steps still valid |
| P01.S143 | Refresh: manual, on open, scheduled, incremental | all | see P18 | |
| P01.S144 | Data source certification & description | [TB][PBI] | see P17 | |
| P01.S145 | Multiple connections in one source (cross-DB join) | [TB][KN][AX] | Postgres orders + Excel targets | |
| P01.S146 | Import metadata only (schema discovery) | [KN][PQ] | | |
| P01.S147 | Source-level filter pushdown | all | date filter applied at source | DB log shows `WHERE` |

---

## Acceptance for P01 as a whole

- All Mini CSVs load with correct row counts: customers 8, products 6, orders 12, stores 5, returns 2, targets 4, employees 8, fx 4.
- With "keep as text" for all columns, `C002`'s name is exactly `"  bob smith "` (12 chars) — whitespace preserved (GOLD-01 prerequisite).
- Folder combine of X13 yields the union of all columns with explicit nulls, plus a `source_file` column.
- Every ingestion step appears in lineage (P17) with source path, timestamp, row count.
