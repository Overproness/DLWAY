# Module plans

Implementation plans for the top modules picked from *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026). Each plan is written from the code as it stands, says what already exists, and ends in phases with "done when" checks. Plans are written one at a time; the table shows which exist.

The list is the report's P0 and P1 modules plus M22, in the report's own order (§7.1 first). M2 ("Will it fit?" pre-flight) is skipped at the team's request.

| # | Module | Built today (audit of 31 Oct 2026) | Plan |
|---|---|---|---|
| 1 | M3 Dual-runtime project handoff | ~25% | [M3-dual-runtime-handoff.md](M3-dual-runtime-handoff.md) |
| 2 | M1 Live shape inference | ~60% (shapes shown, but approximate and never checked) | [M1-live-shape-inference.md](M1-live-shape-inference.md) |
| 3 | ~~M2 "Will it fit?" pre-flight~~ | ~55% | skipped |
| 4 | M7 Automatic CUDA OOM recovery | 0% (CUDA training exists on kernels: Fine-Tune LoRA, Research native) | [M7-oom-recovery.md](M7-oom-recovery.md) |
| 5 | M4 Reproducibility capsule + Verify | ~25% (Research runs are capsules; nothing can re-run and compare) | [M4-reproducibility-capsule.md](M4-reproducibility-capsule.md) |
| 6 | M8 Leakage & data-health scanner | ~30% (leakage prevented by grouped/time splits; never detected) | [M8-leakage-and-data-health.md](M8-leakage-and-data-health.md) |
| 7 | M9 Paper → Baseline scaffold | ~65% (Research module built; no paper-vs-ours table, no image data path) | [M9-paper-to-baseline.md](M9-paper-to-baseline.md) |
| 8 | M11 Static web-app export | ~85% (built; never tried on real accounts or phones; classical/native models excluded) | [M11-static-web-app-export.md](M11-static-web-app-export.md) |
| 9 | M5 Local tracker + multi-seed statistics | ~45% (run lists in six places; full stats library never applied to runs) | [M5-experiment-tracker.md](M5-experiment-tracker.md) |
| 10 | M6 .py/.ipynb + ONNX export | ~50% (Keras/sklearn and fine-tune exports work; the PyTorch generator is unused and can't run; ONNX only via Deployment) | [M6-code-and-onnx-export.md](M6-code-and-onnx-export.md) |
| 11 | M10 Training X-ray | 0% (metrics channel, node-named layers and canvas badges to build on) | [M10-training-xray.md](M10-training-xray.md) |
| 12 | M12 Offline canvas copilot | ~35% (mature agents and policy; no offline model route; can't edit the open canvas) | [M12-offline-canvas-copilot.md](M12-offline-canvas-copilot.md) |
| 13 | M13 Automatic error analysis | ~30% (calibration, lift, threshold and fairness functions written and tested, used by no screen; no per-row predictions) | [M13-error-analysis.md](M13-error-analysis.md) |
| 14 | M14 Low-resource / low-bandwidth mode | ~25% (offline Python cache exists; no resumable downloads; Kaggle capped at 150 MB; no checkpoints without a folder) | [M14-low-resource-mode.md](M14-low-resource-mode.md) |
| 15 | M22 Basic explainability | ~65% (tabular SHAP is thorough and tested; image models silently left out; text refused) | [M22-explainability.md](M22-explainability.md) |

The "built today" figures are rough judgments from reading the code, not measurements.

Decisions the team has taken are marked **Decided** in each plan's "Decisions needed" table.

## Order and size

All fourteen plans are written. Their estimates (one person, full scope) add up to roughly **80 person-weeks**, about 40 weeks for the two-person team. That is more than the FYP's six months, so not everything can be built in full. Each plan names a smaller "demo needs" scope; those add up to roughly **52 person-weeks (about 26 weeks for two people)**, which is still the whole schedule. The report's advice applies: a narrow core plus a handful of demo-perfect differentiators.

**Shared pieces decide the order.** Built once, each saves work in the modules after it:

| Shared piece | Built in | Used by |
|---|---|---|
| Generated code matches the canvas; every layer named by its node | M1 Phase 0 | M3, M6, M10, M13, M22 |
| Canvas shape engine | M1 | M3 (IR), M6 (sizes), M10 and M12 (fix checks) |
| Seeded, repeatable browser training | M4 Phase 0 | M5 (seed groups), M9 (run groups), M10 (determinism test), M14 (resume) |
| One PyTorch lowering | M6 Phase 1 | M3 Phase 2 |
| Per-row predictions for every evaluation | M5 §4.7 / M13 Phase 0 | M5, M13, M4 (fingerprint), M22 |
| Multi-output activations by layer name | M10 / M13 / M22 Phase 0 | all three |
| Portable runner and project folder | M3 | M7, M6 (weights), M10 and M22 (PyTorch), M11 (native models), M14 (wheelhouse) |

**A suggested sequence for two people, in two parallel tracks:**

| | Track A: the canvas and runtimes | Track B: evidence and results |
|---|---|---|
| 1 | M1 (Phase 0 + minimal engine) | M4 Phase 0 (seeds), then M5 core with per-row predictions |
| 2 | M6 (PyTorch lowering and script) | M13 core (overview, confusion pairs, hardest rows) |
| 3 | M3 (IR, writer, runner, reader, handoff) | M8 core (split checks, leakage) and M11's verification campaign |
| 4 | M7 (on the Fine-Tune kernel first) | M4 Verify and capsule export |
| 5 | M10 | M9 (comparison table, image path, demo papers) |
| then | M12, M14 and M22 as time allows | |

This order puts the report's one-minute demo (M1 → M2/M7 → M3 → M11 → M8) within reach first. Every step after it adds a differentiator without blocking the others.
