# P18 — Performance & Scale

**Goal:** make sure every feature above still works on GlobalMart Full, and that the engine has the performance features incumbents rely on (query folding, extracts, incremental refresh, aggregations, caching).
**Input:** GlobalMart Full (5M orders, 20M web sessions, 10M inventory rows).

---

## Stage A — Performance budget (suggested targets on an 8-core / 32 GB machine)

| Operation on Full | Target (p95) | Incumbent reference |
|---|---|---|
| Load 5M-row CSV (1.2 GB) | < 30 s | Power BI import / Tableau extract creation |
| Column profile on 5M rows (full scan) | < 10 s | Tableau Prep, Power Query full-profile |
| Group-by 5M rows → 50 regions × 72 months | < 1 s (in-memory columnar) | VertiPaq / Hyper |
| Join 5M orders × 1M customers | < 5 s | |
| Dashboard with 8 visuals, interactive filter click | < 1.5 s end-to-end | |
| Distinct count customers by month | < 1 s | |
| Fuzzy dedupe 1M customers (with blocking) | < 5 min | Alteryx Fuzzy Match |
| Train gradient boosting on 1M × 30 features | < 3 min | KNIME XGBoost |
| Incremental refresh of 1 day of orders | < 30 s | Power BI incremental refresh |

## Stage B — Engine features

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P18.S001 ★ | In-memory columnar compressed storage (dictionary/RLE encoding) | [PBI VertiPaq][TB Hyper][QK QIX] | Full model < 1 GB in memory |
| P18.S002 ★ | Extracts / imported snapshots vs live/DirectQuery mode toggle | [TB][PBI] | same numbers in both modes |
| P18.S003 ★ | Query folding / pushdown of transformations to source | [PQ][KN DB nodes][AX In-DB][TP] | first 8 steps fold; native query viewable |
| P18.S004 ★ | Incremental refresh (range parameters, refresh last N days, archive N years, detect data changes) | [PBI][TB incremental extract][KN][AX] | only 2024-12 partition refreshed |
| P18.S005 | Partitions (manual, by date) & partial refresh | [PBI/AS][TB] | |
| P18.S006 ★ | Aggregation tables (user-defined & automatic) with transparent query redirection | [PBI][TB (aggregate extract)][LK aggregate awareness] | month×region query hits agg table (verify via query plan) |
| P18.S007 | Materialized views / derived tables / PDTs | [LK][DB][Fabric] | |
| P18.S008 ★ | Result caching (query cache, visual cache), cache invalidation on refresh | [PBI][TB][LK] | 2nd load < 200 ms |
| P18.S009 | Dual storage mode / hybrid tables | [PBI] | |
| P18.S010 | Direct Lake (read Delta/Parquet directly) | [Fabric] | |
| P18.S011 | Large dataset storage format / scale-out read replicas | [PBI Premium] | |
| P18.S012 | Parallel / multi-threaded execution of workflow nodes | [KN][AX AMP] | |
| P18.S013 | Spark / Databricks pushdown for workflows | [KN Spark nodes][AX] | |
| P18.S014 | Streaming / chunked processing for data larger than memory | [KN][AX] | 50 GB file processed on 32 GB machine |
| P18.S015 | Sampling mode while designing, full run on execute | [TP][AX][KN] | |
| P18.S016 | Column pruning & predicate pushdown on Parquet/DB | all | only 3 of 11 columns read |
| P18.S017 | Data reduction: remove unused columns, reduce cardinality (split datetime), integer keys | [PBI best practice][TB hide unused fields] | |
| P18.S018 | Hide unused fields before extract | [TB] | |
| P18.S019 | Query reduction & batching of visual queries | [PBI][TB] | |
| P18.S020 | Capacity/back-end autoscale | [PBI][TB Cloud] | |

## Stage C — Diagnostics

| Step | Feature | Tools | Expected |
|---|---|---|---|
| P18.S040 ★ | Performance analyzer (per visual: DAX query, visual display, other) | [PBI] | copy query to DAX Studio |
| P18.S041 ★ | Performance recording (Tableau): query, layout, render events timeline | [TB] | |
| P18.S042 | Query diagnostics (Power Query step timings, folding info) | [PQ] | |
| P18.S043 | Model size analyzer (VertiPaq Analyzer: per-column size, cardinality, encoding) | [PBI/DAX Studio] | |
| P18.S044 | Workflow node timing / profiling | [KN Timer Info][AX performance profiling] | |
| P18.S045 | Execution plan view for in-DB / DirectQuery SQL | [KN][AX][PBI] | |
| P18.S046 | Workbook optimizer (best-practice advisor) | [TB Workbook Optimizer][PBI BPA] | flags too many marks, unused fields, nested calcs |
| P18.S047 | Refresh history with durations & failures | [PBI][TB][KN] | |

## Stage D — Scale correctness tests (results must equal Mini semantics)

| Step | Test | Expected |
|---|---|---|
| P18.S060 | Distinct count exactness at 1M customers | exact (no HyperLogLog approximation unless explicitly labelled "approx") |
| P18.S061 | Floating-point stable summation (Kahan / decimal) of 5M sales | sum identical across runs and across partition orders |
| P18.S062 | Sort stability on ties at scale | deterministic order (SEM-09) |
| P18.S063 | Median/percentile at scale | exact or documented approx error |
| P18.S064 | Chunked vs unchunked execution equivalence | identical output hashes |
| P18.S065 | Extract vs live result equivalence | identical within decimal tolerance 1e-9 |
| P18.S066 | Incremental vs full refresh equivalence | identical model totals |
| P18.S067 | Memory ceiling: graceful spill / error message, not crash | |
