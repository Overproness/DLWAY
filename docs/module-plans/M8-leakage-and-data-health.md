# M8 — Leakage and data-health scanner

**Status:** Built, including the SQL path for large tables, the background check, image near-duplicates, the split role, and the Research and Fine-Tune surfaces (see [the rest, 29 November](#the-rest-built-29-november-2026)). Left: calibrating the score points and thresholds, which needs datasets with known leaks and a person to judge them. Parts have not been clicked in a browser.

**Written:** 31 October 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M8 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026). Before training, it runs:
- exact and near-duplicate train/test detection;
- target-leakage screening (single-feature AUC ≈ 1.0);
- temporal leakage and group/patient leakage checks;
- label-noise flags.

It "then outputs a Dataset Integrity Report with a score. Leakage is the most common reason student results are invalid." Priority P1, effort M, risk Low. Framing: "zero-setup, automatic, in the flow", not novel. Deepchecks and Cleanlab are the prior art. It is step 5 of the report's one-minute demo (§7.2): "Load a dataset with duplicated test rows; the Data Health Score flags it before training."

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Options](#3-options-considered) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**DLWAY already *prevents* most leakage, if the person knows to use the tools:**
- **Split rows four ways.** The Data Hub's row split can split randomly, stratified, **grouped** ("every row of one customer lands in the same part") or **by time** ("oldest rows train, newest rows test"). It is seeded by a hash of each row's key, so a row keeps its part when others are added ([lib/dataHub/transform/rowSplit.ts](../../lib/dataHub/transform/rowSplit.ts)).
- **Image datasets** have folder-rule, random and stratified splits with a group-by-regex ([lib/dataHub/structure/splits.ts](../../lib/dataHub/structure/splits.ts)).
- **Schema roles** mark columns as `id`, `group`, `timestamp` or `ignore`, and the Builder keeps those out of the features.
- **A leakage check in the Schema Editor** flags a feature that predicts the target almost perfectly on its own ([lib/dataHub/schema/leakage.ts](../../lib/dataHub/schema/leakage.ts)).
- **Profiling** finds missing values, outliers, constant and mixed-type columns and duplicate rows ([qualityIssues.ts](../../lib/dataHub/profile/qualityIssues.ts)).

**What it doesn't do is *check*.** Nothing looks at a split and says:
- "312 of your test rows are also in training";
- "patient P-0042 is in both train and test";
- "your test rows are older than your training rows";
- "these 40 rows have identical features but different labels".

**The checks that exist run only when asked, in separate places.** Leakage is a button in the Schema Editor; quality issues are part of an optional profile. Neither is shown at the moment it matters: when Train is pressed.

**The plan.** One **integrity scan** per dataset version and split, cached like profiles (versions are immutable, so a result never goes stale). Most checks are SQL on the Data Hub's DuckDB engine, with JS fallbacks for small tables, as `leakage.ts` already does:

| Category | Checks |
|---|---|
| **Split** | Exact and near-duplicate rows across train/validation/test (images by content hash and perceptual hash, text by normalised text and similarity) · a group (patient, customer) in more than one part · test rows older than training rows · classes missing from training · parts too small · feature drift between parts |
| **Target leakage** | A single feature that predicts the target (AUC, stump accuracy, correlation; measured on training rows, confirmed on test) · ID or row order that predicts the target · a feature that is a copy or relabelling of the target |
| **Labels** | Identical features with different labels · rows whose nearest neighbours disagree with their label (flagged as *suspects*, never removed) · severe class imbalance |
| **Quality** | The existing profile issues, folded in |

**The output** is a **Dataset Integrity Report**: a score out of 100 with category subscores and a transparent formula. A problem that makes test results untrustworthy caps the score below 50. Each finding comes with evidence rows (one click opens them in the grid) and fixes that use tools DLWAY already has: a Transform step, the row-split panel prefilled with "grouped by patient_id" or "by time", or a role change.

**It appears where decisions are made:**
- a Health tab and a score pill on the dataset version in the Data Hub;
- the Model Builder's Train dialog;
- a pipeline step that can stop a run;
- the Research run binding;
- Fine-Tune's kernel setup;
- the M4 capsule and its Methods paragraph.

---

## 2. Where we are

### 2.1 What exists

| Piece | What it does | Evidence |
|---|---|---|
| Target-leakage check | Categorical target: decision-stump accuracy ≥ 0.95 per feature (near-unique features skipped as memorisation). Numeric target: \|Pearson r\| ≥ 0.97. At most 40 features. SQL and JS versions. **Run from a button in the Schema Editor**; findings colour the column's role chip. | `leakage.ts:42-47, 74-…`; `SchemaEditor.tsx:57, 150-152, 284-293` |
| ML roles | `target`, `feature`, `ignore`, `id`, `group`, `timestamp`, `unresolved`, guessed from names and types, editable. A column named `split`/`fold`/`batch` is guessed as **group**. No `split` role. | [mlSchema.ts](../../lib/dataHub/schema/mlSchema.ts) lines 17, 55-74 |
| Quality issues | outliers (σ and IQR), constant column, mixed type, duplicate rows (whole table), empty; cached per version (`ANALYSIS_REVISION = 2`); quick fixes seed Transform steps. | `qualityIssues.ts:36-56`; `profileStore.ts`; `quickFix.ts:17` |
| Row split (tables) | random / stratified / grouped / time; seeded by row key; exact part sizes; "lock test". Writes a `split` column. | `rowSplit.ts:1-45, 125-145`; `RowSplitPanel.tsx` |
| Split (images) | folder rule / random % (with group regex) / stratified | `structure/splits.ts:1-30` |
| Legacy split step | `split-dataset` (random/stratified/sequential), hidden from palettes: "Data Hub assigns train / validation / test, and a split made in two places drifts apart". | `mlprep/splitDataset.ts:16-20` |
| How the Builder splits | A `split` column, if the data has one (`r.split === "train"`). Otherwise a stratified split in the generated code with seed 42. | `tfCodeGenerator.ts:452-460, 485-495, 777, 895` |
| Held-out rows for deployment | Deployment scores a bundle on rows the `split` column marks test (or validation). | [lib/deploy/heldOut/gather.ts](../../lib/deploy/heldOut/gather.ts) |
| Drift | `driftDetection` transform: KL or PSI per column against fitted reference bins. | `validation/driftDetection.ts` |
| Text similarity | TF-IDF + cosine, nearest neighbour, near-duplicate groups by threshold | [lib/text/similarity.ts](../../lib/text/similarity.ts) |
| Image identity | `media_ref` is the file's per-project content hash (for imports since 9 Sept 2026; older ones are OPFS keys) | [lib/dataHub/mediaStore.ts](../../lib/dataHub/mediaStore.ts) |
| Pipeline validation | Validate-data step: constraint rules plus freshness, volume, required columns; severities error/warning/info; a `validationReport` asset; an error stops the run. | [validateRules.ts](../../lib/pipelines/data/validateRules.ts); `adapters/validateDatasetAdapter.ts` |
| Background jobs | Job runner with persisted jobs, progress and toasts; a `profile` handler already exists | `lib/jobs/`, `lib/jobs/handlers/profile.ts` |
| Test engines | Real DuckDB (Node or WASM) behind the `EngineHandle`, opt-in by `DLWAY_LIVE_DUCKDB` | `__tests__/helpers/duckdbNodeEngine.ts`, `duckdbWasmNodeEngine.ts` |

### 2.2 What's missing

| Report item | Status |
|---|---|
| Exact duplicates **across** splits | ✗ (duplicates are counted within a whole table only) |
| Near duplicates across splits | ✗ (text similarity exists but isn't used for this; no image perceptual hashing anywhere) |
| Target leakage (single-feature AUC ≈ 1) | ◐ stump/correlation exists, on the whole table, on request; no AUC; not confirmed on held-out rows |
| Temporal leakage | ✗ (prevented by a "time" split if chosen; never detected) |
| Group/patient leakage | ✗ (prevented by a "grouped" split if chosen; never detected) |
| Label-noise flags | ✗ |
| Integrity report with a score | ✗ |
| Shown before training | ✗ |

---

## 3. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. Own checks in SQL/TS on the Data Hub engine, cached per version** | Re-implement the core checks of Deepchecks' train-test validation and Cleanlab's label issues | **Recommended.** Runs in the browser with no install, on tables too large for JS (DuckDB, OPFS), and uses DLWAY's own roles and splits. |
| B. Run Deepchecks/Cleanlab on an attached kernel | Python libraries, wider coverage | Not as the default: a kernel isn't zero-setup, and the data would have to be sent. **v2 as a "deep check"** for people with a kernel (D7). Phase 5 uses them as a reference to validate DLWAY's results. |
| C. Model-based label-noise detection (confident learning on out-of-fold probabilities) | Better label-error recall | Needs a trained model and cross-validation: that is M13/M21 territory. v1 uses model-free signals (conflicting duplicates, neighbour disagreement). |

---

## 4. Design

### 4.1 Inputs: what a scan is about

`scanIntegrity(version, context)` where the context is resolved by `lib/dataHub/integrity/context.ts`:

| Input | Where it comes from | When absent |
|---|---|---|
| Rows | the dataset version's primary table (DuckDB view, as profiling registers it) or its media manifest | — |
| Target(s) | ML role `target`; else the Builder's Output heads for this dataset; else none | target checks skipped, and the report says why |
| Features | Same rule as the Builder's `resolveFeatureHeaders` + `nonFeatureNames`: every column but target(s), `split`, and `id`/`group`/`timestamp`/`ignore` roles | — |
| Split | **1.** a column with the new `split` role (D3), or named `split`, values normalised (`train`, `val`/`valid`/`validation`/`dev`, `test`/`holdout`). **2.** Otherwise *the split the Builder would make*, via the shared split function (M3/M4 Phase 0) with the seed the next run would use, labelled "simulated: the Builder's own split". | — |
| Group columns | role `group`; plus **suspected** groups: an `id`-role or id-named column whose values repeat | group checks on suspected columns are warnings that ask the person to confirm |
| Time column | role `timestamp` | temporal checks skipped |
| Modality | tabular / image manifest (`media_ref`) / text (columns of semantic type text, or the Fine-Tune text column) | — |

The **scan key** is `(versionId, hash(target, features, split source + seed, groups, time, thresholds, SCAN_REVISION))`. Results are cached in a new IndexedDB store `integrity`, beside `profiles`. Since versions are immutable, a cached scan is reused until a role, the split or the scanner itself changes.

### 4.2 The checks

Each check has an id, a category, what it needs, how it runs, and a severity rule. *Blocking* means "test results from this split cannot be trusted" (§4.3).

**Split integrity**

| Id | Check | How (DuckDB SQL unless noted) | Severity |
|---|---|---|---|
| S1 | **Exact duplicates across parts.** Rows whose feature values are identical in training and in validation/test. Reported twice: identical features (Deepchecks' "Train Test Samples Mix") and identical features *and* target. | `hash()` over the feature columns, normalised for NULLs, per row → `GROUP BY` hash with `COUNT(DISTINCT split)`; evidence = up to 50 pairs of row ids | **Blocking** when ≥ 1 % of test rows (or ≥ 10 rows); warning otherwise |
| S2 | **Near duplicates across parts.** *Tabular:* equal after normalisation (text trimmed, case- and whitespace-folded; numbers to 6 significant digits; dates to the day). *Text:* normalised-equal, then MinHash (128 permutations, 5-word shingles) with LSH banding for candidates, and TF-IDF cosine ≥ 0.95 (`lib/text/similarity.ts`) to confirm. *Images:* same `media_ref` (exact bytes), then a 64-bit **dHash** with Hamming distance ≤ 4. | normalisation in SQL; MinHash, TF-IDF and dHash in a worker; dHash cached per blob hash | Blocking at the S1 thresholds; warning below |
| S3 | **Group overlap.** A value of a group column that has rows in more than one part. | `GROUP BY group HAVING COUNT(DISTINCT split) > 1`; share of test rows affected | Declared group: **blocking** if > 0; suspected group: warning "confirm patient_id is a group" |
| S4 | **Time order.** Test (or validation) rows dated before the newest training row. | `MAX(time) FILTER (split='train')` vs test times | Warning; **blocking** when the dataset is marked time-ordered (`timestamp` role + a "time series" flag on the target head, or a `time` split mode recorded on the version) |
| S5 | **Class coverage.** Classes present in test but not in training; classes with < 2 training rows. | `GROUP BY target, split` | Warning (error for a class absent from training) |
| S6 | **Part sizes.** An empty part, under 30 rows, or under 1 row per class in validation/test. | counts | Warning |
| S7 | **Shift between parts.** PSI per feature, train vs test, using the `driftDetection` transform's PSI. A large shift on a random split hints that the split is not random (sorted data split sequentially). | binned counts in SQL, PSI in TS | Info if PSI > 0.1; warning if > 0.25 |

**Target leakage**

| Id | Check | How | Severity |
|---|---|---|---|
| T1 | **One feature predicts the target.** Binary target: rank AUC of each numeric feature (and of each categorical feature's target-rate encoding fitted on training rows). Multi-class: the existing stump accuracy. Regression: the existing \|r\|. **Measured on training rows, confirmed on test rows,** so a feature that is only "perfect" by memorisation is not flagged. | `leakage.ts` extended: AUC by `RANK()` window; per feature, capped at 200 features (sampled to 200k rows) | **Blocking** when AUC ≥ 0.99 / accuracy ≥ 0.99 / \|r\| ≥ 0.99 on both; warning at the existing 0.95 / 0.97 thresholds |
| T2 | **ID or order predicts the target.** Deepchecks' "Index Leakage": row position, and any `id`-role column, scored as in T1. | as T1, on `row_number()` and id columns | Warning (blocking when the split is sequential or by time) |
| T3 | **Target copy.** A feature that maps one-to-one onto the target (a relabelling, a one-hot column of it, the target under another name). | `COUNT(DISTINCT (f, target))` vs `COUNT(DISTINCT f)`, `COUNT(DISTINCT target)` | Blocking |
| T4 | **Looks like an outcome.** A feature whose name shares the target's stem or is an outcome word (`*_date`, `*_amount`, `refund`, `cancel*`, `closed*` next to a target such as `churn` or `fraud`) **and** scores above the T1 warning threshold. | name rules + T1 score | Warning, with "Is this known before the prediction is made?" |

**Labels**

| Id | Check | How | Severity |
|---|---|---|---|
| L1 | **Conflicting duplicates.** Rows with identical features and different labels. | S1's hash grouped by target | Warning; share of rows affected |
| L2 | **Neighbours disagree.** Rows whose k = 10 nearest neighbours (standardised numeric and one-hot features; at most 50,000 rows, sampled per class) mostly carry another label. Ranked; the top 1 % are shown. | worker; brute force under 20,000 rows, random-projection LSH above | Info: "suspects to review, not errors" |
| L3 | **Imbalance.** The rarest class under 5 % of training rows. | counts | Info, with the existing imbalance transforms as the fix |
| L4 | **Missing targets.** | counts | Warning |

**Quality.** The profile's issues for the version (`qualityIssues.ts`): outliers, constant, mixed type, duplicate rows within a part, empty columns. Reused from the cached profile when present, computed otherwise. Severity: info or warning, as today.

### 4.3 The score

The score is 0–100 with four subscores (Split, Leakage, Labels, Quality). The formula is shown in the report:
- Start at 100. Each finding subtracts points by severity and size: blocking 30–50, warning 5–15, info 0–2. The points scale with the share of rows affected and are capped per category.
- **Any blocking finding caps the score at 49**, and the headline reads "Results from this split can't be trusted yet", followed by the reason.
- The score is *about this version with this split and these roles*. Changing the split or a role changes it. The report says what it was computed with, and "simulated split" when the split is the Builder's own.

| Band | Headline |
|---|---|
| 90–100 | "No problems found that would make results unreliable." |
| 70–89 | "Usable; some things to look at." |
| 50–69 | "Results may be optimistic; see the warnings." |
| 0–49 | "Results from this split can't be trusted yet." |

The point values are placeholders until Phase 5 calibrates them on planted-issue fixtures and two or three public datasets with known leaks. Calibration decides the weights. It is not done by feel.

### 4.4 Findings and fixes

```ts
export interface IntegrityFinding {
  id: string;                       // check id + subject, stable across rescans
  check: "S1" | "S2" | … | "L4" | `Q:${QualityIssue["kind"]}`;
  category: "split" | "leakage" | "labels" | "quality";
  severity: "blocking" | "warning" | "info";
  title: string;                    // "312 test rows are also in training"
  why: string;                      // one sentence: why it matters
  measure: { affectedRows: number; share: number; score?: number };
  evidence: { rowIds?: number[]; pairs?: [number, number][]; columns?: string[]; sampleLimit: number };
  fixes: IntegrityFix[];
  points: number;                   // what it cost the score
}

export type IntegrityFix =
  | { kind: "transform"; label: string; steps: StepSpec[] }               // quickFix-style Transform steps → a new version
  | { kind: "resplit"; label: string; config: Partial<RowSplitConfig> }   // opens RowSplitPanel prefilled
  | { kind: "role"; label: string; column: string; role: MLRole }         // Schema role change
  | { kind: "review"; label: string };                                    // open the rows; nothing automatic
```

| Finding | Fixes |
|---|---|
| S1/S2 duplicates across parts | Remove the test/validation copies (Transform step on a new version) · Re-split **grouped by the duplicate key**, so copies stay together (`rowSplit` grouped mode with a computed key column) |
| S3 group overlap | Re-split grouped by *column* · (suspected) Mark *column* as a group |
| S4 time order | Re-split by time on *column* |
| S5/S6 classes and sizes | Re-split stratified · review |
| T1/T3/T4 leaky feature | Mark *column* as ignore (role) · review |
| T2 order/ID | Re-split random or stratified (when sequential) · mark id |
| L1/L2 labels | Review (opens the rows sorted by suspicion). **Never** relabel or remove automatically. |
| Quality | the existing quick fixes |

Applying a fix never changes the scanned version. It makes a new version through the existing Transform path, or changes roles or the split, and the scan reruns for what was changed.

### 4.5 Where it runs and shows

| Place | What happens |
|---|---|
| **Data Hub, dataset version** | A **Health** tab beside Profile: score, subscores, findings grouped by category, evidence → grid filtered to those rows, fix buttons. A pill on the version in `VersionsPanel` ("Integrity 46"). The **cheap scan** (S1, S3–S6, T1–T3, L1, L3–L4, Quality) runs automatically when a version with a target is opened or created, as a background job (`lib/jobs`, new `integrity` handler beside `profile`). The **deep scan** (S2, S7, L2) starts on request, or automatically for versions under 100,000 rows (D2). |
| **Model Builder** | The dataset picker shows the pill. The **Train dialog** (`dialogs.tsx`) lists blocking findings: "312 of your validation rows are also in training: results will look better than they are". It offers [Fix in Data Hub] and [Train anyway], and records the decision in the run's capsule (M4). Training is never blocked (D1). |
| **Pipelines** | A **Check data integrity** step: input a dataset version (+ split); output a `validationReport` with the findings. "Stop the run on blocking findings" is on by default. It sits before training steps, and pipeline templates gain it. |
| **Research** | Binding complete data for a full run shows the bound data's integrity. Blocking findings are listed in the run's `checks` (`passed: false`) and in `REPRODUCTION.md`. |
| **Fine-Tune** | With a split column (`splitColumn`), S1/S2 for the text column before a kernel run (duplicate texts across train/val are common in scraped datasets). |
| **M4 capsule / Methods** | `data.integrity: { score, revision, blocking: [...], hash }`. Methods gains a sentence when the scan ran: "An automated integrity check (DLWAY v1) found no exact or near-duplicate rows between training and test data and no single feature predictive of the label (AUC < 0.95)." The sentence is written only from what was actually checked. |

### 4.6 Performance and limits

- Everything that can be is one SQL pass over DuckDB views. Row hashing uses DuckDB's `hash()` over the feature tuple, with a 128-bit hash (`md5` pair) used to confirm.
- **Size caps** (constants, stated in the report when hit): T1 on at most 200 features and 200,000 sampled rows; L2 on 50,000 rows; S2 text on 200,000 texts (MinHash), confirmed by TF-IDF only for candidates; S2 images on 100,000 files. dHash costs one decode per image, cached by blob hash in IndexedDB, so a rescan is free.
- **Memory:** DuckDB-WASM's limits (4 GB, single-threaded) apply. Over a cap, a check runs on a stratified sample and says so ("checked on 200,000 of 3.1 M rows").
- **Time budget** for the cheap scan: under 5 s for 1 M rows × 50 columns on the reference laptop, measured in Phase 5.

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Context and storage (≈ 3 days)

1. `context.ts`: target, features, split (column or simulated), groups (declared and suspected), time, modality. The Builder's feature rule is extracted into a shared function so both use one implementation.
2. The `split` ML role (D3): `mlSchema.ts` gains `split`; a column named `split` (values train/val/test) is guessed as split, not group; the Builder, Deployment and Fine-Tune read the role first and the name second.
3. Report schema (`types.ts`), IndexedDB store `integrity` (schema bump in `lib/idb/schema.ts`), `SCAN_REVISION`, cache keyed as §4.1.
4. Job handler `integrity` (cheap and deep modes), progress reporting.

*Done when:* a version's scan context is computed for a table with a split column, one without (simulated), and an image manifest; a cached empty report round-trips.

### Phase 1 — The cheap checks (≈ 1.5 weeks)

1. S1, S3, S4, S5, S6 in SQL, with JS fallbacks for small in-memory tables.
2. T1 (AUC added; train-measured, test-confirmed), T2, T3, T4; `leakage.ts` extended, its SQL and JS kept in step.
3. L1, L3, L4; Quality issues folded from the profile cache.
4. Score (§4.3) and findings with evidence.
5. Tests on **planted fixtures** (§6), against the JS path always and against real DuckDB when `DLWAY_LIVE_DUCKDB` is set.

*Done when:* every planted issue in the fixture suite is found with the right severity, and the clean fixture scores ≥ 95.

### Phase 2 — Health tab and fixes (≈ 1 week)

1. `components/studio/datahub/HealthView.tsx`: score, subscores, findings, evidence-to-grid, fixes; `VersionsPanel` pill.
2. Fixes: Transform steps (reusing `quickFix.ts`'s step seeding), re-split prefill (`RowSplitPanel`), role changes (`SchemaEditor`'s store).
3. Auto-run on open/create for versions with a target; rescan when roles or the split change.

*Done when:* the demo dataset (§11) shows its findings, and each fix removes its finding on the new version.

### Phase 3 — The deep checks (≈ 1 week)

1. S2 tabular normalisation (SQL); text MinHash + LSH + TF-IDF confirm (worker); image `media_ref` exact + dHash (worker, `createImageBitmap`/`OffscreenCanvas`, cache by blob hash).
2. S7 PSI per feature.
3. L2 neighbour disagreement (worker).
4. Size caps and sampling notes.

*Done when:* planted near duplicates are found at the default thresholds with < 1 % false positives on the clean fixtures.

### Phase 4 — In the flow (≈ 4–5 days)

1. Builder: picker pill; Train-dialog findings with [Fix in Data Hub] / [Train anyway]; the decision recorded in the run (M4 capsule field, or run metadata before M4).
2. Pipelines: "Check data integrity" step (adapter, config schema, `validationReport`, stop on blocking); added to the training templates.
3. Research: bound-data integrity in `checks` and `REPRODUCTION.md`.
4. Fine-Tune: text duplicates across train/val before a kernel run.
5. M4: `data.integrity` and the Methods sentence.

### Phase 5 — Validation and calibration (≈ 3–4 days)

1. **Planted-issue benchmark:** for each check, recall and false-positive rate on generated datasets across sizes (1k / 100k / 1M rows).
2. **Reference comparison** (Python-gated): run Deepchecks' Train Test Samples Mix, Date Train Test Leakage Duplicates/Overlap, Index Leakage and Feature Label Correlation, and Cleanlab's `find_label_issues` on the same fixtures. Report agreement in this plan. Disagreements are investigated, not hidden.
3. Two or three public datasets with known leaks (chosen in Phase 5 from well-documented cases), scanned as a demonstration.
4. Set the score weights and near-duplicate thresholds from the measurements (D4, D5).
5. Docs page "Is my split trustworthy?" and a tutorial.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| Fixtures | Generated tables with known issues: N test rows copied from training (exact; with jitter for S2), a patient id split across parts, a time column with test rows before training, a feature equal to the target plus noise (AUC 0.995), the target encoded as a one-hot column, sorted-by-class data split sequentially, 2 % flipped labels, a class only in test. Plus a clean twin of each. | `__tests__/dataHub/integrity/fixtures.ts` |
| Checks | Each check: found on its fixture, not found on the clean twin, severity correct, evidence rows exactly the planted ones | `__tests__/dataHub/integrity/checks.test.ts` |
| SQL vs JS | Identical findings from both paths on small fixtures | `checks.parity.test.ts` |
| Live DuckDB | The SQL on DuckDB-WASM's Node runtime (`DLWAY_LIVE_DUCKDB=wasm`) | `__tests__/live/integrity.test.ts` |
| Score | Bands; blocking cap; points sum; stability across rescans | `score.test.ts` |
| Fixes | Each fix's new version scans clean for its finding | `fixes.test.ts` |
| Images and text | dHash on generated images (resized, recompressed, flipped); MinHash/TF-IDF on paraphrase sets | `nearDuplicates.test.ts` |
| Reference | Deepchecks/Cleanlab agreement (Python-gated, `DLWAY_PYTHON`) | `reference.test.ts` |
| UI | Health tab flows; Train dialog findings; CDP smoke `scripts/integrity-ui-smoke.mjs` | `__tests__/components/…`, `scripts/` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| False alarms (legitimate duplicates such as many identical rows in categorical data; a genuinely strong feature) | Medium | Medium: people learn to ignore it | Thresholds calibrated in Phase 5. T1 needs train *and* test confirmation. "Train anyway" is always available. Findings can be dismissed per version, with a reason that is recorded. |
| Missed leakage that isn't in the data (a feature computed from the future, invisible without timestamps per feature) | High | Medium | The report says what it checked and what it can't ("whether a column is known at prediction time can't be checked from the data alone"). T4 asks the question. |
| Large datasets are slow in the browser | Medium | Medium | Cheap/deep split; sampling with stated coverage; cached by version; background job. |
| Simulated split differs from the Builder's real one | Low | High | The split function is shared with the Builder (M3/M4 Phase 0) and tested to give the same assignment. |
| Scores read as a grade of the person's work | Medium | Low | Headlines describe the data's fitness for evaluation, not quality in general. Every point is explained. |
| Label suspects mistaken for errors | Medium | Medium | Info severity, "suspects to review" wording, no automatic action. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Block training on blocking findings? | **No:** a strong warning with "Train anyway", recorded in the run. Unlike M1's unbuildable layers, the model *can* train; only the evaluation is unreliable. Pipelines stop by default, because nobody is there to read a warning. **Decided 1 Nov 2026: as recommended.** |
| D2 | When scans run | **Cheap scan automatically** when a version with a target is opened or created. **Deep scan** automatically under 100,000 rows, on request above. **Decided 1 Nov 2026: as recommended.** |
| D3 | Add a `split` ML role, and stop guessing `split`-named columns as `group` | **Yes.** **Decided 1 Nov 2026: as recommended.** |
| D4 | Score shape | **One number plus four subscores; any blocking finding caps at 49**; weights set by Phase 5 calibration. **Decided 1 Nov 2026: as recommended.** |
| D5 | Near-duplicate defaults | Text cosine ≥ 0.95, image dHash ≤ 4 of 64 bits, numbers equal to 6 significant digits; **replaced by Phase 5's measured values**. **Decided 1 Nov 2026: as recommended.** |
| D6 | Label suspects | **Flags only**, never automatic relabelling or removal. **Decided 1 Nov 2026: as recommended.** |
| D7 | Deepchecks/Cleanlab on a kernel as an optional deep check | **v2.** Used in v1 only to validate DLWAY's own checks (Phase 5). **Decided 1 Nov 2026: as recommended.** |
| D8 | Dismissing a finding | **Per version, with a reason**, shown struck-through in the report and recorded in the capsule. **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- Model-based label-error detection (confident learning, data valuation on a trained model): M13/M21. The existing `data-valuation` transform stays a separate tool.
- Detecting features unknown at prediction time without per-feature timestamps (T4 only asks).
- Fairness and bias auditing (`lib/ml/evaluation.ts` has a fairness report; it is a different question).
- PII scanning (governance has it; report M15).
- Automatic repair beyond the fixes listed.
- Database-backed (live query) datasets larger than the caps: scanned on a sample, not in full.

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Context + storage | 3 days |
| 1 Cheap checks | 1.5 weeks |
| 2 Health tab + fixes | 1 week |
| 3 Deep checks | 1 week |
| 4 In the flow | 4–5 days |
| 5 Validation | 3–4 days |
| **Total** | **≈ 5 weeks; about 2.5–3 weeks with two people** (Phases 2 and 3 are independent after Phase 1) |

This is in line with the report's "M". The demo needs Phases 0–2 and the Builder part of Phase 4: about 3 weeks for one person.

---

## 11. Demo and claims

**Demo (report §7.2 step 5):**
1. Import a churn table with a `split` column, where 312 validation rows were copied from training (the planted demo fixture, shipped as a tutorial dataset).
2. The version gets a pill: **Integrity 41**. Health tab: "312 validation rows are also in training (blocking)". The evidence shows the pairs side by side.
3. Model Builder → Train: the dialog says "Results will look better than they are", with [Fix in Data Hub] and [Train anyway].
4. **Fix:** "Re-split grouped by duplicate key" → new version v3 → **Integrity 93**. Train: validation accuracy drops from 0.97 to 0.86. That drop is the point: the first number was the leak.
5. Second beat: `refund_issued` flagged as predicting `churn` with AUC 0.998 → "Is this known before the prediction is made?" → **Mark as ignore**.

**Safe claims:**
- "Before you train, DLWAY checks your split for train/test duplicates (exact and near), patient or customer overlap, time-order leaks, features that give the answer away, and suspicious labels. It shows the rows and offers a fix, with no setup."
- "Checks inspired by Deepchecks' train-test validation suite and Cleanlab's label issues, built into data preparation and the Train dialog" (report §10.3 wording). "Agreement with Deepchecks on our benchmark: X %" (from Phase 5).

**Not to claim:** "detects all leakage" (§9), or "first leakage detector".

---

## 12. Relation to other modules

- **M4:** integrity goes into the capsule and the Methods paragraph; a Verify's precondition shows the data's integrity.
- **M3/M4 Phase 0:** the shared split function makes the "simulated split" exact.
- **M5:** tracker filter "trained on data with blocking findings"; comparisons warn when two runs used splits of different integrity.
- **M13 (error analysis):** shares evidence-to-grid navigation; label suspects (L2) and model errors can be cross-referenced ("this misclassified row is also a label suspect").
- **M9 (Paper → Baseline):** a paper's dataset bound for a full run is scanned. Duplicates across a published split are worth reporting as a finding about the benchmark itself.
- **M14:** scans work offline on local data. No part of a scan uses the network.

---

## 13. File map

New:

```
lib/dataHub/integrity/
  context.ts            target, features, split (real or simulated), groups, time, modality
  types.ts              IntegrityReport, IntegrityFinding, IntegrityFix
  checks/split.ts       S1, S3–S7 (SQL + JS)
  checks/nearDup.ts     S2 orchestration (tabular SQL; text/images via worker)
  checks/leakage.ts     T1–T4 (extends ../schema/leakage.ts)
  checks/labels.ts      L1–L4
  score.ts              points, bands, caps
  fixes.ts              finding → Transform steps / re-split config / role change
  store.ts              IndexedDB `integrity` cache
lib/dataHub/workers/integrity.worker.ts   MinHash/LSH, TF-IDF confirm, dHash, k-NN
lib/jobs/handlers/integrity.ts
lib/pipelines/adapters/checkIntegrityAdapter.ts
components/studio/datahub/HealthView.tsx, IntegrityPill.tsx
__tests__/dataHub/integrity/*.test.ts, __tests__/live/integrity.test.ts
scripts/integrity-ui-smoke.mjs
```

Changed:

```
lib/dataHub/schema/mlSchema.ts            `split` role; split-named columns guessed as split
lib/dataHub/schema/leakage.ts             AUC; train-measured/test-confirmed
lib/idb/schema.ts                         `integrity` store
components/studio/datahub/VersionsPanel.tsx, DataHub.tsx   pill; Health tab
components/studio/builder/datasetHints.ts, tfCodeGenerator.ts   shared feature rule; split role first
components/studio/builder/dialogs.tsx, DatasetMenu.tsx      Train-dialog findings; pill
lib/deploy/heldOut/gather.ts, lib/fineTune/*               split role first
lib/research/execution/*                                    bound-data integrity → checks
lib/repro/capsule/*                                         data.integrity (M4)
```

---

## 14. Implementation status (24 November 2026)

Built in the working tree, not committed, not seen in a browser. Tests: `__tests__/dataHub/integrity/` (44), which plant one problem at a time in a seeded table and hold each check to finding it, only it, with the right severity and the planted rows as evidence.

**Built (the JavaScript path of the design).** `lib/dataHub/integrity/`: `types.ts`, `context.ts` (the target, the task, the features, the split read from a column or **simulated with the Builder's own split function and seed**, groups declared and suspected, time, id-like columns left out of the keys that decide whether rows are copies), `checks/split.ts` (S1, S3, S4, S5, S6, S7), `checks/leakage.ts` (T1 by AUC, stump accuracy or correlation, measured on training rows and confirmed on held-out rows, with a margin over the majority class; T2, T3, T4), `checks/labels.ts` (L1, L2 by brute-force neighbours on a sample, L3, L4, Q1, Q2), `checks/near.ts` (S2: tabular normalisation, and texts by MinHash on words confirmed by the cosine of word counts), `score.ts` (§4.3's formula), `scan.ts`, `builder.ts` (the Builder's target and roles in, a summary for the run's record out). `components/studio/builder/useIntegrity.ts` runs it a moment after the table changes; the check before training (`PreTrainDialog`) lists the blocking findings, offers **Fix it in the Data Hub**, and goes on when the person does. The run's design carries `integrity` (score, blocking ids, whether it went on), so the capsule and the Methods sentence say what was known.

**Deviations from the plan.** (1) JavaScript over rows in memory, not SQL on DuckDB: the plan's SQL path and its parity tests are not built, so the scan is limited to 200,000 rows in the page, and the deep checks to 20,000. (2) Near-duplicate text is confirmed by the cosine of word counts (0.9) rather than 5-word shingles and TF-IDF, because a single changed word in a 24-word text leaves a 0.76 Jaccard overlap on 3-word shingles; the plan's thresholds are untested on real text. (3) The `split` ML role (D3) is not added: a column is recognised as the split by name and values. (4) T4 is a finding of its own with no points, since T1 has counted the same feature.

**Not built** (the Health tab, the pill, the cache and the acting fixes were added on 27 November, see §16). ~~The Data Hub **Health** tab and the score pill on a version; the IndexedDB `integrity` cache and the background job; the fixes that act~~ (the findings carry the fix as data, and nothing applies a Transform, a re-split or a role change from them); the **Check data integrity** pipeline step; the Research and Fine-Tune surfaces; image near-duplicates (dHash); the Python-gated reference comparison with Deepchecks and Cleanlab; the calibration of the points and thresholds on public datasets with known leaks, so those numbers are the plan's placeholders; the tutorial.

## 15. Seen in a browser (26 November 2026)

With a real sign-in the pre-train dialog appeared for a table with 60 planted duplicate rows: "scored 49 of 100 … 23 validation rows are also in training". For a folder-of-pictures dataset it wrongly said "the folder predicts the label on its own, with 100% accuracy" (the table of picture names was scanned as features, but the label is made from the folder and the model reads the pixels). A picture dataset now has no feature columns to scan and its `sample_id` and `media_ref` are ids (`lib/dataHub/integrity/builder.ts`, a test).

## 16. The Health tab (27 November 2026)

- `components/studio/datahub/HealthView.tsx`: a **Health** tab on a dataset version (score, subscores, findings by category, why each matters, the rows behind it, what was not checked). `IntegrityPill.tsx`: the score of the last scan in the version header and beside each version in the Versions list.
- `lib/dataHub/integrity/versionScan.ts`: the input from the version's rows and saved roles, a key of the version, the roles, the split choice and the scanner revision, the cache in the `kv` store (no schema change), and the run in a worker (`scan.worker.ts`). A version up to 50,000 rows is scanned when its tab is opened; the deep checks with it up to 20,000.
- Fixes that act: a role change is applied at once (`fixes.ts`) and the version is scanned again; a re-split opens the Splits screen set to the mode and column (`RowSplitPanel` takes a prefill); removing copies opens Transform with a `deduplicate-rows` step to review; the rest show the rows.
- Not built: the background job queue of §4.5 (the tab runs it itself), the pill in the Model Builder's dataset picker, the pipeline step, the Research and Fine-Tune surfaces, the SQL path, image near-duplicates and the calibration.
- Tests: `__tests__/dataHub/integrity/versionScan.test.ts` (7). Clicked in a browser on 27 November: a table with copied rows showed 48 of 100 and "11 validation rows are also in training", with its fixes offered (the fixes themselves were not pressed).

**The fixes pressed (29 November)**, on a table with 19 test rows copied from training, a column equal to the target and a constant column: the role change, "Look at the rows", "Remove the copies" and "Split again" all did what they say; both removal and re-split gave a new version with no test row in training and the roles kept. Three faults found and fixed: "Split again so copies stay together" opened a grouped split with no way to group copies (the Splits screen now offers **Copies of a row**, and the fix selects it; the near-copy finding no longer offers it, since exact grouping would not keep near copies together); the Schema screen suggested `group` for a `split` column, which the Splits screen then grouped by without showing it, putting every row in Train (the suggestion is now `ignore`, and the screen only takes a default it lists).

## Pipeline step: Check data integrity (29 November 2026)

`data.checkIntegrity` (`lib/pipelines/adapters/checkIntegrityAdapter.ts`) runs the Health tab's scan on the connected version, with the Schema Editor's roles (or a target set on the step). A blocking finding stops the run (default) or finishes it with a warning; the report is a validation report whose lines are the findings, and the scan is kept so the Health tab shows the same one. The data passes through unchanged: its output takes the input's kind, so partitions stay partitions and training can follow (`passThrough` on an adapter that is not a control step). Limit 200,000 rows; the deep checks run on small tables unless set. Not added to the pipeline templates (a blocking step by default would change what they do). Tests: `__tests__/lib/pipelines/checkIntegrity.test.ts`. Not clicked in a browser.

## The rest, built (29 November 2026)

- **Large tables** (`sqlScan.ts`, `largeVersion.ts`): over 200,000 rows, S1, S3, S4, S5 and S6 run in SQL over every row; the other checks on a seeded sample, said in the report; only the rows a finding points at are kept. A parity test on DuckDB-WASM gives the same findings as the in-page path (`__tests__/dataHub/integrity/sqlScan.test.ts`). The pipeline step uses it too. **Deviation:** the plan computed every check in SQL; sampling the rest keeps one implementation of them.
- **Background check** (`background.ts`, job kind `integrity`): a new version or a role change on a dataset with a target queues it (up to 1,000,000 rows). Silent: no notification.
- **Split role** (D3): the Schema Editor has `split`, guessed for a column named split; the integrity check, the Model Builder (read as `split`), Fine-Tune and the Deployment held-out check read it first.
- **Image near-duplicates** (`imageDuplicates.ts`): same stored picture, or a 64-bit dHash within 4 bits, found through five-band buckets; hashes cached by content. Runs with the deep checks on a picture dataset's Health tab. **Deviation:** run in the page, not a worker.
- **Research:** a full run records `integrity` (score, blocking, warnings) and the results stage and `REPRODUCTION.md` show it. **Deviation:** not `checks` entries with `passed: false`, because a completed run's schema requires every check to pass, and a data problem should not fail a run.
- **Fine-Tune:** before a kernel run with a split column, texts in both training and validation are named.
- **Builder:** the version menu shows each version's score.
- Docs updated; tutorial *Find Leakage Before You Train*.
