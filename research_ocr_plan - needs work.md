# Research: OCR for scanned papers

**Status: needs work.** P0 to P3 are built and verified, and on 29 November 2026 the acceptance tests ran with a model on this computer, public-domain scans and the real Studio, and three P4 items were built ([§11.14](#1114-29-november-2026-acceptance-tests-and-p4)). What is still open: a hosted provider (a key), and the items listed at the end of §11.14. What was measured, what changed from this plan along the way, and what has not been tested are in [§11](#11-progress).

**Written:** 7 October 2026.

**Builds on:** [Research_Plan.md §7.2](Research_Plan.md) ("Scanned pages and diagrams"). That section put local OCR next after text paste, asked for fixture benchmarks before an engine is chosen, and ruled out a mandatory external OCR subscription. Only the paste step was built.

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Options](#3-options-considered) · [Design](#4-design) · [Phases](#5-phases) · [Testing](#6-testing-and-fixtures) · [Risks](#7-risks) · [Decisions needed](#8-decisions-needed) · [Out of scope](#9-out-of-scope) · [Sources](#10-sources)

## 1. Summary

OCR comes in three tiers, local first:

1. **On-device OCR, the default.** Tesseract.js 7 runs in a lazily loaded worker on pages rendered by the pdf.js build the module already uses. It returns text with boxes and confidence, and the evidence is labelled `ocr`. It is free, nothing leaves the browser, and after a one-time download of about 5–7 MB for English it works offline.
2. **Enhanced OCR through the user's own AI provider, opt-in.** This is for pages the local engine reads badly: tables, equations, poor scans. Page images go to the configured vision-capable model through a new proxy route and are charged to the session's request and token budget. Nothing is sent until the user has turned on the existing (unused) `shareImages` setting and confirmed the run. The evidence is labelled `vision` and checked against the local reading.
3. **Later options, each its own decision:** a local or institution OCR server (Research_Plan §7.2, item 3), a high-accuracy on-device model (GLM-OCR through Transformers.js and WebGPU, a 635 MB download), and a DLWAY-hosted OCR service.

A DLWAY-hosted service is **not** recommended as the default. It would upload users' papers to our server and on to a third party, which breaks the module's promise ("Files are parsed on this device… Only the text of included sources is sent to the configured provider, and only when Analyze is chosen"). It would also add a running cost.

Two problems in today's code need fixing whatever engine is chosen, and both are in Phase 1:

- **Detection misses real scans.** A page counts as scanned only when it has fewer than 20 characters of text. Scanned papers from IEEE Xplore and JSTOR carry a text banner on every page, so they pass as readable ([§2.1](#21-the-detection-gap)).
- **Nothing marks OCR-read numbers for review.** Reconciliation accepts any consistent reported value, so a misread `1e-3` would become a training setting without anyone looking at the page ([§4.4](#44-evidence-and-trust)).

## 2. Where we are

| Area | Today | Code |
| --- | --- | --- |
| Detection | A page "needs OCR" when its text layer has fewer than 20 characters. A document is `needs_ocr` only if every page is; otherwise it gets one generic diagnostic. | [pdfDocument.ts](lib/dataHub/parse/pdfDocument.ts), [files.ts](lib/research/ingestion/files.ts) |
| The paste box | "Supply text for scanned pages" turns pasted text into a separate one-page source (`source: "manual"`, evidence `manual`), with no link to the page it came from. | [SourcesStage.tsx](components/studio/research/SourcesStage.tsx), [manual.ts](lib/research/ingestion/manual.ts) |
| Evidence | Every fact quotes its chunk exactly, and `verifyEvidence` also requires the chunk's `method` to match. The evidence schema already reserves `ocr` and `vision`, and the evidence reader already labels them. Chunks, however, can only be `text` or `manual`, and the extraction prompt says "(text or manual)". | [schemas.ts](lib/research/schemas.ts), [evidence.ts](lib/research/extraction/evidence.ts), [chunks.ts](lib/research/extraction/chunks.ts), [stages.ts](lib/research/extraction/prompts/stages.ts), [EvidenceReader.tsx](components/studio/research/EvidenceReader.tsx) |
| Page images | The original PDF bytes are kept in OPFS and hash-checked. Pages are already rendered with pdf.js for the evidence preview, with the cited block's box drawn on top. | [PdfPagePreview.tsx](components/studio/research/PdfPagePreview.tsx) |
| Consent | `research.shareImages` (default `false`) is in the AI settings schema, but nothing reads it and no screen sets it. | [settings.ts](lib/ai/settings.ts) |
| Provider proxy | Text only. `/api/studio/research/task` takes text chunks (body up to 1 MiB, at most 16,000 characters) and allows 20 requests a minute per user. Provider calls go through the SSRF guard, which blocks private hosts in production. The transport builds text-only messages for all four protocols. | [route.ts](app/api/studio/research/task/route.ts), [transport.ts](lib/ai/providers/transport.ts) |
| Review | `needs-review` is in the value-status schema, but nothing sets or shows it. Review only lists conflicts. | [merge.ts](lib/research/reconciliation/merge.ts), [ReviewStage.tsx](components/studio/research/ReviewStage.tsx) |
| Constraints | pdf.js assets are self-hosted by [postinstall-pdf.mjs](scripts/postinstall-pdf.mjs) ("parsing and page previews never load third-party scripts"). Heavy libraries must be imported dynamically from allowed folders ([check-bundle-discipline.mjs](scripts/check-bundle-discipline.mjs)). The app is not cross-origin isolated (no COOP/COEP headers). Long work runs as recoverable jobs ([lib/jobs](lib/jobs)). | |

### 2.1 The detection gap

Scanned papers downloaded from IEEE Xplore ("Authorized licensed use limited to: … Downloaded on … from IEEE Xplore. Restrictions apply.") and JSTOR ("This content downloaded from … All use subject to …") have a real text banner on every scanned page, well over 20 characters. Those pages are not flagged, so the source shows as ready, and analysis is sent little more than the banners. That is the "apparently valid empty specification" that Research_Plan.md §7.1 warns against.

## 3. Options considered

| Option | Quality on papers | Privacy and cost | Download and hardware | Boxes for highlighting | Verdict |
| --- | --- | --- | --- | --- | --- |
| **Tesseract.js 7**, on device | Good on clean body text. Weak on equations and complex tables. Handles two columns only when page segmentation is set to automatic; the library default is a single block. | Nothing leaves the device. Free. | About 2.7 MB WASM core plus a 2.8 MB English model, cached. CPU only, no special headers. | Paragraph, line and word boxes, each with a confidence. | **Default.** Apache-2.0; fits the existing worker pattern. |
| **PaddleOCR.js** (official browser SDK, PP-OCRv5), on device | Strong line detection and recognition, many languages. | On device. Free. | Threaded WASM, WebGPU and worker mode need COOP/COEP, which this app lacks and which would affect every page of the app. | Line polygons with a score. | Revisit if the app ever becomes cross-origin isolated. |
| **GLM-OCR (0.9B)** via Transformers.js 4 and WebGPU, on device | Near the top of the 2026 document benchmarks (94.35 on OmniDocBench v1.5). Handles tables and math. | On device. | 635 MB per browser (q4f16). Needs WebGPU, and is slow without it. | Text or Markdown only; no word boxes. | Later, opt-in (P4). |
| **The user's configured AI provider** (vision) | Best on tables, equations and degraded scans. | Page images leave the device for the user's provider. Tokens are charged to the session budget. | None. | No reliable boxes; borrow them from the local reading. | **Opt-in tier** (P3). Fits the bring-your-own-key proxy. |
| **Hosted OCR APIs run by DLWAY** (Google Document AI, Azure Read, Mistral OCR) | Good. | Papers go to DLWAY and to a third party, and DLWAY pays: about $1.50–$4 per 1,000 pages at reported 2026 list prices. | None. | Yes. | A business decision ([D5](#8-decisions-needed)). |
| **A local or institution OCR server** (for example PaddleOCR-VL, GLM-OCR or olmOCR behind an OpenAI-compatible API) | Whatever the server runs. | Stays on the user's own infrastructure. | Server-side. | Depends on the model. | Later (P4). The proxy cannot reach private hosts in production, so this needs a direct browser connection. |

## 4. Design

### 4.1 Detection

Detection is done per page in `parsePdfDocument`, in the same pass, without rendering anything:

- **Measure three things.** `chars` (existing). `imageCoverage`: the share of the page painted by images, from `page.getOperatorList()` image operations and the current transform. `textQuality`: the share of tokens that look like words or numbers, which catches broken-font text and garbage OCR layers left by old scanners.
- **Flag a page when any rule fires.** `chars < 20` (as now). `imageCoverage ≥ 0.85` with `chars` under about 1,500: a full-page scan with a banner or a thin layer. `textQuality < 0.5`. Tune the thresholds on the fixtures ([§6](#6-testing-and-fixtures)).
- **Store and report the numbers.** Store them on the page (`scan: { chars, imageCoverage, textQuality }`) so the interface can say why a page was flagged. The document diagnostic becomes specific ("9 of 12 pages need OCR").
- **Data Hub benefits for free.** Its PDF import uses the same parser, so its `needs_ocr` column improves too.

This part does not depend on the engine and can ship on its own.

### 4.2 The engine

- **Module.** The engine lives in `lib/dataHub/parse/ocr/`, shared with Data Hub later and already inside the bundle-discipline allow-list, behind a small interface: `OcrEngine { id; version; recognize(image, { languages, dpi }) → OcrPage }`. Other engines plug in later. *(As built: `OcrEngine { id; languages; workers; recognize(image) → blocks; dispose() }`. tesseract.js starts workers of its own, so there is no OCR worker file of ours; see §11.)*
- **Rendering.** pdf.js renders the page in greyscale at 300 DPI, capped at about 12 megapixels, or 200–240 DPI on phones. *(As built: on the main thread, as `PdfPagePreview` already does, at the scan's own resolution between 150 and 300 dpi; the PNG is encoded off the main thread and handed to the engine's workers. See §11.)*
- **Tesseract settings.**
  - Use the LSTM engine.
  - Set `tessedit_pageseg_mode` to 3 (fully automatic). The library default is a single block, which runs two columns together.
  - Set `preserve_interword_spaces`.
  - Request `blocks` output (paragraphs, lines and words with boxes and confidences).
  - Use a scheduler with one to four workers: half the cores, and one on phones.
- **Self-hosted assets, like pdf.js.** A postinstall step copies into `public/tesseract/<version>/`: the tesseract.js worker, the core WASM variants (relaxed-SIMD, SIMD and plain, chosen by feature detection), and English `best_int` data. `workerPath`, `corePath` and `langPath` point there. Other languages are covered by [D2](#8-decisions-needed). `tesseract.js` is added to `HEAVY_PACKAGES`.
- **Output becomes page blocks.**
  - One block per OCR paragraph, its lines joined with a space.
  - No de-hyphenation: offsets must address the stored text, as for the text layer.
  - Boxes are converted from pixels to page units at scale 1 (divide by DPI/72), so the existing highlight code works unchanged.
  - Each block keeps `origin: "ocr"`, a `confidence`, the character ranges of `uncertain` words (below about 60% confidence), and compact line boxes, so the reader highlights the cited line rather than the whole paragraph.
  - Word boxes are not stored, which keeps the pages file small.
- **Scope of replacement.** Pages with a usable text layer keep it. OCR replaces only flagged pages unless the user asks for more (P2).

### 4.3 Data model

- **`paperPageSchema`.** Gains optional fields: `scan`, and `ocr: { engine, engineVersion, languages, dpi, meanConfidence, at }`. Blocks gain optional `origin` (`"ocr" | "vision" | "manual"`; absent means the text layer), `confidence`, `uncertain` and `lines`.
  - Everything is optional, so stored pages and existing archives still parse.
  - Archives that contain OCR pages will not import into older builds, because the page schema is strict. That is acceptable.
- **`documentSchema`.** Gains an optional `ocr` summary: pages read, engine, mean confidence, time.
  - `parserVersion` does not change, so cached text-only extractions stay valid.
  - The cache key already includes the chunk text, so batches that now contain OCR text miss the cache on their own.
- **After a run.**
  - A new pages blob is written (new `parsedHash`) and the old one is released.
  - The status becomes `ready` once no flagged page is left.
  - Running OCR on a source that has already been analyzed detaches the specification, as changing a role does today.
- **Chunks.** `chunkSchema.method` gains `ocr` and `vision`. `documentChunks` takes each chunk's method from its block: `manual` for a manual document, the block's origin if it has one, otherwise `text`.

### 4.4 Evidence and trust

- **The quote rule does not change.** A quote must match its chunk exactly, method included. OCR text is the stored text, so quotes verify against it.
- **The prompt changes in two places.** "(text or manual)" becomes "(text, manual, ocr or vision)". Batches that contain OCR or vision chunks also get a note: the text was read from page images, may contain recognition errors, and must be quoted exactly as given, not corrected. The note is added only to those batches, so cached text-only results stay valid.
- **Reconciliation marks OCR-only values for review.** A reported value whose evidence is entirely `ocr` or `vision` gets `needs-review` instead of `accepted`. Research_Plan §7.2 asks for exactly this: "values such as `1e-3`, minus signs, subscripts … need validation."
- **Review gets a "Check against the page" list.** It reuses the conflict-card layout, showing the value, the cited line and the page crop. The user confirms each value, or uses one "Confirm all as read" ([D4](#8-decisions-needed)).
- **The evidence reader shows OCR quality.** OCR blocks show their confidence, uncertain words are underlined, and the page tab highlights the cited line.

### 4.5 Running it

- **A new job kind, `ocr`.** It goes in `lib/jobs/types.ts`, gets a label in `notify.ts`, and is registered lazily in `StudioShell` next to `extract`. It is recovered after a reload, like research extraction.
- **Per-page checkpoints.** Each page's result is saved as it finishes, so a reload or cancel loses at most one page. The new pages blob is written once, at the end.
- **Concurrency.** One OCR job per document. Analyze is disabled while an included source is being read, the same way `locked` works today.
- **Progress.** The job reports "OCR · page 4 of 12".

### 4.6 The interface

- **Source row.** For flagged pages, a "Run OCR" button next to "Inspect text", with inline progress and Cancel. Afterwards, a tag ("OCR · 92%") and a caution ("Read by OCR. Numbers will be marked for review.").
- **Analysis checklist.** The existing "N sources without readable text" item gets a "Run OCR on N sources" action.
- **First run.** One line: OCR runs on this device and downloads the English model (about 5–7 MB, cached).
- **Inspector, P2.**
  - "Edit page text": corrections become `manual` blocks on that page, so they stay linked to it, unlike the paste box.
  - "Run OCR on this page" for unflagged pages.
  - Language and DPI choices for a re-run.
- **The paste box.** It stays, for material that has no PDF, relabelled "Paste text as a separate source" ([D6](#8-decisions-needed)).
- **Settings → Research.**
  - OCR languages.
  - "Run OCR automatically on scanned pages" ([D1](#8-decisions-needed)).
  - "Allow sending page images to your AI provider" (this is `shareImages`).

### 4.7 Enhanced OCR with the configured provider (P3)

- **A new route.** `/api/studio/research/ocr` takes one page per request: a JPEG of about 1,600–2,000 px on the long edge (up to 2 MB), with the local OCR text as a hint. It has its own body-size and rate limits, and the same authentication, SSRF guard and error envelope as the task route.
- **Transport.** Image input for the four protocols: the Anthropic image block, OpenAI Responses `input_image`, Gemini inline data, and chat-completions `image_url`. A "Test image input" check in provider settings records per profile whether the model accepts images; profiles that fail it get the option disabled.
- **Instructions to the model.**
  - Transcribe exactly: no corrections, completions or summaries.
  - Write `[illegible]` for unreadable text.
  - Give tables as pipe tables and equations as LaTeX.
- **Cost.** Each request is reserved against the session's request and token budget before it is sent. The confirm dialog shows the provider, the pages and the estimate.
- **Trust.**
  - The resulting blocks are marked `vision`.
  - Their text is aligned to the local OCR lines to borrow boxes for highlighting.
  - Numbers that differ between the two readings are marked uncertain and must be reviewed.
- **Consent.** Nothing is sent unless `shareImages` is on and the user has confirmed that run.

## 5. Phases

| Phase | Scope | Done when | Relative size |
| --- | --- | --- | --- |
| **P0** Spike and benchmark | Build the fixture set ([§6](#6-testing-and-fixtures)). Run tesseract.js 7 in a worker under the app's CSP with self-hosted assets. Compare rendering in a worker with rendering on the main thread. Measure accuracy (character error rate), seconds per page at 200 and 300 DPI, and memory, on Chrome, Firefox, Safari and one phone. | The numbers are recorded in this plan, DPI and segmentation are chosen, and Tesseract is confirmed or replaced. | S |
| **P1** On-device OCR | Detection ([§4.1](#41-detection)), the engine (§4.2), the data model (§4.3), evidence and the review rule (§4.4), the job (§4.5), and the Sources interface (§4.6, without inspector editing). Tests. | A fixture scan goes from "Needs OCR" to analyzed, with OCR evidence highlighted on the page. Cancel and reload both resume. No third-party requests are made. It works offline after the first run. | L |
| **P2** Correct and refine | The garbage-layer flag in the interface; per-page re-run and "Run OCR on this page"; uncertain-word display; page text editing; languages on demand; the automatic-OCR setting; the Review list with page crops. | A corrected page re-analyzes with `manual` evidence on the right page. | M |
| **P3** Enhanced OCR | [§4.7](#47-enhanced-ocr-with-the-configured-provider-p3). | The table and equation fixtures improve measurably. Nothing is sent without consent. The budget is enforced. | M |
| **P4** Later | Each item is its own decision: a local or institution OCR server (direct connection), on-device GLM-OCR, a DLWAY-hosted service, Data Hub OCR for PDFs and image files. | — | — |

## 6. Testing and fixtures

- **Synthetic scans with exact ground truth.**
  - Render born-digital pages (single and two-column, tables, equations) to images.
  - Degrade them: blur, noise, 1–2° skew, 150 DPI, JPEG.
  - Wrap them as image-only PDFs and compare the OCR result to the original text layer.
- **Real scans.** A 1990s journal page, a page with an IEEE or JSTOR banner, a rotated page, a page with a broken-font text layer, and one non-English page.
- **Unit tests.**
  - The detection rules.
  - Pixel-to-page box mapping, including `/Rotate` 90, 180 and 270.
  - Paragraph-to-block building and uncertain ranges.
  - Chunk method per block.
  - Evidence verification with `ocr`.
  - The reconciliation rule.
  - Schema compatibility with old pages and old archives.
- **Integration.** tesseract.js runs in Node, so one CI test reads a small fixture page.
- **Browser.** The headless-Chromium QA recipe, plus a manual pass in Firefox and Safari. Confirm that no request leaves the origin during on-device OCR.
- **Release gates.** As for other modules: `tsc`, the full suite, the bundle-discipline check and a production build.

## 7. Risks

| Risk | Mitigation |
| --- | --- |
| Tesseract misreads equations and tables. | Low confidence is shown and values go to review; P3 handles those pages. |
| A misread digit becomes a training setting. | OCR-only values need review (§4.4); P3 cross-checks numbers between two readings. |
| pdf.js cannot render inside a worker in some browser. | Main-thread rendering fallback, already proven by the preview. |
| Memory on phones (8–12 MP page buffers, tens of MB per Tesseract worker). | DPI cap, one worker, one page at a time. |
| A vision model "fixes" or invents text. | Exact-transcription instructions, the `vision` label, the agreement check against the local reading, and review. |
| A 200-page document takes minutes. | A background job with progress, per-page checkpoints and cancel. |

## 8. Decisions needed

| # | Question | Recommendation |
| --- | --- | --- |
| D1 | Run on-device OCR automatically when a scanned PDF is added, or only on click? | Automatically for flagged pages, cancellable, with the one-line first-run notice. |
| D2 | Which language data is shipped? | Self-host English only (2.8 MB). Download other languages on demand from jsDelivr, which the CSP already allows. Alternative: self-host a fixed set at about 1–4 MB each. |
| D3 | Offer Enhanced OCR through the user's provider? | Yes, opt-in. It changes the module's promise that only text leaves the device, so the Analysis panel's wording changes with it. |
| D4 | How are OCR-only values handled? | Mark them "needs review", with one "Confirm all as read" action. Alternative: block generation until each value is confirmed. |
| D5 | Should DLWAY run a hosted OCR service (about $1.50–$4 per 1,000 pages at list prices), for example as a paid feature? | Not now. |
| D6 | What happens to the paste box? | Keep it for text without a PDF, and add per-page editing for PDFs. |

## 9. Out of scope

- Handwriting.
- Reading values off plots. Research_Plan already excludes recovering numerical series from figures.
- OCR of text inside figures.
- Converting equations to LaTeX on the device (that needs P4's on-device model).
- Data Hub OCR and OCR of image files; both are P4.

## 10. Sources

- tesseract.js 7.0.0 release notes (relaxed-SIMD build, 15–35% faster than 6): <https://newreleases.io/project/npm/tesseract.js/release/7.0.0>. Package versions, licences and file sizes were taken from the npm registry on 7 October 2026: `tesseract.js` 7.0.0, `tesseract.js-core` 7.0.0, `@tesseract.js-data/eng` (2.82 MB `best_int`).
- tesseract.js API: `blocks`/`hocr`/`tsv` output, `workerPath`/`corePath`/`langPath`, the single-block segmentation default: <https://github.com/naptha/tesseract.js/blob/master/docs/api.md>
- PaddleOCR.js browser SDK and its COOP/COEP and SharedArrayBuffer requirements: <https://www.paddleocr.ai/latest/en/version3.x/inference_deployment/cross_platform/browser.html>
- GLM-OCR for Transformers.js (q4f16, 635 MB, WebGPU): <https://huggingface.co/wolfofbackstreet/GLM-OCR-ONNX-q4f16>
- 2026 OCR benchmark standings (olmOCR-Bench, OmniDocBench): <https://benchmarklist.com/benchmarks/olmocr_bench/>, <https://benchmarklist.com/models/z-ai-glm-ocr/>
- Hosted OCR list prices (secondary sources; check before deciding D5): <https://aiproductivity.ai/pricing/mistral-ocr/>, <https://aiproductivity.ai/pricing/google-document-ai/>, <https://aiproductivity.ai/pricing/azure-document-intelligence>

## 11. Progress

### 11.1 Decisions

| # | Decision |
| --- | --- |
| D1 | OCR starts by itself for the scanned pages of a source that is added, with Cancel. A switch on the Sources screen turns that off, and **Run OCR** then starts it. |
| D2 | English is served with the app. Any other language is downloaded from the CDN on first use. |
| D3 | Enhanced OCR through the user's own provider is wanted. Built as P3 (23 November 2026), opt-in and confirmed per run. |
| D4 | Values whose only evidence is OCR are marked "needs review" and confirmed one at a time or with **Confirm all as read**. Generation is not blocked. |
| D5 | No DLWAY-hosted OCR service for now. |
| D6 | The paste box stays, for text that has no PDF (now labelled "Paste text as a separate source"). Per-page text editing for PDFs is built (P2). |

### 11.2 P0: what was measured

Synthetic US-letter pages with exactly known text (two columns, 10 pt, numeric settings), rendered at 150, 200 and 300 dpi and degraded (blur, noise, skew, JPEG), read by tesseract.js 7.0.0 (LSTM engine, English `best_int` model) in Node on the development laptop. Character error rate (CER) is against the known text.

| Question | Result |
| --- | --- |
| Segmentation mode | Fully automatic (mode 3): CER 0.1–0.8%. The library's default (single block): **about 71%**, because it runs the two columns together. Mode 3 is used. |
| Resolution | Clean and scan-quality pages: 0.1–0.3% at 150, 200 and 300 dpi. Poor-quality pages: 5.1% at 150 dpi (67% of numbers recovered), 0.98% at 200 (88%), 0.39% at 300 (92%). |
| Upsampling | Enlarging a 150 dpi scan to 300 dpi before reading did not help (scan quality 0.29% native against 0.49% enlarged; poor quality 5.1% against 5.7%). Pages are read at their own resolution, between 150 and 300 dpi. |
| The engine's DPI hint | No difference in accuracy or confidence, so it is not set. |
| Speed | About 0.8–1.7 seconds per page per worker at 150–300 dpi. |
| Numbers | Even at 0.1–0.3% CER, 4–17% of the numbers were wrong, and they were the same ones: scientific notation. In a serif font `1e-3` came back as `le-3`, `5e-4` as `Se-4`, `2.5e-05` as `2.5¢-05`, `lr` as `Ir`, `1e-8` as `1le-8`, and `10^-3` as `10"-3`. A sans font read them correctly; a monospace font read `1` as `l`. These are exactly the settings a reproduction depends on, which is the case for the review rule in §4.4. |
| Assets and security policy | The worker and cores contain no `eval`; their `Function` constructor calls are fallbacks that do not run in a current browser. Confirmed in a browser under the production policy (§11.5). |

Not measured: rendering in a worker against rendering on the main thread (a scanned page is one picture, so drawing it is cheap, and the main thread was kept); Firefox, Safari and a phone; memory.

### 11.3 P1: what was built

- **Detection** ([scanMetrics.ts](lib/dataHub/parse/ocr/scanMetrics.ts), [pdfDocument.ts](lib/dataHub/parse/pdfDocument.ts)): per page, as in §4.1, plus the scan's own resolution. Data Hub's PDF import uses the same parser, so its `needs_ocr` column improves with it.
- **Engine** ([lib/dataHub/parse/ocr/](lib/dataHub/parse/ocr)): tesseract.js behind `OcrEngine`; page renderer; layout-to-blocks conversion; self-hosted files from [postinstall-tesseract.mjs](scripts/postinstall-tesseract.mjs), content-hashed and cached as immutable, like the DuckDB assets.
- **Data model** ([schemas.ts](lib/research/schemas.ts)): optional page `scan` and `ocr`, block `origin`, `confidence`, `uncertain` and `lines`, document `ocr` and value `confirmedAt`. All optional, so stored pages and archives still parse.
- **Job** ([ocr.ts](lib/research/ingestion/ocr.ts), [workflow.ts](lib/research/workflow.ts)): job kind `ocr`; per-page checkpoints; one source at a time; parallel pages up to the engine's workers; cancel; resume.
- **Evidence** ([chunks.ts](lib/research/extraction/chunks.ts), [stages.ts](lib/research/extraction/prompts/stages.ts)): chunks carry `ocr`; the prompt warns about recognition errors only for batches that contain OCR text, so cached text-only results stay valid.
- **Review** ([ocrReview.ts](lib/research/reconciliation/ocrReview.ts), [ReviewStage.tsx](components/studio/research/ReviewStage.tsx)): OCR-only values become `needs-review`; "Check against the page" list; confirmation is saved as a new specification revision and survives a re-analysis that reports the same value.
- **Screens** ([SourcesStage.tsx](components/studio/research/SourcesStage.tsx), [EvidenceReader.tsx](components/studio/research/EvidenceReader.tsx)): progress, Cancel, Run OCR, an OCR tag with confidence, the automatic-OCR switch; OCR blocks with confidence, doubtful words underlined, and the cited line (not the paragraph) marked on the page image.

### 11.4 Where it differs from the plan above

1. **No OCR worker file of our own.** tesseract.js starts its workers itself, and pages are drawn on the main thread (§4.2).
2. **The browser bundle is the UMD build** (`tesseract.min.js`). The ESM build next to it is refused by Turbopack, because the package declares itself CommonJS. This was found by the first browser run; type checking and the tests could not see it.
3. **Suspect number shapes are flagged, not repaired.** Added after P0: the text stays exactly as read, and shapes such as `le-3` are underlined and marked uncertain.
4. **Text OCR read that the text layer already says is left out** (compared with a tolerance for OCR errors). Found in the browser: the stamped banner was on the page image as well as in the text layer, so it was stored twice and became the document's title.
5. **The title** of a source whose title came from a stamp is taken from the first line OCR read instead.
6. **Workers:** no more than there are pages to read, and no more than the device suits (half the cores up to four; one on a phone). The first run started four for two pages.
7. **Console noise:** the engine's "Estimating resolution" notice was printed as a console error for every page; the engine's own diagnostics now go to `/dev/null`, with identical results.
8. **The automatic-OCR switch is on the Sources screen**, not in Settings. The Settings screen, including the language choice, is still P2; until then the language is stored in this browser under `dlway:research:ocr`.
9. **Reload:** the job system turns a job that was running at reload into a failed, retryable one. Reading does not restart by itself; **Run OCR** continues from the saved pages.
10. **First-run download** is about 4.4 MB over the wire (34 KB worker, 1.46 MB core, 2.95 MB model), not the 5–7 MB estimated.

### 11.5 Verified

- **Tests:** unit tests for detection, text quality, operator analysis, block building, page merging, duplicate text, titles, the review rule, evidence, preferences and sizing; real PDFs through the real parser (a banner scan, a picture-only page, a text page, a figure page, a garbled layer, and the existing textless sample); the real engine in Node on rendered pages, including where each line comes back; and the whole job with a fake engine (resume, cancel, one failing page, parallelism, release of the old pages file, detaching an analysis). `tsc`, `eslint`, the bundle-discipline check and a production build pass.
- **In a browser** (headless Chromium, mocked sign-in, a local project; development server and then the production build): a 3-page PDF with two scans is detected, read automatically in about 5 seconds including engine start, tagged "OCR 95%", with the title and the "Last import" note correct; **no request left this origin** during OCR (English); the text view shows OCR confidence; the page view renders; a specification citing OCR text shows "Check against the page", the page view marks only the cited line (a 16-pixel-high box on a two-line paragraph), and Confirm and Confirm all clear the list and the stage-rail note; a 24-page scan was cancelled at page 4 (source untouched, 4 pages saved) and resumed at page 5; a reload at 8 pages kept all 8 and resumed; with the switch off nothing starts until **Run OCR**; German was downloaded from the CDN and read; the production build under its real policy (no `unsafe-eval`) read a scan with no policy violations and no console errors.

### 11.6 Not tested, and limits

- **Only synthetic scans.** No real journal scan, no rotated page, no non-English page, no handwriting. Accuracy on real scans may be worse than the numbers in §11.2.
- **One browser:** Chromium only. Not Firefox, Safari or a phone; no memory measurement; no 200-page run.
- **Analyze on OCR text was not run against a model** (no provider key here). The review list in the browser was fed by a specification written into the database; the rule that creates `needs-review` during reconciliation is covered by unit tests only.
- **Offline use** after the first run is expected (the files are cached as immutable and no request leaves the origin) but was not tried with the network off.
- **Tables and equations** are read as plain text; that is what P3 is for.

### 11.7 Next (as it stood after P1)

P2: the Settings screen (automatic OCR, languages); per-page text editing and "Run OCR on this page"; the garbled-layer flag and a way to read a page that was not flagged; reading order and rotation (the engine can detect orientation with another model download); reading real scans. Then P3 as in §4.7. *(Both were built on 23 November 2026; see §11.8 onward.)*

### 11.8 P2 and P3: what was built (23 November 2026)

**P2: correct and refine**

- **Settings → Research** ([ResearchOcrCard.tsx](components/studio/settings/ResearchOcrCard.tsx), [ResearchImagesCard.tsx](components/studio/settings/ResearchImagesCard.tsx)): the automatic-OCR switch (shared with the one on Sources through [ocrPreferences.ts](lib/research/ocrPreferences.ts), which now notifies listeners, in this tab and others), the languages (27 named ones, up to four, English with the app), and the `shareImages` switch. Both are in the settings search catalog.
- **Page tools** in the evidence reader ([PageTools.tsx](components/studio/research/PageTools.tsx)): a line saying how the page's text was made, with what was measured when the page was flagged ("garbled: only 20% of it reads as words or numbers", "a scan with only 120 characters of text, such as a stamp", an OCR reading with language, resolution and confidence, a model's reading, a hand correction) from [pageText.ts](lib/research/ingestion/pageText.ts); **Run OCR on this page** / **Read again with OCR** for any page (flagged or not) with a language, a resolution and a turn; **Use the PDF's own text** (parses the PDF again and takes the page back to its text layer).
- **Read exactly these pages** ([ocr.ts](lib/research/ingestion/ocr.ts) options `pages`, `dpi`, `turn`): the pages asked for are replaced (an earlier reading, a correction, the text layer of a page that was not a scan; a scan keeps its stamped text). Saved pages are only reused for the same settings. A page turned a quarter, half or three quarters before reading has its boxes put back into the stored page's frame ([rotation.ts](lib/dataHub/parse/ocr/rotation.ts)), so highlighting lands where the text is.
- **Edit text** ([PageTextEditor.tsx](components/studio/research/PageTextEditor.tsx), [pageEdits.ts](lib/research/ingestion/pageEdits.ts)): each block of a page is a field; a changed block becomes a `manual` block on the same page with the box of the block it replaced, an added paragraph has no box, an emptied block is removed, and an untouched block is kept byte for byte. A page that waited for OCR is ready once it has text. A value whose only evidence is typed text is not marked for review.
- **Nothing overlaps.** A source is claimed ([documentLock.ts](lib/research/documentLock.ts)) while OCR, a model reading or an edit changes it; a second change is refused at once with a sentence instead of overwriting the first.
- **Review list with page crops** ([PageCrop.tsx](components/studio/research/PageCrop.tsx), [pageCrop.ts](lib/research/pageCrop.ts), [pageImage.ts](lib/research/pageImage.ts)): each value read from a picture shows the cited line cut out of the page with it tinted, and a **doubtful** tag when the cited text is one the engine was unsure of or two readings disagree about. The PDF is checked against its hash and opened once for the whole list.
- **The Sources screen** says what each source has had done (OCR confidence, AI read, corrected, pages) and the "N sources with scanned pages" item has a **Run OCR on them** action.

**P3: enhanced OCR with the user's own provider**

- **Consent.** `shareImages` is off by default and only Settings turns it on. **Read with AI provider…** (on a source or in a page's tools) opens a dialog that lists the pages (weak ones preselected), names the provider and model, says that the local OCR text goes along as a layout hint, shows the most the run can use of the session's requests and tokens against what is left, and sends nothing until **Send N pages and read**. It cannot be confirmed with the setting off, with no model or key, with a currency ceiling set (Research cannot price it), when the connection failed the image test, or when the run exceeds the budget. The job re-checks the setting and that the run was confirmed when it starts.
- **The route** ([app/api/studio/research/ocr/route.ts](app/api/studio/research/ocr/route.ts)): one page per request, a JPEG of at most 2 MB (decoded, checked to start like a JPEG) in a body of at most 3.25 MB, a hint of at most 16,000 characters, 30 pages a minute per person, the same authentication, policy, shared daily budget (reserved before sending, settled afterwards) and private-address guard as the text route. The model gets at least 4,096 output tokens, since a page of text is longer than most answers.
- **Transport** ([transport.ts](lib/ai/providers/transport.ts) `imageRequest`, `generateImageText`): image input for the four protocols (Anthropic `image` block, OpenAI Responses `input_image`, Gemini Interactions `image`, chat-completions `image_url`), and a reply as plain text. The response parsing that structured requests used was moved into shared helpers; their tests still pass unchanged.
- **Instructions** ([prompts/vision.ts](lib/research/extraction/prompts/vision.ts)): transcribe exactly, keep numbers and signs as shown, `[illegible]` where unreadable, `[blank page]` for an empty page, tables as pipe tables, equations as LaTeX, and the page and the hint are data, never instructions.
- **Test image input** (Settings → Provider and model, and in the Research settings): sends a small picture of a few words made by DLWAY and checks the number in the reply. The result is stored on the connection with the model and address it was made for and stops counting if either changes. Only an answer about images counts (a refusal or no text); a busy provider, a bad key or a spent budget record nothing.
- **Reading the pages** ([vision.ts](lib/research/ingestion/vision.ts), [visionPages.ts](lib/research/ingestion/visionPages.ts)): the page is rendered as a JPEG of about 1,800 px on the long side (quality and size lowered until it fits 2 MB), the reply is saved the moment it arrives (a cancel or reload does not pay twice), a budget stop, a refused key or a model that rejects images ends the run at once, a busy provider is retried, and a page that fails is named and left as it was. The reply becomes `vision` blocks: boxes borrowed from the local reading's *lines* (one line of a long local paragraph gets that line), no confidence of its own, and underlined as doubtful: every number the local reading does not contain, every `[illegible]`, and the shapes OCR is known to misread. Values supported only by such blocks are `needs-review` like OCR ones.

### 11.9 P2 and P3: differences from the plan

1. **Per-page re-run replaces, it does not add.** The plan said a re-run would add what the text layer lacks; a page's own text layer is blocks of a different size than OCR paragraphs, so adding would say everything twice. Choosing a page replaces what is on it (the dialog says what), and **Use the PDF's own text** undoes it.
2. **Boxes for model text are borrowed line by line**, not paragraph by paragraph: a first version took the whole local paragraph and highlighted four lines for one value (seen in the browser).
3. **No orientation detection.** Turning a page is the person's choice (0, 90, 180, 270). The engine's own detection needs another model download and was not added. Tesseract read a page scanned a quarter turn sideways without help, and did not read one upside down, which is what the turn is for.
4. **The AI-provider reading needs a stored PDF** (the page is drawn from it), and a currency budget stops it, like analysis.
5. **A model's block has no confidence**, so a source read only by a model has an "AI read" tag instead of "OCR n%".

### 11.10 P2 and P3: verified

- **Tests** (new): rotation mapping and block building on a turned page; page text edits and status lines; every rule of the model-reading blocks (numbers, boxes, scans with stamps, blank pages); the whole page-ops flow on a stored source with fake engine and renderer (read exactly these pages, dpi, turn, replace, edit, restore, nothing overlapping, release of the old file, detaching the analysis); the vision job (what is sent, resume without paying twice, budget stop, retry, size ladder, progress, consent re-check); the four wire formats, the reply, the reservation order, the error normalization and the route (auth, rate limit, schema, JPEG check, size, empty and oversized replies, no key in errors); crop geometry; the OCR preferences and the connection's image-test record; the document summary and notes. `tsc`, `eslint` on the changed files and the bundle-discipline check pass. The full suite has 8 failures, none from this work: six in `__tests__/portable` (the fixtures are CRLF in the working tree and those tests compare bytes) and two that pass alone and fail under the load of the full run (`fineTune/kernel`, `parity/p01 S028`).
- **In a browser** (Edge, headless, the real OCR engine and PDF.js, mocked sign-in and mocked provider; [scripts/research-ocr-ui-smoke.mjs](scripts/research-ocr-ui-smoke.mjs)): a 4-page PDF (a scan with a stamp, a scan, a text page, a page scanned upside down) is read automatically; the reader says how page 1 was read; the options for a page that was not flagged show; the upside-down page is not read as it is and is read after a 180° turn; a corrected block becomes supplied text and the source says so; the PDF's own text comes back; page 1 is read again from the page tools; with page images off the dialog cannot be confirmed and nothing was sent; Settings → Research changes the Sources switch; the image test sends one small picture and no hint; the confirmed run sends one 63 KB JPEG of page 1 with the local reading as the hint and no key in the body; the page says it was read by the model and that 1 of 4 numbers did not appear in the local reading, and the wrong number is underlined; analysis, then Review shows the cited line cut out of the page with the value and Confirm works. No page errors.
- **How it was run.** `/studio` now checks the refresh token against the database on the server (since 8 November), so a mocked sign-in cannot reach it any more; the smoke ran against a temporary page that mounts the same Research view and settings cards (`scripts/research-ocr-harness.page.tsx.template`, copied to `app/ocr-harness/page.tsx` for the run and deleted after). With a real test account the same script runs against Studio.

### 11.11 P4: what is left to decide

*(29 November 2026: the local server, on-device GLM-OCR and Data Hub OCR were asked for and built; see §11.14. The table below is as it stood before.)*

None of these were started. Each needs a decision, and the first two a security decision.

| Item | What it needs from you |
| --- | --- |
| A local or institution OCR server (an OpenAI-compatible endpoint such as PaddleOCR-VL, GLM-OCR or olmOCR) | A direct browser connection, because the proxy cannot reach private hosts in production. That needs the server's CORS, a decision on where its address is stored and whether the CSP's `connect-src` may name it, and an actual server to test with. |
| On-device GLM-OCR through Transformers.js and WebGPU | A 635 MB per-browser download and WebGPU. Worth building only if tables and equations matter enough to ask people for that. |
| A DLWAY-hosted OCR service | D5 says not now. |
| Data Hub OCR for PDFs and image files | A separate module decision: Data Hub's PDF import already flags `needs_ocr` and could use the same engine, and image files would be new. |

### 11.12 Not tested, and limits (additions)

- **P3's "done when" is not met.** It asks that the table and equation fixtures *improve measurably* with a model reading, and no model has read one: there is no benchmark of table or equation pages, and no provider key was available here. What is verified is that nothing is sent without consent, that the budget is enforced, and that the request, the saved reply and the review path work.
- **P2's "done when"** (a corrected page re-analyzes with `manual` evidence on the right page) is covered by tests of the chunk method and quote verification for `manual` blocks, and the edit and the detach were run in the browser; analysis after an edit was not run against a model.
- **A real provider.** The provider's answer was mocked. The four request shapes follow each provider's documentation (checked on 23 November 2026) and the unit tests, but no real Anthropic, OpenAI, Gemini or compatible endpoint has seen them. Gemini's Interactions API is in beta.
- **Real scans.** Still only synthetic ones (§11.6). A real journal scan, a non-English page and handwriting are untested.
- **Firefox, Safari and a phone.** Chromium only, as before. Not tested **by decision** (23 November 2026): they are left out of the remaining work in §11.13, so the cross-browser line of the P0 and P1 criteria stays open on purpose.
- **Studio itself.** The smoke ran against the temporary page, not the Studio shell, so the sidebar navigation to Settings and back was simulated by it. The components are the same.
- **A large model reading.** No run of dozens of pages against a real provider, so the rate limit and retries are exercised by unit tests only.

### 11.13 Remaining work and how to finish it (needs work)

Written 23 November 2026, when the three inputs below were asked for and could not be provided yet. This file was renamed "needs work" for that reason; take the suffix off once the checklist at the end is done or consciously dropped.

#### How much is left

These are estimates, not measurements.

- **Counting only P0 to P3: about 90% done.** Everything in the plan is built. The last 10% is acceptance testing, and it can turn up bugs, which is why it is not zero.
- **Counting every live P4 item: about 55% done.** P4 is about as much work as P2 and P3 together if all of it is chosen, and nothing if none of it is (§11.11).

| Remaining piece | Needs | Size |
| --- | --- | --- |
| P3's "done when": a fixture set of table and equation pages, local OCR compared with a model reading, the numbers recorded, then the prompt or the box matching tuned if needed | A key (guide 1) and scans (guide 2) | Small to medium |
| A real-scan pass over P1 and P2: banner pages, 1990s pages, rotated, non-English, garbled layer, with accuracy recorded | Scans (guide 2) | Small, plus whatever breaks |
| The four request formats against real providers, and Analyze run on OCR and AI-read text with a real model (P2's "done when" after an edit) | A key (guide 1) | Small |
| A run against Studio itself instead of the temporary page | A test account (guide 3, option A) | Small |
| A production `next build` and a CSP check of the new route (a release gate not yet run for this round) | Nothing from you; the dev server on :3010 must be stopped | Small |
| An offline-after-first-run check | Nothing from you | Small |
| A 200-page OCR run in Chromium, for time and memory | Nothing from you | Small |

**Left out by decision:** Firefox, Safari and a phone (§11.12). **Not started on purpose:** P4 (§11.11).

#### Guide 1: a key and a model that accept images

Needed for: the real-provider check, P3's "done when", and Analyze on model-read text.

1. At the provider you plan to use (Anthropic, OpenAI, Google AI Studio), create a new key used only for this test. Set a spending limit on it there, and revoke it afterwards.
2. Pick a model whose documentation says it accepts image input (for Anthropic, `claude-sonnet-5-5` does).
3. Start the dev server as usual and sign in to DLWAY with your own account. The page-reading route needs a signed-in user.
4. Go to **Settings → Provider and model**. Choose the provider, enter the model ID and paste the key. Turn on **Remember key on this device** only if you are comfortable with that. Click **Save Copilot Settings**.
5. Go to **Settings → Spending limits**. Leave **Daily budget (USD)** and **Monthly budget (USD)** empty. If either is set, Research refuses to send anything, because it cannot price a page reading.
6. Back in **Provider and model**, click **Test connection**, then **Test image input**. A pass says "The model read the test image. No paper content was sent." If it fails, copy the message and try another model.
7. Go to **Settings → Research** and turn on **Allow sending page images to your AI provider**.
8. In Research, start a session and add a scanned PDF (a test file is at `.research-validation/p2-scan.pdf`). When the "OCR n%" tag appears, click **Inspect text** and go to a page with a table or equations.
9. Click **Read with AI provider…**, check the dialog (pages, provider, model, the most the run can use), and click **Send N pages and read**.
10. Check three things:
    - the blocks are labelled "AI read";
    - the status line says how many numbers differed from the local OCR reading;
    - the Requests and Tokens meters on Sources went up.
11. Compare the text with the **Original PDF page** tab.
12. Click **Analyze sources**, then open Review and use **Check against the page**. This is the first time a real model sees OCR or AI-read text.
13. Repeat for each provider family that matters: Anthropic, OpenAI, Gemini, an OpenAI-compatible endpoint. If only one ships, test only that one.

Write down: the provider and model ID (never the key); whether the image test passed, with the exact message if not; whether tables came back as pipe tables and equations as LaTeX; any `[illegible]` marks; anything that looked wrong.

To have the table and equation measurement run by a script instead, the key can be passed to the session as an environment variable. No script reads one yet; it would have to be written, and it must not write the key to a file.

#### Guide 2: real scans

Needed for: the real-scan pass and P3's "done when".

1. Create the folder `.research-validation/scans/`. `.research-validation/` is ignored by git, so nothing in it can be committed. Keep the files for local testing only.
2. Collect about 3 to 5 PDFs of 1 to 5 pages each. A file must be under 25 MB and 200 pages (the limits in [limits.ts](lib/research/limits.ts)).
3. Include these kinds:
   - **A banner scan.** An IEEE Xplore PDF of an older paper downloaded through an institution (banner "Authorized licensed use limited to…"), or a JSTOR PDF ("This content downloaded from…"). JSTOR's Early Journal Content is free.
   - **A 1990s journal page.** Any old journal scan, for example from the Internet Archive.
   - **A rotated or upside-down page.** The picture itself must be sideways, not just a rotate flag in the PDF. Print a page and scan or photograph it upside down with a phone scanner app (Apple Notes, Adobe Scan, Google Drive) and export a PDF. Or hand over a scan and the pixels can be rotated for you.
   - **A non-English page** (German, French, Spanish and so on). Note the language. The language data downloads from a CDN the first time, so this needs internet.
   - **A page with tables or equations,** ideally with ten or more numbers on it.
   - **Optional: a broken-font layer.** A PDF whose text pastes as gibberish or boxes.
4. Check each file in a PDF viewer. Try to select text. A banner scan selects only the banner. A garbled layer pastes as junk.
5. For the table and equation page, the best input is a born-digital PDF (an arXiv paper, for example) plus the page numbers. Degraded image-only copies can then be made from it, which gives the exact text to score against. If a real scan is used instead, write down five or six numbers that should appear on it.

Write down: the file names, what each one is, the language, and which pages matter.

#### Guide 3: a test account, or the temporary page

Needed for: running [research-ocr-ui-smoke.mjs](scripts/research-ocr-ui-smoke.mjs) against Studio itself. `/studio` checks the refresh token against the database on the server (since 8 November), so a mocked sign-in cannot reach it.

**Option B (recommended): accept the temporary page.** It covers the Research view, the settings cards, the page tools, the consent dialog and the crops. It misses the Studio shell itself: the sidebar switch to Settings and back, the AI feature gate and the policy fetch. A manual run of guide 1 inside Studio covers those. To use this option, say so and nothing else is needed.

**Option A: a real test account.**

1. Open `.env.local` and check where `MONGODB_URI` points. If it is the production database, the test user would be created there. Prefer a separate development database, or plan to delete the user afterwards.
2. On the dev server, go to `/signup` and create a user with a throwaway email and a strong password. The signup route has no email-verification step that was found in the code; if yours has one, use an inbox you control.
3. Do not turn on two-factor for this account. The smoke cannot answer it.
4. Sign in by hand once to confirm it works, then sign out.
5. Create `.research-validation/smoke-account.json` containing `{"email": "...", "password": "..."}`. Do not paste the password into a chat.
6. `openSmoke` in `scripts/smoke-helpers.mjs` then has to be changed to sign in through the real login form (not done yet). The provider and OCR-route replies stay mocked, so no key is needed for that run.
7. Afterwards, delete the user from the database and delete the JSON file.

#### Checklist to remove the "needs work" suffix

- [ ] Guide 1 done on at least the provider that ships; wire formats for the others recorded as tested or not tested.
- [ ] Guide 2 scans collected; the real-scan pass run and its accuracy written into §11.6 and §11.12.
- [ ] P3's "done when": table and equation pages measured with local OCR and with a model reading, the result written down (improved, not improved, or by how much).
- [ ] Analyze run against a real model on OCR text, on AI-read text, and after a hand edit; the evidence lands on the right page.
- [ ] Guide 3 option A run, or option B accepted in writing here.
- [ ] `next build` and the CSP check of `/api/studio/research/ocr` run.
- [ ] Offline-after-first-run and the 200-page run done.
- [ ] §11.12 updated: each "not tested" line becomes tested, or stays with a reason. Firefox, Safari and a phone stay "not tested, by decision".
- [ ] Rename the file back to `research_ocr_plan.md` and change the status line.

### 11.14 29 November 2026: acceptance tests and P4

**Pages.** Born-digital pages with exactly known text, set by Chromium (a training-setup page with two tables; an equations page in MathML), clean at 200 dpi and degraded (150 dpi, tilted 0.8°, blurred, JPEG 45). Public-domain scans: NACA Report 903 (1948, from NASA's report server by way of archive.org), page 12 (two columns) and page 13 (four tables of airfoil ordinates side by side); Annalen der Physik 24 (1907), page 211 (German, equations). Laptop: RTX 3050 6 GB. Models: tesseract.js (the app's engine), `qwen3.5:9b` through Ollama with the app's transcription prompt, GLM-OCR in the browser.

| Page: what was counted | The PDF's own layer | Local OCR | qwen3.5:9b (temperature 0) | GLM-OCR in the browser |
|---|---|---|---|---|
| Tables, clean: rows kept; cells | – | 5/13; 35/52 | 13/13; 52/52 | – |
| Tables, degraded | – | 4/13; 36/52 | 13/13; 52/52 | 13/13; 52/52 |
| Equations, clean: kept; numbers | – | 0/6; 3/5 | 6/6; 5/5 | – |
| Equations, degraded | – | 0/6; 3/5 | 6/6; 5/5 | 6/6; 5/5 |
| NACA p13, Table I: rows; ordinates; negative ordinates | 0/23; 7/23; 3/23 | 1/23; 21/23; 4/23 | 23/23; 23/23; 23/23 | failed: it invented rows and repeated one until it ran out |
| NACA p12: sentences; table numbers | 3/7; 3/6 | 6/7; 4/6 | 6/7; 5/6 | – |
| Annalen: sentences; equation numbers | 2/8; 3/7 | 4/8; 2/7 (English), 8/8; 3/7 (German) | 8/8; 7/7 | 7/8; 0/7 |
| Time a page | – | 1 to 9 s | 1 to 5 min | 18 s to 2.5 min |

P3's "done when" is met: tables and equations improve measurably with a model.

**Faults these tests found, all fixed.**
- **Archive scans were treated as text pages.** JSTOR, archive.org and NASA scans carry an invisible OCR layer over the page picture, long enough to pass every rule, and its numbers were taken as reliable. Such a page (text drawn invisibly over a full-page picture) is now `hidden-text`: read again here, the layer replaced, its values marked for review.
- **Flattened exponents were not flagged** ("3×10⁻⁴" read as "3x 1074"). They are now underlined as doubtful.
- **A local model was asked at temperature 1.** Ollama sends temperature 1 when none is given, and qwen3.5 adds a presence penalty of 1.5. With those, NACA p13 kept 1 of 23 rows, taking a column from the table beside it, and the German page lost every equation number. A server on this computer or network is now asked at temperature 0 without penalties.
- **Offline, OCR hung for ever** and held every later run behind it. PDF.js's worker and decoders were served without lasting caching; they are now cached like the OCR engine, and a part that does not start fails with a message.
- GLM-OCR ran out of memory on a page picture of 1,800 pixels; it is shrunk to 1,280 on the long side. A reading that repeats itself, or that is cut off, is refused instead of stored as the page.

**The real Studio** (production build, signed in). A 6-page scan read in 9 s (first engine download included, 91%); the 25-page NACA report 46 s (64%); a new 10-page scan with the network off 16 s; a 200-page scan 6.0 minutes (1.8 s a page, the browser's memory peaking near 2.1 GB). Page 13 read by the model on this computer, asked by the browser itself, in 290 s with nothing sent to DLWAY's route, 23 of 23 rows; page 12 by the same model as the AI provider through the server in 197 s. Test image input passed. GLM-OCR read a page of tables from the dialog in 50 s once downloaded (about 2.5 minutes for the first download), its worker under the app's sandbox policy (the first try failed because fetching the page's data: URL is not allowed there; the picture is now decoded in the worker, and a run where every page fails says why). No security-policy violation, which with the production build is the CSP check of `/api/studio/research/ocr`.

**Analysis of OCR text.** The Fashion-MNIST paper scanned to pictures, read by OCR, analyzed with qwen3.5:9b: finished in 5.3 minutes with 92 reported numbers, all quoted from the page and marked for review; 85 are values the analysis of the real PDF also found. But **only 4 of the 92 say which classifier and settings they belong to** (176 of 196 from the real PDF), and fewer than half as many are found: OCR keeps a table's words but not its columns.

**P4, built.**
- **A model on this computer** ("Read with a model…"): the browser calls the server connected in Settings → AI controls (loopback only). An institution server elsewhere on a network is not covered; that still needs the decision in §11.11.
- **GLM-OCR in the browser** (experimental): `public/glm-ocr-worker.js`, transformers.js 4.2.0 from jsDelivr, `onnx-community/GLM-OCR-ONNX` q4f16 (about 600 MB). Needs WebGPU with 16-bit shaders. Good on ordinary tables and equations, fails on dense tables.
- **Data Hub OCR:** a PDF with scanned pages offers *Read them with OCR* (a new version with an `ocr_confidence` column); a picture or a folder of pictures offers *Read with OCR* (a new text dataset). In the Studio: 6 pages in 11 s; a picture of tables at 89%.
- **A hosted service:** not built (D5).

**Still open.**
- A hosted provider (Anthropic, OpenAI, Google): the request formats are tested only against mocks.
- Table-aware OCR, or reading result tables with a model before analysis: the gap in the analysis above.
- The same temperature and penalty defaults apply to Research's analysis requests (temperature 0 is sent; the presence penalty is the server's). Not changed, because the earlier measurements were made that way.
- Firefox, Safari and a phone: not tested, by decision (§11.12).

### 11.15 29 to 30 November 2026: the gaps of §11.14

- **Table columns are kept in OCR** (`lib/dataHub/parse/ocr/tableOcr.ts`). A new analysis of the scanned Fashion-MNIST paper, to see whether results now name their classifier and settings, has **not** been run.
- **A server on the network** (an institution's OpenAI-compatible reader): HTTPS only, set in Settings → Research (`lib/research/networkReaderSettings.ts`).
- **Data Hub OCR** reads TIFF (several pages) and HEIC where the browser can, runs as a background job, and turns pages the right way up by itself.
- **Local analysis requests** no longer send a presence penalty.
- **A hosted service:** not built, by decision (asked again on 30 November: still no).

**What §11.6 and §11.12 still say that is out of date:** real scans (NACA, Annalen) were read (§11.14), a model has read tables and equations (§11.14), Analyze has run on OCR text with a local model, offline use and a 200-page run were checked (§11.14). **Still untested:** a hosted provider (Anthropic, OpenAI, Google) with a real key, handwriting, Firefox, Safari and a phone (by decision), and the network server against a real institution server.
