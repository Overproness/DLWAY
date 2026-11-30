# M11 — Share a model as a static web app

**Status:** Largely built (26 November 2026; see the last section). The rest of this document is the plan as written.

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
| ONNX Runtime WebGPU · 32-bit (§4.4) | … (+23.7 MB engine) | … | … | … | … | parity ✓ |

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
| D3 | ONNX Runtime WebGPU | **Spike first; offer only where measured ≥ 1.5× faster than both WASM and TF.js WebGL**, capability-gated loading, WASM fallback. **Decided 1 Nov 2026: as recommended.** **Changed by the person 30 Nov 2026, after the measurement (§18): no speed rule; WebGPU is a choice per deployment, off by default, for TF.js and ONNX Runtime alike (§19).** |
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

---

## 14. Implementation status (26 November 2026)

**How this was found out.** Another session built part of this module and left it uncommitted; this section is from reading that code and the tests beside it, and from running the parts named below. The Deployment screen itself was not clicked through in a browser in this pass, except the Share card's QR code, which is now drawn by new code.

**Built by the other session (found in the working tree).**
- **Size and speed table:** `lib/deploy/sizeSpeed.ts` (per engine and precision: download, memory, held-out score, first and median prediction, drift against full precision, the suggestion row that is never applied), `components/studio/deployment/SpeedTable.tsx`, tests `__tests__/deploy/sizeSpeed.test.ts`.
- **"Speed on this device" and the result code:** `lib/deploy/runtime/deviceCheck.ts` (the check inside a published page), `lib/deploy/share/code.ts` (the versioned `DL1~…` code with a check, for pasting into the table), `__tests__/deploy/shareCode.test.ts`.
- **The Share card** (link, QR, iframe and web-component snippets, social card) already existed in `Destinations.tsx`.

**Built in this pass.**
- **Phase 1, QR:** `lib/deploy/share/qr.ts`, the plan's dependency-free generator (byte mode, level M, versions 1 to 10, 213 bytes, an SVG drawing with the quiet zone; a longer address is refused with a sentence). The Share card uses it in place of the `qrcode` package's canvas call (the package stays for two-factor setup). `__tests__/deploy/qr.test.ts` (45 tests): for every version from 1 to 10 and every one of the eight masks, the matrix equals the one Python's `qrcode` package makes (fixtures in `__tests__/fixtures/qr/`, made by `scripts/make-qr-fixtures.py`); a reader written from the standard (format bits, unmasking, Reed-Solomon syndromes of every block, the bytes) decodes what the encoder makes; the mask chosen is the one with the lowest penalty by the standard's four rules, written out a second time in the test. **A finding:** the first reference, `segno`, was set aside because in byte mode it puts a stray all-zero codeword before the pad codewords, which decodes but is not what ISO/IEC 18004 writes.
- **Phase 5, provenance on the card (M4 and M8 parts):** `CardFacts.provenance` and a "Provenance" section of the model card (`lib/deploy/card.ts`, `facts.ts`): the capsule's hash and seed (and "not seeded, so it cannot be repeated exactly"), the last time the run was done again and the verdict with its date, and what the check of the data knew before training (score, band, blocking findings, "trained anyway"). Each line only when recorded. `__tests__/deploy/cardProvenance.test.ts`.

**Not built.**
- **Phase 0, the verification campaign** (a real Hugging Face and GitHub account, an Android phone and an iPhone, other browsers, slow networks): needs accounts and devices.
- **Phase 2, ONNX Runtime Web on WebGPU.** The spike's first half is answered by the M7 measurements (WebGPU works on this laptop: an RTX 3050 and the Intel graphics both gave an adapter, and TensorFlow.js trained on it to the same numbers as the CPU, `docs/measurements/m4-backend-spread-report.md`); what was not measured is ONNX Runtime's own WebGPU engine against its WebAssembly engine and TF.js WebGL on the plan's models, nor on a phone, so D3 stays undecided and nothing is offered.
- ~~Phase 3, classical models as pages~~ and ~~Phase 4, native models through M3's runs~~: built on 27 November, see §15. ~~Python targets for classical models~~: built on 29 November, see below.
- **The M9 line of the card** ("a reproduction of …, compared with the paper") and the card line for a Research model.

## 15. Classical pages and native runs (27 November 2026)

**Classical models as pages (Phase 3, web targets).** `lib/deploy/runtime/classical.ts` scores the saved file with `lib/ml/classical/score.ts`, bundled into the runtime build (66 KB `dlway-runtime.js`); manifest `format: "classical"`, `backend: "classical"`, no library script, no CDN. `lib/deploy/classical/signature.ts` reads fields from the file (categories from the fitted trees, stumps and neighbour rows) and the data profile. The page's label is the model's own rule (`Engine.predictDecided`), not the largest score. The Deployment screen deploys them from the start screen (`useClassical.ts`); Python targets, ONNX and the speed table are hidden for them. Tests `__tests__/deploy/classical.test.ts`: twelve families, 40 random rows each, label and numbers equal to the Studio's, sample inputs reproduce; the built page and the single file were run in headless Chromium (answers correct, no request leaves the page). Not built: Python targets (ONNX or pure-Python scorer), raw inputs behind fitted preprocessing.

**Native runs (Phase 4).** The runner writes `sample_predictions.json` (up to 32 rows and its answers, with the weights' hash); importing keeps them on the run; Deployment (`lib/deploy/native.ts`, check `native`) holds the converted copy to them (2e-3 absolute or 1%, blocking for float32 weights; reported only for lower precision). The signature already came from the IR's data section (feature and class names on the imported model). The card gains **Where it was trained**. Tested in `__tests__/portable/roundTrip.test.ts` with the runner on the CPU (tabular and image), including that wrong recorded answers block. Not built: a route through ONNX instead of TensorFlow.js.

**In a browser (27 November, later):** a random forest trained in the Builder deployed and answered in the sandboxed preview. **A bug found and fixed:** a classical model of the Builder records its dataset version only among the assets it was made from, which `trainedOn` did not read, so its page had no ranges, no starting values and no examples; it reads them now (`lib/deploy/lineage.ts`), and so does error analysis. A dataset that was never profiled gave no ranges; **now Deployment profiles it itself** (the user asked for it), with the Data Hub's own code, kept in memory so the Data Hub's records are unchanged (`lib/deploy/profile.ts`). Not clicked: deploying a native (Python-trained) run.

**A native run deployed (29 November).** A folder trained by the runner (CPU) was imported into a signed-in Studio and deployed: the checks reproduced all 32 recorded answers, and the preview gave Python's answer for one of them (c, 90.2%). "Scores like its evaluation" is skipped for such a model, since the folder's data is not a Data Hub dataset; for the same reason its fields have no range or starting value.

**Classical models in Python (29 November).** The four Python targets now take classical models, and the Hugging Face Space and Streamlit destinations are offered for them. **Deviation from §4.5 / D4:** instead of ONNX with a pure-Python fallback, one pure-Python scorer (`lib/deploy/python/dlway_classical.py`, a line-for-line port of `score.ts`, with JavaScript's number, string and key-order rules where they differ) is used for every family: it needs numpy only, works with text columns, and keeps one code path. `__tests__/deploy/classicalPython.test.ts` runs the generated API folder in real Python for each of twelve families and requires the Studio's label and score on 60 random rows (to 1e-10), and the bundle's sample inputs to reproduce. Not run with Streamlit or Gradio installed, and not deployed to a host.

## 16. Checked by the user (29 November 2026)

The person who owns the project ran the phone part of the Phase 0 campaign: a published page with **Speed on this device** turned on, opened on an Android phone in Chrome and on an iPhone in Safari, the check run on each, and the `DL1~…` code pasted into **Measured on other devices** in Deployment → Targets. It worked on both. Still not run: other desktop browsers (Firefox, Safari), slow networks, and the other checks of the campaign.

## 17. Classical models behind their fitted preparation (29 November 2026)

The last open part of Phase 3. A classical model trained on data a fitted preprocessing made is found its preparation the same way a network is (`findPrep` up the model's lineage), lowered to a program whose output is the model's own columns, and its signature asks for the raw columns with the program attached (`resolveClassicalSignature(…, prep)`, with the "raw-inputs" finding and the Inputs tab's **What visitors enter** switch). The classical runtime runs the program before scoring (`lib/deploy/runtime/classical.ts`), and so does the Python engine (`ClassicalEngine.values` in `dlway_runtime.py`, with `dlway_prep.run_program`). Only a model whose columns are all numbers is put behind the program; one that reads text columns keeps asking for them as they are. Tests: `__tests__/deploy/classicalPrep.test.ts` (fields, program, the page's answer equals the Studio's for the prepared row, the bundle's checks pass) and a case in `classicalPython.test.ts` run in real Python (40 random raw rows, the same label and score). The deploy runtime was rebuilt. **Not clicked in a browser** (it needs a pipeline that fits a preparation and a classical model trained on its output).

## 18. The ONNX Runtime WebGPU measurement (29 November 2026)

Phase 2's measurement, made: `docs/measurements/m11-ort-webgpu-report.md` (script `scripts/ort-webgpu-spike.mjs`, models from `__tests__/live/ortSpikeFixtures.live.test.ts`), on the RTX 3050 and the integrated Intel UHD. All four engines give the same answers (within 6 × 10⁻⁸). One input at a time, ONNX Runtime WebAssembly is the fastest or level (WebGPU costs a few ms a call); 32 inputs at once, WebGPU scores a 96 × 96 picture model 6 to 10 times faster. **Suggestion for D3: offer nothing yet** (every page answers one input at a time), and offer WebGPU for picture models when a batch-scoring page exists. Phones, Firefox, Safari and larger models are not measured. D3 itself is left to the person.

## 19. WebGPU as a choice per deployment (30 November 2026)

Decided by the person after §18: "give the user the option to have WebGPU engine support in their page or not." So nothing is offered or withheld by a speed rule; the deployment has a **WebGPU** choice (Targets → How the model runs, and the card of an imported ONNX file), **off by default**, with the measured costs and speeds written beside it.

- **What a page does with it on** (`lib/deploy/runtime/gpu.ts`, `model.ts`): the page still loads its usual library first. Where `navigator.gpu` gives an adapter, the runtime loads the WebGPU build the manifest names (`runtime.webgpu`, pinned with an integrity hash in `lib/deploy/pins.ts`): TF.js's WebGPU back end (`@tensorflow/tfjs-backend-webgpu` 4.22.0, 318 KB; not installed in the Studio, its hash checked against the npm tarball and by `__tests__/live/webgpuPins.live.test.ts`) or ONNX Runtime's WebGPU build (`ort.webgpu.min.js`, whose engine is the **asyncify** pair, 22.6 MB in all; `engineSizes.ts` had named the jsep files, which this build does not fetch). It starts the model there and runs the bundle's sample inputs; only if every one matches at the bundle's tolerance does it use it. No WebGPU, a refused script, a model that will not start, or one answer off: the page runs as it would without the option and `engineNote` says why (shown under Hardware in the page's details). The model's files are read once for both attempts. ONNX Runtime's build is taken off the global it puts itself on, so the page's own `ort` stays as it was.
- **Only pages ask for it.** `mountApp` and `DLWAY.load` try WebGPU by default; `loadModel` does not, so the Studio's checks, the ONNX gate's frame and the preview (which passes `webgpu: false`) always run the usual engine. A page handed its own ONNX Runtime settings is not moved off them.
- **Offline pages** keep the WebGPU files when a visit fetches them with the page's worker running (`WHEN_FETCHED` in `sw.js`), not at install, so a visitor without WebGPU never downloads them.
- **The card, README and type declarations** say it; the Size & speed table shows the ONNX Runtime WebGPU row with its download and says WebGPU is not timed in the preview.
- **Checked:** `__tests__/deploy/webgpu.test.ts` (pins against the installed files, the runtime section, the manifest/README/service worker, and the page side with a faked browser: TF.js on a stand-in WebGPU back end, ONNX Runtime with onnxruntime-node standing in for the WebGPU build, wrong answers and refused scripts falling back, the model read once, the Studio never asking); `scripts/deploy-webgpu-smoke.mjs` on five bundles (`__tests__/deploy/webgpuFixture.test.ts`) in Edge on the RTX 3050 and in Chromium on the Intel UHD: `webgpu` / `onnx-webgpu` with every sample passing and answers within 6 × 10⁻⁸ of the CPU's, `webgl` / `onnx-wasm` with a note and no WebGPU file fetched when WebGPU is taken away, nothing fetched for a page without the option, and the offline picture pages still on WebGPU with the network cut; `scripts/deploy-webgpu-ui-smoke.mjs` in the Studio (off by default, on rebuilds with the back end in `dlway.json` and the README, the downloaded site runs on `webgpu`, off removes it).
- **Not checked:** phones, Firefox and Safari, and a device whose WebGPU gives different answers (the fallback for that is tested with a stand-in only).

## 20. Research runs, and their line on the card (30 November 2026)

Research runs could not be deployed, so the M9 card line had nothing to be on. **Results → Deploy** now makes a completed full browser run's checkpoint into a model of the project (`lib/research/deployRun.ts`): the run's fitted mean and scale become a fixed first layer (a diagonal Dense over a table's columns, or a 1 × 1 convolution over a picture's channels), logits get a softmax, and the network is rebuilt from its own layers, so the page asks for raw data. The model keeps "a reproduction of “…” (experiment), compared with the paper: …" from the comparable rows, and the card's Provenance says it. A picture run normalised per pixel is refused with the reason. Tests `__tests__/research/deployRun.test.ts` (the wrapped network answers as the run's own on the scaled values, after saving and loading, with branches). **Not clicked in a browser.** Native (Python) Research runs are not offered.
