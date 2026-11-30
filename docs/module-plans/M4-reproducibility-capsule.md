# M4 — Reproducibility capsule and "Verify"

**Status:** Phases 0 to 4 and 6 built (24 November 2026); Phase 5 (calibration) measured on one laptop on 26 November (tolerances set from it); capsules for pipeline training steps and Fine-Tune kernel runs added on 29 November (§18). See [§15](#15-implementation-status-24-november-2026). The rest of this document is the plan as written.

**Written:** 31 October 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M4 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026). "Every run saves a capsule: dataset hashes, preprocessing graph, code, env lock, seeds, hardware/CUDA, git commit, metrics and weights. The project format *is* the capsule. 'Verify' re-runs and diffs metrics within a tolerance, and a short Methods paragraph and model card are auto-generated." Priority P0 (v1), effort M for v1 and L with model cards. Risk Medium: GPU nondeterminism, "so promise tolerance, not bit-exactness". The report positions it against Code Ocean's compute capsules: "local, free and one-click".

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [What stands in the way](#3-what-stands-in-the-way) · [Options](#4-options-considered) · [Design](#5-design) · [Phases](#6-phases) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Effort](#11-effort) · [Demo and claims](#12-demo-and-claims) · [Relation to other modules](#13-relation-to-other-modules) · [Files](#14-file-map)

---

## 1. Summary

**What "verify" means here, so it is not confused with M9.** M4 answers "if this run is done again from what was recorded, does it give the same result?". That is reproducibility of *our own* run. Whether a run matches a *paper's* published numbers is M9 (Paper → Baseline) and a different claim. Research already keeps the two apart ("generated, executed and reproduced are tracked as three separate claims", [docs/research.md](../research.md)).

**What exists:**
- **Research runs are already capsules.** They have a frozen `run.json` with spec, config, code and data hashes, environment, metrics, predictions and checks. They can't be overwritten. They export and import as a ZIP.
- **Builder runs record part of a capsule:** the design snapshot, the dataset version, epoch history and the model.
- **Pipeline runs** record a frozen revision hash and per-step input hashes.
- **Dataset versions** are content-addressed, and **recipes** carry content-hashed lineage.
- **Two model-card generators** exist: classical models, and deployed models.

**What's missing:**
- **Nothing can re-run a recorded run and compare.** No "Verify" anywhere.
- **Browser training is not repeatable even on the same machine.** Weight initialisation and per-epoch shuffling draw from `Math.random`, dropout is unseeded, and no seed is recorded. A Verify today would "fail" on every neural run for reasons that have nothing to do with the user's work.
- **A Builder run doesn't record the environment:** not the backend (WebGL/WebGPU/WASM/CPU), the GPU, the DLWAY version or the git commit. It also doesn't record **the exact code it ran**: the `generatedCode` asset holds only the latest code for a design, overwritten on each edit.
- **No Methods paragraph** is generated, and no model card exists for neural Builder models outside Deployment.

**The plan:**
1. **Make browser runs repeatable** (Phase 0). Add a seed in the training settings; seed the initialisers, dropout, split and shuffle; record the backend. Classical models are already seeded.
2. **One capsule schema for every kind of run.** Builder (TF.js and classical), Research, and later Fine-Tune, pipelines and M3's native runs. It is captured when a run starts and finishes, hashed, and shown in the run's details. **It is the same document as M3's `run.json`**, extended: the report's "the project format *is* the capsule".
3. **Verify:**
   - Check the preconditions: the data version's hash matches, the code is present, and the environment differences are listed before anything runs.
   - Re-run **the exact stored code** on the same data version with the same seed and settings.
   - Compare curves, final metrics, held-out predictions and (where the backend allows) the weights' hash.
   - Give a verdict: **Identical**, **Reproduced within tolerance**, **Not reproduced**. The difference table and the likely causes come from the environment diff, never a guess.
   - Store the result as a verification record and a badge on the run.
4. **Capsule export/import.** One run as a self-contained ZIP: design, code, data version, settings, environment, results, weights, Methods and card. Someone else can **Verify it in their own browser** with nothing installed. That is the "Code Ocean, but local, free and one-click" claim.
5. **Methods paragraph and model card.** Generated from the capsule by template, in Markdown and LaTeX. Every number comes from the record, and anything not recorded is said to be not recorded. The deployment card generator is reused for neural models.

---

## 2. Where we are

### 2.1 What each kind of run records

| Run kind | Identity and inputs | Code | Data | Seed | Environment | Results | Weights | Re-runnable? |
|---|---|---|---|---|---|---|---|---|
| **Builder, TF.js** (`trainingRun` asset, [modelSaving.ts](../../lib/ml/modelSaving.ts) `runMetadata`, [runContext.ts](../../lib/ml/runContext.ts)) | graph id; **design snapshot** (nodes, connections, training settings) taken at start; lineage inputs | ✗ not recorded (`generatedCode` asset = latest per design, overwritten; `useBuilderGraph.ts:636-640`) | dataset asset id, `dataVersionId`, version number | ✗ none. Initialisers and shuffles use `Math.random`; split seed hard-coded 42 (`tfCodeGenerator.ts:457, 804-806`) | ✗ none (the worker knows the backend: `tfjs-worker.js:53`) | epoch history, last metrics, duration | the `modelArtifact` (OPFS blob by content hash) | The queue can run "the design as it was", but it regenerates the code |
| **Builder, classical** (in-browser JS) | as above | ✗ | as above | ✓ `DEFAULT_CLASSICAL_SEED = 42`, recorded in the model file (`classicalCodeGenerator.ts:2306`; `modelCard.ts` prints it) | ✗ | as above + evaluation records | model file | as above |
| **Research** ([schemas.ts](../../lib/research/schemas.ts) `runSchema`; [templates/native.ts](../../lib/research/generation/templates/native.ts), [templates/browser.ts](../../lib/research/generation/templates/browser.ts)) | spec, generation, experiment ids; **specHash, configHash, codeHash, dataHash** | ✓ frozen generation files | ✓ dataHash checked on resume and evaluate (`native.ts:169, 236`) | ✓ config seed; torch/numpy/python/CUDA RNG seeded and checkpointed | partial: `{python, torch, numpy, device}` (no GPU name, CUDA, driver, deterministic flags) | history, metrics, confusion, predictions (≤ 100,000), checks | checkpoint / `model.json` + `weights.bin`, hashed artifacts | ✓ by hand; no Verify |
| **Pipelines** ([types.ts](../../lib/pipelines/types.ts) `PipelineRun`, `NodeRun`) | `revisionId` (frozen), `runtimeFingerprint = revision.contentHash` (`coordinator.ts:252`), `resolvedInputManifest`, per-node `resolvedInputHashes` | ✓ revision | ✓ artifact references | per-step config | ✗ | per-node outputs, metrics.json in the folder mirror | artifact refs | partly (re-run a revision); Compare runs exists |
| **Fine-Tune kernel** ([records.ts](../../lib/fineTune/kernel/records.ts)) | hyperparams, base model, kernel label/provider/folder | script generated, not stored per run | dataset asset id | Trainer default | kernel pre-flight facts (GPU, packages) are shown, not stored per run | progress, result | adapter bundle | no |

### 2.2 Pieces to build on

| Piece | Where | Use in M4 |
|---|---|---|
| Content-addressed blobs | `lib/dataHub/storage/opfs.ts` (`putBlob`, `getBlobByHash`) | store run code and prediction fingerprints by hash |
| Dataset version identity | `DatasetVersion.treeId` = hash of sorted (path, blobHash) (`lib/dataHub/model/types.ts:326`) | data identity in the capsule; precondition for Verify |
| Recipe lineage | `lib/dataHub/transform/recipeStore.ts` (content-hashed) | "preprocessing graph" section |
| Fitted preprocessing | `lib/ml/fittedPreprocessing.ts` | pipelines' fitted statistics, referenced by id and hash |
| Canonical hashing | `lib/research/hash.ts` (`canonicalJson`, `sha256`, `fingerprint`) and its Python twin | capsule hash; M3 moves it to `lib/portable/hash.ts` |
| App version | `public/version.json` (`version`, `commit`, `buildTime`, written by the versioning workflow) | which DLWAY made the run |
| Git | `lib/git-service.ts` (isomorphic-git: `getStatuses`, `getLog`, `resolveRef`) | commit and dirty state of the project, when it has a repository |
| GPU adapter | `hooks/use-gpu-adapter.ts` (vendor, architecture, description, dedicated/integrated) | browser hardware |
| Training queue | `lib/studio/trainingQueue.ts`: "an entry is a complete description of one run, copied when it was asked for" | the vehicle for a Verify run |
| Research archive | `lib/research/portability/archive.ts` (ZIP with size and path checks, ZIP64/encryption refused) | the capsule ZIP's reader and writer rules |
| Model cards | `lib/ml/modelCard.ts` (classical, prints the seed); `lib/deploy/card.ts` (`modelCardMarkdown(manifest, app, facts)`, "whatever was not recorded is said to be unknown") | card generation |
| Compare | `components/studio/ml/CompareModelsDialog.tsx`; `components/studio/pipelines/editor/CompareRunsDialog.tsx` | comparison table styling and metric lists |
| Governance | `lib/governance/assets.ts` (certification with requester and approver; goes stale when the asset changes) | show verification status where certification is decided |

---

## 3. What stands in the way

| # | Obstacle | Evidence | Consequence |
|---|---|---|---|
| O1 | **Unseeded browser training.** TF.js initialisers are named by string (`kernelInitializer: 'glorotUniform'`), which draws from TF.js's default random source. Dropout has no seed. The per-epoch shuffle uses `Math.random` (`tfCodeGenerator.ts:804-806`). `model.fit({ shuffle: true })` uses TF.js's own unseeded shuffle. | `tfCodeGenerator.ts:110-112, 121-126, 161, 804-806, 863, 942` | Two runs of the same design differ from the first step. Verify needs Phase 0. |
| O2 | **The code that ran is not kept.** | `useBuilderGraph.ts:636-640` | Verify after an edit, or after a DLWAY update that changes code generation, cannot run the same code. The capsule must store the code text (by hash). |
| O3 | **GPU arithmetic differs across devices**, and between WebGL and WebGPU. Floating-point reductions are ordered differently, and WebGL may use 16-bit textures on some mobile GPUs. | TF.js backends; report §11 | "Identical" can only be expected on the same backend and device. Elsewhere the verdict is tolerance-based, and the tolerance is calibrated (Phase 5). |
| O4 | **Environment isn't recorded.** | §2.1 | The verdict cannot explain a difference without it. |
| O5 | **Data may be gone.** A version can be deleted or archived to disk; a Kaggle/HF source can change upstream. | Data Hub storage manager, `.dlway` archive | Verify checks `treeId`, and the content hash where the blobs are present, *before* running. It offers "Restore from archive" or "Import the capsule's data" when the data is missing. |
| O6 | **Research's run schema is strict** (zod `.strict()`, schemaVersion 1). | `schemas.ts:123-135` | Additions are optional fields only (as in M7). |

---

## 4. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. A capsule document per run (extends M3's `run.json`), Verify as a queued re-run of the stored code** | One schema, captured at start and end; Verify reuses the training queue | **Recommended.** Builds on what each run kind already records, and aligns with M3. |
| B. Capture the whole project at each run (snapshot every asset) | Maximal | Too large, and most of a project is irrelevant to one run. A capsule names its inputs by hash, and the export copies only those. |
| C. Container or VM capsules (Code Ocean style) | Exact environment | Not possible in a browser, and against "zero install". The environment is recorded and compared instead, and the M3 runner's `requirements.lock.txt` covers native runs. |
| D. "Verify" = recompute metrics from saved predictions | Cheap | Doesn't re-run anything, so it only checks that the arithmetic agrees. Kept as an instant pre-check ("metrics consistent with stored predictions"), not as Verify. |

---

## 5. Design

### 5.1 The capsule

A capsule is a JSON document, `capsuleVersion: 1`, validated by zod (`lib/repro/capsule/schema.ts`). Large parts live in OPFS by content hash and are referenced, never inlined.
- **Before M3:** stored in the run asset's metadata as `metadata.capsule`.
- **After M3:** it is the run folder's `run.json` (the M3 run schema gains these sections, additively).

```jsonc
{
  "capsuleVersion": 1,
  "run": { "id": "trainingRun_…", "kind": "builder-tfjs" | "builder-classical" | "research" | "pipeline-step" | "finetune-kernel" | "native-pytorch",
           "projectId": "…", "startedAt": …, "finishedAt": …, "status": "completed" | "stopped" | "failed",
           "verifyOf": null | "trainingRun_…" },                       // set on a Verify run
  "design": { "modelGraphId": "mg_…", "snapshot": { "blob": "sha256:…" }, "graphHash": "sha256:…",
              "summary": { "layers": 9, "parameters": 421642, "trainable": 421642 } },     // parameters from M1's engine
  "code": { "filename": "generated_model.js", "blob": "sha256:…", "hash": "sha256:…", "generator": "tfCodeGenerator@<app version>" },
  "data": {
    "datasetId": "ds_…", "name": "fashion-mnist", "versionId": "dsv_…", "versionNumber": 3,
    "treeId": "…", "contentHash": "sha256:…", "rows": 70000, "columns": 785,
    "features": ["…"], "target": "label", "classes": ["…"],                        // as the run used them (C6 of M3)
    "split": { "method": "stratified", "seed": 1234, "validationShare": 0.2, "assignmentHash": "sha256:…" },
    "lineage": [ { "kind": "recipe", "id": "…", "hash": "sha256:…", "steps": 7 }, { "kind": "fittedPreprocessing", "id": "…", "hash": "…" } ],
    "source": { "kind": "kaggle" | "huggingface" | "file" | "database", "ref": "…", "fetchedAt": … }
  },
  "training": { "settings": { …TrainingSettings… }, "seed": 1234, "deterministic": true,
                "effective": { …final settings after M7 recoveries… } | null, "recoveries": [ … ] },
  "environment": {
    "dlway": { "version": "1.47.9", "commit": "c31279a", "buildTime": "…" },
    "runtime": "browser" | "kernel" | "native",
    "browser": { "brands": "Chrome 154", "platform": "Windows", "deviceMemoryGB": 8 },
    "tfjs": { "version": "4.22.0", "backend": "webgpu", "flags": { "WEBGL_PACK": true, … } },
    "gpu": { "vendor": "nvidia", "architecture": "ampere", "description": "NVIDIA GeForce RTX 3050 Laptop GPU", "kind": "dedicated" },
    "python": null | { "version": "3.11.9", "packages": { "torch": "2.14.1+cu132", … }, "cuda": "13.2", "device": "…", "deterministicAlgorithms": false }
  },
  "project": { "git": null | { "head": "1a2b3c4", "dirty": false, "branch": "main" } },
  "results": {
    "history": [ { "epoch": 1, "loss": …, "accuracy": …, "valLoss": …, "valAccuracy": … } ],
    "metrics": { "loss": …, "accuracy": …, "valLoss": …, "valAccuracy": … },
    "evaluations": [ "evaluationRun_…" ],
    "predictions": { "rows": 1000, "blob": "sha256:…", "hash": "sha256:…" } | null   // held-out rows: row id, predicted, scores
  },
  "artifacts": { "model": { "assetId": "…", "blob": "sha256:…", "weightsHash": "sha256:…" } },
  "hash": "sha256:…"            // canonical JSON of everything above except volatile fields (timestamps, ids, verifyOf)
}
```

**Rules:**
- Captured in two steps. `capsuleStart` records design, code, data, settings, seed and environment when the run starts, inside `RunContext`, which already exists for exactly this "fixed at the moment it starts" purpose. `capsuleFinish` adds results and artifacts.
- The capsule's `hash` covers what determines the result. Two runs with the same hash *should* give the same result; that is what Verify tests.
- **Prediction fingerprint:** at the end of a run, the model's predictions on up to 1,000 held-out rows (row id, predicted class or value, scores; about 100 KB at most) are stored as a blob. Verify compares at the prediction level as well as the metric level. The size cap is decision D5.
- **Never invented:** a field the runtime can't know is `null` with a reason (`"unknown: not recorded before capsuleVersion 1"`), never filled with a default.
- **Old runs:** runs made before M4 get a *partial* capsule built from their existing metadata, with `capsuleVersion: 0` and the missing sections marked. They can be shown, and a Verify of them says "this run did not record its code or seed; Verify will run today's code with a new seed and can only say whether the result is similar".

### 5.2 Phase 0: making browser training repeatable

| Change | Where |
|---|---|
| `TrainingSettings.seed: number \| null`. A new run gets a fresh random seed, **recorded**, unless the person pins one (D2). This also settles M3's D6. | `components/studio/builder/types.ts`, Train dialog |
| Every weighted layer gets seeded initialisers: `kernelInitializer: tf.initializers.glorotUniform({ seed: s(nodeId, "kernel") })`, where `s` is a stable 32-bit hash of (run seed, node id, slot). Seeds therefore don't shift when a layer is added elsewhere. | `tfCodeGenerator.ts` `initArgs` |
| `tf.layers.dropout({ rate, seed: s(nodeId, "dropout") })` (TF.js dropout accepts a seed) | `tfCodeGenerator.ts:160-163` |
| Split: the in-code seed 42 becomes the run seed (the shared split function M3 extracts). The assignment's hash is reported. | `tfCodeGenerator.ts:452-460` |
| Shuffle: `model.fit({ shuffle: false })` with an explicit per-epoch permutation from a seeded generator (mulberry32 of seed + epoch), applied before each epoch. Replaces `Math.random` (`:804-806`) and TF.js's internal shuffle. | `tfCodeGenerator.ts:804-806, 863, 942` |
| The worker reports `tf.getBackend()`, `tf.version.tfjs` and the relevant `tf.env()` flags at run start. The run console records them into the run context. | `public/tfjs-worker.js`; `lib/studio/runConsole.ts` |
| A "Repeatable on this device" check in tests: two Node runs (TF.js CPU) of the same seed give identical weights; different seeds differ. | `__tests__/builder/determinism.test.ts` |

Classical models already seed every draw (`DEFAULT_CLASSICAL_SEED`). Phase 0 only routes the run seed into them instead of the constant.

### 5.3 Verify

**Where:** a **Verify** button on a run in:
- the Builder's Runs tab (`RunsPane.tsx`);
- Research's Results stage, for any frozen run;
- (v1.1) pipeline run details and Fine-Tune kernel runs (D7).

**Step 1: preconditions**, shown before anything runs, in a dialog:

| Check | Pass | Fail → what the dialog offers |
|---|---|---|
| Data version present, `treeId` matches; blobs hash to the recorded `contentHash` (hashing is streamed and shows progress for large versions) | ✓ | "The data for this run is gone or changed." → Restore from archive (`.dlway` archive in the folder) · Import the capsule's data (capsule ZIP) · Cancel |
| Code blob present and hashes to `code.hash` | ✓ | Old run without code (capsule v0) → "Run today's code instead", labelled in the result |
| Design snapshot present | ✓ | — (always present since Phase 2 of the persistence plan) |
| Environment comparison | a table of differences: DLWAY version, TF.js version, backend, GPU, browser, Python packages | Not a failure: it sets the **expected verdict** (§5.4) and is shown as such |
| Runner free | — | queued behind the current run (training queue) |

**Step 2: the re-run.** A training-queue entry is built from the capsule, not from the current design:
- the stored code (by hash), the dataset version, the seed and the settings;
- `verifyOf = <original run id>`, `role: "verification"`.

The run trains like any other and is shown in the Runs tab, grouped under its original. Its model is kept as an asset with `role: "verification"`, hidden from model pickers by default (deployment, scoring), so a verification never becomes "the newest model" by accident.

**Research:** a fresh run of the same generation and effective configuration with a new run id, as Research's own rules require ("Frozen completed runs cannot be overwritten"):
- **Browser (TF.js CPU) runs** are expected **Identical**.
- **Native runs** on the attached kernel are compared with the policy below. `torch.use_deterministic_algorithms(True)` plus `CUBLAS_WORKSPACE_CONFIG` are recorded when the config asks for determinism (an added Research parameter, default off because it is slower).

**Step 3: comparison**, in `lib/repro/verify/compare.ts`, pure and tested:

| Compared | How |
|---|---|
| Weights | `weightsHash` equal → **Identical**, and nothing else needs comparing |
| Final metrics | per metric: absolute and relative difference against the tolerance (§5.4) |
| Curves | per epoch, the largest difference of loss and validation metrics; the first epoch where they part |
| Predictions on the fingerprint rows | agreement (share of rows with the same predicted class), mean absolute difference of scores (or of values, for regression) |
| Evaluation records | the same metrics recomputed on the same held-out rows (`lib/ml/evaluation.ts`, `metrics.ts`) |
| Instant pre-check | stored metrics recomputed from stored predictions (Option D): catches a capsule that disagrees with itself |

**Step 4: verdict and record.** A `runVerification` asset (a new `ProjectAssetType`) with the original and verification run ids, the environment diff, the tolerance used, every comparison and the verdict:

| Verdict | Condition | Badge |
|---|---|---|
| **Identical** | weights hash equal | ✓✓ "Identical" |
| **Reproduced** | every compared number within tolerance | ✓ "Reproduced within tolerance" |
| **Not reproduced** | anything outside | ✗ "Not reproduced", with the diff table and the **causes the environment diff supports**, e.g. "backend changed from WebGPU to WebGL", "DLWAY version changed (code differs: see diff)", "this run recovered from out-of-memory (M7), BatchNorm present". |
| **Could not run** | precondition failed | — |

The badge appears on the run in the Runs tab, in Research's reproduction ladder (a new "Verified" rung, distinct from "Reproduced the paper"), on the model's card and in the capsule export. Governance shows it beside a certification request (it does not grant certification; D8).

### 5.4 Tolerance policy

The expected verdict comes from the environment diff, and the default tolerance from the expected verdict. The person can widen or tighten it in the dialog, and the value used is recorded.

| Situation | Expected | Default tolerance |
|---|---|---|
| Same backend **CPU** or **WASM**, same TF.js, same code, seeded | Identical | exact (weights hash) |
| Same backend WebGL/WebGPU, **same GPU** (adapter description equal), same TF.js, seeded | Identical or within 1e-6 | metrics ± 1e-4 abs; agreement ≥ 99.9 % |
| Same backend, **different GPU** | within tolerance | accuracy-type ± 0.01 abs; loss ± 2 % rel; agreement ≥ 98 % |
| **Different backend** | within tolerance | as above, ×2 |
| Native PyTorch, `deterministicAlgorithms: true`, same GPU and versions | Identical | exact |
| Native PyTorch otherwise | within tolerance | as "different GPU" |
| Different DLWAY code generator output, or capsule v0 | similar only | as "different backend"; verdict text says the code differed |

The defaults are placeholders until **Phase 5 calibrates them**. Measure the actual spread between devices on the reference laptop (Intel UHD integrated, RTX 3050 dedicated, CPU backend, WASM) and one other machine, for the nine templates, then set each default to cover what was measured with headroom. With M5's multi-seed runs available, the tolerance can be "within the 95 % interval of the seeds" instead. That integration is a v1.1 item.

### 5.5 Capsule export and import

- **Export** (Runs tab, Research Results, command palette) writes `<model>-<run date>.dlway-capsule.zip`:

  ```
  capsule.json                    the capsule (§5.1)
  code/generated_model.js         the code that ran (by name; hash in capsule.json)
  design/graph.json               the design snapshot
  data/<dataset>-v<N>/…           the dataset version's files (same layout as M3's dlway/datasets/), when ≤ the size cap
  model/model.json                the trained model (TF.js artifact) — or weights.safetensors for native runs
  predictions.json                the fingerprint rows
  METHODS.md, methods.tex         §5.6
  MODEL_CARD.md                   §5.6
  README.txt                      what this is, and how to verify it (open DLWAY → Import capsule → Verify)
  ```

- **Rules:**
  - The writer and reader rules are the Research archive's: classic ZIP, no ZIP64 or encryption, safe paths, size checks before decompression. The cap is 2 GB with data, and data over the cap is left out with `storage: "external"` and its source reference, as in M3's size policy.
  - Optional parts can be left out at export: data (when private), model, PDFs. The capsule then says what was left out.
- **Import** creates a project named after the capsule, or adds into the open one:
  - the design becomes a `modelGraph` (marked "from capsule");
  - the data becomes a dataset with that exact version (its hash checked);
  - the run becomes a `trainingRun` with its capsule;
  - the model becomes a `modelArtifact`.
  
  **Verify** is offered straight away. This is the "someone else can check it, in their browser, with nothing installed" path.
- **M3 alignment:** a capsule ZIP is a single-run portable project (M3's `dlway.json` + one design + one dataset version + one run folder). After M3 lands, the exporter writes M3's layout plus `capsule.json`, so the Desktop and the Python runner can verify a native capsule with `runner/train.py --run …` and the same comparison.

### 5.6 Methods paragraph and model card

**Methods** (`lib/repro/methods.ts`): a template, not a language model (D6), so every sentence can be traced to a field. Output in Markdown and LaTeX (IEEE-style paragraph, numbers with `\num{}`-free plain formatting). Example from a capsule:

> *We trained a convolutional network (two 3 × 3 convolutional layers with 32 and 64 filters, each followed by 2 × 2 max pooling, then a 128-unit dense layer with dropout 0.5 and a 10-way softmax; 421,642 parameters) on fashion-mnist v3 (70,000 rows; SHA-256 1f3c…; derived from the Kaggle dataset zalando-research/fashionmnist by a 7-step preparation recipe). Rows were split 80/20 into training and validation sets, stratified by class, with seed 1234. Training used Adam (learning rate 0.001, β₁ 0.9, β₂ 0.999, ε 1e-7) with batch size 32 for 10 epochs and categorical cross-entropy loss, in TensorFlow.js 4.22.0 on the WebGPU backend (NVIDIA GeForce RTX 3050 Laptop GPU) in DLWAY 1.47.9. The model reached a validation accuracy of 0.912 (loss 0.251). The run is recorded in capsule sha256:7ac2…; re-running it on the same device gave identical weights (verified 31 October 2026).*

- A sentence whose facts weren't recorded is left out, and a "Not recorded" list follows the paragraph (for example "the data source of v3 was not recorded"), so the author sees what they would be asserting without evidence.
- With M5's multi-seed runs, the results sentence becomes "0.912 ± 0.004 (mean ± 95 % CI over 5 seeds)".
- Research runs keep their `REPRODUCTION.md`, and the Methods paragraph is added to it.

**Model card:**
- **Neural Builder models** (TF.js): reuse `modelCardMarkdown` from `lib/deploy/card.ts`, filling `CardFacts` from the capsule (dataset and version, epochs, trained-at, metrics) plus new optional facts: seed, environment, verification status and capsule hash. The card is then available from the Runs tab, not only from Deployment.
- **Classical models:** `buildModelCard` (`lib/ml/modelCard.ts`), with the capsule's data lineage and verification added.
- The "intended use" and "limitations" sections stay the author's to write. The card says "Not stated" until they do, as it does today.

### 5.7 What the UI shows

- **Runs tab, run details:** a "Capsule" section with the hash (copyable); data version with hash and lineage; seed; environment (backend, GPU, DLWAY version, git commit); code (view, diff against today's generated code); results; the verification badge and history (all Verify attempts with their verdicts); buttons **Verify**, **Export capsule**, **Copy Methods (Markdown / LaTeX)**, **Model card**.
- **Verify dialog:** the preconditions table, the environment diff, expected verdict and tolerance (editable), Start. Then progress (it is a normal run) and the result: verdict, comparison table, overlaid curves of both runs (the existing `RunChart`), prediction agreement, causes.
- **Research Results:** the same capsule section and Verify, plus the ladder rung.
- **Projects → Import:** "Import capsule (.dlway-capsule.zip)".

---

## 6. Phases

Estimates are for one person. The two-person schedule is in §11.

### Phase 0 — Repeatable browser training (≈ 4 days)

1. The changes in §5.2: seed setting, seeded initialisers, dropout, split and shuffle; backend, TF.js version and flags reported by the worker.
2. Determinism tests in Node (TF.js CPU): same seed → identical weights after 2 epochs for the "Simple CNN (MNIST)" template on a small fixture; different seeds → different weights; seeds stable when an unrelated layer is added.
3. Classical runs take the run seed.

*Done when:* two browser runs with the same seed on the CPU backend produce the same weights hash, in tests and in Chrome.

### Phase 1 — The capsule (≈ 1 week)

1. `lib/repro/capsule/schema.ts` (zod), `capture.ts` (`capsuleStart` in `RunContext`, `capsuleFinish` in `modelSaving.ts`), `hash.ts` (canonical JSON hash excluding volatile fields), environment capture (`environment.ts`: version.json, worker report, GPU adapter, `navigator.userAgentData`, git via `git-service.ts` when a repository exists).
2. Code text and prediction fingerprint stored as OPFS blobs; held-out predictions computed at the end of the run in the worker (rows ≤ 1,000).
3. Research adapter (`lib/repro/capsule/fromResearchRun.ts`): a Research `run.json` read as a capsule. Native runtime's `environment` gains GPU name, CUDA version, driver and deterministic flag (additive).
4. Capsule v0 builder for older runs.
5. Runs tab "Capsule" section (read-only).
6. Storage: the storage manager counts capsule blobs under their run, and deleting a run deletes its blobs.

*Done when:* every new Builder and Research run shows a complete capsule whose hash is stable across a reload; an old run shows a v0 capsule with its gaps listed.

### Phase 2 — Verify (≈ 1.5 weeks)

1. Preconditions (`lib/repro/verify/preconditions.ts`), including streamed data hashing.
2. Verify runs through the training queue from the capsule (stored code), with `verifyOf`/`role`, and are kept out of model pickers.
3. `compare.ts` and `verdict.ts` (§5.3–5.4); `runVerification` asset type; badge; history.
4. Research Verify (fresh run of the same generation and config), with the "Verified" ladder rung.
5. UI: the dialog, the result view with overlaid curves.
6. Tests (§7).

*Done when:*
- A CPU-backend run verifies as **Identical**.
- A WebGPU run verified on the same machine is **Identical** or **Reproduced**.
- Changing the data version's contents makes Verify refuse to run.
- A deliberately unseeded run (a test toggle) is **Not reproduced**, with the correct cause shown.

### Phase 3 — Capsule export and import (≈ 1 week)

1. Exporter and importer (§5.5), reusing the Research archive's ZIP rules; optional parts; size policy.
2. Import into a new or the open project, then Verify.
3. Tests: round trip (export → import → Verify = Identical on CPU); tampered files are rejected (hash mismatch); oversize and unsafe paths are rejected.
4. M3 alignment note, plus a test that a capsule ZIP validates as an M3 v1 portable project once M3's schema exists.

*Done when:* a capsule exported in Chrome on one machine imports in Firefox on another and verifies there, with the expected verdict for the backend difference.

### Phase 4 — Methods and model card (≈ 4–5 days)

1. `methods.ts` (Markdown and LaTeX), with the "Not recorded" list; snapshot tests for a classifier, a regressor, a classical model and a Research run.
2. Card: `CardFacts` extended; Runs-tab card for neural and classical models; verification and capsule hash on the card.
3. Research `REPRODUCTION.md` gains the Methods paragraph.

*Done when:* the Methods text for the demo run contains no fact absent from its capsule (a test walks every number in the text back to a capsule field).

### Phase 5 — Calibration on real devices (≈ 3 days)

1. Run the nine templates (those the browser can build after M1's Phase 0) on CPU, WASM, WebGL (Intel UHD), WebGL and WebGPU (RTX 3050), and one other machine. Verify each across pairs and record the spread.
2. Set the default tolerances (§5.4) to cover the measured spread with a margin, and write the measurements into this plan and the Docs page.

### Phase 6 — Docs and demo (≈ 2 days)

A Docs page "Capsules and Verify", a tutorial, and a README paragraph.

---

## 7. Testing

| Level | What | Where |
|---|---|---|
| Determinism | same seed → identical weights (TF.js CPU in Node); seeds stable under unrelated edits; classical runs take the run seed | `__tests__/builder/determinism.test.ts` |
| Capsule | schema; hash stability (volatile fields excluded); v0 builder; Research adapter; environment capture with fakes | `__tests__/repro/capsule.test.ts` |
| Verify logic | preconditions (data missing/changed, code missing); comparison maths; verdict table; tolerance selection from environment diff | `__tests__/repro/verify.test.ts` |
| End to end (Node) | train → capture → Verify via the queue with a Node TF.js worker (`__tests__/helpers/tfNodeWorker.ts`) → Identical | `__tests__/repro/verifyRun.test.ts` |
| Research | browser-target Verify Identical; native Verify under `RESEARCH_PYTHON` with determinism on → Identical | `__tests__/research/verify.test.ts` |
| Archive | round trip, tamper, oversize, unsafe paths, optional parts | `__tests__/repro/archive.test.ts` |
| Methods | text snapshots; every number traced to a field | `__tests__/repro/methods.test.ts` |
| UI | Verify dialog flows; Runs-tab capsule section; CDP smoke `scripts/capsule-verify-smoke.mjs` | `__tests__/components/…`, `scripts/` |

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| GPU backends are not repeatable even on one device (driver scheduling, texture packing) | Medium | Medium | Phase 5 measures it; the verdict falls back to tolerance; the CPU backend gives an "exact" option for small models. |
| Seeding changes training behaviour people are used to | Low | Low | Seeds are new and random by default, so runs still differ from each other unless pinned. Only repeatability changes. |
| Capsule blobs grow storage | Medium | Low | Code ≈ 10–50 KB and predictions ≤ ~100 KB per run; they are counted in the storage manager and removed with the run. Data is referenced, not copied, except in an export. |
| Verify is mistaken for "the paper is reproduced" | Medium | High (for a research audience) | Distinct wording and ladder rungs ("Verified" vs "Reproduced the paper"); §1 of the docs page. |
| A large dataset makes the precondition hash slow | Medium | Low | Streamed hashing with progress; `treeId` checked first (instant); the content hash is cached per version once computed. |
| Older runs can't be verified exactly | Certain | Low | v0 capsules say so, and Verify labels the result "similar only". |

---

## 9. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Where the capsule lives before M3 | **In the run asset's metadata, with blobs in OPFS**, then M3's `run.json` once M3 lands. **Decided 31 Oct 2026: as recommended.** |
| D2 | Seed default for a new run | **A fresh random seed, recorded**, with a "Pin seed" option. Repeated runs stay independent (M5 needs that), and every run is repeatable. **Decided 31 Oct 2026: as recommended.** |
| D3 | Offer an "exact mode" that trains on the CPU backend | **No forced mode.** Show "Expected: Identical" only where the backend allows it, and explain why elsewhere. **Decided 31 Oct 2026: as recommended.** |
| D4 | Default tolerances | **As in §5.4, replaced by Phase 5's measured values.** **Decided 31 Oct 2026: as recommended.** |
| D5 | Store held-out predictions (≤ 1,000 rows) per run | **Yes.** It makes Verify compare predictions, not only averages. **Decided 31 Oct 2026: as recommended.** |
| D6 | Methods by template or by language model | **Template.** Every claim must trace to a field. A model may rephrase later, but never add facts. **Decided 31 Oct 2026: as recommended.** |
| D7 | Verify for pipelines and Fine-Tune kernel runs in v1 | **v1.1.** Capture capsules for them in v1 (cheap) and verify later. Pipelines already record revision and input hashes. **Decided 31 Oct 2026: as recommended.** |
| D8 | Does "Verified" grant governance certification? | **No.** It is shown to the certifier. Certification stays a human decision (`lib/governance/assets.ts`). **Decided 31 Oct 2026: as recommended.** |
| D9 | Include data in capsule exports by default | **Yes when ≤ 2 GB and not labelled sensitive** (governance sensitivity label); otherwise off by default with a warning. **Decided 31 Oct 2026: as recommended.** |

---

## 10. Out of scope

- Reproducing a paper's numbers (M9).
- Containerised environments. Python lock files are M3's (`requirements.lock.txt`).
- A DOI or public archive for capsules: Code Ocean's and Zenodo's job. A capsule ZIP can be uploaded to Zenodo by the author.
- Verifying arbitrary Code-editor scripts (no design or capsule). An editor run records a partial capsule only.
- Cross-framework verification (TF.js run verified by PyTorch). M3 Phase 3's parity tests cover the weights; the training curves are not expected to match.

---

## 11. Effort

| Phase | One person |
|---|---|
| 0 Repeatable training | 4 days |
| 1 Capsule | 1 week |
| 2 Verify | 1.5 weeks |
| 3 Export / import | 1 week |
| 4 Methods + card | 4–5 days |
| 5 Calibration | 3 days |
| 6 Docs | 2 days |
| **Total** | **≈ 5.5 weeks; about 3 weeks with two people** (Phases 3 and 4 are independent of Phase 2 once Phase 1 is done) |

The report's "M for v1, L with model cards" matches: Phases 0–2 are the v1 (about 3 weeks for one person), and 3–4 make it L.

---

## 12. Demo and claims

**Demo:**
1. Train the "Simple CNN (MNIST)" design in Chrome. The Runs tab shows the capsule: data v3 with its hash, seed 1234, WebGPU on the RTX 3050, DLWAY 1.47.9, git commit.
2. **Verify** → preconditions all green → expected "Identical (same device and backend)" → re-runs → **✓✓ Identical** (same weights hash).
3. Change one row in the dataset (making v4) and edit v3's file on disk. Verify → "The data for this run changed (hash differs)". It refuses to run.
4. **Export capsule.** On a committee member's laptop in Firefox, with nothing installed: **Import capsule → Verify** → WebGL on a different GPU → **✓ Reproduced within tolerance** (accuracy 0.912 vs 0.910), with the cause "different GPU and backend".
5. **Copy Methods** and paste the paragraph into the thesis.

**Safe claims:**
- "Every training run in DLWAY records a capsule: its exact code, data version hash, seed, environment and results."
- "One click re-runs a recorded run and says whether it reproduced: identical, within a stated tolerance, or not, and why."
- "A capsule can be checked by someone else in their own browser, with nothing installed." (Code Ocean's capsules run in its cloud, are contract-priced and come with a DOI. Say "local and free", not "better".)

**Not to claim:** "bit-exact reproducibility" (report §10.2), except where the verdict is "Identical" for that pair of environments.

---

## 13. Relation to other modules

- **M3:** the capsule is M3's `run.json` plus sections. The capsule ZIP is a one-run portable project. M3's `files` hash map and dataset manifest are the capsule's data and code identity. M3's D6 (seed) is settled here.
- **M7:** `training.effective` and `recoveries` come from M7. A Verify of a recovered run starts at the recovered split, and its causes list mentions F9 differences.
- **M5:** multi-seed runs give tolerance intervals and "mean ± CI" Methods sentences. A tracker filter "verified / not verified".
- **M1:** the design summary's parameter count and layer description come from M1's engine.
- **M9:** separate "Verified" and "Reproduced the paper" rungs in the Research ladder.
- **M11:** the deployment card shows the capsule hash and verification status.

---

## 14. File map

New:

```
lib/repro/
  capsule/schema.ts          zod capsuleVersion 1 (+ v0 reader)
  capsule/capture.ts         capsuleStart / capsuleFinish
  capsule/environment.ts     version.json, worker report, GPU adapter, UA, git
  capsule/hash.ts            canonical hash, volatile-field exclusion
  capsule/fromResearchRun.ts Research run.json → capsule view
  capsule/legacy.ts          v0 capsules for older runs
  verify/preconditions.ts    data/code/design checks, environment diff, expected verdict
  verify/compare.ts          weights, metrics, curves, predictions
  verify/verdict.ts          verdict + causes + tolerance selection
  verify/run.ts              queue entry from capsule; runVerification asset
  archive/export.ts, archive/import.ts   .dlway-capsule.zip
  methods.ts                 Methods paragraph (Markdown, LaTeX)
components/studio/builder/CapsulePanel.tsx, VerifyDialog.tsx, VerifyResult.tsx
__tests__/repro/*.test.ts, __tests__/builder/determinism.test.ts
scripts/capsule-verify-smoke.mjs
```

Changed:

```
components/studio/builder/types.ts            TrainingSettings.seed
components/studio/builder/tfCodeGenerator.ts  seeded initialisers, dropout, split, shuffle
components/studio/builder/classicalCodeGenerator.ts  run seed
public/tfjs-worker.js, lib/studio/runConsole.ts      backend / version / flags; prediction fingerprint
lib/ml/runContext.ts, lib/ml/modelSaving.ts          capsule capture; role "verification"
lib/studio/trainingQueue.ts                          entries from a capsule (stored code), verifyOf
lib/project-store.ts                                 ProjectAssetType "runVerification"
components/studio/builder/RunsPane.tsx               capsule section, badge, buttons
lib/deploy/card.ts, lib/ml/modelCard.ts              capsule facts, verification
lib/research/generation/templates/native.ts          richer environment; optional deterministic mode
lib/research/schemas.ts                              optional verification fields
components/studio/research/ResultsStage.tsx, shell.tsx   Verify, "Verified" rung
components/studio/Projects.tsx                       Import capsule
```

---

## 15. Implementation status (24 November 2026)

Built in the working tree, not committed, and not looked at in a browser (the Studio's sign-in gate stops an automated session; it was not bypassed). Everything below is covered by tests that train for real with TensorFlow.js on the CPU (`__tests__/repro/`, `__tests__/builder/determinism.test.ts`).

**Phase 0, repeatable training.** `lib/repro/seed.ts` (mulberry32, `slotSeed`, `freshSeed`). The generated script, when given a seed, calls `dlway.seedRandom(seed)` first and gives every weighted layer an initializer seeded from (run seed, layer id, weight name), so adding a layer elsewhere does not change a layer's starting weights. A recurrent layer's bidirectional pair is left to the run's generator, since TF.js builds the backward layer from the forward layer's settings and the same seed would start both directions equal. **Deviation from §5.2:** dropout and the shuffle are not seeded one by one. TF.js builds a new generator from a layer's seed at every step, so a seeded dropout layer would drop the same units at every step; instead `public/tfjs-worker.js` replaces `Math.random` with the same seeded generator for the length of the run (`dlway.seedRandom`, put back when the run ends), and TF.js draws dropout masks and the shuffle from it. The worker also reports the backend, TF.js version, flags and WebGPU adapter at the start of each run (`run-info`). Classical models take the run seed. The Train dialog has **Use the same seed every run** (default off: a fresh seed per run, recorded: D2). The `browserRun` record for a portable project now carries the seed the browser run used and `seeded: "true"`.

**Phase 1, the capsule.** `lib/repro/capsule/`: `schema.ts` (zod; `capsuleVersion` 1, or 0 for a run built afterwards), `hash.ts` (the hash excludes ids, times, `verifyOf` and asset ids, and is taken after the schema has parsed the capsule), `capture.ts` (`captureStart` when a run is asked for, `finishCapsule` when it ends), `builder.ts`, `environment.ts`, `blobs.ts` (the script's text in the project's blob store by hash), `legacy.ts` (version 0), `read.ts`, `fromResearchRun.ts`. It is kept on the run's record as `metadata.capsule` (D1). `RunContext.capsule` carries the start; `keepTrainedModel` finishes it. Runs tab: a **Capsule** strip and dialog (`components/studio/builder/CapsulePanel.tsx`).

**Phase 2, Verify.** `lib/repro/verify/`: `preconditions.ts`, `tolerance.ts` (§5.4's table as placeholders, `selectTolerance` from the two environments), `compare.ts`, `verdict.ts` (Identical, Reproduced, Not reproduced with causes from the recorded environment difference, Could not run; on the same CPU other weights are a failure however near the metrics), `run.ts` (a queue entry built from the capsule: the script it kept, `isolated` so nothing is written to the project folder), `record.ts` (the verdict is written on the original run's record: **deviation:** `metadata.verifications` on the run, not an asset of its own). The model a verification makes has `role: "verification"` and the model lists leave it out (`listBrowserModels`).

**Phase 3, capsule file.** `lib/repro/archive/`: `capsuleArchive.ts` (pack, zip, read with limits, unpack with every check: manifest hashes, the capsule against its own hash, the script, the rows, the design, the weights), `project.ts` (export from a run; import into a project, creating a model design, a dataset in the Data Hub from the rows, the model and the run with its capsule). Runs tab: **Import capsule**; capsule dialog: **Export capsule**. The rows travel as JSON and come back through the Data Hub as CSV, so a value can come back typed differently; the import compares the hash and says so.

**Phase 4, Methods and the card.** `lib/repro/methods.ts` (template; Markdown and LaTeX; a test traces every number back to the capsule), `lib/repro/card.ts` (intended use and limitations stay "Not stated"). Copy buttons in the capsule dialog; both files are in the capsule archive.

**Phase 6, docs.** The page "Capsules and Verify".

**Not done, and why:**
- **Phase 5, calibration on real devices** (the plan's measured tolerances across WebGL, WebGPU, WASM and CPU on the reference laptop and one other machine): needs the hardware. Until it is done the tolerances are the plan's placeholders and the docs page says so.
- **Held-out predictions in the capsule (D5)**: the comparison takes the agreement of predictions when it is given them, but nothing computes the fingerprint yet, so Verify compares weights, metrics and curves only.
- ~~Research Verify and the "Verified" rung~~: built on 27 November, see §17.
- ~~Capsules for pipeline steps and Fine-Tune kernel runs~~ (D7: capture): captured since 29 November, see §18.
- **Git state** (`project.git`) is not recorded; the capsule lists it as not recorded.
- **A model written to the project folder** is not read back, so such a run has no weights hash.
- The storage manager does not yet count a run's capsule blobs under the run, and deleting a run does not delete them.
- Nothing has been run in a browser, including the dialogs and the file pick.

## 16. Phase 5, calibration (26 November 2026)

Measured on one laptop (RTX 3050 6 GB and Intel UHD graphics, Chromium 153, TensorFlow.js 4.22) with `scripts/backend-spread.mjs`; raw runs in `docs/measurements/m4-backend-spread-*.json`, the comparison in `m4-backend-spread-report.md` (`scripts/backend-spread-report.mjs`). Five families (dense, CNN, residual block with batch-norm, LSTM, autoencoder), six epochs, seed 42, each on CPU, WebAssembly, WebGL and WebGPU, twice. Not the plan's "nine templates": those need datasets this script does not carry; the five families cover the layer types the templates are built from, except attention.

| Comparison | Worst difference seen | Share of comparisons |
|---|---|---|
| Same backend, same device, twice | 0 in loss, accuracy and every epoch, 100% of held-out answers the same | 20 of 20 identical |
| Same backend, RTX 3050 against Intel UHD | accuracy 8.3e-4, loss 5.3e-3 (LSTM, WebGL; a loss of 5e-3 is 99% off as a share), held-out answers all the same | the rest within 6e-8 |
| Another backend, same device | WebGPU and WebAssembly within 1.1e-5 of the CPU; **WebGL**: loss 9.3e-3, accuracy 1.7e-3, **97.5% agreement** on the dense network | WebGL is the outlier in every pair it is in |

**Set from it** (`lib/repro/verify/tolerance.ts`): same GPU unchanged (accuracy and loss 1e-4, agreement 99.9%: measured exact); another GPU accuracy 0.01, loss 0.01 absolute or 2%, agreement 98% (was loss 2% only, which a loss near zero fails however close); another backend accuracy 0.02, loss 0.02 absolute or 4%, agreement 96%. About twice the worst difference seen.

**What this does not show:** WebAssembly could not train a CNN or the residual block at all (`Conv2DBackpropFilter` is not registered for it), so no WASM comparison exists for convolutions; one laptop and one other GPU (no AMD, no Apple, no phone); six epochs of small models, where drift has little room to grow; a 10-point-wide agreement set of 400 rows. A second machine is still the plan's request, and the docs page says the figures are from one laptop.

## 17. Research Verify (27 November 2026)

`lib/repro/verify/research.ts`: `prepareResearchVerification` (the checks: run completed, generation and specification kept, data in the frozen generation or read from the project and compared by hash, code hash, seed and determinism), `verifyResearchRun` (the same runners with the frozen generation and the recorded configuration; a segmented PyTorch run is resumed until it ends) and `recordResearchVerification` (verdict kept beside the original in `research:verifications:<project>:<run>`, since a completed Research run is immutable). UI: a **Capsule and Verify** card in Results (`components/studio/research/RunVerification.tsx`; the capsule views are now shared with the Runs tab in `components/studio/builder/capsuleViews.tsx`), verdict tags in the run list, and the **Verified** rung (`components/studio/research/progress.ts`; repeats count as no run of their own and publish no figures).

Found while building it, and fixed:
- `fromResearchRun` read the browser runner (`TensorFlow.js 4.22 CPU worker`) as a Python run, because it looked for the letters `tfjs`.
- A torch or joblib checkpoint is not the same bytes twice, so its file hash cannot stand for the weights. Native runs are judged on their numbers: Identical when every epoch's figure and every held-out answer is the same.
- The tolerance for Python runs was read from the (absent) TensorFlow.js backend, so it was always "different backend". It now compares the device, the libraries and the GPU.
- The native template now records `deterministic`, the GPU's name and the CUDA version (it was asked for in Phase 1 and not done).

Tests: `__tests__/research/verify.test.ts` (9): the browser runner's repeat is Identical after the project's files were edited; the Python path runs the real transfer script with a local interpreter (CUDA venv) and is Identical; the checks and the verdicts. Clicked in a browser on 27 November: a full browser run of the tutorial specification, done again with Verify, said Identical (same weights, same answer on 60 of 60 held-out rows).

## 18. Capsules for pipeline steps and Fine-Tune kernel runs (29 November 2026)

D7: captured, not yet verifiable.

**A pipeline's Train model step** (`ml.trainModelGraph`): the run is seeded (the design's pinned seed, else a fresh one, recorded), and its capsule (kind `pipeline-step`) holds the script, the data hashed the same way a Builder run's is (so a capsule file can carry the rows), the settings, the epochs, the worker's backend report and the weights' hash. The run's record also keeps what the Runs tab and Experiments read (model, seed, epoch history, design), so a pipeline's run now has curves and "Restore the design it used". A table too big to hold as rows is recorded with no data hash, and says why. The capsule shows in the Runs tab and under the step in the pipeline's run details.

**A Fine-Tune run on a kernel**: the script, the rows (hash, columns, classes, the 10% held out with seed 42), the settings and the kernel's Python, libraries and GPU are kept when the run is sent; the capsule (kind `finetune-kernel`) is written when it ends, with the epochs and, once the adapter is back, its weights' hash. The new layers are made before the script sets a seed, so the capsule says the run was not seeded. Methods text for it names the base model, LoRA settings and the Hugging Face Trainer.

**Verify** is offered for neither: the dialog says so. Not captured: classical pipeline steps (the Builder's classical runs have no capsule either), and the in-browser Fine-Tune runs (continue and head), including a pipeline's.

Tests: `__tests__/lib/pipelines/mlAdapters.test.ts`, `__tests__/lib/fineTune/kernelDrive.test.ts` (a real Python process). Not clicked in a browser.

## 19. The rest (30 November 2026)

- **Pipeline networks can be verified** (the Builder's queue runs the stored script on the version the step read, without the rows that had no target). Pipeline classical steps now keep capsules but cannot be verified (their script reads `dlway.payload`).
- **Capsules for classical** Builder and pipeline runs (fitted model's hash and figures) and for **in-browser fine-tunes** (continue and head; not seeded, no Verify).
- **Held-out answers** (D5): the generated tabular script reports its answers on the validation rows; they are kept as a file by hash and Verify compares them row by row (agreement against the tolerance). Picture and paged runs do not report them.
- **Git state** (commit, branch, dirty) of the project's repository, read when the run ends.
- **Folder models** are read back so their weights have a hash.
- **Storage:** capsule files count as the run's own in the storage manager; before, its clean-up of unused files could have deleted them.
- A queued classical run was marked failed (nothing noted it as kept); fixed.
- **Left:** running a kernel fine-tune again to verify it (it needs a live kernel, and an unseeded repeat could only say "similar").
