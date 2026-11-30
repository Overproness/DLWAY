# DLWAY Product Backlog

**Team:** Muhammad Wasif Shakeel, Muhammad Muntazar · **Product Owner / advisor review:** Ms. Naema Asif (Advisor), Prof. Dr. Nazia Perwaiz (Co-Advisor) · **Cadence:** 2-week sprints · **Repos:** [`DLWAY`](../) (Web Studio, Product 1) and [`DLWAY-IDE`](../../DLWAY-IDE/) (Desktop IDE, Product 2)

This backlog is a living document, updated at the end of every sprint (see [`sprint.md`](sprint.md) for the current sprint). It replaces Table 6.2 of the proposal document as the source of truth for what's actually built vs. planned — Table 6.2 is the baseline plan as committed at proposal-defense time; this file is what's true today. Status is graded against the real codebase, not intentions: **Done** = shipped and working in the repo today, **In Progress** = partially implemented, **Not Started** = roadmap only.

Both products are built by the same two-person team in parallel. Neither is a side effort: Web Studio is further along only because it started earlier (Feb 2026) and has a continuous commit history; Desktop IDE's core already exists (imported as a large snapshot in July 2026) and is now being folded into the same sprint cadence and backlog.

---

## Epics

| ID | Epic | Product(s) | Status |
|---|---|---|---|
| E1 | Core Workspace Shell | Both | **Done** (Web) / **Done** (Desktop) |
| E2 | Data Prep & EDA (PrepFlow) | Both | **Done** (Web) / **Not Started** (Desktop) |
| E3 | Visual Drag-Drop Model Builder | Both | **Done** (Web) / **Not Started** (Desktop) |
| E4 | Model Training Engine | Both | **Done** (Web, WebGL) / **Done, single-machine** (Desktop, native PyTorch) |
| E5 | BI / Analytics Shelf | Both | **Done** (Web) / **Not Started** (Desktop) |
| E6 | Dataset / Model Hub Integration (Kaggle, Hugging Face) | Both | **Done** (Web) / **Not Started** (Desktop) |
| E7 | Desktop Native IDE Core (editor, terminal, LSP, extensions) | Desktop only | **Done** |
| E8 | Local AI Copilot & Inference Runtime | Both | **Done** (Web, cloud-backed) / **Done, needs scope trim** (Desktop, local+cloud) |
| E9 | Python Version & Library/Environment Management | Desktop only | **Not Started** |
| E10 | Real-Time Collaboration | Desktop only | **Not Started** |
| E11 | Distributed / Multi-Machine Training | Desktop only | **Not Started** |
| E12 | Headless Terminal-Based IDE | Desktop only | **Not Started** |
| E13 | Research-Paper Upload → Automated Baseline Generation | Web (primary), shared engine | **Mostly Done** (see M9) |
| E14 | Benchmarking, QA & Installers | Both | **In Progress** |

---

## E1 — Core Workspace Shell

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| Monaco-based multi-file editor with tabs, split view, command palette | Web | 8 | Done | `components/studio/CodeEditor.tsx` |
| VS Code–style icon-sidebar Studio shell with always-mounted views | Web | 5 | Done | `app/studio/page.tsx` |
| Tauri app shell with native filesystem/process/OS integration | Desktop | 13 | Done | `src-tauri/src/lib.rs` (hundreds of commands) |
| Monaco editor + real PTY terminal (xterm.js + `portable-pty`) | Desktop | 8 | Done | `src/components/terminal/`, `terminal_commands::*` |
| Workbench/ActivityBar/Sidebar/QuickOpen shell | Desktop | 5 | Done | `src/components/{Workbench,ActivityBar,Sidebar,QuickOpen}.tsx` |

## E2 — Data Prep & EDA (PrepFlow)

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| Node-graph pipeline builder (Source/Step/Output) | Web | 8 | Done | `components/studio/PrepFlowPanel/canvas/*` |
| 90+ transform library (cleaning, encoding, scaling, imbalance, feature eng., text, imaging, audio, validation) | Web | 13 | Done | `lib/ml/preprocessing/transforms/**` |
| Automated EDA (missing values, distributions, correlations, class balance) | Web | 5 | Done | PrepFlow panel |
| Transform recipe persistence + CRUD, content-hashed lineage | Web | 5 | Done | `lib/dataHub/transform/recipeStore.ts` (Sep 2026) |
| SQL-compiled execution via DuckDB with in-browser fallback | Web | 8 | Done | `lib/dataHub/transform/{compileSql,apply}.ts` |
| Port PrepFlow pipeline + transform library to Desktop (native execution, no browser row ceiling) | Desktop | 13 | Not Started | — |

## E3 — Visual Drag-Drop Model Builder

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| Drag-drop NN canvas (Dense/Conv2D/LSTM/GRU/Dropout/BatchNorm/…) | Web | 13 | Done | `components/studio/builder/` |
| TF.js, PyTorch, and Classical-ML codegen paths + fine-tune generators | Web | 13 | Done | `tfCodeGenerator.ts`, `codeGenerator.ts`, `classicalCodeGenerator.ts`, `{tf,hf}FineTuneCodeGenerator.ts` |
| Resource estimator (params, memory, est. training time) | Web | 5 | Done | Model Builder panel |
| Port visual drag-drop builder to Desktop, generating native PyTorch code | Desktop | 13 | Not Started | No node-graph model builder exists in `src/`; only PyTorch Studio's code-first training panels do |

## E4 — Model Training Engine

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| TensorFlow.js training with WebGL/WebGPU acceleration | Web | 8 | Done | `public/tfjs-worker.js` |
| Native PyTorch training studio: run/cancel/list, live metrics, HPO, LR-finder, gradient checking, benchmarking | Desktop | 13 | Done (single-machine) | `src-tauri/src/*/ml_studio.rs` (30+ commands), `scripts/ml/*.py` |
| GPU detection (NVIDIA/AMD) and pip-index selection for local training | Desktop | 5 | Done | `pytorch.rs::resolve_python()` + GPU detect |

## E5 — BI / Analytics Shelf

| Story | Product | Points | Status |
|---|---|---|---|
| Drag-drop Rows/Columns/Marks shelf, calculated fields, parameters, story points | Web | 13 | Done |
| Chart-type registry + D3-generated, sandboxed rendering | Web | 8 | Done |
| Port BI shelf to Desktop | Desktop | 13 | Not Started |

## E6 — Dataset / Model Hub Integration

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| Kaggle credentialed dataset search + download | Web | 8 | Done | `lib/kaggle/client.ts` |
| Hugging Face model search/detail + fine-tune script generation | Web | 8 | Done | `lib/huggingface/hubClient.ts`, `FineTune.tsx` |
| HF import job — streamed "import" mode + zero-copy "live" (`RemoteParquetRef`) mode | Web | 8 | Done (Sep 2026) | `lib/huggingface/importJob.ts` |
| Port Kaggle/HF hub browsing to Desktop | Desktop | 8 | Not Started | — |

## E7 — Desktop Native IDE Core

| Story | Points | Status | Evidence |
|---|---|---|---|
| LSP client/host (completion, hover, goto-def, references, rename, format, symbols) | 13 | Done | `lsp_commands::*`, prebuilt server fetch |
| `ripgrep`-powered project search | 3 | Done | `scripts/fetch-ripgrep.ts` |
| Source control view (stage/diff/commit/stash) + git graph + checkpoint timeline | 8 | Done | `ScmView.tsx`, `GitGraph.tsx`, `CheckpointTimeline.tsx` |
| Extension marketplace (open-vsx.org, `.vsix` install) + sandboxed extension host | 13 | Done | `domain/extensions/marketplace.rs`, `ext-host/index.js` |
| Typed third-party extension API | 5 | Done | `packages/dlway-extension-api` |
| DLWAY Modules catalog (git-clonable optional add-ons) | 5 | Done | `catalog/dlway-modules.json` |
| Debug view / test explorer / run configs | 8 | Done | `DebugView.tsx`, `TestExplorer.tsx`, `RunConfigsPanel.tsx` |

## E8 — Local AI Copilot & Inference Runtime

| Story | Points | Status | Notes |
|---|---|---|---|
| Browser-side agent loop (chat + agent mode, tool suite, subagents, MCP client) | 13 | Done | Web: `lib/copilot/` |
| Desktop AI chat/agent panel wired to Ollama (local) + Anthropic (cloud) | 13 | Done | Desktop: `ai_commands`, `Composer.tsx` |
| **Internal note:** the local-inference substrate this copilot could optionally draw on (`kortex/`) carries a lot of non-product code (companion persona, exotic GPU tooling); keep FYP-facing descriptions scoped to the working chat/agent functionality | — | **Action item** | See `DLWAY-IDE/unnecessary.md` |

## E9 — Python Version & Library/Environment Management *(new, Desktop-only)*

| Story | Points | Status |
|---|---|---|
| Detect and list installed Python interpreters (system, conda, venv, pyenv) | 8 | Not Started |
| Per-project interpreter switcher UI | 5 | Not Started |
| Package manager UI wrapping pip/conda (install/update/remove, no terminal required) | 13 | Not Started |
| Environment creation wizard (new venv/conda env per project) | 8 | Not Started |

*Today, `pytorch.rs::resolve_python()` only finds whichever `python`/`python3`/`py` is first on `PATH` — there is no interpreter switching or package UI. This is real, scoped, and desktop-only, since the browser has no filesystem/interpreter to manage.*

## E10 — Real-Time Collaboration *(new, Desktop-only)*

| Story | Points | Status |
|---|---|---|
| Evaluate CRDT libraries (Yjs vs. Automerge) for local-network sync | 3 | Not Started |
| Shared cursor/presence in the editor | 8 | Not Started |
| Shared project session (co-editing a model graph / dashboard) | 13 | Not Started |

*No CRDT, multiplayer, or shared-session code exists in either repo today. "Team collaboration" appears only as an inactive pricing-tier flag on the Web pricing page — it must stop being implied as available.*

## E11 — Distributed / Multi-Machine Training *(new, Desktop-only)*

| Story | Points | Status |
|---|---|---|
| `torch.distributed`-based multi-GPU / multi-node training launcher | 13 | Not Started |
| Cluster/worker discovery and job dispatch UI | 8 | Not Started |
| Distributed run monitoring in the ML Studio dashboard | 8 | Not Started |

*The existing ML Studio (`ml_studio.rs`) is single-machine only — no distributed backend exists yet.*

## E12 — Headless Terminal-Based IDE *(new, Desktop-only)*

| Story | Points | Status |
|---|---|---|
| Define scope: which Core-IDE features (edit, terminal, LSP, run/train) a no-GUI session needs | 3 | Not Started |
| Terminal-UI (TUI) editing/file-tree/terminal session reusing the Core IDE's Rust commands | 13 | Not Started |
| Remote/SSH usage mode (e.g. driving a remote GPU box with no display) | 8 | Not Started |

*`kortex/tui` (a `ratatui` app) exists today but only renders a live status dashboard for background AI subagents — it cannot edit files or run code. It's a plausible scaffold to build on, not a working headless IDE.*

## E13 — Research-Paper Upload → Automated Baseline Generation *(new, Web primary)*

| Story | Points | Status |
|---|---|---|
| Parse an uploaded research paper / dataset description to infer task type and target metric | 8 | Done (Research) |
| Auto-run a fixed battery of baseline models (e.g. logistic regression, random forest, small NN) against the linked dataset | 13 | Done (Research → Results → Simple baselines) |
| Auto-generate comparison charts (metric vs. baseline) and result tables | 8 | Partly: paper vs. ours table and chart, baselines table |
| Surface results as a ready-made report the user can start iterating from | 5 | Done (experiment card, REPRODUCTION.md, Dashboard) |

*Goal: cut the time from "found a paper/dataset" to "have a baseline to beat" from a full day of boilerplate to minutes — extends the "Researcher / student baseline run" use case in the proposal's Workflow section, which today only covers dropping a dataset in, not a full paper.*

## E14 — Benchmarking, QA & Installers

| Story | Product | Points | Status | Evidence |
|---|---|---|---|---|
| Auth flow test suite | Web | 5 | Done | `__tests__/lib/auth.test.ts` (20 cases) |
| Account store / project store test suites | Web | 5 | Done | `__tests__/lib/{account-store,project-store}.test.ts` |
| Bundle-discipline CI check | Web | 3 | Done | `scripts/check-bundle-discipline.mjs` |
| Rust unit tests (`cargo test`) | Desktop | — | Unverified | `npm run test:rust` exists; coverage not audited |
| Cross-product benchmark suite (local CUDA vs. WebGL vs. free-tier cloud) | Both | 13 | Not Started | — |
| Usability study vs. baseline 5-tool stack | Both | 8 | Not Started | — |
| Signed installers: Windows / macOS / Linux | Desktop | 13 | Not Started | — |

---

## Backlog grooming notes

- E3 and E5 (visual model builder, BI shelf) are the two biggest **Desktop gaps** relative to the Web Studio's feature set and should be prioritized early in FYP-I if "feature parity" is kept as a stated objective — porting E4 (training) is already effectively done, which is ahead of where the proposal assumes Desktop is.
- E8's internal note is a prerequisite, not optional — see `DLWAY-IDE/unnecessary.md` before building any FYP-facing demo or diagram around the Desktop AI copilot.
- E9, E10, E11, E12, E13 are the five backlog items that did not exist in any prior document — they come directly from the "upcoming features" the team has already decided on and are now tracked here for the first time.
