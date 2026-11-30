# M6 — Clean .py / .ipynb export and ONNX export

**Status:** Built: every export format, trained weights in the script, notebook and Keras, ONNX of a trained model without a deployment, the image script, the TensorFlow.js Node script, and recurrent layers in the portable format. Attention is not carried (see [§17](#17-the-rest-built-29-november-2026)). Parts have not been clicked in a browser.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M6 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026): "Any canvas exports to idiomatic, pinned PyTorch scripts or notebooks and to ONNX validated with ONNX Runtime. This kills the lock-in objection." Priority P0, effort S, differentiation Low, risk Low. Section 4.1 adds "(and import)", which this plan leaves to M26 (§9).

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Design](#3-design) · [Phases](#4-phases) · [Testing](#5-testing) · [Risks](#6-risks) · [Decisions](#7-decisions-needed) · [Out of scope](#8-out-of-scope) · [Effort](#9-effort) · [Demo and claims](#10-demo-and-claims) · [Relation to other modules](#11-relation-to-other-modules) · [Files](#12-file-map)

---

## 1. Summary

**What exists:**
- **The Builder's Code tab** shows the generated training code (TF.js for the browser, or Keras/scikit-learn Python for an attached kernel), with **Copy code** and **Open in Explorer**.
- **The Python generator already works outside DLWAY**: it reads `DLWAY_DATASET_PATH` (CSV, JSON, JSONL or Parquet) when not run inside the Studio.
- **Hugging Face fine-tune graphs have a full export panel**: script, pinned requirements, dataset CSV, a Colab-ready notebook, a zip, or add to the project (`ScriptGenPanel.tsx`, `generateHFFineTuneNotebook`).
- **Deployment can export a trained TF.js model to ONNX,** offered only after ONNX Runtime Web reproduces TF.js's answers.
- **Classical models can be saved as ONNX or PMML.**

**What the report asks for and isn't there:**
- **No PyTorch export.** The only PyTorch generator (`generatePyTorchCode`, `codeGenerator.ts:135-257`) is **called by nothing**, and its output doesn't run:
  - it writes `nn.Linear(in_features, …)` and `nn.Conv2d(in_channels, …)` with those names undefined;
  - it writes an Add merge as the comment `x = x  # add merge`;
  - it has no data loading or training loop.
  
  The report's "effort S" assumed a working generator.
- **No notebook, download or zip for ordinary Builder designs** (only Copy).
- **ONNX export only inside Deployment.** Getting a trained model as ONNX means creating a deployment.
- **The browser code isn't standalone.** It depends on the Studio's worker (`hubData`, `dlway.*` helpers).
- **No trained weights in any code export,** and nothing tests that an exported script runs.

**The plan:**
1. **A PyTorch lowering built once and shared with M3.** It turns the canvas graph into an idiomatic `nn.Module` whose submodules are named after the layers, and whose `forward` reads like the graph, branches and merges included.
2. **A single-file training script** (data loading, the training loop matching the Builder's settings, evaluation, ONNX export with an onnxruntime check), with pinned requirements. The same sections also render as a **notebook**, with explanatory Markdown cells.
3. **Coverage beyond the browser:** PyTorch can build several layers TF.js can't (`nn.TransformerEncoderLayer`, `nn.MultiheadAttention`, `nn.RMSNorm`). The export supports them, saying so: a design the browser can't train still exports and runs on a kernel or the Desktop.
4. **One Export panel** (generalising `ScriptGenPanel`): PyTorch `.py`, notebook, Keras `.py`, a project zip, model JSON, and, for a trained run, **ONNX** (TF.js exporter with the same parity check, run headless) and **trained weights**. Weights come as safetensors for PyTorch through M3's converter, or as the TF.js model.
5. **Every export format is tested by running it** (Python-gated): it compiles, builds, has the shapes M1's engine predicts, trains one epoch on tiny data with falling loss, and exports ONNX that matches in onnxruntime. The notebook is executed cell by cell.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Code tab (ordinary designs) | Read-only view of `generated_model.js` / `generated_model.py`, **Copy code**, **Open in Explorer**; "Regenerated from the graph as you edit" | `Dock.tsx:372-433` |
| Python for a kernel | `generatePythonModelCode`: TensorFlow/Keras (neural) or scikit-learn (classical); writes `requirements-remote.txt`; installs missing packages when run; reads `hubData` inside DLWAY, else `DLWAY_DATASET_PATH`; validates declared input widths | [pythonCodeGenerator.ts](../../components/studio/builder/pythonCodeGenerator.ts) lines 1-25, 182-221, 499, 567 |
| PyTorch generator | Unused (`grep` finds only its definition). Linear-only forward; merges stubbed; undefined `in_features`/`in_channels`; BatchNorm always `BatchNorm2d`; no loop | [codeGenerator.ts](../../components/studio/builder/codeGenerator.ts) lines 71-97, 135-257 |
| Fine-tune export panel | Script, requirements, dataset CSV, notebook (nbformat 4), zip download, add to project; export recorded | [ScriptGenPanel.tsx](../../components/studio/finetune/ScriptGenPanel.tsx); `hfFineTuneCodeGenerator.ts:436-470` |
| Model JSON | Export/import of the graph as JSON | `dialogs.tsx:353-480` |
| ONNX (trained TF.js models) | Exporter for every Builder layer family (opset 17), parity gate in an ORT Web frame, offered in Deployment | [lib/deploy/onnx/](../../lib/deploy/onnx/); `components/studio/deployment/useOnnxGate.ts` |
| ONNX/PMML (classical) | Writers and readers; download from Deployment's classical note | `lib/ml/classical/{onnx,pmml}.ts`; `ClassicalModelsNote.tsx` |
| Python pins | `PYTHON_PINS` for deployment apps (TensorFlow 2.21.0, onnxruntime 1.31.0, …) | `lib/deploy/targets/python/pins.ts` |
| Loaders for image datasets | `generatePyTorchLoader`, `generateTfDataLoader`, pandas, Hugging Face | `lib/dataHub/structure/loaderCodegen.ts` |
| Research's PyTorch lowering | A verified lowering for 14 operations (layout-aware), with a deterministic native runtime | `lib/research/generation/compile.ts` `nativeModel`; `templates/native.ts` |
| Test harness | A persistent local Python process that runs code in one namespace (stand-in for a kernel); Python-gated tests with `RESEARCH_PYTHON`/`DLWAY_PYTHON` | `__tests__/helpers/pythonKernel.ts`; `__tests__/research/full.test.ts` |

---

## 3. Design

### 3.1 The PyTorch lowering, shared with M3

**One module** (`lib/portable/lower/pytorch.ts`), the one M3 plans for its portable runner. M6 builds it first and M3 reuses it (D1). It works from the canvas graph plus M1's shape engine (`inferGraphShapes`), so every size the code needs (`in_features`, `in_channels`, BatchNorm features, LayerNorm shape) is a concrete number, never a placeholder.

**The emitted model:**

```python
class SimpleCnnMnist(nn.Module):
    """Generated by DLWAY from design "Simple CNN (MNIST)" (graph sha256:1f3c…). Input: 1 × 28 × 28."""

    def __init__(self):
        super().__init__()
        self.conv2d_1 = nn.Conv2d(1, 32, kernel_size=3, padding="same")
        self.max_pool2d_1 = nn.MaxPool2d(kernel_size=2, stride=2)
        self.conv2d_2 = nn.Conv2d(32, 64, kernel_size=3, padding="same")
        self.max_pool2d_2 = nn.MaxPool2d(kernel_size=2, stride=2)
        self.flatten = nn.Flatten()
        self.dense_1 = nn.Linear(3136, 128)
        self.dropout = nn.Dropout(p=0.5)
        self.dense_2 = nn.Linear(128, 10)

    def forward(self, x):
        x = F.relu(self.conv2d_1(x))
        x = self.max_pool2d_1(x)
        x = F.relu(self.conv2d_2(x))
        x = self.max_pool2d_2(x)
        x = self.flatten(x)
        x = F.relu(self.dense_1(x))
        x = self.dropout(x)
        return self.dense_2(x)          # logits; the loss applies softmax (see training section)
```

**Rules:**
- **Names:** submodules are named after the canvas layer names (`layerNames()`, "Dense 2" → `dense_2`), so the code and the canvas talk about the same things. The node id is kept in a comment where names are ambiguous.
- **Branches and merges:** written with named intermediate tensors (`skip = x`, …, `x = x + skip`), in topological order, so a ResNet block reads as one.
- **Layout:** images are NCHW in PyTorch. The data loader transposes stored HWC images once. Concatenate's channel axis is translated. The first Linear after a Flatten gets its `in_features` from the engine's flattened size.
- **Final softmax:** a final softmax with a cross-entropy loss is moved into the loss. The model returns logits, and the comment says so. `predict()` applies softmax. This is the PyTorch idiom, and Research's rule.
- **Defaults are written out,** as M3 requires: BatchNorm `eps` and `momentum` in PyTorch's convention (after M1's momentum fix); TF "same" padding with stride > 1 as an explicit `F.pad`; GELU's `approximate` matching the browser; Adam's `eps` matching the Builder's (1e-7, written out, not left at PyTorch's 1e-8).

**Coverage** (D2). PyTorch builds more than the browser does:

| Family | Browser (TF.js, after M1 Phase 0) | PyTorch export | Keras export | ONNX (from a trained TF.js model) |
|---|---|---|---|---|
| Dense, Conv1D/2D/3D, pooling, global pooling, flatten, reshape, permute | ✓ | ✓ | ✓ | ✓ |
| Depthwise, separable, transposed conv | ✓ | ✓ (`groups=`, two-module separable, `ConvTranspose2d`) | ✓ | ✓ |
| BatchNorm, LayerNorm | ✓ | ✓ | ✓ | ✓ |
| GroupNorm, InstanceNorm, RMSNorm | ✗ (skipped) | ✓ (`nn.GroupNorm`, `nn.InstanceNorm2d`, `nn.RMSNorm`) | GroupNorm only | — |
| Dropout family, activations (incl. Mish) | ✓ (Mish ✗) | ✓ | ✓ | ✓ |
| Embedding, LSTM, GRU, SimpleRNN, Bidirectional, return sequences | ✓ | ✓ (`batch_first=True`; stacked; bidirectional) | ✓ | ✓ |
| Add, Concatenate, Multiply, Average, Subtract | ✓ (Subtract ✗) | ✓ | ✓ | ✓ |
| MultiHeadAttention, SelfAttention | placeholder Dense | ✓ (`nn.MultiheadAttention`, `batch_first=True`) | ✓ | ✗ |
| TransformerEncoder/Decoder, FeedForward, PositionalEncoding | ✗ (skipped) | ✓ (`nn.TransformerEncoderLayer` stacks, a sinusoidal `PositionalEncoding` module written into the file) | ✗ | — |
| Lambda | ✗ | ✗ (refused with the reason) | ✗ | ✗ |
| Classical nodes | own JS trainer | — (scikit-learn export instead, §3.3) | scikit-learn | ✓ (existing writer) |
| Hugging Face nodes | — | existing fine-tune script | — | — |

A design using a PyTorch-only layer exports with a header note: "This design uses TransformerEncoder, which the browser trainer can't build. Run this script on a kernel or with DLWAY Desktop." After M1, Train in the browser refuses such designs and offers **Export to PyTorch** as the way forward. It also offers **Train on a kernel** when one is attached, which runs the exported script there through the existing remote runtime.

### 3.2 The training script

One file, `<model>_train.py`, in plain sections. The same sections become notebook cells (§3.4):

| Section | Contents |
|---|---|
| Header | what it is, the design and dataset (with hashes), the DLWAY version, how to run it; the M4 capsule hash when exported from a run |
| Config | an `argparse` block with the Builder's settings as defaults: epochs, batch, learning rate, optimizer settings, seed, device (`auto`/`cpu`/`cuda`/`mps`), `--data`, `--weights`, `--out` |
| Reproducibility | seeds for Python, NumPy and torch, and `torch.use_deterministic_algorithms` behind a flag |
| Data | read the dataset file (CSV/Parquet next to the script, or `--data`); features, target and **class order** exactly as the Builder used them (`resolveFeatureHeaders`, pinned class list); the split from the `split` column or the Builder's seeded split, replicated by the shared split function (M3/M4) so it matches; images via `generatePyTorchLoader`, adapted to the manifest |
| Model | §3.1 |
| Training | optimizer and loss mapped from the canvas (Adam/AdamW/SGD/RMSProp; cross-entropy/BCE/MSE/MAE/Huber), early stopping as configured, a checkpoint per epoch as configured, progress printed per epoch in the Builder's own format (`Epoch 3: loss=… acc=…`, so `epochsFromLog` can read it if run on a kernel) |
| Evaluation | validation/test metrics as the Builder's evaluation reports them (accuracy, macro-F1, confusion; RMSE/MAE/R²) |
| Export | `torch.save(model.state_dict())`, `safetensors` if installed, `torch.onnx.export` (opset 17, dynamic batch), then **onnxruntime run on a validation batch compared with PyTorch** (abs 1e-4 + rel 1e-3); prints the result |
| `predict()` | a small function for new rows or images |

**Code quality bar** (tested, §5):
- **Compiles:** `python -m py_compile` passes.
- **Lint:** `ruff check` passes with default rules where ruff is available in the test environment.
- **Imports:** only `torch`, `numpy`, `pandas`, `pyarrow` and optionally `safetensors`, `onnx`, `onnxruntime`. Nothing from DLWAY.
- **Size:** under 400 lines for the templates.

**Requirements** (D5): `requirements.txt` with exact pins for the small packages and a tested range for torch (`torch>=2.3,<3`). The right CUDA build is the installer's choice, explained in the README with the `uv --torch-backend=auto` line from `explorer_gpu_training_plan.md`. A `requirements.lock.txt` holds the exact set the tests ran with, as M3 plans.

### 3.3 Keras and scikit-learn exports

- **Keras:** the existing `generatePythonModelCode` output becomes an export format.
  - Its `hubData` branch is dropped in exports. Data comes from the file next to it, through the same data section as the PyTorch script.
  - It is pinned with `PYTHON_PINS.tensorflow` (2.21.0).
  - Its README says plainly that TensorFlow is in maintenance mode (report §2) and that PyTorch is the recommended export.
  - It gains the same ONNX step via `tf2onnx` only if that is in the tested set; otherwise ONNX comes from the Studio (§3.5).
- **scikit-learn** for classical graphs: the existing classical branch of the same generator, exported the same way. It is `joblib`-saved with the seed and pinned versions, and its ONNX comes from the existing classical writer.
- **TF.js standalone Node script** (D6): v1.1. It needs a shim for the worker's `dlway.*` helpers. Research's Node TF.js template (`train.mjs`) is the precedent.

### 3.4 The notebook

- **Built from the same section list as the script** (`lib/export/sections.ts` → `.py` or `.ipynb`), so the two can't drift.
- **Markdown cells** explain each section, using the design summary and, when exported from a run, the M4 Methods paragraph.
- **Install cell:** a first cell installs only what is missing, without reinstalling torch on Colab or Kaggle. This is the pattern `RUNNER_PY` uses.
- **Data:** a cell finds the data file next to the notebook, or downloads it from the dataset's recorded public source when there is one (Kaggle/Hugging Face reference), else asks for an upload (Colab's `files.upload()` when `google.colab` is importable).
- **Format:** nbformat 4.4, the writer already used by the fine-tune notebook (`generateHFFineTuneNotebook`), generalised into `lib/export/notebook.ts`.

### 3.5 ONNX and weights from a run

On a run (Runs tab, Experiments view, model menu), **Export** offers:
- **ONNX:** the Deployment exporter (`lib/deploy/onnx/export.ts`) and its parity gate, run in a hidden ORT Web frame without creating a deployment. The gate is extracted from `useOnnxGate.ts` into `lib/deploy/onnx/headlessGate.ts`, used by both. Unsupported layers are named. Classical models use their existing writer.
- **PyTorch weights:** the TF.js weights converted to the canonical (PyTorch-layout) safetensors by M3's converter (M3 Phase 3), named to match §3.1's submodules. The exported script then `--weights` loads them, evaluates, and can continue training. Before M3 Phase 3 lands this option is hidden, and the run exports code only.
- **TF.js model:** the existing model JSON (as today in the folder, or a download).
- **The run's code:** the code export of §3.2 generated from **the run's design snapshot, settings and seed** (M4), not the current canvas, so the exported script is the run.

### 3.6 The Export panel

One panel, `ExportPanel.tsx`, replacing Copy-only in the Code tab and generalising `ScriptGenPanel` (which keeps working for fine-tune graphs through the same component):

| Choice | Options |
|---|---|
| Format | **PyTorch script (.py)** · **PyTorch notebook (.ipynb)** · Keras script · scikit-learn script (classical) · Model JSON |
| Include | data file (Parquet; on by default when ≤ 100 MB and not labelled sensitive, D4) · trained weights (from a run) · ONNX (from a run) · README · `requirements.txt` |
| Destination | Download (`.py`/`.ipynb` alone, or a `.zip` when more than one file) · Add to the project (the Code editor's files, ready to run on an attached kernel) |

**Rules:**
- **Pinned designs** keep their existing message: Research's code is already the export.
- **Preview:** the panel shows the exported script in the same read-only view as today. **Copy code** stays.
- **Recording:** each export is noted in the project's activity, like fine-tune exports (`recordScriptExport`).

---

## 4. Phases

Estimates are for one person. The two-person schedule is in §9.

### Phase 0 — Panel and plumbing (≈ 2 days)

1. `ExportPanel` generalised from `ScriptGenPanel`; download/zip/add-to-project; activity record.
2. `lib/export/sections.ts` and `notebook.ts` (from the fine-tune notebook writer).
3. Remove `generatePyTorchCode` and its file (dead and wrong), D7.

### Phase 1 — PyTorch lowering and script (≈ 1.5 weeks)

1. `lib/portable/lower/pytorch.ts` with M1's engine for sizes; the §3.1 coverage table, with the explicit refusals.
2. Script sections (§3.2) including the shared split, class order, losses and optimizers, early stopping, evaluation, ONNX + onnxruntime check, `predict()`.
3. Python-gated tests (§5) for the nine templates and a per-family grid.

*Done when:* "Simple CNN (MNIST)", "ResNet Block", "LSTM Text Classifier" and "Transformer Encoder" export, run one epoch on synthetic data with falling loss, match M1's shapes, and pass the in-script ONNX check.

### Phase 2 — Notebook, README, requirements (≈ 3 days)

Notebook rendering; install cell; data cell (file / recorded source / upload); README; `requirements.txt` + `requirements.lock.txt`; cell-by-cell execution test with the persistent-Python helper.

### Phase 3 — Keras and scikit-learn exports (≈ 3 days)

Standalone data section; pins; README note on TensorFlow; classical scikit-learn export; tests that each runs.

### Phase 4 — ONNX and code from a run (≈ 4 days)

Headless ONNX gate shared with Deployment; classical ONNX in the same menu; code export from a run's snapshot, settings and seed.

### Phase 5 — Trained weights (≈ 2 days, after M3 Phase 3)

safetensors from the run via M3's converter; `--weights` in the script; test that the exported script, loading the weights, reproduces the Studio's predictions on 64 rows within M3's tolerance.

### Phase 6 — Docs (≈ 1 day)

Docs page "Taking your model and code with you", README section, the coverage table.

---

## 5. Testing

| Level | What | Where |
|---|---|---|
| Lowering (TS) | Snapshot of generated modules for the templates; every registry type either lowers or refuses with a reason; names match `layerNames()`; sizes from M1's engine | `__tests__/export/pytorchLowering.test.ts` |
| Script runs (Python-gated) | For each template and a per-family grid: `py_compile`; `ruff check` (if installed); build; output shape = M1's prediction (layout-adjusted); parameter count = M1's count (documented exceptions: BatchNorm running statistics, which PyTorch keeps as buffers, not parameters); 1 epoch on synthetic data lowers the loss; ONNX export + onnxruntime parity | `__tests__/export/pytorchRun.test.ts` (`DLWAY_PYTHON` with torch, onnx, onnxruntime) |
| Split and classes | The script's split and class order equal the Builder's for the same seed (row-level comparison) | `__tests__/export/splitParity.test.ts` |
| Notebook | nbformat validation (schema check in TS); cell-by-cell execution in one Python process (`__tests__/helpers/pythonKernel.ts`) | `__tests__/export/notebook.test.ts` |
| Keras / scikit-learn | Each runs on synthetic data (Python-gated; TensorFlow optional) | `__tests__/export/kerasSklearn.test.ts` |
| ONNX from a run | Headless gate gives the same verdict as Deployment's on the deploy fixtures | `__tests__/deploy/onnxGate.test.ts` extension |
| Weights | Exported script + weights reproduce Studio predictions (after M3 Phase 3) | `__tests__/export/weights.test.ts` |
| UI | Export panel choices, zip contents, add-to-project | `__tests__/components/builder/builderUi.test.ts` extension |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Exported code silently differs from what the browser trains (defaults, layout, softmax) | Medium | Medium | Defaults written out (M3's rules); split and class parity test; parameter-count parity with M1's engine. With M3's weights, prediction parity. |
| PyTorch-only layers export but the person expects browser training | Medium | Low | Header note; M1 blocks browser Train with "Export to PyTorch" offered. |
| Versions drift (torch API changes, `nn.RMSNorm` needs torch ≥ 2.4) | Medium | Low | Tested range in requirements; per-layer minimum version noted in the header when used. |
| The report's "S" sets the wrong expectation | High | Medium | §9 explains the difference: the generator has to be written, not polished. |
| Data files in exports leak something sensitive | Low | High | The governance sensitivity label switches the data off by default (M4's D9 rule). |

---

## 7. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | One PyTorch lowering for M6 and M3, built by M6 first | **Yes.** M3 Phase 2 then reuses it. **Decided 1 Nov 2026: as recommended.** |
| D2 | Export layers the browser can't train (attention, transformer blocks, GroupNorm, RMSNorm) | **Yes, with the header note.** It turns M1's "can't build in the browser" into a path forward. **Decided 1 Nov 2026: as recommended.** |
| D3 | Default format | **PyTorch `.py`** (single file), with notebook and zip as choices. **Decided 1 Nov 2026: as recommended.** |
| D4 | Include the data file by default | **Yes when ≤ 100 MB and not labelled sensitive**; otherwise off, with instructions. **Decided 1 Nov 2026: as recommended.** |
| D5 | Pins | **Exact pins for small packages; a tested range for torch; a `requirements.lock.txt` of the tested set.** **Decided 1 Nov 2026: as recommended.** |
| D6 | Standalone TF.js (Node) export | **v1.1.** **Decided 1 Nov 2026: as recommended.** |
| D7 | Remove the dead `generatePyTorchCode` | **Yes, in Phase 0.** **Decided 1 Nov 2026: as recommended.** |
| D8 | Keep the Keras export | **Yes**, labelled as maintenance-mode TensorFlow, with PyTorch recommended. **Decided 1 Nov 2026: as recommended.** |

---

## 8. Out of scope

- **Import** of `.py`/`.ipynb` into the canvas: report M26 (P2), which needs a parser for a constrained subset of `nn.Module` code.
- Exporting PrepFlow recipes as code (Data Hub's Transform already generates pandas code, `codegenPandas`; not part of this module).
- JAX, MXNet or TensorFlow Lite exports.
- Quantised ONNX (QDQ), as in M11's D7.

---

## 9. Effort

| Phase | One person |
|---|---|
| 0 Panel | 2 days |
| 1 PyTorch | 1.5 weeks |
| 2 Notebook | 3 days |
| 3 Keras / scikit-learn | 3 days |
| 4 ONNX and run code | 4 days |
| 5 Weights | 2 days (after M3 Phase 3) |
| 6 Docs | 1 day |
| **Total** | **≈ 4 weeks; about 2 weeks with two people** |

The report says "S" (≤ 1 week). That assumed a working PyTorch generator; the one in the repository can't be repaired, only replaced (§2). The lowering is shared with M3, so **M6 and M3 together cost about 2 weeks less than planned separately**. Phases 0–2 (about 2.5 weeks) are enough for the claim "any canvas exports to a runnable PyTorch script or notebook".

---

## 10. Demo and claims

**Demo:**
1. A ResNet-style design on the canvas → **Export → PyTorch notebook** → open it in Colab (uploaded) or on the attached kernel → it trains, prints the Builder's epoch lines, and ends "ONNX matches PyTorch: max difference 3e-6".
2. A Transformer Encoder design: the browser says it can't train it, and offers **Export to PyTorch**. The script runs on the kernel.
3. From a finished run: **Export → ONNX** (parity ✓) and **PyTorch weights**. The exported script with `--weights` gives the same predictions as the Studio on 64 rows.

**Safe claims:**
- "Any design on the canvas exports to a readable PyTorch script or notebook that runs without DLWAY, with pinned requirements. Every export format is tested by running it."
- "Trained models export to ONNX, checked against ONNX Runtime before you get the file."

**Not to claim:** "bidirectional sync with any Python" (report §9). Export is one-way, and import is M26.

---

## 11. Relation to other modules

- **M3:** shared PyTorch lowering (D1); M3's weight converter enables Phase 5; M3's runner and M6's script share data and split code.
- **M1:** shapes and sizes for every `in_features`; auto fields; "can't build in browser" turns into "Export to PyTorch".
- **M4:** export from a run uses its snapshot and seed; the capsule hash and Methods paragraph go in the header and notebook.
- **M7:** the exported script can import `dlway_oom.py` behind a flag, for people training on small GPUs.
- **M11:** shares the headless ONNX gate.

---

## 12. File map

New:

```
lib/portable/lower/pytorch.ts         graph → nn.Module (shared with M3)
lib/export/sections.ts                script sections (config, data, model, train, eval, export, predict)
lib/export/pythonScript.ts            sections → .py
lib/export/notebook.ts                sections → .ipynb (generalised from the fine-tune notebook)
lib/export/readme.ts, requirements.ts
lib/deploy/onnx/headlessGate.ts       parity gate usable outside Deployment
components/studio/builder/ExportPanel.tsx
__tests__/export/*.test.ts
```

Changed:

```
components/studio/builder/Dock.tsx                 Code tab → ExportPanel
components/studio/builder/RunsPane.tsx             run → Export (ONNX, weights, run code)
components/studio/finetune/ScriptGenPanel.tsx      becomes a configuration of ExportPanel
components/studio/builder/pythonCodeGenerator.ts   export mode (no hubData branch), pins
components/studio/deployment/useOnnxGate.ts        uses headlessGate
components/studio/builder/codeGenerator.ts         removed (D7)
```

---

## 13. Implementation status (24 November 2026)

Built in the working tree, not committed, not seen in a browser. `lib/export/notebook.ts` builds a notebook from the portable project the Builder already exports (M3: the PyTorch lowering `lib/portable/lower/pytorch.ts`, the runner, the data). The **Notebook** button in the export dialog (`ExportPortableDialog`) downloads it. `__tests__/export/notebook.test.ts` (4 tests): the notebook has the cells described in the docs page "Export a Design as a Notebook"; it says when the data is too large to carry; it refuses a project it cannot use; and, with Python (torch, onnx, onnxruntime, matplotlib, nbformat), **its cells are run in an empty folder**: nbformat validates it, the runner trains two epochs, the run's record says completed, and ONNX Runtime agrees with PyTorch within 1e-4.

**Deviation from §3.** The plan wants a single-file training script and a notebook whose cells are the script's sections, with a loop written to be read. This notebook runs the M3 runner instead, so what it trains is what the browser trains (the runner's parity is tested), and the model is readable in a cell of its own. A short, idiomatic loop would be a second implementation of the runner's conventions (the loss clipped as TF.js does, batch-norm's biased variance, RMSProp's epsilon placement) and a second thing to keep equal to it.

**Not built** (the single-file script and the Keras export were added on 27 November, see §15). The single-file `.py`; the generalised Export panel (Python script, Keras script, project zip, model JSON in one place); ONNX export of a **trained TF.js model** from the Runs tab without a deployment (the Deployment exporter exists; a headless call to it does not); trained weights in an export; designs the portable format does not carry (attention, recurrent layers: the plan's "coverage beyond the browser" needs the lowering extended, and M3's parity tests for them); the removal of the dead `generatePyTorchCode` was done in M3; Colab and GPU runs have not been tried.

## 14. Seen in a browser, and run with Jupyter (26 November 2026)

The Notebook button was pressed in a real browser (a dense model on a 400-row table), and the file it downloaded was executed with `jupyter nbconvert --execute` on the laptop (PyTorch 2.14 with CUDA): it ran to the end and reported "largest difference between PyTorch and ONNX Runtime: 1.19e-07". **Running it found two bugs that no test had, both fixed in `lib/export/notebook.ts`:**
- `%%writefile` does not make folders, so the model cell failed with `FileNotFoundError`. The setup cell now makes the folder. The test's own notebook runner had been making the folder itself, which is why it passed; it now behaves as Jupyter does.
- `%pip install -q torch>=2.3,<3 numpy>=1.26 …` unquoted: the shell reads `>` and `<` as redirection, so nothing is installed (Colab's shell does the same). Requirements with a comparison are quoted, and a test checks every one.

## 15. The single-file script and Keras (27 November 2026)

- `lib/export/script.ts`: one PyTorch file from the portable project (design, `Model`, seeding, data and split, loss/optimizers/evaluation copied from the runner's `common.py`, the loop, evaluation, `model.pt`/safetensors/ONNX with an ONNX Runtime check), zipped with `data.parquet`, requirements and a README. `__tests__/export/script.test.ts` (Python-gated): the same history and the same weights as the runner, bit for bit, and the seeded hold-out from a CSV with no split is the Builder's.
- `lib/export/keras.ts`: the kernel target's code in a `standalone` mode (reads `data.csv` beside it, no pip install, pinned `tensorflow` and the rest). Compiles (py_compile); not run, since TensorFlow is not installed here.
- Buttons **Script** and **Keras** in the Export portable dialog.
- Not built: the generalised Export panel with every format, add-to-project, the activity record, trained-weight export, headless ONNX of a trained TF.js model, the image script, the TF.js Node script.

**In a browser (27 November, later):** the Script and Keras buttons downloaded their zips. The Playwright test Chromium crashes on a download started after a wait (Script, Notebook); installed Edge downloads both, and Zip and Keras work in both.

## 16. One Export panel, with trained weights (29 November 2026)

The portable export dialog is now **Export**: PyTorch script, notebook, Keras / scikit-learn, trained TensorFlow.js model, portable project. Each (but the project, which is written to the folder or zipped as before) can be downloaded or **added to the project** under `export/<name>/`; Parquet becomes CSV there and binary weights are left out, said so. It opens from the command palette (on the project, as that command's name says) and from a new **Export…** on the Builder's Code tab (on the PyTorch script, D3).

**Trained weights:** `lib/export/trainedWeights.ts` converts a run's TF.js weights with M3's converter to `weights.safetensors`; the script loads it with `--weights` (now strictly: a mismatched file is refused instead of silently ignored). Python-gated test: the script with the weights answers on 64 rows what the TF.js model answers, to 4 decimals. The TensorFlow.js model files are checked by loading them back.

Not built: weights in the notebook or Keras export, ONNX of a trained TF.js model without a deployment, the activity record of an export, the image script, the TF.js Node script. Not clicked in a browser.

## 17. The rest, built (29 November 2026)

- **Trained weights** also go with the notebook (a cell loads and scores them) and Keras (`weights.npz`, matched by layer name; dense, convolution, embedding and normalisation layers; TF.js's recurrent hard sigmoid differs from Keras 3's, so those are refused). Tested: Keras with TensorFlow 2.21 answers what the TF.js model answers to 4 decimals.
- **Fixed on the way:** the Keras / kernel script added a Dense layer of its own after the last layer of a single-output design, which the browser does not; the exported model was not the one trained. It now uses the layers drawn.
- **Trained model as ONNX** in the Export panel, through the Deployment gate (ONNX Runtime Web must give TF.js's numbers); classical models by their own writer. Each export is a line in the project's activity (`noteActivity`).
- **Image script:** a picture design's script carries `labels.parquet` and the pictures and reads them as the runner does.
- **TensorFlow.js Node script** (D6): `lib/export/node.ts`; run with Node in a test.
- **Recurrent layers in the portable format** (LSTM, GRU, SimpleRNN, stacked, bidirectional) and **Reshape** of a vector or sequence (how a table feeds them). PyTorch computes TF.js's arithmetic step by step (`TfRecurrent`), so the same weights give the same answers (parity test); a script run of a bidirectional LSTM writes an ONNX file that agrees. Slower than PyTorch's own recurrent layers.
- **Not done:** attention and transformer blocks in the portable format. The browser builds a plain Dense layer in their place, so there is nothing to hold parity against; the Keras export writes real attention. Colab and GPU runs have not been tried.
