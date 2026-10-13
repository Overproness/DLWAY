# Feature-Parity Pipelines

A set of very long, deliberately exhaustive, start-to-finish data pipelines. Between them they touch **every** major feature in the incumbent data tools:

| Incumbent | Feature families covered |
|---|---|
| **Microsoft Excel** (grid, formulas, Power Query, Power Pivot, PivotTables, Analysis ToolPak, Solver, What-If, charts, conditional formatting, Data Types, LAMBDA, dynamic arrays, Office Scripts/VBA) | P01–P09, P12, P14, P15 |
| **KNIME Analytics Platform / Hub** (nodes, metanodes, components, flow variables, loops, switches, try/catch, ML, text processing, PMML, scripting, scheduling) | P01–P05, P09–P11, P15, P16, P18 |
| **Power BI** (Power Query, DAX, model view, relationships, RLS/OLS, calculation groups, field parameters, visuals, bookmarks, drillthrough, AI visuals, dataflows, deployment pipelines, apps, subscriptions, Copilot) | P01–P09, P12, P13, P16–P19 |
| **Tableau** (Desktop, Prep, Server/Cloud: relationships, blending, LOD, table calcs, sets, groups, parameters, actions, Show Me, maps, forecasting, clustering, stories, extracts, Pulse/Explain Data) | P01–P05, P07–P09, P11–P13, P16–P19 |
| "etc." — Alteryx, Qlik Sense, Looker/LookML, Google Sheets, SPSS/JMP-style stats, dbt-style modeling | Called out inline where they add a feature the big four lack |

The goal: when you implement your tool, you run each pipeline step-by-step and compare against the **acceptance criteria** and the **golden expected outputs**. If every step passes, you have at least feature parity.

---

## Folder layout

| File | What it is |
|---|---|
| [`00-conventions.md`](00-conventions.md) | Step template, ID scheme, acceptance levels, how to score parity |
| [`01-reference-datasets.md`](01-reference-datasets.md) | The **GlobalMart Mini** golden dataset (exact CSVs) + the **GlobalMart Full** synthetic dataset spec with deliberately injected defects |
| [`P01-ingestion-connectivity.md`](P01-ingestion-connectivity.md) | Every source type, connector option, refresh mode and import setting |
| [`P02-profiling-data-quality.md`](P02-profiling-data-quality.md) | Column profiling, quality rules, validation, anomaly flags |
| [`P03-cleansing-standardization.md`](P03-cleansing-standardization.md) | Types, nulls, dedupe, strings, regex, dates, fuzzy matching, imputation |
| [`P04-transformation-reshaping.md`](P04-transformation-reshaping.md) | Filter, sort, group, pivot/unpivot, split/merge, transpose, fill, sampling |
| [`P05-joins-blending-setops.md`](P05-joins-blending-setops.md) | All join kinds, fuzzy/as-of/range joins, union/append, lookups, blending |
| [`P06-calculations-formula-engine.md`](P06-calculations-formula-engine.md) | Excel function library, M, DAX, Tableau calc language, KNIME expressions |
| [`P07-semantic-data-modeling.md`](P07-semantic-data-modeling.md) | Star schema, relationships, measures, hierarchies, calc groups, perspectives |
| [`P08-analytical-calculations.md`](P08-analytical-calculations.md) | Window / table calcs, LOD, time intelligence, cohorts, RFM, Pareto |
| [`P09-statistics-whatif-optimization.md`](P09-statistics-whatif-optimization.md) | Descriptive & inferential stats, regression, forecasting, Goal Seek, Solver, scenarios |
| [`P10-machine-learning.md`](P10-machine-learning.md) | Partitioning, feature engineering, models, evaluation, tuning, deployment |
| [`P11-specialty-text-geo-timeseries-graph.md`](P11-specialty-text-geo-timeseries-graph.md) | Text mining, geospatial, time-series, network/graph, image/doc |
| [`P12-visualization.md`](P12-visualization.md) | Full chart catalog, marks, encodings, formatting, reference lines, maps |
| [`P13-dashboards-interactivity.md`](P13-dashboards-interactivity.md) | Layout, filters, slicers, parameters, actions, drill, bookmarks, stories |
| [`P14-spreadsheet-grid.md`](P14-spreadsheet-grid.md) | Excel/Sheets grid behaviours: references, tables, validation, protection, recalculation |
| [`P15-workflow-orchestration-automation.md`](P15-workflow-orchestration-automation.md) | DAG engine, flow variables, loops, branching, error handling, scheduling, macros |
| [`P16-output-publishing-sharing.md`](P16-output-publishing-sharing.md) | Export formats, write-back, publishing, subscriptions, alerts, embedding, APIs |
| [`P17-governance-security-collaboration.md`](P17-governance-security-collaboration.md) | RLS/OLS, lineage, catalog, certification, versioning, comments, audit |
| [`P18-performance-scale.md`](P18-performance-scale.md) | Query folding, extracts, incremental refresh, aggregations, caching, profiling |
| [`P19-ai-assisted-analytics.md`](P19-ai-assisted-analytics.md) | NL Q&A, Copilot-style generation, Explain Data, key influencers, anomaly detection |
| [`P20-master-end-to-end-pipeline.md`](P20-master-end-to-end-pipeline.md) | **The grand pipeline**: one DAG that chains every stage for GlobalMart, with run modes (incremental, failure injection, schema drift, RLS, determinism) |
| [`90-golden-test-cases.md`](90-golden-test-cases.md) | Exact expected numbers for GlobalMart Mini (computed and cross-checked) |
| [`91-feature-parity-matrix.md`](91-feature-parity-matrix.md) | Every step → which incumbents have it → status column to fill in (generated from the step tables) |
| [`92-semantics-and-gotchas.md`](92-semantics-and-gotchas.md) | Where the incumbents disagree (rounding, nulls, quartiles, week numbers, date systems…) and what your tool must decide |

## Suggested order of use

1. Read `00-conventions.md` once.
2. Load **GlobalMart Mini** from `01-reference-datasets.md` into your tool.
3. Run P01 → P19 in order. Each step says what to configure and what must come out.
4. For every step with a `GOLD-xx` reference, compare against `90-golden-test-cases.md` — numbers must match exactly (or within stated tolerance).
5. Generate **GlobalMart Full** and run `P20` end-to-end; this is your integration/regression test and your performance benchmark.
6. Fill in the *Status* column in `91-feature-parity-matrix.md` as you go.
7. Before you claim parity, decide each item in `92-semantics-and-gotchas.md` and document it — incumbents disagree, so users will compare your output against *their* tool.

## Scale of the suite

- 19 stage pipelines with **1,276 individually testable steps** (366 marked ★ critical), plus a 68-node master DAG (P20) with 10 run modes
- **45 golden test IDs** (GOLD-01…22, 30…38, 40…43, 50…59) holding several hundred exact expected values on the Mini dataset
- **25 semantic decisions** (SEM-01…25) where Excel / Power BI / Tableau / KNIME disagree
- Parity matrix: every step mapped to Excel, KNIME, Power BI, Tableau and "other" incumbents (Excel 524 · KNIME 631 · Power BI 653 · Tableau 600 features)
