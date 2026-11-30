# M13 — Automatic error analysis

**Status:** Largely built (26 November 2026; see the last section). The rest of this document is the plan as written.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M13 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- "Shows top confusion pairs, hardest samples, per-class metrics, calibration and failure clusters (k-means on penultimate embeddings), all clickable back to rows."
- Competitors: Dataiku has error analysis for visual ML; FiftyOne does it for computer vision. Neither is integrated with a deep-learning canvas.
- Priority P1, effort M, differentiation Medium, risk Low. Framing: "zero-setup".

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Design](#3-design) · [Phases](#4-phases) · [Testing](#5-testing) · [Risks](#6-risks) · [Decisions](#7-decisions-needed) · [Out of scope](#8-out-of-scope) · [Effort](#9-effort) · [Demo and claims](#10-demo-and-claims) · [Relation to other modules](#11-relation-to-other-modules) · [Files](#12-file-map)

---

## 1. Summary

**The analysis functions mostly exist; the analysis doesn't.**
- **Evaluation records** keep per-class precision/recall/F1, the confusion matrix, ROC-AUC and PR-AUC per class, log loss and the curves ([metrics.ts](../../lib/ml/metrics.ts), [scoreMetrics.ts](../../lib/ml/scoreMetrics.ts)). The Compare dialog shows a metric table and two charts; pipeline run details show a confusion matrix.
- **`lib/ml/evaluation.ts`** has calibration curves with expected calibration error, the Brier score, lift and gains tables, the KS statistic, a cost-aware decision threshold, Cohen's kappa, Matthews' coefficient, per-class specificity and a fairness report. They are tested against scikit-learn in the parity suite, **but no screen uses them**: the only import is a type in `modelCard.ts`.
- **Clustering** (`lib/ml/clustering.ts`: seeded k-means, silhouette and others) and **projections** (`lib/ml/projection.ts`: LDA, MDS, t-SNE, UMAP) exist, used by PrepFlow's analysis transforms and Dashboard scatter charts.
- **The README promises more than exists.** It says training comes with "prediction-error views" (README line 90), but no view lists the rows a model got wrong. **Evaluations don't keep per-row predictions**, so no such view *can* exist yet.

**The plan.** Per-row predictions are kept for every evaluation; that is M5 §4.7, shared, and built here if M5 hasn't landed. On top of them, an **Errors** view per evaluated model. It is computed automatically after each evaluation, and every number opens the rows behind it:

| Section | What |
|---|---|
| **Overview** | headline metrics and the per-class table (worst classes first), with specificity, kappa and MCC from `evaluation.ts` |
| **Confusion** | interactive matrix (raw / by row / by column) and the **top confusion pairs** ("Shirt → T-shirt: 212, 21 % of Shirt") |
| **Hardest rows** | confident mistakes (wrong with high confidence), uncertain rights (lowest margin), highest-loss rows. For regression: largest residuals, absolute and relative. Shown with their values, image thumbnail or text, and an M8 **label-suspect** badge when M8 flagged the row. |
| **Calibration** | reliability diagram, ECE and Brier score. For binary models, a **threshold explorer** (`bestThreshold`, `confusionAt`, with costs). |
| **Failure slices** (tabular) | subgroups where the error rate is much higher than overall (one- and two-feature slices), with intervals and multiple-comparison control: "rows with `tenure < 6` and `contract = monthly`: 41 % error vs 12 % overall (n = 380)" |
| **Failure clusters** | k-means on **penultimate-layer embeddings** (the report's method; k chosen by silhouette), shown on a UMAP map coloured right/wrong, clusters ranked by error rate, with example rows and what sets each cluster apart. Classical models use their standardised input features. |
| **Regression extras** | residual vs prediction and vs each feature, error by target range, a heteroscedasticity check (`lib/stats/heteroscedasticity.ts`) |
| **Disagreements** (two models) | rows where model A is right and B wrong, and the reverse, from both models' per-row predictions (M5's discordant pairs, made visible) |

**Every count is a link:** to the Data Hub grid filtered to those rows, to "Save as a dataset" (for relabelling or targeted data collection), to "Why?" (M22's local explanation of one row), and to a Dashboard page.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Evaluation records | Per model × partition: rows scored/excluded, `ClassificationMetrics` (per-class rows, averages, confusion) or `RegressionMetrics`, `ScoreSummary` (ROC/PR AUC per class, log loss, curves). **No per-row predictions.** | `lib/ml/runEvaluation.ts:70-110`; `metrics.ts:6-101`; `scoreMetrics.ts:13-27` |
| Where they show | Compare models (metrics table, best marked; precision/recall/F1 and train-vs-validation ROC-AUC charts; overfitting verdict); pipeline run details (confusion matrix, hidden above a class count) | `CompareModelsDialog.tsx`; `pipelines/editor/RunDetails.tsx:438-470` |
| Unused analysis functions | `calibrationCurve` (+ ECE), `brierScore`, `liftTable`, `ksStatistic`, `bestThreshold` (criteria and costs), `confusionAt`, `cohenKappa`, `matthews`, `specificityPerClass`, `mape`, `fairnessReport` | `lib/ml/evaluation.ts:6-226`; importers: only `modelCard.ts` (type) |
| Clustering | k-means (k-means++, restarts, seeded), hierarchical, DBSCAN, Gaussian mixture; silhouette, Davies–Bouldin, Calinski–Harabasz | `lib/ml/clustering.ts:1-10` |
| Projections | LDA, MDS, t-SNE, UMAP; new rows placed from nearest training rows | `lib/ml/projection.ts:1-10` |
| Regression diagnostics | residuals, Breusch–Pagan, White test | `lib/stats/heteroscedasticity.ts:20-55` |
| Proportions and corrections | Wilson interval, two-proportion z-test, Holm/BH correction | `lib/stats/nonparametric.ts:294-321` |
| Saved partitions | classical runs keep train/val/test row indices by hash | `lib/ml/runPartitions.ts` |
| Batch predictions | a pipeline step writes a `predictionDataset` | `adapters/batchPredictAdapter.ts:302` |
| Explanations | SHAP (tree, kernel, expected gradients), LIME, permutation, partial dependence, one-row explanations; Explain view with a local panel | `lib/ml/explain/*`; `components/studio/ml/explain/LocalPanel.tsx` |
| Penultimate activations | none today; M10's probe builds a multi-output view of the model in the worker | M10 plan §4.1 |
| Research | its own Results: confusion counts, figures including regression residuals, for Research runs only | `ResultsStage.tsx` |

---

## 3. Design

### 3.1 Per-row predictions (shared with M5)

This is M5 §4.7, unchanged. Every evaluation writes a compact predictions blob for its partition: row key, actual, predicted, class scores (float16) or the predicted value, capped at 200,000 rows with a stratified sample above. It is referenced from the `evaluationRun` record (`predictionsHash`, `predictionRows`, `rowKey`). Whichever of M5 and M13 is built first builds it.

**Joining back to rows:** the row key is the dataset's id column when it has one, otherwise the row's position in the dataset version the evaluation read. An evaluation records that version, so positions are stable. Features, images and texts are read through the Data Hub engine by key when a section needs them. Nothing is copied.

### 3.2 The analysis

`lib/ml/errors/` holds pure functions over (predictions, task, classes, optional features and embeddings). They are computed in a worker and cached per evaluation (`errorAnalysisHash` on the record):

**Overview and per-class:**
- `classificationMetrics` rows plus `specificityPerClass`, `cohenKappa`, `matthews`, sorted worst-first by F1.
- Support shown beside every number, with a Wilson interval on per-class recall.
- A class with fewer than 20 test rows is marked "few rows: wide interval".

**Confusion pairs:**
- Off-diagonal cells sorted by count, and by share of the actual class.
- **Symmetric pairs** are grouped ("Shirt ↔ T-shirt: 212 + 97"), since they usually mean one confusable boundary.

**Hardest rows:**

| List | Ranking |
|---|---|
| Confident mistakes | wrong, by the predicted class's probability, descending |
| Uncertain rights | right, by margin (top − second probability), ascending |
| Highest loss | per-row cross-entropy (or squared error), descending |
| Regression | \|residual\| and \|residual\| / \|actual\| (when actual ≠ 0), descending |

Top 50 per list, each row shown with its values (tabular), thumbnail (`media_ref`) or text, its true and predicted label, and its scores. An **M8 label suspect** (L2 or L1) gets a badge, since a confident mistake that is also a label suspect is more likely a wrong label than a wrong model.

**Calibration:**
- Binary: `calibrationCurve` on the positive class.
- Multi-class: top-label calibration (confidence vs accuracy), with per-class curves on request.
- ECE, Brier and log loss.
- **Threshold explorer** (binary only): a slider over thresholds showing precision, recall, F1 and the confusion counts (`confusionAt`); `bestThreshold` for F1, Youden or a cost ratio the person enters.
- "Use this threshold" records it on the model for Deployment's signature (where Deployment supports a threshold; otherwise noted as advice).

**Failure slices** (tabular and text-with-metadata; deterministic):

| Step | Detail |
|---|---|
| Candidates | each categorical feature value (top 50 values); each numeric feature in quantile bins (5); and pairs of the 15 most error-associated single slices |
| Measure | error rate in the slice (or mean \|residual\| for regression), support |
| Keep | support ≥ max(30, 1 % of rows); error rate above overall with a two-proportion z-test (`proportionZTest`), **Holm-adjusted** across all candidates tested (`adjustPValues`), p < 0.05 |
| Rank | by lift × √support |
| Dedupe | a two-feature slice is kept only if it beats both of its single-feature parents |

**Output:** "tenure < 6 and contract = monthly: 41 % error (95 % CI 36–46 %) vs 12 % overall; 380 rows". Each slice has a **Why?** that runs M22's permutation importance on the slice's rows when available.

**Failure clusters:**
- **Embeddings:**
  - **Neural:** the activations of the last layer before the output head, on the evaluated rows. The worker builds the same multi-output view M10's probe uses (shared code), up to 20,000 rows (stratified sample above).
  - **Classical:** standardised input features.
  - **Hugging Face heads:** the encoder's vectors already computed for the head.
- **Clustering:** standardise; `kmeans` for k = 2…10, picking k by best silhouette (ties → smaller k), seeded with the run seed (M4).
- **Ranking:** clusters by error rate with Wilson intervals. Each cluster summary has:
  - its error rate and size;
  - its class mix vs overall;
  - for tabular data, the three features that most distinguish it from the rest (standardised mean difference);
  - six example rows (thumbnails for images);
  - its most common confusion pair.
- **Map:** UMAP (`projection.ts`) to 2-D for display only (clusters come from k-means on the full embedding, not the map), coloured right/wrong, and by cluster on a toggle. **Lasso selection** opens the rows.

**Regression extras:** residual vs predicted and vs each feature (top 6 by association); error by decile of the actual value; Breusch–Pagan on residuals with a plain reading ("the errors grow with the predicted value").

**Disagreements** (two models evaluated on the same rows; the M5 precondition): a 2 × 2 table (both right / A only / B only / both wrong), the rows in each cell, and the confusion pairs where they differ.

### 3.3 Where it shows

| Place | What |
|---|---|
| **Model Builder, new "Errors" dock tab** (beside Compare, Explain, Tune) | the analysis for the selected model and partition (test, else validation), like `ExplainView` |
| **Runs tab / Experiments (M5)** | "Errors" link per evaluated run; disagreements when two are selected |
| **Pipelines** | run details' evaluation section gains "Open error analysis" |
| **Research** | Results gains the same for a run's held-out predictions (Research runs already keep predictions, so no blob is needed) |
| **Deployment** | the threshold chosen in the explorer is offered to the signature |
| **Navigation from any count** | the Data Hub grid filtered to those rows (the same evidence-to-grid mechanism as M8) · **Save as a dataset** (a new dataset version of just those rows, with columns `predicted`, `confidence`, `correct`) · **Why?** (M22 local explanation) · **Add to Dashboard** (a page with the confusion pairs, slices and calibration as ordinary widgets) |

**Automatic:**
- The **light analysis** (overview, confusion pairs, hardest rows, calibration, slices for up to 200,000 rows) runs as a background job after every evaluation. A badge on the run ("2 failure slices found") says there is something to see.
- **Clusters** run automatically under 20,000 rows, otherwise on request.

### 3.4 Wording rules

- Every rate comes with its support and interval. Nothing is called a "failure slice" without passing the corrected test.
- Slices describe *where* the model errs, not *why*. "Why?" links to explanations, which are themselves estimates.
- Group-role or governance-sensitive columns (`lib/governance`) appear in slices only when the project's policy allows it. They are labelled "error rate differs for …", never as a bias verdict. The fairness report (`fairnessReport`) is shown for a chosen group column on request.

---

## 4. Phases

Estimates are for one person. The two-person schedule is in §9.

### Phase 0 — Per-row predictions and row access (≈ 3 days; shared with M5)

1. Predictions blob in every evaluation path (if M5 hasn't built it).
2. Join by row key through the Data Hub engine; evidence-to-grid navigation (shared with M8).
3. README line 90 corrected to what exists until this module lands, then restored (D8).

### Phase 1 — Overview, confusion, hardest rows, calibration (≈ 1 week)

Pure functions with tests; the Errors tab; hardest-row cards (values, thumbnails, text); calibration and threshold explorer; background job and run badge.

*Done when:* on the Fashion-MNIST-style fixture, the top confusion pair, the 50 confident mistakes and the reliability diagram match a reference computed in Python (scikit-learn, Python-gated).

### Phase 2 — Failure slices (≈ 1 week)

Candidate generation, tests, Holm, ranking, dedupe; regression version on \|residual\|; "Why?" link.

*Done when:* on a planted fixture (an error rate tripled for `region = north and age < 25`), that slice ranks first, and on a clean fixture no slice passes in ≥ 95 % of 100 seeded repetitions (calibration test).

### Phase 3 — Failure clusters (≈ 1 week)

Penultimate embeddings in the worker (shared with M10), k-means with silhouette-chosen k, cluster summaries, UMAP map, lasso.

*Done when:* on a fixture where one image subtype (e.g. inverted images) is systematically misclassified, it forms the cluster with the highest error rate.

### Phase 4 — Integration (≈ 4 days)

Runs/Experiments/pipelines/Research entries; Save as dataset; Dashboard page; Deployment threshold; disagreements view; M8 badges; M22 links.

### Phase 5 — Docs and demo (≈ 2 days)

Docs page "Finding where a model fails"; tutorial; README line restored with a link.

---

## 5. Testing

| Level | What | Where |
|---|---|---|
| Functions | per-class with intervals; confusion pairs and symmetric grouping; hardest lists; calibration; threshold explorer; regression extras: each against hand-built cases | `__tests__/ml/errors/*.test.ts` |
| Reference | per-row log loss, calibration bins, ECE, Brier, top confusions vs scikit-learn on fixtures (Python-gated, the existing `generateScoreMetrics.py` pattern) | `__tests__/ml/errors/reference.test.ts` |
| Slices | planted slice found and ranked first; null calibration (≤ 5 % false slices); dedupe rule; support floor | `__tests__/ml/errors/slices.test.ts` |
| Clusters | planted failure subtype recovered; deterministic with seed; sampling note above the cap | `__tests__/ml/errors/clusters.test.ts` |
| Join and navigation | row keys resolve to the right rows by id and by position; grid filter shows exactly the rows | `__tests__/ml/errors/rows.test.ts` |
| UI | Errors tab flows; CDP smoke on a demo project | `scripts/errors-ui-smoke.mjs` |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Spurious slices from testing many candidates | Medium | High | Holm correction; support floor; null-calibration test; intervals shown. |
| Penultimate embeddings unavailable for some models (Hub models, odd heads) | Medium | Low | Fallback to input features or encoder vectors; the view says which. |
| Large held-out sets slow the analysis | Medium | Low | Background job; caps with stated sampling; cached per evaluation. |
| Sensitive attributes appear in slices | Medium | High | Governance policy decides; neutral wording; opt-in fairness report. |
| Thumbnails of many images strain memory | Low | Low | Lazy loading, 50 per list. |

---

## 7. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Per-row predictions | **Shared with M5 §4.7**; built here if M5 hasn't landed. **Decided 1 Nov 2026: as recommended.** |
| D2 | When it runs | **Light analysis automatically after every evaluation; clusters automatically under 20,000 rows**, on request above. **Decided 1 Nov 2026: as recommended.** |
| D3 | Slice finding v1 | **One- and two-feature slices; support ≥ max(30, 1 %); Holm-adjusted p < 0.05; ranked by lift × √support**; parents-beaten dedupe. **Decided 1 Nov 2026: as recommended.** |
| D4 | Clusters | **k-means on penultimate embeddings, k = 2…10 by silhouette**, seeded; UMAP only for display. Classical: standardised features. **Decided 1 Nov 2026: as recommended.** |
| D5 | Multi-class calibration | **Top-label reliability**, per-class on request. **Decided 1 Nov 2026: as recommended.** |
| D6 | Sensitive and group columns | **Only when policy allows; neutral wording; fairness report opt-in.** **Decided 1 Nov 2026: as recommended.** |
| D7 | Disagreements between two models in v1 | **Yes.** It is cheap once both have per-row predictions. **Decided 1 Nov 2026: as recommended.** |
| D8 | README "prediction-error views" | **Corrected in Phase 0, restored with a link when Phase 1 ships.** **Decided 1 Nov 2026: as recommended.** |

---

## 8. Out of scope

- Relabelling tools and the data-centric loop (report M21). "Save as a dataset" is the hand-off.
- Model-based label-error detection (confident learning): M21. M8's model-free suspects are shown here.
- Object detection and segmentation error analysis (not trained in DLWAY).
- Embedding exploration beyond errors (report M20 "Embedding Lab").
- Automatic remedies (re-weighting, augmentation for a slice).

---

## 9. Effort

| Phase | One person |
|---|---|
| 0 Predictions and rows | 3 days (0 if M5 built §4.7) |
| 1 Overview, confusion, hardest, calibration | 1 week |
| 2 Slices | 1 week |
| 3 Clusters | 1 week |
| 4 Integration | 4 days |
| 5 Docs | 2 days |
| **Total** | **≈ 4.5 weeks; about 2.5 weeks with two people** |

The report's "M" holds. Phase 1 alone delivers most of what a student uses daily (about 1.5 weeks with Phase 0). Slices and clusters are what set it apart.

---

## 10. Demo and claims

**Demo:**
1. Train the Simple CNN on a Fashion-MNIST-style dataset and evaluate. A badge appears: "Errors: 1 failure cluster, 2 confusion pairs worth a look".
2. **Errors** tab:
   - **Confusion pairs** lead with "Shirt ↔ T-shirt: 212 + 97".
   - **Hardest rows** shows six confident mistakes with thumbnails, two badged "label suspect" (M8).
   - **Calibration:** ECE 0.06; the model is over-confident above 0.9.
3. **Clusters:** cluster 3 (dark, low-contrast images) has 38 % error vs 9 % overall. Lasso it, **Save as a dataset**, done.
4. On the churn table, **Slices:** "tenure < 6 and monthly contract: 41 % error vs 12 % (n = 380)". **Why?** opens the explanation on those rows.

**Safe claims:**
- "After every evaluation DLWAY shows where the model fails: confusion pairs, the hardest rows, calibration, and the subgroups and clusters with significantly higher error. Each opens the actual rows, with no setup."
- "Failure clusters come from the model's own penultimate-layer embeddings, linked to the layer on the canvas."

**Not to claim:** "finds the cause of errors" (it finds where, with evidence). Also don't claim to be the first error-analysis tool: Dataiku and FiftyOne have them (report §5.2).

---

## 11. Relation to other modules

- **M5:** shared per-row predictions; disagreements; error-analysis badges as columns.
- **M8:** label suspects on hardest rows; evidence-to-grid navigation; integrity of the evaluated split shown in the header.
- **M10:** shared multi-output activation code for embeddings; a finding like "Dense 2 dead" may explain a cluster, and the cluster summary links to it.
- **M22:** "Why?" on a row or slice; explanations are computed on the rows the analysis selects.
- **M4:** the analysis is stored with the run and listed in the capsule; Methods can cite "the most frequent confusion was …" when asked.
- **M11:** the calibrated threshold flows to Deployment.

---

## 12. File map

New:

```
lib/ml/errors/
  overview.ts        per-class with intervals, kappa, MCC, specificity
  confusion.ts       pairs, symmetric grouping
  hardest.ts         confident mistakes, uncertain rights, highest loss, residual lists
  calibration.ts     reliability (binary, top-label, per-class), ECE, Brier, threshold explorer data
  slices.ts          candidates, tests, Holm, ranking, dedupe
  clusters.ts        embeddings → k-means (silhouette k) → summaries; UMAP for display
  regression.ts      residual views, Breusch–Pagan reading
  disagreements.ts   two-model 2×2 and rows
  rows.ts            row-key join through the Data Hub engine
  job.ts             background job, cache (errorAnalysisHash)
lib/jobs/handlers/errorAnalysis.ts
components/studio/ml/errors/{ErrorsView,ConfusionPanel,HardestRows,CalibrationPanel,SlicesPanel,ClustersPanel,DisagreementsPanel}.tsx
__tests__/ml/errors/*.test.ts
scripts/errors-ui-smoke.mjs
```

Changed:

```
lib/ml/runEvaluation.ts, lib/pipelines/adapters/evaluateModelAdapter.ts   per-row predictions (if not done by M5)
components/studio/builder/Dock.tsx            "Errors" tab
components/studio/builder/RunsPane.tsx, experiments view (M5)   links, badges
components/studio/pipelines/editor/RunDetails.tsx   "Open error analysis"
components/studio/research/ResultsStage.tsx  error analysis for Research runs
public/tfjs-worker.js (via M10's probe code)  penultimate activations for evaluated rows
README.md                                    D8
```

---

## 13. Implementation status (26 November 2026)

**How this was found out.** Another session built most of this module and left it uncommitted. This section is from reading that code, its tests and its docs page, which lists its own limits; the Errors tab was not clicked through in a browser in this pass.

**Built by the other session (found in the working tree).**
- **The analysis, in `lib/ml/errors/`:** `overview.ts` (per-class precision, recall, F1, specificity with intervals), `confusion.ts`, `hardest.ts`, `calibration.ts` (reliability bins, expected calibration error, the threshold explorer), `slices.ts` (candidates, tests, Holm correction, ranking, deduplication, a support floor), `clusters.ts` (k-means with a silhouette-chosen k, summaries), `regression.ts`, `disagreements.ts` (the two-model 2 × 2), `features.ts`, `featureMatrix.ts`, `rowPredictions.ts` (per-row predictions kept with the evaluation, sampled above 200,000 rows), `job.ts`, `store.ts`, `saveRows.ts` (save a set of rows as a dataset with `predicted`, `confidence`, `correct`), `dashboardPage.ts` and `dashboardTables.ts` (an Add-to-Dashboard page of the analysis).
- **The Errors dock tab:** `components/studio/ml/errors/ErrorsView.tsx` with seven sections (overview, confusion pairs, hardest rows, calibration with the threshold explorer, residuals, slices, clusters), each count opening its rows, Save as a dataset, Add to Dashboard.
- **Tests:** `__tests__/ml/errors/` (clusters, dashboardTables, featureMatrix, functions, job, rowPredictions, saveRows, slices, store).
- **Docs:** the page "Finding where a model fails", which states its limits.

**Not built** (several of these were built on 27 November, see §15).
- **Disagreements between two models in the UI** (`disagreements.ts` is a library only).
- **"Errors" links and badges in the Runs tab and the experiments view, "Open error analysis" in a pipeline run's details, and the Research results.**
- **A failure slice opening in the Data Hub's grid** (evidence-to-grid navigation shared with M8).
- **"Why?"** from a failing row to an explanation (the one-row tabular explanation exists in the Explain tab; an image model's maps now exist, M22, but the link between the two is not made).
- **The scikit-learn reference test** the plan's Phase 1 asks for (`reference.test.ts`: per-row log loss, calibration bins, ECE, Brier and top confusions against scikit-learn, Python-gated), the 100-repetition null calibration of the slice finder, and `scripts/errors-ui-smoke.mjs`.
- **Group-role and governance-sensitive columns** appearing in slices only when the project's policy allows it (§3.4): not found.
- **Image previews** in the hardest rows ("there is no picture preview in the Errors tab yet", the docs page).
- **Penultimate-layer embeddings for clusters:** clusters use the numeric input columns, not what the model learned inside (M10's probe is the plan's way to get them).

## 14. Added in this pass (27 November 2026)

- **The scikit-learn reference test** (`__tests__/ml/errors/reference.test.ts`, 5 tests): on 700 rows of a 3-class model, accuracy, kappa, MCC, macro and weighted F1, per-class precision, recall and F1, the confusion matrix and its top mix-ups, log loss, the Brier score (multi-class and one class), the reliability curve bin by bin and the expected calibration error all agree with scikit-learn 1.8.
- **"Where it fails" and "Explain" buttons** on a run in the Runs tab, which open those dock tabs (the tabs choose their own model; they are not pre-selected to this run).

## 15. The remaining links (27 November 2026)

- **Opened without an open dataset:** `lib/ml/errors/sources.ts` reads the rows from the dataset version the evaluation (or its model's training run) recorded, or from a Research generation's data file. `components/studio/ml/errors/ErrorsDialogs.tsx`: **Open error analysis** in a pipeline run's Evaluate step, **Errors** on a line of the Experiments table, **Where it fails** on a Research run.
- **Disagreements in the UI:** an **Against another model** section (2 × 2, McNemar, rows with both answers), and **Where they disagree** for two selected runs in Experiments. Offered only for classifiers scored on the same part of the same data; a pairing whose true labels differ is refused.
- **Evidence to grid:** **Open in a grid** on any list of rows (all columns plus the model's answer). It is a grid in a dialog, as in M8's Health tab, not a filter on the Data Hub page.
- **Why?:** one row (SHAP waterfall about the answered class) and a slice (permutation importance on its rows), through a `records` option on `explainModel` and `permutationOfModel`.
- `ErrorsView` is split: `ErrorsPanels` (sections), `RowsTable`, `WhyDialog`, `DisagreementsPanel`.
- Tests `__tests__/ml/errors/sources.test.ts`. Not clicked in a browser at the time of writing.

**Still not built:** ~~run badges and automatic analysis~~ (built 29 November, below); penultimate-layer embeddings and the UMAP map with lasso for clusters; picture previews; governance policy for sensitive columns and the opt-in fairness report; M8 label-suspect badges; handing a threshold to Deployment's signature in one click; the 100-repetition null calibration and `scripts/errors-ui-smoke.mjs`.

**In a browser (27 November, later):** the Errors tab's Why? and grid, Against another model, Errors and Where they disagree from Experiments, and Where it fails on a Research run all worked. Two runs of one design had the same name in every list (and a duplicate React key); they now carry their time, and the comparison says "this model" and "the other". Not clicked: Open error analysis in a pipeline run.

**Clicked (29 November).** From a "retrain and evaluate" pipeline run it opened, but said "The dataset version could not be read" and showed no row values: the page read the version twice at once, both reads registered the file in the database engine under one name, and the first to finish dropped it from under the other (`lib/dataHub/model/toLegacyDataSource.ts`; a name per read now, with a test). After the fix the overview and the hardest rows showed their values.

**Automatic analysis and run badges (29 November).** After a Builder or pipeline evaluation keeps its predictions, the light analysis of the held-out parts (up to 200,000 rows) runs as a job a moment later (`lib/ml/errors/auto.ts`); the training part only when it is all there is. What is worth a look ("2 failure slices", a confused pair, calibration) is kept as words on the evaluation and shown beside the run in the Runs tab and in a pipeline run's evaluation. Clusters still run when opened. Tests: `__tests__/ml/errors/job.test.ts`. Not clicked in a browser.

**Checked by the user (25 November).** In a project kept in a folder: a model trained in the Builder appears in the Errors tab a few seconds after the run (it was empty before 24 November: a model saved only to the folder had no evaluation), and **Add to Dashboard** makes a page whose three charts draw (they were blank: an empty result was cached before the dataset loaded).

## 16. Added on 29 November (a later pass)

- **The threshold to Deployment in one click.** The threshold explorer's **Use … in Deployment** keeps the cut-off on the model asset (`decisionThreshold`: value, class, how it was chosen, the evaluation; `lib/ml/errors/decisionThreshold.ts`), with **Clear**. Deployment's signature (`lib/deploy/signature/resolve.ts`) uses it for a model with one probability (a sigmoid output): the page, the Python apps and the API then call the class from it, and the Inputs tab says "Uses the cut-off 0.42 for “yes” (the best F1, from …)". A cut-off for the first class is turned round onto the second. A model with two outputs (softmax) is told it is advice; a page setting under App → Results still wins. Tests: `__tests__/deploy/decisionThreshold.test.ts`.
- **Picture previews.** In a table that names files (`media_ref`), the hardest rows are shown as their pictures and an opened row shows its picture (`components/studio/ml/errors/MediaThumb.tsx`, read from the project's store, let go when hidden). Seen in a browser (13 pictures decoded in the list, one in the rows table).
- **M8 label-suspect badges.** A hardest row that the Data Hub's Health check named in L1 (same features, another label) or L2 (neighbours disagree) has a "label suspect" badge, and the list says how many are marked, or how to get them (`lib/ml/errors/labelSuspects.ts`; read from the scan kept for the evaluation's dataset version, by row position). Seen in a browser: 6 of 20 confident mistakes marked on a table with 25% flipped labels. Tests: `__tests__/ml/errors/labelSuspects.test.ts`.
- **`scripts/errors-ui-smoke.mjs`** (in `run-smokes.mjs` as `errors`): a two-class model trained in the Builder, the run's own badge ("1 failure slice +2", so the automatic analysis of §15 is now seen in a browser), the overview, hardest rows, the threshold kept on the model, the planted slice `north = 1` found and its rows opened in a grid, and Deployment's Inputs tab saying it uses the cut-off. Passes. The smoke helpers now sign in through the real form when `DLWAY_EMAIL` and `DLWAY_PASSWORD` are set, since the Studio page now checks the refresh token on the server and the mocked cookie no longer passes.
- **The 100-repetition null calibration** was already in `__tests__/ml/errors/slices.test.ts` ("finds nothing … at most 5% of repeats"); §13 listed it as missing by mistake.

**Still not built:** penultimate-layer embeddings and the map with a lasso for clusters; the governance policy for sensitive columns and the opt-in fairness report.
- **Governance-sensitive columns and the opt-in fairness report (§3.4, D6).** `lib/ml/errors/sensitive.ts` finds the input columns that describe people (a protected characteristic by name, personal data by the governance classifier, the schema's *group* role); the slices leave them out unless the project's setting (kept in this browser, `errors-policy:<project>`, off by default) allows them, and a slice on one reads "The error rate differs for …". The Slices section names them, with **Look through them too** / **Leave them out**, and the kept analysis is worked out again when the setting changes. **Compare groups by** (`lib/ml/errors/groups.ts`) is made only for a chosen column: each group's share right with its interval, and for two classes `fairnessReport`'s rates and gaps (groups under 30 rows are shown but kept out of the gaps), with a sentence that it is not a verdict. Tests: `__tests__/ml/errors/sensitive.test.ts`, a case in `job.test.ts`; in `errors-ui-smoke.mjs` (an `age` column left out, compared in four groups, the setting turned on and off).
- **Clusters by what the model learned, and the map with a lasso.** `embedRows` (`lib/pipelines/ml/predictRows.ts`) runs a script in the TF.js worker that reads the layer before the answer (the last layer that is not an output, a dropout or an activation; flattened when it has positions) for the evaluated rows; `lib/ml/errors/embeddings.ts` feeds it the rows in the model's own column order, and `clusterFailures` groups on those vectors (its summaries still describe the input columns). `ClusterMap.tsx` draws up to 3,000 rows at the first two principal components (power iteration, seeded), coloured by group, solid where wrong; a drawn line selects dots and opens their rows. **Deviation from the plan:** principal components, not UMAP (no library, the same picture every time, quick); said on the map and in the docs. Tests: `__tests__/ml/errors/embeddings.test.ts` (the script against a known network, through the same worker protocol; the map's first axis; the lasso test). In `errors-ui-smoke.mjs`: groups from the layer, the map, a line drawn round 295 rows and their rows opened.

**M13 has nothing left from its plan** but what needs a person: reviewing a sample of the explanations by hand, and the demo.
