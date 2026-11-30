# M5 — Local experiment tracker with statistical rigour

**Status:** Built, including the Experiments view, evaluation figures in the table, the comparison on the same rows, shared splits, repeat-with-seeds and the dashboard page. See [§18](#18-the-rest-built-29-november-2026) for what differs from the plan. Parts have not been clicked in a browser.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M5 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- "A serverless run table (SQLite in the project) with metric overlays, run diff and tags."
- "It supports multi-seed runs with mean ± 95 % CI and a paired bootstrap/Wilcoxon test that answers 'is A really better than B?'. Most student work reports single-seed numbers."
- Priority P0; effort S–M; differentiation Medium; risk Low. Competitors (MLflow, W&B) track runs, but significance testing is not a built-in default.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Options](#3-options-considered) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**The pieces exist, but in six places, and the statistics are never applied to runs.**

**Run lists, one per module:**
- The Model Builder's **Runs** tab lists every kept training run, with curves, dataset version and the design it used, plus a queue. It is scoped to one model or all runs ([RunsPane.tsx](../../components/studio/builder/RunsPane.tsx), [runHistory.ts](../../lib/ml/runHistory.ts)).
- Its **Compare** tab compares every *scored* model: a metric table with the best marked, precision/recall/F1 charts and an overfitting verdict ([CompareModelsDialog.tsx](../../components/studio/ml/CompareModelsDialog.tsx)).
- Pipelines have their own **Compare runs** dialog for up to 20 runs of one pipeline, showing parameters and metrics side by side ([CompareRunsDialog.tsx](../../components/studio/pipelines/editor/CompareRunsDialog.tsx), [runs/compare.ts](../../lib/pipelines/runs/compare.ts)).
- Research, Fine-Tune and hyperparameter tuning each keep their runs on their own screens.

**Statistics:** the repository has a **complete statistics library** ([lib/stats/](../../lib/stats/)):
- paired and Welch t-tests, Wilcoxon signed-rank (exact and asymptotic), Mann–Whitney, McNemar;
- bootstrap confidence intervals, p-value correction;
- sample-size and power functions, and the t quantile.

It is used by PrepFlow's analysis transforms. Nothing applies it to runs.

**What's missing:**
- one table of runs across the project, with tags and notes;
- overlaid curves for chosen runs;
- a diff of two runs;
- **seeds and repeated runs:** there is no seed, so repeated runs are just different runs (M4 Phase 0 adds the seed);
- mean ± CI;
- any answer to "is A really better than B?". Evaluations keep only aggregate metrics, not per-row predictions, so no paired test on the same test rows is possible today.

**The plan:**
1. **One run index** over every kind of run (Builder, pipeline training steps, Research, tuning trials, Fine-Tune), read from the records each module already keeps. Tags, notes, stars and groups are added to the records.
2. **An Experiments view** for the project: a sortable, filterable, groupable table; column choice; overlaid curves; a two-run diff (settings, design graph, data, environment, code, results); CSV and LaTeX export.
3. **Repeat with N seeds** (needs M4's seed): queues N identical runs with consecutive seeds as one group. The table shows the group as **mean ± 95 % CI**, and the overlay shows the mean curve with its band.
4. **"Is A better than B?"** on two runs or groups and one metric. It runs two analyses and only says "better" when both agree:
   - **across seeds:** a paired or Welch t-test with a CI on the difference;
   - **on the same test rows:** a paired bootstrap CI, plus McNemar for classification or Wilcoxon for regression. This needs per-row predictions, which evaluations start keeping.
   
   It always gives the difference and its interval before any p-value. It tells the person how many seeds would be needed to detect the difference they care about, and corrects for multiple comparisons made in the same view.
5. **No SQLite.** The run records stay where they are (IndexedDB). The index is computed in memory, and a DuckDB view of it is offered for SQL and Dashboard charts, since the Data Hub already runs DuckDB.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Builder runs | `trainingRun` assets from the Builder and from pipeline training steps; read by `listTrainingRuns`: name, model, design (+ snapshot), dataset/version, epochs, last metrics, history, duration, model path | `lib/ml/runHistory.ts:15-50`; `lib/ml/modelSaving.ts` |
| Runs tab | Model-scoped or all; a list with a run detail (curves, data, design, the model); queued runs above. No tags, notes, selection of several, overlay or diff. | `RunsPane.tsx:27, 138-227` |
| Charts | `RunChart`/`ChartPane` draw several `ChartSeries`, so an overlay needs no new chart | `RunCharts.tsx:10-31` |
| Compare (models) | Every scored model: metrics table with the best marked, two charts, overfitting verdict; reads `evaluationRun` records | `CompareModelsDialog.tsx:1-20`; `lib/ml/compareModelsPage.ts` |
| Compare (pipeline runs) | Up to 20 finished runs of one pipeline: parameters, "Step · metric" numbers, gate verdicts, better-direction by metric name | `runs/compare.ts:1-30`; `CompareRunsDialog.tsx` |
| Evaluation records | Per model and partition: rows scored/excluded, aggregate metrics, score summaries. **No per-row predictions.** | `lib/ml/runEvaluation.ts:70-110`; `adapters/evaluateModelAdapter.ts` |
| Saved partitions | Classical runs keep their train/val/test row indices (OPFS blob by hash) | `lib/ml/runPartitions.ts` |
| Tuning | `tuningStudy` assets: search space, trials with settings and scores | `lib/ml/tune/types.ts:47-60` |
| Research runs | Frozen `run.json` (config, hashes, environment, history, metrics, predictions ≤ 100,000) | `lib/research/schemas.ts:123-135` |
| Fine-Tune runs | Kernel runs and head runs, each with their own records and screen | `lib/fineTune/kernel/records.ts`, `lib/fineTune/head/records.ts`, `RunsRail.tsx` |
| Statistics | `tTestPaired`, `tTestUnequalVariance`, `wilcoxonSignedRank`, `mannWhitney`, `mcnemar`, `bootstrapCI`, `adjustPValues`, `sampleSizeTwoMeans`, `powerTwoMeans`, `minimumDetectableEffect`, `tInverse`, `wilsonInterval` | `lib/stats/tests.ts`, `nonparametric.ts`, `distributions.ts` |
| Seeds | none in the Builder (M4 Phase 0 adds them); classical `DEFAULT_CLASSICAL_SEED = 42`; Research has a seed parameter | M4 plan §2 |
| Views | Studio views are a typed list with URLs; adding one is a registry entry + a component | `lib/studio/views.ts:8-40` |

---

## 3. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. A run index over the existing records, an Experiments view, statistics from `lib/stats`** | No new store for runs; tags/notes/groups added to the records; DuckDB view for SQL | **Recommended.** Nothing is duplicated, so nothing can drift. |
| B. SQLite-WASM in the project, as the report says | A second database beside IndexedDB and DuckDB | No. DLWAY already has two stores. A third adds sync problems and a dependency, and gives nothing DuckDB can't for querying. |
| C. Embed MLflow/W&B-compatible logging | Interop | Later, as export: an MLflow-style folder export is a v1.1 item (D8). Not the tracker itself. |
| D. Extend each module's own run list instead | Six places to add the same features | No. One view, with links back to each module's run screen. |

---

## 4. Design

### 4.1 The run index

`lib/experiments/index.ts` builds one `RunRow[]` for a project from every source. It is pure, incremental (it re-reads only what changed, using the existing `subscribeProject` and the module stores' events), and never writes to the sources except through §4.2's fields.

```ts
export interface RunRow {
  id: string;                         // the source record's id
  kind: "builder" | "pipeline-step" | "research" | "tuning-trial" | "finetune-kernel" | "finetune-head";
  name: string;
  status: "completed" | "stopped" | "failed" | "running";
  startedAt: number; finishedAt: number | null; durationMs: number | null;
  design: { id: string | null; name: string | null; snapshotHash: string | null };
  data: { datasetId: string | null; name: string | null; versionId: string | null; versionNumber: number | null; integrity?: number };
  params: Record<string, number | string | boolean>;      // flattened: "lr", "batchSize", "epochs", "optimizer", "layers.dense_2.units", …
  metrics: Record<string, number>;                        // final: "loss", "accuracy", "valLoss", "valAccuracy", + evaluation metrics "test.accuracy", "test.macroF1", …
  history: { epoch: number; [metric: string]: number }[];
  seed: number | null;
  group: string | null;                                   // §4.3
  tags: string[]; note: string; starred: boolean;
  runtime: { backend?: string; device?: string } | null; // M4 capsule
  verified?: "identical" | "reproduced" | "not-reproduced"; // M4
  recovered?: boolean;                                    // M7
  links: { open: StudioLink; model?: string; evaluations: string[] };
}
```

**Adapters, one per kind, each a pure function from that module's record to `RunRow`:**
- `trainingRun` → builder / pipeline-step (the existing `runHistory` reader, extended);
- `evaluationRun`s joined by model id → `test.*` / `validation.*` metrics;
- Research `run.json` → research;
- tuning trials → tuning-trial (group = the study);
- Fine-Tune kernel and head records.

**Parameter flattening:**
- training settings → flat keys;
- design → per-layer fields keyed by node id and layer name (`layers.<title>.<field>`), so "units of Dense 2" can be a column;
- Research's effective config → its own keys.

The **better direction** of a metric reuses `betterDirection` from `runs/compare.ts`, extended with error-type names.

### 4.2 Tags, notes, stars, groups

Stored on the source record, so they travel with it (export, capsule, M3 folder):
- `trainingRun.metadata.{tags, note, starred, group}`.
- For Research runs, which are frozen, they live in a small side record keyed by run id (`researchRunAnnotations`), because the run itself must not change.
- Tags are free text with autocomplete from the project's tags. A tag can be applied in bulk to a selection.

### 4.3 Repeating with seeds

- **Where:**
  - the Train dialog gains **Runs: 1 / 3 / 5 (seeds s … s + n − 1)**;
  - a run's menu gains **Repeat with 3 more seeds**;
  - Research gets the same (M9 calls it a run group).
- **How:** N training-queue entries (`lib/studio/trainingQueue.ts`) with the same design snapshot, settings and dataset version, consecutive seeds, and a shared `group` id. The queue already runs entries one after another, and "a run is bound to the entry's project, design and dataset version".
- **Needs M4 Phase 0** (the seed drives initialisation, dropout, split and shuffle). Without it, repeats would differ in uncontrolled ways, and the group would be labelled "unseeded".
- **What seeds vary:** the seed changes the split as well as initialisation, which measures the variation a reader of the result would see. A per-group option **"Same split, different initialisation"** fixes the split seed and varies only training randomness, which is the setting for comparing architectures.

**A group in the table:**
- **Mean ± 95 % CI:** a t-interval, mean ± t₀.₉₇₅,ₙ₋₁ · s/√n (`tInverse`).
- **Expandable:** n, min/max and the per-seed runs.
- **Small groups:** n = 1 shows "1 run: no interval"; n = 2 shows the interval and "(2 runs: very wide)".
- **Overlay:** the group's mean curve with a shaded band (the per-epoch t-interval) instead of n separate lines; individual seeds can be shown on request.

### 4.4 The Experiments view

A new Studio view, **Experiments** (`lib/studio/views.ts`: `experiments` → `/studio/experiments`), in the sidebar between Model Builder and Pipelines. The Builder's Runs tab stays as it is, with an "Open in Experiments" link.

| Part | Behaviour |
|---|---|
| **Table** | One row per run, or per group (collapsed by default). Columns: name, kind, status, design, data version, seed/group, tags, chosen params, chosen metrics, duration, runtime, verified, integrity. A column picker shows the most-varying params first. Sort by any column. Rows and groups can be starred. |
| **Filter** | Chips plus a small query line: `tag:baseline`, `design:"Simple CNN"`, `data:v3`, `kind:research`, `accuracy>0.9`, `status:completed`, `starred`. Parsed with the existing formula/filter style. |
| **Group by** | design · data version · group · tag · any param |
| **Overlay** | Select runs or groups → the curves of a chosen metric overlaid (validation by default), x = epoch. Groups as mean ± band. |
| **Diff** | Exactly two selected → a side-by-side diff: **settings** (changed keys only); **design** (graph diff of the two snapshots: added/removed layers, changed fields per layer, with the canvas able to highlight them); **data** (version, hash, integrity); **environment** (M4: backend, GPU, DLWAY version); **code** (text diff of the stored code, M4); **results** (metric deltas). |
| **Compare** | Two runs or groups + a metric → §4.5's panel. |
| **Export** | CSV of the visible table; **LaTeX table** of selected groups (mean ± CI, bold for the best only when §4.5 says it is better, not merely higher); a Dashboard page "Experiments" (§4.6). |
| **Open** | Every row links back to its module's run detail; a model opens in Deployment or Fine-Tune as today. |

### 4.5 "Is A better than B?"

**Inputs:** A and B (runs or groups) and one metric with its better direction.

**Preconditions, shown:**
- same task and target;
- for the row-level test, the **same held-out rows** (same dataset version and split assignment);
- for a paired-by-seed test, the same seeds and the "same split" setting.

When a precondition fails, the test that needs it is not run, and the panel says why ("different data versions: only the across-seed comparison is possible, and it compares models *and* data").

**Analysis 1: across seeds** (runs-to-run variation; needs ≥ 2 runs on each side)

| Situation | Test | Interval |
|---|---|---|
| Both groups with matching seeds and the same split | paired t-test on per-seed differences (`tTestPaired`); Wilcoxon signed-rank (`wilcoxonSignedRank`, exact for n ≤ 25) as the robustness check | t-interval of the mean difference |
| Otherwise | Welch t-test (`tTestUnequalVariance`); Mann–Whitney (`mannWhitney`, exact for small n) as the robustness check | Welch interval of the difference of means |

**Analysis 2: on the same test rows** (sampling variation of the test set; needs per-row predictions, §4.7)

| Task | Test | Interval |
|---|---|---|
| Classification, accuracy-type metric | McNemar on discordant pairs (`mcnemar`, exact when b + c < 25) | **paired bootstrap** over rows of the metric difference (10,000 resamples, seeded, percentile), for any metric (accuracy, macro-F1, AUC) |
| Regression | Wilcoxon signed-rank on per-row \|error_A\| − \|error_B\| | paired bootstrap of ΔRMSE / ΔMAE |
| Groups | each row's prediction averaged across the group's seeds (soft correctness / mean prediction) before the paired analysis | as above |

**Verdict:**

| Verdict | Condition |
|---|---|
| **A is better** | the across-seed interval excludes 0 in A's favour **and** the row-level interval does too (or only one analysis is possible and it does, labelled with which) |
| **No reliable difference** | either interval includes 0 |
| **B is better** | mirrored |

**Wording:**
- **Difference first**, e.g. "A − B = +2.1 points (95 % CI +0.8 to +3.4) across 5 seeds; on the same 2,000 test rows +1.9 points (95 % CI +0.6 to +3.1), McNemar p = 0.003."
- **No reliable difference:** add the **power hint** from `sampleSizeTwoMeans` with the observed spread. For example: "With this spread, about 12 seeds per model would be needed to detect a 0.5-point difference 80 % of the time."
- **Many comparisons:** when several are made in the same panel session, p-values are **Holm-adjusted** (`adjustPValues`) and the panel says "adjusted for 6 comparisons". Intervals are shown unadjusted, with that note.
- **Never** "significant" alone, never a star rating, never "A wins" from a single run without saying "1 run".

### 4.6 SQL and the Dashboard

The run index is registered as a DuckDB table `experiments_runs` (and `experiments_history`, one row per run and epoch) in the Data Hub's engine on request. Then:
- runs can be queried in SQL from the Code editor's SQL or PrepFlow;
- an **Experiments** Dashboard page can be generated: a metric vs param scatter, a group bar chart with CI error bars, and learning curves. It uses the existing Dashboard machinery, with error bars only where intervals come from real groups (the Research module's rule).

### 4.7 Per-row predictions in evaluations

- **What's stored:** every evaluation (`runEvaluation.ts`, `evaluateModelAdapter.ts`, Research's evaluate) also stores, for its held-out partition, a compact predictions blob in OPFS by hash. Per row: row key (id column or index), true label/value, predicted label/value, and class scores when classification (float16 to halve the size).
- **Size:** capped at 200,000 rows. Above the cap, a stratified sample is kept and the row-level test says so.
- **Record:** the `evaluationRun` record gets `predictionsHash`, `predictionRows` and `rowKey`. The rows' identity (version + split hash) is what §4.5's precondition compares.
- **Shared with M4:** M4's ≤ 1,000-row capsule fingerprint becomes a view of this blob, not a second copy.
- **Storage:** about 10–20 bytes per row (100,000 rows ≈ 1–2 MB). Blobs are counted in the storage manager under the evaluation and removed with it.

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Run index and annotations (≈ 4 days)

1. `RunRow` type, adapters for all six kinds, incremental rebuild on change; param flattening; metric directions.
2. Tags, notes, stars and groups on records (and the Research side record).
3. Tests: each adapter on fixtures; flattening stable; annotations survive reload and export.

*Done when:* a project with Builder, pipeline, Research and tuning runs yields one index whose rows link back correctly.

### Phase 1 — Experiments view (≈ 1 week)

1. View registration; table with columns, sort, filter chips and query, group by, stars; CSV export.
2. Overlay of selected runs (existing `RunChart` with several series).
3. Runs tab link; command-palette entries ("Experiments: compare selected", "…tag selected").

*Done when:* runs from three modules are filtered by tag, grouped by design and overlaid on one chart.

### Phase 2 — Seeds and groups (≈ 1 week; needs M4 Phase 0)

1. Train dialog "Runs: 1/3/5"; "Repeat with N seeds"; "same split, different initialisation" option; queue entries with a group id.
2. Group rows (mean ± CI, n, min/max), expandable; mean curve with band in the overlay.
3. Research run groups (M9) on the same mechanism and helpers.

*Done when:* a 5-seed group shows mean ± CI that matches a hand calculation, and its band in the overlay.

### Phase 3 — Diff (≈ 4 days)

Settings, design-graph, data, environment, code and result diffs for two runs; canvas highlight of changed layers.

### Phase 4 — "Is A better than B?" (≈ 1.5 weeks)

1. Per-row predictions in all evaluations (§4.7), with the M4 fingerprint as a view of them.
2. `lib/experiments/compare.ts`: preconditions, across-seed analysis, row-level analysis (paired bootstrap seeded; McNemar; Wilcoxon), group soft predictions, verdict, power hint, Holm.
3. The panel; LaTeX table export with "best" only when the verdict says so.
4. **Reference tests:** every statistic against SciPy/statsmodels values on fixed inputs (Python-gated, the repository's existing pattern: `__tests__/fixtures/generateScoreMetrics.py`), and the bootstrap against a seeded reference implementation.

*Done when:*
- On a fixture where B is A with 2 % of labels flipped at random, 2,000 test rows and 5 seeds, the panel says A is better with both intervals excluding 0.
- On a fixture where A and B are the same design with different seeds, it says "no reliable difference" in at least 95 % of 200 simulated repetitions (calibration test).

### Phase 5 — SQL, Dashboard, docs (≈ 3 days)

DuckDB registration; Experiments Dashboard page; Docs page "Comparing runs honestly" (what the two analyses mean, why seeds matter); tutorial.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| Index | adapters per kind; flattening; incremental rebuild; annotations persistence | `__tests__/experiments/index.test.ts` |
| View | filter query parser; grouping; column ranking by variation | `__tests__/experiments/view.test.ts` |
| Groups | queue entries carry group and seeds; t-interval values; n = 1 and n = 2 wording | `__tests__/experiments/groups.test.ts` |
| Diff | settings diff; graph diff on templates (add/remove/change); code diff | `__tests__/experiments/diff.test.ts` |
| Statistics | each test and interval vs SciPy reference values (Python-gated); paired bootstrap reproducible with its seed; Holm vs reference | `__tests__/experiments/stats.test.ts` |
| Calibration | false-positive rate ≤ 5 % on null fixtures (same model, different seeds); power on planted differences | `__tests__/experiments/calibration.test.ts` |
| Predictions | per-row blob written by every evaluation path; size cap and sampling note; M4 fingerprint derived | `__tests__/ml/runEvaluation.test.ts` extension |
| UI | Experiments view flows; CDP smoke `scripts/experiments-ui-smoke.mjs` | `__tests__/components/…`, `scripts/` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| People read "no reliable difference" as "they are the same" | High | Medium | Wording says "the difference could not be distinguished from run-to-run variation"; the power hint gives the way forward. |
| Repeated runs are slow in the browser | Medium | Medium | Defaults to 3; the queue runs them unattended; the Builder shows time per run before queueing ("about 6 min for 3 runs"). |
| Comparisons on different data mislead | Medium | High | Preconditions shown; row-level test refused across versions; across-seed comparison labelled "compares models and data". |
| Per-row prediction blobs grow storage | Medium | Low | Compact encoding, cap, storage manager accounting, removed with the evaluation. |
| Statistics bugs | Low | High | Reference tests against SciPy; calibration tests; the library is already tested for PrepFlow. |
| Index performance with thousands of runs | Low | Low | In-memory; incremental; DuckDB for heavy queries. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Storage: SQLite as the report says, or the existing records | **Existing records + an in-memory index + an on-request DuckDB view.** No third database. **Decided 1 Nov 2026: as recommended.** |
| D2 | Where the tracker lives | **A new project-level Experiments view**; the Builder's Runs tab stays and links to it. **Decided 1 Nov 2026: as recommended.** |
| D3 | Default number of seeds when repeating | **3**; the dialog suggests 5 for results that will be reported. **Decided 1 Nov 2026: as recommended.** |
| D4 | Default tests | **Across seeds:** paired t when seeds and split match, else Welch, each with its rank-test check. **Rows:** paired bootstrap CI + McNemar (classification) or Wilcoxon (regression). 95 %, Holm when more than one comparison. **Decided 1 Nov 2026: as recommended.** |
| D5 | Keep per-row held-out predictions for every evaluation | **Yes, capped at 200,000 rows** (stratified sample above). **Decided 1 Nov 2026: as recommended.** |
| D6 | Verdict wording | **Difference and interval first, p-value second**; "better" only when both analyses agree (or the only possible one does, labelled). **Decided 1 Nov 2026: as recommended.** |
| D7 | Which run kinds in v1 | **Builder (incl. pipeline training steps), Research, tuning trials, Fine-Tune kernel and head runs.** Whole pipeline runs stay in the pipeline's own Compare dialog. **Decided 1 Nov 2026: as recommended.** |
| D8 | Export to MLflow/W&B formats | **v1.1:** an MLflow-style folder export is cheap once the index exists. **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- A tracking server, accounts or sharing runs with other people live (M43 territory).
- Logging from hand-written Code-editor scripts beyond what they already report (`dlway.reportMetrics`), though a small "log metric" helper is v1.1.
- Bayesian comparisons (Bayesian signed-rank) and multi-dataset comparisons (Demšar-style critical-difference diagrams): good v2 additions for papers with several datasets.
- Hyperparameter-importance analysis (the tuning module's own analysis covers studies).
- Model-to-model *prediction explanations* (M13/M22).

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Index | 4 days |
| 1 View | 1 week |
| 2 Seeds and groups | 1 week (after M4 Phase 0) |
| 3 Diff | 4 days |
| 4 A vs B | 1.5 weeks |
| 5 SQL, Dashboard, docs | 3 days |
| **Total** | **≈ 5.5 weeks; about 3 weeks with two people** |

The report's "S–M" fits the core (Phases 0–2 plus a Welch-only comparison, about 2.5 weeks for one person). The row-level analysis and diff are what make it rigorous, not just a run table.

---

## 11. Demo and claims

**Demo:**
1. Experiments: runs from the Builder, a pipeline and Research in one table. Filter `tag:cnn`, group by design.
2. Select "CNN + dropout" and "CNN": **Repeat with 5 seeds** each (pre-computed for the demo). The table shows 0.912 ± 0.006 vs 0.905 ± 0.008.
3. **Is A better than B?** → "+0.7 points (95 % CI −0.3 to +1.7) across 5 seeds: no reliable difference. About 14 seeds per model would detect a 0.5-point difference." The single-seed numbers a student would have reported suggested otherwise.
4. Compare "CNN + dropout" with "MLP" → "A is better: +6.2 points (95 % CI +5.1 to +7.3) across seeds; +6.0 on the same 2,000 test rows (McNemar p < 0.001)".
5. **Export LaTeX** → a table with mean ± CI, where bold marks only the reliably best.

**Safe claims:**
- "Every run in a DLWAY project, whatever made it, is in one local table with tags, overlays and diffs, with no server and no account."
- "DLWAY repeats runs with controlled seeds and reports mean ± 95 % CI. Asked whether A beats B, it tests across seeds and on the same test rows, and only says 'better' when both agree."

**Not to claim:** that MLflow or W&B *can't* do statistics (they can, with code). The claim is "built in, by default".

---

## 12. Relation to other modules

- **M4:** seeds (required for groups), capsule fields as columns, Verify status, the prediction fingerprint becomes a view of §4.7's blob.
- **M9:** Research run groups and the paper-vs-ours intervals use §4.3 and §4.5's helpers.
- **M7:** "recovered from OOM" as a column and filter; groups mixing recovered and unrecovered runs are noted.
- **M8:** integrity as a column; a warning when compared runs used data of different integrity.
- **M3:** native runs imported from `dlway/runs/` appear as rows (kind `native`), and their per-row predictions come from the runner's `evaluate.py` output.
- **M13:** per-row predictions are the input to error analysis (hardest rows, confusion pairs), so M13 reuses §4.7.

---

## 13. File map

New:

```
lib/experiments/
  index.ts                 RunRow, incremental index, subscriptions
  adapters/{builder,evaluation,research,tuning,finetune}.ts
  flatten.ts               params flattening, metric directions
  annotations.ts           tags / notes / stars / groups (+ Research side record)
  groups.ts                seed groups, t-intervals, mean curves with bands
  diff.ts                  settings / graph / data / env / code / results diff
  compare.ts               preconditions, across-seed and row-level analyses, verdict, power, Holm
  predictions.ts           per-row predictions blob (write/read, cap, sampling)
  duckdb.ts                experiments_runs / experiments_history registration
  latex.ts                 table export
components/studio/experiments/{ExperimentsView,RunsTable,OverlayChart,RunDiff,ComparePanel,FilterBar}.tsx
__tests__/experiments/*.test.ts
scripts/experiments-ui-smoke.mjs
```

Changed:

```
lib/studio/views.ts, components/studio/StudioShell.tsx (sidebar)   `experiments` view
lib/studio/trainingQueue.ts                    group id, seed per entry
components/studio/builder/dialogs.tsx          Runs: 1/3/5; same-split option
components/studio/builder/RunsPane.tsx         "Open in Experiments"; Repeat with seeds
lib/ml/runEvaluation.ts, lib/pipelines/adapters/evaluateModelAdapter.ts, lib/research/execution/*   per-row predictions
lib/ml/runHistory.ts                           seed, group, tags, note, starred
lib/pipelines/runs/compare.ts                  betterDirection extended (shared)
lib/research/repository.ts                     run annotations side record
```

---

## 14. Implementation status (24 November 2026)

Built in the working tree, not committed, not seen in a browser. Tests: `__tests__/experiments/` (compare 12, index 14), including the statistics against SciPy's numbers (Python-gated) and two calibration runs.

**Built.** `lib/experiments/`:
- `compare.ts` (§4.5): across seeds (paired t with Wilcoxon, or Welch with Mann-Whitney, with the interval of the difference), on the same rows (a seeded paired bootstrap; McNemar for classification, Wilcoxon for regression), the verdict that needs every possible analysis to agree, the difference before any p-value, the power hint from `sampleSizeTwoMeans`, and Holm across several comparisons (`adjustAcross`). **Calibration:** two models that are the same are called "no reliable difference" in at least 95% of 200 repeated comparisons, and a planted 2% flip is found in at least 90% of 40.
- `index.ts` (§4.1): `RunRow`, flattened parameters, adapters for Model Builder runs, pipeline training steps and Research runs; `groups.ts` (§4.3: group id, mean and 95% t-interval with the 1-run and 2-run wording, the mean curve with its band, consecutive seeds); `annotations.ts` (§4.2: tags, note, star and group kept on the run's record, bulk tagging); `query.ts` (§4.4's filter line); `diff.ts` (§4.4: settings, layers by id, metrics, lines of a script, environment).
- In the app: **Runs** under Training settings (1, 3 or 5: the run and the rest queued with the next seeds as one group, recorded as `group`), tags, a note and a star on a run, a group's mean and interval in a run's detail, and **Compare runs** in the Runs tab.

**Deviations.** (1) No new Studio view: the pieces are in the existing Runs tab, because a new view is a registry entry plus a screen, and the screen was not built. (2) The across-seeds comparison in the dialog is unpaired (Welch), since each seed changes the split as well as the weights; the paired path exists in the library and waits for the plan's "same split, different initialisation" option, which is not built. (3) The bootstrap uses 2,000 resamples by default, not the plan's 10,000 (an option).

**Not built** (the Experiments view was built on 27 November, see §16). ~~The Experiments view~~ (the table of every run in the project, columns, group-by, overlay of selected runs, the two-run diff on screen, CSV and LaTeX export); the adapters for tuning trials and the two Fine-Tune record kinds, and joining evaluation records (`test.*` metrics); **per-row predictions in evaluations** (§4.7), so the on-rows analysis has nothing to read in the app; the DuckDB tables and the Experiments Dashboard page; the Research run groups; the tutorial.

## 15. Seen in a browser, and two fixes (26 November 2026)

With a real sign-in, a group of three seeded runs was trained from one Train press (seeds s, s+1, s+2) and the Runs tab showed "One of 3 runs of this experiment … valAccuracy 0.9889 (95% CI 0.9650 to 1.0000)".

- **A race, found only by running it.** The first group lost runs: a queued run started while the scoring of the run before it still held TensorFlow.js, was refused ("a pipeline is using TensorFlow.js right now") and was marked failed. The queue now waits for the lease (`pipelineLeaseFree` in `lib/studio/trainingQueue.ts`, two tests) and, if refused in the moment between asking and starting, goes back to the queue instead of failing.
- **An interval above 1.** A two-run group showed "95% CI 0.8287 to 1.1463" for an accuracy. The interval of a figure that lives between 0 and 1 is now cut at 0 and 1 (`isUnitMetric`, a test); the mean curve's band too.

## 16. The Experiments view (27 November 2026)

A new Studio view (`/studio/experiments`, sidebar after Model Builder): `components/studio/experiments/` (`ExperimentsView.tsx`, `OverlayChart.tsx`, `DiffPanel.tsx`) over `lib/experiments/table.ts` (seed groups folded to one line, group-by, sort, columns, CSV, LaTeX with bold only where `compareRuns` says better) and `lib/experiments/research.ts` (Research runs with their annotations kept beside them). Filter line, stars, bulk tags, overlay of up to six selected lines (colour × dash, group mean with band), two-run side by side (settings, layers by id, data hash, environment, stored scripts, results) and Compare with every run shown. Tests `__tests__/experiments/table.test.ts`. Not built: tuning-trial and Fine-Tune adapters, per-row predictions, the DuckDB view and the Dashboard page, a command-palette entry, a Runs-tab link. Not clicked in a browser.

**In a browser (27 November, later):** two Builder runs listed; Errors on a line and Where they disagree on two selected runs worked. A classical model kept no training-run record at first, so it was not in this table; **that is built now** (the user asked for it): `recordClassicalTraining` for the Builder and the classical pipeline step leaves a run too, with train, validation and test figures, its node's settings as columns, no epochs and no capsule. Seen in a browser: listed in the Runs tab and Experiments, Errors and Deploy from there work.

## 17. Tuning and Fine-Tune runs in the index (29 November 2026)

Experiments now lists the trials of every hyperparameter search and every Fine-Tune run (head, continued training, LoRA on a kernel). A script that was only exported is not a run. **Deviation from §4.1 (group = the study):** a search is one line that shows its **best** trial's score and settings, not a mean and interval: its trials differ in their settings, so a mean would not mean anything. Expanding it shows every trial; its curve is the best trial's. A trial's score is filed under `valAccuracy` / `valLoss` (or `val.<metric>`) so it does not sit in the training-accuracy column. Stars and tags on a trial are kept on the study's record. Also fixed: a Fine-Tune run with no capsule was shown as a "capsule version 0" built from fields it does not have.

Pipeline training runs now carry their epoch history, seed and design (M4 §18), so they have curves here.

Still not built: joining evaluation records (`test.*`), per-row predictions in evaluations, the DuckDB view and the Dashboard page, a command-palette entry, a Runs-tab link. Not clicked in a browser.

## 18. The rest, built (29 November 2026)

- **Evaluation figures in the table** (`lib/experiments/evaluations.ts`): a run whose model has been evaluated carries `testAccuracy`, `testMacroF1`, `testAuc`, `testRmse`, `testMae`, `testR2` and the `val…` ones (a head's end in `.head`), named as classical runs already name them; what the run measured itself is never replaced.
- **Comparison on the same rows** (`lib/experiments/sameRows.ts`): the Compare dialog reads each model's kept answers; only rows every run on both sides held out, and only the same data; a group answers by majority (mean for numbers). Accuracy, macro-F1, RMSE and MAE. AUC is not recomputed.
- **Fixed on the way:** a neural run's evaluation drew its hold-out with seed 42 whatever the run's seed was, so its validation rows could include rows it trained on when the data had no split column. It now uses the run's seed (`trainingSeedOf`), and Explain does too. Models evaluated before this have the old rows until scored again.
- **Same split, different initialisation** (§4.3): *Hold out the same rows in every run* under Runs (`splitSeed`); the compare pairs runs by seed when every run shares it.
- **Repeat with 3 more seeds** on a run in the Runs tab (`repeatRun`).
- **Dashboard** (§4.6): live tables *Experiment runs* and *Experiment curves* (`liveTables.ts`), and an *Experiments* page (`dashboardPage.ts`). **Deviation:** no DuckDB views; *Save a copy to Data Hub* makes a dataset SQL can query.
- Command palette: *Go to Experiments* and *is one run better than another?*; **Open in Experiments** in the Runs tab. Docs page updated; tutorial *Is Model A Really Better Than Model B?*
- Research run groups: built with M9 (`lib/research/execution/seeds.ts`).

Tests: `__tests__/experiments/` (sameRows, dashboard), `__tests__/lib/ml/applyAndCompare.test.ts`, `__tests__/lib/runEvaluation.test.ts`, `__tests__/portable/seed.test.ts`. Not clicked in a browser.
