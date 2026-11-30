# M10 — Training X-ray with suggested fixes

**Status:** The probe, the seven rules and a findings list in the Run tab are built and tested (24 November 2026); the canvas X-ray view and Inspector section followed (§16), and Apply and compare on 29 November (below); stored frames and the PyTorch probe are not. See [§14](#14-implementation-status-24-november-2026). The rest of this document is the plan as written.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M10 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- "Hooks log per-layer gradient norms and activation histograms. Rules detect dead ReLUs, vanishing/exploding gradients, overfitting gaps and a bad LR."
- "Findings are highlighted *on the canvas node* with evidence and a suggested change (BatchNorm, lower LR, dropout). Auto-running the suggested experiment is a P2 extension."
- Competitors: TensorBoard and W&B show histograms but don't map diagnoses onto a visual architecture. Effort M; platform "Desktop primarily"; priority P1; differentiation High; risk Medium. The report's Release 2 plans "M10 X-ray (4–5 rules)".

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Options](#3-options-considered) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**Nothing of M10 exists, but everything it attaches to does.**
- **A structured progress channel:** the generated TF.js training code reports each epoch through `dlway.reportMetrics(...)`, which the worker posts to the Studio's run console (`tfCodeGenerator.ts:443-447`; `public/tfjs-worker.js:563-565`; `lib/studio/runConsole.ts:111`).
- **Canvas problem badges:** the canvas already marks nodes with problems and lists them with one-click fixes (validation; M1 extends the fixes to graph edits).
- **Node-named weighted layers:** every weighted layer in the generated code is named after its canvas node (`L_<nodeId>`), so a diagnosis about a TF.js layer can be put on the right node.
- **Charts:** the Runs tab draws curves (`RunChart`).
- **Resources pane:** shows memory while training (`ResourcesPane.tsx`).

The report places M10 on the Desktop. In this repository training happens in the browser, so the plan builds it there first, and adds the same event vocabulary for PyTorch runs (M3 runner, Research native, M6 scripts) afterwards.

**The plan:**
1. **A probe, not a new training loop.** At the end of each epoch (or a few times per long epoch), the generated code runs a diagnostic pass on a **fixed probe batch**. It is in inference mode, so it changes neither BatchNorm statistics nor the random stream, which preserves M4's repeatability. The pass collects:
   - every layer's **activation statistics and histogram** (one extra forward pass through a multi-output view of the model);
   - each layer's **gradient norm** (`tf.variableGrads` on the probe loss, without applying them);
   - **weight norms** and the **update ratio** ‖Δw‖/‖w‖ since the last probe.
   
   The frames go through the existing metrics channel. Overhead target: under 5 % of training time.
2. **Rules** turn frames and curves into findings, each tied to nodes:
   - **dead ReLUs**;
   - **vanishing gradients** (with saturated sigmoid/tanh as evidence);
   - **exploding gradients and NaN loss**;
   - **overfitting gap**;
   - **learning rate too high or too low**;
   - **unscaled inputs**.
   
   Each finding has evidence, a plain-language explanation and **suggested fixes that edit the graph**: insert BatchNorm, switch to LeakyReLU or He initialisation, add Dropout after the widest layer, lower the learning rate ×0.1, turn on early stopping, switch to AdamW with weight decay, add a scaling step.
3. **On the canvas:**
   - an **X-ray view** colours nodes by gradient magnitude (log scale), so vanishing gradients show as layers fading towards the input;
   - findings appear as badges on their nodes;
   - the Inspector gets an **X-ray section** (gradient-norm and dead-fraction sparklines, the activation histogram over epochs);
   - the Run tab lists findings live, and a NaN loss stops the run with the reason.
4. **Apply, and optionally test the fix:** **Apply** edits the design. **Apply and compare** (the report's P2 extension) queues a run of the changed design beside the original, and M5's comparison says whether the fix helped beyond run-to-run variation.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Metrics channel | `dlway.reportMetrics({ kind: "epoch", epoch, totalEpochs, loss, valLoss, accuracy, valAccuracy })` from `onEpochEnd`; the image-manifest path runs its own per-batch loop and reports per epoch | `tfCodeGenerator.ts:443-447, 800-830, 944-945`; `tfjs-worker.js:563-567` |
| Run console | `reportRunMetrics` collects what the worker sends into the run's state | `lib/studio/runConsole.ts:111` |
| Callbacks | `onEpochEnd` object, or a `CustomCallback` beside `tf.callbacks.earlyStopping` | `tfCodeGenerator.ts:569-585` |
| Layer naming | weighted layers `L_<nodeId>` (warm start matches on it); other layers unnamed | `startingWeights.ts:19-21`; `tfCodeGenerator.ts:222` |
| Node badges and fixes | worst severity per node; Problems tab; one-field fixes (M1 adds insert/remove/auto) | `BuilderCanvas.tsx:180-234`; `validation.ts` |
| Memory while training | page and GPU memory, warnings at 85 %/90 % | `ResourcesPane.tsx:97-122` |
| Charts | multi-series `RunChart` | `RunCharts.tsx` |
| Training settings | epochs, batch, shuffle, early stopping, checkpoints; optimizer and loss as canvas nodes | `types.ts:56-79`; `tfCodeGenerator.ts:300-350` |
| Anything per-layer during training | none | — |

---

## 3. Options considered

| Option | What it is | Verdict |
|---|---|---|
| **A. A probe pass at epoch boundaries** | Leave `model.fit` alone; at chosen points compute activations, gradients and weights on a fixed probe batch, in inference mode | **Recommended.** Non-invasive, works for straight-line and branched models and for the image loop, costs one forward and one backward pass per probe, and keeps M4's determinism (no RNG draws, no BatchNorm updates). |
| B. Replace `model.fit` with a custom loop that logs every step's real gradients | Exact training gradients | No. It rewrites the trainer (early stopping, multi-output heads, warm start, checkpoints are all built on `fit`), for diagnostics a probe gives well enough. |
| C. Wrap layers with logging layers | Activations on real training batches | No. It changes the model, its weights' names and its saved topology. |
| D. TensorBoard-style raw dump only | Histograms with no diagnosis | Not the point: the report's value is diagnosis on the node. The raw frames are kept and exportable, though. |

**Probe in inference mode: what it costs in fidelity.** With `training: false`, dropout is off and BatchNorm uses its running statistics, so the probe's gradients are those of the deployed model, not the dropout-masked training step's. For the rules here (orders of magnitude, dead units, saturation, trends), that is enough and stable. It is also the only way to probe without changing what training does. Noted in the UI as "measured on a fixed batch of N validation rows, with dropout off".

---

## 4. Design

### 4.1 The probe

**Which rows:** a fixed probe batch of 128 rows (64 for images), drawn once per run with the run seed (M4) from the **validation** rows, or from training rows when there is no validation part. It is the same rows at every probe, so changes over time are the model's, not the batch's.

**When:**
- **light** (default): once per epoch;
- **detailed:** about 4 times per epoch, plus histograms for every layer.

For runs with fewer than 5 epochs, probes also run at 25 %, 50 % and 75 % of the first epoch, so short runs still get evidence.

**What one probe computes** (in the worker, on the TF.js backend in use; only small arrays are read back):

| Quantity | How | Read back |
|---|---|---|
| Activations per layer | `tf.model({ inputs: model.inputs, outputs: layers.map(l => l.output) })` built once; `predict(probe)` | per layer: mean, std, min, max, share exactly zero (ReLU family), share saturated (sigmoid < 0.02 or > 0.98; tanh \|x\| > 0.98), per-unit dead mask (a unit zero for every probe row), a 30-bin histogram (`tf.bincount` on bucketised values) |
| Gradients per variable | `tf.variableGrads(() => loss(yProbe, model.apply(xProbe, { training: false })), trainableVars)` with the compiled loss | per variable: L2 norm, max \|g\|; aggregated per layer |
| Weights | per variable L2 norm; **update ratio** ‖w_t − w_{t−1}‖ / ‖w_{t−1}‖ since the previous probe (the previous norms and a copy of the small per-layer weight vectors are kept; for large layers a fixed random projection of 1,024 entries stands in) | per layer |
| Loss on the probe | the same loss value | scalar |
| Inputs (first probe only) | per feature: mean, std, min, max of the raw model input | per feature |

**Mapping to nodes:** every layer in the generated code gets a name from its node: weighted layers keep `L_<nodeId>` (warm start depends on it), and others get `S_<nodeId>`. M1's tier-2 check needs the same naming; it is done once, for both. Fused activations (a Dense with `activation: 'relu'`) are measured at the layer's output, and the finding names "Dense 2's ReLU".

**Frame:** `{ kind: "xray", runId, epoch, step, probe, layers: { [nodeId]: { act, grad, weight } }, loss, inputs? }`, sent with `dlway.reportMetrics`. Typical size is 2–10 KB per probe. The run console keeps frames in the run's state. When the run is kept, frames are stored as a blob in OPFS (by hash), linked from the `trainingRun` record (`metadata.xrayHash`) and from the M4 capsule (`results.xray`).

**Overhead budget:** under 5 % of epoch time on the nine templates with "light". Measured in Phase 1; if exceeded, probe size and histogram detail scale down automatically, and the run says so.

**Safety:**
- A probe that throws (an unusual layer, out of memory) disables X-ray for the rest of the run with a note. **Training is never affected.**
- Every probe tensor is disposed inside `tf.tidy`/explicit disposal, and a leak test checks this (§6).

### 4.2 The rules

Rules run on the main thread as frames arrive (live) and again on the full record when the run ends (final). Each produces a **finding** with severity, nodes, evidence (the series that triggered it), an explanation, and fixes. Thresholds are starting values, calibrated in Phase 2 on the fixtures of §6.

| Id | Finding | Trigger | Evidence shown | Fixes offered |
|---|---|---|---|---|
| X1 | **Dead ReLUs** | In a ReLU-family output, the share of units dead for every probe row is > 40 % (warning) or > 80 % (error), at two consecutive probes after the first epoch | dead-unit share over time; histogram with its spike at 0 | Switch to LeakyReLU (0.01) · He initialisation on the layer before · insert BatchNorm before the activation · lower learning rate ×0.3 |
| X2 | **Vanishing gradients** | Per-layer gradient norms fall by > 10³ from the last weighted layer to the first, **and** the first layers' update ratio is < 1e-5, at two consecutive probes. Saturated sigmoid/tanh outputs (> 60 % saturated) are cited as the likely cause when present | gradient norm per layer along the depth (the X-ray view), saturation shares | Insert BatchNorm after each weighted layer in the affected span · switch sigmoid/tanh to ReLU · He initialisation · (for deep straight stacks) the suggestion text "add skip connections", without an automatic edit |
| X3 | **Exploding gradients / divergence** | Loss NaN or ∞ (error, run stopped), or a layer's gradient norm grows > 10× between probes twice in a row, or the update ratio is > 0.1 | gradient-norm series; the step where loss became NaN; input scales | Lower learning rate ×0.1 · insert BatchNorm · scale inputs (X6) · (when AdamW/SGD) weight decay |
| X4 | **Overfitting gap** | Validation loss rises for ≥ 2 epochs while training loss falls, and the gap (val − train) is > 20 % of the training loss. With a held-out score, accuracy gap > 5 points | the two curves with the gap shaded; parameter count vs training rows | Insert Dropout (0.3) after the layer with the most parameters (named) · turn on early stopping (patience 3) · AdamW with weight decay 1e-4 · fewer units in the widest layer (×½) |
| X5 | **Learning rate** | *Too high:* loss increases or oscillates (sign changes in 3 of 4 epochs) in the first epochs, or the median update ratio is > 1e-2. *Too low:* the median update ratio is < 1e-5 and loss falls < 1 % per epoch over 3 epochs. *Rule of thumb cited:* healthy update ratios are around 1e-3 | loss curve; update ratios per layer | Set learning rate ×0.1 (high) or ×5 (low) on the optimizer node (or the default, when there's none) |
| X6 | **Unscaled inputs** | At the first probe, input features' standard deviations span > 10³, or any feature's \|mean\| > 100 × its std | per-feature scale table | Insert a BatchNorm right after the Input · add a Scale step in PrepFlow (opens PrepFlow with a standardise step for the named columns) |
| X7 | **Not learning** | After 3 epochs, training accuracy is within 1 point of the majority-class rate (or R² ≤ 0.02 for regression) | curve vs the baseline line | Learning-rate fix (X5) · check labels (opens M8's report for the dataset) |

**Rules for rules:**
- **One root cause, one finding:** X3 suppresses X5-too-high when they share evidence; X2 cites saturation instead of raising a separate finding.
- **Severity:**
  - *error:* the run is broken (NaN; > 80 % dead; no learning);
  - *warning:* likely hurting results;
  - *info:* worth knowing.
- **Live vs final:** live findings are marked "so far". The final pass can withdraw a live finding that recovered (dead share fell back below the threshold).
- **Never automatic:** no rule changes the running training, except that a NaN stops it, since nothing useful can follow (D4).

### 4.3 Fixes

Fixes reuse M1's `GraphFix` union (`set`, `insert`, `remove`) and add one kind for training settings:

```ts
| { kind: "training"; label: string; key: keyof TrainingSettings | "optimizer.learningRate" | "optimizer.weightDecay"; value: number | string | boolean }
```

- Inserting a layer goes on the connection after (or before) the named node, through `insertOnConnection`.
- Every fix is tried on a copy first: the M1 engine must report no new shape error.
- **Apply** makes a single undoable edit to the design.
- **Apply and compare** (Phase 4):
  1. saves the changed design as a new design named "<design> + <fix>";
  2. queues a run of it with the same data version and seed as the original run (M4);
  3. when the run finishes, opens M5's "Is A better than B?" on the original and the variant;
  4. offers **Repeat both with 3 seeds** when the answer is "no reliable difference".
  
  The verdict is shown beside the finding: "Adding Dropout after Dense 1: validation loss 0.29 → 0.24, better on the same test rows (single run; repeat for a stronger answer)".

### 4.4 What the person sees

| Place | What |
|---|---|
| **Canvas, X-ray view** (toggle in the canvas toolbar, available once a run has frames) | Nodes coloured by the latest probe's gradient norm on a log scale (a single-hue ramp that works in both themes), with the value on hover. A depth strip on the right shows norms along the network. Nodes with findings get the X-ray badge (a distinct icon from M1's shape badge). |
| **Inspector, X-ray section** (selected node) | gradient-norm and update-ratio sparklines over probes; dead or saturated share sparkline; the activation histogram as a small ridgeline over epochs; the node's findings with fixes |
| **Run tab** | a "Findings" list as they appear, newest first, each linking to its node; a NaN stop explained ("Loss became NaN at epoch 3 step 120; the run was stopped. Last good checkpoint: epoch 2.") |
| **Runs tab / Experiments (M5)** | an X-ray summary per run (finding count by severity); filters "has X-ray errors" |
| **Export** | frames as JSON, and a TensorBoard-compatible scalar/histogram export as v1.1 (D8) |

### 4.5 PyTorch runs (Phase 5)

The same frame vocabulary, from PyTorch:
- `register_forward_hook` for activations on the probe batch, under `torch.no_grad()` and `model.eval()`;
- a separate `loss.backward()` on the probe with `.grad` saved and restored, so training gradients are untouched;
- parameter norms and update ratios.

It is written once as `dlway_xray.py` (like M7's `dlway_oom.py`), shipped into M3's runner, Research's native runtime and M6's exported script behind a flag, and emitted in each host's event channel. The Web reads the frames from imported runs (M3) and from Research runs, and draws them on the same canvas, because names come from the same node ids (M6's lowering names submodules after the canvas layers). The Desktop reads the same events **(Desktop, unverified)**.

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Names and frame format (≈ 3 days)

1. Every generated layer named from its node (`S_<nodeId>` for the unweighted, `L_<nodeId>` kept), shared with M1 tier-2; warm-start tests still pass.
2. Frame type, storage as an OPFS blob linked from the run, run-console handling.

### Phase 1 — The probe (≈ 1.5 weeks)

1. Generated probe code for the `fit` path (inside the epoch callback, and a batch callback for "detailed") and for the image loop; probe-batch selection with the run seed; multi-output activation model; `variableGrads` gradients; weight norms and update ratios; histograms; input stats; disposal.
2. Overhead measurement on the nine templates; automatic scale-down; failure → disable with a note.
3. Determinism test: a run with X-ray on gives the same weights hash as with X-ray off (CPU backend, same seed), using M4 Phase 0.

*Done when:* "Simple CNN (MNIST)" trains with frames for every layer at < 5 % overhead, and the weights are identical with and without X-ray.

### Phase 2 — Rules and calibration (≈ 1 week)

1. X1–X7 with suppression and live/final passes.
2. **Fixtures** (§6) and threshold calibration: every broken fixture detected; the nine healthy templates produce no warning or error (info allowed).
3. Fixes as `GraphFix`, tried on a copy through M1's engine.

### Phase 3 — On the canvas (≈ 1 week)

X-ray view; badges; Inspector section with sparklines and histogram ridgeline; Run-tab findings; NaN stop with the last good checkpoint named; both themes; keyboard path from finding to node.

### Phase 4 — Apply and compare (≈ 4 days)

Variant design, queued run with the same seed and data, M5 comparison, "Repeat both with 3 seeds".

### Phase 5 — PyTorch frames (≈ 4 days; after M3 runner / M6 script)

`dlway_xray.py`; hosts; Web reads frames from imported and Research runs.

### Phase 6 — Docs and demo (≈ 2 days)

A Docs page "Reading the X-ray" (what each rule means and why the suggestions help) and a tutorial built on the vanishing-gradient fixture.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| Probe (Node, TF.js CPU) | frames have every layer; stats correct on a hand-built model (known dead units, known saturation, known gradient ratio); histogram counts sum to probe size; update ratio on a known weight change | `__tests__/builder/xray/probe.test.ts` |
| No side effects | weights hash equal with and without X-ray (seeded, CPU); BatchNorm moving statistics unchanged by a probe; no tensor leak (`tf.memory().numTensors` before/after 20 probes) | `__tests__/builder/xray/sideEffects.test.ts` |
| Rules (fixtures) | **Broken fixtures**, each must raise its finding on the right node: 10-layer sigmoid MLP (X2); ReLU MLP with learning rate 1.0 (X1, X3); 2-layer 4,096-unit MLP on 300 rows (X4); learning rate 1e-7 (X5 low); features ×1,000 for half the columns (X6); shuffled labels (X7). **Healthy fixtures**: the nine templates on suitable data must raise no warning or error | `__tests__/builder/xray/rules.test.ts` |
| Fixes | each fix applies cleanly, passes M1's engine, and on its fixture removes or reduces the finding in a re-run (e.g. BatchNorm on the sigmoid MLP raises the first layer's gradient norm by > 10×) | `__tests__/builder/xray/fixes.test.ts` |
| Overhead | under 5 % on the templates (CPU in CI, recorded on WebGL in Phase 1) | `__tests__/builder/xray/overhead.test.ts` |
| PyTorch | hooks give the same stats as TF.js on a weight-shared tiny model (via M3's converter), Python-gated | `__tests__/export/xray.test.ts` |
| UI | X-ray view, Inspector section, findings list; CDP smoke on the vanishing-gradient fixture | `scripts/xray-ui-smoke.mjs` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| False alarms on healthy models | Medium | High: people learn to ignore it | Calibration on healthy templates; two-consecutive-probe rule; info severity for borderline cases; "dismiss for this design". |
| Probe overhead on large models | Medium | Medium | Budget with automatic scale-down; "light" default; disabled for models above a parameter count, with a note. |
| Inference-mode gradients differ from training gradients | Certain | Low | Stated in the UI; the rules use magnitudes and trends, which are robust to it. |
| Suggested fixes don't help | Medium | Medium | "Apply and compare" measures it; wording is "likely to help", never "will fix". |
| WebGL numeric quirks (histograms on float16 textures) | Low | Low | Stats computed in float32 where the backend allows; histogram edges from min/max read back. |
| Rules fire on Hugging Face head graphs, whose frozen encoder layers have zero gradients by design | Medium | Low | Frozen layers excluded from X2/X5; head graphs probe the head only. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Probe pass vs custom training loop | **Probe** (§3). **Decided 1 Nov 2026: as recommended.** |
| D2 | X-ray on by default? | **Yes, "light"** (one probe per epoch); "detailed" opt-in. **Decided 1 Nov 2026: as recommended.** |
| D3 | Rules in v1 | **X1–X7** as in §4.2 (the report's 4–5 plus unscaled inputs and not learning, which are cheap and common). **Decided 1 Nov 2026: as recommended.** |
| D4 | Stop the run on NaN loss | **Yes, automatically**, naming the last good checkpoint. Nothing useful can follow a NaN. **Decided 1 Nov 2026: as recommended.** |
| D5 | "Apply and compare" default | **One run of the variant** with the original's seed and data, then M5's comparison; "Repeat both with 3 seeds" offered. **Decided 1 Nov 2026: as recommended.** |
| D6 | Canvas colouring | **Gradient norm, log scale, single hue**, with values on hover. **Decided 1 Nov 2026: as recommended.** |
| D7 | PyTorch frames | **After M3's runner / M6's script exist** (Phase 5). **Decided 1 Nov 2026: as recommended.** |
| D8 | TensorBoard export | **v1.1.** **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- Full per-step gradient logging (Option B).
- Automatic architecture changes without a click (beyond stopping on NaN).
- Attention-map visualisation and transformer-specific diagnostics (the browser doesn't build those layers; M1).
- Weight-space visualisation (loss landscapes), saliency or explanation of individual predictions (M22).
- Hyperparameter search driven by findings (the tuning module exists; a "tune the learning rate" button that opens it prefilled is a small v1.1 link).

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Names and frames | 3 days |
| 1 Probe | 1.5 weeks |
| 2 Rules and calibration | 1 week |
| 3 Canvas | 1 week |
| 4 Apply and compare | 4 days |
| 5 PyTorch | 4 days (after M3/M6) |
| 6 Docs | 2 days |
| **Total** | **≈ 5.5 weeks; about 3 weeks with two people** |

The report's "M" covers Phases 0–3, about 4 weeks for one person, which is the demo. "Apply and compare" is the report's own P2 extension.

---

## 11. Demo and claims

**Demo:**
1. Load the vanishing-gradient tutorial design: a 10-layer MLP with sigmoid activations. Train.
2. After the second epoch, the Run tab says "Vanishing gradients: gradients shrink 40,000× from Dense 10 to Dense 1; 78 % of sigmoid outputs saturated". The canvas, in **X-ray view**, shows the layers fading towards the input.
3. Click the finding: **Insert BatchNorm after each Dense in Dense 1–9** · **Switch to ReLU**. Choose **Apply and compare**.
4. The variant trains. The X-ray view is even, and the finding is gone. M5 says "validation accuracy +31 points, better on the same test rows".
5. Second beat: a ReLU MLP with learning rate 1.0. The loss becomes NaN at epoch 1, the run stops itself, and the finding names the learning rate with **Set learning rate to 0.1**.

**Safe claims:**
- "While a model trains, DLWAY measures every layer (activations, gradients, how fast weights change) and puts problems such as dead ReLUs, vanishing gradients, divergence and overfitting on the layer that has them, with a fix you can apply and test."
- "TensorBoard and W&B show the histograms; DLWAY reads them for you and points at the node" (report §5.2 framing).

**Not to claim:** "automatically fixes training"; "finds every training problem".

---

## 12. Relation to other modules

- **M1:** shared node-named layers; fixes use M1's `GraphFix` and are checked by M1's engine.
- **M4:** the probe keeps runs repeatable (tested); frames are part of the capsule's results; the probe batch is chosen with the run seed.
- **M5:** "Apply and compare" uses run groups and the A-vs-B analysis; X-ray summaries are columns and filters.
- **M7:** memory frames (M7's `memory` events) and X-ray frames share the Run tab's timeline. An OOM recovery is marked on the X-ray series so a jump isn't misread.
- **M8:** X6 (unscaled inputs) and X7 (not learning) link to the dataset's integrity report.
- **M3 / M6:** PyTorch frames through the runner and exported scripts; node names match through M6's lowering.

---

## 13. File map

New:

```
components/studio/builder/xray/
  probeCode.ts            generated probe (fit path, image loop), naming, histogram, disposal
  frames.ts               frame type, storage (OPFS blob), run-console fold
  rules.ts                X1–X7, suppression, live/final passes
  fixes.ts                finding → GraphFix / training fix
  XrayView.tsx            canvas colouring + depth strip
  XrayInspector.tsx       sparklines, histogram ridgeline, node findings
  FindingsList.tsx        Run-tab list
lib/training/xray/xrayPy.ts   dlway_xray.py (PyTorch hooks), Phase 5
__tests__/builder/xray/*.test.ts
scripts/xray-ui-smoke.mjs
```

Changed:

```
components/studio/builder/tfCodeGenerator.ts   all layers named; probe in callbacks and the image loop
components/studio/builder/startingWeights.ts   naming helper shared (L_/S_)
lib/studio/runConsole.ts                      xray frames; NaN stop
lib/ml/modelSaving.ts                         xrayHash on the run
components/studio/builder/{BuilderCanvas,BuilderNode,Inspector,Dock}.tsx   view toggle, badges, section, findings
components/studio/builder/validation.ts       GraphFix gains the `training` kind
```

---

## 14. Implementation status (24 November 2026)

Built in the working tree, not committed, not seen in a browser. Tests: `__tests__/xray/` (probe 4, rules 10, generated script 3), all on real TensorFlow.js training on the CPU.

**Built.**
- **The probe** (`lib/xray/probe.ts`, carried into the generated script as text): on a fixed batch of 128 rows spread evenly over the training rows (no random numbers drawn), in inference mode, it reads back per layer the activation's mean, spread, range, share zero, share saturated (sigmoid, tanh, softmax), share of units that are zero for every row and a 30-bin histogram; the gradient norm (`tf.variableGrads`, not applied); the weight norm; the update ratio since the last probe; and the inputs' statistics at the first probe. Tests: every layer reported under the node's name; **the same weights, bit for bit, with it and without it** (both as a unit and through the generated script with a seed); no tensors leaked across probes; a failing probe switches itself off, says why, and does not affect training.
- **The generator**: `xray: true` names every layer from its node (`L_<id>`, `S_<id>`), carries the probe and calls it at each epoch's end for a model with one output and a built-in loss, trained on a table. Off, the script is as it was. Training settings gains the **X-ray** switch.
- **The rules** (`lib/xray/rules.ts`): X1 to X7 as in §4.2, with one root cause reported once, live findings marked and withdrawn at the end, and fixes as the M1 `GraphFix` union plus a `training` fix. **Deviation:** the update ratio is read per step (the change since the last probe over the steps in an epoch), since an epoch's change is many steps' and the plan's thresholds are per step; without the steps in an epoch the rules that read it are not applied. Tests break each rule with a real model and require a healthy one to raise nothing at warning or error.
- **The Run tab** (`XrayFindings.tsx`): the findings, each with its evidence in words, a Show layer button and up to three fixes (applied through the editor as one edit; a learning-rate or weight-decay fix needs an optimizer layer on the canvas).

**Not built** (the canvas view and Inspector section were built on 27 November, see §16): **Apply and compare** (it needs M5's comparison on a queued variant; M5's library is there, the wiring is not); frames kept with the run (an OPFS blob linked from the record and the capsule) and the export; frames for the image loop, the paged loop and multi-output models; the detailed probe mode (about four probes an epoch) and the extra probes in the first epoch of a short run; the overhead measurement on the nine templates and the automatic scale-down (the probe's cost has not been measured); calibration of the thresholds beyond the fixtures; the PyTorch probe (`dlway_xray.py`) for the runner, Research and M6's exports; the tutorial.

## 15. Seen in a browser (26 November 2026)

With a real sign-in: a healthy run showed no findings, and a run with a learning rate of 3 showed "X-RAY 10 probes — The learning rate looks too high" at the Run pane with a one-click fix. The finding's evidence quoted a median update ratio of 1.5e-7 beside a claim about large updates, which reads as a contradiction (the trigger was the loss rising; most units had died, so the median was tiny). The evidence now says what triggered it (the loss rose or swung, or the median is large) and gives the largest layer's ratio.

## 16. The canvas view (27 November 2026)

`lib/xray/view.ts` (per node: latest gradient norm on a log scale across layers, series, histograms), `components/studio/builder/XrayViews.tsx` (depth strip; Inspector section with sparklines and the histogram ridgeline), an **X-ray** toggle in the canvas toolbar once the last run has frames, a single-hue tint and a badge on the layer cards. The findings are computed once for the Run tab and the canvas (`xrayFindings`). Tests `__tests__/xray/view.test.ts`. The view is of the last run in this session only (frames are not kept with saved runs). Clicked in a browser on 27 November: the toggle, the depth strip and the Inspector section. **A bug it found, fixed:** the Builder read a stored model's training settings back without `xray`, `seed` and `repeats`, so any change to the project (the data check finishing, say) silently switched them off before Train; `trainingFromSaved` now reads every setting, with a test (`__tests__/builder/trainingSettings.test.ts`).

## Apply and compare (29 November 2026)

After a run ends, each fix a finding offers also has **and compare** (`lib/ml/applyAndCompare.ts`): the fix is made on a copy of the design the run used (not the open canvas), saved as "<model> + <fix>", and queued on the same data version with the same seed; the open design is unchanged. The Runs tab shows the new run against the original: the figure before and after, said plainly as one run each. **Repeat both with 3 seeds** queues two more seeds of each side in two groups, and M5's comparison then says whether the difference is more than run-to-run variation; **Compare…** opens it with both chosen. Tests: `__tests__/lib/ml/applyAndCompare.test.ts`. Not clicked in a browser.

## The rest, built (30 November 2026)

- Frames **kept with the run** (a file by hash on the record, counted by the storage manager), shown again in the Runs tab, downloadable. **Deviation:** not linked from the capsule (probe timing would change its hash).
- **Image, paged and multi-output** loops probe (a fixed batch of pictures; the first page; each output with its loss).
- **Detailed mode** (about four probes an epoch) and probes within the first epoch of runs under five epochs; the update ratio is read per step from the steps since the last probe.
- **Overhead:** the probe times itself and halves its rows when it costs more than 5% of the time between probes. The nine-template measurement is not made.
- **PyTorch:** `dlway_xray.py` in the portable runner (`--xray`, or `xray` in the run's config from a design with X-ray on; frames come back with the imported run) and in the single-file script. Research's runtime does not have it. Training is unchanged (tested).
- Tutorial *Find Out Why a Network Is Not Learning*; docs updated.
