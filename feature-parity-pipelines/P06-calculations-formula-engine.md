# P06 — Calculations & Formula Engine

**Goal:** prove your expression language(s) cover what users write in Excel formulas, Power Query M, DAX, Tableau calculated fields and KNIME expression nodes — with identical results.
**Input:** `stg_orders_enriched` (Mini), plus `X21 gl_entries` for finance.
**Output:** a calculation test sheet; every row = expression, inputs, expected value.

> Assumption for spreadsheet examples: Mini orders loaded as an Excel Table `tblOrders` with an added column `sales = [@qty]*[@unit_price]*(1-[@discount])`.

---

## Stage A — Expression editor UX (applies to every language)

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P06.S001 ★ | Autocomplete of functions, fields, parameters | all | |
| P06.S002 ★ | Inline signature help & docs | all | |
| P06.S003 ★ | Syntax validation as you type ("The calculation is valid") | [TB][PBI][KN] | |
| P06.S004 | Syntax highlighting, bracket matching, multi-line, comments (`//`, `/* */`) | all | |
| P06.S005 | Drag fields into editor | [TB][KN] | |
| P06.S006 | Ad-hoc calcs typed directly into shelves/pills | [TB] | type `SUM([Sales])*1.1` on Rows |
| P06.S007 | Variables inside an expression | [XL LET][DAX VAR][M let][KN Column Expressions] | |
| P06.S008 | User-defined functions | [XL LAMBDA + Name Manager][PQ custom functions][DAX user-defined functions][KN components] | `fnMargin(p,s) = p/s` reused 3× |
| P06.S009 | Evaluate formula step-by-step | [XL Evaluate Formula][DAX query view] | |
| P06.S010 | Formula auditing: trace precedents/dependents | [XL] | see P14 |
| P06.S011 | Error values and propagation | — | SEM-05: `#DIV/0!`, `#N/A`, `#VALUE!`, `#REF!`, `#NAME?`, `#NUM!`, `#NULL!`, `#SPILL!`, `#CALC!`; DAX BLANK; Tableau NULL |

## Stage B — Excel worksheet function library (by category)

Expected values computed on Mini (see `90-golden-test-cases.md` GOLD-50…GOLD-59).

### B1 Math & trig

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S020 ★ | SUM, SUMIF, SUMIFS | `=SUMIFS(tblOrders[sales],tblOrders[ship_mode],"Express")` | 1035 |
| P06.S021 ★ | SUMPRODUCT | `=SUMPRODUCT(tblOrders[qty],tblOrders[unit_price])` | 6575 |
| P06.S022 | PRODUCT, POWER, SQRT, EXP, LN, LOG, LOG10, ABS, SIGN, MOD, QUOTIENT, GCD, LCM, FACT, COMBIN, PERMUT | `=MOD(-7,3)` | 2 (SEM-06: sign of MOD differs by tool) |
| P06.S023 ★ | ROUND, ROUNDUP, ROUNDDOWN, MROUND, CEILING.MATH, FLOOR.MATH, TRUNC, INT, EVEN, ODD | `=ROUND(2.5,0)` / `=ROUND(-2.5,0)` / `=ROUND(0.125,2)` | 3 / −3 / 0.13 (SEM-03) |
| P06.S024 | RAND, RANDBETWEEN, RANDARRAY (+ seed control in your tool) | | volatile recalc |
| P06.S025 | SUBTOTAL / AGGREGATE (ignore hidden rows / errors) | `=SUBTOTAL(109,…)` after filtering Express | 1035 |
| P06.S026 | SUMSQ, SERIESSUM, MMULT, MINVERSE, MDETERM | `=SUMSQ(tblOrders[qty])` | 3065 |
| P06.S027 | Trig: SIN, COS, TAN, ASIN, ACOS, ATAN2, RADIANS, DEGREES, PI | haversine distance NYC→Paris | ≈ 5,837 km |
| P06.S028 | BASE, DECIMAL, ROMAN, ARABIC | `=ROMAN(2024)` | MMXXIV |

### B2 Statistical

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S030 ★ | COUNT, COUNTA, COUNTBLANK, COUNTIF(S) | `=COUNTBLANK(tblOrders[ship_date])` / `=COUNTIFS(tblOrders[status],"Delivered")` | 1 / 10 |
| P06.S031 ★ | AVERAGE, AVERAGEIF(S), MEDIAN, MODE.SNGL, MODE.MULT | `=AVERAGEIFS(tblOrders[sales],tblOrders[ship_mode],"Standard")` / `=MEDIAN(sales)` / `=MODE.SNGL(sales)` | 754.2857 / 200 / 200 |
| P06.S032 ★ | MIN, MAX, MINIFS, MAXIFS, LARGE, SMALL | `=MAXIFS(sales,status,"Delivered")` / `=LARGE(sales,3)` / `=SMALL(sales,2)` | 1200 / 1150 / 75 |
| P06.S033 ★ | STDEV.S, STDEV.P, VAR.S, VAR.P | on sales | 683.0917 / 654.0105 / 466614.2045 / 427729.6875 |
| P06.S034 ★ | QUARTILE.INC/EXC, PERCENTILE.INC/EXC, PERCENTRANK.INC | Q3 INC / Q3 EXC / P90 INC / P90 EXC / `PERCENTRANK.INC(sales,200)` | 692.5 / 997.5 / 1195 / 1956 / 0.454 (truncated to 3 sig. digits) |
| P06.S035 | RANK.EQ, RANK.AVG | `=RANK.EQ(200,sales)` / `=RANK.AVG(200,sales)` | 6 / 6.5 |
| P06.S036 | GEOMEAN, HARMEAN, TRIMMEAN, AVEDEV, DEVSQ | qty geomean / harmean; `=TRIMMEAN(sales,0.2)`; `=AVEDEV(sales)` | 3.6039 / 2.2005 / 398.5 / 510.8333 |
| P06.S037 | SKEW, KURT, SKEW.P | on sales | 1.8646 / 3.2205 |
| P06.S038 ★ | CORREL, PEARSON, COVARIANCE.S/P, RSQ, SLOPE, INTERCEPT, STEYX | monthly sales vs month#: SLOPE / INTERCEPT / RSQ | −175.8571 / 1668 / 0.1260 |
| P06.S039 ★ | FORECAST.LINEAR, TREND, GROWTH, LINEST, LOGEST | `=FORECAST.LINEAR(7,monthly,{1..6})` | 437 |
| P06.S040 | FORECAST.ETS, .CONFINT, .SEASONALITY, .STAT | Full monthly series | seasonality detected = 12 |
| P06.S041 | Distributions: NORM.DIST/INV, NORM.S.DIST, T.DIST(.2T/.RT), T.INV, CHISQ.DIST/TEST, F.DIST, BINOM.DIST, POISSON.DIST, EXPON.DIST, LOGNORM, GAMMA, BETA, WEIBULL, HYPGEOM | `=NORM.S.INV(0.975)` | 1.959964 |
| P06.S042 | Tests: T.TEST, Z.TEST, F.TEST, CHISQ.TEST, CONFIDENCE.NORM/T | see P09 | |
| P06.S043 | FREQUENCY (array), PROB, STANDARDIZE | `=FREQUENCY(qty,{1,5,20})` | {3,6,2,1} (GOLD-20) |

### B3 Lookup & reference / dynamic arrays

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S050 ★ | XLOOKUP, VLOOKUP, HLOOKUP, LOOKUP, INDEX, MATCH, XMATCH | see P05 Stage D | |
| P06.S051 ★ | FILTER | `=ROWS(FILTER(tblOrders,tblOrders[qty]>=10))` | 3 (`O1003`,`O1006`,`O1011`) |
| P06.S052 ★ | UNIQUE, SORT, SORTBY | `=COUNTA(UNIQUE(tblOrders[cust_id]))` | 7 |
| P06.S053 | SEQUENCE, RANDARRAY, MAKEARRAY | `=SEQUENCE(3)` | {1;2;3} spills |
| P06.S054 | TAKE, DROP, CHOOSEROWS, CHOOSECOLS, EXPAND, VSTACK, HSTACK, TOROW, TOCOL, WRAPROWS, WRAPCOLS | `=TAKE(SORTBY(id,sales,-1),3)` | O1005, O1001, O1009 |
| P06.S055 | GROUPBY, PIVOTBY, PERCENTOF | `=GROUPBY(ship_mode,sales,SUM)` | Express 1035, Standard 5280 |
| P06.S056 | OFFSET, INDIRECT, ADDRESS, ROW(S), COLUMN(S), AREAS, CHOOSE, TRANSPOSE, HYPERLINK, FORMULATEXT | | volatile flags |
| P06.S057 | Spill ranges `A2#`, implicit intersection `@` | | `#SPILL!` when blocked |
| P06.S058 | LAMBDA helpers: MAP, REDUCE, SCAN, BYROW, BYCOL, ISOMITTED | `=SCAN(0,monthly,LAMBDA(a,b,a+b))` | running 1740…6315 (GOLD-08) |
| P06.S059 | TRIMRANGE / trim refs (`A:.A`) | | |

### B4 Text

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S060 ★ | LEFT, RIGHT, MID, LEN, FIND (case-sens.), SEARCH (wildcards) | `=FIND("@","alice@x.com")` | 6 |
| P06.S061 ★ | TRIM, CLEAN, UPPER, LOWER, PROPER | `=PROPER(TRIM("  bob smith "))` | Bob Smith |
| P06.S062 ★ | CONCAT, CONCATENATE, `&`, TEXTJOIN | `=TEXTJOIN(", ",TRUE,SORT(UNIQUE(region)))` | Asia, East, Europe, West |
| P06.S063 | TEXTBEFORE, TEXTAFTER, TEXTSPLIT | `=TEXTAFTER("alice@x.com","@")` | x.com |
| P06.S064 | SUBSTITUTE (nth instance), REPLACE, REPT, EXACT, CHAR, CODE, UNICHAR, UNICODE | | |
| P06.S065 ★ | TEXT, VALUE, NUMBERVALUE (locale), FIXED, DOLLAR | `=TEXT(DATE(2024,3,3),"dddd")` / `=NUMBERVALUE("1.234,56",",",".")` | Sunday / 1234.56 |
| P06.S066 | REGEXTEST, REGEXEXTRACT, REGEXREPLACE | `=REGEXEXTRACT("O1012","\d+")` | 1012 |
| P06.S067 | ARRAYTOTEXT, VALUETOTEXT | | |
| P06.S068 | TRANSLATE, DETECTLANGUAGE (Excel 365) / COPILOT() / AI functions | | P19 |

### B5 Date & time

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S070 ★ | DATE, YEAR, MONTH, DAY, TODAY, NOW, TIME, HOUR, MINUTE, SECOND | | |
| P06.S071 ★ | EOMONTH, EDATE | `=EOMONTH("2024-02-14",0)` / `=EDATE("2024-01-31",1)` | 2024-02-29 / 2024-02-29 |
| P06.S072 ★ | WEEKDAY (return types 1/2/3/11–17), WEEKNUM (types 1/2/11–17/21), ISOWEEKNUM | `=WEEKNUM("2024-03-03")` / `=ISOWEEKNUM("2024-03-03")` | 10 / 9 (GOLD-42) |
| P06.S073 ★ | NETWORKDAYS, NETWORKDAYS.INTL (weekend mask `"0000011"`), WORKDAY, WORKDAY.INTL, holidays list | `=NETWORKDAYS("2024-03-03","2024-03-08")` / `=WORKDAY("2024-05-24",3,{"2024-05-27"})` | 5 / 2024-05-30 |
| P06.S074 | DATEDIF ("Y","M","D","YM","MD","YD"), YEARFRAC (basis 0–4), DAYS, DAYS360 | `=DATEDIF("1985-03-02","2024-06-30","Y")` / `"YM"` | 39 / 3 |
| P06.S075 | DATEVALUE, TIMEVALUE, serial numbers | `=DATEVALUE("2024-01-05")` | 45296 (1900 system; SEM-10) |

### B6 Logical & information

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S080 ★ | IF, IFS, SWITCH, AND, OR, NOT, XOR, TRUE, FALSE | `=IFS(qty>20,"bulk",qty>=5,"medium",TRUE,"small")` | bulk 1 / medium 3 / small 8 |
| P06.S081 ★ | IFERROR, IFNA, ISERROR, ISNA, ISBLANK, ISNUMBER, ISTEXT, ISLOGICAL, ISEVEN, ISODD, ISREF, ISFORMULA, ERROR.TYPE, N, T, TYPE, CELL, INFO, SHEET(S) | `=IFERROR(1/0,"n/a")` | n/a |
| P06.S082 | LET + LAMBDA composition | `=LET(s,sales,c,cost,SUM(s-c))` | 2165 |

### B7 Financial

| Step | Function(s) | Example | Expected |
|---|---|---|---|
| P06.S090 ★ | PMT, IPMT, PPMT, PV, FV, NPER, RATE | `=PMT(5%/12,36,30000)` / `=FV(4%/12,60,-200)` | −899.13 / 13,259.80 |
| P06.S091 ★ | NPV, XNPV, IRR, XIRR, MIRR | `=NPV(10%,3000,4200,6800)-10000` / `=IRR({-10000,3000,4200,6800})` | 1,307.29 / 16.34% |
| P06.S092 | SLN, DB, DDB, SYD, VDB | `=SLN(10000,1000,5)` / `=DDB(10000,1000,5,1)` | 1800 / 4000 |
| P06.S093 | CUMIPMT, CUMPRINC, EFFECT, NOMINAL, PRICE, YIELD, DURATION, ACCRINT, COUPDAYS… | | |
| P06.S094 | STOCKHISTORY, Data Types fields | | |

### B8 Database & engineering & web

| Step | Function(s) | Notes |
|---|---|---|
| P06.S100 | DSUM, DAVERAGE, DCOUNT, DGET, DMAX (criteria ranges) | criteria-range semantics (OR across rows, AND across columns) |
| P06.S101 | CONVERT, BIN2DEC, HEX2DEC, BITAND, COMPLEX, IMSUM, DELTA, ERF | |
| P06.S102 | WEBSERVICE, FILTERXML, ENCODEURL | |
| P06.S103 | CUBEVALUE, CUBEMEMBER, CUBESET (formulas against the data model) | links P07 model to grid |
| P06.S104 | GETPIVOTDATA | `=GETPIVOTDATA("sales",$A$3,"region","East")` → 3900 |

## Stage C — Power Query M

| Step | Function family | Example | Expected |
|---|---|---|---|
| P06.S120 ★ | `Table.*` (AddColumn, SelectRows, Group, Pivot, Unpivot, NestedJoin, Buffer, TransformColumns, ReplaceValue, Distinct, Sort, FillDown, Combine, Profile) | full Mini enrichment in M | equals P04 checkpoint |
| P06.S121 | `Text.*` (Trim, Proper, Split, BeforeDelimiter, PadStart, Contains, Select, Remove) | | |
| P06.S122 | `Number.*`, `Date.*`, `DateTime.*`, `DateTimeZone.*`, `Duration.*` | `Date.EndOfMonth(#date(2024,2,14))` | 2024-02-29 |
| P06.S123 | `List.*` (Generate, Accumulate, Dates, Sum, Distinct, Zip, Transform) | `List.Accumulate` running total | |
| P06.S124 | `Record.*`, `Json.*`, `Xml.*`, `Binary.*`, `Csv.*`, `Web.Contents` | | |
| P06.S125 | `try … otherwise`, `error`, `each`/`_`, `let … in`, `@` recursion | recursive manager path | GOLD-14 |
| P06.S126 | Type system: `type table [a = number]`, `Value.Type`, metadata (`meta`) | | |
| P06.S127 | `Splitter.*`, `Combiner.*`, `Comparer.*`, `Culture` args | | |

## Stage D — DAX (Power BI / Power Pivot)

| Step | Function family | Example | Expected on Mini |
|---|---|---|---|
| P06.S140 ★ | Aggregators: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTROWS, DISTINCTCOUNT, DISTINCTCOUNTNOBLANK | `DISTINCTCOUNT(orders[cust_id])` | 7 |
| P06.S141 ★ | Iterators: SUMX, AVERAGEX, MINX, MAXX, COUNTX, RANKX, CONCATENATEX, PRODUCTX, MEDIANX, PERCENTILEX.INC | `SUMX(orders, orders[qty]*orders[unit_price]*(1-orders[discount]))` | 6315 |
| P06.S142 ★ | CALCULATE + filter modifiers: ALL, ALLEXCEPT, ALLSELECTED, REMOVEFILTERS, KEEPFILTERS, USERELATIONSHIP, CROSSFILTER, TREATAS | `DIVIDE([Sales], CALCULATE([Sales], ALL(customers[region])))` for East | 0.6176 |
| P06.S143 ★ | Table functions: FILTER, VALUES, DISTINCT, SUMMARIZE, SUMMARIZECOLUMNS, ADDCOLUMNS, SELECTCOLUMNS, GENERATE, CROSSJOIN, UNION, INTERSECT, EXCEPT, TOPN, DATATABLE, GROUPBY, NATURALINNERJOIN | `COUNTROWS(TOPN(3, VALUES(products[product_name]), [Sales]))` | 3 |
| P06.S144 ★ | Context functions: HASONEVALUE, SELECTEDVALUE, ISFILTERED, ISCROSSFILTERED, ISINSCOPE, EARLIER, RELATED, RELATEDTABLE, LOOKUPVALUE | `ISINSCOPE` to switch subtotal logic | |
| P06.S145 ★ | Time intelligence: TOTALYTD/QTD/MTD, DATESYTD, SAMEPERIODLASTYEAR, DATEADD, PARALLELPERIOD, PREVIOUSMONTH, DATESINPERIOD, DATESBETWEEN, OPENINGBALANCE*, CLOSINGBALANCE*, ENDOFMONTH, FIRSTDATE, LASTNONBLANK | `TOTALYTD([Sales (excl. cancelled)], 'Date'[Date])` at June | 6115 (GOLD-17) |
| P06.S146 | Window functions: OFFSET, INDEX, WINDOW, RANK, ROWNUMBER, ORDERBY, PARTITIONBY, MATCHBY | `CALCULATE([Sales], OFFSET(-1, ALLSELECTED('Date'[Month])))` | previous-month |
| P06.S147 | Visual calculations: RUNNINGSUM, MOVINGAVERAGE, PREVIOUS, NEXT, FIRST, LAST, COLLAPSE, EXPAND | `MOVINGAVERAGE([Sales],3)` at 2024-05 | 1318.33 |
| P06.S148 | Parent-child: PATH, PATHITEM, PATHLENGTH, PATHCONTAINS | `PATH(emp[emp_id], emp[manager_id])` for E8 | `E1|E2|E4|E8` (GOLD-14) |
| P06.S149 | Info/logic: IF, SWITCH(TRUE()), COALESCE, ISBLANK, BLANK, IFERROR, DIVIDE (alt result), USERPRINCIPALNAME, USERCULTURE | `DIVIDE(1,0,-1)` | −1 |
| P06.S150 | Text/date/math: FORMAT, CONCATENATE, COMBINEVALUES, DATEDIFF, EOMONTH, CALENDAR, CALENDARAUTO, ROUND, MROUND, CONVERT | | |
| P06.S151 | Statistical: STDEV.S, VAR.P, NORM.DIST, SAMPLE, PERCENTILE.INC, GEOMEAN | | matches Excel |
| P06.S152 | NAMEOF, SELECTEDMEASURE, SELECTEDMEASURENAME (calc groups), ISSELECTEDMEASURE | | P07 |
| P06.S153 | DAX query view: `EVALUATE`, `DEFINE MEASURE`, `ORDER BY` | run ad-hoc query, returns table | |
| P06.S154 | Quick measures (UI-generated DAX templates) | [PBI] | running total, % of total, YoY, weighted avg, star rating | generated DAX correct |

## Stage E — Tableau calculation language

| Step | Function family | Example | Expected |
|---|---|---|---|
| P06.S170 ★ | Aggregate: SUM, AVG, COUNT, COUNTD, MIN, MAX, MEDIAN, PERCENTILE, STDEV, STDEVP, VAR, ATTR, COLLECT | `COUNTD([cust_id])` | 7 |
| P06.S171 ★ | Logical: IF/ELSEIF/ELSE/END, IIF, CASE/WHEN, IFNULL, ZN, ISNULL, ISDATE, IN | `ZN(SUM([refund]))` | |
| P06.S172 ★ | String: CONTAINS, STARTSWITH, SPLIT, LEFT, MID, FIND, FINDNTH, REPLACE, TRIM, UPPER, PROPER (2023+), REGEXP_EXTRACT, REGEXP_MATCH, REGEXP_REPLACE, REGEXP_EXTRACT_NTH | `SPLIT([email],"@",2)` | x.com |
| P06.S173 ★ | Date: DATEADD, DATEDIFF, DATENAME, DATEPART, DATETRUNC, DATEPARSE, MAKEDATE, TODAY, ISOWEEK, ISOYEAR, week_start parameter | `DATEDIFF('day',[order_date],[ship_date])` | ship_days (GOLD-02) |
| P06.S174 ★ | LOD: `{FIXED …}`, `{INCLUDE …}`, `{EXCLUDE …}`, table-scoped `{MIN([date])}` | P08 | |
| P06.S175 ★ | Table calcs: RUNNING_SUM, WINDOW_SUM/AVG/…, LOOKUP, PREVIOUS_VALUE, INDEX, FIRST, LAST, SIZE, RANK, RANK_DENSE, RANK_MODIFIED, RANK_UNIQUE, RANK_PERCENTILE, TOTAL, SCRIPT_REAL/STR/INT/BOOL (analytics extension) | P08 | |
| P06.S176 | Type conversion: INT, FLOAT, STR, DATE, DATETIME | | |
| P06.S177 | Spatial: MAKEPOINT, MAKELINE, DISTANCE, BUFFER, AREA, INTERSECTS, OUTLINE, SHAPETYPE | P11 | |
| P06.S178 | User functions: USERNAME, FULLNAME, ISMEMBEROF, USERDOMAIN | P17 RLS | |
| P06.S179 | Pass-through: RAWSQL_*, RAWSQLAGG_* | | |
| P06.S180 | Model functions: MODEL_QUANTILE, MODEL_PERCENTILE | P09 | |

## Stage F — KNIME expression nodes

| Step | Node | Example | Expected |
|---|---|---|---|
| P06.S190 ★ | Math Formula | `$qty$ * $unit_price$ * (1 - $discount$)` | GOLD-02 |
| P06.S191 ★ | String Manipulation | `capitalize(strip($name$))`, `regexReplace`, `padLeft` | |
| P06.S192 ★ | Rule Engine / Rule Engine Dictionary | ordered rules | P02.S046 |
| P06.S193 | Column Expressions (multi-column, multi-line JS-like) | | |
| P06.S194 | Expression node (new KNIME 5 expression language) | `if($qty > 20, "bulk", "normal")` | |
| P06.S195 | Date&Time nodes: Date&Time Shift, Difference, Extract Fields, Round | | |
| P06.S196 | Java Snippet, Python Script, R Snippet | arbitrary code over table | identical results |
| P06.S197 | Flow-variable-driven expressions | `$${Dthreshold}$$` | P15 |

## Stage G — Other engines worth matching

| Step | Feature | Tool |
|---|---|---|
| P06.S210 | Set analysis `{<Year={2024}>}` | [QK] |
| P06.S211 | LookML measures/dimensions, `sql_trigger`, derived tables, Liquid templating | [LK] |
| P06.S212 | Alteryx Formula with multi-field formula (apply to many columns) | [AX] |
| P06.S213 | Google Sheets QUERY() (SQL-like over a range), ARRAYFORMULA, IMPORTRANGE, GOOGLEFINANCE | [GS] |
| P06.S214 | SQL as a first-class calc language (SQL Executor on in-memory tables) | [KN DB nodes][AX] |
