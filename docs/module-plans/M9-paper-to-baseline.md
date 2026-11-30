# M9 — Paper → Baseline

**Status:** Built, except what needs people or papers: the gold corpus, the measured extraction accuracy and the demo papers (see [§21](#21-the-rest-30-november-2026)). Parts have not been clicked in a browser. The rest of this document is the plan as written.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository: the Research module's code, [docs/research.md](../research.md), [Research_Plan.md](../../Research_Plan.md) and the [4 October QA report](../research-qa-2026-10-04.md).

**Source:** module M9 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- The user uploads a PDF, and an LLM extracts an editable experiment card: architecture, dataset, splits, optimizer, LR, batch size, epochs, augmentation, loss, metrics and reported results.
- After the user reviews it, DLWAY generates a runnable canvas project and, after training, a paper-vs-reproduction table.
- Scope it to standard-layer image/tabular classification papers. Demo it on 2–3 curated papers.

Priority P1, effort L, differentiation High (as an integration), risk High. It is the report's "best 'wow' for a research committee". PaperCoder generates repositories, not runnable visual projects on local hardware.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Gaps](#3-gaps-against-the-report) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**Most of M9 exists.** The Research module (Studio sidebar → Research, or New Project → From research papers) already:
- **Ingests** PDFs, arXiv ids/URLs and pasted text, with local OCR for scanned pages.
- **Extracts** experiments with any configured provider, every value carrying an exact, page-linked evidence quote. Conflicts between sources are settled in Review.
- **Edits:** typed, audited configuration with a full provenance trail.
- **Generates** concrete PyTorch, TensorFlow.js or scikit-learn projects through a strict compiler with shape checks.
- **Runs** smoke and full runs in the browser (TF.js CPU) or on an attached Jupyter kernel (PyTorch, segmented and resumable).
- **Plots** automatic Dashboard figures from measured data, with frozen run provenance.
- **Moves** with ZIP export and import.

It has real QA: a live provider, real browser training, attached-kernel recovery, and 2,900+ passing tests. Two notes:
- **The backlog is stale.** It still marks E13 "Not Started" ([docs/backlog.md](../backlog.md) lines 27, 148-155).
- **The module is careful about claims.** "Generated, executed and reproduced are tracked as three separate claims", and paper numbers are never placed on the same scale as measurements until comparability is established.

**What is missing is the part a committee would see as "Paper → Baseline":**
1. **No paper-vs-reproduction table.** Reported numbers live only inside figure intents, as `{method, value, evidence}`. Nothing checks whether the protocols match, nothing computes a difference, and nothing reruns with several seeds to tell a real gap from noise.
2. **No image path a person can actually use.** Research can bind only **tabular** Data Hub datasets (`DatasetBinding.tsx:16`). Browser full runs support tabular rows only. Native image runs need the image folders "to already exist on the chosen native machine", and the native bridge carries at most 1 MiB. There is no dataset download for a paper's benchmark.
3. **No augmentation.** Not in the extraction schema, the configuration or the templates. Most image-classification papers depend on it, so a reproduction without it is not the paper's experiment.
4. **The canvas is read-only.** The generated architecture is shown on the Builder canvas "pinned", with the code authoritative. The report's "runnable canvas project" that a student can then edit and re-run doesn't exist.
5. **Extraction accuracy on real papers is not measured.** QA covered synthetic CC0 fixtures and one live provider. "A broad published-paper corpus [is] not certified."
6. **No "baseline to beat".** The backlog's original E13 story, "auto-run a fixed battery of baseline models", is not built.
7. **No curated demo papers.** The fixtures are synthetic by design (no copied paper).

**The plan:**
- Add a **reported-results extraction stage**.
- Build the **comparison table** around an explicit **comparability checklist**, with differences computed only where the protocols match, and with **multi-seed** reruns.
- Add an **image path**: a benchmark dataset registry with official splits, image binding, kernel-side data fetching so the 1 MiB bridge limit doesn't apply, a small set of verified **augmentations**, and the multistep learning-rate schedule papers use.
- Add **editable variants**: open an experiment as an ordinary canvas design and run it as a new experiment beside the paper's.
- Add a **simple-baselines battery**.
- **Measure extraction accuracy** on a gold corpus.
- Prepare **two or three curated papers** end to end.

The module's existing standards (evidence for every value, no invented numbers, separate claims) carry over unchanged.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Sources | ≤ 10 sources, 25 MiB/PDF, 200 pages/document; primary/supplement/reference roles; arXiv by id with version and attribution; local PDF.js and Tesseract | [docs/research.md](../research.md) "Use the module", "Scanned papers", limits |
| Extraction | Staged structured calls with exact-span evidence, one bounded schema repair, budgets, and a provider-neutral contract (Anthropic, OpenAI, Gemini, DeepSeek, compatible endpoints) | `lib/research/extraction/*`; research.md "Providers" |
| Experiment schema | `task ∈ {tabular_classification, tabular_regression, image_classification, classical_classification, unsupported}`; `architecture` (IR, 14 operations); `parameters`; `dataset {name, version, protocol, preprocessing}` as **free text**; `metrics[]` | `lib/research/schemas.ts:86-92` |
| Reported numbers | Only on figures: `reported: [{ method, value, evidence }]` | `schemas.ts:84` |
| Configuration | Typed, versioned parameters per target, including optimizer (Adam/AdamW/SGD), weight decay, momentum, `scheduler ∈ {none, step}` (every N epochs), batch, epochs, seed, splits, normalisation, clipping, accumulation, early stopping, checkpoint selection | `config/definitions.ts:48-87` |
| Augmentation | none | no `augment*` anywhere in `lib/research` |
| Generation | PyTorch (NCHW), TF.js CPU (NHWC, synthetic image smoke only), scikit-learn logistic regression; 3-way merge on regeneration; "pinned" Builder graph | `generation/*`; research.md "Supported executable contract" |
| Data binding | Tabular Data Hub datasets only; complete CSV/TSV/JSON/derived versions copied into the project | `DatasetBinding.tsx:14-17`; research.md "Execution and recovery" |
| Execution | Browser: TF.js CPU worker. Native: snapshot ≤ 1 MiB to the attached kernel, `~/.dlway-research/<project>/<run>`, two-epoch segments, resume and reconcile | `execution/browser.ts`, `execution/native.ts`; research.md |
| Results | Runs list; metrics, history, confusion; figure intents; frozen config and hashes. "Measured values and the paper's reported values are never placed on one scale here." | `ResultsStage.tsx:1-9, 403-413` |
| Comparison rule (planned, not built) | "Before computing a paper comparison, check dataset/version, split, metric definition/scale, model variant, preprocessing, training budget, and evaluation protocol. Compute deltas only where compatible. Confidence intervals require actual repeated runs." | [Research_Plan.md](../../Research_Plan.md) §13.2 |
| Comparison projects (planned) | Several experiments with independent directories; a report that "joins only compatible metric definitions and protocols" | Research_Plan.md §10.8 |
| Acceptance fixtures | CC0 synthetic PDFs, `acceptance-gold.json`, 120-row datasets, regenerated by `scripts/research-fixtures.py` | `public/samples/research`; research.md "Maintained acceptance evidence" |
| Verified | Real Kimi extraction (one provider), Chromium CPU training, attached CPU Jupyter (PyTorch, scikit-learn), recovery, portability, charts. Not verified: GPU/CUDA, image-folder transfer, large native data, other providers live, a real-paper corpus. | QA report "Boundaries" |

---

## 3. Gaps against the report

| Report element | Status | Gap |
|---|---|---|
| Upload a PDF | ✓ | — |
| LLM extracts an editable experiment card | ◐ | The values exist across Review and Configuration. There is no one-page **card** (summary + export), and no **augmentation**, **reported results per metric** or **structured dataset/split identity** (all free text today) |
| Architecture, optimizer, LR, batch, epochs, loss, metrics | ✓ | multistep LR schedule missing (common in image papers) |
| Dataset and splits | ◐ | free text; no link to an actual downloadable benchmark with its official split |
| Runnable canvas project | ◐ | runnable yes, canvas read-only (pinned) |
| Paper-vs-reproduction table | ✗ | §1 item 1 |
| Image classification papers | ◐ | generation yes; data, binding, augmentation and GPU path no |
| Demo on 2–3 curated papers | ✗ | — |
| Local LLM option | ◐ | compatible endpoints work; private hosts need the operator flag; small local models' extraction quality unmeasured |

---

## 4. Design

### 4.1 The experiment card

A one-page summary at the top of Review, and exportable as Markdown or PDF, for each experiment. Each row is a field with its value, its **status** and its evidence link:
- **from the paper** (evidence)
- **from a supplement**
- **decided** (a conflict the person settled)
- **assumed** (a registry default, with the rule)
- **needs review** (OCR-only evidence)
- **missing** (blocks generation if required)

| Section | Fields |
|---|---|
| Task | task, classes (count and names if stated), input shape |
| Data | dataset identity (§4.4: name, version, source, licence), split protocol (official train/test; validation carved how), preprocessing, **augmentation (§4.5)** |
| Model | architecture summary (layers, parameter count via shape inference; the paper's own parameter count if stated, and whether they agree) |
| Training | optimizer and its settings, LR and **schedule (incl. multistep milestones)**, batch, epochs or iterations (converted with the rows per epoch), weight decay, seed (if stated) |
| Evaluation | metrics with definition, split, averaging, unit |
| **Reported results** | §4.2 |

The card is generated from the existing spec and configuration. No new extraction is needed except §4.2, §4.4 and §4.5. "Parameter count agrees with the paper" is a cheap, strong check that the architecture was read correctly.

### 4.2 Reported results: a new extraction stage

```ts
reportedResult = {
  id, experimentId,
  metric: { name: "accuracy" | "error" | "top5_error" | "f1" | "auc" | "rmse" | "mae" | …, averaging, split: "test" | "validation", unit: "fraction" | "percent" },
  value: number,
  aggregate: "single" | "mean" | "median" | "best" | "unknown",       // over how many runs the paper reports
  runs: number | null,                                                 // "mean of 5 runs" → 5
  spread: { kind: "std" | "sem" | "ci95" | "range", value: number } | null,
  variant: string | null,                                              // "ResNet-20" in a table of depths
  conditions: string | null,                                           // "with augmentation", "single crop"
  evidence: Evidence[],                                                // ≥ 1, exact quote/table cell, as every other value
}
```

- The stage is added to `extraction/prompts/stages.ts` (prompt version bumped) and validated by zod. It is reconciled across sources by the existing rules: a supplement's table can supply it, a reference paper cannot.
- **Tables:** papers report results in tables, which PDF text extraction flattens. The prompt is given the page's text blocks in reading order with their coordinates (already kept for OCR boxes and evidence highlighting), and the evidence must be the exact cell text. Values from tables are marked `needs review` unless the quote contains the row and column labels. This follows the same rule as OCR-only values.
- Review shows reported results under each experiment, with Confirm / Edit / Remove. Nothing is compared until each reported result used is confirmed or accepted.
- **Metric normalisation** (`lib/research/compare/metrics.ts`): error ↔ accuracy (1 − x), percent ↔ fraction, "top-1" as accuracy. Every conversion is shown ("paper: error 8.75 % → accuracy 0.9125").

### 4.3 The comparison table

**The comparability checklist**, computed per (reported result, run group) pair from the spec, the run's configuration and its capsule (M4):

| Item | Must match for a difference to be computed | Source of "ours" | Source of "paper" |
|---|---|---|---|
| Dataset identity | yes | bound dataset's registry entry/hash (§4.4) | card |
| Split protocol (official test set; validation carved from training) | yes | binding + split config | card |
| Metric definition, averaging, unit | yes (after §4.2 normalisation) | run metric | reported result |
| Model variant (architecture; parameter count) | yes; parameter count within 1 % if the paper states it | compiled IR | card / reported `variant` |
| Preprocessing and augmentation | yes | config | card |
| Training budget (epochs/iterations) | yes (± 1 epoch) | config | card |
| Evaluation protocol (single crop, no test-time augmentation) | yes | template | card |
| Number of runs and aggregate | **no**, shown | run group size | reported `runs`/`aggregate` |
| Hardware, framework | **no**, shown | capsule | — |

Each item reads **Matches**, **Differs** (with both values) or **Unknown** (the paper doesn't say). Unknown items are listed under "assumed" with the default used.

**Rules:**
- **All must-match items Match or Unknown:** the table shows paper value, ours (mean ± 95 % CI over the run group, or the single value labelled "1 run"), the difference, and a verdict:

  | Verdict | Condition |
  |---|---|
  | **Matches the paper** | the paper's value lies inside our 95 % interval, or inside the paper's own spread when it reports one |
  | **Close** | the difference is within 1 percentage point (accuracy-type), or 5 % relative (error-type), but outside the interval |
  | **Below / above the paper** | anything else, with the difference and "outside run-to-run variation over N runs" (or "1 run: variation unknown") |

- **Any must-match item Differs:** the row shows both values **side by side with no difference and no verdict**, and "Not comparable: split protocol differs (paper: official test set; ours: random 20 %)". This is the existing rule from Research_Plan.md §13.2.
- **Run groups:** "Run 3 seeds" on an experiment creates three full runs with seeds s, s+1, s+2, all with the same configuration. They share a group id, and their spread is the interval used. The default is three seeds (D2). It reuses the existing run machinery; M5 provides the statistics helpers when it lands, and until then a t-interval over the group is computed here.
- **Where it shows:**
  - Results gets a **"Paper vs. ours"** table above the runs.
  - The Dashboard gets an optional figure: grouped bars, paper vs ours, with the interval as an error bar **only** when it comes from real repeated runs.
  - `REPRODUCTION.md` gets the table and the checklist.
  - The reproduction ladder gains **"Compared with the paper"** after "fully run", and the verdict sits beside it, never above it.
- **Wording:** "Matches the paper" says the numbers agree under a matching protocol. It never says the paper's claims are true or false.

### 4.4 Datasets: a benchmark registry and an image path

**Registry** (`lib/research/datasets/registry.ts`, a small, reviewed list, extendable). Each entry has:
- names and aliases as papers write them ("CIFAR-10", "CIFAR10", "cifar-10");
- task, classes, input shape;
- the official split sizes;
- a source with an exact revision (a Hugging Face dataset id and revision, which the Data Hub already imports by streaming Parquet into OPFS);
- the licence and attribution text;
- the usual normalisation constants, labelled "commonly used", never "from the paper".

v1 holds the standard small benchmarks the operator set can model: MNIST, Fashion-MNIST, CIFAR-10, CIFAR-100, SVHN (cropped digits), plus the common UCI tabular sets the fixtures and tutorials use. Each entry is checked in Phase 0: its source exists, the revision is pinned, the split sizes match, and the licence is recorded.

**Flow:**
1. **Match.** The card's dataset name is matched to the registry (exact alias, then fuzzy with confirmation). The card shows "CIFAR-10 · official split 50,000 / 10,000 · Hugging Face `<id>@<revision>` · licence …" with **Get this dataset**. No match leaves binding manual, as today.
2. **Get.** The existing Hugging Face import fetches the dataset into the Data Hub as a dataset whose versions keep the official `train`/`test` as a `split` column (the M8 split role). Images become a media manifest (`media_ref` content hashes).
3. **Bind.** `DatasetBinding` accepts image-manifest datasets as well as tables. The split protocol is checked against the card: a validation carve-out of N rows from training with the run seed, as the paper says, else a default that is labelled as assumed.
4. **Run where the data can be:**
   - **Browser full runs for images:** Research's own module worker (`lib/research/workers/run.worker.ts`) reads images from `media_ref` by content hash from OPFS (`getBlobByHash`, the resolver `lib/dataHub/mediaStore.ts` uses; OPFS is available in workers). Full runs may use the WebGL/WebGPU backend for speed (D6). Smoke runs stay on CPU, and the backend is recorded (M4).
   - **Kernel runs, data by reference:** the native snapshot (still ≤ 1 MiB of code) carries the dataset's **source reference and expected hashes**, not its bytes. The kernel downloads it itself (Hugging Face `datasets` with the pinned revision), verifies row counts and a content hash of the split, and caches it under `~/.dlway-research/datasets/<id>@<revision>`. That removes the size limit for registry datasets. A dataset that is not in the registry and is larger than the bridge still needs the export path, as today, and that is said plainly.

### 4.5 Augmentation and schedules

**Augmentation v1** (D4): the three operations most small-image papers use, each implemented in both targets, tested for equivalence of *distribution* (same probabilities, same crop ranges, not the same random draws), and applied to training rows only:

| Operation | Parameters | PyTorch (no torchvision dependency) | TF.js |
|---|---|---|---|
| Random horizontal flip | p (0.5) | `torch.where(mask, x.flip(-1), x)` | `tf.where` + `tf.reverse` |
| Pad and random crop | pad (4), mode (zeros) | `F.pad` + random offsets per sample | `tf.pad` + `tf.image.cropAndResize` with crop boxes and no resize, or a slice loop |
| Per-channel normalisation | mean, std (explicit; registry offers the common values, labelled) | arithmetic | arithmetic |

- **Extraction:** a field group "augmentation" with these three, plus "other: <text>" for anything else. "Other" makes the comparability item *Differs* ("the paper also used colour jitter, which DLWAY doesn't implement"), so the table never silently compares unlike training.
- **Schedules:** `scheduler` gains `multistep` (milestones in epochs, gamma) and `cosine` (T_max, eta_min). Papers state iterations, so the card converts: iterations ÷ ⌈train rows / batch⌉, rounded, with the conversion shown.
- **Shortcut "option A":** many CIFAR ResNet papers use identity shortcuts with **zero-padded channels and stride-2 subsampling**, which is not one of the 14 operations. A `pad_channels` operation (pad channels with zeros; subsample spatially by a stride) is added to the IR, shape inference, both lowerings and tests (D5). Without it, a reproduction would have to use 1 × 1 projection shortcuts. That is a different model, so the checklist would say *Differs*.

### 4.6 Editable variants: the canvas becomes a starting point

- **Edit as a variant** on an experiment opens its architecture as an **ordinary, editable** Builder design. It is unpinned and linked to the experiment as `variantOf`.
- **Edits compile back** to the Research IR through the shared operation core of [M3](M3-dual-runtime-handoff.md) (`lib/portable/ir/core.ts`, which Research's `inferShapes` is re-pointed at in M3 Phase 1). A node outside Research's operation set is reported on the canvas, with M1's issue mechanism.
- **Saving** creates a new **experiment variant** in the same session: the same data and protocol, the changed architecture or parameters, and its own spec revision and generated project directory (Research_Plan §10.8's comparison layout). It runs like any experiment, and its row appears in the comparison table as "Variant: + dropout 0.3", compared with the paper's experiment *and* with our reproduction of it. This is the ablation a student actually wants: "what if I change this?"
- The original experiment stays pinned and code-authoritative, so nothing about the reproduction changes when a variant is edited.
- **Dependency:** M3 Phase 1 (the shared core). Before it lands, variants are limited to configuration changes (already possible) and the canvas stays read-only (D8).

### 4.7 Simple baselines: "a baseline to beat"

After data is bound, **Run simple baselines** trains a fixed battery on the same split and reports it in the table under "Simple baselines (not from the paper)":

| Task | Baselines |
|---|---|
| Tabular classification | majority class; logistic regression; random forest; a 2-layer MLP |
| Tabular regression | mean; linear regression; random forest |
| Image classification | majority class; logistic regression on 8 × 8 downsampled pixels; a 2-conv-layer CNN (5 epochs) |

The browser's classical trainers already exist (`classicalCodeGenerator.ts`, seeded), as do pipeline adapters (`trainClassicalAdapter`). The image CNN uses the Research template with fixed small settings. Baselines never enter the paper comparison. They give context ("the paper's 91 % vs a 2-layer CNN's 63 %") and catch broken data early (a majority-class baseline at 99 % says the classes are wrong, or that M8 will have something to say).

### 4.8 Measuring extraction on real papers

- **Gold corpus:** 15 papers within the support contract (tabular and small-image classification). Each gets a hand-written **gold card**: every §4.1 field and every reported result, with page numbers.
- **Storage:** `__tests__/fixtures/research/gold-corpus/` holds **arXiv ids and gold JSON only**, never PDFs. The PDFs are fetched by id at evaluation time. Papers are chosen so their gold cards contain only short factual values and quotes, which keeps the fixture free of copied text.
- **Script:** `scripts/research-extraction-eval.mjs` runs extraction with a chosen provider profile and scores it:
  - field-level exact match (numbers after normalisation, enums exact);
  - evidence validity (the quote is in the cited page);
  - missing vs wrong;
  - reported-result recall and precision.
- **Results** are written to `docs/research-extraction-eval-<date>.md` per provider and model. They are the only basis for any accuracy claim (D10).
- **Baseline first:** Phase 0 measures today's extraction before the new stages, so improvements are measured, not asserted.

### 4.9 Curated demo papers

**Selection criteria:**
1. The architecture is within the operator set (after `pad_channels`).
2. The dataset is in the registry.
3. Results are stated clearly with protocol.
4. The training budget fits a 6 GB laptop GPU in under an hour, or a Kaggle T4.
5. The paper is fetched from arXiv at use time and never redistributed.

**Candidates, each verified in Phase 0** (licence, availability, numbers):
- **Flagship:** *Deep Residual Learning for Image Recognition* (He et al., arXiv 1512.03385), §4.2, the CIFAR-10 ResNet-20. This needs `pad_channels` (option A shortcuts), pad-and-crop and flip augmentation, a multistep schedule, and SGD with momentum and weight decay. It is small (about 0.27 M parameters) and runs on the reference laptop's GPU through the kernel path, with M7 as a safety net. The reported number, the training recipe and the 45k/5k split are to be confirmed from the paper's text in Phase 0, not from memory.
- **Tabular:** a paper reporting an MLP (or logistic-regression) result on a registry UCI dataset with an explicit split, chosen from the corpus in Phase 0.
- **Small CNN:** a paper reporting a small CNN on MNIST or Fashion-MNIST, chosen from the corpus in Phase 0. It runs entirely in the browser, which shows the zero-install path.

Each demo gets a scripted walkthrough and a pre-computed run group, so the live demo doesn't depend on training time.

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Corpus, demos and a baseline measurement (≈ 4 days)

1. Choose the 15-paper gold corpus and the 2–3 demo papers by §4.9's criteria; record licences and arXiv versions; write gold cards.
2. Implement `research-extraction-eval.mjs` and measure **today's** extraction on the corpus with the configured provider. This is the baseline.
3. Verify registry candidates (sources, revisions, split sizes, licences).
4. Update `docs/backlog.md` E13 to what is built (D9).

*Done when:* the corpus, gold cards, baseline numbers and the verified demo list are committed.

### Phase 1 — Reported results and the card (≈ 1.5 weeks)

1. Reported-result schema, extraction stage, reconciliation, Review UI (confirm/edit/remove), table-cell evidence rule.
2. Metric normalisation.
3. Structured dataset identity and split protocol in the experiment (additive to the strict schema, migrated from the free text where unambiguous, else `needs review`).
4. The experiment card view and export.
5. Re-measure on the corpus: reported-result recall/precision.

*Done when:* on the gold corpus, every confirmed reported result has valid evidence, and the card shows a status for every field.

### Phase 2 — The comparison table (≈ 1.5 weeks)

1. `lib/research/compare/` (checklist, verdict, normalisation); run groups and "Run 3 seeds".
2. Results-stage table, Dashboard figure, `REPRODUCTION.md` section, ladder rung.
3. Tests on synthetic fixtures: matching protocol → verdicts; each differing item → "not comparable" with the right reason; no interval without a group.

*Done when:* the acceptance fixture shows a comparison against its gold "reported" value with the correct verdict, and changing its split to random makes it "not comparable: split protocol differs".

### Phase 3 — Images: registry, binding, augmentation, schedules (≈ 2 weeks)

1. Registry with verified entries; card match; "Get this dataset" through the Hugging Face import; `split` role on import.
2. Image binding; browser full image runs (GPU backend allowed for full runs); kernel data-by-reference with hash verification and cache.
3. Augmentation operations in config, extraction and both templates; distribution-equivalence tests.
4. `multistep` and `cosine` schedules; iteration → epoch conversion on the card.
5. `pad_channels` operation in IR, shape inference, both lowerings and the canvas mapping.

*Done when:* a ResNet-20 CIFAR-10 project generates, smoke-runs in the browser, and runs one full epoch on a kernel with data fetched by reference, with augmentation applied to training rows only.

### Phase 4 — Editable variants (≈ 1 week, after M3 Phase 1)

1. "Edit as a variant", the unpinned design, and canvas → IR through the shared core.
2. Variant experiments, their directories and runs; rows in the comparison table.

*Done when:* adding a Dropout to the ResNet-20 variant and running it gives a third row in the table, compared with both the paper and the reproduction.

### Phase 5 — Simple baselines (≈ 4 days)

The battery of §4.7 on the bound split; a table section; a majority-class sanity note.

### Phase 6 — Demo papers end to end (≈ 1 week)

1. Each demo paper from arXiv id to comparison table, recorded. For the flagship, a 3-seed run group on the reference laptop's GPU through the kernel, and on a Kaggle T4.
2. Re-measure extraction on the corpus with the final stages, and publish the evaluation document.
3. Docs: research.md sections for reported results, comparison, datasets, augmentation and variants; a tutorial for one demo paper.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| Extraction | Reported-results stage on the synthetic acceptance fixtures (gold extended with reported results); table-cell evidence rule; prompt-version bump re-runs | `__tests__/research/evidence.test.ts`, new `reported.test.ts` |
| Real-paper accuracy | Gold corpus eval, per provider; not a unit test, a recorded measurement | `scripts/research-extraction-eval.mjs`; `docs/research-extraction-eval-*.md` |
| Comparison | Checklist per item; verdict boundaries; normalisation; interval only from groups | `__tests__/research/compare.test.ts` |
| Registry | Entries well-formed; aliases unique; (live, opt-in) sources resolve and split sizes match | `__tests__/research/registry.test.ts` |
| Augmentation | Train-only application; distribution equivalence TF.js vs PyTorch (flip rate, crop offsets uniform over the stated range); shapes unchanged | `__tests__/research/augment.test.ts` (PyTorch part gated by `RESEARCH_PYTHON`) |
| `pad_channels` | Shape inference; TF.js vs PyTorch numeric equality on fixed inputs | `__tests__/research/compiler.test.ts` |
| Kernel data by reference | Hash and count verification; cache reuse; refusal on mismatch | `__tests__/research/nativeSnapshot.test.ts` extension (gated) |
| Variants | IR round trip canvas ↔ IR for the operation set; variant isolation from the pinned experiment | `__tests__/research/builder.test.ts` |
| UI | Card, table, "Run 3 seeds", Get this dataset; CDP smoke extended | `scripts/research-ui-smoke.mjs`, `research-cdp-regression.mjs` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Extraction of reported results from tables is unreliable | High | High | Table values default to `needs review`; nothing is compared before confirmation; accuracy is measured on the corpus and published. |
| A reproduction falls short of the paper and looks like DLWAY's failure | High | Medium | The checklist explains differences; "Below the paper" is a measured fact with its run-to-run variation; demo papers are pre-checked. |
| The flagship's training budget is too long for a live demo | Medium | Medium | Pre-computed run group; a short live segment shows training; full results opened from the record. |
| Kernel data download fails (no internet on Kaggle, Hugging Face down) | Medium | Medium | The kernel pre-flight already checks Hugging Face reachability; error with the remedy; export path stays. |
| Registry source revisions disappear | Low | Medium | Pinned revisions; the content hash is checked; the entry is marked broken rather than silently changed. |
| Scope creep into detection/segmentation/transformers | High | High | The support contract is unchanged (Research_Plan §3.2). The card says "unsupported" and offers the experiment card export only. |
| Augmentation equivalence across frameworks is only distributional | Certain | Low | Documented; Verify (M4) expects "within tolerance" for augmented runs. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | When protocols differ, show anything? | **Side by side without a difference or verdict, labelled "not comparable" with the reason** (Research_Plan §13.2). **Decided 1 Nov 2026: as recommended.** |
| D2 | Default run-group size for a comparison | **3 seeds**; 1 allowed, labelled "1 run: variation unknown". **Decided 1 Nov 2026: as recommended.** |
| D3 | Demo papers | **ResNet-20/CIFAR-10 as the flagship, plus one tabular and one small-CNN paper**, all confirmed in Phase 0; fetched from arXiv at use, never shipped. **Decided 1 Nov 2026: as recommended.** |
| D4 | Augmentation v1 | **Flip, pad-and-crop, per-channel normalisation**; anything else recorded as "other", which makes the comparison *Differs*. **Decided 1 Nov 2026: as recommended.** |
| D5 | Add `pad_channels` (ResNet option-A shortcuts) | **Yes.** Otherwise the flagship is a different model. **Decided 1 Nov 2026: as recommended.** |
| D6 | Browser full image runs on WebGL/WebGPU | **Yes for full runs** (CPU stays for smoke), with the backend recorded (M4). **Decided 1 Nov 2026: as recommended.** |
| D7 | Simple-baselines battery in v1 | **Yes**, tabular and image as in §4.7. **Decided 1 Nov 2026: as recommended.** |
| D8 | Editable variants before M3's shared core | **No:** schedule after M3 Phase 1; until then, configuration-only variants. **Decided 1 Nov 2026: as recommended.** |
| D9 | Update the stale backlog E13 rows | **Yes, in Phase 0.** **Decided 1 Nov 2026: as recommended.** |
| D10 | Extraction-accuracy claims | **Only from the published corpus evaluation, per provider and model.** **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- Detection, segmentation, transformers, RNNs, GANs, diffusion (Research_Plan §3.2 contract unchanged).
- Digitising curves from figure images (Research_Plan §13.2: optional future work, labelled estimated).
- Multi-paper synthesis and hybrid models (existing documented extension).
- An autonomous agent that iterates on code to close a gap (report M34, P3).
- Downloading datasets that need a login or licence acceptance on the user's behalf (the person accepts on the source's site; gated Hugging Face sets use the existing token path).
- Test-time augmentation and ensembles (marked *Differs* when a paper uses them).

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Corpus + demos + baseline | 4 days |
| 1 Reported results + card | 1.5 weeks |
| 2 Comparison | 1.5 weeks |
| 3 Images | 2 weeks |
| 4 Variants (after M3 P1) | 1 week |
| 5 Simple baselines | 4 days |
| 6 Demos + docs | 1 week |
| **Total** | **≈ 8.5 weeks; about 4.5 weeks with two people** |

This is consistent with the report's "L". The minimum for the demo is Phases 0–3 and 6 (about 6.5 weeks for one person). Variants and baselines strengthen the research story, but the demo doesn't need them.

---

## 11. Demo and claims

**Demo:**
1. Research → arXiv `1512.03385` → Analyze. The **card** fills in: ResNet-20 (0.27 M parameters, matching the paper's stated count), CIFAR-10 official split with a 45k/5k validation carve-out, flip + pad-and-crop, SGD (momentum 0.9, weight decay 1e-4), multistep schedule converted from iterations to epochs. Every value has an evidence link to its page. All of this is subject to the Phase 0 check against the paper.
2. **Reported results:** the CIFAR-10 table row for ResNet-20, read from the table cell (needs review → confirmed).
3. **Get this dataset** → CIFAR-10 from the registry; bound with the official split.
4. Generate → smoke in the browser → full run group (3 seeds) on the GPU kernel (pre-computed for the live demo).
5. **Paper vs ours:** the paper's value, our mean ± CI over 3 runs, the verdict, and the checklist with all items matching.
6. **Edit as a variant:** add dropout on the canvas, run it, and see a third row.

**Safe claims:**
- "DLWAY turns a supported classification paper into a runnable project on your own hardware, with every setting traced to a quote in the paper, and compares its measured results with the paper's, only where the protocol matches."
- "Extraction accuracy on our 15-paper corpus: X % of fields exact, Y % of reported results found (provider Z)": the measured numbers only.

**Not to claim:** "first paper-to-code system" (PaperCoder, report §10.2); "reproduces any paper"; "verifies the paper's claims".

---

## 12. Relation to other modules

- **M3:** shared operation core (variants), data by reference (also used by the portable runner), PyTorch lowering conventions.
- **M4:** run capsules supply the "ours" side of the checklist; "Verified" and "Compared with the paper" are separate ladder rungs.
- **M5:** run groups and their intervals; M9 uses M5's statistics helpers when available.
- **M7:** GPU kernel runs of image papers get OOM recovery.
- **M8:** the bound benchmark is scanned. A published split with train/test duplicates is reported as a finding about the benchmark.
- **M1:** issues on the canvas for variant edits outside the operation set.
- **M12 (offline copilot):** local-model extraction is measured by §4.8's script before it is offered as "offline".

---

## 13. File map

New:

```
lib/research/extraction/prompts/reported.ts      reported-results stage
lib/research/compare/{checklist,verdict,metrics,groups}.ts
lib/research/datasets/registry.ts, match.ts       benchmark registry, card matching
lib/research/generation/augment.ts                augmentation lowering (PyTorch, TF.js)
lib/research/card.ts                              experiment card model + Markdown export
components/studio/research/ExperimentCard.tsx, ComparisonTable.tsx, BaselinesPanel.tsx
scripts/research-extraction-eval.mjs
__tests__/fixtures/research/gold-corpus/*.json    arXiv ids + gold cards (no PDFs)
__tests__/research/{reported,compare,registry,augment}.test.ts
docs/research-extraction-eval-<date>.md           measured results
```

Changed:

```
lib/research/schemas.ts                    reportedResult; structured dataset/split; augmentation; run groups (additive)
lib/research/config/definitions.ts         multistep/cosine schedulers; augmentation params
lib/research/generation/shapeInference.ts, compile.ts, templates/{native,browser}.ts   pad_channels; augmentation; schedules; data by reference
lib/research/execution/{browser,native,dataset}.ts   image binding; GPU backend for full runs; kernel dataset cache
components/studio/research/{DatasetBinding,ReviewStage,ResultsStage,shell}.tsx       image datasets; card; table; ladder rung
lib/research/generation/graph.ts           variants (unpinned designs) via M3 core
docs/research.md, docs/backlog.md          new sections; E13 status
```

---

## 14. Implementation status (24 November 2026)

Built in the working tree, not committed, not seen in a browser. Tests: `__tests__/research/paperCompare.test.ts` (18) and `__tests__/research/schedules.test.ts` (6, one of them checking the browser's closed form against PyTorch's own schedulers when Python with torch is present); the existing Research suite, with its Python-gated generation and full-run tests, still passes.

**Built.**
- **Phase 2's logic**, `lib/research/compare/`: `metrics.ts` (a paper's number on our scale: percent to fraction, error to accuracy, each conversion said), `interval.ts` (mean and 95% t-interval of repeated runs; none for one run), `checklist.ts` (§4.3's items: dataset, split, metric, model, preprocessing, augmentation, budget, evaluation, with runs and hardware shown and not compared; Matches, Differs with both values, Unknown), `compare.ts` (the verdicts Matches, Close, Below, Above, only where nothing that must match differs; otherwise both numbers and the reasons, no difference; what the paper does not say is listed as assumed; the paper's own spread counts).
- **The benchmark registry**, `lib/research/datasets/registry.ts`: MNIST, Fashion-MNIST, CIFAR-10, CIFAR-100 and SVHN with the aliases papers use, the official split sizes, the Hugging Face id, and commonly used normalisation constants labelled as such. Exact alias matching; near names are offered for confirmation and never taken as a match. **The sources' revisions and licences are recorded as `null` and `verified: false`:** checking them needs the network and is the plan's Phase 0; a test holds the entries to not claiming otherwise.
- **Schedules (§4.5)**: `scheduler` gains `multistep` (milestones in epochs, multiplier) and `cosine` (floor), in the configuration, validation (milestones whole numbers, increasing, before the last epoch; a floor not above the rate), the PyTorch project (`MultiStepLR`, `CosineAnnealingLR`) and the browser runtime (`browserRuntime.mjs` kept identical to the template).

**Not built, and why** (Phase 1 and Phase 2's screens were built on 27 November, see §15).
- **Phase 0**: the gold corpus of 15 papers with hand-written gold cards, the baseline extraction measurement, and the verification of registry sources and licences. They need real papers, a provider key and the network, and the claims in §11 that depend on them (accuracy figures, which papers work as demos) cannot be made.
- **Phase 1**: the reported-results extraction stage, its reconciliation, the Review UI, the structured dataset identity in the experiment and the experiment card. The comparison takes a reported result and a protocol as plain data; nothing yet fills them from a paper, or from the person typing them in.
- **Phase 2's screens**: the "Paper vs. ours" table in Results, run groups ("Run 3 seeds"), the Dashboard figure, the `REPRODUCTION.md` section and the ladder rung.
- **Phase 3, the rest**: the Data Hub import of a registry entry, image binding, browser image runs, kernel data by reference, **augmentation** (flip, pad and crop, normalisation) and the `pad_channels` operation (D5). Without augmentation and `pad_channels` the flagship ResNet-20 would be a different experiment from the paper's, and the checklist would say so.
- **Phases 4 to 6**: editable variants (they wait for M3's shared core, as D8 decided), the simple-baselines battery, the demo papers, the published extraction evaluation.

## 15. Extraction and screens (27 November 2026)

- **The stage** `results` (`extraction/prompts/stages.ts`, prompt for reported numbers only, with its own schema `reportedExtractionSchema`; the other stages and their cache entries are unchanged). Quotes are aligned and checked like every other.
- **Kept beside the specification**, in `research:paper:<project>:<session>` (`lib/research/paper/store.ts`), not in it: confirming a number must not make the generated project out of date. `facts.ts` merges readings without undoing what a person confirmed, rejected or typed; primary and supplement only.
- **Review**: `PaperFactsPanel.tsx` (confirm, correct, reject, add; how the paper measured) and the **experiment card** with a status per line, exportable as Markdown (`card.ts`).
- **Results**: `PaperComparisonPanel.tsx` ("Paper vs. ours": difference and verdict only when comparable, the checklist, what was assumed), **Run 3 seeds** (`execution/seeds.ts`, a group with seeds s to s+2; both runners take a frozen configuration), the **Compared with the paper** rung, the table appended to `REPRODUCTION.md` and `research/paper.json` in the Research ZIP (restored on import).
- Not built: the structured dataset identity from the registry (the person states which dataset the bound data is), PDF export of the card, the Dashboard figure, Phases 0, 3 (images, augmentation), 4, 5 and 6. Reported-result recall and precision on real papers is not measured (it needs a corpus and a provider key).
- Tests: `__tests__/research/paperFacts.test.ts`. In a browser on 27 November only the presence of the paper facts panel on Review and the comparison section on Results was checked (the tutorial specification has no paper); confirming reported numbers, the experiment card and Run 3 seeds were not clicked, and no real provider call was made for the new stage.

## 16. Real papers with a local model (27 and 28 November 2026)

Two models through Ollama on an RTX 3050 6 GB, as a Custom OpenAI-compatible provider: `qwen2.5:7b` and the larger `qwen3.5:9b`. Papers: the module's CC0 sample (its answer is known), Network in Network (arXiv 1312.4400), ResNet (1512.03385), dropout (1207.0580) and Fashion-MNIST (1708.07747). Re-run with `__tests__/live/researchLocalModel.live.test.ts`.

**At the start** none of the three papers tried got past the first stages with the 7B model. **Now** both models complete every stage of all five papers with no failed request; the slowest call took 136 s of 600.

**Fixed for every provider** (tests: `__tests__/research/compactEvidence.test.ts`, `pdfLines.test.ts`):
- Stages sent only the lines holding their keywords (half sentences, never table rows); now whole pages. The request carried several times its own text; now `[blockId, text]`, with the address put back by the server. A quote over two lines is split into exact references. Output outside a stage's scope is dropped. Batches are capped at 500 blocks. Review warns when a number is not in its quote.
- The PDF reader compared one piece's top with the next one's baseline, so pieces of one line were never joined ("0", ".", "798"), and it read a one-column page with a centred table as two columns, cutting every row. Both fixed (the Data Hub's PDF import uses the same reader).
- One experiment with an incomplete network threw away the whole analysis. It is kept, listed after the complete ones, and blocked from generation.

**Only for a model on this machine or network** (`lib/research/extraction/local.ts`, `lib/ai/providers/transport.ts`; hosted providers are unchanged): numbered lines with table rows rejoined; a small answer shape for each stage under a strict JSON schema at temperature 0; every value looked for in the line it names, and left out and listed in Review when it is not there (nothing fails the analysis for it); reported results chosen by a tag on each number that code found written as a score, so no value is retyped, filed under the dataset the table's column is headed with, else the one its caption or sentence names; no request or token cap. Review lists what was left out in its own section.

**What the larger model showed** (each fixed; tests in `__tests__/research/providers.test.ts`, `localReading.test.ts`, `imageTransport.test.ts`):
- It thinks before answering unless told not to. As the app asked, it spent 4 minutes on a three-line question and returned nothing, and Settings' connection test failed. Requests to a local server that need a whole answer now carry `reasoning_effort: "none"`, dropped and re-sent if a server refuses the field. Copilot chat is left as it was.
- With the instruction only before the paper it answered "no experiments" to the sample. The step is now said again after the lines.
- A schema constraint is not shown to the model: without the schema also in words it left the dataset, split, label and classes empty and called three of four figures "unknown". The words are now sent, except for picking results, where they made **both** models pick far fewer.
- Page reading ran into the 120-second limit. For a local server it now has 600, reads one page at a time and is not capped.
- Passed the value check and should not have: a split fraction worked out from image counts, another experiment's dataset name, a "target column" for pictures, a final learning rate read as the step multiplier, ".1" read out of "Sec.3.1". Rejected now.
- About half of Fashion-MNIST's two-column table was filed under the wrong dataset (also with the 7B model, unnoticed until now). A column headed by a dataset now decides, and a number whose column no experiment covers is left out and counted.

**Measured** on one full run per model, the results step and the checks re-applied to the saved answers after the last changes:

| Paper | `qwen3.5:9b` | `qwen2.5:7b` |
|---|---|---|
| CC0 sample | network, settings, split, figures all right; project generates; 1 min | the same; under 1 min |
| Network in Network | 5 of 5 headline results; 6 min | 5 of 5; 4 min |
| ResNet | 7 of 7; the stated ImageNet and CIFAR-10 settings (one batch size in conflict); 13 min | 7 of 7; learning rate and optimizer missing, and ImageNet given CIFAR-10's batch size with no conflict shown; 7 min |
| Dropout | all 5 of its own; 5 to 8 settings per experiment; 10 min | all 5 of its own; 1 setting for three of the four experiments; 4 min |
| Fashion-MNIST | 196 table values, those judged all under their column's dataset; 8 min | 92: it lists no MNIST experiment, so that column is left out; 4 min |

Fashion-MNIST has no "headline found" figure: its values recur across rows, so the earlier "4 of 6" counted look-alikes. On ResNet and dropout one mention each is still filed under the wrong experiment. Page reading with `qwen3.5:9b` (it reads images; the 7B model does not), one page of ResNet: 34 of 35 decimal numbers, none invented, 97 s.

On the 6 GB card, `qwen3.5:9b` fits 17 of its 33 layers by default and writes about 8 tokens a second; with `LLAMA_ARG_MMPROJ_OFFLOAD=0` and `LLAMA_ARG_FIT_TARGET=256` it fits 28 and writes 17.

**What neither model does**, and the app does not pretend to: no real paper yields a network that can be generated. Network in Network never states its filter counts, ResNet describes its CIFAR network by a formula (6n+2 layers) and needs `pad_channels` (§4.5), and dropout's network sizes are in a figure. The reading of which layers there are is rough, some listed numbers are other things (a table of comparisons), and settings from one section are sometimes given to another experiment too (shown as a conflict when they differ), which is why each is confirmed by a person.

**Open.** The same papers with a hosted provider; the gold corpus of §4.8; whether the hosted path should also leave out a bad value rather than fail (kept as it was: it is deliberate and tested); other local servers than Ollama.

## 17. Confirm, card and seeded repeats in the signed-in Studio (29 November 2026)

With `qwen3.5:9b`: a paper read in the browser (7 minutes), a number confirmed against its quote, the experiment card, its Markdown export, the run, Paper vs ours and Run 3 seeds all worked. Fixed: a converted score showed as 0.36700000000000005. Seen and left as designed: "Matches the paper" was shown while the 95% interval ran from 0.02 to 0.62 (24 held-out rows); the rule compares the point estimate, so on small test sets the verdict says more than the data does.

## 18. Picture datasets and augmentation (29 November 2026)

**Binding pictures** (browser runs): a Data Hub picture table (`media_ref`, `label`, optional `split`) can be bound to an image experiment. Each picture is read at the model's input size (resized; grey by PIL's weights for one channel) and its pixels are copied into the project, so the run reads exactly what was bound. A split without validation rows gives a seeded tenth of each class's training rows to validation, and says it is DLWAY's choice. The class order is read from the training rows. Within the 16 MB binding limit (about 14,000 pictures at 28 × 28 grey, 4,000 at 32 × 32 colour); past it the binding is refused rather than sampled silently (`lib/research/execution/images.ts`). Native runs read image folders as before.

**Augmentation:** *Random horizontal flip* and *Random crop after zero padding* in Configuration, for picture experiments; applied to training rows only, in both templates (drawn from the seed and the epoch). Older configurations without them stay valid. Not extracted from the paper; not part of the comparability checklist yet.

Not built: the registry's Hugging Face import, data by reference for kernels, browser runs on a GPU backend, per-channel normalisation (the existing per-pixel standardisation applies), `pad_channels`. Tests: `__tests__/research/pictures.test.ts` (browser run on bound pictures; native run with augmentation). Not clicked in a browser.

## 21. The rest (30 November 2026)

- **Registry checked** against Hugging Face: exact revisions, licences as the source states them, split sizes, and the SHA-256 of each Parquet file. **Get this dataset** (Generate) opens the Data Hub's Hugging Face import on it.
- **`pad_channels`** (D5): shapes, PyTorch, TensorFlow.js (built-in layers only, so the saved model loads anywhere), the diagram and the extraction prompt; the two give the same numbers (`__tests__/research/padChannels.test.ts`).
- **Normalisation:** pictures may be normalised per pixel (mean and deviation), by the per-pixel mean only, or per colour channel with written or computed values; parity tested against the generated Python.
- **Augmentation from the paper:** `augmentFlip`, `augmentCrop` and anything else (kept in the paper's words, which makes the comparison *Differs*); a local model's flips and crops are read by code from the quoted lines. The comparison now says what a run actually did (it used to say no augmentation).
- **GPU browser runs:** device `gpu` trains full browser runs with WebGL (not WebGPU), recorded with the run; Verify expects same-GPU tolerance.
- **Kernel data by reference:** a PyTorch picture experiment can name a registry benchmark; the machine downloads the pinned files, checks their hashes, caches them under `~/.dlway-research/datasets`, uses the official test set and a seeded validation share (`__tests__/research/datasetSource.test.ts`).
- **Simple baselines** (§4.7), run in a worker on the experiment's split; logistic regression, MLP and CNN in TensorFlow.js, linear regression solved exactly, the random forest written in `lib/research/baselines`. Shown apart; added to `REPRODUCTION.md`.
- **Card as PDF**, and a **Dashboard figure** of comparable numbers with error bars from repeated runs only.
- **Editable variants** (§4.6): *Edit as a variant* opens the network in the Model Builder; *Add as experiment* brings it back (layers outside Research's set are named). Compared as another model beside the paper and our reproduction. Runs of an unchanged experiment now survive later specification revisions.
- **Left:** the 15-paper gold corpus and gold cards, `research-extraction-eval.mjs` against it, the demo papers (D3). They need a person's judgement of what each paper says; nothing in the code waits for them. Calibration of verdict thresholds on small test sets (§17) is also left.
