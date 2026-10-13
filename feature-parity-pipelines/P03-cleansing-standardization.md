# P03 — Cleansing & Standardization

**Goal:** turn `raw_*` tables into typed, conformed `clean_*` tables using every cleaning operation the incumbents offer.
**Inspired by:** Power Query *Transform* ribbon, Tableau Prep *Clean* menu & *Group and Replace*, KNIME *Manipulation / Missing Value / String Manipulation / Column Expressions*, Alteryx *Data Cleansing, Formula, Fuzzy Match*, Excel *Flash Fill, Text to Columns, Remove Duplicates, TRIM/CLEAN*.
**Input:** raw tables from P01 + rule results from P02.
**Output:** `clean_customers`, `clean_orders`, `clean_products`, `clean_stores`, `clean_returns`, `clean_employees`, `clean_fx`.

---

## Stage A — Types & conversion

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P03.S001 ★ | Change type | all | text, whole number, decimal, fixed decimal/currency, percentage, date, time, datetime, datetimezone, duration, boolean, binary | `order_date` → date |
| P03.S002 ★ | Change type *using locale* | [PQ][KN][TP] | culture per column | X04 `1.234,56` → 1234.56 |
| P03.S003 | Parse currency text | [PQ][AX][KN] | strip `$ € ,`, handle `(123)` as negative, `1.200,00 €` | D10: all 2% parsed; none left as errors |
| P03.S004 ★ | Multi-format date parsing | [KN String to Date&Time][AX DateTime][TP] | try list of formats in order; Excel serial → date | D11: all 5 formats → valid dates; `45296` → 2024-01-05 (GOLD-40) |
| P03.S005 | Ambiguous date resolution | [KN][AX] | `01/05/2024`: MDY vs DMY decided by column-level majority / locale | report count of ambiguous values |
| P03.S006 | Date → parts / parts → date | all | `#date(y,m,d)`, `MAKEDATE` | |
| P03.S007 | Unix epoch ↔ datetime | [PQ][KN][TB] | seconds / ms | |
| P03.S008 | Time zones | [PQ datetimezone][KN][TB] | assign zone, convert UTC↔local, DST boundary | 2024-03-10 02:30 America/New_York is invalid → handled |
| P03.S009 | Number ↔ text with format | all | `TEXT(x,"0.00")`, `FORMAT`, `Number.ToText` | |
| P03.S010 | Boolean parsing | [KN][PQ] | `Y/N`, `yes/no`, `1/0`, `TRUE/FALSE`, `t/f` | |
| P03.S011 | Error handling on conversion | [PQ][KN] | replace error with null / value; keep original in side column | |
| P03.S012 | Auto-detect types on whole table | [PQ "Detect Data Type"][TP] | | |

## Stage B — Missing values

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P03.S020 ★ | Replace null with constant | all | per column | `loyalty_tier` null → `Unknown` (GOLD-01) |
| P03.S021 | Replace empty string with null (and vice versa) | [PQ][KN][TP] | treat `""`, `"NA"`, `"N/A"`, `"-"`, `"null"` as null | |
| P03.S022 ★ | Missing Value node (per-type strategies) | [KN][AX Imputation] | numeric: mean/median/mode/min/max/fixed/linear interpolation/moving avg/previous/next/remove row; string: most frequent/fixed/previous/next/remove | D20 income: median by segment |
| P03.S023 | Group-wise imputation | [KN][AX][TB LOD] | fill with group median | |
| P03.S024 | Fill down / fill up | [PQ][XL][TP][AX Multi-Row] | | X01 merged headers filled |
| P03.S025 | Interpolation in time series | [KN][AX] | linear, spline, previous | `ref_fx_daily` gaps filled (alternative to as-of join) |
| P03.S026 | Model-based imputation | [KN (kNN, regression)][AX] | kNN k=5 | |
| P03.S027 | Missing indicator column | [KN][AX] | `income_was_missing` boolean | |
| P03.S028 | Drop rows/columns by null threshold | [KN Missing Value Column Filter][AX] | drop column if >40% null | |
| P03.S029 | Sentinel values to null | [KN][AX] | `1900-01-01`, `-999`, `9999-12-31` | D19 fixed |
| P03.S030 | Null-aware semantics check | — | `SEM-01` | |

## Stage C — Duplicates

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P03.S040 ★ | Remove exact duplicate rows | all | all columns | customers 8 → 7 (GOLD-01) |
| P03.S041 ★ | Remove duplicates by key | all | keep first / last / min / max by sort column | Excel "Remove Duplicates" keeps first |
| P03.S042 | Duplicate Row Filter with chooser | [KN] | keep row with latest `modified`, or most non-null fields; output "duplicate-of" chain | D02 conflicts resolved by latest |
| P03.S043 | Flag duplicates instead of removing | [KN][AX Unique (D port)] | `is_duplicate`, `dup_group_id` | |
| P03.S044 ★ | Fuzzy / near-duplicate detection | [KN Similarity Search][AX Fuzzy Match][TP Group and Replace][PQ Fuzzy Grouping] | algorithm: Levenshtein, Jaro-Winkler, Jaccard (token / n-gram), phonetic (Soundex, Metaphone, Double Metaphone), threshold; key columns + weights | D18 near-dupes clustered; threshold 0.8 |
| P03.S045 | Survivorship rules (golden record) | [AX][KN] | per field: most recent / most complete / longest / most frequent | one golden customer per cluster |
| P03.S046 | Blocking / candidate generation for fuzzy | [AX][KN] | block on first 3 chars of postcode | runtime ≪ O(n²) |

## Stage D — Text cleaning

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P03.S060 ★ | Trim | all | leading/trailing; **SEM-07**: Excel `TRIM` also collapses internal double spaces, `Text.Trim` does not | `"  bob smith "` → `"bob smith"` |
| P03.S061 | Clean (remove non-printables) | [XL CLEAN][PQ Text.Clean][TP] | incl. `U+00A0` NBSP (D21) — Excel CLEAN does *not* remove NBSP | D21 fixed only with explicit NBSP removal |
| P03.S062 ★ | Case: UPPER / lower / Proper / Title | all | proper-case edge: `o'brien`, `mcdonald`, `van der berg` | `"bob smith"` → `"Bob Smith"`; email → lower (GOLD-01) |
| P03.S063 | Remove punctuation / letters / numbers / whitespace | [TP][AX Data Cleansing] | checkboxes | |
| P03.S064 | Collapse whitespace | [TP][AX] | `\s+` → single space | D12 fixed |
| P03.S065 ★ | Replace values | all | exact cell match vs substring; case sensitivity; "match entire cell contents" | |
| P03.S066 ★ | Regex replace / extract / match | [KN][AX][TB REGEXP_*][PQ (via custom)][XL REGEXEXTRACT/REGEXREPLACE/REGEXTEST] | capture groups, named groups, global flag | domain from email → `x.com` |
| P03.S067 | Pad / truncate | [PQ][KN][XL] | `Text.PadStart(postcode,5,"0")` | D23 `2134` → `02134` |
| P03.S068 | Accent / diacritic removal & Unicode normalization | [KN][AX] | NFC/NFD/NFKC; `Élodie` → `Elodie` | |
| P03.S069 | Mojibake repair | [KN] | re-decode latin-1→utf-8 | D25 `Ã©` → `é` |
| P03.S070 | HTML strip / unescape | [KN][AX] | `&amp;` → `&` | D25 |
| P03.S071 | Emoji handling | [KN] | strip / keep / translate to text | |
| P03.S072 | Standardize via lookup / mapping table | [AX Find Replace][KN Cell Replacer][TP Group and Replace] | `USA, U.S.A., United States, US, us` → `United States` | D16 fixed; mapping editable |
| P03.S073 | Group and Replace by pronunciation / common characters / spelling | [TP] | auto-group suggestions with manual accept | D17 city typos grouped |
| P03.S074 | Flash Fill / column from examples | [XL Flash Fill][PQ Column From Examples][TP] | user types 2 examples → pattern inferred | `alice@x.com` → `Alice` |
| P03.S075 | Phone / address / email standardization | [AX][KN] | E.164 phone; address parsing to street/city/zip | D15 all 7 formats → `+1XXXXXXXXXX` |
| P03.S076 | Spell-check / dictionary replace | [KN Text Processing] | | |
| P03.S077 | Sort-order collation | — | `SEM-08` (case-sensitive vs insensitive, accent ordering) | |

## Stage E — Column hygiene

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P03.S090 ★ | Rename columns (single, bulk, by regex, prefix/suffix) | all | snake_case convention applied to all |
| P03.S091 ★ | Remove / keep columns (incl. "remove other columns") | all | |
| P03.S092 | Reorder columns, move to beginning/end | all | |
| P03.S093 | Duplicate column | [PQ][TP][KN] | |
| P03.S094 | Column filter by type / pattern | [KN Column Filter][AX Select] | keep all numeric |
| P03.S095 | Column descriptions / metadata tags | [PBI][TB][KN] | descriptions flow to the model (P07) |
| P03.S096 | Assign semantic role (geographic, URL, image, currency) | [TB][PBI Data category] | `city` → City, `country` → Country |
| P03.S097 | Default number format / currency per column | [PBI][TB][XL] | |
| P03.S098 | Hide field from end users | [TB][PBI] | |

## Stage F — Outliers & invalid values

| Step | Feature | Tools | Config | Expected / Gold |
|---|---|---|---|---|
| P03.S110 ★ | IQR outlier detection | [KN Numeric Outliers][AX] | k=1.5; quartile method (SEM-04) | Mini sales: `O1005` (fences −788.75 / 1581.25 with QUARTILE.INC) (GOLD-33) |
| P03.S111 | Z-score detection | [KN][AX] | |z|>2 (sample std) | `O1005` z = 2.567 (GOLD-33) |
| P03.S112 | Treatment: remove / cap (winsorize) / replace with null / flag | [KN][AX] | cap at fences | `O1005` sales capped to 1581.25 in a *copy* column |
| P03.S113 | Domain clipping | all | `discount` clamp to [0,1] | D06 fixed |
| P03.S114 | Negative-to-absolute or to-null | [AX] | D04 | |
| P03.S115 | Multivariate outliers | [KN (Isolation Forest, LOF, DBSCAN noise)] | contamination 0.01% | D05 found |

## Stage G — Slowly changing dimensions & keys

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P03.S130 | Surrogate key generation | [KN Counter][AX Record ID][PQ Index column] | `cust_sk` 1..n stable across reruns (hash-based option) |
| P03.S131 | Hash key / checksum column | [KN][AX] | MD5/SHA-256 of business key + attributes |
| P03.S132 | SCD Type 1 (overwrite) | [KN][AX][dbt-style] | |
| P03.S133 ★ | SCD Type 2 (history) | [KN][AX] | `valid_from`, `valid_to`, `is_current`; point-in-time lookup works (P05.S040) |
| P03.S134 | Unknown member row | modeling practice | `cust_id = 'UNKNOWN'` row added so `C009` orders join (P05) |

## Final checkpoint

`clean_customers` on Mini must equal GOLD-01 exactly (7 rows; `C002` = `Bob Smith`, `bob@y.com`; `C003` tier = `Unknown`).
