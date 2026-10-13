# 92 — Semantics & Gotchas (where the incumbents disagree)

Users will compare your numbers with *their* tool's numbers. When incumbents disagree with each other, you must pick a default, expose an option when practical, and document it. Each item: **what differs → evidence on Mini → recommendation**. Incumbent behaviours are as of their 2024–2026 releases; re-verify against the exact versions your users run before publishing comparisons.

---

### SEM-01 — Null, blank, empty string, NaN, error
| Tool | Behaviour |
|---|---|
| Excel | Empty cell ≠ `""`; `=A1=0` is TRUE for an empty cell; `AVERAGE` ignores empty cells but `AVERAGEA` counts text as 0 |
| DAX | `BLANK()` — `BLANK() + 1 = 1`, `BLANK() = 0` is TRUE, `BLANK() = ""` is TRUE; visuals hide rows where all measures are blank |
| Power Query | `null`; `null + 1 = null`; `null = null` is true |
| Tableau | `NULL` propagates through arithmetic (`NULL + 1 = NULL`); `ZN()` converts; aggregates ignore NULL |
| KNIME | missing cell `?`; most nodes propagate missing; Math Formula yields missing |
| SQL | `NULL` three-valued logic; `NULL = NULL` is unknown |

Mini evidence: `AVERAGE(ship_days)` must be 2.4545 (11 values), **not** 2.25 (treating null as 0 over 12).
Recommendation: SQL-style nulls internally; aggregates skip nulls; offer `ZN/COALESCE`; display "(Blank)" in visuals; keep a separate *error* state per cell (Power Query/Excel style) rather than coercing errors to null silently.

### SEM-02 — Join keys: nulls, types, case, whitespace
- SQL: null never matches null. Power Query & pandas: null matches null. Tableau: nulls do not join.
- Power Query `Table.NestedJoin` is **case-sensitive** by default; DAX relationships & Tableau joins on most sources are **case-insensitive**; KNIME Joiner is case-sensitive.
- Joining `int 1` to `text "1"`: Tableau/Power Query error; Excel lookups fail silently (`#N/A`).
- Union with type conflict: supertype (int+decimal → decimal; anything+text → text) vs error.
Recommendation: null ≠ null by default with an option; case sensitivity per join (default insensitive for BI users, show a warning when a case-insensitive match would add rows); never auto-cast silently — prompt.

### SEM-03 — Rounding
| Function | Rule | `2.5→` | `-2.5→` | `0.125→(2dp)` |
|---|---|---|---|---|
| Excel `ROUND`, DAX `ROUND` | half away from zero | 3 | −3 | 0.13 |
| Power Query `Number.Round` (default) | **half to even** (banker's) | 2 | −2 | 0.12 |
| Python `round`, NumPy `round` | half to even + binary float | 2 | −2 | 0.12 |
| Tableau `ROUND` | source-dependent (extracts: half away from zero) | 3 | −3 | 0.13 |
| Excel display formatting | half away from zero on the displayed value only | | | |

Also `2.675` stored as binary float is `2.67499999…` → rounds to 2.67 in Python but Excel shows 2.68 (Excel rounds on 15 significant digits first).
Recommendation: decimal arithmetic for currency; default half-away-from-zero; expose rounding mode.

### SEM-04 — Quantiles, percentiles, median, quartiles, binning
On Mini sales Q3: Excel `QUARTILE.INC` 692.5 · `QUARTILE.EXC` 997.5 · nearest-rank 540 · Tukey upper hinge (median of upper half 200, 270, 540, 1150, 1200, 2280) = 845.
- Tableau `PERCENTILE` & Power BI `PERCENTILE.INC` = linear (INC); `PERCENTILE.EXC` exists in DAX too; KNIME offers several estimation methods (R-1…R-9).
- Box plots: Tableau uses inclusive-median hinges by default (configurable: "standard"/"inclusive"/"exclusive").
- Equal-frequency binning with ties creates unequal bins (GOLD-20).
Recommendation: default to INC (Excel/DAX/Tableau agree), expose method list (Hyndman-Fan 1–9).

### SEM-05 — Error values
Excel distinguishes `#DIV/0!`, `#N/A`, `#VALUE!`, `#REF!`, `#NAME?`, `#NUM!`, `#NULL!`, `#SPILL!`, `#CALC!`, `#FIELD!`, `#BUSY!`; errors propagate through `SUM` (one error → error), but `AGGREGATE(9,6,…)` ignores errors. DAX `DIVIDE` returns blank, `/` returns ∞ or error. Tableau division by zero → NULL.
Recommendation: typed error values with propagation; `IFERROR`/`DIVIDE` equivalents; error counts in profiles.

### SEM-06 — Modulo & integer division with negatives
`MOD(-7,3)`: Excel 2 (sign of divisor) · DAX `MOD` 2 · Tableau `%` −1 (sign of dividend, C-style) · Python 2 · SQL Server −1 · Power Query `Number.Mod(-7,3)` = −1.
`INT(-2.5)` = −3 (floor) vs `TRUNC(-2.5)` = −2.

### SEM-07 — TRIM
Excel `TRIM` removes leading/trailing **and collapses internal runs of spaces to one**; it does **not** remove `U+00A0`. Power Query `Text.Trim` and Tableau `TRIM` remove only leading/trailing whitespace (Unicode-aware in PQ). KNIME `strip()` leading/trailing; `removeDuplicates()` collapses.
Mini: `"  bob  smith "` → Excel `"bob smith"`; PQ `"bob  smith"`.

### SEM-08 — Collation, sorting & case
Sorting `["apple","Banana","Élodie","zebra"]`: ordinal (A–Z then a–z) vs culture-aware (`apple, Banana, Élodie, zebra`). Power BI uses case-insensitive collation and **merges values differing only by case** into one ("East" and "east" become one member — the first loaded wins). Tableau groups case-sensitively on some sources.
Recommendation: culture-aware case-insensitive sort by default; never silently merge members differing by case — warn.

### SEM-09 — Sort stability, ties & Top-N
- Rank ties: competition (1,2,2,4), dense (1,2,2,3), modified (1,3,3,4), unique/row number, average (1, 2.5, 2.5, 4).
- DAX `TOPN` returns **all ties** (may return more than N rows); Tableau Top N filter returns ties at the boundary only per its rank method; Excel `TAKE(SORT…)` returns exactly N.
- Mini: Notebook A5 Pack and Wireless Mouse tie at 300 for #3 (GOLD-18).
Recommendation: stable sort; explicit tie-breaker setting on every Top-N/rank feature.

### SEM-10 — Date systems, week numbers, fiscal years, time zones
- Excel 1900 system treats 1900 as a leap year (serial 60 = 1900-02-29, a non-existent date) → serials before 1900-03-01 are off by one vs everyone else; Excel for Mac legacy 1904 system offsets by 1,462 days. Epoch for modern conversions: 1899-12-30.
- `WEEKNUM` type 1 (Sunday start, week containing Jan 1 = week 1) vs ISO 8601 (Monday start, week containing first Thursday = week 1). Mini: 2024-03-03 → 10 vs 9 (GOLD-42). Tableau's week start follows the data-source locale.
- Weekday numbering: Excel `WEEKDAY` default Sunday=1; DAX `WEEKDAY` same default; ISO Monday=1; Tableau `DATEPART('weekday')` Sunday=1.
- Fiscal year naming: FY starting April 2024 is "FY2025" (named by end year — Tableau & most companies) or "FY2024" (start year). Must be configurable.
- Quarter of a fiscal year vs calendar quarter.
- `DATEDIFF('month', 2024-01-31, 2024-02-01)` = 1 (boundary counting, Tableau/DAX/SQL) vs `DATEDIF(…,"M")` = 0 (complete months, Excel).
- `EDATE(2024-01-31, 1)` = 2024-02-29 (clamp to month end).
- Time zones & DST: a timestamp stored in UTC bucketed to local days changes daily totals; 2024-03-10 02:30 does not exist in America/New_York.

### SEM-11 — Aggregation of ratios
Margin of the total = Σprofit / Σsales = 34.28%; average of row margins = 44.52%. Excel PivotTable calculated fields compute on sums (34.28%); a calculated *column* averaged gives 44.52%. Tableau `SUM([Profit])/SUM([Sales])` vs `AVG([Profit]/[Sales])`. Your UI must make the difference obvious (aggregate-then-divide by default for ratio measures).

### SEM-12 — Floating point & precision
- Excel stores IEEE 754 doubles but displays 15 significant digits; `=0.1+0.2=0.3` returns TRUE in Excel (special-cased near-equality), FALSE in Python.
- DAX has a `Fixed Decimal` (currency) type with 4 decimal places; Power Query has `Decimal` and `Fixed decimal`.
- Summation order changes the last bits → non-deterministic totals at scale unless using compensated/decimal sums (P18.S061).
Recommendation: decimal type for money; deterministic aggregation order.

### SEM-13 — Boundary classification (Pareto/ABC, bins)
Is the row that crosses 80% in class A or B? (GOLD-15: C003 crosses from 61.76% to 83.14%.) Is a bin edge inclusive on the left or right? (`pd.cut` right-inclusive `(0,1]`; Tableau bins are left-inclusive `[0,500)`; Excel `FREQUENCY` is right-inclusive `≤ edge`.) Make both explicit options.

### SEM-14 — Distinct count with nulls / blanks
`DISTINCTCOUNT` in DAX **counts blank as a value**; `DISTINCTCOUNTNOBLANK` doesn't; Tableau `COUNTD` ignores NULL; SQL `COUNT(DISTINCT)` ignores NULL. Mini: distinct `customers[region]` over the orders-joined table with `C009` = 4 (no blank) or 5 (blank counted).

### SEM-15 — Standard deviation defaults
Tableau `STDEV` = sample, `STDEVP` = population; Excel `STDEV` (legacy) = sample; DAX `STDEV.S`/`STDEV.P`; Power Query `List.StandardDeviation` = sample; KNIME GroupBy "Standard deviation" = sample. Mini: 683.0917 vs 654.0105.

### SEM-16 — Type coercion
Excel: `="1"+1` = 2 (coerces), `=SUM("1",1)` = 2, but `=SUM(A1:A2)` ignores text "1" in cells. DAX: `"1" + 1` = 2. Tableau: `"1" + 1` = error (strict). Power Query: error (strict). Recommendation: strict with explicit conversion and clear error message; offer "auto-convert" quick fix.

### SEM-17 — String concatenation with null
Excel `="a"&A1` (empty) = `"a"`; Power Query `"a" & null` = null; Tableau `"a" + NULL` = NULL; DAX `"a" & BLANK()` = `"a"`; `TEXTJOIN` has an `ignore_empty` flag.

### SEM-18 — Filter semantics & context
- Tableau order of operations (extract → data source → context → FIXED → dimension → INCLUDE/EXCLUDE → measure → table calc filters → totals).
- DAX: `CALCULATE` filter arguments replace existing filters on the same column unless `KEEPFILTERS`; relationships filter one direction by default; visual-level filters vs page vs report.
- Excel: slicers filter PivotTables but not formulas over the source range; `SUBTOTAL` respects filtered rows, `SUM` doesn't.
Mini: Top-1 product with/without context filter on West (P13.S026) → Office Chair vs empty.

### SEM-19 — Totals in tables/matrices
Power BI matrix totals are the measure evaluated in the total's filter context (not the sum of visible rows) — e.g. "AVG ship days" total = 2.4545, not the average of regional averages. Tableau "Grand Total" uses the same aggregation by default but can be set to "Sum of rows" / "Average of rows" etc. Excel PivotTable totals use the same aggregation over the underlying rows. Distinct count totals are not additive (East 2 + Asia 2 + … = 7 ≠ sum of 2+2+1+1+1 = 7 here by coincidence, but on Full they differ).

### SEM-20 — Empty / missing members
Rows with no data (S5 Berlin, P06 Standing Desk, month gaps): Power BI hides by default ("Show items with no data" off); Tableau hides unless "Show empty rows/columns" / domain padding; Excel PivotTable hides unless "Show items with no data" on a data-model/OLAP pivot.

### SEM-21 — Unicode & encodings
`Élodie` NFC (`U+00C9`) vs NFD (`E` + `U+0301`) look identical but don't join/match. Length differs (6 vs 7). CSV without BOM is read as Windows-1252 by older Excel → mojibake `Ã‰lodie`.

### SEM-22 — Duplicate removal: which row survives
Excel "Remove Duplicates" keeps the first occurrence; Power Query `Table.Distinct` keeps the first **of the current (possibly unstable) order** — buffer/sort first; KNIME Duplicate Row Filter offers first/last/min/max of a column; Tableau Prep needs aggregate step. Mini: duplicate `C001` rows are identical so result is the same, but Full D02 conflicts differ.

### SEM-23 — Implicit relationships, cardinality & fan-out
Tableau relationships prevent fan-out by aggregating each table at its own grain; physical joins don't. Power BI many-to-many relationships give non-additive totals. Mini: undeduplicated customers inner join → 14 rows and sales 7760 (O1010 dropped by the inner join, C001's 1520 counted twice) — must be flagged.

### SEM-24 — Locale-dependent parsing & formatting
`01/05/2024` = Jan 5 (en-US) or May 1 (en-GB/fr-FR). `1,234` = 1234 (en) or 1.234 (de). Formula argument separators `,` vs `;` in European Excel. CSV export decimal separator follows OS locale in Excel.

### SEM-25 — Random numbers & reproducibility
Excel `RAND()` is volatile and unseeded; Tableau has `RANDOM()` (unsupported on some sources); KNIME nodes take an explicit seed. Recommendation: seed everywhere, record seeds in run provenance.
