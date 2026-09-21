# Updates Required — `DLWAY-FYP-Proposal-Defense.pptx`

Not a replacement deck — a slide-by-slide change list against the existing 16-slide `.pptx`. Slide numbers match the current file. Same root-cause issue as the document (see `document.md` §0): Desktop is described as an unbuilt Electron shell; it's actually a substantially-built Tauri app. Same fixes apply here, adapted to slide-bullet length.

---

## Slide 1 — Title
No change. (If this deck is re-presented after a defense-date slip, update "14.09.2026.")

## Slide 2 — Agenda
No change.

## Slide 3 — Problem & Motivation
No change.

## Slides 4 & 5 — Baseline: Notebook & Cloud Platforms
**Bug: these two slides are byte-for-byte identical** — slide 5 is a duplicate of slide 4, not a second slide. Fix by replacing **slide 5's content entirely** with a new comparison table, matching the new Literature Review Category 5 (see `document.md` §10):

> **02.2 — BASELINE: ENTERPRISE DATA & AI/ML PLATFORMS**
>
> | CAPABILITY | DATABRICKS | SNOWFLAKE | SAGEMAKER | DLWΛY |
> |---|---|---|---|---|
> | Visual drag-drop model builder | ✗ | ✗ | ✗ | ✓ |
> | Air-gapped / zero-cloud | ✗ | ✗ | ✗ | ✓ (default) |
> | Pricing | $0.07–0.70/DBU + cloud infra | $2–4/credit + storage | $0.05–28+/instance-hr | Free tier + PKR 2,500/mo Pro |
> | Zero-install web access | ✓ | ✓ | ✓ | ✓ (Web) |
> | Uncapped local GPU | ✗ | ✗ | ✗ | ✓ (Desktop) |

Renumber this slide's badge from "02.1" (currently duplicated) to "02.2," and bump the current slide 6 (BI & Analytics Tools) badge from "02.2" to "02.3" to keep the sequence consistent.

## Slide 6 (renumber to reflect above) — Baseline: BI & Analytics Tools
No content change, only the badge renumber noted above.

## Slide 7 — Research Gap & the Proposal
Add one bullet under "WHY CURRENT TOOLS FALL SHORT":
> ✗ Enterprise data platforms (Databricks, Snowflake, SageMaker) combine several stages but are cloud-only, billed hourly with no cap, and out of reach for individuals, students, or regulated teams.

## Slide 8 — Product 1 — Web Studio
Fix the code-generation claim: "Live TF.js / PyTorch / Keras code generation" → **"Live TF.js / PyTorch code generation, plus a Classical-ML path"** (Keras is not a real generator target in the codebase — it appears only in code comments).

## Slide 9 — Web Studio Feature Highlights
Same Keras fix in item A: "Drag-drop layers → live TF.js / PyTorch / Keras code with memory estimates" → **"...live TF.js / PyTorch / Classical-ML code with memory estimates."**

## Slide 10 — Product 2 — Desktop IDE
This slide currently claims things that don't exist yet and omits things that do. Full replacement:

> **05 — PRODUCT 2 — DESKTOP IDE**
> *Core IDE already built · ML/BI/hub parity in progress*
>
> - **Native IDE core (built)** — Monaco editor, a real terminal (PTY-backed), LSP-powered code intelligence, `ripgrep` search, git integration, and an extension marketplace (open-vsx.org)
> - **Local PyTorch training studio (built)** — real local CUDA training with run management, hyperparameter search, an LR-finder, gradient checking, and benchmarking
> - **AI copilot (built)** — local (Ollama) and cloud-backed chat/agent modes
> - **Python version & library management (FYP-I deliverable)** — today: bare PATH-based interpreter lookup only; building: conda/venv/pyenv switching + a pip/conda package-manager UI, no terminal required
> - **Collaboration & distributed training (FYP-I deliverable, Desktop-only)** — not yet started in either product

This is a stronger slide than the original — it leads with real, demoable capability instead of a still-to-be-built shell.

## Slide 11 — Desktop Architecture
Fix each layer:

| Layer | Current | Replace with |
|---|---|---|
| L2 App Shell | "Electron — Node.js backend provides direct process and filesystem access" | "**Tauri** — Rust backend provides direct process and filesystem access (already implements hundreds of commands)" |
| L3 Python Bridge | "Subprocess-managed interpreters with output streamed to the UI" | "Subprocess-managed Python execution, streamed to the UI — **today limited to whichever interpreter is first on PATH**; interpreter switching is new work" |
| L4 Environments | "Manager wraps conda/venv + pip — no new package format invented" | "**Not yet built** — planned conda/venv + pip wrapper, no new package format" |

Update the SCOPE NOTE: "An orchestration layer over proven tools — a lower-risk scope than a from-scratch ML runtime" is still true and should stay, but add: "The IDE shell, editor, terminal, and training studio are already running; this FYP's Desktop work is the environment-manager, visual builder, BI shelf, and hub-browsing parity layer on top."

## Slide 12 — Master Comparison & Value
Soften one overclaim: "Real local GPU training | Jupyter + manual CUDA | **Desktop IDE (managed env + CUDA)**" → **"Desktop IDE (native PyTorch + CUDA training studio)"** — "managed env" implies the not-yet-built environment manager; the training studio itself is real and doesn't need the extra claim.

## Slide 13 — Methodology & Timeline
This is the slide most out of sync with reality. The current plan has Desktop starting from an "Electron shell scaffold" in Month 1–2, which has already been superseded by what's actually built. Replace the whole timeline:

| Phase | Current | Replace with |
|---|---|---|
| P1 | "Web Studio modules — shipped · COMPLETE" | Keep, add: "ongoing feature work (transform recipes, HF import) continues in parallel" |
| P2 | "Electron shell + local Python/env manager prototype · MONTH 1–2" | **"Desktop feature parity: visual model builder + BI shelf + Kaggle/HF hub browsing · MONTH 1–2"** (the IDE shell itself is already built — see Slide 10) |
| P3 | "Local CUDA training pipeline + package manager UI · MONTH 3" | **"Python/env manager (conda/venv/pyenv) + package-manager UI · MONTH 3"** (CUDA training already exists; don't re-plan it) |
| P4 | "Feature-parity pass + Windows/macOS/Linux installers · MONTH 4" | **"Collaboration spike + distributed training foundation · MONTH 4"** |
| P5 | "Benchmarking vs. baselines + usability testing · MONTH 5" | **"Headless terminal IDE + installers (Windows/macOS/Linux) · MONTH 5"** |
| P6 | "Documentation + FYP-II final defense prep · MONTH 6" | **"Benchmarking, usability testing, documentation, defense prep · MONTH 6"** |

Update the PROCESS line: "Agile sprints (proven on the shipped Web product) · GitHub + feature branches · code review before merge · Vitest test suite · staged deployments" → add **"· live backlog and sprint status tracked in `docs/backlog.md` / `docs/sprint.md`."**

## Slide 14 — Expected Outcomes & Metrics
No factual errors (these are forward-looking targets, not claims about today). Consider adding a fifth metric tied to the new features:
> 05 — Research-upload-to-baseline turnaround time (target: minutes, not a full day of boilerplate)

## Slide 15 — Risks & Mitigation
Fix one row, add one:

| Risk | Current mitigation | Replace/add |
|---|---|---|
| "Electron packaging / installer size" | "Single-OS installer first, expand once stable" | Replace risk text with **"Tauri native-dependency packaging (ripgrep, LSP binaries, local inference runtime)"**; keep the same mitigation |
| *(new)* | — | **"Desktop has no incremental commit history predating this FYP" → "Track all new Desktop work under the same sprint cadence as Web starting this cycle (see `docs/sprint.md`)"** |

## Slide 16 — Conclusion
Strengthen the Desktop line to match reality instead of undersell it: "Native CUDA and real environment management." → **"Native CUDA training and a real IDE core, today — environment management, collaboration, and distributed training are next."**
