# P14 — Spreadsheet Grid Features

**Goal:** if your tool has (or will have) a grid/sheet surface, it must behave like Excel / Google Sheets. Even without a full grid, many of these (tables, validation, conditional formatting, PivotTables) are expected in any "data view".
**Input:** Mini loaded into a workbook `GlobalMart.xlsx` with sheets `Orders`, `Customers`, `Products`, `Calc`, `Pivot`, `Dashboard`.

---

## Stage A — Cells, references & recalculation

| Step | Feature | Tools | Test | Expected |
|---|---|---|---|---|
| P14.S001 ★ | A1 and R1C1 reference styles | [XL] | toggle | formulas re-render |
| P14.S002 ★ | Relative / absolute / mixed refs (`A1`, `$A$1`, `A$1`, `$A1`), F4 cycling | [XL][GS] | copy `=B2*$K$1` down 12 rows | row refs shift, `$K$1` fixed |
| P14.S003 ★ | Cross-sheet & cross-workbook references, 3-D refs (`Sheet1:Sheet3!A1`) | [XL] | `=SUM(Jan:Dec!B2)` | |
| P14.S004 ★ | Named ranges (workbook/sheet scope), named constants, named formulas | [XL] | `TaxRate = 0.08` | |
| P14.S005 ★ | Structured references to Tables (`tblOrders[@qty]`, `tblOrders[#Totals]`) | [XL] | | auto-extend on new row |
| P14.S006 ★ | Dynamic array spill & `#` spill reference | [XL][GS] | `=UNIQUE(tblOrders[cust_id])` | spills 7 rows |
| P14.S007 ★ | Automatic vs manual calc, F9, iterative calculation (circular refs with max iterations/change) | [XL] | circular interest calc converges | |
| P14.S008 | Volatile functions recalc rules (NOW, RAND, OFFSET, INDIRECT) | [XL] | | |
| P14.S009 | Multi-threaded calc / large-sheet perf (1M rows × 20 cols) | [XL] | P18 | |
| P14.S010 | Precision as displayed / 15-digit precision limit | [XL] | `=0.1+0.2=0.3` → TRUE in Excel (display rounding) — SEM-12 | |
| P14.S011 | 1900 vs 1904 date system; 1900 leap-year bug (serial 60 = 1900-02-29) | [XL] | SEM-10 | |
| P14.S012 | Array formulas (legacy CSE) | [XL] | | |
| P14.S013 | External links / edit links / break links | [XL] | | |

## Stage B — Editing productivity

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S020 ★ | Autofill (series: numbers, dates by day/weekday/month/year, custom lists, growth trend) | [XL][GS] | drag `Jan` → `Feb…Dec`; `2024-01-31` by month → `2024-02-29, 2024-03-31` |
| P14.S021 ★ | Flash Fill | [XL] | P03.S074 |
| P14.S022 ★ | Copy / paste special (values, formats, formulas, transpose, skip blanks, operations add/multiply, paste link, column widths) | [XL][GS] | |
| P14.S023 ★ | Find & replace (in formulas/values/comments, match case, whole cell, wildcards `* ? ~`, formats) | [XL][GS] | |
| P14.S024 ★ | Go To Special (blanks, constants, formulas, errors, visible cells only, row differences) | [XL] | select blanks → fill `=above` |
| P14.S025 | Insert/delete rows/cols/cells with shift, hide/unhide, group/outline (+/−) | [XL][GS] | |
| P14.S026 ★ | Freeze panes, split window, new window/arrange, zoom | [XL][GS] | |
| P14.S027 | Text to Columns | [XL] | P04.S023 |
| P14.S028 | Remove Duplicates (grid) | [XL] | P03.S040 |
| P14.S029 | Sort (multi-level, by colour/icon, left-to-right, custom list) | [XL] | |
| P14.S030 ★ | AutoFilter (text/number/date filters, by colour, search, top 10, above average) | [XL][GS] | ship_mode = Express → 5 rows, status bar sum 1035 |
| P14.S031 | Advanced Filter (criteria range, unique records only, copy to another location) | [XL] | |
| P14.S032 | Subtotal (Data → Subtotal) with outline levels | [XL] | sum sales per ship_mode |
| P14.S033 | Consolidate (by position / category across sheets) | [XL] | |
| P14.S034 | Status bar aggregates (sum, average, count, min, max) on selection | [XL][GS] | |
| P14.S035 | Quick Analysis (formatting, charts, totals, tables, sparklines) | [XL] | |
| P14.S036 | Cell styles, number formats (custom `0.0,,"M"`, `[Red]`, conditional sections `[>1000]`), merge/center, wrap, orientation, borders | [XL][GS] | |
| P14.S037 | Comments (threaded) & notes, @mentions | [XL][GS] | P17 |
| P14.S038 | Hyperlinks, images in cells (`IMAGE()`), checkboxes in cells | [XL][GS] | |
| P14.S039 | Spell check, thesaurus, translate | [XL] | |
| P14.S040 | Keyboard shortcuts parity (Ctrl+Arrow, Ctrl+Shift+L, Alt+=, Ctrl+T, F2, F4…) | [XL] | |

## Stage C — Excel Tables

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S050 ★ | Format as Table (Ctrl+T), table name, header row, banded rows | [XL] | `tblOrders` |
| P14.S051 ★ | Calculated column auto-fill | [XL] | `sales` column fills all 12 rows |
| P14.S052 ★ | Total row with per-column aggregate dropdown (uses SUBTOTAL) | [XL] | sales total 6315; after filter Express → 1035 |
| P14.S053 | Auto-expand on paste/typing | [XL] | |
| P14.S054 | Table slicers | [XL] | |
| P14.S055 | Convert to range / resize table | [XL] | |

## Stage D — Data validation & protection

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S060 ★ | Data validation types: any, whole number, decimal, list (static / range / dynamic spill), date, time, text length, custom formula | [XL][GS] | `ship_mode` dropdown from list |
| P14.S061 | Input message & error alert (stop/warning/information) | [XL] | |
| P14.S062 | Circle invalid data | [XL] | |
| P14.S063 | Dependent dropdowns (INDIRECT / FILTER) | [XL] | sub-category list depends on category |
| P14.S064 ★ | Protect sheet (allow specific actions), lock/unlock cells, allow edit ranges, protect workbook structure, file encryption | [XL][GS protected ranges] | |
| P14.S065 | Hide formulas | [XL] | |
| P14.S066 | Sensitivity labels | [XL][PBI] | P17 |

## Stage E — Conditional formatting

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S070 ★ | Highlight cell rules (>, <, between, equal, text contains, date occurring, duplicate/unique) | [XL][GS] | duplicate `cust_id` in Customers → 2 cells highlighted |
| P14.S071 ★ | Top/bottom rules (top 10 items/%, above/below average) | [XL] | above-average sales (>526.25): O1001, O1002, O1005, O1009 |
| P14.S072 ★ | Data bars (gradient/solid, negative axis), colour scales (2/3-colour), icon sets (thresholds by number/percent/percentile/formula) | [XL][GS colour scale] | |
| P14.S073 ★ | Formula-based rule (`=$K2="Cancelled"` → grey row) | [XL][GS] | O1006 row greyed |
| P14.S074 | Rule manager: precedence, stop if true, applies-to ranges | [XL] | |

## Stage F — PivotTables & PivotCharts

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S080 ★ | Create PivotTable from range/table/data model/external | [XL][GS pivot] | |
| P14.S081 ★ | Rows / Columns / Values / Filters areas; multiple value fields; Σ Values position | [XL] | Region × Category = GOLD-05 |
| P14.S082 ★ | Value field settings: Sum/Count/Average/Max/Min/Product/Count Numbers/StdDev/Var, **Distinct Count** (data model only) | [XL] | distinct customers by region (GOLD-04) |
| P14.S083 ★ | Show Values As (P08.S008) | [XL] | % of column total |
| P14.S084 ★ | Grouping: dates (years/quarters/months/days), numbers (start/end/by), manual selection groups | [XL] | order_date grouped by month → 6 rows |
| P14.S085 ★ | Calculated field & calculated item | [XL] | calc field `Margin = profit/sales` computed on sums → 34.28% total (not avg of ratios) |
| P14.S086 | Report layout (compact/outline/tabular), repeat item labels, blank rows, subtotals top/bottom/off, grand totals on/off | [XL] | |
| P14.S087 | Sort & filter in pivot (label filter, value filter, top 10) | [XL] | |
| P14.S088 | Drill-down (double-click value → new sheet with records) | [XL] | double-click East/Technology (3480) → 2 rows (O1001, O1005) |
| P14.S089 | Show report filter pages | [XL] | one sheet per region |
| P14.S090 | Refresh, refresh on open, change data source, preserve formatting | [XL] | |
| P14.S091 | GETPIVOTDATA auto-generation | [XL] | |
| P14.S092 | PivotTable from Power Pivot model with measures (DAX), KPIs, hierarchies | [XL][PP] | |
| P14.S093 | Convert pivot to CUBE formulas | [XL] | |
| P14.S094 | Recommended PivotTables | [XL] | |
| P14.S095 | Pivot styles | [XL] | |

## Stage G — Collaboration & file behaviour

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P14.S100 | Real-time co-authoring with presence | [XL 365][GS] | two users edit; no conflict |
| P14.S101 | Version history / restore | [XL][GS] | |
| P14.S102 | Sheet views (personal filter/sort without affecting others) | [XL] | |
| P14.S103 | Track changes / show changes | [XL] | |
| P14.S104 | Inspect document, accessibility checker | [XL] | |
| P14.S105 | Print setup (areas, titles, page breaks, headers/footers, fit to page) & PDF export | [XL] | |
| P14.S106 | File formats: xlsx/xlsm/xlsb/xls/csv/ods/pdf/xps/html | [XL] | P16 |
