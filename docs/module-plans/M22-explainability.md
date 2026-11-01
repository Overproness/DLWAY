# M22 — Basic explainability

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M22 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026): "SHAP (tabular), Grad-CAM/saliency (CNN) in one click." Competitors: Dataiku, Databricks, Azure ML; the Captum and SHAP libraries. Effort S–M; platform Desktop (+Web tabular); priority P2, "parity, zero-setup and local". The report lists M22 among the "table stakes for credibility" (§7.2). It is the fifteenth module in this plan set.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Design](#3-design) · [Phases](#4-phases) · [Testing](#5-testing) · [Risks](#6-risks) · [Decisions](#7-decisions-needed) · [Out of scope](#8-out-of-scope) · [Effort](#9-effort) · [Demo and claims](#10-demo-and-claims) · [Relation to other modules](#11-relation-to-other-modules) · [Files](#12-file-map)

---

## 1. Summary

**Tabular explainability is already better than "basic".** The Explain tab ([lib/ml/explain/](../../lib/ml/explain/), `components/studio/ml/explain/`) offers:
- **exact SHAP** for trees and forests (Tree SHAP, generalised to multi-way splits) and for additive classical models;
- **expected gradients** (gradient SHAP) for neural networks, computed in the TF.js worker;
- **Kernel SHAP** for any model;
- **LIME** and one-row explanations;
- **permutation importance** on held-out rows with its spread;
- **partial dependence and ICE**;
- **background rows** chosen by stratified k-means;
- one-hot columns explained as one feature, a **cost estimate** before running, and Python `shap` on an attached kernel for scikit-learn models there.

Results are kept as `explanation` assets that feed a Dashboard "Feature impact" table, and the values are tested against the Python `shap` library (`__tests__/lib/explain/pythonShapReference.test.ts`).

**What's missing is everything that isn't a table:**
- **Image models are left out of the Explain tab's model list without a word** (`run.ts:56`: `if (modality?.input === "image") continue;`). If reached anyway, they are refused: "A model that reads images or an encoder's vectors is not explained here" (`run.ts:142`). There is **no Grad-CAM, saliency or integrated gradients**, which is the half of the report's line that matters for CNNs.
- **Text models on an encoder (Fine-Tune heads) are refused.** `remaining_and_held_out.md` already names the right method, "leave a word out and watch the answer move", as not done.
- **Published pages** (M11) can't explain an answer.
- **PyTorch runs** (M3, M6) have no explanations.

**The plan:**
1. **Images in the Explain tab:**
   - **Grad-CAM** for convolutional models (last conv layer by default, any conv layer on request);
   - **Integrated Gradients** for any differentiable image model, with its completeness error shown;
   - plain **gradient saliency** as a quick preview.

   All are computed in the TF.js worker, using the same multi-output view of the model M10 and M13 use, and the same preprocessing Deployment uses. They are shown as overlays on the image, per class, with an opacity slider.
2. **Sanity checks, because saliency maps can mislead:**
   - **model-randomisation test** (Adebayo et al., 2018): re-initialise the top layers and check the map changes;
   - **completeness** for Integrated Gradients.
   
   The result is shown as a badge on the explanation.
3. **Text for encoder heads:** word occlusion (fast) and Kernel SHAP over words (on request, with the cost estimate), shown as highlighted words.
4. **From M13's analysis:** "Why?" on a hard row, a slice or a cluster explains exactly those rows (tabular SHAP restricted to the rows; a Grad-CAM gallery for an image cluster).
5. **In published pages** (optional per deployment):
   - **tabular:** a one-row explanation against a **summary baseline**, never training rows (D5);
   - **images:** Grad-CAM, which needs no data.
6. **PyTorch** (after M3/M6): Captum's Integrated Gradients and LayerGradCAM in the exported script and the runner, written in the same record format. Parity with the TF.js methods is tested on shared weights.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Methods | Tree SHAP (exact, multi-way splits), exact additive SHAP, expected gradients (TF.js gradients), Kernel SHAP, LIME, one-row, permutation importance, partial dependence + ICE | `lib/ml/explain/{treeShap,exact,expectedGradients,kernelShap,lime,oneRow,permutation,partialDependence}.ts` |
| Support code | stratified k-means background rows; one-hot grouping; cost estimate measured on this machine; seeded randomness; plot data (beeswarm, waterfall) | `background.ts`, `grouping.ts`, `estimate.ts`, `random.ts`, `plotData.ts` |
| Kernel SHAP via Python | Python `shap` on the attached kernel for scikit-learn models living there | `pythonShap.ts` |
| Storage | `explanation` asset per model; feature impacts in metadata; full SHAP rows (≤ 1,000) in the blob store; Dashboard "Feature impact" table | `record.ts`, `summary.ts`; `lib/ml/modelTables.ts:89` |
| UI | Explain tab in the Builder dock; Kernel SHAP panel; local (one-row) panel; plots | `components/studio/ml/explain/*`; `Dock.tsx:470-477` |
| Verification | values vs Python `shap` reference fixtures (generated by `scripts/make-shap-fixtures.py`) | `__tests__/lib/explain/pythonShapReference.test.ts`; `__tests__/fixtures/shap/` |
| Image models | **dropped from the model list silently**; refused if reached | `run.ts:56, 142` |
| Encoder heads (text) | refused; the method is named as "not done" | `run.ts:142`; `remaining_and_held_out.md` "Explain for a head on an encoder" |
| Image preprocessing | `resizeToModel` (held to `tf.image.resizeBilinear` to 1e-3), pixel scaling as trained | `lib/deploy/runtime/prep.ts` |
| Deployed pages | predictions only | `lib/deploy/runtime/` |
| Model cards | classical card prints top features; deployment card has no explanation facts | `lib/ml/modelCard.ts`; `lib/deploy/card.ts` |

---

## 3. Design

### 3.1 Image explanations

All three methods run in the TF.js worker (`lib/ml/explain/image/*`, loaded into the worker's run like the expected-gradients code), on the image **as the model sees it**. The same `resizeToModel` and pixel scaling as Deployment are used, so an explanation can't show a different picture than the model got.

| Method | How | For | Cost |
|---|---|---|---|
| **Gradient saliency** | \|∂y_c/∂x\|, max over channels | any differentiable model | 1 forward + 1 backward |
| **Integrated Gradients** | (x − x′) · mean over α ∈ (0, 1] of ∂y_c/∂x evaluated at x′ + α(x − x′); 50 steps (batched); baseline x′ black by default, blurred image on request (D2). **Completeness error** \|Σ attributions − (f(x) − f(x′))\| / \|f(x) − f(x′)\| reported; > 5 % → steps doubled once, then shown | any differentiable model | 50 forward + backward (batched) |
| **Grad-CAM** | For a conv layer's output A (H′ × W′ × K): weights α_k = mean over space of ∂y_c/∂A_k; map = ReLU(Σ_k α_k A_k), bilinearly upsampled to the input, normalised. The default layer is **the last Conv2D before the head**, found from the canvas graph (M1's shapes), not by guessing in TF.js. Another conv layer can be picked by its canvas name. | models with a Conv2D (Simple CNN, ResNet-style) | 1 forward + 1 backward |

**Class:** the predicted class by default, or the true class, or any class (a dropdown). The difference of two classes' Grad-CAMs answers "why T-shirt rather than Shirt?" for a confusion pair from M13.

**Layer access:** the multi-output model `tf.model({ inputs: model.inputs, outputs: [convLayer.output, model.output] })`, the same code M10's probe and M13's embeddings use (`lib/ml/activations.ts`, shared). Layers are found by their node-derived names (M10 Phase 0 names every layer).

**Batch:**
- "Explain N images" (default 16, up to 256) from the evaluated partition, filterable to errors, a class, or M13's hardest rows or a cluster.
- The **cost estimate** (`estimate.ts`, extended) says how long before starting, measured on 2 images.
- Results are stored as compact per-image maps: 64 × 64 float16 for Grad-CAM, input-size uint8-quantised for Integrated Gradients and saliency. They live in the blob store and are linked from the `explanation` asset (`kind: "image"`).

**Display:**
- a grid of thumbnails with the overlay;
- click → a large view with the image, overlay (jet-free perceptually uniform colour map, works in both themes), opacity slider, method and class pickers, the prediction with its probability, and the sanity badge.

### 3.2 Sanity checks

| Check | How | Shown |
|---|---|---|
| **Model randomisation** (Adebayo et al., 2018) | Copy the model, re-initialise the weights of the layers above the explained one (cascading from the top), and recompute the maps for 8 images. Spearman rank correlation between original and randomised maps must fall below 0.5. | "Passed: the map depends on the model's learned weights", or "**Failed:** the map barely changes when the model's weights are randomised, so it mostly shows the image's edges, not the model's reasoning". Run automatically for the first image explanation of each model (D3). |
| **Completeness** (Integrated Gradients) | as in §3.1 | the error percentage beside each map |
| **Prediction check** | the class explained and its probability, recomputed in the explainer, must equal the evaluation's | refuses to show a map if they differ (stale model) |

These checks are why the claim can be "explanations, with checks". A failed check is shown, not hidden.

### 3.3 Text explanations (encoder heads)

For a Fine-Tune head on a transformers.js encoder (and the Builder's head-on-encoder graphs):

| Method | How | Cost |
|---|---|---|
| **Word occlusion** (default) | Remove one word at a time (words from whitespace and punctuation, mapped back to the encoder's tokens), re-encode and score; the change in the class probability is the word's effect | words + 1 encoder calls per text |
| **Kernel SHAP over words** (on request) | the existing `kernelShap.ts` with "features" = words and "hidden" = removed; background = the empty text | ~ (2 × words + 512) encoder calls; estimated first |

- **Limits:** texts are limited to 64 words for SHAP (occlusion up to 256), and longer texts say so. Encoder calls reuse the session's embedding cache.
- **Display:** the text with words tinted by effect (towards / against the class), the top words listed, and a toggle between methods.
- **Builder text models** that take token ids (no recorded tokeniser, per Deployment plan §9) are explained only when their tokenisation is a recorded PrepFlow step. Otherwise they are refused with that reason.

### 3.4 No more silent omissions

- The Explain tab lists **every** model, with what can be explained for it:
  - "Tabular: SHAP, permutation, partial dependence";
  - "Images: Grad-CAM, Integrated Gradients, saliency";
  - "Text (encoder): word occlusion, word SHAP";
  - or "Not explained here: <reason>" (a Hub model with no gradients available in the browser; a classical algorithm that can't be scored).
- **Hidden models:** `run.ts:56`'s silent `continue` is removed.

### 3.5 From M13: explain what the analysis selected

M13's hardest rows, slices and clusters get **Why?**:

| Selection | Explanation |
|---|---|
| One tabular row | the existing one-row SHAP waterfall against the sample's background |
| A tabular slice | SHAP restricted to the slice's rows, compared with the overall mean \|SHAP\| ("in this slice, `tenure` matters 3× more than overall"), plus permutation importance on the slice |
| An image row | Grad-CAM for predicted and true class side by side |
| An image cluster | a Grad-CAM gallery of the cluster's examples, plus the cluster's mean map when the images are aligned (labelled "aligned images only"; shown only for fixed-size, centred datasets such as digits) |
| A text row | word occlusion |

### 3.6 Explanations in published pages (M11)

Optional per deployment ("Show why"), off by default. In the runtime:
- **Tabular, classical:** exact SHAP for linear models and trees (`exact.ts`, `treeShap.ts` bundled with M11's classical engine), against a **summary baseline**: one "typical row" (feature medians and modes) stored in the bundle. **Training rows are never embedded in a public page** (D5); the card says which baseline was used.
- **Tabular, neural:** Integrated Gradients from the same summary baseline (TF.js gradients in the page).
- **Images:** Grad-CAM on the visitor's image (no data needed).
- **Text (Hub/encoder pages):** word occlusion.
- **Display:** a small "Why?" under the answer, showing the top contributions or the overlay. It is computed only when clicked, so a page without clicks pays nothing.

### 3.7 PyTorch (after M3 runner / M6 script)

`--explain` in M6's exported script and M3's runner writes attributions for a held-out sample with **Captum**: `IntegratedGradients`, `LayerGradCam` on the layer with the same canvas name (M6 names submodules after canvas layers), and `KernelShap` for tabular models. They use the same record format, so the Web shows them for imported native runs. A **parity test** on shared weights (M3's converter) compares Captum's maps with the TF.js ones. Grad-CAM must agree to rank correlation ≥ 0.95 and Integrated Gradients to rel 1e-3 with the same baseline and steps.

### 3.8 The card

`CardFacts` (M11 §4.7) gains "What it relies on": top features with mean \|SHAP\| for tabular models (the classical card already does this, extended to neural), or "Grad-CAM sanity check: passed" for image models. Each is shown only when an explanation exists.

---

## 4. Phases

Estimates are for one person. The two-person schedule is in §9.

### Phase 0 — No silent omissions; shared plumbing (≈ 2 days)

1. Every model listed with what can be explained (§3.4).
2. Shared `lib/ml/activations.ts` (multi-output view by node-derived layer names), with M10 and M13 (whichever lands first builds it).
3. Image input path shared with Deployment's `prep.ts`.

### Phase 1 — Image methods (≈ 1.5 weeks)

Saliency, Integrated Gradients (batched, completeness, baselines), Grad-CAM (layer selection from the canvas graph); batch with estimate; storage; grid and large view with overlay, class and method pickers.

*Done when:* on the Simple CNN trained on digits, Grad-CAM on a "7" highlights the stroke (checked against a hand-made mask: ≥ 70 % of the top-10 % map mass on the digit's pixels across 50 test images). Integrated Gradients completeness is within 5 %.

### Phase 2 — Sanity checks (≈ 3 days)

Model randomisation (cascading), completeness display, prediction check; automatic first-time run; badges.

*Done when:* on the trained CNN the randomisation test passes. On a deliberately degenerate explainer (an edge detector posing as a model in a test), it fails and says so.

### Phase 3 — Text (≈ 1 week)

Word segmentation mapped to encoder tokens; occlusion; Kernel SHAP over words with estimate; highlighted-text view; Fine-Tune head and Builder head-graph support; the "not done" line in `remaining_and_held_out.md` closed.

### Phase 4 — From M13 and on the card (≈ 3 days)

Why? on rows, slices, clusters (§3.5); card facts (§3.8).

### Phase 5 — Published pages (≈ 4 days)

Summary baseline in the bundle; classical exact SHAP, neural Integrated Gradients and image Grad-CAM in the runtime; "Show why" toggle; runtime rebuild; bundle-size check.

### Phase 6 — PyTorch parity (≈ 3 days, after M3/M6)

Captum in the script and runner; record format; parity tests.

### Phase 7 — Docs (≈ 1 day)

A Docs page "Explaining a model: what each method shows and when not to trust it", including the sanity-check wording.

---

## 5. Testing

| Level | What | Where |
|---|---|---|
| Image methods (Node TF.js) | saliency equals finite differences on a tiny model; Integrated Gradients completeness within 1 % at 200 steps on a smooth model; Grad-CAM on a hand-built conv model whose class depends on one quadrant lights that quadrant | `__tests__/lib/explain/image.test.ts` |
| Localisation | the digits check of Phase 1 (mask overlap), on a small fixture | `__tests__/lib/explain/imageLocalisation.test.ts` |
| Sanity | randomisation drops rank correlation on a trained model; does not on an "edge detector" stand-in | `__tests__/lib/explain/sanity.test.ts` |
| Text | occlusion on a stub encoder with a known keyword; Kernel SHAP over words sums to f(x) − f(empty) | `__tests__/lib/explain/text.test.ts` |
| Listing | every model kind appears with the right capabilities or reason; nothing silently omitted | `__tests__/lib/explain/listing.test.ts` |
| Published pages | summary baseline contains no training row; exact SHAP in the runtime equals the Studio's for the same baseline; Grad-CAM in the page equals the Studio's | `__tests__/deploy/explain.test.ts` |
| Tabular | unchanged suite, including Python `shap` reference values | `__tests__/lib/explain/*` |
| PyTorch | Captum vs TF.js on shared weights (Python-gated) | `__tests__/export/explainParity.test.ts` |
| UI | image grid, overlay, sanity badge, text highlight; CDP smoke | `scripts/explain-ui-smoke.mjs` |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Saliency maps are read as proof of reasoning | High | Medium | Sanity checks shown; method descriptions; "where the model looked", not "why". |
| WebGL numeric noise in gradients | Low | Low | float32 where available; Integrated Gradients completeness reported; CPU fallback for small batches. |
| Grad-CAM on models whose last conv has a tiny spatial size (1 × 1) | Medium | Low | The earlier conv layer offered when the last is < 4 × 4; the reason is shown. |
| Text explanations slow (encoder calls) | Medium | Low | Occlusion default; estimate before SHAP; word limit; embedding cache. |
| Published-page explanations leak data | Low | High | Summary baseline only (D5); a test that no training row is in the bundle. |
| Explaining a stale model | Low | Medium | Prediction check refuses. |

---

## 7. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Image methods in v1 | **Grad-CAM (conv models) and Integrated Gradients (all differentiable models); plain saliency as a preview.** SmoothGrad in v1.1. **Decided 1 Nov 2026: as recommended.** |
| D2 | Integrated Gradients baseline | **Black image by default; blurred image on request**; 50 steps, doubled once when completeness error > 5 %. **Decided 1 Nov 2026: as recommended.** |
| D3 | Sanity check | **Model-randomisation test run automatically on each model's first image explanation**, with the result as a badge. **Decided 1 Nov 2026: as recommended.** |
| D4 | Text in v1 | **Encoder-head models: word occlusion by default, Kernel SHAP over words on request.** Token-id Builder models only with a recorded tokeniser. **Decided 1 Nov 2026: as recommended.** |
| D5 | Published-page explanations | **Optional per deployment, off by default; a summary baseline only, never training rows.** **Decided 1 Nov 2026: as recommended.** |
| D6 | Explanations from M13 selections | **Yes.** **Decided 1 Nov 2026: as recommended.** |
| D7 | PyTorch/Captum | **After M3's runner and M6's script**, with parity tests. **Decided 1 Nov 2026: as recommended.** |

---

## 8. Out of scope

- Concept-based explanations (TCAV), counterfactuals and influence functions.
- Explanations for Hugging Face Hub models running in transformers.js beyond word occlusion (no gradients exposed through that library in the page).
- Attention-map visualisation (the browser doesn't build attention layers; M1).
- Global image explanations beyond aligned-image cluster means (class activation atlases).
- Fairness auditing (M13's slices and the fairness report cover error-rate differences).

---

## 9. Effort

| Phase | One person |
|---|---|
| 0 Listing and plumbing | 2 days |
| 1 Image methods | 1.5 weeks |
| 2 Sanity checks | 3 days |
| 3 Text | 1 week |
| 4 From M13; card | 3 days |
| 5 Published pages | 4 days |
| 6 PyTorch parity | 3 days (after M3/M6) |
| 7 Docs | 1 day |
| **Total** | **≈ 5 weeks; about 2.5 weeks with two people** |

The report's "S–M" fits the report's own scope: Phases 0–2, Grad-CAM and saliency next to the existing tabular SHAP, about 2.5 weeks for one person. Text, published pages and PyTorch parity go beyond the report's line. They are listed because the repository already names text as a gap and M11 can carry explanations cheaply.

---

## 10. Demo and claims

**Demo:**
1. Explain tab: the image model is now listed. Explain 16 test images, choosing errors only.
2. A "Shirt" predicted as "T-shirt": Grad-CAM for both classes side by side shows the model looking at the sleeves. The sanity badge reads "Passed".
3. Integrated Gradients on the same image: completeness 1.8 %.
4. The churn model's SHAP beeswarm (existing). Then M13's slice "tenure < 6 and monthly", **Why?**: `tenure` matters 3× more in this slice.
5. A Fine-Tune sentiment head: "not bad at all" with "not" and "bad" highlighted against each other.

**Safe claims:**
- "One click explains any model DLWAY trains: SHAP and permutation importance for tables, Grad-CAM and Integrated Gradients for images, word-level attributions for text, locally, with sanity checks shown."
- "Tabular SHAP values match the Python `shap` library on our reference fixtures" (existing test).

**Not to claim:** "explains why the model decided" (attributions show where and how much, not reasons), or that maps are trustworthy when the sanity check fails.

---

## 11. Relation to other modules

- **M10/M13:** shared multi-output activation code; Grad-CAM layers by canvas name; "Why?" on M13 selections.
- **M11:** "Show why" in published pages; card facts.
- **M3/M6:** Captum in exported scripts and the runner; parity on shared weights.
- **M4:** explanations attached to a run are listed in its capsule; a Verify can re-explain and compare maps (v1.1).
- **M1:** the explained conv layer is found from the canvas graph; names match the canvas.

---

## 12. File map

New:

```
lib/ml/activations.ts                    multi-output view by node-derived names (shared with M10, M13)
lib/ml/explain/image/{saliency,integratedGradients,gradCam,sanity,store}.ts
lib/ml/explain/text/{words,occlusion,wordShap}.ts
lib/deploy/runtime/explain.ts            in-page tabular (exact / IG, summary baseline), Grad-CAM, word occlusion
components/studio/ml/explain/{ImageGrid,ImageOverlay,SanityBadge,TextHighlight}.tsx
__tests__/lib/explain/{image,imageLocalisation,sanity,text,listing}.test.ts
__tests__/deploy/explain.test.ts
scripts/explain-ui-smoke.mjs
```

Changed:

```
lib/ml/explain/run.ts               no silent omissions; image and text routes
lib/ml/explain/estimate.ts          image and text costs
lib/ml/explain/record.ts, types.ts  `kind: "image" | "text"` explanations
components/studio/ml/explain/ExplainView.tsx   capability per model; new views
lib/deploy/bundle/*, app/spec.ts    "Show why" option; summary baseline
lib/deploy/card.ts, lib/ml/modelCard.ts        explanation facts
remaining_and_held_out.md           "Explain for a head on an encoder" closed when Phase 3 ships
```
