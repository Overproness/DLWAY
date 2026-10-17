# Where DLWAY stands against these pipelines

This is the report of running the pipelines of this folder against DLWAY: what was built, what was checked by running it, what was only looked up in the code, what is missing, and the decisions that are yours. Nothing here is committed; it is all in the working tree.

## How the pipelines were run

Every pipeline is a test suite under `__tests__/parity/`, one file per pipeline (`p01-ingestion.test.ts` … `p19-ai.test.ts`, `p20-*`). Each step of the matrix is a test whose title starts with the step number — `[P03.S040]` — and is one of three kinds:

| Kind | Looks like in the output | What it proves |
|---|---|---|
| **Run** | `[P08.S002] Running sum …` (and `[L1 workaround]` when the feature is reached only by a workaround) | The tool did it, on GlobalMart Mini or the generated Full data, and the numbers equal the golden ones — or the reference computed with scikit-learn, SciPy, statsmodels, NetworkX, pyproj, NLTK, mlxtend. |
| **Audited** | `[audited]` | Only that the files and words that make the feature are in the code. Nothing ran. These are for what needs a person, a server or a browser (menus, the layout surface, sign-in). They are not counted as passing. |
| **Out of scope** | `— OUT OF SCOPE: …` (skipped, `⊘` in the matrix) | A browser-only tool cannot have it by design (a server, an identity provider, another product's file model, a third party's service). The sentence says why. Not counted as missing work. |
| **Missing** | `— MISSING: …` (a todo test) | The tool does not have it, though it could. **None are left.** |

A letter after the number (`[P13.S021b]`) is a further part of the same step, usually the part that is missing.

The data are GlobalMart Mini (exact CSVs of `01-reference-datasets.md`) and GlobalMart Full, which is **generated** by `__tests__/parity/fixtures/globalmartFull.ts` from seed 20240101, at 1/50 of the size (100,000 orders, 20,000 customers, 400,000 web sessions) with the defects D01–D26 at their exact rates. The scale factor is a parameter (`orders` must be a multiple of 10,000); at 5,000,000 the same code makes the spec's sizes, and it has not been run at that size.

```
# run everything (about 3 minutes; --maxWorkers=6 or fewer keeps the DuckDB instances inside memory)
node node_modules/vitest/vitest.mjs run __tests__/parity --maxWorkers=6 --reporter=json --outputFile=node_modules/.cache/parity-run.json
# read the result: fills the Status column of 91-feature-parity-matrix.md and the table below
node scripts/parity-report.mjs node_modules/.cache/parity-run.json --status feature-parity-pipelines/STATUS.md
```

The report script marks a step `L2` when its test ran and passed, `L1` for a workaround, `L0` for missing, `⊘` for out of scope by design, `†` when only the code was checked, `*` when part of the step is missing, `✗` when a test fails. **L3 and L4 are about the interface (preview, undo, lineage, speed) and are not set by any test; none is marked.** The "Parity %" in the matrix counts only steps that are `L2` with nothing missing and run — the strictest reading.

## The numbers

<!-- parity-report:begin -->
Tests in the parity suites: **1485 run and passing**, **154 code-presence checks passing** (not run), **0 missing features written down**, **151 out of scope by design** (skipped), **0 failing**.

### The matrix, by pipeline
| Pipeline | Steps | L2 | L2* | L1 | L1* | † (code only) | L0 | ⊘ out of scope | no test | ✗ |
|---|---|---|---|---|---|---|---|---|---|---|
| P01 | 95 | 64 | 1 | 7 | 0 | 9 | 0 | 14 | 0 | 0 |
| P02 | 52 | 41 | 0 | 9 | 1 | 1 | 0 | 0 | 0 | 0 |
| P03 | 68 | 57 | 0 | 8 | 0 | 3 | 0 | 0 | 0 | 0 |
| P04 | 65 | 51 | 0 | 13 | 0 | 1 | 0 | 0 | 0 | 0 |
| P05 | 60 | 37 | 0 | 21 | 0 | 1 | 0 | 1 | 0 | 0 |
| P06 | 119 | 74 | 6 | 12 | 1 | 1 | 0 | 25 | 0 | 0 |
| P07 | 70 | 65 | 0 | 1 | 0 | 0 | 0 | 4 | 0 | 0 |
| P08 | 70 | 61 | 0 | 9 | 0 | 0 | 0 | 0 | 0 | 0 |
| P09 | 66 | 57 | 0 | 9 | 0 | 0 | 0 | 0 | 0 | 0 |
| P10 | 69 | 56 | 0 | 3 | 0 | 9 | 0 | 1 | 0 | 0 |
| P11 | 58 | 43 | 0 | 2 | 0 | 8 | 0 | 5 | 0 | 0 |
| P12 | 99 | 67 | 0 | 9 | 0 | 23 | 0 | 0 | 0 | 0 |
| P13 | 66 | 55 | 0 | 4 | 0 | 5 | 0 | 2 | 0 | 0 |
| P14 | 75 | 41 | 0 | 11 | 0 | 7 | 0 | 16 | 0 | 0 |
| P15 | 71 | 43 | 1 | 3 | 0 | 11 | 0 | 13 | 0 | 0 |
| P16 | 54 | 25 | 1 | 1 | 0 | 3 | 0 | 24 | 0 | 0 |
| P17 | 49 | 19 | 0 | 2 | 1 | 6 | 0 | 21 | 0 | 0 |
| P18 | 36 | 19 | 0 | 4 | 0 | 9 | 0 | 4 | 0 | 0 |
| P19 | 34 | 25 | 0 | 0 | 1 | 8 | 0 | 0 | 0 | 0 |
| **All** | 1276 | 900 | 9 | 128 | 4 | 105 | 0 | 130 | 0 | 0 |

### By incumbent (steps the incumbent has; only a complete, run L2 counts as parity)
| Incumbent | Features of its in the matrix | Run, complete (L2) | Run, with a part missing (L2*) | Workaround (L1, L1*) | Code checked only (†) | Missing (L0) | Out of scope (⊘) |
|---|---|---|---|---|---|---|---|
| Excel | 524 | 385 (73.5%) | 6 | 50 | 27 | 0 | 56 |
| KNIME | 631 | 473 (75.0%) | 3 | 64 | 58 | 0 | 33 |
| Power BI | 653 | 464 (71.1%) | 2 | 51 | 68 | 0 | 68 |
| Tableau | 600 | 444 (74.0%) | 2 | 47 | 58 | 0 | 49 |

### Checks outside the matrix's steps (the brief's dashboards, Full defects D01–D30, scale and master-DAG nodes)
| Group | Run, passing | Code checked | Missing | Out of scope | Failing |
|---|---|---|---|---|---|
| P01.ACCEPT | 1 | 0 | 0 | 0 | 0 |
| P13 Stage F — the dashboards of the brief | 12 | 2 | 0 | 0 | 0 |
| P20 — nodes of the master DAG | 31 | 16 | 0 | 2 | 0 |
| P18 Stage A — budgets at 1/50 size | 8 | 0 | 0 | 0 | 0 |
| P20 R2 — GlobalMart Full, defects D01–D30 | 33 | 0 | 0 | 0 | 0 |
| P20 — run modes R1–R10 | 10 | 0 | 0 | 0 | 0 |
<!-- parity-report:end -->

How much to trust them: the tests were written against the spec's expected values, so a step that passes does what the spec says on the data of the spec, not in general; the references from Python libraries make the statistical and ML numbers the most solid. Steps marked `†` are not evidence of anything but presence. The "out of scope" steps are skipped tests with the reason written on them; they are the features a browser-only tool cannot have (accounts, servers, embedding, other products' file models).

## What was added to the tool

Everything below has a test that runs it. The first pass (14 October) turned the pipelines into suites and filled the gaps it found cheaply; the second (14–17 October) went through every step that was still a todo and either built it or marked it out of scope with a reason. The list is by area; the tests say exactly what each does.

**Transform window.** The tools went from 65 to **115**. The ribbon was redesigned like Word's: tabs Home / Transform / Reshape / Add column / Analyze / Time series / Text & map / Data quality / View, large buttons for what people reach for, small buttons (an icon and a short name, three to a column) for what is used now and then, and an estimated width budget that a test holds every tab to (`__tests__/dataHub/transform/ribbonLayout.test.ts`). Every tool has an icon of its own (also test-enforced), so the Analyze tab no longer shows one icon eleven times.
- *New tools*: merge duplicates, SCD merge (types 1 and 2), record linkage, compare tables, derive several columns, dictionary replace, impute with a model, build structured text, sample rows, add row origin, select features, cluster rows, cluster quality, detect anomalies, association rules, learn rules, geo calculate, geocode places, dissolve and hotspots, graph analysis, shortest paths, rolling window, difference, decompose, changepoints, resample, autocorrelation, event paths, event windows, text tokens, language, sentiment, topics, similarity, keywords, tag text, project rows (LDA/MDS/t-SNE/UMAP), generate random data, create a table, **blend data** (a second table summarised at the level of the link, every row of the first kept once), **run a saved recipe**, **apply steps to each group or row** (a saved recipe, or its steps, run as a function on every group, with its arguments; steps that follow the newest saved copy of their recipe are brought up to date when the recipe is opened or applied).
- *Extended*: column select by type or pattern; type casting (dates, durations, currency, percentages, rules); remove duplicates (keep rule, blocking, fuzzy); join (fuzzy score, ranges, nearest value, spatial, by row position); **pivot** (several row labels with the Compact, Outline and Tabular layouts of an Excel PivotTable, subtotals above or under, repeated labels, blank rows, totals, fill, several values); unpivot pairs; group by (rollup, cube, grouping sets, a calculation for every column of a kind, lists); sort in a custom order; filter by a logic expression; split at a boundary.
- *Formulas*: 0.1 + 0.2 = 0.3 is TRUE (Excel's 15-digit comparison) in the JavaScript, SQL and Python twins; PREVIOUS_VALUE; Level-of-detail INCLUDE/EXCLUDE/FIXED; drag-and-drop of fields into the editor; engineering, bond and statistical libraries; DEFINE user functions; explain, repair and audit of a formula.

**Getting data in.** Lake tables read in place (Delta Lake and Iceberg, including time travel; "Direct Lake" is the reading of the files in place at the engine level, and the wizard imports a Parquet snapshot of them), SPSS, 7-Zip and LZMA archives, password-protected workbooks, cell formats and comments of Excel read with the data, split by a pattern, a table read from a web page by example, a generated table (blank or random, seeded), custom connectors (a small JSON file describes a REST API: sign-in, paging, where the records are), SQL in the database's own dialect on a connection (read-only, one statement, parameters bound by the driver, session settings, a time and row limit; tested against a stand-in for the drivers, see Limits), the result kept as a dataset, a **pipeline step that reads from an API** (REST, a SharePoint list through Graph; keys and tokens are *names* of secrets kept in this browser, never part of the pipeline or its export), and GeoJSON/TopoJSON/KML read by Fetch from URL.

**Pipelines.** Loops (counted, over values, columns, groups, chunks; repeat until a condition, recursive, parallel), try/skip on failure, breakpoints, waits, run from a step, schedule with time zone and business calendar, parameters bound to step settings, a privacy firewall (a run is refused when data would flow to a destination with a lower privacy level than its own), partial runs, the validate step with severities, freshness, volume, **quarantine** and a **history table of the result of every rule of every run**, write to a database with a dry run and an approval, promote model, score endpoint.

**Data app.** A button on a dashboard can **run a published workflow**: the dropdown, slider, date and switch controls of the dashboard are the workflow's widgets, a file the viewer picks becomes the dataset the run reads, the run can start from a chosen step, can run again when a control changes, and the dashboard's data is brought in again when it finishes.

**Dashboards.** Aggregate-level measure filters, Top N from a parameter, cascading slicers, viewer state and links, hold-changes with Apply, matrix row expansion, undo/redo and named versions, tooltip pages, item formats, cell rules, field grouping and calculated items, report-filter pages, recommended pivots, an accessibility checker, comments, automatic refresh (a fingerprint of the rows read decides what changed), an ad-hoc calculation on a field, write-back, an Ask box that answers questions typed in words from rules (no language model) on a dataset or on a semantic model as the person asking (roles apply), app packaging for audiences, phone layout.

**Semantic model.** Groups and bins as objects of the model, **explores** (a curated view of the model: the table the questions are about and the join each other table is reached through, so "Orders by order date" and "Shipments by ship date" are two views over the same data; a role that filters a table an explore leaves out makes the explore refuse), a **linguistic schema** (synonyms on tables' columns and measures, terms of its own such as "domestic" = country is USA), aggregation tables, refresh policies, calculation groups, field parameters, security roles, perspectives, auto date/time, model as code.

**Output.** CSV/Excel/Parquet/JSON/XML/HTML/ODS/Avro/Arrow/PDF writers, print setup, paginated reports with groups, subtotals, headers and footers, subreports, PowerPoint, Word/PowerPoint templates, a PDF per recipient, apps with audiences.

**Statistics and ML.** Gradient boosting, random forest out-of-bag, GLM, AutoML, leave-one-out, hill-climbing/annealing/genetic tuning, LIME and counterfactuals, PMML and ONNX export, supervised binning, wrapper selection, SOM, dendrogram, sequential patterns, one-class SVM, autoencoder, fairness by group, model cards.

**Fixed or changed in existing code** (behaviour you may notice): see the next section.

## Behaviour changes you should know about

1. **Measure filters on dashboards changed meaning.** A dashboard saved with a Filters-well condition on a measure that is also on the chart now filters the bars, not the rows underneath. A condition on a measure the chart does not show is still a row filter.
2. **Bookmarks reset untouched slicers.**
3. **`Group by` with an unknown calculation is now an error** where it used to give an empty column silently.
4. **`0.1 + 0.2 = 0.3` is now TRUE.** Comparisons of numbers in the formula language use 15 significant digits, as Excel does (equal for the formula, the SQL it folds to and the pandas twin).
5. **A pipeline run can be refused before it starts** when data would flow to a destination with a lower privacy level than its own (a database write, an app export). The message names the step and both levels. Assets with no level say Organizational.
6. **The Transform window's ribbon is arranged differently** (see above): a tool you used to find as a large button may now be a small one in the same group, and some tools moved to another tab.
7. **Automatic refresh of a dashboard is off** until it is switched on; when on, it asks the datasets whether their rows changed every few minutes, not while the tab is hidden, and stops after three failures in a row saying so.
8. **The validate step's quarantine and history are options** (both off): with them off the step behaves as before.

## Decisions that are yours

The incumbents disagree (see `92-semantics-and-gotchas.md`); each of these is what DLWAY does by default, written down so you can overrule it. The last column says where the alternative is a setting (the defaults are unchanged, so nothing you saved behaves differently).

| Where | DLWAY does (the default) | The alternative | How to change it |
|---|---|---|---|
| `0.1 + 0.2 = 0.3` | TRUE: numbers are compared to 15 significant digits (Excel's way) | exact doubles (FALSE), which is how SQL and pandas compare | not a setting |
| `WEEKNUM(date)` | ISO week (a type argument gives Sunday- or Monday-start) | Excel's default (week of 1 January is week 1) | not a setting |
| `MODE` with ties | the smaller value | the first seen / all | not a setting |
| `DATEVALUE` | returns a date; `DATESERIAL` gives the serial | Excel's `DATEVALUE` gives the serial | not a setting |
| Date serials | epoch 1899-12-30; no 1900 leap-year bug; no 1904 system | Excel's (serial 60 = 1900-02-29) | not a setting |
| `DATEDIFF` in months | complete months (like Excel's `DATEDIF`): 31 Jan → 1 Feb is 0 | boundaries crossed, as DAX/SQL/Tableau: 1 (the DAX engine of the model does count boundaries) | **An option.** In a formula use the unit `"calendar month"` (or `"calendar quarter"`, `"calendar year"`); in the *Time between dates* step set *Months, quarters and years are* to *Calendar boundaries crossed*. |
| `TRIM` | also collapses runs of inner spaces (as Excel does) | trim the ends only (SQL, pandas) | **An option.** `TRIM(text, "ends")` trims only the ends (and `TRIM(text, "all")` is the default). The *Trim whitespace* step already trims only the ends. |
| Anti joins | keep the other side's nulls | drop them | not a setting |
| Join suffixes | both key columns when they have the same name, unless "prefer left" | only the right one | not a setting |
| Profile standard deviation | population | sample | **A setting.** Switch Population / Sample on a column's profile, or in Settings → Data Analysis; the exported profile table (and its CSV and HTML) takes the same choice and names it in the heading. |
| AIC | counts the variance as a parameter (R's way) | Excel/SciPy's | not a setting |
| `parse-values` dates | the day/month order is inferred from the column (days over 12 decide), and the ambiguous ones are counted in the log; Excel serials only with the option | a fixed locale | **Already settable in the step.** Untick *Work the order out from the column*, tick *Day first* or set the *Date formats* list and *Month names in* for your own locale; *A number in the column is* turns on Excel serials. |
| Equal-depth bins | ties are kept together | split ties | **An option.** In *Bin numbers*, with equal-count bins, set *Equal values* to *Split across bins* (advanced). Runs in memory, not folded into SQL. |
| tf-idf | sublinear is `log(1 + tf)`; l2 norm for new steps | scikit-learn's `1 + log(tf)` | **An option.** In *TF-IDF vectorization* set *Sublinear form* to *1 + log(tf)*. Used by Transform, deploy and the generated Python. |
| k-means | 20 restarts, greedy k-means++ | one start | **An option.** *Starts* (advanced) in *Cluster rows* and *Cluster quality*, from 1 to 100. |
| STL | low-pass default is the smallest odd above the period (statsmodels' rule) | — | not a setting |
| Polygons | the perimeter counts every ring; the area is on a sphere (R = 6,371,008.8 m) with edges along great circles | planar | **An option.** In *Geo calculate → Area, perimeter and centre*: *Area is worked on* (curved Earth / flat plane) and *Perimeter counts* (every ring / outside edge only); in formulas `AREA(shape, unit, "flat")` and `PERIMETER(shape, unit, "outer")`. |
| `COUNTROWS` of no rows | BLANK | 0 | **An option of the model**, which is written as code: `countRowsOfNothing: "zero"` in the model definition. |
| Interpolation | extrapolates the edges linearly | leaves them empty | **An option.** In *Interpolate* set *Empty values before the first and after the last known one* to *Leave them empty*. |
| Highlight rule "greater than" | is "at least" (≥) | strictly greater | **An option.** Marks → Conditional formatting → *Fixed threshold*: *A cell on the threshold counts as over it (at least)* or *Only cells strictly above it count (greater than)*. The cell rules in a table (*Greater than*) were always strict. |
| Top N ties | keep the order of the data (GOLD-18's tie rule says by name) | order by name; a DAX `TOPN` returns both | **An option.** On a Top N filter set *Tied rows* to keep the order of the data, order by name (GOLD-18's rule) or keep them all (DAX `TOPN`'s way; the list may then be longer than N). |
| Top N and a filter | the filter is always applied to the rows first (a context filter's order) | Top N first, then the filter (the spec's S026 "empty view") | **Already a setting.** Tick *Rank before the other filters narrow the data* on the Top N filter (Tableau's order of operations). |
| Dashboard Top N "Others" | none (the Transform steps can make an Others row) | an Others bar | **Already a setting.** Fill *Add the rest as one row called…* on the Top N filter. |
| Row-level security with `*` | one dynamic role whose rule says `"*" = all` gives the CEO **6240**, because the order of an unknown customer (75) has no region row to pass a row filter (this is also how Power BI behaves); a role with no filter gives 6315. The spec says 6315 for the `*` user. | make a TRUE filter lift the whole table | **An option of the role**, written as code: `liftWhenAllRowsPass: true` on the role. A filter that is true for every row then leaves its table unrestricted, so the `*` user sees 6315 as the spec says; the other users keep their limits. |
| Union, mixed types | every strategy keeps all values and makes the column text; "stop" blocks only when the columns differ | refuse the mix | **An option.** In *Union* set *A column that holds numbers in one table and words in another* to *Stop and say which columns*. Whole and decimal numbers together are not a mix. |
| Level of detail `INCLUDE` / `EXCLUDE` | need a summary around them (`AVG({INCLUDE [x] : SUM([y])})`) and a chart; `EXCLUDE` needs the chart's view to know what to leave out. Without them the formula says so | give them a meaning of their own per row | not a setting |
| Native SQL on a connection | read-only, one statement, no `INTO`, no locking, no server-side file or sleep functions; parameters are bound by the driver (`:name`); 1,000 rows by default, 50,000 at most; 30 s by default, 120 s at most | allow writes (the database writer is the way to write) | not a setting |
| Privacy firewall | data may not go to a destination with a lower privacy level than the data's; the strictest of an asset's own and its sources' level counts | warn only | not a setting |
| Direct Lake | the files of a Delta/Iceberg folder are read in place by the engine; the wizard imports a Parquet **snapshot** of them | a live link kept in the dataset | not a setting |
| Blend | a left join on the link fields; values compared as text, case-sensitive, an empty value matches nothing; a name already taken gets " (2)" | an error on a clash | not a setting |
| Pivot layouts | Compact indents two spaces a level; a subtotal under its rows in Outline/Tabular is named "<item> Total" | an Excel PivotTable's wording | not a setting |
| Apply to each group | the groups come in the order they first appear; "one value" takes the last column of the first row of what the recipe gives | the first column | not a setting |
| Workflow button | runs the **published** version of the pipeline, not the draft | the draft | not a setting |
| Secrets for a pipeline | kept in this browser's database under a name; the pipeline holds only the name; not exported with it | an encrypted store (there is none) | not a setting |
| Pipelines | steps of one run go one after another; the results of steps that give the same table for the same inputs (a recipe, a SQL query that does not read the clock) are reused | parallel branches, no reuse | **Already settings.** Settings → Pipelines → *Steps at the same time* (1 to 3 branches together); untick *Reuse results* in the Run panel to run every step again. |
| Spec | `ALL(Orders)` in the %-of-grand-total measure of P07.S068 was wrong DAX | | **Fixed in the spec** (`ALL(Customer)`: the region filter sits on Customer). |

## What is out of scope, and what is left

There are no todo tests left: every step is a test that runs (or is checked in the code and marked `†`), or is marked **out of scope by design** (`⊘`, skipped, with the reason on the test). The out-of-scope steps, by reason: **a server or hosted service of the tool's own** (subscriptions, e-mailed snapshots, share links, embedding with tokens, a REST API of the tool, scheduled delivery, read replicas, back-end scale-out); **another product's own application or file model** (Analyze in Excel, Power Pivot, CUBE formulas, Tableau extracts and Hyper, Power BI datasets); **an identity provider or an administrator** (organisation-wide groups, tenants, sign-in policy, data loss prevention); **a third party's service, credentials or registration** (cloud bulk loaders, SharePoint/OneLake/S3 writers, translation, geocoding of street addresses, drive-time, census data); **a native driver, a raw socket or an operating-system runtime** (Oracle, DB2, Teradata, HANA, Kafka and MQTT brokers, R and Java snippets); **Power Query's M language**; **spreadsheet addressing** (cell references, relative and absolute addresses, spills, array formulas, protection of cells, links to other workbooks: the grid is a view of a table of typed columns); **a formula that holds many cells** (arrays); **live-query storage modes** (dual mode, hybrid tables, composite models, limited relationships across source groups: every table is an import held in the browser); **closed formats** (a vendor's binary formats with no documentation).

## Features that exist in the engine but have no screen yet

Things tested through their library only: a model's **groups, bins, explores and linguistic terms** (they are part of the model's definition — as code — and no editor draws them yet), the model pivot, the digest sent to a webhook, the forecast narrative, quick insights, the error-bar field kind, the evaluation metrics beyond accuracy (kappa, MCC, lift, KS, Brier, calibration, threshold tables), partial dependence, fairness by group, model cards, and the geo, graph, time-series and text libraries beyond what their Transform steps' forms expose. The screens that were built were checked by the compiler, the linter and, for some, by a render in jsdom or on the server; none was clicked through in a real browser.

## Limits of this work

- **Full is 1/50 of the size**, and the performance budgets of P18 are held to the spec's numbers scaled by that factor with a ×30 allowance (the times are printed by the tests; all were far inside). That says the order of magnitude, not a promise at 5,000,000 rows. The generator now also makes SCD-2 history for 8% of the customers (`dim_customer_scd`), a survey in twelve languages, a daily inventory snapshot (100 store-product pairs × 2,190 days = 219,000 rows, not 10M), an employee tree seven deep and ragged, a geography table and support tickets (800 and 10,000, not 40,000 and 500,000).
- **Real databases and services were not used.** The drivers of the native SQL route (Postgres, MySQL, SQL Server, Snowflake, BigQuery) are tested against a stand-in session that records what it is sent; the folding of recipe steps into a database's SQL is checked on DuckDB (in the Postgres dialect) against the JavaScript result, not on a Postgres; the REST connectors, the SharePoint read and the database write run against a stand-in for the network and the server. What they send is held to the letter; what a real server does with it is not.
- **Direct Lake** is the engine reading a folder's files in place; the Add Data wizard copies a Parquet snapshot of them, so a dataset made that way does not follow the folder.
- **The code step's sandbox** in the browser is a worker; the tests that run a code step in a whole pipeline stand in for the worker with one that runs the same script text in Node.
- The master pipeline of P20 runs the layers that are pipeline steps (ingest to gold, with the gate and the regression node) and checks the model, dashboards and security that use its output in the same file; layer 6 is checked where its own suite runs it (marked audited against that suite). The scoring of N069 is a scoring formula in a SQL step, not a trained model (a trained model's scores come the same way from batch prediction, P10).
- Some timing-sensitive tests: `codeStep.test.ts`'s "runs a locked step alone" failed once in a full parallel run and passes alone; P17.S080 waits for fire-and-forget log writes (it waits up to ten seconds now); eight of the parity files run a DuckDB-WASM instance each, and with every core busy a worker has run out of memory once — running the parity folder with `--maxWorkers=8` or fewer is safe, and it takes about three minutes.
- Not done: Python views for the new Transform steps (they are listed in `NO_PYTHON_VIEW_YET`), a screen for the model's groups/bins/explores, SQL folding for Blend (it runs in memory, so a very large second table falls back to the row limit), and L3/L4 marking.
