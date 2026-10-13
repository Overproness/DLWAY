# P15 — Workflow Orchestration & Automation

**Goal:** the "workflow engine" capabilities of KNIME and Alteryx (visual DAG, flow variables, loops, branching, error handling, reusable components) plus automation from the BI/spreadsheet side (Excel macros/VBA/Office Scripts, Power Automate, Tableau Prep Conductor, Power BI dataflows/pipelines).
**Input:** the cleaning/transform steps from P01–P05 wrapped as reusable units.

---

## Stage A — Visual DAG fundamentals

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S001 ★ | Node/tool palette with search, favourites, recently used | [KN][AX][TP] | |
| P15.S002 ★ | Drag-connect ports; typed ports (data table, model, flow variable, DB connection, image, PMML) with incompatible-port prevention | [KN][AX] | can't connect a model port to a table port |
| P15.S003 ★ | Node states: not configured (red) / configured (yellow) / executed (green) / error / warning | [KN][AX][TP] | |
| P15.S004 ★ | Execute node / execute all / execute to here / cancel / reset | [KN][AX][TP] | partial re-execution only re-runs dirty downstream |
| P15.S005 ★ | Inspect output at every port (data, spec, flow variables) | [KN][AX browse anywhere][TP] | |
| P15.S006 | Node annotations, workflow annotations (colour boxes), node labels | [KN][AX][TP] | |
| P15.S007 | Auto-layout, alignment, grid snapping, minimap | [KN][AX] | |
| P15.S008 | Copy/paste nodes between workflows (with config) | [KN][AX][TP] | |
| P15.S009 | Node descriptions / help panel | [KN][AX] | |
| P15.S010 | Streaming execution (row-wise between nodes) vs batch | [KN streaming executor][AX AMP engine] | |
| P15.S011 | Parallel branch execution | [KN][AX] | independent branches run concurrently |
| P15.S012 | Caching per node (KNIME memory/disk, Alteryx Cache & Run) | [KN][AX] | rerun downstream without re-reading source |

## Stage B — Reuse & modularity

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S020 ★ | Metanode (collapse sub-graph) | [KN][AX container][TP (grouping)] | |
| P15.S021 ★ | Component (encapsulated, configurable dialog, own view, versioned, shareable) | [KN][AX macro][PQ custom function][TP flow] | `Clean Customer` component used 3× |
| P15.S022 ★ | Linked/shared components with update notifications | [KN Hub] | change at source → "update available" |
| P15.S023 | Standard macro / batch macro / iterative macro / location optimizer macro | [AX] | |
| P15.S024 | Call workflow (sub-workflow invocation, local or remote) | [KN Call Workflow][AX Run Command] | |
| P15.S025 | Templates / starter workflows | [KN][AX][TP] | |
| P15.S026 | Prep flows reused as steps in other flows | [TP] | |

## Stage C — Flow variables & parameters

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S040 ★ | Create flow variable (string/int/double/bool/date/path/credentials) | [KN][AX constants/interface tools][PQ parameters] | `start_date = 2024-01-01` |
| P15.S041 ★ | Override any node setting with a variable | [KN][AX action tools] | filter threshold from variable |
| P15.S042 ★ | Table row → variables; variables → table row | [KN] | |
| P15.S043 | Variable expressions / string manipulation on variables | [KN][AX] | |
| P15.S044 | Global (workflow) variables, environment-specific values (dev/test/prod) | [KN][AX][PQ][PBI deployment rules] | |
| P15.S045 | Credentials as variables (never shown in logs) | [KN][AX] | |
| P15.S046 | Configuration nodes / widgets exposed as component dialog | [KN] | |
| P15.S047 | Run-time prompts (analytic app inputs) | [AX analytic app][KN data app] | |

## Stage D — Control flow

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S060 ★ | Counting loop (N iterations) | [KN Counting Loop][AX iterative macro] | |
| P15.S061 ★ | Chunk loop (process table in chunks of N rows) | [KN] | 5M rows in 10 chunks → same result as unchunked |
| P15.S062 ★ | Group loop (one iteration per group) | [KN][AX batch macro group-by] | one model per region |
| P15.S063 ★ | Table-row-to-variable loop (one iteration per row of a control table) | [KN][AX batch macro] | one export per region |
| P15.S064 | Column list loop | [KN] | per-column outlier detection |
| P15.S065 | Recursive loop (output fed back as input; stop condition) | [KN][AX iterative] | org hierarchy flattening (GOLD-14) |
| P15.S066 | Generic loop with variable condition (while) | [KN] | |
| P15.S067 | Loop end collectors: concatenate, by column, variable, conditional | [KN] | iteration column added |
| P15.S068 | Parallel chunk loop | [KN] | speedup on multi-core |
| P15.S069 | Parameter optimization loop / feature selection loop / cross-validation loop | [KN] | P10 |
| P15.S070 ★ | IF switch / CASE switch (activate one branch) + End IF / End CASE | [KN][AX detour] | |
| P15.S071 | Empty table switch | [KN] | |
| P15.S072 | Inactive branch semantics (downstream of inactive branch skipped, not failed) | [KN] | |
| P15.S073 | Wait / timer / file-exists trigger | [KN][AX] | |

## Stage E — Error handling

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S080 ★ | Try / Catch errors (with default fallback output and error message variables) | [KN] | failing API call → fallback empty table + message logged |
| P15.S081 | Breakpoint (stop when condition) | [KN][AX Test/Message] | |
| P15.S082 | Fail on DQ error severity | [KN][AX] | P02.S065 |
| P15.S083 | Retry with backoff | [KN][AX][Power Automate] | |
| P15.S084 | Warnings vs errors, error log with node path | all | |
| P15.S085 | Partial results & resume from failed node | [KN][TP Conductor] | |

## Stage F — Scripting & extensibility

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S100 ★ | Python script node (input tables → output tables, conda env management) | [KN][AX][PQ][PBI][TP][TB TabPy] | |
| P15.S101 | R script node | [KN][AX][PQ][PBI][TB Rserve] | |
| P15.S102 | Java / JavaScript snippet | [KN] | |
| P15.S103 | SQL executor over tables | [KN][AX] | |
| P15.S104 | Command-line execution | [KN External Tool][AX Run Command] | |
| P15.S105 | Custom node/tool SDK (Python-based nodes, Java, HTML GUI SDK) | [KN][AX] | your tool exposes plugin API |
| P15.S106 | VBA macros, macro recorder, UDFs, events (Worksheet_Change) | [XL] | |
| P15.S107 | Office Scripts (TypeScript) + Power Automate | [XL] | scheduled script refreshes & emails workbook |
| P15.S108 | Python in Excel (`=PY()`) | [XL] | |
| P15.S109 | Apps Script | [GS] | |
| P15.S110 | Tableau Extensions API / Hyper API / REST API / Metadata API | [TB] | |
| P15.S111 | Power BI REST API / XMLA endpoint / Semantic Link (sempy) | [PBI] | |

## Stage G — Scheduling & deployment of workflows

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P15.S120 ★ | Schedule (cron-like, timezone, calendar, business days) | [KN Hub][AX Server][TP Conductor][PBI refresh][TB refresh/flows] | |
| P15.S121 ★ | Event triggers (file arrival, upstream success, webhook, API call) | [KN][AX][Power Automate][Fabric pipelines] | |
| P15.S122 | Dependency chains between flows/jobs | [TP Conductor linked tasks][PBI dataflow chaining][Fabric] | |
| P15.S123 | Run history, logs, duration, row counts per run | all | |
| P15.S124 | Execution environments (local, server, cloud, Spark/Databricks) | [KN executors][AX][TP] | |
| P15.S125 | Run-as / service accounts / secrets | all | |
| P15.S126 | Notifications on success/failure (email, Teams, Slack, webhook) | all | |
| P15.S127 | Workflow as REST service (sync/async jobs) | [KN][AX] | P16 |
| P15.S128 | Batch execution from CLI / headless | [KN batch][AX AlteryxEngineCmd][TP CLI] | |
| P15.S129 | Concurrency limits & queues | [KN][AX] | |
| P15.S130 | Workflow versioning, compare/diff two versions | [KN Hub][AX Gallery][PBIP git] | P17 |
| P15.S131 | Data pipelines/ETL orchestration (copy activity, notebooks, dataflow Gen2) | [Fabric] | |
