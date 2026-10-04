# Research: papers, editable projects and measured results

Research is available in the Studio sidebar and in **New Project → From research papers**. It implements the initial reproduction workflow in [Research_Plan.md](../Research_Plan.md), including the editable configuration and automatic Dashboard figure work. Generation, successful execution and reproduction of a published result are separate claims.

## Use the module

1. Open a project and create a Research session. Add PDFs or an arXiv identifier/abstract/PDF URL. Mark exactly one included document **primary**, associate its **supplements**, and mark contextual documents **reference**. Reference papers cannot supply this experiment's effective hyperparameters.
2. In Settings, select a provider profile, enter its model ID and credential, and test the connection. Analysis sends the selected text chunks to that provider. Credentials remain in memory unless **Remember key** is selected.
3. Choose **Analyze sources**. Jobs save each validated stage so a retry reuses matching completed work. Review competing source values, architecture claims, omitted parameters and evidence. Evidence opens the exact preserved text span and, when original bytes are available, the highlighted PDF page.
4. Choose an experiment and target. In **Configuration**, review each reported/default value, its rule and its actual code consumer. Apply changes to create a specification revision and regenerate. Source candidates and override history remain available. An unresolved conflict blocks generation.
5. **Generate & run** publishes concrete project files. For edited files, explicitly choose Keep or Replace. Open Code to inspect them. The Model Builder displays the pinned architecture; Research code remains authoritative, and its generic generation/training actions are disabled.
6. Run a synthetic **smoke** check first. For a **full** run, bind complete data, feature order, labels, class order and split protocol. A smoke result is labeled as such in runs and charts.
7. Completed evaluations enqueue automatic figures, even when Research and Dashboard are unmounted. Results shows unavailable/unsupported intents. Dashboard contains normal editable widgets, complete source datasets and immutable run provenance.
8. Export a Research ZIP to transfer code, configuration, specification revisions, runs, available binary artifacts and Dashboard formatting/data. Including original PDFs is optional. Import requires no AI connection.

## Supported executable contract

| Family | PyTorch | TensorFlow.js CPU | scikit-learn |
| --- | --- | --- | --- |
| Tabular MLP classifier | Logits, cross-entropy | Logits/probability contract, cross-entropy | — |
| Tabular MLP regressor | One value, MSE | One value, MSE | — |
| Small image CNN | NCHW, exact dimensions | NHWC, synthetic smoke | — |
| Residual/branched classifier | Add/concat with checked shapes | Functional add/concat with checked shapes | — |
| Explicit logistic-regression baseline | — | — | Declared probability output, numeric tabular features |

Neural operators: dense, conv2d, max/average pooling, flatten, global average pooling, ReLU, tanh, sigmoid, softmax, dropout, batch normalization, add and concat. Unknown operators, unsupported operation fields, cycles, incompatible shapes and unsupported task/target pairs fail explicitly. Native cross-entropy classifiers require logits. Native pooling requires numeric or valid padding; unsupported same-padding pooling is rejected. Architecture dimensions are preserved during smoke checks.

The full tabular path supports numeric features, explicit target/class order, seeded splits or a declared split column, and training-only fitted standardization. It rejects missing/nonfinite input and target values. Image full runs use native train/validation/test class folders with exact model dimensions; images are not silently resized. Image directories must already exist on the chosen native machine. Browser full runs currently support tabular JSON rows.

The initial workflow accepts one primary reproduction experiment at a time. Multi-paper comparison/hybrid synthesis, generic attention/custom mathematical operators, OCR/vision extraction, automatic image-folder transfer, paper benchmark download and arbitrary model families remain extensions. Textless pages require supplied text or exclusion. These paths do not receive runnable-model success badges.

## Configuration and generated files

Parameter definitions are target-specific, typed and versioned. They cover graph parameters, optimizer, losses, batch size, epochs, seed, splits, normalization, evaluation and runtime settings. Conditional optimizer fields disappear from the effective active configuration when inapplicable; they are not decorative controls. The browser CPU template explicitly rejects unsupported nonzero weight decay/clipping and gradient accumulation beyond one batch. Native templates consume clipping, accumulation, Adam/AdamW/SGD, supported schedulers, early stopping and checkpoint selection.

Core files:

| File | Purpose |
| --- | --- |
| `research/spec.json`, `sources.json`, `decisions.json` | Reviewed identity, sources, evidence and decisions |
| `configs/paper.json` | Reported candidate values |
| `configs/effective.json`, `smoke.json` | Executable full and smoke configuration |
| `configs/provenance.json`, `parameters.json`, `schema.json` | Defaults, overrides, consumer bindings and validation |
| `src/model.py` and `src/runtime.py`, or `src/runtime.mjs` | Concrete model and deterministic runtime |
| `train.py`, `evaluate.py`, `predict.py`, or `train.mjs` | Training, held-out evaluation, checkpoint reload and inference |
| `self_test.py` or `self_test.mjs` | Real training/evaluation/checkpoint validation in a fresh run |
| `plot_results.py` or `plot_results.mjs` | Standalone measured PNG/SVG or SVG figures and source JSON |
| `runs/<id>/run.json` | Frozen config/spec/code/data hashes, environment, metrics, predictions and checks |
| `.dlway/model/graph.json` | Normal Builder graph with pinned Research authority |
| `REPRODUCTION.md`, `CITATION.cff`, `environment-tested.json` | Deviations, source attribution and template environment reference |

Applying controls updates the accepted config and code, then uses a three-way merge against the last generated baseline. An unchanged generated file updates automatically; an edited file requires a decision. External configuration edits use **Review and apply edited config**. Unsupported or incomplete external edits fail before execution. Retired generated files are removed only if unchanged.

Frozen completed runs cannot be overwritten. Configuration/model changes require a new run. Figure-only specification revisions may reuse an existing run when the executable experiments are unchanged; plot styling changes retain their user-owned fields.

## Execution and recovery

Generated native projects run with Python 3.11+ in an isolated environment. Install `requirements.txt`, then:

```sh
python train.py --config configs/smoke.json --run-id smoke
python evaluate.py --run-id smoke --split test
python plot_results.py --run-id smoke
python self_test.py
```

Browser/Node projects use TensorFlow.js 4.22 CPU:

```sh
npm install
node train.mjs --config configs/smoke.json --run-id smoke
node self_test.mjs
```

For paper data, use `configs/effective.json` and a fresh run ID. Code prints the resolved configuration and records actual dependencies/device. Preprocessing is saved with the checkpoint; evaluation/inference reload it. Checks cover finite outputs/loss/gradients, actual weight changes, complete evaluation rows, probability/class vocabulary contracts and checkpoint reload agreement. A passing fixture proves the template works on that fixture; it does not establish published accuracy.

Research can submit a frozen native snapshot to the existing connected Jupyter/Python runtime. It preflights required packages and Python version. Neural training runs in two-epoch segments; **Resume next segment** continues the same verified snapshot with optimizer/scheduler/RNG state. A disconnected run becomes **execution unknown**. **Reconcile remote run** checks existing artifacts without restarting training. Cancelling requests interruption; it is not a claim that a remote machine stopped when its connection was lost.

Native snapshot transfer is limited to a 1 MiB encoded text payload. Larger datasets/image directories require export/local execution or an explicitly available native data path. Complete Data Hub CSV/TSV/JSON/derived versions can be copied into generated projects; remote, Parquet and preview-only sources must first be materialized into a supported complete local format. The binder checks content, selected version and complete row counts.

Local writes require the active project's owner tab. Stale session revisions, a lost lock and a project switch block mutation. Folder publication saves original bytes and a pending journal before writing, verifies writes, and commits editor buffers/assets in IndexedDB. A failure before commit attempts restoration; pending recovery remains visible. **Recover folder publication** is idempotent. A failure after durable commit reports that files are saved and asks for a reopen rather than claiming rollback.

Jobs are durable while the Studio is available; Web Studio does not execute while the browser is closed. Reopening the owner project reconciles missing figure jobs. Failed jobs expose their diagnostic and retry action in Job Centre. Deleted result widgets/pages stay deleted unless **Restore deleted figures** is explicitly selected.

## Figures and scientific meaning

Supported figures: learning curves, complete confusion matrices, single-run method-comparison bars, regression predictions/residuals, and explicitly scoped ROC/precision-recall curves. Multi-experiment comparisons wait for all declared runs and compatible protocols. Missing ablation/group artifacts and architecture figures remain pending/unsupported.

- Learning curves use numeric epochs, all available split series, real zeros and breaks at missing observations. They do not smooth or fabricate points.
- Confusion matrices retain the full declared class vocabulary and a shared color domain. Raw, row, column and overall normalization are explicit. Undefined denominators appear as undefined cells.
- ROC/PR requires complete class-order probabilities and an explicitly declared positive class. Tied scores share thresholds; ROC AUC uses trapezoids and PR AP uses noninterpolated recall steps. Undefined one-class denominators and unsupported aggregate curve conventions are rejected.
- Reported paper numbers retain source attribution in Research and are separate from measured observations. No baseline score is invented. Dataset/split/metric/unit/averaging mismatches are visible, and unverified protocol comparability is stated.
- Widgets preserve titles, palettes, position, dimensions and deliberate binding edits on reconciliation. Duplicated Dashboard pages contain independent widgets. Scientific rows are filtered through normal Dashboard controls without BI grouping or the usual scatter sampling limit. A changed filter/binding or sampled source is labeled, and source/chart-settings JSON can be exported from the provenance control.

Run-generated files include figure status and source measurements with hashes. Native plotting writes PNG/SVG; Node plotting writes SVG. Dashboard's PNG export captures the current appearance. JSON/ZIP exports preserve editable settings and provenance.

## Providers, privacy and bounds

Shared profiles support Anthropic Messages, OpenAI Responses, Gemini Interactions, DeepSeek Chat Completions, and compatible Anthropic/OpenAI endpoints. The native wire formats have deterministic mocked contract tests. Existing Copilot connections migrate idempotently with preferences/model/endpoint preserved; malformed newer records remain available for recovery. Manual model IDs remain possible when discovery is unavailable.

The existing Kimi Anthropic-compatible profile (`k3`) passed a real connection test and all five extraction stages on the original acceptance source on 4 October 2026. Research reused the shared Copilot connection without another credential entry. Other providers and broad model/corpus behavior remain covered by deterministic protocol tests rather than live conformance claims. See the [browser QA report](research-qa-2026-10-04.md) for failures found, fixes and limits. Provider transports do not execute source instructions or offer execution tools. Source quotes must match supplied document/page/block/hash/offset/method exactly; offset alignment requires an exact, uniquely identifiable quote in the same source block. One bounded schema/evidence repair is allowed; failure remains explicit.

Limits: 10 sources; 25 MiB/PDF; 100 MiB sources/session; 200 pages/document; 500 pages/session; two parser slots; two AI slots per client/server process; bounded 16,000-character stage input; 1 MiB request; 2 MiB provider response; 120-second upstream deadline; two retry attempts for transient transport failures and one schema repair. Token/request reservations are saved before dispatch and charged conservatively when actual usage is unknown. Unknown prices cannot honor a currency budget, so Research stops rather than guessing a cost.

Proxy endpoints authenticate and rate-limit requests. HTTPS/DNS validation rejects private/mixed network answers and pins the validated address when connecting. Redirects do not forward credentials or POST bodies. Private provider hosts require the server operator's explicit allow setting; hosted Studio cannot reach a browser user's localhost by changing the URL.

PDF parsing/page viewing is local and uses self-hosted PDF.js worker/font/decoder assets copied by `postinstall`. Original bytes and parsed pages use content-addressed OPFS, with parsed-text IndexedDB fallback when OPFS is unavailable. Unavailable bytes/evidence remain explicit. No PDF, key or extracted text is stored in project localStorage indexes. Remembered credentials are browser-local secrets, not encrypted vault storage. ZIPs exclude protected paths/credentials and validate paths, collisions, symlinks, expanded-size caps and every checksum before import.

## Maintained acceptance evidence

Original CC0 files are in `public/samples/research`: main/supplement/textless PDFs, independently annotated `acceptance-gold.json`, complete 120-row CSV/JSON datasets, and an importable tutorial specification. Regenerate them with `python scripts/research-fixtures.py` after installing ReportLab. They contain no copied published paper or fabricated scientific claim.

| Workstream | Repeatable evidence |
| --- | --- |
| Ingestion/extraction | Real PDF text extraction, exact spans, textless detection/cancellation, structural/parameter conflicts and unmapped-field blocking: `evidence.test.ts` |
| Providers/API | Native protocol/usage/errors, bounded requests, auth, bounded repair, SSRF/DNS pinning, exact arXiv version/attribution and settings migration: `providers`, `network`, `arxiv`, `settings` tests |
| Configuration/compiler | Supported family/target contracts, consumed bindings, shape/branch checks, external edits, canonical cross-language hashes: compiler, Builder and generated tests |
| Runtime | Real CPU MLP/regression/CNN/residual and logistic-regression train/evaluate/checkpoint/reload; fresh-process Node CLI; segmented vs continuous equality; full bound-data runs and generated self-tests |
| Native bridge | The exact snapshot/event/manifest/binary transfer code executed in Python and every returned artifact verified: `nativeSnapshot.test.ts` |
| Automatic figures | Jobs with views unmounted, idempotency, preserved edits, suppression/restore, full measurements and scientific filtering: persistence, measurements and chartData tests |
| Durability/portability | IndexedDB buffers, immutable revisions, lock rejection, injected folder quota failure/compensation, safe ZIP validation, historical specs/runs and chart-format round trip |
| Browser | `research-ui-smoke.mjs`: import → config edits → reload → real worker training → rendered Dashboard. `research-pdf-ui-smoke.mjs`: actual multi-PDF parsing → conflict/source page review → same execution/figure path. Auth/provider replies are mocked. |
| Live browser | `research-cdp-driver.mjs` + `research-cdp-regression.mjs`: existing logged-in Chromium, shared Settings navigation, figure persistence, run-import guards, Code, late-mounted pinned Builder, measured charts and PNG export. No auth/provider mocks or paid calls. The dated QA report also records real Kimi extraction, arXiv download and attached Jupyter execution/recovery. |

Validation commands:

```powershell
# Optional native execution tests require an isolated Python with the generated requirements.
$env:RESEARCH_PYTHON = (Resolve-Path '.research-venv/Scripts/python.exe').Path
npx vitest run __tests__/research __tests__/copilot
npx tsc --noEmit
npm run check:bundle-discipline
npm run build
```

The isolated browser scripts expect a running local Studio and an isolated Playwright installation under `.research-validation/browser`; set `RESEARCH_TEST_URL` and `RESEARCH_BROWSER_PATH` to override their defaults. The CDP driver attaches to port 9222; its regression requires `RESEARCH_QA_PROJECT` to name an already-open disposable project with completed measured results. It leaves the browser running. Native/live-provider checks are separate: real Kimi extraction and a real attached CPU Jupyter service were verified on 4 October, including PyTorch/scikit-learn execution and interrupted native recovery. GPU conformance, two-tab browser takeover, broad real-paper extraction accuracy and large-corpus performance are not claimed by the fixture tests.

Verification on 3 October 2026: the repository suite passed **2,873 tests** in 319 files (95 tests skipped), including native execution enabled with `RESEARCH_PYTHON`. Subsequent focused arXiv/publication and source-choice/native-fingerprint checks passed. Both browser journeys passed with real worker training and rendered charts; the PDF journey also verified a fully rendered, highlighted original page. TypeScript, focused Research lint and bundle discipline passed, and the production build generated all 56 pages with the new Research/AI routes. No live provider credentials were used.

Verification on 4 October 2026: **2,902 repository tests passed**, with 95 skipped. Real browser QA found and corrected navigation, extraction, bound-data, native recovery, chart control/export and late Builder restoration failures. Subsequent Builder/compiler checks passed (12 tests), as did the maintained CDP regression, TypeScript, focused Research lint and the final production build. The original shared provider settings were restored and the temporary QA runtime was disconnected. Full evidence and remaining limits are in [Research browser QA](research-qa-2026-10-04.md).
