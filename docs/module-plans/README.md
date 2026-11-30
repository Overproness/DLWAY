# Module plans

Implementation plans for the top modules picked from *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026). Each plan is written from the code as it stands, says what already exists, and ends in phases with "done when" checks. Plans are written one at a time; the table shows which exist.

The list is the report's P0 and P1 modules plus M22, in the report's own order (§7.1 first). M2 ("Will it fit?" pre-flight) is skipped at the team's request.

| # | Module | Built today (30 Nov 2026) | Plan |
|---|---|---|---|
| 1 | M3 Dual-runtime project handoff | all phases; 30 Nov: attention, spatial and alpha dropout, fused activations, table-to-picture input and large picture sets in the runner. The Desktop window not clicked through | [M3-dual-runtime-handoff.md](M3-dual-runtime-handoff.md) |
| 2 | M1 Live shape inference | built 24 Nov (engine checked against TF.js, canvas, fixes; seen in a browser 26 Nov) | [M1-live-shape-inference.md](M1-live-shape-inference.md) |
| 3 | ~~M2 "Will it fit?" pre-flight~~ | ~55% | skipped |
| 4 | M7 Automatic CUDA OOM recovery | Phases 0 to 3, and the half-batch offer after a lost GPU (29 Nov); not run on a LoRA model or a Kaggle T4 | [M7-oom-recovery.md](M7-oom-recovery.md) |
| 5 | M4 Reproducibility capsule + Verify | Phases 0 to 6; 29–30 Nov: pipeline, classical and browser Fine-Tune capsules, pipeline Verify, git state, held-out answers. Not: re-verifying a kernel fine-tune (needs a live kernel; it is not seeded) | [M4-reproducibility-capsule.md](M4-reproducibility-capsule.md) |
| 6 | M8 Leakage & data-health scanner | built (29 Nov) except calibrating the thresholds, which needs datasets with known leaks and a person's judgement | [M8-leakage-and-data-health.md](M8-leakage-and-data-health.md) |
| 7 | M9 Paper → Baseline scaffold | every part that can be built (30 Nov): pictures, augmentation, variants, baselines, GPU runs, benchmark download, card PDF. Not: demo papers, a gold set and the extraction evaluation (they need a person) | [M9-paper-to-baseline.md](M9-paper-to-baseline.md) |
| 8 | M11 Static web-app export | 30 Nov: WebGPU as a choice, classical models behind their preparation, Deploy for Research runs. Not: the real-account campaign on other browsers and slow networks | [M11-static-web-app-export.md](M11-static-web-app-export.md) |
| 9 | M5 Local tracker + multi-seed statistics | built (29 Nov) | [M5-experiment-tracker.md](M5-experiment-tracker.md) |
| 10 | M6 .py/.ipynb + ONNX export | built (29 Nov); attention is left out of the portable format on purpose | [M6-code-and-onnx-export.md](M6-code-and-onnx-export.md) |
| 11 | M10 Training X-ray | built (30 Nov) except measuring the overhead on the nine templates and a probe in Research's runtime | [M10-training-xray.md](M10-training-xray.md) |
| 12 | M12 Offline canvas copilot | built (30 Nov): Copilot and Studio Agent with a local model while Offline AI is on, the in-browser model from a mirror, 63 edit and 30 explain tasks. The new screens not clicked | [M12-offline-canvas-copilot.md](M12-offline-canvas-copilot.md) |
| 13 | M13 Automatic error analysis | built (29 Nov); reviewing explanations by hand and the demo need a person | [M13-error-analysis.md](M13-error-analysis.md) |
| 14 | M14 Low-resource / low-bandwidth mode | built (30 Nov); the browser spikes and the field test not | [M14-low-resource-mode.md](M14-low-resource-mode.md) |
| 15 | M22 Basic explainability | built (30 Nov) except explaining a model over token ids whose tokeniser is a PrepFlow step, and a sanity study on real image models | [M22-explainability.md](M22-explainability.md) |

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
