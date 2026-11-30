# Research: papers, editable projects and measured results

Research is available in the Studio sidebar and in **New Project → From research papers**. It implements the initial reproduction workflow in [Research_Plan.md](../Research_Plan.md), including the editable configuration and automatic Dashboard figure work. Generation, successful execution and reproduction of a published result are separate claims.

## Use the module

The workspace is one research session at a time: a header (session switcher, **Import**, **New research**), a stage rail — Sources, Review, Configuration, Generate & run, Results — and the current stage. Each rail entry reports what is saved for that stage, such as "1 decision needed", "Generated · not run" or "Smoke results only"; only a completed check or run earns the success mark. The experiment and target selectors sit in the rail and apply to every stage. Any **Evidence** link opens a reader docked beside the stage, with the cited quote, the cited line in its page's extracted text and, when the PDF bytes are stored, the rendered page; the reader can page through the rest of the document. Opening a session resumes at the furthest stage that has something to show.

1. Open a project and create a Research session. Drop or choose PDFs, fetch an arXiv identifier/abstract/PDF URL, or paste text that has no PDF as a separate source. Scanned pages are read on this device with OCR (see [Scanned papers](#scanned-papers)). Mark exactly one included document **primary**, its **supplements**, and contextual documents **reference**. Supplements are linked to the one included primary whatever order the roles are assigned in. Reference papers cannot supply this experiment's effective hyperparameters. A source can be excluded from analysis or removed from the session; either detaches the current specification until the next analysis.
2. In Settings, select a provider profile, enter its model ID and credential, and test the connection. Analysis sends the selected text chunks to that provider; the Sources stage names the provider and shows the session's request and token budget before anything is sent. Credentials remain in memory unless **Remember key** is selected.
3. Choose **Analyze sources**. Jobs save each validated stage so a retry reuses matching completed work. In Review, settle competing source values under **Decisions**, check each experiment's operations and inferred shapes, and read what had to be assumed. Evidence opens the exact preserved text span and, when original bytes are available, the highlighted PDF page.
4. Choose an experiment and target in the stage rail. In **Configuration**, filter the settings by name or origin, and open a setting's audit for its rule, reported candidates, override history and actual code consumer. Edits form a draft; **Apply configuration and regenerate** creates a specification revision and regenerates, and **Discard changes** drops the draft. An unresolved conflict blocks generation.
5. **Generate & run** publishes concrete project files. For edited files, explicitly choose Keep or Replace. Open Code to inspect them. The Model Builder displays the pinned architecture; Research code remains authoritative, and its generic generation/training actions are disabled. The reproduction ladder beside the stage states separately whether the project is generated, smoke-checked, fully run and published. A project holds one generated project: after a newer specification revision (a figure correction included), or after another session published, the stage says so and the run actions wait until the project is generated again.
6. Run a synthetic **smoke** check first. For a **full** run, bind complete data, feature order, labels, class order and split protocol. A smoke result is labeled as such in runs and charts. While a run trains, its measured history is drawn as it arrives.
7. Completed evaluations enqueue automatic figures, even when Research and Dashboard are unmounted. Results lists the runs; a run shows its metrics, its training history and confusion counts as quick looks, the figure intents it could fill with the reason for each one it could not, and its frozen configuration and hashes. Dashboard contains normal editable widgets, complete source datasets and immutable run provenance.
8. Export a Research ZIP to transfer code, configuration, specification revisions, runs, available binary artifacts and Dashboard formatting/data. Including original PDFs is optional. Import requires no AI connection.

## Supported executable contract

| Family | PyTorch | TensorFlow.js CPU | scikit-learn |
| --- | --- | --- | --- |
| Tabular MLP classifier | Logits, cross-entropy | Logits/probability contract, cross-entropy | — |
| Tabular MLP regressor | One value, MSE | One value, MSE | — |
| Small image CNN | NCHW, exact dimensions | NHWC, synthetic smoke | — |
| Residual/branched classifier | Add/concat with checked shapes | Functional add/concat with checked shapes | — |
| Explicit logistic-regression baseline | — | — | Declared probability output, numeric tabular features |

An experiment whose network the paper does not write out completely (no input size, no layers or no output) is still listed, after the complete ones, with what else was read of it; Review says generation is blocked and the compiler refuses it.

Neural operators: dense, conv2d, max/average pooling, flatten, global average pooling, ReLU, tanh, sigmoid, softmax, dropout, batch normalization, add and concat. Unknown operators, unsupported operation fields, cycles, incompatible shapes and unsupported task/target pairs fail explicitly. Native cross-entropy classifiers require logits. Native pooling requires numeric or valid padding; unsupported same-padding pooling is rejected. Architecture dimensions are preserved during smoke checks.

The full tabular path supports numeric features, explicit target/class order, seeded splits or a declared split column, and training-only fitted standardization. It rejects missing/nonfinite input and target values. Image full runs use native train/validation/test class folders with exact model dimensions; images are not silently resized. Image directories must already exist on the chosen native machine. Browser full runs currently support tabular JSON rows.

The initial workflow accepts one primary reproduction experiment at a time. Multi-paper comparison/hybrid synthesis, generic attention/custom mathematical operators, vision extraction, automatic image-folder transfer, paper benchmark download and arbitrary model families remain extensions. A page that OCR cannot read can be read by your AI provider's model (opt-in, see [Scanned papers](#scanned-papers)), corrected by hand, or excluded. These paths do not receive runnable-model success badges.

## Scanned papers

A PDF page is judged when the file is added, from its own contents and without drawing it. It needs OCR when its text layer has almost no text, when pictures cover nearly all of it and its text is only a stamp (the download banner on an IEEE or JSTOR scan), or when its text layer is not text (replacement characters, vowelless runs, words spelled one letter at a time). A page with a full text layer is never touched, however many pictures it has.

- **OCR runs in the browser.** The engine (Tesseract, run as WebAssembly in workers) and its English model are served by this app, so no page image or text leaves the device, and after the first run the files are in the browser's cache. Each page is drawn at the resolution of its own scan, between 150 and 300 dpi. Reading runs as a background job: it shows its progress on the source, can be cancelled, and keeps every page it finished, so a cancel, a reload or a failure on one page costs at most the pages in flight. **Run OCR** on the source continues from there.
- **When it starts.** Automatically for each added source with scanned pages, unless **Read scanned pages automatically** is switched off, on the Sources screen or in Settings → Research (then **Run OCR** starts it). Analysis waits while a source is being read, and reading a source that was already analysed detaches that analysis, as changing a role does.
- **What is stored.** Pages with their own text keep it; what OCR read is added after it as separate blocks labelled OCR, each with its confidence, the ranges the engine was unsure of, and the box of every line, so a cited line is marked on the original page rather than the whole paragraph. A page whose text layer was garbage is replaced. Text OCR read that the page already says exactly is not stored twice. The stored text is exactly what the engine returned: a quote must match it character for character, so nothing is corrected.
- **Why values from scans are checked.** OCR mixes up the characters a reproduction depends on: a learning rate of `1e-3` comes back as `le-3`, a five as an `S`, an exponent's `e` as a cent sign. Shapes like these are underlined in the text, and the extraction model is told about them. A setting whose only evidence is OCR text is marked **needs review** instead of accepted. Review lists them under **Check against the page**, with the quote and the page, and each is confirmed one at a time or with **Confirm all as read**. This never blocks generation. A value you confirmed stays confirmed if a new analysis reports the same value again.
- **Languages.** English is built in. Other Tesseract languages (up to four at once) are chosen in Settings → Research, or for one page in the page tools, and are downloaded from a CDN the first time they are used. The choice is stored in this browser under `dlway:research:ocr`.
- **Limits.** Handwriting, text inside figures and equations as LaTeX are not read by OCR. Tables and equations are read as plain text and are the least reliable; the original page is always one click away in the reader.

### Working on one page

**Inspect text** on a source opens the reader on its pages. Under the page header, the page tools say how the page's text was made (a garbled text layer, a scan with only a stamp, an OCR reading with its language, resolution and confidence, a model's reading, a hand correction) and offer:

- **Run OCR on this page** / **Read again with OCR.** Reads exactly this page, also one that was not flagged, with a language, a resolution (150, 200 or 300 dpi) and a turn (for a page scanned sideways or upside down) of your choice. It replaces the page's OCR reading and any corrections; a scan keeps its stamped text. The boxes it finds are put back into the page's own frame, so highlighting still lands on the right line.
- **Edit text.** Each block of the page is a field. A block you change becomes a block of supplied text on this same page, with the box of the block it replaced, so a quote from it is labelled *supplied text* and still highlights the same place. Emptying a block removes it; a paragraph can be added. Typing the text of a scanned page makes it ready. A value whose only evidence is typed text is not marked for review: you wrote it.
- **Use the PDF's own text.** Parses the PDF again and takes the page back to its text layer, dropping an OCR reading, a model's reading and corrections.

Each of these detaches the current specification, as changing a source's role does, because the text it was made from has changed. Nothing changes a source while OCR is reading it, and a change cannot overlap another.

### Reading pages with a model (opt-in)

OCR on this device reads tables, equations and poor scans badly. For those pages a model can read the page from a picture instead: **Read with a model…** (on a source, or in a page's tools) opens a dialog that offers three readers.

- **A model on this computer.** The vision model on the server connected in Settings → AI controls (Ollama, llama.cpp, LM Studio). The browser sends each page straight to it; nothing passes through DLWAY and nothing leaves the computer. The model must take images.
- **GLM-OCR in this browser** (experimental). A 0.9 billion parameter OCR model (`onnx-community/GLM-OCR-ONNX`, about 600 MB, downloaded once from Hugging Face) run on this device's graphics card with WebGPU.
- **Your AI provider**, described below.

The first two keep the page on the device, so they need no setting and no budget, only your confirmation. All three give the same result: text marked *AI read*, boxes borrowed from the local OCR, numbers the local OCR did not see underlined, and every value marked for review.

#### Your AI provider

- **Off until you turn it on.** **Allow sending page images to your AI provider** in Settings → Research is off by default. Without it nothing in this section runs, and the only thing ever sent is the text of included sources when you choose Analyze.
- **You confirm each run.** With your provider chosen, the dialog lists the pages, says where the pictures go (provider and model), shows how many requests and tokens the run can use of the session's budget, and sends nothing until you confirm. A run that would exceed the budget cannot be confirmed.
- **What is sent.** One request per page: a JPEG of about 1,800 pixels on the long side (at most 2 MB; not the PDF) and the local OCR text of that page as a layout hint, through DLWAY's server (authentication, a rate limit of 30 pages a minute, the shared daily budget and the private-address guard apply as for analysis) to the provider, with your key. The model is told to transcribe exactly, to write `[illegible]` where it cannot read, to give tables as pipe tables and equations as LaTeX, and to treat the page as data.
- **Test image input.** In Settings, **Test image input** sends a small picture of a few words made by DLWAY, nothing of yours, and records whether the model read it. A connection whose model failed the test cannot be used for page images until a test passes.
- **What is stored.** The model's text replaces the page's text as blocks labelled *AI read*, in the place of the local OCR block each one matches (boxes are borrowed from the local reading; text that matches nothing has no highlight). Numbers in the model's text that the local reading does not contain, and every `[illegible]`, are underlined as doubtful. Every value whose only evidence is a model's reading is marked **needs review**, exactly like OCR values.
- **Cancel, resume, budget.** Each page's answer is saved the moment it arrives, so a cancel or a reload does not make you pay for a page twice. A run stops at once when the budget is reached, the key is refused or the model rejects images.

### Check against the page

Review shows each value read from a picture with the line it came from cut out of the page, the quote, and a **doubtful** tag when the engine was unsure of that text or the two readings disagree about it.

### Scans that carry their own text layer

Archives such as JSTOR, archive.org, Google Books and NASA's report server often lay an invisible OCR layer, made elsewhere, over each page picture. It is long and plausible, and often wrong in its numbers. A page whose text is drawn invisibly over a full-page picture is therefore treated as a scan: this device reads it again, the invisible layer is replaced, and its values are marked for review. **Use the PDF's own text** brings the layer back, still marked for review.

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

**A model on this machine or network** (an OpenAI-compatible server at `localhost`, a private address or a `.local` name, such as Ollama, LM Studio or llama.cpp) is read another way, because a small model cannot fill the whole extraction shape. It is shown the paper as numbered lines (the cells of a table row joined), asked only for what one stage needs (the instruction before and after the lines), held to a strict JSON schema at temperature 0 (also written into the request, except when picking results), asked not to think first, and given 600 seconds a call, for page reading too, one page at a time. It points at a line for everything it says and picks reported results by a tag on each number instead of typing them; a result is filed under the dataset its table column is headed with, else the one its caption or sentence names. Each value is then looked for in that line, and what is not there is left out and listed in Review; nothing else fails the analysis. The records produced, and the evidence rule on them, are the same as for every other provider (`lib/research/extraction/local.ts`). Hosted providers are not affected by this. To use one, the DLWAY server must be able to reach it: run the Studio locally, or set `AI_PROVIDER_ALLOW_PRIVATE_HOST=true` on a production server. Tried with Ollama only: `qwen3.5:9b` reads settings and page images noticeably better than `qwen2.5:7b` and takes about twice as long; neither reads a real paper's network completely ([measurements](module-plans/M9-paper-to-baseline.md#16-real-papers-with-a-local-model-27-and-28-november-2026)).

Limits: 10 sources; 25 MiB/PDF; 100 MiB sources/session; 200 pages/document; 500 pages/session; two parser slots; two AI slots per client/server process; bounded 16,000-character stage input; 1 MiB request; 2 MiB provider response; 120-second upstream deadline; two retry attempts for transient transport failures and one schema repair. Token/request reservations are saved before dispatch and charged conservatively when actual usage is unknown. Unknown prices cannot honor a currency budget, so Research stops rather than guessing a cost.

Proxy endpoints authenticate and rate-limit requests. HTTPS/DNS validation rejects private/mixed network answers and pins the validated address when connecting. Redirects do not forward credentials or POST bodies. Private provider hosts require the server operator's explicit allow setting; hosted Studio cannot reach a browser user's localhost by changing the URL.

PDF parsing/page viewing is local and uses self-hosted PDF.js worker/font/decoder assets copied by `postinstall`. OCR is local too: the Tesseract worker, WebAssembly core and English model are copied into `public/tesseract/` by `postinstall`, content-hashed like the DuckDB assets, and the engine is single-threaded so the app needs no cross-origin isolation headers. Only another language's model is fetched from a CDN. Page images are sent to the AI provider only when you have allowed it in Settings → Research and confirmed the pages of a run; what OCR reads is sent only as text, like any other source text, when Analyze is chosen. Original bytes and parsed pages use content-addressed OPFS, with parsed-text IndexedDB fallback when OPFS is unavailable. Unavailable bytes/evidence remain explicit. No PDF, key or extracted text is stored in project localStorage indexes. Remembered credentials are browser-local secrets, not encrypted vault storage. ZIPs exclude protected paths/credentials and validate paths, collisions, symlinks, expanded-size caps and every checksum before import.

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

The isolated browser scripts expect a running local Studio and an isolated Playwright installation under `.research-validation/browser`; set `RESEARCH_TEST_URL` and `RESEARCH_BROWSER_PATH` to override their defaults. The CDP driver attaches to port 9222; its regression requires `RESEARCH_QA_PROJECT` to name an already-open disposable project with completed measured results. It uses the most recently changed research session unless `RESEARCH_QA_SESSION` gives a pattern for another session's menu entry (for example `Acceptance\s*Generated`); the session needs a completed run produced in that project, not one restored from an archive. It leaves the browser running. Native/live-provider checks are separate: real Kimi extraction and a real attached CPU Jupyter service were verified on 4 October, including PyTorch/scikit-learn execution and interrupted native recovery. GPU conformance, two-tab browser takeover, broad real-paper extraction accuracy and large-corpus performance are not claimed by the fixture tests.

Verification on 3 October 2026: the repository suite passed **2,873 tests** in 319 files (95 tests skipped), including native execution enabled with `RESEARCH_PYTHON`. Subsequent focused arXiv/publication and source-choice/native-fingerprint checks passed. Both browser journeys passed with real worker training and rendered charts; the PDF journey also verified a fully rendered, highlighted original page. TypeScript, focused Research lint and bundle discipline passed, and the production build generated all 56 pages with the new Research/AI routes. No live provider credentials were used.

Verification on 4 October 2026: **2,902 repository tests passed**, with 95 skipped. Real browser QA found and corrected navigation, extraction, bound-data, native recovery, chart control/export and late Builder restoration failures. Subsequent Builder/compiler checks passed (12 tests), as did the maintained CDP regression, TypeScript, focused Research lint and the final production build. The original shared provider settings were restored and the temporary QA runtime was disconnected. Full evidence and remaining limits are in [Research browser QA](research-qa-2026-10-04.md).
