# M11 — Share a model as a static web app

**Status:** Proposed plan. No application code is changed by this document.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w` and from the Deployment module's own plan, [deployment_module_plan.md](../../deployment_module_plan.md), whose phases 0–8 are marked built (13–17 October 2026) with explicit "Not exercised" lists. Every "today" claim in §2 was read from the code or from those status notes.

**Source:** module M11 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026): "Exports to ONNX, optionally int8-quantizes, and generates one static HTML/JS page running inference on the *viewer's* device via ONNX Runtime Web (WebGPU, with WASM fallback). It also shows an fp32-vs-int8 accuracy/size/latency table." Priority P1, effort M, differentiation Medium–High, risk Low–Medium. It is step 4 of the report's one-minute demo (§7.2): "Export a static HTML page and open it on a committee member's phone."

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Gaps](#3-gaps-against-the-report) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing) · [Risks](#7-risks) · [Decisions](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Effort](#10-effort) · [Demo and claims](#11-demo-and-claims) · [Relation to other modules](#12-relation-to-other-modules) · [Files](#13-file-map)

---

## 1. Summary

**M11 is the most complete of the fifteen modules.** The Deployment view already does almost everything the report describes, and more:
- **Pages:** a model becomes a page that runs on the visitor's device, with a form generated from the model's signature, a live preview in a sandboxed frame, and checks (it loads, outputs have the right form, sample inputs reproduce the Studio's answers, nothing looks like personal data, held-out rows score as in evaluation).
- **Formats:** a web app, a **single HTML file**, a widget, a JavaScript module or model files, optionally installable for offline use.
- **ONNX export** with a parity gate against TF.js, and **ONNX Runtime Web** as an alternative engine.
- **16-bit and 8-bit weights,** with the size saved, the drift on generated inputs and the held-out score shown first.
- **Publishing** from the browser to a Hugging Face static Space, a model repository, GitHub Pages or the project folder, with releases and rollback.
- **Python apps** (Streamlit, Gradio, REST, notebook) on ONNX Runtime.
- **Imported models:** ONNX, TF.js and Teachable Machine files, and Hugging Face Hub models with task-specific pages.
- **Automation:** a pipeline step that publishes after a quality gate, and Copilot tools.

**What remains, in the plan's own words:**
- **Publishing has never been tried on a real account.** "Phase 3 was tested against stand-ins for Hugging Face and GitHub."
- **Never run on a phone or a real Space.** "Run in desktop Edge with phone emulation"; "ONNX Runtime Web on a phone (a 13 MB engine on a slow connection)" not exercised. Other browsers not exercised.
- **ONNX Runtime Web runs on WebAssembly only.** The report asks for WebGPU with a WASM fallback; the module chose WASM because the WebGPU engine is twice the download.
- **No single size/accuracy/speed table.** The pieces exist on separate cards: precision size and drift on the Format card, held-out score under each precision, and per-backend load/first/median latency and memory measured in the preview frame (`measureBackends`). The report's fp32-vs-int8 table doesn't exist as one view.
- **Classical models can't be deployed** as pages. They export as ONNX/PMML files only (`ClassicalModelsNote.tsx`).
- **Models trained on a kernel can't be deployed** ("needs binary file transfer from the kernel first").
- **No "share" step:** no QR code, link card or "open on your phone".

**The plan is about finishing, not building:**
1. **A real-world verification campaign:** real accounts, real phones, the browsers not yet tried, slow networks. It has a fix budget, and the results are written back into the Deployment plan's "Not exercised" lists.
2. **One Size & speed table** (precision × engine: download, memory, held-out score, median latency on this device).
3. **A Share panel** with link, QR code and embed snippet, plus an optional "speed on this device" check inside the published page, so a phone measures itself.
4. **ONNX Runtime Web on WebGPU,** offered where it is measured faster, loaded only on devices that have WebGPU, with WASM as the fallback.
5. **Classical models deployable** through a small engine in the page runtime that uses the Studio's own scoring code.
6. **Native and kernel models deployable** through M3's ONNX output and run lineage.

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Runtime | One script loads a model with its signature and predicts; used by the playground, preview, exported site and widget. TF.js (WebGL/WebGPU/WASM/CPU) or ONNX Runtime Web (WASM). Committed build; a stale runtime is refused by `npm run build` and a test. | deployment plan §1, §9; `lib/deploy/runtime/` |
| Targets | web app, single HTML file, widget, JS module, model files; Streamlit, Gradio, FastAPI + Dockerfile, notebook | `lib/deploy/targets/` |
| Destinations | HF static Space (sign-in popup or token), HF model repo, GitHub Pages (token), project folder; releases kept; rollback | `lib/deploy/publish/`; plan Phase 3 |
| Checks | loads; output form; sample inputs reproduce Studio answers (tolerance abs 0.001 + rel 0.001); personal-data scan; held-out rows score within two points of the recorded evaluation (warning) | plan §4.10; `lib/deploy/checks`, `heldOut/` |
| ONNX | Exporter for every Builder layer family except attention; opset 17; gate against TF.js on 16 generated inputs and the bundle's samples; ORT Web in a hidden frame; files from real `torch.onnx.export`/`skl2onnx` imported (17 Oct) | `lib/deploy/onnx/*`; plan Phase 7 + follow-up |
| Precision | float16 / uint8 TF.js weights; size and drift shown; held-out score under each precision where the model was evaluated | `lib/deploy/quantize.ts`; `FormatCard.tsx:1-40`; plan Phase 5 follow-up |
| Speed | `measureBackends`: load, first and median prediction and memory per TF.js backend (default `webgl`, `cpu`) and `onnx-wasm`, measured in the preview frame | `lib/deploy/runtime/measure.ts:11-69`; `PreviewFrame.tsx:80` |
| Offline | service worker and manifest when "offline" is on; installable | `lib/deploy/targets/offline.ts`; `bundle/build.ts:147-158` |
| Card | `modelCardMarkdown(manifest, app, facts)`; unknown facts said to be unknown | `lib/deploy/card.ts` |
| Classical models | Listed with a note; can be saved as ONNX or PMML files; not deployable as a page | `ClassicalModelsNote.tsx:1-4`; `lib/ml/classical/{onnx,pmml,score}.ts` |
| Kernel-trained models, LoRA adapters | not deployable | plan §4.3, §10 |
| Not exercised (from the plan) | real HF/GitHub accounts; sign-in metadata route; `contribute-repos` deletion; a real Space; phones; other browsers; ORT Web on a phone; scheduled publish with a real token; Copilot tools driven by a model; Streamlit Cloud; `docker build` | plan Phases 3, 6, 7, 8 notes |

---

## 3. Gaps against the report

| Report element | Status | Gap |
|---|---|---|
| Export to ONNX | ✓ | — |
| Optionally int8-quantise | ✓ (TF.js weights; the ONNX file carries dequantised values) | int8 ONNX (QDQ) not produced; not needed for the claim (D7) |
| One static HTML/JS page on the viewer's device | ✓ | — |
| via ONNX Runtime Web, **WebGPU** with WASM fallback | ◐ | WASM only (TF.js covers the GPU path with WebGL/WebGPU) |
| fp32-vs-int8 **accuracy/size/latency table** | ◐ | pieces on separate cards; no single table; latency not per precision |
| Open on a committee member's phone | ✗ untested | no phone run, no QR, no real publish |
| Every model kind | ◐ | classical and kernel/native models excluded |

---

## 4. Design

### 4.1 The real-world verification campaign

This is not a feature, but the single most important part of this plan for the demo. Every "Not exercised" item is run for real against a checklist, failures are fixed within a set budget, and results are recorded.

| Area | What is run | Pass |
|---|---|---|
| Hugging Face sign-in | the popup sign-in from the deployed Studio's address; the metadata-document route; token scopes | a static Space is created, updated, rolled back and deleted from DLWAY |
| Hugging Face model repo | publish model files + card | the repo shows the files and card |
| GitHub Pages | token publish; first-publish Pages enablement; update | the page is served at its URL |
| Pipelines | `deploy.publish` in a real published pipeline run with a pasted token, by hand and on a schedule (tab open) | a retrain republishes |
| Phones | Android (mid-range Chrome) and iPhone (Safari): an image classifier on TF.js WebGL, the same on ORT WASM, a tabular model, a Hub model page; camera input; offline install | each loads and answers; first-load time and size recorded on a throttled "Fast 3G" profile and on Wi-Fi |
| Browsers | Firefox and Safari desktop: preview, download, single HTML file opened from disk, published page | as in Chrome, or a documented limitation |
| Python apps | `docker build` of the REST app; one Streamlit Community Cloud deploy | starts and answers |
| Copilot | the deployment tools driven by a real model through a full create → check → publish | publishes, with the approval prompts |

- **Accounts** are a team-owned Hugging Face and GitHub test account (D5), never a personal one.
- **Results** go into a dated section of the Deployment plan (turning "Not exercised" into "Exercised on …" or into a fault and its fix) and into `docs/deployment-qa-<date>.md`, in the style of the Research QA report.
- **Fix budget:** 3 days inside this phase. Anything bigger becomes its own item.

### 4.2 One Size & speed table

In Targets, under the format choices, one table measured on this device for this model:

| Engine · precision | Download | Memory | Held-out score | First prediction | Typical prediction | Answers vs full precision |
|---|---|---|---|---|---|---|
| TF.js WebGL · 32-bit | 1.6 MB (+1.5 MB engine) | 12 MB | 0.912 | 180 ms | 3.1 ms | — |
| TF.js WebGL · 16-bit | 0.8 MB | 12 MB | 0.912 | 175 ms | 3.0 ms | max diff 4e-4 |
| TF.js WebGL · 8-bit | 0.4 MB | 12 MB | 0.909 | 176 ms | 3.0 ms | max diff 6e-3 |
| ONNX Runtime WASM · 32-bit | 1.6 MB (+13 MB engine) | … | 0.912 | … | … | parity ✓ |
| ONNX Runtime WebGPU · 32-bit (§4.4) | … (+26 MB engine) | … | … | … | … | parity ✓ |

*(Illustrative values.)*

**How each column is computed:**
- **Download** = weights in that precision + the engine's own files (pinned sizes from `lib/deploy/pins.ts`), the first-visit cost a visitor pays. A cached engine is noted.
- **Memory, first and typical prediction:** `measureBackends`, extended to run once per precision (it is already measured per backend in the preview frame). WebGPU and WASM for TF.js are added to the backends tried.
- **Held-out score:** the existing per-precision held-out scoring, or "not evaluated" with a link to evaluate.
- **Answers vs full precision:** the existing drift measure, plus the parity result for ONNX rows.

**Rules:**
- The table is computed **once per model and precision**, cached with the deployment, and re-measured on request (numbers vary between runs; the median of 7 is shown).
- A **suggestion row** is computed, never applied automatically (D7). Example: "8-bit is 4× smaller and its held-out score is 0.3 points lower".
- **Phone numbers** come from §4.3's device check. The table gains a "measured on" column when a phone result has been pasted in.

### 4.3 Share: link, QR code, embed, and "speed on this device"

**Share panel** (Publish, after a destination is live):
- the URL, copyable;
- a **QR code** (a small, dependency-free generator in `lib/deploy/share/qr.ts`, about 300 lines; byte mode, error correction level M; tested against known vectors);
- the embed snippet (widget);
- the social card already generated (`socialCard.ts`).

The QR code is only offered for a published URL. DLWAY hosts nothing (decided 10 October), and a preview frame's address can't be opened from another device. A single-HTML-file download can be sent to a phone by any means, and the panel says so.

**"Speed on this device" in the published page** (off by default; the author turns it on per deployment, D2):
- **What it does:** a small link at the page's foot opens a panel that runs the model 10 times on generated inputs, and shows the backend chosen, the first and median prediction time, and the memory where the browser reports it. It sends nothing anywhere.
- **Bringing the result back:** the panel shows a short **result code** (a compact, versioned encoding of device class, backend and timings). The author can paste it into the Studio's table to record "measured on iPhone, Safari: 7 ms". This is how the demo's "open it on a committee member's phone" becomes a measurement and not just a moment, with no server.

### 4.4 ONNX Runtime Web on WebGPU, where it helps

- **Pinned assets:** ONNX Runtime Web's WebGPU build is added as a second pinned engine, with its own integrity hash (`lib/deploy/pins.ts`, `mirror-runtime-assets.mjs`).
- **Loading in the page:** the runtime checks `navigator.gpu` and an adapter. Only if both exist, and the deployment chose "ONNX Runtime, WebGPU where available", does it fetch the WebGPU engine. Otherwise it uses the WASM engine. The fallback is automatic, and the page reports which engine ran.
- **Offered only when measured useful:** the Studio measures both engines in the preview frame. It offers WebGPU only if, on this device, it is at least 1.5× faster per prediction than WASM **and** than TF.js WebGL, and passes the same parity gate. Otherwise the card says why it isn't offered ("on this model TF.js WebGL is as fast, with a 1.5 MB engine instead of 26 MB"). This preserves the module's earlier, measured reason for not defaulting to it.
- **Spike first** (Phase 2 begins with it): the conv image models (the two templates the browser can build) and one imported torchvision-style ONNX model, on the reference laptop (RTX 3050 dGPU, Intel UHD iGPU) and on the Android phone. If WebGPU never wins, the option ships hidden behind a developer setting, and the measurement is recorded as the reason.

### 4.5 Classical models as pages

- **New engine kind `classical` in the runtime.** It reads the saved `ClassicalModelFile` JSON and scores with **the same code the Studio uses** (`lib/ml/classical/score.ts`), bundled into the runtime build. Parity is by construction, and the engine is a few tens of KB instead of a 13 MB ONNX engine (D4).
- **Signature:**
  - inputs come from the model file's `encoding.headers` and the fitted encoding: categories become dropdowns, numbers become number fields with the training range as a hint;
  - outputs come from `task` and `classes`;
  - a classical model behind a pipeline's fitted preprocessing takes raw values as neural models do (Phase 5 machinery).
- **Checks:** the existing check suite applies unchanged (samples reproduce the Studio's answers; held-out score).
- **Python targets** use the existing classical ONNX writer (`lib/ml/classical/onnx.ts`) and onnxruntime, so Python apps need no scikit-learn. Models that can't be written as ONNX (text categories) say so, and keep a joblib-free pure-Python scorer generated from the same JSON as a fallback (it is small: trees, linear models, k-NN).
- `ClassicalModelsNote` becomes a normal entry in the model list.

### 4.6 Native and kernel models through M3

- **M3's runner** exports `model.onnx` beside `weights.safetensors` (M3 §5.6), and M3's reader imports native runs as `trainingRun` + `modelArtifact` (weights converted to TF.js).
- **Deployment then offers two routes for such a run:**
  - the converted TF.js model (as for any Builder model), or
  - the ONNX file through the existing ONNX import path, with **the run's lineage and signature instead of "imported file"**. The signature comes from the IR's `data` section (features, classes, task) and the dataset version, not from the file alone. The checks compare against the runner's own `predict.py` answers recorded in the run (M3 Phase 4's round-trip check).
- **Fine-Tune LoRA adapters** stay out of scope: they need merge and export on the kernel, which is "an idea, not verified" per `remaining_and_held_out.md`.

### 4.7 The card carries the provenance

`CardFacts` gains:
- **from M4:** the capsule hash, the Verify verdict and date, and the seed;
- **from M8:** the data's integrity score and any blocking findings with their dismissals;
- **from M9:** "a reproduction of …, compared with the paper: …", for Research models.

Each is shown only when recorded, and is otherwise absent, never filled in. This makes a published page carry its own evidence, which is a stronger demo than the page alone.

---

## 5. Phases

Estimates are for one person. The two-person schedule is in §10.

### Phase 0 — Verification campaign (≈ 1 week, including a 3-day fix budget)

The checklist of §4.1 on real accounts, phones and browsers; fixes within budget; `docs/deployment-qa-<date>.md`; the Deployment plan's notes updated.

*Done when:* every row of §4.1 has a recorded result. A model published from the Studio to a Hugging Face Space opens and answers on an Android phone and an iPhone.

### Phase 1 — Size & speed table and Share panel (≈ 1 week)

1. `measureBackends` per precision, plus TF.js WebGPU and WASM backends; the table in Targets; cache with the deployment; suggestion row.
2. Share panel: URL, QR (`lib/deploy/share/qr.ts` with test vectors), embed, social card.
3. "Speed on this device" in the runtime (author toggle), result code encode/decode, and pasting into the table.
4. Runtime rebuild (`npm run build:deploy-runtime`) and the stale-runtime test.

*Done when:* the demo model shows the full table on the laptop, a phone's pasted result code adds a column, and the QR code opens the published page on the phone.

### Phase 2 — ONNX Runtime Web on WebGPU (≈ 4–5 days)

1. Spike: measure §4.4's models on the laptop and the phone; decide (D3).
2. If kept: pinned WebGPU engine with integrity; capability-gated loading; fallback; the card's offer rule; parity gate on WebGPU.

*Done when:* either the option is offered where measured faster and falls back cleanly on a device without WebGPU, or the measurement explaining why it is hidden is recorded.

### Phase 3 — Classical models (≈ 1 week)

1. `classical` engine in the runtime (scoring code bundled); signature from the model file; raw-value inputs behind fitted preprocessing.
2. Python targets via the classical ONNX writer, with the pure-Python scorer fallback.
3. Model list entry; checks; tests for every classical family the Builder trains.

*Done when:* a random forest and a logistic regression from the Builder publish as pages whose answers equal the Studio's on the sample inputs, and as a Gradio app with no scikit-learn in its requirements.

### Phase 4 — Native models via M3 (≈ 3 days, after M3 Phase 4)

Deployment routes for an imported native run (TF.js conversion or ONNX), signature from the IR's data section, checks against the run's recorded `predict.py` answers.

### Phase 5 — Provenance on the card (≈ 2 days)

`CardFacts` from M4, M8 and M9, as they land; tests that absent facts stay absent.

---

## 6. Testing

| Level | What | Where |
|---|---|---|
| QR | Encoding against published test vectors (versions 1–10, byte mode, level M); decoded back by a reference decoder in the test | `__tests__/deploy/qr.test.ts` |
| Result code | Encode/decode round trip; version field; malformed codes refused | `__tests__/deploy/shareCode.test.ts` |
| Measurement | Per-precision measurement shape; cache key; suggestion rule (never auto-applied) | `__tests__/deploy/measure.test.ts` |
| WebGPU engine | Capability gating (no `navigator.gpu` → WASM); parity gate on WebGPU in the CDP smoke on a GPU machine | `__tests__/deploy/onnxRuntime.test.ts`; `scripts/deploy-onnx-smoke.mjs` |
| Classical engine | Every family: page answers equal `score.ts` answers on samples and random inputs; signature from the file; raw inputs through fitted preprocessing; Python scorer equals JS on fixtures (Python-gated) | `__tests__/deploy/classical.test.ts`; `scripts/deploy-python-check.py` |
| Native via M3 | Imported native run → deploy → checks against recorded `predict.py` answers | `__tests__/deploy/nativeRun.test.ts` |
| Card | Facts present only when recorded | `__tests__/deploy/card.test.ts` |
| Real world | §4.1 checklist | `docs/deployment-qa-<date>.md` |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The real-account campaign finds a fault bigger than the fix budget (sign-in route, Pages enablement) | Medium | High for the demo | The campaign runs first, so there's time. The token route is the documented fallback for sign-in. |
| Phones are slow on first load (ORT 13 MB, large models) | Medium | Medium | The table shows the first-visit cost; TF.js WebGL is the default; offline install caches the engine. |
| WebGPU engine never wins | Medium | Low | Measured, recorded, hidden. The report's WebGPU point is met by TF.js's WebGPU backend, stated honestly. |
| Classical scoring code pulls Studio dependencies into the runtime bundle | Medium | Medium | `score.ts` is checked for imports; bundle-size budget in the runtime build test. |
| QR generator bugs | Low | Medium | Test vectors plus decoding back in tests. |
| Speed figures vary between runs | Certain | Low | Median of 7, "measured on … at …", re-measure button. |

---

## 8. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | QR and Share panel only for published URLs | **Yes.** DLWAY hosts nothing (decided 10 October); a preview can't be reached from another device. **Decided 1 Nov 2026: as recommended.** |
| D2 | "Speed on this device" in published pages | **Off by default; the author turns it on per deployment.** It never sends anything. **Decided 1 Nov 2026: as recommended.** |
| D3 | ONNX Runtime WebGPU | **Spike first; offer only where measured ≥ 1.5× faster than both WASM and TF.js WebGL**, capability-gated loading, WASM fallback. **Decided 1 Nov 2026: as recommended.** |
| D4 | Classical models in the page | **A small `classical` engine using the Studio's own scoring code**, not ONNX Runtime (13 MB) in the browser; ONNX for Python apps. **Decided 1 Nov 2026: as recommended.** |
| D5 | Accounts for the campaign | **Team-owned Hugging Face and GitHub test accounts**, never personal ones. **Decided 1 Nov 2026: as recommended.** |
| D6 | Devices for the campaign | **One mid-range Android phone (Chrome) and one iPhone (Safari)**, plus Firefox and Safari desktop. **Decided 1 Nov 2026: as recommended.** |
| D7 | Precision suggestion and int8 ONNX | **Suggest, never auto-select; no int8 (QDQ) ONNX in v1.** TF.js 8-bit weights already give the size win, and the ONNX file stays full precision. **Decided 1 Nov 2026: as recommended.** |

---

## 9. Out of scope

- Hosting by DLWAY, links on a DLWAY domain, analytics of published pages (decided 10 October).
- Visitor feedback import and monitoring/drift from published pages (Deployment Phase 9; no server to collect them).
- Fine-Tune LoRA adapters (merge + export on the kernel unverified).
- Native mobile formats (TFLite, Core ML).
- Password-encrypted weights (Deployment Phase 9).
- Explanations inside the published page (M22 v1.1).

---

## 10. Effort

| Phase | One person |
|---|---|
| 0 Verification campaign | 1 week (incl. 3-day fix budget) |
| 1 Table + Share | 1 week |
| 2 WebGPU | 4–5 days |
| 3 Classical | 1 week |
| 4 Native via M3 | 3 days (after M3 Phase 4) |
| 5 Card provenance | 2 days |
| **Total** | **≈ 4.5 weeks; about 2.5 weeks with two people** |

The report's "M" holds. The demo needs only Phases 0 and 1 (2 weeks for one person). That is the best ratio of demo value to effort in the whole plan set.

---

## 11. Demo and claims

**Demo (report §7.2 step 4):**
1. Deploy the "Simple CNN (MNIST)" model (or the M9 reproduction): checks green.
2. Targets: the **Size & speed table**. 8-bit is 4× smaller, its held-out score 0.3 points lower, and its typical prediction 3 ms on WebGL.
3. Publish to the team's Hugging Face Space. Share panel → **QR code** → a committee member scans it with their phone.
4. The page opens on their phone and classifies a digit drawn or photographed there. **Speed on this device** shows 7 ms on WebGL; its result code is pasted back, and the table gains an "iPhone, Safari" column.
5. The card on the page shows the capsule hash, "Verified: identical" (M4) and "Integrity 93" (M8).

**Safe claims:**
- "One click turns a trained model into a static web page that runs on the visitor's own device. No server, no account for the visitor, and it is offline-installable."
- "Before publishing, DLWAY shows the download size, held-out score and measured speed of each precision and engine on your device. A phone can measure itself and report back."
- "Every published page is checked to reproduce the Studio's answers on sample inputs and to score on held-out rows as in evaluation."

**Not to claim:** "runs on every browser with GPU acceleration" (report §10.2), or "WebGPU everywhere".

---

## 12. Relation to other modules

- **M3:** native runs' ONNX and lineage (Phase 4).
- **M4:** capsule hash and Verify verdict on the card; a deployment records which capsule it came from.
- **M8:** integrity on the card; held-out rows come from the split M8 scanned.
- **M9:** "reproduction of …" on the card for Research models.
- **M22:** explanations in the page are a v1.1 follow-up (tabular SHAP is cheap to run client-side).
- **M14:** offline install and single-file HTML are the low-bandwidth story's sharing half.

---

## 13. File map

New:

```
lib/deploy/share/qr.ts                 dependency-free QR encoder
lib/deploy/share/code.ts               "speed on this device" result code
lib/deploy/runtime/classical.ts        classical engine (bundles lib/ml/classical/score.ts)
lib/deploy/runtime/deviceCheck.ts      in-page speed check panel
components/studio/deployment/SpeedTable.tsx, SharePanel.tsx
docs/deployment-qa-<date>.md
__tests__/deploy/{qr,shareCode,measure,classical,nativeRun,card}.test.ts
```

Changed:

```
lib/deploy/runtime/measure.ts          per precision; TF.js webgpu/wasm; onnx-webgpu
lib/deploy/runtime/onnx.ts, loaded.ts  WebGPU engine gating and fallback; `classical` engine kind
lib/deploy/pins.ts, scripts/mirror-runtime-assets.mjs   pinned WebGPU engine + integrity
lib/deploy/signature/*                 classical signatures; IR data section for native runs
lib/deploy/targets/python/*            classical via ONNX; pure-Python scorer fallback
lib/deploy/card.ts                     capsule / integrity / reproduction facts
components/studio/deployment/{TargetsTab,FormatCard,PublishTab,ClassicalModelsNote,StartPanel}.tsx
deployment_module_plan.md              campaign results; "Not exercised" lists updated
```
