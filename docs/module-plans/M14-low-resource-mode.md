# M14 — Low-resource and low-bandwidth mode

**Status:** Largely built (26 November 2026; see the last section). The rest of this document is the plan as written.

**Written:** 1 November 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M14 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026):
- "Resumable, chunked Kaggle/HF downloads; an offline wheel/conda cache on USB or LAN; CPU-only and low-VRAM presets; dataset subsampling."
- "Directly relevant to Pakistani students facing load-shedding and metered bandwidth."
- Competitors: none found ("Colab and Kaggle assume connectivity"). Priority P1, effort S–M, differentiation Medium, risk Low. Platform: "mostly Desktop; OPFS resumable downloads in Web".

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [Design](#3-design) · [Phases](#4-phases) · [Testing](#5-testing) · [Risks](#6-risks) · [Decisions](#7-decisions-needed) · [Out of scope](#8-out-of-scope) · [Effort](#9-effort) · [Demo and claims](#10-demo-and-claims) · [Relation to other modules](#11-relation-to-other-modules) · [Files](#12-file-map)

---

## 1. Summary

**The situation this module is for:**
- **A connection that drops**, and **a data bundle that runs out**: every megabyte is paid for, and night packages are cheaper.
- **Power that goes off for an hour or two, several times a day:** a laptop on battery, then a dead laptop.
- **A machine with an integrated GPU or a 4 GB one,** and 8 GB of RAM.
- **A lab where thirty students download the same 400 MB** of Python packages and the same dataset.

**What exists:**
- **Hugging Face imports** stream into browser storage without buffering. A **dropped connection restarts them from zero** (no Range resume), and an interrupted import is marked failed after a reload.
- **Kaggle imports** go through DLWAY's server route. That route has a **60-second limit** and a **150 MB cap**, and **the browser collects the whole zip in memory**. A larger dataset can't be imported, and a drop at 140 MB costs the whole 140 MB.
- **Offline Python** exists: a service worker keeps Pyodide and PyPI wheels on the device once someone asks ("Code step → Libraries"), with hash-locked runs (`public/dlway-python-cache-sw.js`). Its cache can't be exported or shared.
- **Datasets can be exported** as `.dlway` bundles (a zip with hashes), which can travel by USB today.
- **Checkpoints are written only to a project folder, by design** ("a run must not quietly fall back to browser storage", `CodeEditor.tsx:629-630`). A browser-only project (every Firefox and Safari user, and Chromium users who haven't picked a folder) **loses a whole training run to a power cut**.
- **No battery awareness. No sense of metered data,** apart from one check of `saveData`/2G in the Data Hub engine.
- **The fully offline Studio is already planned** as `trust_and_gpu_plan.md` W4 (one service worker for the whole site). This plan relies on it and doesn't re-plan it.

**The plan, in four parts:**
1. **Downloads that survive anything.** A download manager with chunked HTTP Range requests into partial files in browser storage, state kept in IndexedDB, and verification by hash or size at the end. Downloads resume after a dropped connection, a reload or a power cut. It adds pause and resume, "only when I say the connection is unmetered", a start time (off-peak), and a bandwidth cap. Kaggle moves onto it, which lifts the 150 MB cap, and **single files** of a Kaggle dataset can be downloaded instead of the whole zip.
2. **Training that survives a power cut.**
   - **Checkpoints in this browser,** as an explicit choice that is on by default for projects without a folder and shown in the Train dialog (D1).
   - **"Resume interrupted run"** after a reload.
   - **Battery awareness:** below 20 % and unplugged, checkpoint and pause, then continue when plugged in.
3. **Packs to share one download.** The offline Python cache, model files (encoders, in-browser LLMs from M12) and runtime libraries can be exported as a **pack file** with a hash per file, and imported on another machine with no download. Dataset bundles are surfaced in the same place. For the M3 runner and kernels, a generated **wheelhouse** script prepares a USB-ready folder of Python wheels.
4. **A Data saver mode and low-spec presets.**
   - **Data saver** is automatic when the browser reports Save-Data or 2G, and a manual switch otherwise. Large optional downloads wait and show their size first. Imports offer sample-first. A "data used this session" panel shows where the megabytes went.
   - **Train-dialog presets:** "Quick check" (one epoch on 10 % of rows), "Low memory" (small batch, memory budget 2 GB, CPU/WASM backend when the GPU driver is unreliable) and "Low power".

---

## 2. Where we are

| Area | Today | Evidence |
|---|---|---|
| Hugging Face import | Per file: `hfFetch` → `putBlob` stream into OPFS with byte progress. No Range, no partial file; a failure restarts the job. Live mode reads Parquet over HTTP on demand. | `lib/huggingface/importJob.ts:120-175` |
| Kaggle import | Browser `POST /api/studio/kaggle/datasets/download` → server fetches Kaggle's archive and streams it back with a size cap → the browser collects chunks into memory → `File` | `lib/kaggle/downloadDataset.ts:25-55`; `app/api/studio/kaggle/datasets/download/route.ts:10-13` (`maxDuration = 60`, `MAX_DOWNLOAD_BYTES = 150 MB`) |
| Jobs after a reload | A running job becomes `failed` ("Interrupted by reload", retryable for some kinds); pipelines are marked interrupted | `lib/jobs/persist.ts:54-75` |
| Pause | A `PauseGate` that work honours at safe points (Job Centre's Pause; tuning) | `lib/jobs/pauseGate.ts` |
| Offline Python | Service worker keeping Pyodide 0.26.4 files and PyPI index/wheels; strict hash-locked runs; registered on request | `public/dlway-python-cache-sw.js:1-25`; `lib/pipelines/code/pythonOffline.ts`; tests |
| Dataset bundles | `.dlway` zip: datasets, versions, recipes, profiles, blobs with hashes; ≤ about 4 GB (no Zip64) | `lib/dataHub/bundle/format.ts` |
| Runtime mirrors | `mirror-runtime-assets.mjs` copies pinned TF.js, WASM/WebGPU backends, Monaco, SQL.js, ONNX files; industry installs serve models from `NEXT_PUBLIC_STUDIO_MODEL_BASE` | `scripts/mirror-runtime-assets.mjs`; docs/studio-agent-industry.md |
| Checkpoints | Only to the project folder's `checkpoints/`; none without a folder. TF.js resume restores weights and epoch, not optimizer state. | `CodeEditor.tsx:629-640`; `lib/ml/modelArtifact.ts` (training-state comment) |
| Training queue | Runs one after another while the tab is open; not kept across a reload | `lib/studio/trainingQueue.ts:1-20` |
| Large sources | A source too large for training offers "a sample to pull" | `components/studio/builder/Suggestions.tsx` |
| Memory budget | Per-runtime budget the person can set; assumed for the browser | `components/studio/builder/memoryBudget.ts` |
| Network hints | `saveData` / `effectiveType` read once in the Data Hub engine | `lib/dataHub/engine/index.ts:25-26` |
| Battery | none | — |
| Offline Studio | planned: W4 (one `/sw.js`, cached Studio, "Make available offline"), not built | `trust_and_gpu_plan.md` W4 |

---

## 3. Design

### 3.1 The download manager

`lib/net/downloads/` is one manager used by every large download: Hugging Face imports, Kaggle imports, URL imports, model files (transformers.js encoders, M12's in-browser LLMs), runtime libraries (W4's "Make available offline") and pack imports.

| Concern | Design |
|---|---|
| Chunks | HTTP `Range` requests of 8 MB (16 MB on fast connections, measured), written to a **partial file** in OPFS (`downloads/<id>.part`) at its offset |
| State | IndexedDB record per download: URL (or a resolver for signed URLs), total size, `ETag`/`Last-Modified`, expected hash when known, bytes done, chunk list, status (`queued`, `downloading`, `paused`, `waiting-for-network`, `waiting-for-schedule`, `verifying`, `done`, `failed`) |
| Resume | After a drop: back off (1 s, 2 s, 4 s … 60 s), and go on at once when the browser fires `online`. After a reload or a power cut: the record is found and the download continues from its last complete chunk. If `ETag` changed, it restarts with a note ("the file changed on the server"). |
| Verify | SHA-256 over the partial file, streamed, when the source gives one (Hugging Face's LFS `oid`); otherwise the size, plus the archive's own checks (zip CRCs on extraction). Only then is the file committed as a content-addressed blob (`putBlob`) and the partial file removed. |
| Servers without Range | Detected from the first response (`Accept-Ranges`, `206`). Falls back to a single stream with the restart-on-failure behaviour of today, and the UI says "this source can't resume". |
| Controls | Pause, resume, cancel per download; **only when unmetered** (held while the person's "metered" flag is on); **start at** a time (off-peak bundles), while the tab is open; **bandwidth cap** (pacing chunk requests); a total "this session" counter |
| Jobs | Downloads are jobs (`lib/jobs`) with a new rule in `persist.ts`: a download job after a reload is `paused` and resumable, not `failed` |
| Storage | OPFS quota checked before starting (`navigator.storage.estimate`), with the size; partial files are counted in the Projects storage manager and removable |

**Kaggle on the manager:**
- **Phase 0 spike first.** The Kaggle API answers a dataset download with a redirect to a signed storage URL. The spike checks whether the browser can fetch that URL directly with `Range` (CORS from the storage host).
  - If it can, the server route only **resolves the signed URL**, a short call well inside 60 s, and the browser downloads directly.
  - If it can't, the route **proxies one range per request**: each request carries one 8 MB chunk, which stays inside the 60 s limit and the response cap.
- **Either way the 150 MB cap goes.** It becomes a confirmation step with the size and the storage estimate (D2).
- **Signed URLs expire:** a `403` re-resolves them.
- **Single files:** the Kaggle API can download one file of a dataset. The import dialog lists the files with sizes and lets the person pick (the "I only need `train.csv`, not the 2 GB of images" case).

**Hugging Face:** the CDN supports Range; LFS files carry a SHA-256 the API reports; each split file becomes a download. **URL imports** get the same.

### 3.2 Surviving a power cut while training

**Checkpoints in this browser (D1):**
- **Train dialog:** a setting "Save progress in this browser every epoch". It is on by default when the project has no folder, and shown with its size estimate. With a folder, checkpoints stay on disk as today.
- **Where:** the TF.js save goes to an OPFS checkpoint slot per run (`checkpoints/<runId>/latest`, with the previous kept until the new one is complete), through the worker's existing save path with a storage handler instead of a disk handle.
- **Long epochs** also checkpoint every 10 minutes at a batch boundary (the image loop's per-batch structure allows it; the `fit` path checkpoints at epoch ends only).
- **Visibility:** the storage manager lists checkpoint slots, and deleting a run deletes its slot. This reverses the "never quietly" rule by being **explicit**, not quiet.

**Resume interrupted run:**
- **Heartbeat:** a running training writes a heartbeat (run id, epoch, step, time) to IndexedDB each epoch.
- **On next open:** a run whose heartbeat stopped without a finish record is offered: "Training *fashion-cnn* stopped at epoch 7 of 20 (power or browser closed). **Resume from epoch 7** · Discard."
- **What resume does:** loads the checkpoint, the run's design snapshot, settings, seed and dataset version (M4's run context), and continues as a run with `resumedFrom`.
- **What it can't restore:** TF.js can't restore optimizer state (`modelArtifact.ts` already says so), so resume continues with fresh optimizer moments, and the run records it ("resumed at epoch 7 with a new optimizer state"). M4's Verify treats a resumed run as "not expected identical".
- **The training queue** is kept across reloads too: queued entries are written to IndexedDB, so a power cut doesn't lose the evening's queue.

**Battery (Chromium, `navigator.getBattery`; hidden elsewhere, D4):**
- **Trigger:** unplugged and below 20 % (adjustable).
- **Action:** checkpoint now, then pause at the next batch boundary through the run's pause gate, with a notice: "Paused to save your work: battery 19 %. Plug in to continue, or continue anyway."
- **Plugged in again:** continues automatically.
- **The same rule pauses** large downloads and tuning searches.

**Kernel and Desktop runs:** Research's native runtime already checkpoints and resumes segments. M7 adds restart-on-failure, and M3's runner resumes with `--resume`. M14 adds nothing there beyond the heartbeat/resume offer for Research's native segments when the browser comes back.

### 3.3 Packs: one download, many machines

A **pack** is a zip with `pack.json`: format, version, kind, and one entry per file with its URL-key, size and SHA-256. Writer and reader follow the `.dlway` bundle and Research archive rules (classic zip, safe paths, sizes checked before extraction, every hash verified on import).

| Pack | Contents | Import puts it |
|---|---|---|
| **Python** | the offline Python cache: Pyodide files for the pinned version + kept PyPI index pages and wheels | into the Python cache service worker's Cache Storage (`dlway-python-v1`), so the next run needs no download. Hash-locked runs keep working: the lock compares the same hashes. |
| **Models** | transformers.js encoder files, M12's WebLLM weights, M11's ONNX Runtime engines (WASM, WebGPU) | into the caches each library reads (or the W4 site cache once it exists) |
| **Runtime** | W3/W4's mirrored libraries (TF.js backends, DuckDB, Monaco, ...) | into W4's cache, after W4 |
| **Datasets** | the existing `.dlway` bundle, surfaced here | through the existing bundle import |

**Where:** Settings → **Offline & data** → *Packs*: export what this browser has (sizes shown), import a pack file, and see what each pack covers.

**Classroom flow:** one student, or the lab machine, downloads once, exports the packs, copies them to a USB stick or a shared folder, and the others import. On a LAN, the same pack files can be served by any static file server the lab already has. The import accepts a URL as well as a file, with no DLWAY server involved.

**Wheelhouse for native runs** (Desktop / kernel / M3 runner):
- **Generated script:** `make_wheelhouse.py`, which runs `pip download -r requirements.lock.txt -d wheelhouse/ --platform <target> --python-version <x.y> --only-binary=:all:`.
- **Install line:** `pip install --no-index --find-links wheelhouse -r requirements.lock.txt`.
- **Where offered:** from the Export panel (M6) and the M3 project folder.
- **Targets:** the CPU build of torch by default, the CUDA build when asked (named in the README: the CUDA wheels are large).
- **Desktop:** its environment installer can install from the folder **(Desktop, unverified)**.

### 3.4 Data saver and low-spec presets

**Data saver** (Settings → Offline & data; automatic when `navigator.connection.saveData` or `effectiveType ∈ {slow-2g, 2g}`, D3):
- **Large optional downloads wait:** Pyodide packages, TF.js WebGPU backend, encoder models, in-browser LLMs, ONNX Runtime engines. Each asks once, with its size, before downloading.
- **Imports open sample-first:**
  - Hugging Face: the first rows through the datasets viewer, or the first Parquet file only;
  - Kaggle: file list with sizes, the smallest useful file preselected;
  - URL: a size check first.
- **Live attach:** Hugging Face "live" mode shows its estimated transfer for a profile vs a full import.
- **Session meter:** a "data used this session" panel, by feature (datasets, libraries, models, AI), from the download manager and the network guard's counters (M12's request log extended with byte counts). Optional: a price per GB (D6) turns it into an estimated cost.

**Train-dialog presets:**

| Preset | Sets |
|---|---|
| **Quick check** | 1 epoch on a 10 % stratified sample (the existing sampling path), no checkpoints. Answers "does this run at all?" before spending an hour. |
| **Low memory** | batch 16, memory budget 2 GB (`memoryBudget.ts`), M1/M2-style memory fixes suggested, backend choice shown (WebGL / WebGPU / **WASM** / CPU) with "use WASM if your GPU driver crashes the tab" |
| **Low power** | checkpoints every epoch, battery pause on, early stopping on (patience 3) |

The presets are just settings: visible, editable, and recorded in the run (M4).

**Low-spec facts shown where they matter:**
- The Train dialog shows the device the run will use (integrated/dedicated GPU, from `use-gpu-adapter.ts`).
- The Data Hub suggests a sample when a table is larger than the browser's comfortable limit (the existing 1 M-row registry limit, `LEGACY_INLINE_MAX_ROWS`).

### 3.5 Desktop

The Desktop gets the same packs (a pack is just files), the wheelhouse, and M3/M7's resumable runner. Its own download handling for Kaggle/HF is the Desktop's backlog item (E6 Desktop: not started) **(Desktop, unverified)**, and can adopt §3.1's chunk/verify/resume rules.

---

## 4. Phases

Estimates are for one person. The two-person schedule is in §9.

### Phase 0 — Spikes (≈ 3 days)

1. Kaggle: signed URL with Range from the browser (CORS?), expiry behaviour, single-file download endpoint.
2. Hugging Face: LFS SHA-256 availability for Parquet files of the datasets in M9's registry.
3. OPFS: partial-file writes at offsets (`createSyncAccessHandle` in a worker; `createWritable` with `seek`) in Chromium, Firefox and Safari.

### Phase 1 — Download manager (≈ 1.5 weeks)

Manager, IndexedDB state, chunking, resume on `online`, reload and power cut, verification, Range fallback, controls (pause, metered hold, schedule, cap), jobs rule in `persist.ts`, storage accounting. Hugging Face and URL imports moved onto it. Kaggle direct or proxied ranges, cap removed, single-file picker.

*Done when:* a 1 GB Hugging Face import and a 600 MB Kaggle import, each interrupted three times (network off, reload, browser process killed), finish with verified hashes and no byte downloaded twice beyond the interrupted chunk.

### Phase 2 — Power resilience (≈ 1 week)

OPFS checkpoints (explicit setting, slots, rotation, 10-minute mid-epoch for the image loop), heartbeat, "Resume interrupted run", persisted training queue, battery pause and continue.

*Done when:* killing the browser at epoch 7 of a browser-only project, reopening and choosing Resume continues from epoch 7, with the run recording the resume.

### Phase 3 — Packs (≈ 1 week)

Pack format, export/import for Python, models and datasets (runtime packs after W4); URL import; wheelhouse script in M6's export and M3's folder.

*Done when:* a Python pack exported on one machine and imported on another, offline, lets a Python code step with pandas and scikit-learn run with no network, under a hash lock.

### Phase 4 — Data saver and presets (≈ 4 days)

Automatic and manual Data saver; deferred optional downloads with sizes; sample-first imports; data-used panel (and optional price); Train-dialog presets; device line.

### Phase 5 — Field test and docs (≈ 3 days)

Run the §5 field checklist on the reference laptop with throttled and dropping networks, power cuts and an integrated-GPU profile. Write the Docs page "Working with slow internet and power cuts" and the classroom pack guide.

---

## 5. Testing

| Level | What | Where |
|---|---|---|
| Download manager | chunk scheduling; resume from state after simulated reload; `ETag` change restarts; hash verify; no-Range fallback; metered hold; schedule; bandwidth pacing; quota refusal | `__tests__/net/downloads.test.ts` (mock server with Range, drops and changes) |
| Kaggle route | range proxy within limits; signed-URL resolve; single-file download; cap removed but quota confirmed | `__tests__/kaggle/download.test.ts` |
| Jobs | a download job after reload is `paused` and resumes | `__tests__/jobs/*` extension |
| Checkpoints | OPFS slot write/rotate/delete; resume continues epochs and records the fresh optimizer state; heartbeat detection; queue persists | `__tests__/builder/resume.test.ts` (Node TF.js) |
| Battery | pause and continue on simulated battery events; hidden where the API is absent | `__tests__/builder/battery.test.ts` |
| Packs | format; export/import round trip; tampered file refused; Python cache populated and hash lock satisfied | `__tests__/net/packs.test.ts`; `pythonServiceWorker.test.ts` extension |
| Field checklist | DevTools "Slow 3G" and offline toggling during imports; killing the browser mid-download and mid-training; a laptop on battery; integrated-GPU-only profile; Firefox and Safari for OPFS partial writes | `docs/low-resource-qa-<date>.md` |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Kaggle's storage URLs refuse cross-origin Range | Medium | Low | Proxied ranges fall back within Vercel's limits (Phase 0 decides). |
| OPFS offset writes differ by browser | Medium | Medium | Worker with `createSyncAccessHandle` where available; `createWritable` + `seek` elsewhere; Phase 0 checks. |
| Browser checkpoints fill storage | Medium | Medium | One slot per run (plus one in flight); counted and removable; size shown before training. |
| Resume misleads about exactness (fresh optimizer state) | Medium | Low | Recorded and shown; M4 expects "not identical". |
| Battery API missing outside Chromium | Certain | Low | Feature hidden; checkpoints still protect the run. |
| Packs carry tampered files | Low | High | Every file hashed; import verifies; Python hash locks still apply at run time. |
| Scope overlaps W4 (offline Studio) | Medium | Low | M14 consumes W4; runtime packs wait for it. |

---

## 7. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Checkpoints in browser storage for projects without a folder | **Yes, explicit and on by default for folder-less projects**, shown in the Train dialog with size; one slot per run. **Decided 1 Nov 2026: as recommended.** |
| D2 | Kaggle 150 MB cap | **Remove it**; replace with a size and storage confirmation; direct ranged download if the spike allows, proxied ranges otherwise. **Decided 1 Nov 2026: as recommended.** |
| D3 | Data saver activation | **Automatic on Save-Data / 2G; a manual switch for everyone else** (desktop browsers rarely report metered connections). **Decided 1 Nov 2026: as recommended.** |
| D4 | Battery pause | **On by default at 20 % when unplugged** (Chromium); adjustable; hidden where unsupported. **Decided 1 Nov 2026: as recommended.** |
| D5 | Pack format | **Zip + `pack.json` with SHA-256 per file**, following the `.dlway` bundle conventions; every hash verified on import. **Decided 1 Nov 2026: as recommended.** |
| D6 | Data-cost estimate | **Optional price per GB, off by default.** **Decided 1 Nov 2026: as recommended.** |
| D7 | Off-peak start time for downloads | **Yes** (while the tab is open; stated). **Decided 1 Nov 2026: as recommended.** |
| D8 | Offline Studio itself | **Not re-planned: trust plan W4.** Runtime packs wait for it. **Decided 1 Nov 2026: as recommended.** |

---

## 8. Out of scope

- The offline-capable Studio itself (W4) and its network test (W5).
- Peer-to-peer transfer between browsers (WebRTC) and LAN discovery. Packs travel as files or from a static URL.
- Conda environments. The wheelhouse covers pip; conda packs are a Desktop concern.
- Urdu or other localisation of the interface (a separate, worthwhile project for this audience).
- Downloading on a schedule while the browser is closed (needs the Desktop or a service-worker background fetch; the latter is Chromium-only and limited).

---

## 9. Effort

| Phase | One person |
|---|---|
| 0 Spikes | 3 days |
| 1 Download manager | 1.5 weeks |
| 2 Power resilience | 1 week |
| 3 Packs | 1 week |
| 4 Data saver and presets | 4 days |
| 5 Field test and docs | 3 days |
| **Total** | **≈ 5 weeks; about 2.5–3 weeks with two people** |

This is larger than the report's "S–M", for two reasons found in §2: the Kaggle route's 150 MB/60 s limits mean the import path must change, not just gain resume; and browser-only projects have no checkpoints at all. Phases 1 and 2 (about 2.5 weeks for one person) carry the module's story: a download and a training run that survive a power cut.

---

## 10. Demo and claims

**Demo:**
1. Import a 600 MB Kaggle dataset (impossible today: 150 MB cap). At 40 %, turn Wi-Fi off. The download shows "waiting for network". Turn it on, and it continues from 40 %.
2. At 70 %, close the browser. Reopen: the download is paused at 70 %. Resume, and it finishes with "verified".
3. Start training in Firefox (no folder). At epoch 5, kill the browser (the power cut). Reopen: "Training stopped at epoch 5 — Resume". It continues from epoch 5.
4. On battery: at 19 % the run pauses itself with a checkpoint; plug in, and it continues.
5. Export the Python pack, import it on a second laptop with the network off, and a pandas code step runs.

**Safe claims:**
- "DLWAY's imports resume after a dropped connection, a reload or a power cut, verify what they downloaded, and can wait for an unmetered connection or a cheaper time."
- "Training in the browser survives a power cut: progress is saved every epoch and resumes when you come back."
- "One person's downloads (Python packages, models, datasets) can be shared with a whole lab as files, checked file by file."

**Not to claim:** "works fully offline" (W4) or "exact resume" (fresh optimizer state).

---

## 11. Relation to other modules

- **M3:** wheelhouse in the project folder; the runner's resume.
- **M4:** resumed runs are recorded; Verify expectations follow.
- **M7:** kernel restarts and OOM recovery complement power resilience.
- **M9:** registry datasets download through the manager, verified against their recorded hashes.
- **M11:** ONNX Runtime engines and offline-installable pages; model packs.
- **M12:** in-browser LLM weights through the manager and model packs; the request log extended with bytes.
- **Trust plan W3/W4/W5:** mirrored libraries, the offline Studio and the network test, which this module consumes.

---

## 12. File map

New:

```
lib/net/downloads/{manager,state,chunks,verify,controls}.ts
lib/net/downloads/sources/{huggingface,kaggle,url,model}.ts
lib/net/packs/{format,exportPack,importPack}.ts
lib/training/resume.ts            heartbeat, interrupted-run detection, resume
lib/training/battery.ts           battery watch + pause gate
lib/net/dataSaver.ts              activation, deferral prompts, session meter
lib/export/wheelhouse.ts          make_wheelhouse.py + README lines (M6 export, M3 folder)
components/studio/settings/OfflineDataSettings.tsx   packs, data saver, price, schedule
components/studio/jobs/DownloadRow.tsx               pause/resume/schedule controls
__tests__/net/*.test.ts, __tests__/builder/{resume,battery}.test.ts
docs/low-resource-qa-<date>.md
```

Changed:

```
lib/huggingface/importJob.ts                     on the manager; SHA-256 verify
lib/kaggle/downloadDataset.ts; app/api/studio/kaggle/datasets/download/route.ts   ranges / signed URL; cap removed; single files
lib/jobs/persist.ts                              downloads resume as paused
components/studio/CodeEditor.tsx, public/tfjs-worker.js   OPFS checkpoint handler; mid-epoch checkpoints in the image loop
lib/studio/trainingQueue.ts                      persisted queue
components/studio/builder/dialogs.tsx            presets; checkpoint setting; device line
public/dlway-python-cache-sw.js, lib/pipelines/code/pythonOffline.ts   pack export/import
lib/dataHub/engine/index.ts                      Data saver uses the shared activation
```

---

## 14. Implementation status (26 November 2026)

**How this was found out.** Another session built most of Phases 1, 2 and 4 and left them uncommitted. This section is from reading that code, its tests and the docs page; the download manager's behaviour on a dropping network was not exercised in a browser in this pass.

**Built by the other session (found in the working tree).**
- **Phase 1, the download manager:** `lib/net/downloads/` (`manager.ts`: parts of 8 MB, resume from the saved state after a reload, `If-Range` with the `ETag` and a restart with a note when the file changed, a hash check, a fallback for a server with no ranges, a hold on a metered connection, a start time, a bandwidth cap; `kept.ts`, `sink.ts` (OPFS), `fetchFile.ts`, `sha256.ts`, `store.ts`), `lib/net/importPace.ts`, tests `__tests__/net/{downloads,keptDownloads,opfsSink,importPace}.test.ts` and `__tests__/kaggle/downloadRange.test.ts`.
- **Phase 2, power resilience:** `lib/ml/browserCheckpoints.ts` and `components/studio/builder/BrowserCheckpoints.tsx` (a checkpoint kept in this browser when the project has no folder), `HeldQueue.tsx` (the queue that waits for a person to start it after a reload), `lib/training/battery.ts` with `BatteryCard.tsx` (pause long work on a low battery).
- **Phase 4, data saver and the meter:** `lib/net/{dataSaver,dataSaverSetting,dataUsage}.ts`, `DataSaverCard.tsx`, tests `__tests__/net/{dataUsage,lowResource}.test.ts`.
- **Docs:** the page "Working with Slow Internet".

**Built in this pass.**
- **Phase 3, packs:** `lib/net/packs/{format,exportPack,importPack}.ts` and `components/studio/settings/PacksCard.tsx` (Settings, Compute). A pack is a classic zip with a `pack.json` (kind, one entry per file with its cache key, size, SHA-256 and content type) and the files as `files/<n>`. Two kinds: **Python** (the offline Python copy in Cache Storage, `dlway-python-v1`: Pyodide's runtime, PyPI pages and wheels) and **Models** (the encoder cache `transformers-cache`). Export reads what this browser keeps; import reads the pack whole, checks it, and only then writes. What is checked before a byte is written: the declared sizes of the zip (at most 5,000 files, 1.2 GB a file, 1.5 GB in all), the manifest against its schema, that the format is not newer than this build's, every key against what the kind of pack may hold (a Python pack may hold Pyodide v0.26.4's files, PyPI's pages and PyPI's file host and nothing else; https only; no credentials in an address), no key twice, every file's size and SHA-256. A tampered, cut-short, missing, mislabelled, oversized or hostile pack changes nothing. Import also accepts an address (https, or http on localhost; the server has to allow the Studio by CORS). `__tests__/net/packs.test.ts` (12 tests, including: an exported Python copy imported into a fresh cache gives the same keys, bytes and types; **the Python hash lock made from one browser verifies on the other**, and a lock made from the imported copy equals the original).
- **Wheelhouse for native runs:** `lib/portable/wheelhouse.ts` is the text of `make_wheelhouse.py`, written beside `requirements.txt` in every exported design (`pip download --only-binary=:all:` for this computer or another platform and Python, an optional CUDA torch index, `--dry-run`), with the install line (`--no-index --find-links wheelhouse`) in the design's README. `__tests__/portable/wheelhouse.test.ts` (5 tests; the command is checked with `--dry-run`, so no network).
- **Docs:** a section on packs in "Working with Slow Internet".
- The training queue no longer fails a queued run when the scoring of the run before it still holds TensorFlow.js (it waits for the lease); found in a browser with three runs in a row.

**Not built, or not exercised.**
- **Phase 0, the spikes** (OPFS partial writes and Range behaviour on Firefox and Safari, Kaggle's signed-URL redirect) and **Phase 5's field test** (DevTools Slow 3G and offline during imports, killing the browser mid-download and mid-training, a laptop on battery, an integrated-GPU-only profile): the checklist was not run.
- **Dataset packs** other than the `.dlway` bundle.
- **DuckDB in a runtime pack.** DuckDB's files are served by the Studio itself, so keeping them only helps once the Studio's own pages open offline (W4). Runtime packs for the CDN libraries were built ahead of W4 (below).
- ~~A Python pack was not imported in a browser and then used by a Python step with the network off~~ (done 29 November). Importing a Python pack copied the files but did not register the service worker that serves them, so a computer that had never kept Python would still have downloaded it. Import now registers it. In the browser: kept, exported (13 MB), copy and worker removed, imported, then with the CDN and PyPI made unresolvable a Python run started from the copy.
- **The download manager on a dropping line (29 November):** a 15 MB Hugging Face import, slowed to 400 KB/s and cut mid-part, resumed with a range request and finished. The screen kept saying "Downloading" while the line was down; it now says it is waiting for the connection (Hugging Face and Kaggle imports).
- ~~The classroom pack guide~~: written 29 November ("A lab, step by step" in "Working with Slow Internet": Python, models, libraries, data bundles, the wheelhouse for native runs, how to move and check them, what packs do not cover).

**Runtime packs (29 November), asked for ahead of W4 although D8 had said to wait for it.** A third pack kind, **Studio libraries** (`dlway-runtime-v1`): TensorFlow.js 4.22.0 with its WebGPU and WebAssembly backends, the TypeScript 5.4.5 compiler the runner uses, and the code editor's files (Monaco 0.55.1). Settings → Packs has *Keep on this computer* (downloads the fixed TensorFlow.js and TypeScript files; the editor's files are kept as the editor loads them), *Remove*, *Export* and import. The existing offline-Python worker (`public/dlway-python-cache-sw.js`) serves them, only while that cache exists, and passes every library request through otherwise; removing offline Python keeps the worker while libraries are kept. A Studio built with its own mirror (`NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE`) never asks the CDN, and says so instead of keeping. **This does not make the Studio open without a connection**: its pages still come from its server (W4). Tests: `__tests__/net/packs.test.ts`, `__tests__/lib/pipelines/pythonServiceWorker.test.ts`, `pythonOffline.test.ts`.

**Checked by the user (25 to 29 November), and what followed.**
- **A real Kaggle dataset over the old 150 MB cap** (cats and dogs, about 218 MB) came in parts and imported. The user then asked for, and got: a **Cancel** on every import and two throttles (a download speed limit, read when a download starts, and **Gentle import**, live), and a picture archive becoming **one dataset**, not one for each picture. Both checked by the user.
- **The training queue after a reload** waits for the person's OK (their decision), checked by the user.
- **Fixed after the user's report:** the Add data wizard never released a Kaggle download, so the whole zip stayed in the browser's file storage, in no project, where the Storage view did not look. It is now released once the dataset is in the library (a cancelled or failed import keeps it, for a retry), the Storage view says what the browser's total is made of and lists kept downloads with a Delete, and opening Storage clears old ones and says so. A cancelled picture import no longer leaves the pictures it had read as unused files. Deleting many datasets at once is one write and one redraw, not one for each.
- **Decided by the user (29 November):** Data saver stays separate from Gentle import and the download limit. Nothing in an archive is dropped by DLWAY without a word: other files become datasets of their own and the import's message names them (and any picture that could not be read, and counts the files a zip tool adds for itself, the only ones not imported), so the person decides what to delete.
- **Downloads resume as paused after a reload (§4.1's `persist.ts` rule), built 29 November.** Found on the way: `initJobPersistence` was **never called by the app** (only by its tests), so no job survived a reload at all, and the Studio Agent's recovery, which reads its steps' jobs back from the database, had nothing to read. It is now started for the open project (`StudioShell.tsx`), keeping only jobs whose input is plain data (`isPersistableJob`: a job holding a dropped file or a function is not kept, so no file is copied into the database). After a reload a download (a Kaggle import job, or a Hugging Face import that copies) is **held** (`queued` with `pause: "paused"`, a log line), as is a queued job whose screen has not registered its handler yet; the scheduler does not start held jobs; **Resume** is on the job's notice and in Jobs (`resumeHeldJob`), and opens the Data Hub when the import handler is not registered yet; a held job does not make leaving the page ask first. Seen in a browser with a stubbed Hugging Face file of 15.8 MB: reload during the second 8 MB part, the notice said "Held after a reload", Resume fetched only `bytes=8388608-15833207`, and the dataset was imported. Tests in `__tests__/jobs/{persist,runner,leaveGuard}.test.ts`.

**Datasets in the packs card (30 November).** The pack table's "Datasets: the existing `.dlway` bundle, surfaced here" is done: the card shows the open project's datasets with **Export…** (the Data Hub's bundle dialog), and its file import takes a `.dlway` into the open project. Not clicked in a browser. The classroom guide was written on 29 November. M14 has nothing left from its plan but the spikes and the field test, which need other browsers and a throttled lab.
