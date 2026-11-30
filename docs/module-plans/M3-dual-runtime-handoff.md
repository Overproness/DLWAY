# M3 — One project, two runtimes ("Open in Desktop" / "Scale to GPU")

**Status:** Phases 0 to 6 are built (Phase 5 on both sides as of 26 November 2026, see section 16). See [Progress and how to resume](#progress-and-how-to-resume). The rest of this document is the plan as written; §14 says what was built and how it differs.

**Written:** 31 October 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository. The Desktop IDE (`DLWAY-IDE`) could not be opened from this session, so every claim about it comes from this repository's own notes about it ([docs/backlog.md](../backlog.md), [pipelines_next_phases_plan.md](../../pipelines_next_phases_plan.md) §5.1, [explorer_gpu_training_plan.md](../../explorer_gpu_training_plan.md) §2) and is marked **(Desktop, unverified)**.

**Source:** module M3 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026): "One manifest holds the canvas graph, generated code, dataset manifest with hashes, a pinned env spec and safetensors/ONNX weights. It opens unchanged in Web Studio and Desktop. 'Scale to GPU' simply means 'open in Desktop and run on CUDA'. Do not attempt a multi-target compiler." Priority P0, effort L, risk High.

**Navigation:** [Progress and how to resume](#progress-and-how-to-resume) · [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Constraints](#3-constraints-that-shape-the-design) · [Options](#4-options-considered) · [Design](#5-design) · [Phases](#6-phases) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Effort](#11-effort) · [Claims](#12-what-can-be-claimed-after-each-phase) · [Files](#13-file-map)

---

## Progress and how to resume

**Read this first when picking the work up again.** Last updated 1 November 2026, after Phase 4 and its follow-ups. §14 has the detail of each phase (what was built, how it was verified, what was not, how it differs from this plan).

### Where it stands

Branch `claude/jolly-goldberg-qz7b6w`. Phases 0 to 4 are built, tested and pushed. **Phase 5 is next and has not been started.** Phase 6 follows it.

| Phase | State | Commit(s) | Its "done when" |
|---|---|---|---|
| 0 Groundwork | **Built** | f76c40b | Met: schemas, golden fixtures, shared hashing, binary-safe folder scan. |
| 1 Portable IR and the canvas badge | **Built** | 66c9fa4 | Met: every v1 op and both portable templates agree with TensorFlow.js. |
| 2 Writing the portable folder | **Built** | 4d80013 | Met on CPU: exported folder passes schema validation, `self_check.py` and `train.py` complete. |
| 3 Weights interchange and parity | **Built** | 3b8536c | Met: every v1 op and both portable templates pass both directions of the parity tests. |
| 4 Reading runs back into the Web | **Built** | 5dfa2e3, ca2436f, 3d12814 | Met: a run trained by the Python runner comes back; its model, a deployed page and Evaluate agree with `predict.py` / `evaluate.py`. |
| 5 Handoff experience and Desktop | **Not started** | | The five-step demo of §12 runs on the reference laptop without a terminal. |
| 6 Hardening | **Not started** | | The §7 matrix passes and the docs describe exactly what the badge allows. |

Latest verification (after 3d12814): 647 of 647 tests in `__tests__/portable` (with Python), `__tests__/components` and `__tests__/lib/ml`; 2888 passed and 30 skipped in the rest of `__tests__/lib`, `__tests__/deploy` and the lineage test; `tsc` shows exactly 24 errors, all `xlsx`-related; the browser smoke passes.

**Never run, anywhere:** a GPU (CUDA or MPS) run; the DLWAY Desktop app (`DLWAY-IDE` has not been opened by any session); the browser's own folder picker and its permission prompt; a real browser *training* run being kept in the portable layout (the end-of-run hook in `CodeEditor.tsx` is typechecked and unit-tested, never fired by an actual run); Python other than 3.13 or torch other than 2.15.

### Next steps, in order (Phase 5)

1. **Audit `DLWAY-IDE` first** (half a day, as §6 says). The repository is listed for this account and can be attached with `add_repo` (`Overproness/DLWAY-IDE`). Find out, and write into §14 as "Desktop audit": its job runner and how it starts a Python process, how it finds or installs Python and torch (the plan assumes `pytorch_detect` / `pytorch_install` / `pytorch_verify` exist: unverified), whether Tauri's deep-link plugin is present, how it keeps a folder registry, and how it would tail `events.jsonl`. Every "(Desktop, unverified)" in §5 is waiting on this.
2. **Web side of §5.9:** "Open in Desktop" / "Scale to GPU" buttons (Builder header, Projects page, command palette, a "Train on this computer's GPU" option in the Train dialog); the pending run folder (an export already writes a `config.json` run when "also prepare a run" is ticked: `lib/portable/export.ts`); the `dlway://open?project=<id>&run=<run-id>` launch with the not-installed fallback (copyable `pip install` and `train.py` commands); the Firefox/Safari path (the zip writer and dialog exist: `lib/portable/zip.ts`, `components/studio/portable/ExportPortableDialog.tsx`). Today's only entry point is the command palette item "Export portable project" (`components/studio/editor/CommandPalette.tsx`, id `portable.export`).
3. **Desktop side, D-1 to D-7 of §5.10** in `DLWAY-IDE`: recognise a portable project, folder registry, the URL scheme, environment, run, results, never rewrite Web-owned files.
4. **End to end on the reference laptop (RTX 3050 6 GB)** and fill in the checklist at the end of `docs/project-format.md` ("Checklist for the reference laptop"). Then restore the README claim about a shared project format (D7), which was weakened in Phase 0 until this is true.

### Phase 6 and carried-over debt

- Phase 6 as written in §6: concurrent open (two writers, stale `dlway.json`, a run killed mid-write, edited generated code), the `formatVersion` migration skeleton (`lib/portable/migrate.ts`, not built), the Docs and Tutorials pages, remove or rewire the dead `generatePyTorchCode`.
- **Decided but not built:** D6 (a `seed` field in `TrainingSettings`; today the seed is the compiler's `DEFAULT_SEED = 1234` or `ExportInput.seed`, and a browser run records it with `environment.seeded: "false"`), D8 (a CI job running `npm test` and the Python-gated tests; `.github/workflows/` has only `vercel-deploy.yml`). D9: the team granted access to `DLWAY-IDE`; it is reachable, not yet attached.
- Browser-side gaps the compiler already reports (see the Phase 1 and Phase 2 open points in §14): a table feeds the model flat vectors only, so a model reading an 8×8 image from 64 columns cannot train in the browser; fused LeakyReLU/SiLU, SpatialDropout/AlphaDropout (built as plain Dropout) and MultiHeadAttention (built as a plain Dense) are existing browser limits; a PNG holds at most four channels, so the ResNet Block template cannot be trained from image data in either runtime.
- Phase 4 open points: Compare's charts were not seen rendering an imported model's scores (CDN-blocked in the sandbox); an imported image model is not scored on import (an Evaluate step does it); a GPU or Desktop run has never been read back.

### Standing instructions from the person doing this work

- Develop, commit and push **only on `claude/jolly-goldberg-qz7b6w`**. Push with `git push -u origin claude/jolly-goldberg-qz7b6w`; a bot adds `chore: update version` commits, so `git pull --rebase origin claude/jolly-goldberg-qz7b6w` first. Never force-push (a force-push was denied once; ask before trying again).
- **Do not open a PR** unless asked. If the branch's PR has been merged, restart the branch from the default branch rather than stacking commits on merged history (that needs a force-push, so ask).
- Work one phase at a time, on the instruction "go ahead with Phase N". For decisions, "do whatever's recommended" means take the recommendation in this plan.
- Commit messages end with the `Co-Authored-By` and `Claude-Session` trailers the session gives. No model identifier in anything committed.
- `AGENTS.md` says this is not the Next.js you know: read `node_modules/next/dist/docs/` before writing Next-specific code.

### Environment, and what to know before running anything

- **Python for the gated tests.** A venv with Python 3.13 and `torch` 2.15 (the CPU build is enough), `numpy` 2.5, `pyarrow` 26, `safetensors` 0.8, `onnx` 1.23, `pillow` 13, `jsonschema` 4.26 (and `scikit-learn` only for `scripts/make-portable-fixtures.py`). Point `DLWAY_PYTHON` at its `python`. Without it the Python-gated tests skip, they do not fail.
- **Commands.**
  ```bash
  DLWAY_PYTHON=<venv>/bin/python npx vitest run __tests__/portable --testTimeout=120000
  NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p .    # needs the large heap
  node scripts/check-bundle-discipline.mjs
  node scripts/build-portable-runner.mjs --check                  # rebuild without --check after editing lib/portable/runner/python/*.py
  node scripts/build-portable-schema.mjs --check                  # or: npm run build:portable-schema after editing lib/portable/schema.ts
  ```
- **Baselines that are not regressions.** `tsc`: exactly 24 errors, all about `xlsx` (`lib/dataHub/parse/xlsx.ts`, `importWorkbook.ts`, `lib/export/formats.ts`, `__tests__/parity/p16-output.test.ts`), because `cdn.sheetjs.com` is not reachable from the sandbox. ESLint: 3 `react/display-name` errors in `__tests__/components/builder/builderUi.test.ts`, in the committed file. `__tests__/dataHub/xlsx.test.ts` and `profile/session.test.ts` load no tests for the same reason. Under heavy load a few tests time out at 5 s; pass `--testTimeout=120000`.
- **Line endings.** Many files are CRLF (check with `file`; among them `Dock.tsx`, `useBuilderGraph.ts`, `CodeEditor.tsx`, `CommandPalette.tsx`, `RunsPane.tsx`, `tfCodeGenerator.ts`, `projectFolder.ts`, `project-store.ts`, `runHistory.ts`, `runEvaluation.ts`, `package.json`, and two test files). Edit them with something that keeps their endings, or a whole-file diff appears.
- **Things that bit before.** `hyparquet` and its compressors may only be reached by dynamic `import()` outside `lib/dataHub/` (`check-bundle-discipline.mjs`). The page's content security policy does not allow eval, so nothing in the app may run text from a project folder (`lib/portable/weights/tfModel.ts` reads layer text with a parser for this reason). jsdom and Node have different `Uint8Array` realms; wrap a `TextEncoder` in jsdom tests. `pkill -f <pattern>` kills the shell that runs it when the pattern is in the command line: kill by PID.
- **The browser smoke** (`scripts/portable-roundtrip-smoke.mjs`), which needs a running Studio and a Chromium: (1) make the folder with `DLWAY_PYTHON=… DLWAY_ROUNDTRIP_KEEP=.research-validation/portable-roundtrip npx vitest run __tests__/portable/roundTrip.test.ts -t "a table model"`; (2) `scripts/smoke-helpers.mjs` imports Playwright from `.research-validation/browser/node_modules/playwright`, so link an installed Playwright there; (3) in a sandbox without the `xlsx` package put a stub in `node_modules/xlsx` so `next dev` compiles, `rm -rf .next`, run `npx next dev -p 3000`, and warm `/studio/projects` with `curl` (the first compile takes about a minute); (4) `RESEARCH_BROWSER_PATH=<chromium> node scripts/portable-roundtrip-smoke.mjs`. Remove the stub afterwards. The script blocks non-local requests and hands the page a live private-file-system handle in place of the folder picker (see its header for why).

### Where the code is (as built)

Section 13 is the map as planned. As built, `lib/portable/` holds: `schema.ts`, `hash.ts`, `export.ts`, `write.ts`, `zip.ts`, `browserRun.ts`, `keepRun.ts` (writing), `read.ts`, `importRuns.ts`, `runFolders.ts`, `scoreImport.ts`, `removeRun.ts`, `dismissed.ts`, `place.ts` (reading back); `ir/` (`core`, `shapes`, `fromBuilderGraph`, `layerSupport`, `weightLayout`); `lower/pytorch.ts`; `runner/python/*.py` bundled into `runner/files.generated.ts`; `data/` (`exportVersion`, `readVersion`, `parquet`, `split`); `weights/` (`safetensors`, `convert`, `tfModel`). Tests are in `__tests__/portable/` (helpers: `graphs.ts`, `oracle.ts`, `runWorld.ts`, `projectOnDisk.ts`, `referenceInterpreter.ts`); the format specification is `docs/project-format.md`.

---

## 1. Summary

**The claim this module has to make true:** a project made in the Web Studio opens in the Desktop IDE without conversion, trains there on the user's own CUDA GPU, and comes back to the Web Studio with its runs and its trained model.

**Today that claim is false.** The README says the two products "share a single UI language and project file format, so a project moves between them without a conversion step" ([README.md](../../README.md) line 39). The repository's own survey of the Desktop app says the opposite: "No shared code or format with the Web Studio" ([pipelines_next_phases_plan.md](../../pipelines_next_phases_plan.md) §5.1). Every piece of the Web project lives in IndexedDB and OPFS. The folder copy (`.dlway/project.json`) is a dump of browser state. It refers to models as `browser:<assetId>` and to data by OPFS hash, so nothing outside a browser can use it.

**The plan, in one paragraph.** Define a small, documented, versioned **portable project format**: a `dlway.json` marker and index at the folder root, plus a `dlway/` folder holding everything another program needs. For each model design that format holds:
- the canvas graph;
- a **portable model IR** compiled from it;
- generated **PyTorch** code;
- the exact **dataset version** it trains on, as Parquet with hashes and the split pinned;
- a pinned **environment** spec.

Trained weights travel as **safetensors** in PyTorch's layout, with **ONNX** as an inference copy. A **Python runner** written into the project trains, evaluates and predicts with plain `python`, needing only `torch`, `pandas`, `pyarrow` and `safetensors`. It writes each run as a self-describing folder. The Desktop's only required job is to launch that runner on CUDA and watch its event file. The Web Studio's job is to write the format, read runs back from it, and turn their weights into TF.js models it can evaluate and deploy.

**What makes this feasible now:**
- **The Research module already does most of the hard part, for a small layer set.** It has a strict IR (`architectureSchema`), shape inference that rejects incompatible shapes, and a PyTorch lowering plus a TF.js lowering of that IR. It also has canonical JSON hashing implemented identically in TypeScript and Python, and a deterministic native training runtime. M3 generalises that machinery from "a paper's experiment" to "any canvas design inside the portable subset". It does not build a second compiler.
- **Weights can be matched by name.** Every weighted TF.js layer the Builder generates is already named after its canvas node (`layerName(node)` → `L_<nodeId>`, [startingWeights.ts](../../components/studio/builder/startingWeights.ts)). The IR keeps that node id, so a TF.js weight, an IR parameter and a PyTorch `state_dict` key can be mapped one-to-one.
- **Desktop can start small.** It needs to launch a Python process and tail a file. Its job runner already does that **(Desktop, unverified:** `module_jobs.rs` start/cancel/status/tail; `pytorch_detect`/`pytorch_install`/`pytorch_verify`). It does **not** need a canvas port (backlog E3 Desktop, 13 points, Not Started) for the handoff to be real.

**What is deliberately restricted.** Only a **portable subset** of layers round-trips: Dense, Conv2D, Max/Avg/Global-avg pooling, Flatten, BatchNorm, LayerNorm, Dropout, ReLU/LeakyReLU/GELU/SiLU/Sigmoid/Tanh/Softmax, Add, Concatenate. That is the report's own Release-1 subset plus three activations and LayerNorm. A design outside it still trains in the browser exactly as today. The canvas then says *which* nodes keep it browser-only, and "Open in Desktop" explains why instead of producing something that will not run.

---

## 2. Where we are

Read from the code on 31 October 2026.

### 2.1 Web Studio

| Area | Today | Evidence |
|---|---|---|
| Where a project lives | IndexedDB (`projects`, `assets`), datasets in `datasets`/`versions`/`trees`, bytes in per-project OPFS. In Chromium with a folder open, also mirrored to `.dlway/project.json`, `.dlway/visualizations/dashboard.json`, `models/`, `.dlway/datasets/<projectId>/`, `.dlway/pipelines/`. Firefox/Safari: browser storage only. | [docs/project-persistence-and-training-plan.md](../project-persistence-and-training-plan.md) §2; [lib/project-store.ts](../../lib/project-store.ts); [lib/dataHub/materialize.ts](../../lib/dataHub/materialize.ts); [lib/pipelines/portability/folderMirror.ts](../../lib/pipelines/portability/folderMirror.ts) |
| The folder "manifest" | `exportProjectManifest` is `JSON.stringify(StudioProject)`: every asset with browser-specific metadata (`storage: "browser"`, OPFS `hash`, `browser:<assetId>` model paths). Opening a folder merges it back into IndexedDB. No schema, no version beyond `schemaVersion: 1`. | `lib/project-store.ts:915-944`; `components/studio/CodeEditor.tsx:785-790` |
| Model designs | `modelGraph` assets: `{ nodes, connections, viewport, training }` with free-form string/number `config` per node. 82 node types in the registry. | [types.ts](../../components/studio/builder/types.ts); [layerRegistry.ts](../../components/studio/builder/layerRegistry.ts); [lib/ml/modelDesigns.ts](../../lib/ml/modelDesigns.ts) |
| Browser training | `tfCodeGenerator.ts` lowers the graph to TF.js. Weighted layers are named `L_<nodeId>`. Train/validation split is stratified with a fixed in-code seed (42). Per-epoch shuffling uses `Math.random`. Class order is `[...new Set(values)].sort()` (JavaScript string order). | `tfCodeGenerator.ts:417-460, 562, 804-806`; `startingWeights.ts:19-21` |
| "Python" training | The Builder's "Jupyter · Python" target generates **TensorFlow/Keras or scikit-learn**, not PyTorch. Data is embedded as JSON (`hubData`). A PyTorch generator exists (`generatePyTorchCode`) but **nothing calls it**. It is linear only: Add/Multiply merges are emitted as a comment (`x = x  # add merge`), so a residual graph comes out wrong. It has no data loading or training loop. | [pythonCodeGenerator.ts](../../components/studio/builder/pythonCodeGenerator.ts); [codeGenerator.ts](../../components/studio/builder/codeGenerator.ts) lines 135-257 |
| Trained model format | One JSON file per model: TF.js topology plus `weightDataBase64` (TF.js layout, base64). Chosen because folder scanning reads every file as UTF-8 text. | [lib/ml/modelArtifact.ts](../../lib/ml/modelArtifact.ts) header comment, lines 98-121 |
| Folder scanning | Opening a folder reads **every non-dot file** with `file.text()` into editor state, binary or not, whatever its size. | `CodeEditor.tsx:735-753` (`scanDirectory`) |
| Run records | `trainingRun` assets with design snapshot, dataset id/version id/version number, epoch history, duration, model path. No seed, no environment, no hardware, no runtime field. | [lib/ml/runHistory.ts](../../lib/ml/runHistory.ts); [lib/ml/modelSaving.ts](../../lib/ml/modelSaving.ts) |
| Dataset identity | Immutable `DatasetVersion` with `treeId` = hash of the sorted (path, blobHash) list; blobs content-addressed in OPFS. `.dlway` bundle exports datasets, versions, recipes and blobs as a zip with a hashed manifest (fflate, classic zip, 4 GB cap). | `lib/dataHub/model/types.ts:93-123, 326`; [lib/dataHub/bundle/format.ts](../../lib/dataHub/bundle/format.ts) |
| Image dataset loaders | `generatePyTorchLoader` / `generateTfDataLoader` emit loaders for a structured image dataset. | [lib/dataHub/structure/loaderCodegen.ts](../../lib/dataHub/structure/loaderCodegen.ts) |
| ONNX | TF.js → ONNX exporter with a per-layer converter table and a parity check against TF.js (abs + rel tolerance) in a sandboxed ORT Web frame. ONNX import for deployment. | [lib/deploy/onnx/](../../lib/deploy/onnx/) (`export.ts`, `layers.ts`, `parity.ts`) |
| safetensors | A reader only (header + tensor listing for the Data Hub viewer). No writer. | [lib/dataHub/parse/safetensors.ts](../../lib/dataHub/parse/safetensors.ts) |
| Remote compute | An attached Jupyter server (local, Kaggle). Project sync: text only, ≤ 4 MB and ≤ 300 file changes per run, into `.dlway/<project-name>` on the server. | [lib/runtime/remoteRuntimeStore.ts](../../lib/runtime/remoteRuntimeStore.ts) lines 29-30, 176, 215, 245; [docs/remote-compute.md](../remote-compute.md) |

### 2.2 The Research module: the closest thing to M3 that exists

| Piece | What it does | Evidence |
|---|---|---|
| IR | `architectureSchema`: `inputShape`, `layout` (`NC`/`NCHW`/`NHWC`), up to 200 `operations` `{ id, kind, inputs, params }`, `outputId`, `output` (`logits`/`probabilities`/`values`). | [lib/research/schemas.ts](../../lib/research/schemas.ts) lines 72-76 |
| Shape inference | Deterministic topological order; rejects unknown ops, unmapped params, missing inputs, wrong arity, incompatible shapes. Ops: dense, conv2d, maxpool2d, avgpool2d, flatten, relu, tanh, sigmoid, softmax, dropout, batchnorm, add, concat, globalavgpool2d. | [lib/research/generation/shapeInference.ts](../../lib/research/generation/shapeInference.ts) |
| Lowerings | PyTorch `nn.Module` (layout-aware, rejects unverified mappings such as same-padding pooling), TF.js CPU program, scikit-learn logistic regression. | [compile.ts](../../lib/research/generation/compile.ts) `nativeModel`; [templates/native.ts](../../lib/research/generation/templates/native.ts); [templates/browser.ts](../../lib/research/generation/templates/browser.ts) |
| Native runtime | Seeds Python/NumPy/torch/CUDA, atomic checkpoints with RNG state, resumable, `runs/<id>/run.json` with hashes, environment, metrics and predictions, JSON event stream. | `templates/native.ts` lines 37-224 |
| Hashing | `canonicalJson` + `sha256` in TS, and `PYTHON_CANONICAL` producing the same bytes in Python. | [lib/research/hash.ts](../../lib/research/hash.ts); [templates/canonical.ts](../../lib/research/generation/templates/canonical.ts) |
| IR → canvas | `researchGraph` draws the IR as a Builder graph (one direction only; marked "pinned", code authoritative). | [lib/research/generation/graph.ts](../../lib/research/generation/graph.ts) |
| Folder publication | Writes generated files with a journal, backups, and Keep/Replace on files changed outside DLWAY. | [lib/research/generation/publish.ts](../../lib/research/generation/publish.ts) |
| Python-gated tests | `it.skipIf(!process.env.RESEARCH_PYTHON)` runs the generated native project for real. | `__tests__/research/nativeSnapshot.test.ts`, `full.test.ts` |

### 2.3 Desktop IDE (unverified, from this repository's notes)

- Tauri (Rust) shell, Monaco, PTY terminal, LSP. Native PyTorch training studio with run/cancel/list, live metrics, HPO and LR-finder, as code-first panels (`src-tauri/src/*/ml_studio.rs`, `scripts/ml/*.py`). GPU detection and pip-index selection (`pytorch.rs`). A generic child-process job runner (`module_jobs.rs`).
- **No visual model builder** (backlog E3 Desktop: Not Started). Its own "MLOps Pipelines" format lives under `.dlway/modules/mlops-pipelines/`. Its formats do not overlap with the Web's.

### 2.4 What this means

Nothing today can carry a Web design to a native PyTorch run and back. The pieces that would make it work exist, scattered across Research, Data Hub, Deployment and the Builder. M3 is mostly **assembly, a format, and two converters**, not new modelling capability.

---

## 3. Constraints that shape the design

| # | Constraint | Consequence |
|---|---|---|
| C1 | **Pyodide cannot run PyTorch**, and the browser trains with TF.js (frozen at 4.22.0 since Oct 2024). | The same *code* cannot run in both places. The same *graph* can, lowered twice. The browser lowering stays TF.js. |
| C2 | **The File System Access API exposes no absolute path** and exists only in Chromium. | A deep link from the Web cannot tell the Desktop where the folder is. Firefox/Safari need a zip. |
| C3 | **Folder scanning reads every file as text** (`scanDirectory`). | Weights and Parquet in a visible folder would be pulled into editor memory as garbage text. This must be fixed before binaries go in visible folders (Phase 0). |
| C4 | **TF.js and PyTorch disagree on layout and defaults.** Conv kernels: TF.js `[kh, kw, in, out]`, PyTorch `[out, in, kh, kw]`. Dense: `[in, out]` vs `[out, in]`. Flatten after a conv flattens H·W·C (NHWC) vs C·H·W (NCHW). BatchNorm: Keras `momentum=0.99` means PyTorch `momentum=0.01`, and epsilon defaults are `1e-3` vs `1e-5`. Adam epsilon: TF.js `1e-7`, PyTorch `1e-8`. TF "same" padding with stride > 1 pads asymmetrically; PyTorch `padding="same"` refuses stride > 1. | The IR stores **meanings, never library defaults**: explicit epsilon, decay, padding amounts. The weight converter owns every transpose, including the first Dense after a Flatten. |
| C5 | **GPU training is not bit-exact** across devices or libraries. | Parity is defined with a tolerance (forward pass on fixed weights), never as identical training curves. |
| C6 | **Class order and split must be pinned**, or the two runtimes train different tasks. Today the class order is computed from the data in JavaScript string order, and the split from an in-code seed. | The exported run config carries the class list and a written split assignment. Python never recomputes them. |
| C7 | **Both apps may have the folder open at once.** | Run folders are append-only and uniquely named. `dlway.json` is an index either side can rebuild. Design files use hash-checked last-writer-wins with a conflict prompt. |
| C8 | **The fflate bundle path caps a zip at about 4 GB** (no Zip64). | Datasets over the cap travel as files in a folder (Chromium) or by source reference (Kaggle/HF), not inside a zip. |

---

## 4. Options considered

### 4.1 How the same design runs in both places

| Option | What it is | Verdict |
|---|---|---|
| **A. One IR, two lowerings (TF.js in browser, PyTorch native)** | Compile the canvas graph to a strict IR; generate PyTorch from the IR; keep the existing TF.js generator for browser training and check that its parameter table matches the IR. | **Recommended.** Reuses Research's compiler, and leaves the working browser trainer alone. |
| B. Browser trains via ONNX Runtime Web training APIs | One ONNX training graph for both. | No. ORT Web training is experimental, and the report says to evaluate it later. |
| C. Run the PyTorch code in the browser | Pyodide + torch. | Impossible (C1). |
| D. Replace tfCodeGenerator with an IR-based TF.js lowering for portable graphs | One code path from IR to both libraries. | **Later**, not now. It would regress multi-head outputs, image manifests, warm-starts and early stopping that tfCodeGenerator already handles. Revisit once the IR covers them. |

### 4.2 How Desktop takes part

| Option | Desktop work | Verdict |
|---|---|---|
| **R. Run-only** | Recognise a `dlway.json` folder, launch the project's Python runner on CUDA through the existing job runner, show its events, register the `dlway://` scheme. | **Recommended for the FYP.** Small, and it makes the claim true. |
| W. Host the Web Studio UI in the Tauri webview | Embed the Studio build with a Tauri bridge for files and processes. Same canvas on both sides. | Good long-term direction (it matches option A of `pipelines_next_phases_plan.md` §5.2). The webview's own IndexedDB/OPFS means the folder must become the source of truth first. That is exactly what this plan's format does, so W stays open. |
| P. Port the canvas to Desktop natively | Rebuild the Builder in the Desktop codebase. | No. It duplicates the Web canvas and its validation, and the two would drift. |

### 4.3 How Desktop is reached when it isn't installed

The Python runner is plain Python, so the same run folder can be trained:
1. by the Desktop app (recommended path);
2. by hand: `python dlway/designs/<slug>/pytorch/train.py --run dlway/runs/<id>`, printed in the UI as a fallback;
3. later, on an attached Jupyter kernel. This needs binary sync, which today's 4 MB text-only sync cannot do, so it is out of v1.

---

## 5. Design

### 5.1 The portable project folder

```
<project folder>/
  dlway.json                              ← marker + index (text, small, diff-friendly)
  dlway/
    designs/<design-slug>/
      graph.json                          ← the canvas graph (nodes, connections, layout, training settings)
      ir.json                             ← portable IR, compiled from graph.json (generated)
      pytorch/
        model.py                          ← explicit nn.Module (generated, readable)
        runner/                           ← train/evaluate/predict runner (versioned template)
        requirements.txt                  ← pinned (generated from env/)
      tfjs/
        model.json                        ← TF.js topology of the last browser build (generated)
    datasets/<dataset-slug>/v<N>/
      manifest.json                       ← files, sha256 per file, treeId, rows, schema, roles
      data.parquet | images/…             ← the version's content
    runs/<run-id>/
      run.json                            ← what ran: design ir hash, dataset version + hash, config, seed,
                                             runtime, hardware, environment, status, metrics
      config.json                         ← the exact training configuration handed to the runner
      split.json | (split column in data) ← pinned train/validation/test assignment
      events.jsonl                        ← append-only progress events (epoch metrics, checkpoints, errors)
      history.json                        ← per-epoch metrics (final)
      weights.safetensors                 ← trained weights, canonical (PyTorch) layout
      model.onnx                          ← optional inference copy
      checkpoint.pt                       ← optional, native resume only
    env/
      environment.json                    ← python, torch range, torch backend hint, tfjs version, format version
      requirements.lock.txt               ← pinned wheel versions for the runner
  .dlway/                                 ← unchanged: the Web Studio's own browser-state mirror
```

**Why visible `dlway/` and not inside `.dlway/`.** The report's lock-in argument depends on a person being able to open the folder and read `model.py`. `.dlway/` stays the Web's private mirror (hidden, skipped by scanning, browser-specific). Binaries in `dlway/` need the Phase 0 scanning fix (C3).

**Why runs are folders and `dlway.json` is only an index.** Each side can write a run without touching anything the other side writes (C7). If `dlway.json` is lost or stale, either app rebuilds it by walking `dlway/`.

### 5.2 `dlway.json`

```jsonc
{
  "format": "dlway-project",
  "formatVersion": 1,
  "id": "proj_…",                  // the Web project id; Desktop keys its folder registry on it (C2)
  "name": "Fashion CNN",
  "revision": 17,                  // bumped by every writer; used for conflict detection
  "writer": { "app": "web-studio" | "desktop" | "runner", "version": "1.x.y", "at": "2026-…Z" },
  "designs": [
    { "id": "mg_…", "slug": "fashion-cnn", "path": "dlway/designs/fashion-cnn",
      "irHash": "sha256:…", "portable": true, "notPortable": [] }
  ],
  "datasets": [
    { "id": "ds_…", "slug": "fashion-mnist", "versions": [
      { "id": "dsv_…", "number": 3, "path": "dlway/datasets/fashion-mnist/v3", "treeId": "…",
        "contentHash": "sha256:…", "rows": 70000, "bytes": 54800000, "storage": "folder" | "external" } ] }
  ],
  "runs": [ { "id": "run_…", "path": "dlway/runs/run_…", "designId": "mg_…", "datasetVersionId": "dsv_…",
              "runtime": "browser-tfjs" | "native-pytorch", "status": "completed" } ],
  "files": { "dlway/designs/fashion-cnn/pytorch/model.py": "sha256:…" }   // every file a DLWAY writer wrote
}
```

- `files` lists every file a DLWAY writer produced, with its hash. A generated file whose on-disk hash differs was edited by a person. The writer then asks Keep / Replace / Keep both instead of overwriting, using the same rule Research's `publish.ts` uses. M4 (Capsule + Verify) reuses this map.
- `formatVersion` is checked on read. A newer major version is read-only with a message, and older versions are migrated by pure functions (see §5.11).
- Validation: zod schemas in TS (`lib/portable/schema.ts`), plus a JSON Schema generated from them and shipped in the folder so Python and Rust can validate the same thing.

### 5.3 The portable IR (`ir.json`)

The IR generalises Research's `architectureSchema`. It does not replace it: Research keeps its own schema, and both use a shared core (`lib/portable/ir/core.ts`), so the two cannot drift.

```jsonc
{
  "irVersion": 1,
  "designId": "mg_…",
  "input":  { "shape": [28, 28, 1], "layout": "NHWC" },   // logical layout of the data as stored
  "ops": [
    { "id": "n_conv1", "kind": "conv2d", "inputs": ["input"],
      "params": { "filters": 32, "kernel": [3,3], "stride": [1,1], "padding": { "mode": "explicit", "pads": [1,1,1,1] },
                  "dilation": [1,1], "bias": true } },
    { "id": "n_conv1_act", "kind": "relu", "inputs": ["n_conv1"], "params": {} },
    { "id": "n_flat", "kind": "flatten", "inputs": ["n_pool"], "params": {} },
    { "id": "n_fc", "kind": "dense", "inputs": ["n_flat"], "params": { "units": 10, "bias": true } }
  ],
  "output": { "id": "n_fc", "kind": "logits" },
  "parameters": [                                            // the contract both runtimes are checked against
    { "name": "n_conv1.weight", "shape": [32, 1, 3, 3], "dtype": "float32", "tfjs": { "layer": "L_conv1", "var": "kernel", "perm": [3,2,0,1] } },
    { "name": "n_conv1.bias",   "shape": [32], "dtype": "float32", "tfjs": { "layer": "L_conv1", "var": "bias" } },
    { "name": "n_fc.weight",    "shape": [10, 5408], "dtype": "float32",
      "tfjs": { "layer": "L_fc", "var": "kernel", "perm": [1,0], "flattenFrom": { "hwc": [13,13,32] } } }
  ],
  "training": {
    "loss": { "kind": "cross_entropy", "from": "logits", "labelSmoothing": 0 },
    "optimizer": { "kind": "adam", "lr": 0.001, "beta1": 0.9, "beta2": 0.999, "epsilon": 1e-7, "weightDecay": 0 },
    "epochs": 10, "batchSize": 32, "shuffle": true, "seed": 1234,
    "earlyStopping": { "monitor": "val_loss", "patience": 3 } | null
  },
  "data": {
    "task": "classification" | "binary" | "regression",
    "features": ["pixel_0", "…"] | { "image": { "column": "media_ref", "shape": [28,28,1] } },
    "target": "label",
    "classes": ["Ankle boot", "Bag", "…"],                 // pinned order (C6)
    "split": { "column": "__split" } | { "file": "split.json" }
  },
  "provenance": { "graphHash": "sha256:…", "compiler": "portable-ir@1" }
}
```

**Rules the IR enforces:**
1. **Fused activations become separate ops.** Builder Dense/Conv nodes carry an `activation` field; the IR splits it out (`n_conv1` + `n_conv1_act`). Weight names stay on the weighted op.
2. **Every default is written out:** padding as explicit pads (TF "same" with stride > 1 becomes asymmetric `[top, left, bottom, right]`, applied as `F.pad` in PyTorch), BatchNorm as `{ "epsilon", "runningAverageDecay" }` rather than either library's `momentum`, and optimizer epsilon.
3. **`parameters` is the contract.** It lists every weight's canonical name, canonical (PyTorch) shape and the TF.js variable it maps to, with the permutation. The `flattenFrom` hint covers the first Dense after a NHWC Flatten: its input rows are re-ordered from H·W·C to C·H·W.
4. **The softmax at the end is never fused into the loss silently.** If the canvas ends in softmax and the loss is cross-entropy, the IR records `output.kind: "probabilities"` and PyTorch uses `NLLLoss(log(p))` (as Research does), or the user removes the softmax. The canvas validation (§5.9) offers that fix.

**Portable subset v1** (op → builder node types):

| IR op | Builder node(s) | Notes |
|---|---|---|
| `dense` | `dense` | activation split out; `use_bias` |
| `conv2d` | `conv2d` | builder fields `out_channels`, `kernel_size`, `stride`, `padding` (same/valid) |
| `maxpool2d`, `avgpool2d` | `max_pool2d`, `avg_pool2d` | explicit pads; `count_include_pad=False` to match TF |
| `globalavgpool2d` | `global_avg_pool2d` | |
| `flatten` | `flatten` | |
| `batchnorm` | `batch_norm` | explicit epsilon and decay; `num_batches_tracked` created on load |
| `layernorm` | `layer_norm` | normalised over the last axis only in v1 |
| `dropout` | `dropout` | |
| `relu`, `leaky_relu`, `gelu`, `silu`, `sigmoid`, `tanh`, `softmax` | same, `tanh_act` | GELU: the IR records `approximate: "none" \| "tanh"`, set to whichever formula TF.js 4.22's `'gelu'` activation (used at `tfCodeGenerator.ts:191`) computes; the Phase 3 parity test settles it, and PyTorch gets the matching `approximate=` |
| `add`, `concat` | `add`, `concatenate` | shapes checked; concat axis translated by layout |
| — | `input`, `output` | become `input` and the `output`/`data` sections |
| — | `cross_entropy`, `mse_loss`, `bce_loss` | become `training.loss` |
| — | `adam`, `adamw`, `sgd`, `rmsprop` | become `training.optimizer`. RMSProp: TF.js `tf.train.rmsprop(lr, decay, momentum, epsilon, centered)` (`tfCodeGenerator.ts:344-350`) maps `decay` → PyTorch `alpha`, with `epsilon` and `centered` explicit; where the two libraries add epsilon differs, so RMSProp is portable only once the Phase 3 single-step optimizer test passes |

Everything else is **not portable in v1**: LSTM/GRU/RNN, attention and transformer blocks, Conv1D/3D, transposed and separable convs, Embedding, Lambda, multiply/average/subtract/split, the Hugging Face blocks and the classical-ML nodes. The compiler returns one diagnostic per such node (`{ nodeId, reason }`), and the canvas shows it (§5.9).

Of the Builder's nine templates, "Simple CNN (MNIST)" and "ResNet Block" become portable once their nodes map. The tests in §7 assert this. "Autoencoder" is portable only if it avoids transposed convs. The LSTM, Transformer, GPT, GAN and Hugging Face templates are browser-only in v1.

**v2 candidates, each with its known trap:**
- **Embedding:** easy.
- **Conv1D:** layout only.
- **LSTM/GRU:** TF.js defaults `recurrentActivation` to hard-sigmoid. Keras has one bias where PyTorch has two (`b_hh` set to zero). The GRU `reset_after` convention differs.
- **Multi-head attention:** projection packing differs.

**Builder graph → IR** (`lib/portable/ir/fromBuilderGraph.ts`) is a pure function: `(graph, training, dataBinding) → { ir } | { diagnostics }`. It reuses `topoSort`, `collectOutputHeads`, `fedFeatureColumns` and the canvas shape engine of [M1](M1-live-shape-inference.md) (`inferGraphShapes`; `resourceEstimator.ts` if M1 has not landed). It also cross-checks with the generalised Research `inferShapes`, and if the two disagree on any shape that is a compiler bug and the design is reported not portable. BatchNorm `num_features` and LayerNorm `normalized_shape` come from M1's auto fields.

**Multiple Output heads** are out of the v1 subset: one head, one target.

### 5.4 Code generation from the IR

| File | Generator | Basis |
|---|---|---|
| `pytorch/model.py` | `lib/portable/lower/pytorch.ts` | Research `nativeModel()` (`compile.ts`), generalised to the v1 op table and explicit pads. Emits a module whose `state_dict()` keys are exactly the IR `parameters` names (submodules named by op id). |
| `pytorch/runner/` | static, versioned template `lib/portable/runner/` | Research `NATIVE_RUNTIME` (`templates/native.ts`), generalised from "research experiment" to "IR + dataset version + run config". Keeps its seeding, atomic checkpoints, RNG-state resume and event stream. |
| `pytorch/requirements.txt` | from `env/` | `torch` (range, not pinned to a CUDA build: Desktop/`uv --torch-backend=auto` chooses), `numpy`, `pandas`, `pyarrow`, `safetensors`, optional `onnx`. |
| `tfjs/model.json` | existing `tfCodeGenerator` path, unchanged | The browser trainer stays the source of browser runs. After a browser build, its parameter table (`model.weights`: name and shape) is checked against IR `parameters` through the permutations, and a mismatch marks the design not portable with the reason. |

**The runner's contract**, which is all the Desktop needs to know:

```
python dlway/designs/<slug>/pytorch/runner/train.py --run dlway/runs/<run-id> [--device cuda|cpu|mps] [--resume]
python …/runner/evaluate.py --run … --split validation|test
python …/runner/predict.py  --run … --input <file.parquet> --output <file.parquet>
python …/runner/self_check.py --design dlway/designs/<slug>        # model.py vs ir.json parameter table, one forward pass
```

- Reads `config.json` and `ir.json` from the paths named in the run, and the dataset files listed in its `manifest.json`. It verifies each file's sha256 before training and fails with `DATA_HASH_MISMATCH` if one differs.
- Writes `events.jsonl` (one JSON object per line: `started`, `epoch`, `checkpoint`, `warning`, `completed`, `failed`) as it goes, then `history.json`, `weights.safetensors`, optional `model.onnx`, and `run.json` last, atomically (temporary file and rename).
- Exit codes: 0 completed, 2 configuration or data error, 3 out of memory (reserved for M7, which hooks in here), 1 anything else.
- Records hardware (`torch.cuda.get_device_name`, memory, CUDA and driver version), `torch`/`numpy`/`python` versions, seed and duration in `run.json`.

### 5.5 Data

**What is exported for a design:** the dataset version its next run binds to, as a folder `dlway/datasets/<slug>/v<N>/`:
- **Tabular:** one `data.parquet`. The Data Hub already writes Parquet (`lib/dataHub/engine/dataFrameToParquet.ts`, `engine/convert.ts`). The columns are the feature and target columns the IR names, plus a `__split` column holding `train`/`validation`/`test`, computed **by the same JS split code the browser trainer uses** (C6). Python never re-derives the split.
- **Images:** the version's files under `images/…`, with a `labels.parquet` (`path`, `label`, `__split`) built from the structure mapping. The PyTorch `Dataset` comes from `generatePyTorchLoader` ([loaderCodegen.ts](../../lib/dataHub/structure/loaderCodegen.ts)), with resizing fixed to the IR input shape and no silent resizing (same rule as Research).
- `manifest.json`: `{ datasetId, versionId, versionNumber, treeId, contentHash, files: [{ path, sha256, bytes }], rows, schema, roles: { features, target, split }, classes, source }`. `source` repeats the Kaggle/HF reference when the version came from one.

**Preprocessing.** In v1, preprocessing that happens *before* the Builder (PrepFlow, Transform) is already baked into the dataset version, so it travels as data. Preprocessing that happens *inside* the generated TF.js training (one-hot of the target, label indexing) is captured in the IR `data` section. A design whose browser training applies fitted preprocessing the IR does not describe is reported not portable: there must be no hidden normalisation. Fitted-preprocessing portability (`lib/ml/fittedPreprocessing.ts`) is a v2 item.

**Size policy:**

| Version size | Chromium with folder | Firefox/Safari (zip) |
|---|---|---|
| ≤ 2 GB | copied into `dlway/datasets/…` | included in the zip |
| 2 GB – 4 GB | copied | excluded from the zip, with a message; `storage: "external"` with its `source` |
| > 4 GB | copied (no zip cap applies) | `storage: "external"` |

`storage: "external"` means the runner reports `DATA_NOT_PRESENT` with the source reference. Desktop can fetch Kaggle/HF sources itself later (M14 overlaps).

### 5.6 Weights

- **Canonical format:** safetensors with PyTorch-layout tensors named by IR `parameters`. It is chosen because Python reads it with no pickle risk (`torch.load` of a `.pt` would need `weights_only=True` discipline), because the Hugging Face ecosystem uses it, and because the Web already parses its header.
- **New TS pieces:**
  - `lib/portable/weights/safetensors.ts`: a writer, and a full reader that extends the existing header parser to tensor data. Little-endian float32 only in v1.
  - `lib/portable/weights/convert.ts`: `tfjsToCanonical(modelArtifact, ir) → Map<name, Float32Array>` and `canonicalToTfjs(tensors, ir) → weightSpecs + weightData`. All the permutations of C4 live here and nowhere else, driven by IR `parameters`.
- **BatchNorm:** TF.js `gamma/beta/moving_mean/moving_variance` ↔ `weight/bias/running_mean/running_var`. `num_batches_tracked` is created as int64 0 on the way to PyTorch and dropped on the way back.
- **Browser → native warm start:** a browser run's weights can seed a native run (`config.json` `startFrom: "runs/<id>/weights.safetensors"`), mirroring today's in-browser warm start.
- **Native → browser:** an imported native run gets a TF.js `modelArtifact` built by `canonicalToTfjs`. It can then be evaluated, explained and deployed in the browser exactly like a browser-trained model.
- **ONNX:** the runner also exports `model.onnx` (`torch.onnx.export`, opset pinned) when `onnx` is installed. This gives Deployment an inference path that does not depend on the TF.js conversion. Deployment already imports ONNX ([lib/deploy/import/](../../lib/deploy/import/)).

### 5.7 Environment

`env/environment.json`:

```jsonc
{ "python": ">=3.10,<3.14", "torch": ">=2.3,<3", "torchBackend": "auto",
  "packages": { "numpy": ">=1.26", "pandas": ">=2.1", "pyarrow": ">=15", "safetensors": ">=0.4", "onnx": ">=1.16 (optional)" },
  "tfjs": "4.22.0", "runnerTemplate": "portable-runner@1", "formatVersion": 1 }
```

`requirements.lock.txt` is written from a tested set, the way Research records `environment-tested.json`. Each run's `run.json` records what it **actually** ran with. That run record, not the spec, is the reproducibility record M4 builds on. Torch is a range because the right CUDA/ROCm/MPS build is the installer's choice. The Desktop's `pytorch_install` and uv's `--torch-backend=auto` both resolve it **(Desktop, unverified)**.

### 5.8 Runs

`run.json` (one schema for both runtimes; `lib/portable/schema.ts` → `runSchema`):

```jsonc
{ "id": "run_…", "designId": "mg_…", "irHash": "sha256:…", "datasetVersionId": "dsv_…", "dataContentHash": "sha256:…",
  "runtime": "browser-tfjs" | "native-pytorch", "status": "completed" | "failed" | "stopped",
  "config": { … the IR training block, as run … }, "seed": 1234,
  "hardware": { "device": "cuda", "name": "NVIDIA GeForce RTX 3050 Laptop GPU", "memoryGB": 6, "cuda": "13.2" },
  "environment": { "python": "3.11.9", "torch": "2.14.1+cu132", "numpy": "…" },
  "startedAt": "…", "finishedAt": "…", "durationMs": 912345,
  "metrics": { "loss": …, "accuracy": …, "valLoss": …, "valAccuracy": … },
  "artifacts": { "weights": { "path": "weights.safetensors", "sha256": "…" }, "onnx": { … } | null },
  "writer": { "app": "runner", "version": "portable-runner@1" } }
```

**Browser runs are written too.** When a project has a folder, a finished browser run also writes `dlway/runs/<id>/` (weights converted to canonical safetensors). Either app can then list, compare and warm-start from any run. The existing `trainingRun` asset gains `runtime`, `seed` and `portableRunPath` fields. Old records read as `runtime: "browser-tfjs"`.

**Import into the Web.** On folder open, and on a "Check for new runs" action, the Web walks `dlway/runs/`. For each run folder it does not know, with a valid `run.json`, it creates a `trainingRun` asset (and a `modelArtifact` once the weights are converted). The Runs tab then shows it with a runtime badge ("RTX 3050 · Desktop"). Invalid or partial run folders (no `run.json` yet) show as "in progress elsewhere" if `events.jsonl` was touched within the last few minutes, otherwise as "incomplete".

### 5.9 The Web Studio experience

1. **Portability badge in the Builder header:** "Runs in browser and on GPU ✓", or "Browser only: 2 layers ⓘ". The popover lists each blocking node with its reason and a "Select" button. Each blocking node gets a small badge on the canvas. `LayerRail` gets a "Portable layers only" filter. All of this is driven by `fromBuilderGraph` diagnostics, recomputed on edit next to `validateGraph` and shown as a separate group in the Problems tab.
2. **"Open in Desktop" / "Scale to GPU"** (Builder header, the Projects page, the command palette, and a "Train on this computer's GPU" option in the Train dialog):
   1. If the design is not portable, the dialog lists the blockers and stops.
   2. If the project has no folder (Chromium): "Choose a folder for this project". This uses the existing `getProjectFolder({ prompt: true })` inside the click.
   3. It writes or refreshes `dlway.json`, the design folder, the bound dataset version and `env/`, and creates a **pending run folder** with `config.json` and `split`. Progress shows per file, through the acknowledged folder service `lib/pipelines/portability/projectFolder.ts`, so a failed write is shown, not lost.
   4. It launches `dlway://open?project=<id>&run=<run-id>`. Because of C2 the link carries ids, not paths. The Desktop resolves the id from its own folder registry, or asks the person to pick the folder once and remembers it.
   5. If nothing answers the link (focus is not lost within about 2 s), the dialog switches to: "DLWAY Desktop didn't open. Install it, or run this yourself:" followed by the exact `pip install -r …` and `python …/train.py --run …` commands, copyable.
   6. **Firefox/Safari:** step 3 produces `<project>.dlway-project.zip` (a portable folder, not the existing datasets-only `.dlway` bundle) for download. Desktop opens zips by extracting them.
3. **Coming back:** reopening the folder, or "Check for new runs", imports native runs (§5.8). The Runs tab, Compare, Explain and Deployment work on them unchanged, because they are ordinary `trainingRun` + `modelArtifact` assets.
4. **Editing generated code:** `model.py` is marked `# Generated by DLWAY from ir.json — edits are kept but detach this design from the canvas.` If its hash no longer matches `files`, the design shows "Code edited outside the canvas". The next "Open in Desktop" then asks Keep (run the edited code; the canvas becomes read-only for that design, like Research's pinned graphs) or Replace.

### 5.10 What the Desktop implements (contract for `DLWAY-IDE`)

Owned by the Desktop repository. Listed here so both sides build the same thing.

| # | Capability | Detail |
|---|---|---|
| D-1 | Recognise a portable project | A folder or zip whose root has `dlway.json` with `format: "dlway-project"`. Validate against the shipped JSON Schema. Refuse a newer major `formatVersion` with a message. |
| D-2 | Folder registry | Map `dlway.json.id` → absolute path. Updated whenever a project folder is opened. |
| D-3 | `dlway://` URL scheme | `dlway://open?project=<id>[&run=<run-id>]`. Tauri's deep-link plugin. Unknown id → folder picker, then remember. |
| D-4 | Environment | Ensure a Python with the runner's requirements; reuse `pytorch_detect`/`pytorch_install`/`pytorch_verify` **(Desktop, unverified)**. Show the chosen device ("RTX 3050 6 GB, CUDA 13.2") before starting. |
| D-5 | Run | Start `runner/train.py --run <dir> --device cuda` via `module_jobs` **(Desktop, unverified)**. Tail `events.jsonl` for live loss/accuracy. Cancel = SIGINT, then the runner checkpoints and writes `status: "stopped"`. |
| D-6 | Results | List `dlway/runs/*` with the same columns as the Web Runs tab. "Open in Web Studio" = `https://<studio>/studio?openProject=<id>` (the Web asks for the folder if it doesn't hold its handle). |
| D-7 | Never rewrite Web-owned files | The Desktop writes only inside `dlway/runs/<its run ids>/` and bumps `dlway.json` `revision` with `writer.app: "desktop"`. |

### 5.11 Format versioning

- `formatVersion` (project), `irVersion` (model IR) and `runnerTemplate` (runner code) are independent. Each is bumped only for incompatible changes. Additive fields keep the version.
- Migrations are pure functions `migrateProject_v1_v2(json)` in `lib/portable/migrate.ts`, with golden fixtures per version in `__tests__/fixtures/portable/v1/…`.
- A reader that meets an unknown **minor** field ignores it. A writer always writes the newest version it knows, and never downgrades a file written by a newer writer: that file becomes read-only for it.
- The specification itself lives in `docs/project-format.md` and is written in Phase 0, before code.

---

## 6. Phases

Each phase ends in something that can be demonstrated. Estimates are for one person. The two-person schedule is in §11.

### Phase 0 — Groundwork (≈ 1 week)

1. **Folder scanning stops reading binaries** (C3). `scanDirectory` reads only files with a text extension or a UTF-8 sniff of the first 8 KB, under 2 MB. Other files appear in the tree with a "binary · 54 MB" label and are read on demand. This also fixes today's bug where opening a folder with a large CSV, Parquet or image set pulls all of it into memory.
2. **Shared hashing:** move `canonicalJson`/`sha256`/`fingerprint` and `PYTHON_CANONICAL` to `lib/portable/hash.ts`, re-exported from `lib/research/hash.ts` so Research is unchanged.
3. **Write `docs/project-format.md`:** §5.1–§5.8 as a specification, with zod schemas (`lib/portable/schema.ts`) for `dlway.json`, `ir.json`, `run.json` and the dataset `manifest.json`, plus a script `scripts/build-portable-schema.mjs` that emits the JSON Schemas into `public/schemas/portable/v1/`.
4. **Golden fixtures:** a hand-written v1 portable folder (a 2-layer MLP on Iris, a small CNN on 8×8 digits) in `__tests__/fixtures/portable/v1/`, used by every later phase.
5. **Fix the README claim now** (D7): "Both share a single UI language; a shared project format is in progress (docs/module-plans/M3-dual-runtime-handoff.md)."

*Done when:* opening a folder containing a 200 MB Parquet file takes the same time as without it and doesn't grow page memory by 200 MB; schemas validate the fixtures; `npm test` passes.

### Phase 1 — Portable IR and the canvas badge (≈ 2 weeks)

1. `lib/portable/ir/core.ts`: the op table shared with Research. Research's `shapeInference.ts` is re-pointed at it, and its tests must stay green.
2. `lib/portable/ir/fromBuilderGraph.ts`: graph → IR or diagnostics. This covers activation splitting, explicit padding, BN and optimizer normalisation, the `parameters` table with TF.js mappings and permutations, `data` and `training` sections, class pinning and split reference.
3. Shape cross-check between `resourceEstimator.ts` propagation and IR `inferShapes`.
4. Builder UI: header badge, node badges, Problems-tab group, `LayerRail` filter.
5. Unit tests: every v1 op; every non-portable node type yields exactly one diagnostic; the "Simple CNN (MNIST)" and "ResNet Block" templates compile; an LSTM template yields a diagnostic on the LSTM node.

*Done when:* the badge is correct for all nine templates, and editing a portable design into a non-portable one (adding an LSTM) flips the badge within one edit, with the reason.

### Phase 2 — Writing the portable folder (≈ 2 weeks)

1. `lib/portable/lower/pytorch.ts`: IR → `model.py`, generalised from Research `nativeModel()`, including explicit pads, LayerNorm, GELU-tanh, LeakyReLU and SiLU.
2. `lib/portable/runner/`: the runner template generalised from `NATIVE_RUNTIME`, with `train`, `evaluate`, `predict` and `self_check`, plus the event and exit-code contract of §5.4.
3. `lib/portable/data/exportVersion.ts`: dataset version → `data.parquet` (DuckDB) or `images/` + `labels.parquet`, `manifest.json` with per-file sha256, and the `__split` column from the browser's own split function (extracted from `tfCodeGenerator.ts` into a shared module so both use one implementation).
4. `lib/portable/write.ts`: writes the whole tree through the acknowledged folder service, with the `files` hash map and Keep/Replace/Keep-both on edited files (reusing the decision UI from Research publication).
5. Zip export for non-Chromium browsers (`lib/dataHub/bundle/zip.ts`), with the §5.5 size policy.
6. Command palette: "Export portable project" (the button-free entry point; §5.9's buttons come in Phase 5).

*Done when:* for the fixtures and the two portable templates, the exported folder passes schema validation and `python …/runner/self_check.py` passes (Python-gated test); `python …/runner/train.py --run …` completes on CPU in CI-like conditions and writes a valid `run.json`.

### Phase 3 — Weights interchange and parity (≈ 2 weeks)

1. `lib/portable/weights/safetensors.ts` (writer + full reader).
2. `lib/portable/weights/convert.ts` (`tfjsToCanonical`, `canonicalToTfjs`), driven by IR `parameters`.
3. Browser runs, when a folder is attached, also write `dlway/runs/<id>/` with canonical weights.
4. **Parity tests** (Python-gated, `DLWAY_PYTHON` with torch):
   - Per op: random weights → TF.js forward (Node, `@tensorflow/tfjs` CPU) and PyTorch forward on the same input agree within abs `1e-4` + rel `1e-3`.
   - Whole model: a TF.js-trained fixture is converted, loaded in PyTorch, and gives the same predictions on 64 rows within tolerance; and the reverse.
   - The flatten permutation case, BatchNorm in eval mode, asymmetric "same" padding with stride 2.
   - Optimizers: one step of Adam, AdamW, SGD (with and without momentum) and RMSProp from the same weights, gradients and hyperparameters gives the same updated weights within tolerance. An optimizer that fails is reported as not portable, not silently swapped.

*Done when:* every v1 op and both portable templates pass both directions of the parity tests.

### Phase 4 — Reading runs back into the Web (≈ 1.5 weeks)

1. `lib/portable/read.ts`: walk `dlway/runs/`, validate, and import unknown runs as `trainingRun` + `modelArtifact` assets (weights via `canonicalToTfjs`). Idempotent by run id.
2. Runs tab: runtime and hardware badge, "in progress elsewhere" and "incomplete" states, and "Check for new runs".
3. `trainingRun` gains `runtime`, `seed`, `hardware`, `portableRunPath`, read compatibly by `runHistory.ts`.
4. Compare, Explain, Evaluate and Deployment are verified to work on an imported native run (a smoke script, `scripts/portable-roundtrip-smoke.mjs`, in the repo's CDP-smoke style).

*Done when:* a run trained by the Python runner outside the browser appears in the Runs tab after "Check for new runs", and can be evaluated and deployed as a web page whose answers match the runner's `predict.py` on the same rows within tolerance.

### Phase 5 — Handoff experience and Desktop integration (≈ 2–3 weeks, with the Desktop repository)

1. Web: the "Open in Desktop" / "Scale to GPU" flow of §5.9, the pending run folder, the `dlway://` launch with the not-installed fallback, and the Firefox/Safari zip path.
2. Desktop (in `DLWAY-IDE`): D-1 … D-7. **This work starts with a half-day audit of `DLWAY-IDE`** (its job runner, Python/env handling and Tauri plugins), because every Desktop detail in this plan is unverified.
3. End-to-end on the reference laptop (RTX 3050 6 GB): Web canvas → Open in Desktop → CUDA training with live metrics in Desktop → back in the Web, with the run listed, evaluated and deployed.

*Done when:* the five-step demo of §12 runs on the reference laptop without a terminal.

### Phase 6 — Hardening (≈ 1 week)

1. Concurrent-open behaviour (C7): two writers, stale `dlway.json`, a run killed mid-write, edited generated code.
2. The `formatVersion` migration skeleton with a v1 → v1.1 additive test.
3. User documentation (a Docs page and a Tutorials page via `lib/content/`) and the README update (D7).
4. Remove or rewire the dead `generatePyTorchCode` so there is one PyTorch generator.

*Done when:* the §7 matrix passes and the docs describe exactly what the badge allows.

---

## 7. Testing

| Level | What | Where |
|---|---|---|
| Unit | Graph → IR for every op and every non-portable type; IR → `model.py` text snapshots; schema validation of fixtures; `files` hash-map conflict logic; size policy; split function shared and stable | `__tests__/portable/*.test.ts` (vitest) |
| Golden fixtures | v1 folders read, written and migrated; byte-identical rewrite of an unchanged project (no spurious diffs) | `__tests__/fixtures/portable/v1/` |
| Python-gated | `self_check.py`, CPU `train.py` on fixtures, both parity directions per op and per template | `it.skipIf(!process.env.DLWAY_PYTHON)`, following `__tests__/research/nativeSnapshot.test.ts` |
| Round trip | Web export → runner train → Web import → evaluate/deploy agrees with `predict.py` | `scripts/portable-roundtrip-smoke.mjs` (CDP, like `scripts/research-ui-smoke.mjs`) |
| Desktop | D-1 … D-7 against the golden fixtures | in `DLWAY-IDE` |
| Manual, reference hardware | RTX 3050 6 GB laptop: CUDA run, cancel and resume, run while the Web has the folder open | checklist in `docs/project-format.md` |

There is no CI workflow that runs tests today (`.github/workflows/vercel-deploy.yml` only versions). This plan does not add one. Adding `npm test` plus a Python-gated job would protect the format, and is decision D8.

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| TF.js ↔ PyTorch numeric mismatch beyond tolerance for some op | Medium | High: weights come back wrong | The per-op parity tests gate the subset. An op that fails is not in v1. |
| Flatten/layout permutation bug corrupts the first Dense layer silently | Medium | High | Dedicated parity case; the IR `flattenFrom` is the only place the permutation exists. |
| Desktop repository differs from this repo's notes | Medium | Medium: Phase 5 Desktop part re-planned | Phase 5 starts with an audit. The runner works without the Desktop (§4.3), so the claim degrades to "run this one command" rather than failing. |
| `dlway://` not registered, or blocked by the browser | Medium | Low | Not-installed fallback with copyable commands. |
| Large datasets (> 4 GB) on Firefox/Safari | High for big data | Medium | `storage: "external"` + source reference. Recommend Chromium in the UI. |
| People edit generated `model.py` and expect the canvas to follow | Medium | Medium | Hash detection, "detached" state, Keep/Replace (§5.9 item 4). |
| Scope creep into LSTM/attention in v1 | High | High: schedule | v1 subset is fixed by D3. v2 list with known traps (§5.3). |
| Two apps writing at once | Low | Medium | Append-only runs, rebuildable index, `revision` check. |
| The browser split and class order drift from what was exported | Low | High | One shared split function, explicit `classes` in IR, and the runner refuses data whose hash differs. |

---

## 9. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Folder layout: visible `dlway/` (needs the scanning fix) or hidden inside `.dlway/` | **Visible `dlway/`.** Readable code is the anti-lock-in argument, and the scanning fix is needed anyway. **Decided 31 Oct 2026: as recommended.** |
| D2 | Canonical weight layout | **PyTorch layout in safetensors.** The heavy training runs there, and Hugging Face uses it. **Decided 1 Nov 2026: as recommended.** |
| D3 | Portable subset v1 | **As in §5.3**, fixed for the FYP. Embedding/Conv1D are v1.1 if time allows. LSTM/attention are v2. **Decided 31 Oct 2026: as recommended.** |
| D4 | Desktop depth | **Run-only (R)** for the FYP. Keep "host the Web UI in Tauri" (W) as the stated direction. **Decided 31 Oct 2026: as recommended.** |
| D5 | Should browser runs also be written to `dlway/runs/` when a folder is open? | **Yes.** One run history across both runtimes. **Decided 1 Nov 2026: as recommended.** |
| D6 | Is a seed added to the Builder's training settings (today the split seed is hard-coded at 42 and shuffles use `Math.random`)? | **Yes:** a `seed` field in `TrainingSettings`, used for the split and recorded in every run. Browser shuffles stay non-deterministic, and the run says so. **Decided 1 Nov 2026: as recommended.** *Build state (1 Nov 2026): not built. The seed is the compiler's `DEFAULT_SEED` or `ExportInput.seed`; browser runs record it with `environment.seeded: "false"`.* |
| D7 | The README sentence claiming a shared format | **Change it in Phase 0**, and restore the claim when Phase 5 is done. **Decided 31 Oct 2026: done now** — README line 39 changed in the same commit as the M4 plan. *Build state: README line 39 already says the shared format "is planned but not built yet" and links here (changed in 0a9f28e); restoring the claim waits for Phase 5.* |
| D8 | Add a CI job running `npm test` (and the Python-gated tests) | **Yes, separately from this plan.** Small, and it protects the format. **Decided 1 Nov 2026: as recommended.** *Build state: not built; `.github/workflows/` has only `vercel-deploy.yml`.* |
| D9 | Access to `DLWAY-IDE` for Phase 5 | Needed. This session could not open it. **Decided 1 Nov 2026: access is needed; the team grants it (not yet available to this session).** *Build state (1 Nov 2026): `Overproness/DLWAY-IDE` is now listed for this account and can be attached with `add_repo`; not yet opened or audited.* |

---

## 10. Out of scope

- A multi-target compiler beyond TF.js (browser) and PyTorch (native), as the report says.
- Training PyTorch in the browser (impossible), and ONNX Runtime Web training (experimental).
- Real-time sync between the two apps. Handoff is through files; live collaboration is P3 future work in the report.
- Keras/TensorFlow as a native backend (the report cuts it; TF is maintenance-only).
- Classical-ML (scikit-learn) graphs. They have their own Python generator and are a natural v1.1, but are not needed for the claim.
- Hugging Face fine-tune graphs (`hf_*`), which already have their own script and kernel path in Fine-Tune.
- Running the portable runner on an attached Jupyter kernel (needs binary sync; later).
- Multi-GPU and distributed training (backlog E11).

---

## 11. Effort

| Phase | One person | Notes |
|---|---|---|
| 0 Groundwork | 1 week | |
| 1 IR + badge | 2 weeks | |
| 2 Writer | 2 weeks | |
| 3 Weights + parity | 2 weeks | needs a machine with PyTorch |
| 4 Reader | 1.5 weeks | |
| 5 Handoff + Desktop | 2–3 weeks | half Web, half Desktop; starts with the Desktop audit |
| 6 Hardening | 1 week | |
| **Total** | **11.5–12.5 weeks** | **About 6–7 weeks with two people.** Phases 2 and 3 can run in parallel once Phase 1's IR is fixed, and Phase 5's Desktop half can start after Phase 2. |

This is consistent with the report's "L (1–2 months)" for two people. It is the largest module in the plan set, and it is the one the thesis rests on.

---

## 12. What can be claimed after each phase

| After | Safe claim |
|---|---|
| Phase 2 | "Any canvas design in the portable subset exports to readable PyTorch code, its pinned dataset and a runner that trains it with plain Python." |
| Phase 3 | "Weights move between the browser (TF.js) and PyTorch with forward-pass agreement within 1e-4, tested per layer." |
| Phase 4 | "A model trained natively comes back into the Web Studio and is evaluated and deployed like any other." |
| Phase 5 | "To our knowledge, DLWAY is the only workspace whose same project folder runs client-side in the browser and natively on local CUDA." (The report's §10.3 safe claim, now true.) |

**The one-minute demo (report §7.2 step 3), as this plan delivers it:**
1. Chrome, nothing installed: build the Simple CNN on the canvas and train two epochs in the browser.
2. The badge says "Runs in browser and on GPU ✓". Click "Scale to GPU".
3. DLWAY Desktop opens on the project and shows "RTX 3050 6 GB · CUDA". Click Run, and loss curves stream.
4. Back in Chrome: "Check for new runs". The CUDA run appears beside the browser run in Runs/Compare.
5. Deploy the CUDA-trained model as a static page and open it on a phone (M11).

---

## 13. File map

New:

```
lib/portable/
  hash.ts                      shared canonical JSON + sha256 (moved from lib/research/hash.ts, re-exported there)
  schema.ts                    zod: dlway.json, ir.json, run.json, dataset manifest
  ir/core.ts                   op table shared with Research
  ir/fromBuilderGraph.ts       canvas graph → IR | diagnostics
  ir/shapes.ts                 generalised inferShapes
  lower/pytorch.ts             IR → model.py
  runner/                      runner template files (train/evaluate/predict/self_check)
  data/exportVersion.ts        dataset version → Parquet/images + manifest + split
  data/split.ts                the one split function (extracted from tfCodeGenerator.ts)
  weights/safetensors.ts       writer + full reader
  weights/convert.ts           TF.js ⇄ canonical
  write.ts / read.ts           folder writer (via acknowledged folder service) / run importer
  migrate.ts                   format migrations
docs/project-format.md         the specification
scripts/build-portable-schema.mjs
scripts/portable-roundtrip-smoke.mjs
__tests__/portable/…           unit, golden, Python-gated parity
__tests__/fixtures/portable/v1/…
public/schemas/portable/v1/*.schema.json
```

Changed:

```
components/studio/CodeEditor.tsx            scanDirectory: binary/size-aware (Phase 0)
components/studio/builder/BuilderCanvas.tsx portability badge, node badges
components/studio/builder/LayerRail.tsx     portable-only filter
components/studio/builder/Dock.tsx          Problems group; Runs tab runtime badge, "Check for new runs"
components/studio/builder/dialogs.tsx       "Train on this computer's GPU"; Open in Desktop dialog
components/studio/builder/types.ts          TrainingSettings.seed (D6)
components/studio/builder/tfCodeGenerator.ts  use lib/portable/data/split.ts; seed from settings
lib/research/hash.ts, generation/shapeInference.ts  re-pointed at lib/portable (behaviour unchanged)
lib/ml/runHistory.ts, lib/ml/modelSaving.ts runtime/seed/hardware/portableRunPath
README.md                                   D7
```

### 13.1 As built, against this map

`lib/portable/` is as listed, plus the reading-back files (`importRuns.ts`, `runFolders.ts`, `scoreImport.ts`, `removeRun.ts`, `dismissed.ts`, `place.ts`), `keepRun.ts`, `browserRun.ts`, `zip.ts`, `data/readVersion.ts`, `data/parquet.ts` and `weights/tfModel.ts`. Not built from the "Changed" list: `TrainingSettings.seed` (D6), the "Train on this computer's GPU" option and the Open in Desktop dialog (Phase 5), `lib/portable/migrate.ts` (Phase 6). Built differently: the portability UI is in `PortabilityBadge.tsx`, `LayerRail.tsx`, `BuilderCanvas.tsx` and the Problems group; the export dialog is `components/studio/portable/ExportPortableDialog.tsx`, opened from the command palette; the Runs tab is `RunsPane.tsx`, not `Dock.tsx`; the split lives in `lib/portable/data/split.ts` and is held equal to the generated code's text by a test rather than shared with it.

---

## 14. Implementation status

### Phase 0, groundwork: built (1 November 2026)

| Plan item | What was built | Where |
|---|---|---|
| 1. Folder scanning stops reading binaries | `readFileForEditor` decides from the name, the size (2 MB) and the first 8 KB whether a file is text. A file left out is listed in the tree with a label ("binary · 54 MB"), is never in the text map (so Save cannot touch it), and opens read-only with a notice. The map is passed through `showProject`, so it cannot leak into the next project opened. | `lib/studio/folderScan.ts`; `components/studio/CodeEditor.tsx`; `explorer/FilesPanel.tsx`, `explorer/files.ts` |
| 2. Shared hashing | `canonicalJson`, `sha256`, `fingerprint`, `newId` and `PYTHON_CANONICAL` moved; the Research files re-export them, so Research is unchanged | `lib/portable/hash.ts` |
| 3. Specification and schemas | `docs/project-format.md`; zod schemas for `dlway.json`, `ir.json`, `config.json`, `run.json`, the dataset manifest, `environment.json` and event lines; seven JSON Schemas generated into `public/schemas/portable/v1/`; `npm run build:portable-schema` / `check:portable-schema` | `lib/portable/schema.ts`; `scripts/build-portable-schema.mjs` |
| 4. Golden fixtures | `iris-mlp` and `digits-cnn`: real Parquet, hashes recomputed by tests. **A pending run, not a completed one** (see below). | `scripts/make-portable-fixtures.py`; `__tests__/fixtures/portable/v1/` |
| 5. README claim | Done earlier (D7) | `README.md` |

**Verified:** 68 tests in `__tests__/portable/` (with Python enabled: the TypeScript/Python hash parity on three values including keys outside the BMP, `jsonschema` accepting all ten fixture documents against the published schemas, and the fixtures' `model.py` compiling); the Research suite (233 tests, unchanged); the editor, builder, component and explorer suites (677 tests); `tsc` and ESLint show nothing new (the only `tsc` errors are the 24 caused by the `xlsx` package being unreachable in the sandbox); the bundle-discipline check passes. The published JSON Schemas were also mutation-checked: twelve corruptions of a fixture, each accepted or rejected as it should be.

**Not verified:**
- *In a browser.* The plan's check for item 1 (a 200 MB Parquet file does not slow opening or grow page memory) has not been run; the helper is unit-tested and the wiring type-checked and linted only.
- *The whole test suite.* An unfiltered `vitest run` did not complete in this sandbox (a worker ran out of memory), so no whole-suite figure exists. The `xlsx` package is hosted on `cdn.sheetjs.com`, which the sandbox blocks, so the Excel tests could not be run at all.
- *The hand-written `model.py` files were compiled, not run.* No PyTorch was installed; Phase 2's generator, and Phase 3's parity tests, are what will run them.

**Changes to the plan:**
- The fixtures carry **no completed run**. A completed run needs real weights and metrics from the runner or the browser, and writing them by hand would be inventing numbers. Phases 2 to 4 add a real one.
- `requirements.lock.txt` is not in the fixtures: it is written from a set a runner was tested with, and none has been.
- The additions listed under "Differences from the plan" in `docs/project-format.md` (`formatVersion` on run/config/manifest, `nodeId` on ops, `error` on a failed run).
- `.gitignore` gained an exception for the fixtures' `requirements.txt` (the repository ignores `*.txt`).

### Phase 1, the portable IR and the canvas badge: built (1 November 2026)

| Plan item | What was built | Where |
|---|---|---|
| 1. Shared op table | Size arithmetic (`windowCount`, `samePads` with TensorFlow's odd cell *after*, `spatialPads`, `outputSize`) and the one-input/many-input rule. Research's `inferShapes` now takes its `dimension` and its merge-op check from it; nothing else of Research changed. | `lib/portable/ir/core.ts`; `lib/research/generation/shapeInference.ts` |
| 2. Compiler | `lowerGraph(graph)` (ops, parameters, shapes, optimizer; no dataset), `portabilityOf(graph)` (the badge's answer), `fromBuilderGraph({ graph, designId, graphHash, dataset, training, seed })` (the whole IR, validated against `irSchema` and re-inferred before it is returned). The layer-type table with a reason for each type the IR cannot carry. `weightLayout.ts` says what `perm` and `flattenFrom` mean. | `lib/portable/ir/fromBuilderGraph.ts`, `layerSupport.ts`, `weightLayout.ts` |
| 3. Shape cross-check | Against **TensorFlow.js itself**, not `resourceEstimator.ts` (which never computes a convolution's or pool's spatial size). Each node is built as the layer the code generator writes (`tfLayer`, now exported), and its shape, its weights and its answer are compared with the IR's. M1's engine has not landed; when it does it should be held to `opOutputShape` the same way. | `__tests__/portable/tfjsOracle.test.ts` |
| 4. Builder UI | Header pill ("Portable ✓" / "Browser only · N") with a popover that lists each blocker and a Select button; a "browser only" tag on each blocking node; a "Portability" group in the Problems tab (blockers and notes, not counted among the errors and warnings); "Portable layers only" switch on the rail (remembered). Recomputed from the graph on every edit. | `PortabilityBadge.tsx`, `BuilderNode.tsx`, `Dock.tsx`, `LayerRail.tsx`, `BuilderCanvas.tsx`, `useBuilderGraph.ts` |
| 5. Tests | Every v1 op kind; one diagnostic on its own node for each of the 54 layer types (of the registry's 82) the IR cannot carry; the registry held to the table (a new layer type fails a test until it is classified); the nine templates; the edit sequence through the editor's reducer and undo; the compiler's output equal to the iris fixture's whole `ir.json`, and to the digits fixture's ops and parameter table. | `__tests__/portable/` |

**The nine templates:** Simple CNN, ResNet Block and Autoencoder are portable. LSTM (LSTM and Embedding), Transformer and GPT (attention blocks, positional encoding; the Transformer's `[512, 128]` Input), both Hugging Face templates (the HF blocks) and the GAN (a second Input) are browser-only, each with its reason.

**Verified:**
- The oracle: 42 tests build real TF.js layers for the Simple CNN template, a small ResNet block, vector layers with every activation, strided and even-kernel "same" convolutions, Concatenate, Add and LayerNorm over channels, and require the shapes after every node, the exact tensors TF.js holds (names, sizes, buffers) and the answer from a plain-loop interpreter that reads the weights through the parameter table to agree to 2·10⁻⁴. Explicit padding is checked on nine size/kernel/stride combinations against `tf.conv2d(..., "same")`.
- The oracle catches mistakes: four deliberate ones (the odd padding cell put before, `flattenFrom` dropped, a wrong convolution permutation, a batch-norm buffer not marked) each made it fail.
- 788 tests pass in the 48 files that touch the builder, Research or the portable code (15 skipped, as before); `tsc` shows only the 24 `xlsx` errors, ESLint 0 errors, the bundle-discipline and schema checks pass.
- **In a browser** (a temporary page that mounted the Builder; not committed): loading Simple CNN gave "Portable", adding an LSTM gave "Browser only · 1" with the tag on the LSTM and its reason in the popover, undo gave "Portable" again, the Problems tab showed the group, and the rail switch narrowed the list to the 28 portable layer types. No console errors.

**Not verified:**
- Nothing ran on PyTorch (none installed). The interpreter is the executable meaning of the IR in the canonical layout; Phase 2's generator and Phase 3's parity tests are what hold PyTorch to it.
- Batch-norm and optimizer behaviour *during training* (the running average's update, RMSProp's epsilon) is not compared; only inference with given statistics is. Phase 3.
- The browser check was on a page without a project or sign-in, so saving, switching designs and the Studio shell were not exercised. The Excel tests still cannot run here.

**Changes to the plan:**
- `fromBuilderGraph` takes one input object (graph, design id, graph hash, dataset, training settings, seed) rather than three positional arguments, and `portabilityOf(graph)` is the entry the badge uses: it needs no dataset.
- The IR describes the browser's model (see "From the canvas" in `docs/project-format.md`): ignored canvas fields become notes, not blockers. The browser's own gaps are blockers: a fused LeakyReLU/SiLU cannot be built by TF.js.
- **Frozen layers and RMSProp are browser-only** for now (the IR has no freeze flag; RMSProp waits for Phase 3's single-step test, so `rmsprop` is not in the portable list).
- **One fix to existing code:** a Conv2D/Conv1D with Activation "None" threw when the browser built it ("none" is not a TF.js activation; Dense already mapped it to "linear"). The ResNet Block template does this. Fixed in `tfCodeGenerator.ts` (one helper), covered by the oracle.

**Open points for the browser side (not changed here):**
- A table feeds the model flat vectors only, so a model that reads an 8×8 image from 64 columns (the `digits-cnn` fixture's shape) cannot train in the browser. The compiler says so (`input-data-mismatch`). Either the code generator learns to reshape, or the fixture's pattern is dropped from the format's "tabular" case.
- The fused LeakyReLU/SiLU choice (the GAN template's discriminator) and SpatialDropout/AlphaDropout (built as plain Dropout), and MultiHeadAttention (built as a plain Dense) are existing browser gaps that now show up as reasons.
- Pixel scaling of image datasets is decided by the image export (Phase 2); the IR records only the column and the shape.

### Phase 2, writing the portable folder: built (1 November 2026)

| Plan item | What was built | Where |
|---|---|---|
| 1. `model.py` | IR → a standalone PyTorch module: a submodule per op named by its id (so `state_dict()` keys are the IR's parameter names), explicit padding (uneven padding with `F.pad`), Glorot-uniform kernels and zero biases, batch-norm's decay turned into PyTorch's momentum, LayerNorm over the channels by moving them last and back. It takes the data's layout and moves a feature map to channel-first itself. | `lib/portable/lower/pytorch.ts` |
| 2. Runner | `train`, `evaluate`, `predict`, `self_check` as real Python (`common.py` shared): hash checks before training, an event stream, a checkpoint per epoch, stop on SIGINT and `--resume`, `weights.safetensors`, optional `model.onnx`, `run.json` last and atomically, the exit codes of §5.4. Bundled into a TypeScript string table by `npm run build:portable-runner` (`--check` in a test) and written into each design's `pytorch/runner/`. | `lib/portable/runner/python/*.py`; `scripts/build-portable-runner.mjs` |
| 3. Dataset export | A dependency-free, deterministic Parquet writer; the browser's split rule as one function, held equal by a test to the helper text the generated code carries; a dataset version to `data.parquet` (or `images/` + `labels.parquet`) with per-file hashes, the content hash and `manifest.json`. | `lib/portable/data/{parquet,split,exportVersion}.ts` |
| 4. Writing | `buildPortableProject` makes every file in memory and the `dlway.json` that indexes them (merging with an existing one, revision +1); `writePortableProject` writes through the acknowledged folder service with Keep / Replace / Keep both for files edited since, refuses an index it cannot trust, detects another writer, and writes the index last. | `lib/portable/export.ts`, `write.ts` |
| 5. Zip | `<design>.dlway-project.zip` with the §5.5 size policy (a version over 2 GB, or with more than 60,000 files, is left out and marked `storage: "external"`). | `lib/portable/zip.ts` |
| 6. Command | "Export portable project" in the command palette opens a dialog in the Model Builder (which holds the model as drawn and the dataset it is bound to): what stops an export and why, write to the folder or download a zip, the decision list for edited files, and the commands to run. | `components/studio/portable/ExportPortableDialog.tsx`; `BuilderCanvas.tsx`; `CommandPalette.tsx`; `StudioShell.tsx` |

**Verified** (with a scratch Python 3.13 venv holding torch 2.15 CPU, numpy, pyarrow, safetensors, onnx, Pillow, jsonschema; `DLWAY_PYTHON` points at it):
- **Cross-runtime parity.** For eight graphs (the Simple CNN template, a scaled ResNet block, every activation, strided and even-kernel "same" convolutions, kernel 4 stride 3, the flatten re-ordering, Concatenate, Add, batch-norm and layer-norm in evaluation mode) the same random weights in a TensorFlow.js model and in the generated `model.py` give the same answers within 10⁻⁴ + 10⁻³ relative, and `state_dict()` has exactly the IR's parameter names.
- **The runner, on exported projects.** 15 tests: the project validates under the zod schemas and, in Python, the published JSON Schemas; pyarrow reads the Parquet exactly; `self_check` passes and fails with the reason; `train` runs on CPU and leaves events, checkpoint, history, weights (hash recorded), ONNX (checked with `onnx.checker`) and a valid `run.json`; a finished run is not overwritten; `evaluate` reproduces the run's validation loss and accuracy; `predict` returns probabilities that sum to one; changed data, missing data and a changed `ir.json` each fail with the right code and leave a failed `run.json`; a run stopped with SIGINT and resumed ends with weights **identical bit for bit** to an uninterrupted one; an image dataset (the 8×8 digits as PNG files) trains a CNN with batch-norm to over 70% on rows it did not train on; the Simple CNN template, exported with 28×28 images, self-checks and trains an epoch; the full-size ResNet block self-checks.
- **Images.** The Python resize equals `tf.image.resizeBilinear` on six shapes.
- **Canonical JSON.** The runner's hash function equals TypeScript's on values including non-BMP keys.
- **In Chromium** (a temporary page that mounted the Builder with a seeded project, design and dataset; not committed): the open-view request opened the dialog, the project was built in the page, the zip downloaded, and the unzipped project passed `self_check`, trained on CPU, and validated under the JSON Schemas. No console errors.
- **Writing and the dialog, without a real folder:** against the in-memory folder fake and a jsdom dialog: first write, nothing rewritten the second time, an edited file kept unless Replace or Keep both is chosen, a stale index, a failed or short write, a folder the browser would not open.
- 863 tests pass in the 62 files that touch the builder, Research, the palette, the shell, zip or the portable code with no Python (40 skipped for lack of it); 328 of 328 in `__tests__/portable` with it. `tsc` shows only the 24 `xlsx` errors; ESLint 0 errors; the bundle-discipline, schema and runner checks pass.

**Not verified:**
- **No GPU run has been made**, and none on MPS: only CPU. The device selection, `--device cuda`, the CUDA hardware record and the ONNX/CUDA path are written but unexercised.
- **The real folder picker.** Writing through `showDirectoryPicker` was not run (a browser permission prompt cannot be automated here); the folder service it uses is existing code, and everything above it was tested against a fake. The palette entry itself was not clicked inside the signed-in Studio shell: the request it makes was sent as the event, and the shell code type-checks.
- **Python 3.10 to 3.12 and other torch versions.** The runner says it needs 3.10+; only 3.13 and torch 2.15 were available.
- **Training dynamics against the browser.** Only inference is compared (above). Batch-norm's running-variance update (PyTorch uses the unbiased variance, TensorFlow.js the biased one), RMSProp's epsilon and the optimizers' steps are Phase 3.
- **Scale.** An image dataset is loaded into memory whole (a float32 array); the exporter reads every image through one at a time. Neither has been tried on a large dataset. The zip writer's 4 GB and entry limits are checked by unit tests with small limits, not by a real large archive.
- The Excel tests still cannot run here.

**Changes to the plan:**
- **`model.py` takes the data's layout.** The plan's fixtures said the model took NCHW and the runner reshaped; the model now takes the IR's layout and permutes itself, so ONNX export and every caller see the data as stored. The fixtures' `model.py` were regenerated from the generator (and a test requires them to stay equal to it), where they had been hand-written.
- **The Parquet writer is our own, not DuckDB.** The files are hashed, so their bytes must be a function of the table alone; a general writer puts versions and layout choices in them. It is 250 lines, read by hyparquet and pyarrow.
- **The split is written twice, once held to the other.** The plan said to extract the generated code's helper so one implementation is shared; that helper is text that runs in a worker, and the page's CSP does not allow eval. `holdOutPositions` is the same algorithm in TypeScript, and a test runs both on many inputs and requires the same rows.
- **The runner is Python files, not a string template.** They are bundled into a TypeScript table by a build script (like the schema and deploy-runtime ones); the committed source's canonical-JSON function is a placeholder the build fills in from `hash.ts`.
- **`events.jsonl` `t` is a Unix time in milliseconds** (as the spec says); an image is resized the way the browser resizes it, not the way Pillow does.
- **Export makes a pending run** (a `config.json`), so the runner can be started at once; every export with "also prepare a run" ticked makes a new one.
- **The dialog lives in the Model Builder**, not the shell: the command routes to it by the existing open-view request.

**Open points:**
- The Builder's header and the Projects page get "Open in Desktop" / "Scale to GPU" buttons in Phase 5; today's entry is the command palette.
- Image datasets lose their `media_ref` names on export (files are numbered). *Done in the Phase 4 follow-up:* `labels.parquet` keeps the Data Hub's `sample_id` and `predict.py` carries it into its output, so a prediction is traced to its picture.
- Image channels: a PNG holds at most four, so a model whose Input is a feature map with more channels (the ResNet Block template) cannot be trained from an image dataset in either runtime; the block self-checks, and needs a stem in front of it to be a model.

### Phase 3, weights interchange and parity: built (1 November 2026)

| Plan item | What was built | Where |
|---|---|---|
| 1. safetensors | A full reader that validates its input (header size, offsets inside the data, tensors that tile it, sizes that match shape and dtype, only F32 and I64) and a deterministic writer. Read by Python's `safetensors` and reads what it writes. | `lib/portable/weights/safetensors.ts` |
| 2. Converters | `tfjsToCanonical` / `canonicalToTfjs`, driven by the IR's `parameters`; they return the problems (naming each weight) instead of throwing, add the integer batch counters on the way to PyTorch and drop them on the way back, and round-trip bit for bit. | `lib/portable/weights/convert.ts` |
| 3. Browser runs | `buildBrowserRun` (pure) and `keepRunInPortableFolder` (folder, no prompt, silent when there is no portable project): `dlway/runs/<id>/` with `config.json`, `run.json`, `history.json`, `weights.safetensors`, written only when the canvas the run started from lowers to the exported IR with the same settings. Wired into the Code editor's model-saved hook, and the Web's `trainingRun` record gains `runtime`, `seed`, `portableRunPath`. | `lib/portable/browserRun.ts`, `keepRun.ts`; `CodeEditor.tsx` |
| 4. Parity | See below. | `__tests__/portable/{optimizerParity,trainingParity,weightsParity,weightsConvert,warmStart}.test.ts` |

**What the parity tests found, and what was done.** Comparing the two runtimes' training turned up two real differences, both now matched to the browser:
- **Batch-norm.** TensorFlow.js updates the running variance with the *biased* batch variance; PyTorch with the *unbiased* one (a factor of n/(n-1) every step). `model.py` now carries `BatchNorm1d`/`BatchNorm2d` subclasses that do the browser's update, with the same `state_dict()` keys.
- **RMSProp.** TensorFlow.js adds its epsilon inside the square root, applies the learning rate before the momentum buffer, and its centred variant subtracts the epsilon inside the root; `torch.optim.RMSprop` does none of these (a test shows its step differing by more than 10⁻³). The runner has its own optimizer for it, and **RMSProp is now portable** (it was held back until this passed).
- Adam, AdamW (the browser's own decoupled-decay class), SGD with and without momentum, and the five losses (cross-entropy including its clip and normalisation, binary cross-entropy, MSE, MAE, Huber) already agreed.

**Verified** (the same scratch venv as Phase 2):
- **One step at a time.** Nine optimizer configurations, each over six steps, from the same weights and gradients: the exact optimizer text the code generator writes (run by TensorFlow.js) against the runner's, agreeing to 2·10⁻⁶ + 10⁻⁵ relative at every step. Three loss tests, including probabilities so sharp that the clip decides.
- **A whole training.** The same model trained from the same weights on the same rows in the same order in TensorFlow.js (`model.fit`, the generator's optimizer and loss) and in the runner: four cases (an MLP with batch-norm under Adam, under RMSProp with momentum and under AdamW; a CNN with max-pool and batch-norm under SGD with momentum). Per-epoch losses agree within 2·10⁻⁴ (relative) and every weight and batch-norm statistic within 5·10⁻⁴ after four epochs.
- **Across, both ways.** The trained weights cross over through the converters and a safetensors file and predict the same on 64 rows in the other runtime (`predict.py` for the tables, `evaluate.py` for the CNN). Separately, for all eight graphs of the Phase 1 oracle (every v1 op, the Simple CNN and a scaled ResNet Block among them) random weights cross in both directions with `load_state_dict(strict=True)` and agree within 10⁻⁴ + 10⁻³ relative.
- **Warm start.** A native run started from a browser run's weights loads every tensor and starts below 0.3 loss where a run from random weights starts above 0.5.
- **The tests catch the differences:** two deliberate mistakes (RMSProp's epsilon outside the root; batch-norm's unbiased variance, which fails all four training cases at the first epoch) each made them fail.
- **412 of 412** tests in `__tests__/portable` with Python; 940 pass (76 skipped) in the 73 files touching the builder, Research, the editor, model saving, the shell or the portable code without it. `tsc` shows only the 24 `xlsx` errors; ESLint 0 errors; the bundle, schema and runner checks pass.

**Not verified:**
- **No run was kept from a real browser run.** Training in the browser needs the TF.js worker, which loads TensorFlow.js from a CDN the sandbox blocks, so the end-of-run hook in the Code editor was typechecked, and `keepRunInPortableFolder` tested on a real model artifact against an in-memory folder, but never fired by an actual run.
- **CPU only.** The tolerances were set on CPU float32; GPU kernels sum in a different order and have not been compared.
- **What is not compared:** dropout during training (random), early stopping's decision on the same run, and a final batch smaller than the rest (every batch in the parity runs is full).
- **The full-size ResNet Block** was converted and checked at 8×8×4; at full size only its weights table and `self_check` were run.
- Python versions other than 3.13, and torch other than 2.15.

**Changes to the plan:**
- **RMSProp is portable** (the plan held it until a single-step test passed; the runner has an optimizer of its own for it).
- **`model.py` has batch-norm classes of its own** when the design has a batch-norm (the plan's `nn.BatchNorm` would have trained differently).
- **Browser runs are not exported automatically.** A run is kept in the portable layout only when the design and dataset version were already exported and the design has not changed since; otherwise the terminal says why. A project without a folder keeps its runs in the browser only.
- **Browser runs have no `events.jsonl`** (the browser reports epochs, not timed events), and their `seed` is the design's, not one the run used (the browser does not seed).
- `tfCodeGenerator.ts` exports `getLossAndOptimizer`, `ADAMW_OPTIMIZER_HELPER` and `HUBER_LOSS_HELPER`, so a test can run the text the browser runs.

### Phase 4, reading runs back into the Web: built (1 November 2026)

| Plan item | What was built | Where |
|---|---|---|
| 1. Walk `dlway/runs/`, validate, import | `scanRuns` classifies every run folder from what is in it (finished, prepared, running elsewhere, incomplete, unreadable). `readFinishedRun` imports a finished run only after it checks the run against the project: the design is listed and was not exported again, `ir.json` hashes to what the run hashed, `graph.json` still lowers to it, `weights.safetensors` is the file `run.json` hashed and is exactly the IR's parameters. A run that fails a check is still recorded, without a model, with the reason. Idempotent by run id. | `lib/portable/read.ts`, `importRuns.ts` |
| the model | A TF.js model for the design built the way the browser builds it (Sequential for a chain, functional for a branch, weighted layers named after their nodes) without running any text: the generator's own layer text is read by a small parser that understands only what the generator writes. The weights go in, the model is saved with `serializeModelArtifact` like any browser run's, and its weights are read back through the converter and required to equal the file's. | `lib/portable/weights/tfModel.ts` |
| 2. Runs tab | A place badge on every run ("Browser", "RTX 3050 Laptop GPU · Desktop", "CPU · Python runner") with the device, memory, CUDA version, seed and folder in its tooltip; *failed* and *stopped* marks; the reason a run has no model; a "In the project folder" list of runs that are *in progress elsewhere*, *incomplete* (with its last epoch and whether it can be resumed), *not started* or *unreadable*; **Check for new runs**, also done quietly when the tab opens and when the person returns to the browser tab. | `components/studio/builder/RunsPane.tsx`, `lib/portable/runFolders.ts` |
| 3. `trainingRun` fields | `runtime`, `seed`, `hardware`, `portableRunPath` (and `runner`, `runEnvironment`, `runStatus`, `runError`, `modelNote`), read by `runHistory.ts`. A record from before reads as a browser run. | `lib/ml/runHistory.ts`, `lib/portable/place.ts` |
| 4. Compare, Explain, Evaluate, Deployment | Verified in Node on a run trained by the Python runner, and Explain and Deployment in a real browser (below). Compare lists only scored models, so it does not show an import until it is scored. | `__tests__/portable/roundTrip.test.ts`, `scripts/portable-roundtrip-smoke.mjs` |

**Verified** (the same scratch venv as before):
- **The done-when, end to end.** A design is exported, **trained by `train.py` on the CPU**, and the folder is read back. The imported record is a native run with its hardware, its environment, its six epochs and the dataset version. The imported model predicts the same on 64 rows as the runner's own `predict.py` (every probability within 10⁻⁴ + 10⁻³ relative); **a deployed page built from it** (signature, bundle and the shipped runtime, loaded in Node) answers the same for all 64 rows and picks the same class; and **Evaluate's loss and accuracy on the held-out rows** are `evaluate.py`'s (loss within 10⁻⁴, accuracy exactly). For a CNN with max-pool and batch-norm the held-out loss and accuracy agree as well.
- **The topology is the browser's.** For all eight oracle graphs (every v1 op, Sequential and branched) the model built here has the same topology as the model the code generator's real script builds, and the parser reads every layer text exactly as evaluating it would. Making every model functional makes five of them fail.
- **Every refusal.** Damaged, missing, substituted and malformed weights; an edited `ir.json` or `graph.json`; a design exported again since; a design the project does not list; an artifact path outside the run's folder; a weights file with the right hash that is not safetensors; weights of another design with the right hash. Each leaves a record and a reason, and none a model. Skipping the weights hash check makes its test fail.
- **In a real browser** (headless Chromium against `next dev`, `scripts/portable-roundtrip-smoke.mjs`, on a folder the runner trained in): opening the Runs tab imports the run quietly; the row has its `CPU` tag, the detail its "CPU · Python runner" badge with the seed in its tooltip, six epochs of curves and the Fine-tune and Deploy buttons; **Check for new runs** finds nothing new and adds nothing; the import was scored, and **Compare** no longer says "Nothing has been scored yet" (its charts, which load from a CDN the smoke blocks, stayed blank, so the numbers are checked in Node, below); **Explain** offers the model ("native-model · Neural network"); **Remove** removes it, looking again leaves it out and the tab says "1 run you removed is still in the project folder", **bring it back** brings it back once; **Deployment** opens it with "A table row", its six columns and its three classes (which also shows the modality fix working in a page). The smoke also found two defects, both fixed and tested: two looks sharing one answer announced the run twice, and the badge read "x86_64 · Python runner" because the runner records the processor's platform string as the CPU's name (a CPU run now says "CPU").
- **Compare's data** (Node): the imported model is scored on the folder's own rows and split, per part, and the accuracy of each part equals what the model gives on those rows computed independently from the Parquet file; Compare's own table builder lists the model with those numbers. With the runner, the folder's validation rows are the rows `evaluate.py` evaluated, and the imported model's accuracy on them is `evaluate.py`'s. Data that was damaged leaves the run imported and unscored, with the reason.
- **The Runs tab** also renders in jsdom against the real project store: a native run with its badge and tooltip, a failed run with its reason, the unfinished runs of the folder; it asks the folder quietly when it opens and with permission when the button is pressed; and says a run was added once.
- **647 of 647** tests across `__tests__/portable` (with Python), the Builder components and `lib/ml`, and the rest of `__tests__/lib` with the Deployment suites and Compare's lineage (2888 passed, 30 skipped); `tsc` shows only the 24 `xlsx` errors; ESLint reports no errors on what changed (the three in `builderUi.test.ts` are in the committed file); the bundle, schema and runner checks pass.

**Not verified:**
- **The browser's folder picker and its permission prompt** were not exercised: a headless browser cannot answer `showDirectoryPicker`. The smoke below gives the Studio a live handle to a folder in the page's private file system in the one place it reads handles from, so the folder service, the import, TensorFlow.js and the model store ran for real, but a picked folder, and a permission that has to be granted again after a reload, did not. (Chromium in this sandbox also crashes its whole browser process when a private-file-system handle is read back from IndexedDB, so the smoke cannot persist one; that is a Chromium limit, not the Studio's.)
- **The deployed page was not rendered in a browser.** Its answers are checked in Node (above); Deployment's preview builds the page from a CDN copy of TensorFlow.js, which is unreachable here, so the preview stayed at "Building the page...".
- **Compare's charts** were not seen rendering the imported model's scores in a browser (the chart library loads from a CDN that is unreachable here); the records they are drawn from are checked in Node.
- **A GPU run, a run from the Desktop app, or a run on another machine** (only a CPU run on this one was read back); an image model through a *deployed page* (the held-out numbers match, the page itself was checked for the table model only); a model whose layers the browser would have built differently from the text the generator writes today (an old project).
- Python versions other than 3.13, torch other than 2.15 (as before).

**Changes to the plan:**
- **The topology comes from `graph.json`, not `ir.json`.** The IR is split into finer ops than the browser's layers (a Dense with an activation is two), so a topology built from it would differ from a browser-trained model's, and Explain and warm start match layers by name and class. The IR still decides which weights belong where.
- **A run folder with only `config.json` is *not started*,** not incomplete: every export prepares one, and the plan's two states would have shown each as a broken run.
- **A failed run is imported as a record** (without a model) so the history shows it; a stopped run is imported with its model, marked *stopped*.
- **A bug found and fixed on the way:** `inferModality` counted the Adam, loss and note nodes on the canvas as layers, so any design with an optimizer node was saved as an "unknown" input and Deployment refused to build a form for it. It now ignores them (`lib/ml/modalityHeuristics.ts`). This changes what browser runs record too, for the better.
- **Scoring on import (so Compare lists an import).** An imported model that reads a table is scored on the dataset version in the project folder, with the split the run used, and leaves the same `evaluationRun` records as a run trained here (`lib/portable/scoreImport.ts`, `data/readVersion.ts`; `recordNeuralRunEvaluations` gained a `predict` seam to predict on the page's thread). The plan did not say how Compare would see a native run.
- **Removing a run from the Studio no longer means it comes back.** **Remove** (and any other deletion of a run's record) remembers the run's id; the Runs tab says how many removed runs are in the folder and offers to bring them back.
- **Image sample ids are kept** (`labels.parquet` and `predict.py`'s output), see the Phase 2 open point.

### Next: Phase 5, the handoff experience and the Desktop

The "Open in Desktop" / "Scale to GPU" flow (the Builder header, Projects page, palette and Train dialog), the `dlway://` launch with the not-installed fallback, the Firefox/Safari zip path, and the Desktop's side (D-1 to D-7), which starts with the half-day audit of `DLWAY-IDE` the plan asks for.

---

## 15. Update, 24 November 2026 (Phase 5 web side and Phase 6)

Built in the working tree, not committed. §14 above has Phases 0 to 4.

**Phase 5, web side (D-5):**
- `lib/portable/desktop.ts`: the `dlway://open?project=<id>&run=<id>` link (ids only, never a path), its parser, `launchDesktop` (decides the app opened if the page loses focus within two seconds, else shows what to do), and the two-line `gpuCommands` for a terminal.
- `ExportPortableDialog.tsx` takes an `intent` (`export` or `desktop`). The Model Builder has **Scale to GPU** (header button, command palette item `portable.desktop`, and **Train on this computer's GPU** in the Train dialog, which says why it is disabled when the design is browser only).
- Tutorial "Train on your GPU with Scale to GPU", Docs page "Portable Projects and Scale to GPU".

**Phase 6, the parts that do not need the Desktop:**
- **D6, the seed:** `TrainingSettings.seed` (a Seed field in the Train dialog), carried through the exporter, the IR, the hold-out split (`holdOutPositions`, default seed 42; the IR's default seed stays 1234) and the browser-run record. The browser still does not seed its weights, and the run says `seeded: "false"`.
- **Migration skeleton:** `lib/portable/migrate.ts` (`migrateProject`, a version table, `projectVersionOf`), called from `readProjectIndex`. There is nothing to migrate yet; a newer file is refused as before.
- **D8, CI:** `.github/workflows/test.yml`, started by hand only (`workflow_dispatch`), because `package-lock.json` is out of step with `package.json` and `npm ci` may fail until it is regenerated. Change `on:` to `pull_request` when it is green.
- The dead `generatePyTorchCode` (`codeGenerator.ts`) is removed.
- **M7 contract:** `docs/project-format.md` now describes exit code 3, `oom_state.json`, the memory and recovery events, and `recoveries` and `finalTraining` in `run.json`.

**Not done, and why:**
- **The Desktop side (D-1 to D-7):** the `DLWAY-IDE` repository is not on this machine, so the audit, the URL scheme handler, the folder registry and the runner start are not written. The web side builds the link and the commands; nothing receives the link yet.
- **The reference-laptop run** (RTX 3050) and its checklist in `docs/project-format.md`, and therefore the README claim about a shared project format (D7), which stays weakened.
- **The Projects page "Open in Desktop" entry** is skipped: it would open a link nothing handles yet.
- **No browser check** of the new dialog states (the Studio's sign-in gate).

## 16. Update, 26 November 2026 (the Desktop side, and the reference laptop)

`DLWAY-IDE` is at `D:\GitHub\DLWAY\vscodium-rust` on this machine (a Tauri 2 app: Rust in `src-tauri/`, React in `src/`). Built there, uncommitted, in that repository:

| Contract | What was built | Where |
|---|---|---|
| D-1 recognise a project | `read_project`: the header first (a newer `formatVersion` is refused with a sentence), then the structure the published JSON Schema checks (required fields, safe paths), the index's cross-references reported as `problems`. **A project zip** is unpacked next to itself after a check of every entry (no `..`, absolute path or drive; at most 8 GB and 120,000 files; a `dlway.json` at its root that passes the header check). | `src-tauri/src/domain/portable/mod.rs` |
| D-2 folder registry | `portable-projects.json` in the DLWAY home: project id to folder, newest first; a folder that moved or now holds another project is not "known"; a registry that cannot be read is an empty one. | same, `registry` |
| D-3 `dlway://` | `tauri-plugin-deep-link` (scheme `dlway`) and `tauri-plugin-single-instance` (a second launch hands its link to the running app); `parse_deep_link` accepts `dlway://open?project=<id>[&run=<id>]` and nothing that could be a path (`../`, `%2e%2e`, a slash or backslash in an id). A link that arrives before the page listens is kept until it asks; the shell opens the Portable Projects panel for it. | `application/commands/portable.rs`, `lib.rs`, `tauri.conf.json`, `capabilities/default.json` |
| D-4 environment | `portable_env_check` runs a probe in the chosen Python (the one picked, `DLWAY_PYTHON`, a `.venv` in the project, then the one on the path): the packages the runner needs, torch's version and CUDA build, the card's name and memory. The panel says **"RTX 3050 6 GB Laptop GPU · 6 GB · CUDA 12.6"** before a run, and offers *Install the packages* or *Install PyTorch with CUDA* (the existing `pytorch_install`) when something is missing or torch is the CPU build. | `portable.rs`, `src/application/modules/portable/service.ts` |
| D-5 run | `portable_run_start` prepares the run (the one the web Studio prepared, or a new folder whose `config.json` is copied from the design's newest run, or composed from `ir.json` and the newest data), starts `runner/train.py --run … --device …` with its output in the run folder's `desktop.log`, follows `events.jsonl` by byte offset (whole lines only), and tells the page when the process ends. **Stop** writes `stop.request` in the run folder; **Force stop** ends the process (the run is then *incomplete* and `--resume` continues it). | `portable.rs` and `domain/portable` |
| D-6 results | The runs of a project in the web Studio's states (finished, not started, running, incomplete, unreadable), with epochs, loss, device, time and whether a checkpoint can be resumed; a loss curve for the selected run; "Open in Web Studio" (`/studio?openProject=<id>`). | `PortableProjectsPanel.tsx` |
| D-7 never rewrite Web-owned files | Only the run folders it makes are written. `dlway.json` is changed once, when a run has finished: a `runs[]` entry, `revision` + 1, `writer.app: "desktop"`, atomically, and not at all if the revision changed while it was being built. | `record_run` |

**The runner learned two things the Desktop needs** (web repository, `lib/portable/runner/python/train.py`): it stops when a file `stop.request` appears in its run folder (a Windows console process cannot be sent SIGINT from another program; the file is looked for at most five times a second, removed when answered, and removed at the start so a stale one cannot stop a run that is only starting), and it handles `SIGBREAK` as it handles `SIGINT`. `__tests__/portable/runnerEndToEnd.test.ts` has a case for the file.

**Tests.** 30 Rust tests of the domain (`src-tauri/src/domain/portable/tests.rs`: the header, safe paths and ids, every state of a run folder, the event tail with a half-written line and a replaced file, preparing a run, recording a run, the zip), 11 TypeScript tests of what the panel says (`service.test.ts`), the architecture check, and `cargo check` of the whole app.

**The reference-laptop checklist, run on the RTX 3050** (the Desktop's domain code driving the real runner with CUDA, on a project **exported by the web Studio in a real browser** and unzipped; the window itself was not driven):

| Item | Result |
|---|---|
| A CUDA run | `--device cuda` started; `started` says `cuda`; epochs streamed and the run listed as *running* with its loss |
| Cancel | the stop request was answered at the next batch: exit 0, `run.json` with `status: "stopped"`, a checkpoint left, the request file removed |
| Resume | continued from the checkpoint (7 epochs done at the stop, 10 after) |
| Recorded | the finished run was added to `dlway.json` by `desktop`, revision + 1, nothing reported as inconsistent |
| A run killed mid-write | no `run.json`: *running* just after, *incomplete and resumable* once quiet; resumed from its last checkpoint and ended `completed` |
| A file edited outside DLWAY | `ir.json` changed after the run was prepared: refused before training (`IR_HASH_MISMATCH`, exit 2) with a failed `run.json` and the two hashes in the message |
| A stale `dlway.json` | the web Studio rewrote the index (revision + 5) while a run was going: the run was added to the web Studio's version (revision + 6), not written over it |
| A run while the web Studio has the folder open | **not run**: the browser's folder picker cannot be driven by a script |

**Web side added:** the Projects page has an *Open in Desktop* button on each project card (it asks the Desktop by id and says what to do when nothing answered or the Desktop does not know the project).

**Still not done:** the Desktop **window** was not launched or clicked (`cargo check` and the domain tests passed; the panel, the link and the single-instance hand-over have not been seen running), the installed app's scheme registration through its bundle (a build run from a folder registers itself for the user), a GPU run through the web Studio's own folder (the picker), and the browser reading a Desktop run back (done before only for CPU runs).

## 17. Browser layers and larger data (30 November 2026)

- **Attention** is built, not stood in for: `dlwayAttention` in the generated code makes multi-head self-attention from TensorFlow.js's own layers (Dense, Dot, Rescaling, Softmax, Concatenate), so saved models load anywhere and export to ONNX (Dot and Rescaling added to the exporter). It needs a sequence input; a design that fed it a flat vector before now says so.
- **Spatial dropout** uses a noise shape that drops whole channels (checked against rank); **alpha dropout** is TensorFlow.js's AlphaDropout; a fused **LeakyReLU** is a layer after the Dense or Conv (0.01, also in the Keras script), a fused **SiLU** is Swish. Both fused activations are now portable.
- **A table may feed a shaped input** (8 × 8 × 1 from 64 columns): the model reshapes each row itself; the `digits-cnn` design compiles now. Modality stays tabular.
- **Large image sets** in the Python runner are kept in a temporary memory-mapped file past 2 GB (`DLWAY_IMAGE_MEMORY_BYTES`), with the same numbers; the browser exporter still holds the whole project in memory.
- Tests: `__tests__/builder/realLayers.test.ts`, the shape oracle, `__tests__/deploy/onnxExport.test.ts`, the runner's image case. Not clicked in a browser.
