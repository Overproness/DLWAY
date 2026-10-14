# Where DLWAY stands against these pipelines

This is the report of running the pipelines of this folder against DLWAY: what was built, what was checked by running it, what was only looked up in the code, what is missing, and the decisions that are yours. Nothing here is committed; it is all in the working tree.

## How the pipelines were run

Every pipeline is a test suite under `__tests__/parity/`, one file per pipeline (`p01-ingestion.test.ts` … `p19-ai.test.ts`, `p20-*`). Each step of the matrix is a test whose title starts with the step number — `[P03.S040]` — and is one of three kinds:

| Kind | Looks like in the output | What it proves |
|---|---|---|
| **Run** | `[P08.S002] Running sum …` (and `[L1 workaround]` when the feature is reached only by a workaround) | The tool did it, on GlobalMart Mini or the generated Full data, and the numbers equal the golden ones — or the reference computed with scikit-learn, SciPy, statsmodels, NetworkX, pyproj, NLTK, mlxtend. |
| **Audited** | `[audited]` | Only that the files and words that make the feature are in the code. Nothing ran. These are for what needs a person, a server or a browser (menus, the layout surface, sign-in). They are not counted as passing. |
| **Missing** | `— MISSING: …` (a todo test) | The tool does not have it. The sentence says what is missing and what the nearest thing is. |

A letter after the number (`[P13.S021b]`) is a further part of the same step, usually the part that is missing.

The data are GlobalMart Mini (exact CSVs of `01-reference-datasets.md`) and GlobalMart Full, which is **generated** by `__tests__/parity/fixtures/globalmartFull.ts` from seed 20240101, at 1/50 of the size (100,000 orders, 20,000 customers, 400,000 web sessions) with the defects D01–D26 at their exact rates. The scale factor is a parameter (`orders` must be a multiple of 10,000); at 5,000,000 the same code makes the spec's sizes, and it has not been run at that size.

```
# run everything (about 2 minutes)
node node_modules/vitest/vitest.mjs run __tests__/parity --reporter=json --outputFile=node_modules/.cache/parity-run.json
# read the result: fills the Status column of 91-feature-parity-matrix.md and the table below
node scripts/parity-report.mjs node_modules/.cache/parity-run.json --status feature-parity-pipelines/STATUS.md
```

The report script marks a step `L2` when its test ran and passed, `L1` for a workaround, `L0` for missing, `†` when only the code was checked, `*` when part of the step is missing, `✗` when a test fails. **L3 and L4 are about the interface (preview, undo, lineage, speed) and are not set by any test; none is marked.** The "Parity %" in the matrix counts only steps that are `L2` with nothing missing and run — the strictest reading.

## The numbers

<!-- parity-report:begin -->
Tests in the parity suites: **1032 run and passing**, **142 code-presence checks passing** (not run), **526 missing features written down**, **0 failing**.

### The matrix, by pipeline
| Pipeline | Steps | L2 | L2* | L1 | L1* | † (code only) | L0 | no test | ✗ |
|---|---|---|---|---|---|---|---|---|---|
| P01 | 95 | 48 | 6 | 7 | 2 | 10 | 22 | 0 | 0 |
| P02 | 52 | 19 | 2 | 8 | 0 | 1 | 22 | 0 | 0 |
| P03 | 68 | 47 | 1 | 8 | 0 | 3 | 9 | 0 | 0 |
| P04 | 65 | 37 | 3 | 6 | 0 | 1 | 18 | 0 | 0 |
| P05 | 60 | 33 | 0 | 19 | 0 | 1 | 7 | 0 | 0 |
| P06 | 119 | 57 | 5 | 7 | 0 | 1 | 49 | 0 | 0 |
| P07 | 70 | 60 | 0 | 1 | 0 | 0 | 9 | 0 | 0 |
| P08 | 70 | 61 | 0 | 8 | 0 | 0 | 1 | 0 | 0 |
| P09 | 66 | 41 | 1 | 7 | 1 | 0 | 16 | 0 | 0 |
| P10 | 69 | 37 | 11 | 3 | 0 | 10 | 8 | 0 | 0 |
| P11 | 58 | 39 | 1 | 2 | 0 | 8 | 8 | 0 | 0 |
| P12 | 99 | 40 | 2 | 6 | 1 | 23 | 27 | 0 | 0 |
| P13 | 66 | 9 | 12 | 2 | 4 | 6 | 33 | 0 | 0 |
| P14 | 75 | 6 | 9 | 4 | 7 | 7 | 42 | 0 | 0 |
| P15 | 71 | 22 | 3 | 3 | 1 | 13 | 29 | 0 | 0 |
| P16 | 54 | 3 | 3 | 1 | 2 | 4 | 41 | 0 | 0 |
| P17 | 49 | 8 | 1 | 2 | 3 | 6 | 29 | 0 | 0 |
| P18 | 36 | 8 | 1 | 4 | 0 | 9 | 14 | 0 | 0 |
| P19 | 34 | 1 | 0 | 0 | 3 | 8 | 22 | 0 | 0 |
| **All** | 1276 | 576 | 61 | 98 | 24 | 111 | 406 | 0 | 0 |

### By incumbent (steps the incumbent has; only a complete, run L2 counts as parity)
| Incumbent | Features of its in the matrix | Run, complete (L2) | Run, with a part missing (L2*) | Workaround (L1, L1*) | Code checked only (†) | Missing (L0) |
|---|---|---|---|---|---|---|
| Excel | 524 | 283 (54.0%) | 27 | 44 | 29 | 141 |
| KNIME | 631 | 343 (54.4%) | 32 | 59 | 62 | 135 |
| Power BI | 653 | 303 (46.4%) | 28 | 49 | 71 | 202 |
| Tableau | 600 | 298 (49.7%) | 23 | 50 | 63 | 166 |

### Checks outside the matrix's steps (the brief's dashboards, Full defects D01–D30, scale and master-DAG nodes)
| Group | Run, passing | Code checked | Missing | Failing |
|---|---|---|---|---|
| P01.ACCEPT | 1 | 0 | 0 | 0 |
| P13 Stage F — the dashboards of the brief | 10 | 2 | 2 | 0 |
| P18 Stage A — budgets at 1/50 size | 6 | 0 | 2 | 0 |
| P20 R2 — GlobalMart Full, defects D01–D30 | 32 | 0 | 1 | 0 |
| P20 — run modes R1–R10 | 9 | 0 | 1 | 0 |
| P20 — nodes of the master DAG | 19 | 15 | 15 | 0 |
<!-- parity-report:end -->

How much to trust them: the tests were written against the spec's expected values, so a step that passes does what the spec says on the data of the spec, not in general; the references from Python libraries make the statistical and ML numbers the most solid. Steps marked `†` are not evidence of anything but presence. The counts of "missing" include features that a browser-only tool cannot have (accounts, servers, embedding) as well as ones that could be built.

## What was added to the tool

Everything below has a test that runs it.

**New Transform steps** (91 steps are now offered in Data Hub, up from 65): Select features, Cluster rows, Cluster quality, Detect anomalies, Association rules, Geo calculate, Graph analysis, Shortest paths, Rolling window, Difference series, Decompose series, Detect changepoints, Resample series, Autocorrelation, Event paths, Text tokens, Detect language, Score sentiment, Topic model, Text similarity, Extract keywords; Parse values and Parse structured text; spatial join (within, nearest, distance) in Join.

**New libraries** (engine only unless stated): `lib/ml/{clustering,anomaly,associationRules,evaluation,modelCard,timeSeries}`, `lib/ml/explain/partialDependence`, `lib/geo`, `lib/graph`, `lib/text` (tokens, Porter stemmer equal to NLTK's, languages, sentiment, keywords, topics, similarity), `lib/stats/survival`, `lib/net/restPaging`, `lib/dataHub/import/*` (delimited, semi-structured with an own XML parser, combine), `lib/dataHub/parse/{importWorkbook,pdfTables}`.

**Fixed or changed in existing code**
- Dashboards: a measure filter set in the Filters well applies to the **aggregated** value when that measure is on the chart (customers with Sales above 1,000 are C004, C001, C003), as Tableau and Power BI do; range slicers on a measure still pick rows. A Top N can take N from a number parameter. A slicer can list only the values left by the other filters (cascading slicers). Applying a bookmark now clears a slicer that the bookmark was taken without (it used to leave the slicer as it was). The click, drill-through, bookmark and story steps are now plain functions in `components/studio/dashboard/interactions.ts`, used by `Dashboard.tsx`.
- DAX: `NORM.DIST`, `NORM.S.DIST`, `NORM.INV`, `NORM.S.INV`, `GEOMEAN`, `CONVERT`, `NAMEOF`.
- Transform: `Group by` refuses a calculation it does not know instead of writing an empty column (a test for it found that `mean` gave an empty column; the name is `avg`); PCA rewritten (explained variance, sign rule, scaling); tf-idf (named columns, frequency vocabulary, l2 norm); stemming equal to NLTK; impute-constant keeps the column's type; interpolate; drift detection (PSI, categorical); rolling window by time; the C4.5 split (tree AUC 0.60 → 0.82) and the linear SVM (it returned NaN on text columns) of the model code generator; waterfall (a placeholder Total no longer counts as a step) and gauge label.
- A conditional-format test of P12 that was vacuous was rewritten (the rule exists for the Matrix and the Highlight table only, not for the plain Table).

## Behaviour changes you should know about

1. **Measure filters on dashboards changed meaning** (above). A dashboard saved with a Filters-well condition on a measure that is also on the chart now filters the bars, not the rows underneath. A condition on a measure the chart does not show is still a row filter.
2. **Bookmarks reset untouched slicers.**
3. **`Group by` with an unknown calculation is now an error** where it used to give an empty column silently.

## Decisions that are yours

The incumbents disagree (see `92-semantics-and-gotchas.md`); each of these is what DLWAY does now, written down so you can overrule it.

| Where | DLWAY does | The alternative |
|---|---|---|
| `WEEKNUM(date)` | ISO week (a type argument gives Sunday- or Monday-start) | Excel's default (week of 1 January is week 1) |
| `MODE` with ties | the smaller value | the first seen / all |
| `DATEVALUE` | returns a date; `DATESERIAL` gives the serial | Excel's `DATEVALUE` gives the serial |
| Date serials | epoch 1899-12-30; no 1900 leap-year bug; no 1904 system | Excel's (serial 60 = 1900-02-29) |
| `0.1 + 0.2 = 0.3` | FALSE (exact doubles); `ROUND` makes it TRUE | Excel's 15-digit comparison gives TRUE (SEM-12) |
| `DATEDIFF` in months | complete months (like Excel's `DATEDIF`): 31 Jan → 1 Feb is 0 | boundaries crossed, as DAX/SQL/Tableau: 1 (the DAX engine of the model does count boundaries) |
| `TRIM` | also collapses runs of inner spaces (as Excel does) | trim the ends only (SQL, pandas) |
| Anti joins | keep the other side's nulls | drop them |
| Join suffixes | both key columns when they have the same name, unless "prefer left" | only the right one |
| Profile standard deviation | population | sample |
| AIC | counts the variance as a parameter (R's way) | Excel/SciPy's |
| `parse-values` dates | the day/month order is inferred from the column (days over 12 decide), and the ambiguous ones are counted in the log; Excel serials only with the option | a fixed locale |
| Equal-depth bins | ties are kept together | split ties |
| tf-idf | sublinear is `log(1 + tf)`; l2 norm for new steps | scikit-learn's `1 + log(tf)` |
| k-means | 20 restarts, greedy k-means++ | one start |
| STL | low-pass default is the smallest odd above the period (statsmodels' rule) | — |
| Polygons | the perimeter counts every ring; the area is on a sphere (R = 6,371,008.8 m) with edges along great circles | planar |
| `COUNTROWS` of no rows | BLANK | 0 |
| Interpolation | extrapolates the edges linearly | leaves them empty |
| Highlight rule "greater than" | is "at least" (≥) | strictly greater |
| Top N ties | keep the order of the data (GOLD-18's tie rule says by name) | order by name; a DAX `TOPN` returns both |
| Top N and a filter | the filter is always applied to the rows first (a context filter's order) | Top N first, then the filter (the spec's S026 "empty view") |
| Dashboard Top N "Others" | none (the Transform steps can make an Others row) | an Others bar |
| Row-level security with `*` | one dynamic role whose rule says `"*" = all` gives the CEO **6240**, because the order of an unknown customer (75) has no region row to pass a row filter (this is also how Power BI behaves); a role with no filter gives 6315. The spec says 6315 for the `*` user. | make a TRUE filter lift the whole table |
| Union, mixed types | every strategy keeps all values and makes the column text; "stop" blocks only when the columns differ | refuse the mix |
| Pipelines | steps of one run go one after another; only split/fit/apply preprocessing results are reused by themselves | parallel branches, caching of every step |
| Spec | `ALL(Orders)` in the %-of-grand-total measure of P07.S068 is wrong DAX | |

## What is missing, in themes

The full list is the `— MISSING:` lines of the tests. By theme: the cell grid as a worksheet (references, names, spills, autofill, flash fill, protection, comments: the grid is a data viewer); dashboard layout containers, mobile layout, text/image objects, a timeline slicer, slicers synced across pages, cross-highlight, set and parameter actions, tooltip pages, locked or deferred filters, undo; PDF, PowerPoint and Excel output, e-mail, subscriptions, share links, apps, embedding and REST; accounts, groups, roles, comments, co-authoring, audit log; question-answering AI, Key Influencers visual, AI split; Power Query's M language; gradient-boosted trees, AutoML, GLM, t-SNE/UMAP, SOM, LIME, ONNX/PMML; loops inside a run, try/catch, parallel branches; aggregation tables and per-visual performance recording; geocoding of street addresses and drive-time; Sunburst, radar, candlestick, 3-D, Sankey and sparklines.

## Features that exist in the engine but have no screen yet

Evaluation metrics beyond accuracy (kappa, MCC, lift, KS, Brier, calibration, threshold tables), partial dependence, fairness by group, model cards, the dendrogram merge table, the geo, graph, time-series and text libraries beyond what their Transform steps' forms expose, and the importers (REST paging, XML, workbook, PDF tables, folder combine) that the Add Data wizard does not yet call. They are tested through the libraries.

## Limits of this work

- **Full is 1/50 of the size**, and the performance budgets of P18 are held to the spec's numbers scaled by that factor with a ×30 allowance (the times are printed by the tests; all were far inside). That says the order of magnitude, not a promise at 5,000,000 rows.
- The generator does not make: SCD-2 history rows, the 10M-row inventory snapshot, the employee tree seven deep, the geography table, the support tickets, and it writes surveys in three languages, not twelve.
- The master pipeline of P20 runs the layers that are pipeline steps (ingest to gold, with the gate and the regression node) and checks the model, dashboards and security that use its output in the same file; the paginated report, the Excel pivot, subscriptions, the app and the embed are missing, and layer 6 is checked where its own suite runs it (marked audited against that suite).
- Two existing tests are timing-sensitive under a fully parallel run (`codeStep.test.ts`'s "runs a locked step alone" failed once in a full run and passes alone); eight of the parity files run a DuckDB-WASM instance each, and with every core busy a worker has run out of memory once — running the parity folder with `--maxWorkers=8` or fewer is safe.
- Not done: Python views for the new Transform steps (they are listed in `NO_PYTHON_VIEW_YET`), a gradient-boosting model in the model builder, wiring the importers into Add Data, a dashboard that reads the semantic model's measures, and L3/L4 marking.
