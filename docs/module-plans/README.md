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
| 15 | M22 Basic explainability | ~65% | — |

The "built today" figures are rough judgments from reading the code, not measurements.

Decisions the team has taken are marked **Decided** in each plan's "Decisions needed" table.
