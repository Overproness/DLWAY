# Fine-Tune module plan

**Status (12 October 2026, later the same day):** Phases 0 to 3 are built (6 October), with bounded loading of datasets too large for the registry. **Phase 4 is built, for text and for pictures, and verified in a real browser with real encoders** ([phase 4](#phase-4-head-on-a-frozen-encoder-in-the-browser)). **The Projects storage manager is built** ([section 9](#9-storage-manager-projects-module)), with the defects it depended on fixed. **I5 of the companion plan is built** (a head drawn as a graph in the Model Builder). The validation split is fixed ([7.1](#71-the-validation-split-decision-5-done)). **Phase 5 (LoRA on an attached kernel, Path C) is built (13 October)**, checked against a real local Jupyter server; the owner chose it over the browser LoRA spike, which is held ([remaining_and_held_out.md](remaining_and_held_out.md)). **Nothing is committed**; the working tree also holds other people's uncommitted work, so review with `git diff --ignore-cr-at-eol`. What was built, how it differs from the text below, and what is left are in [7.4](#74-built-on-12-october) and [section 10](#10-where-to-pick-up). The text below is the plan as first written, edited where a decision or a finding changed it.

**Repository reviewed:** DLWAY Web Studio, 6 October 2026 (`main` at `5422057`).

**Companion plan:** [finetune_model_builder_integration_plan.md](finetune_model_builder_integration_plan.md) covers how fine-tuning and the Model Builder meet. This plan covers the Fine-Tune module itself.

**Objective:** Make fine-tuning work for the person who opens the module today, then make it a complete tool: pick a base model, pick data, see whether and how it can be tuned here, run it with live results, compare the result with the base, and use the new model elsewhere in DLWAY.

**Navigation:** [What is wrong today](#2-what-is-wrong-today) · [Target design](#3-target-design) · [Phases](#4-phases) · [Verification](#5-verification) · [Decisions](#6-decisions) · [Built since](#7-built-since-the-first-implementation-10-october) · [Not in this plan](#8-not-in-this-plan) · [Storage manager](#9-storage-manager-projects-module) · [Where to pick up](#10-where-to-pick-up)

## 1. Summary

The module does not work for most people because there is nothing to fine-tune. A model trained in the Model Builder is only saved when a project folder is open; without one, the save is skipped, and the module's list says "No saved models yet — train one in Model Builder first" straight after training one. Everything else in the module sits behind that list or behind a Hugging Face search that needs a live DLWAY session.

The plan has seven phases. Phase 0 removes the blockers and is the only part needed for the module to "work". Phases 1 and 2 turn it into one reliable engine with a proper screen. Phases 3 to 6 extend what can be tuned: better Hugging Face support (built), tuning a new head on a frozen pretrained encoder in the browser (decided, not built), running LoRA on an attached kernel (held), and an optional spike on LoRA in the browser for small models (not decided). Section 9 specifies the storage manager that the storage decision asks for.

## 2. What is wrong today

### 2.1 What exists

| Piece | Where | What it does |
| --- | --- | --- |
| The view | [components/studio/FineTune.tsx](components/studio/FineTune.tsx) | One scrolling form: base model, dataset, a line saying which path applies, hyperparameters, then either a Start button with a chart or a generated script. |
| Path decision | [lib/ml/fineTuneEligibility.ts](lib/ml/fineTuneEligibility.ts) | Hugging Face model or non-tabular project model: script. Tabular project model: train in the browser. |
| Browser training | [components/studio/builder/tfFineTuneCodeGenerator.ts](components/studio/builder/tfFineTuneCodeGenerator.ts) | Generates a TF.js script that loads the saved model, freezes all but the last N layers, fits, and saves a new model. Supports multi-output models. |
| Script export | [components/studio/builder/hfFineTuneCodeGenerator.ts](components/studio/builder/hfFineTuneCodeGenerator.ts), [components/studio/finetune/ScriptGenPanel.tsx](components/studio/finetune/ScriptGenPanel.tsx) | A `finetune.py` (transformers + PEFT LoRA) with `requirements.txt` and the dataset as CSV; preview, add to project, download zip. |
| Model search | [components/studio/deployment/HFModelBrowser.tsx](components/studio/deployment/HFModelBrowser.tsx), [app/api/studio/huggingface/models/search/route.ts](app/api/studio/huggingface/models/search/route.ts) | Searches the Hub through a rate-limited server route that needs a DLWAY access token. |
| Model storage | [lib/ml/browserModels.ts](lib/ml/browserModels.ts), [lib/workspace-store.ts](lib/workspace-store.ts) | Models are listed from two places: files in the project folder (read by the Code editor) and blobs in browser storage registered as `modelArtifact` assets. |
| Pipeline steps | [lib/pipelines/adapters/fineTuneModelAdapter.ts](lib/pipelines/adapters/fineTuneModelAdapter.ts), [lib/pipelines/adapters/exportFineTuneScriptAdapter.ts](lib/pipelines/adapters/exportFineTuneScriptAdapter.ts), [lib/ml/fineTuneRecipes.ts](lib/ml/fineTuneRecipes.ts) | A second, more careful implementation of the same two jobs, plus saved recipes. |

### 2.2 Findings

"Seen" means reproduced in a browser on 6 October 2026. "Read" means found in the code and not yet reproduced.

| # | Finding | Evidence | Effect |
| --- | --- | --- | --- |
| F1 | **A model trained in the Model Builder or the Code editor is not saved unless a project folder is open.** The editor's TF.js run does not ask the worker to hand the model back, so `dlway.saveModel` is skipped. | Seen: trained a 3-class tabular model with no folder; the run log shows the save skipped; Fine-Tune lists nothing. | The module is empty for anyone without a project folder, which includes every browser without folder access. Deployment has the same empty list. |
| F2 | Models saved in a project folder, loading one of them, and the folder's handles are all answered only by the Code editor. If the editor is not mounted (the page was opened at `/studio/fine-tune`), the list never fills, a selected model shows a spinner for ever, and a run is told there is no folder. | Read: [lib/workspace-store.ts](lib/workspace-store.ts) dispatches `studio:requestSavedModels`, `studio:requestModelArtifact`, `studio:requestDiskHandles`; only [CodeEditor.tsx](components/studio/CodeEditor.tsx) listens. | Folder users lose their models after a reload on this view. |
| F3 | The dataset list offers every in-memory source, including documents, audio and video, and leaves out large and database-backed datasets entirely. | Seen: 41 datasets offered in the QA project, among them PDFs, an MP4 and an MP3. | Unusable choices; real training data that is paged cannot be chosen at all. |
| F4 | Hugging Face search fails with "Sign in is required to search Hugging Face models" when the DLWAY session has lapsed, with nothing to press. The Hub's search is public. | Seen: the QA browser's session had expired while the Studio stayed open. | The second half of the module is closed with no way forward. |
| F5 | A project model that is not tabular is told "generates a Python script instead", and no script appears: the script panel renders only for Hub models. | Read: [FineTune.tsx:470](components/studio/FineTune.tsx#L470). | A dead end. |
| F6 | The script path cannot express its own options. The label column is set to the dataset's last column automatically and cannot be cleared, so "None (causal LM)" is unreachable. The task comes from the model's Hub tag and falls back to text classification for any tag DLWAY does not list, so an image model gets a text-classification script. There is no task control. | Read: [FineTune.tsx:118-121](components/studio/FineTune.tsx#L118-L121), [HFModelBrowser.tsx:30](components/studio/deployment/HFModelBrowser.tsx#L30). | Wrong scripts for anything but the default case. |
| F7 | Choosing a Hub model and a dataset writes a draft "Fine-tune script" training-run asset to the project, before anything is exported. | Read: [FineTune.tsx:293-312](components/studio/FineTune.tsx#L293-L312). | Asset and lineage noise on every visit. |
| F8 | The in-browser run changes data silently: a feature that is missing or not a number becomes 0, a label the model has no class for becomes class 0, and validation is the last 20% of the rows as they are ordered. | Read: [tfFineTuneCodeGenerator.ts:139-155](components/studio/builder/tfFineTuneCodeGenerator.ts#L139-L155). The pipeline step drops such rows and reports them. | Runs that complete and mean nothing, most visibly on sorted data. |
| F9 | What a model needs is checked late or not at all. A model saved without its column names is refused by a toast after Start. A multi-output model is fitted as if it had one output, although the generator supports several. | Read: [FineTune.tsx:135-166](components/studio/FineTune.tsx#L135-L166). | Failures at the last step instead of at the choice. |
| F10 | A finished run leads nowhere: no evaluation, no comparison with the base model, no history of earlier runs, no way on to Deploy or Pipelines. Stop discards the run. The training-run record links the dataset and not the base model. | Read. | The result cannot be judged or used from here. |
| F11 | Two implementations of one job disagree: the view and the pipeline step have different checks, defaults (learning rate 0.0001 and 0.001; trainable layers 2 and 0; epochs 10 and 20) and records. | Read. | The same model tuned two ways gives different, differently recorded results. |
| F12 | The exported script is thin: no LoRA target modules, a fixed token length, no accuracy or F1, a fixed 90/10 split that ignores Data Hub splits, and class names never passed. With a kernel attached the panel says to run it from the editor, but kernel executions stream for 120 seconds by default and are capped at 290 ([docs/remote-compute.md](docs/remote-compute.md)). | Read. | A starting point at best; the in-app instruction cannot work for a real run. |
| F13 | The screen is the old card form. Fields have no associated labels, blocked states do not say what to do next, and it does not use the shared kit the Data Hub, Research and Model Builder screens are on. | Seen. | Out of step with the rest of the Studio. |

## 3. Target design

### 3.1 Principles

1. **A trained model is always kept.** Saving never depends on a project folder being open or on another view being mounted.
2. **One engine.** The view and the pipeline step call the same service with the same checks, defaults and records.
3. **Checked at the choice.** Whether a model and a dataset can be tuned together is decided, with the reason, as soon as both are chosen.
4. **Nothing silent.** Rows left out, values coerced and classes unseen are counted and shown before and after a run.
5. **Honest about where it runs.** The screen says which of the paths below applies and why, and never implies DLWAY ran something it only exported.

### 3.2 Paths

| Path | Base model | Runs | Output | Phase |
| --- | --- | --- | --- | --- |
| A. Continue training | A TF.js model from this project, tabular now and others once their input handling is recorded | In the browser | A new DLWAY model | 0 to 2 |
| B. New head on a frozen encoder | A Hub embedding model that transformers.js can run, judged by its ONNX files and not its tags | In the browser: the encoder embeds the rows once, a small TF.js head trains on the embeddings | A DLWAY model that names its encoder and holds the head | 4 (decided 10 Oct; started) |
| C. LoRA on a kernel | Any Hub model | On an attached Jupyter or Kaggle kernel, as a background job the screen polls | Adapter weights fetched back as a project asset | 5 (held) |
| E. LoRA in the browser | A small Hub encoder, written in TF.js by DLWAY | In the browser | A PEFT-format adapter, which DLWAY could also run | 6 (a spike first; not decided) |
| D. Export | Any Hub model, or a project model that cannot run here | Not run by DLWAY | A script or notebook bundle | 0, improved in 3 |

Path B is the in-browser answer for Hub models with what the Studio ships today: transformers.js can run an encoder but cannot back-propagate through it, so only a head is trained. The screen calls it "head only" and says so. Training the encoder itself in the browser is a different route (E), and not impossible; see phase 6.

### 3.3 Structure

- `lib/fineTune/plan.ts`: given a base model and a dataset, returns the path, the settings that apply, and a list of blocking and non-blocking findings (missing columns, non-numeric features, unseen labels, class balance, row counts per split). Pure and unit-tested. Replaces `fineTuneEligibility.ts`.
- `lib/fineTune/run.ts`: runs a plan. Path A moves here from the pipeline adapter (which already has the careful row handling) and both callers use it.
- `lib/fineTune/records.ts`: one shape for the training-run and model assets, linking base model, dataset version, recipe and metrics.
- `lib/ml/modelSaving.ts`: the one place a trained model is stored, used by the Code editor's runner, the Fine-Tune run and pipelines.
- `components/studio/finetune/`: the screen, on the shared kit.

### 3.4 Screen

Designed from what the module does, not from the current form:

- **Left: runs.** Every fine-tuning run in the project with its base model, data, status and headline metric. The module opens on the last run, or on a start state that says what is needed and links to the Model Builder and Data Hub.
- **Main: one run.** Setup (base model, data, method, settings), then the same space becomes the live run (chart, per-epoch table, log, Stop that keeps the best epoch), then the result.
- **Result.** Base and tuned model side by side on the held-out rows: loss, accuracy or error, a confusion matrix for classification, and the rows left out. Actions: use in Deploy, add to a pipeline, tune again from this model, save the settings as a recipe.
- **Checks panel.** The findings from `plan.ts`, each with what to do.

### 3.5 Records

A fine-tuning run is a `trainingRun` asset with `kind: "fineTune"`, inputs of the base model asset, the dataset version and the recipe if one was used, and metadata for the method, the settings, the rows used and left out, per-epoch metrics, and the evaluation of base and tuned model. The tuned model asset records `fineTunedFrom`. This is the pipeline step's record today; the view adopts it.

## 4. Phases

Each phase ships on its own and leaves the module working.

### Phase 0: make it work

| Work | Fixes | Notes |
| --- | --- | --- |
| Save every trained model. The editor's TF.js run asks the worker to hand back saved models and registers them in browser storage when there is no folder, with the model graph and dataset as inputs. | F1 | The worker already supports this; pipelines use it. Checkpoints stay folder-only, and the run log says so once instead of once per epoch. |
| Answer model requests without the editor. Requests mount the editor in the background, as a training run already does through `lib/studio/runConsole.ts`, and the view shows "reading the project folder" until it answers. | F2 | |
| Offer only tabular datasets, with a count of those hidden and why. | F3 | Large datasets come in phase 1. |
| Show the script for a non-tabular project model, or say plainly that nothing can be done yet. | F5 | The export template needs a Hub model id, so the plain statement is the likely outcome. |
| Add a "none" choice for the label column and a task control. | F6 | |
| Record the script run when it is exported, not when it is previewed. | F7 | |
| Search the Hub directly when there is no DLWAY session; offer sign-in for gated models only. | F4 | Confirm the Hub API answers cross-origin requests from the Studio's origin first. |

**Done when:** a person with no project folder trains a model in the Model Builder, opens Fine-Tune, sees it, tunes it on a dataset, and finds the tuned model in Fine-Tune and Deploy after a reload. A browser smoke test covers exactly that.

### Phase 1: one engine

- Build `lib/fineTune/plan.ts` and `run.ts` from the pipeline adapter's logic; point the view and the adapter at them. (F8, F9, F11)
- Validation from a Data Hub split when the dataset has one, otherwise a shuffled, stratified hold-out with a seed.
- Early stopping on validation loss, and Stop keeps the best epoch so far.
- Evaluate base and tuned model on the held-out rows after every run. (F10)
- Large and database-backed datasets through the same bounded loading the pipeline step uses, with the row limit stated.
- One set of defaults, and recipes usable from the view.

**Done when:** the same model, data and settings give the same result and the same record from the view and from a pipeline.

### Phase 2: the screen

Rebuild the view as described in 3.4 on the shared kit, following the redesign approach used for Research and the Model Builder. (F10, F13)

**Done when:** the smoke test passes on the new screen in both themes, and every blocked state names the next action.

### Phase 3: Hugging Face, properly

- Model detail before choosing: task, size, parameter count where the Hub reports it, licence, gated status.
- A better script: LoRA target modules chosen per architecture, token length from the data, accuracy and F1, Data Hub splits, class names passed through, mixed precision as an option. (F12)
- Export as a notebook as well as a script. A notebook is what Colab opens; DLWAY cannot push to Colab itself.
- Remove the "run it from the editor" instruction until phase 5 makes it true.

### Phase 4: head on a frozen encoder, in the browser

**Decided 10 October; built 12 October.** Text and pictures, in Fine-Tune, with the saved model running in Deployment. How it works, what the checks found, and where it differs from the plan as first written:

- **Embedding, on the main thread** (an ONNX runtime in a Turbopack worker crashes at start-up; Deployment already runs transformers.js on the main thread). [lib/ml/encoders.ts](lib/ml/encoders.ts): `loadEncoder` (loaded once and cached by its settings; the vector size is learnt by running it once), `embed` (a few inputs at a time with the UI given a turn between, progress with the rate measured on the device, abort), and a session cache of vectors by text, or by the name of a picture's file (`keys`).
- **Two things the probe on 10 and 12 October found, which the plan did not know.** *A quantized (q8) encoder's vector for a text depends on what else was in its batch:* cosine 0.95 to 0.99 between a sentence alone and the same sentence among six, while full precision (fp32) gives exactly 1. A head trained on batched q8 vectors would meet different numbers when used one input at a time. So a quantized encoder embeds **one input per call**, here and everywhere it is used, and a full-precision one batches 16 (`encoderBatchSize`). Embedding one text at a time costs about 2 ms a text in Node; in the browser it is the speed the screen measures. *An image encoder answers `[inputs, tokens, size]`*: `[1, 257, 384]` for `Xenova/dinov2-small`, `[1, 197, 768]` for `Xenova/vit-base-patch16-224-in21k`. The vector of a picture is the first token (CLS) by default, or the mean, recorded as `pooling` (`poolTokens`). The plan said this had not been probed; it has.
- **Which models can be encoders is decided from the repository's files, not its tags** ([lib/fineTune/head/encoderSupport.ts](lib/fineTune/head/encoderSupport.ts)). `fetchHubDetail` now reads the file list and sizes (`?blobs=true`). A model needs a feature-extraction task, `onnx/model_quantized.onnx` (q8) or `onnx/model.onnx` (fp32), a `config.json`, and a `tokenizer.json` (text) or `preprocessor_config.json` (pictures); gated models are refused. The screen shows the download size and the reason when a model cannot be used ("It has no ONNX files … try the Xenova/ or onnx-community/ copy"). Checked encoders offered as shortcuts: `Xenova/all-MiniLM-L6-v2`, `Xenova/dinov2-small`, `Xenova/vit-base-patch16-224-in21k`. `Xenova/clip-vit-base-patch32` was not checked and is not offered.
- **The head** ([lib/fineTune/head/](lib/fineTune/head/)): `plan.ts` (pure: the classes, blank rows counted before the run, the split, warnings for few rows, one-row classes, uneven classes, long texts, no validation, a dataset that does not match the encoder), `columns.ts` (suggests the text and class columns, and recognises a set of pictures by `media_ref` + `sample_id`), `script.ts` (the TF.js script: a linear probe by default, an optional hidden layer, L2 1e-4, Adam, early stopping, the best epoch kept and saved as it is reached), `run.ts` (loading, reading, training; stopping in any phase), `records.ts`, `graphData.ts`. It reports the same metric kinds as `lib/fineTune/run.ts` (`fineTune`, `fineTuneBase`, `fineTuneResult`) so the run view's panels are reused, with the base being **always the most common class**, labelled so.
- **The learning rate was calibrated, as the plan asked, on real vectors.** A linear probe on real all-MiniLM-L6-v2 (q8) vectors, 40, 120 and 300 rows: Adam's own 0.001 is still improving at epoch 40 (validation loss 0.23 to 0.61; 75% accuracy on 40 rows); 0.005 is close; 0.02 settles inside the 40 epochs on all three (loss 0.01 to 0.07). **The default is 0.02, not the guessed 0.005**; early stopping keeps a higher rate safe. Epochs 40, batch 32, patience 5. The trap of [7.1](#71-the-validation-split-decision-5-done) is why the Model Builder's generator also starts a head graph at 0.02 (an Adam layer on the canvas still decides).
- **Pictures.** A dataset of pictures is the manifest the Data Hub's image import leaves: `media_ref` naming each file, the folder as `label`. Each `media_ref` is resolved to its file with `resolveMediaRef`; a picture whose file is missing is left out and counted (`unreadable`), and the run fails plainly if none of the training pictures can be read. There is no LoRA script template for pictures, so the screen offers only the head for a picture encoder.
- **A short-vector warning.** An encoder that makes fewer than 32 numbers of an input is more likely a classifier's scores than an embedding; the result says so ([lib/fineTune/head/run.ts](lib/fineTune/head/run.ts)). It is a warning, not a block.
- **The saved model names its encoder** (`ModelArtifactFile.encoder`, with the dtype, the pooling, whether vectors are scaled to length 1, and the vector's size); the worker already passed the field through. `registerBrowserModel` records it in the asset's metadata whoever registers, and `ModelRegistryEntry.encoder` carries it to every list.
- **Deployment runs the pair.** `runInference` embeds the input through the encoder (one input, with the saved settings), then the head answers ([lib/ml/inferencePipeline.ts](lib/ml/inferencePipeline.ts) `encodeForHead`); Validate checks the whole pair, downloading the encoder; a note beside the modality says what the model reads. The standalone page ([lib/ml/standaloneExport.ts](lib/ml/standaloneExport.ts)) loads transformers.js from jsDelivr (pinned) and embeds first; its pooling is a copy of the library's, and a test runs both on the same numbers. The plan offered refusing the export instead; it was built because it is small.
- **Every place that cannot run an encoder model says so and why:** the Fine-Tune plan for a project model (`planProjectModel`: choose the encoder again instead), `resolveModelHead` (Evaluate, Batch predict and Explain: "use it in Deployment"), the builder's **Start from** list (left out, with a count and the reason), and the pipeline package step's smoke check (which checks the head with an all-zero vector of the encoder's size and says the encoder was not run, instead of refusing text models).
- **The screen** ([HeadPanels.tsx](components/studio/finetune/HeadPanels.tsx), [useHeadTune.ts](components/studio/finetune/useHeadTune.ts)): when the chosen Hub model can be an encoder, a choice of what to do with it (a head here, or a LoRA script for text), the text and class columns, the encoder's precision, the settings, the checks, and a start bar that says what will happen and how long the reading is likely to take. The run panel shows the three phases (download progress, rows read and rate, then epochs). `RunView` gained `method: "head"`, `encoder`, `phase` and `warnings`. A head is not offered "tune this model again"; a text head can be opened as a graph.
- **The rows limit** is 20,000 (`HEAD_MAX_ROWS`), stated before starting. Embeddings are cached in memory for the session only; persisting them was left out, and the storage manager lists the downloaded encoders ([9.6](#96-downloaded-encoder-models)).

**Verified:** unit tests for each layer (the encoder module with a stand-in whose vectors depend on the batch, the Hub eligibility rules, the plan, a real end-to-end run on TF.js, the picture path with a missing file, Deployment's inference and validation, the guards, the standalone page); browser passes in both themes with the **real Hub and the real encoders**: [scripts/head-tune-ui-smoke.mjs](scripts/head-tune-ui-smoke.mjs) (all-MiniLM-L6-v2: choose, tune, read the result, reload, Deployment's playground ranks a fresh sentence "Positive 98.5%") and [scripts/head-tune-images-smoke.mjs](scripts/head-tune-images-smoke.mjs) (DINOv2-small on real PNG bytes: tune, Deployment classifies a fresh picture). The picture smoke drops a real folder (`animals/warm`, `animals/cool`) onto the Data Hub through the browser's own drag and drop, so the import is the app's: one table, `media_ref` naming each picture's file, `label` its folder. It does **not** use the Add data wizard, because a folder given to the wizard becomes a dataset of files (the Structure manager's), with no table, and Fine-Tune then says "No table is loaded" (10.2, item 3).

**Not done in phase 4:** an image path in the graph (the Model Builder's head graph is text only); batch prediction, evaluation and pipeline steps with an encoder model (they refuse it); continuing a head on new rows without choosing the encoder again; persisting embeddings; WebGPU for the encoder (it runs on WASM, which is slower than it could be; this is a speed question, not a correctness one).

### Phase 5: LoRA on an attached kernel

**Built on 13 October** ([7.4](#74-built-on-12-october), "Path C"); the bullets below are what it was planned as, and 7.4 says what it is.

- Start the script as a background process on the kernel and poll a metrics file, so a run outlives the 120 to 290 second stream.
- Live chart and log from the polled metrics; Stop interrupts the process.
- Fetch the adapter back as a project asset. Running it in Deploy needs the base model on the kernel as well, which is its own piece of work.

**Depends on:** how long a Kaggle or Jupyter kernel stays up unattended. If a run cannot survive the tab closing, the screen has to say so.

**Status: built (13 October)** (decision 3). The owner asked on 10 October why LoRA needs a kernel at all; phase 6 is the answer and the alternative, and is held.

### Phase 6 (optional, a spike first): LoRA in the browser, for small models

Asked on 10 October: why can LoRA not be trained in the browser? **It can be, for small models, and this plan was wrong to say that no runtime can do it.** What is true is narrower. Nothing the Studio ships does it, and doing it is a project of a different size from phase 4:

- `@huggingface/transformers` runs models through ONNX Runtime Web, forward pass only. TF.js can differentiate but has no pretrained transformer, and the Model Builder's own attention layer is a placeholder Dense layer. So DLWAY would write each architecture in TF.js (DistilBERT or MiniLM first), load the Hub's safetensors weights, inject LoRA matrices, match the Hub's tokenizer, and check its outputs against PyTorch's on the same input. One architecture at a time, and the check needs a machine with Python and PyTorch, which the build machine does not have.
- LoRA saves optimizer state and weight gradients, not the backward pass: gradients still flow through the whole frozen model, so every layer's activations are kept in memory.
- Speed, **an estimate and not measured**: DistilBERT at a batch of 8 and 128 tokens is about 0.3 TFLOP a step. A laptop GPU through the browser gets perhaps 0.1 to 0.3 TFLOPS in practice, so one to a few seconds a step and tens of minutes to hours for an epoch over a few thousand rows, against about a minute on a Colab GPU.
- Size: browser GPU buffers and tab memory top out at a few GB. That fits MiniLM, DistilBERT or BERT-base, and does not fit the 1B to 8B models people usually LoRA.
- Fragility: a sleeping or throttled tab, or a lost GPU context, ends a long run.
- A correction to earlier text: "the browser cannot run adapters" is true of transformers.js only. If DLWAY ran its own implementation of the model, it could run the adapter too, and the tuned model could be deployed in the browser.

**Spike, before committing:** DistilBERT sequence classification in TF.js on the WebGPU backend. Load the weights, add LoRA to the query and value projections, train a few steps on a short text task, measure the real step time and peak memory on the owner's GPU, and compare the forward pass with PyTorch's. Then choose between this and phase 5. Phase 4's encoder download and cache, Deployment's encoder path and the storage manager's cache section are all reused.

## 5. Verification

- **Unit:** `plan.ts` findings for each data problem; `run.ts` with a fake worker; record shapes; the script generator's output for each task.
- **Browser smoke, new:** `scripts/fine-tune-ui-smoke.mjs`, in the style of the Model Builder's: train, tune, reload, find the tuned model in Fine-Tune and Deploy, with no folder. A second pass with a folder once a folder can be stood in for in a headless browser (an OPFS directory crashed the page when tried on 6 October).
- **Signed-in pass:** Hub search, a gated model, script export, on the QA account.
- **Regression:** the Model Builder smoke and the pipelines fine-tune step tests keep passing after phase 1 moves the engine.

## 6. Decisions

Answered by the person who owns the product. All dates are 2026.

| # | Question | Answer | Where it lands |
| --- | --- | --- | --- |
| 1 | Save every trained model, or only behind a "Keep this model" button? | Save every one (6 Oct). | Phase 0. Built. |
| 2 | Is head-only tuning in the browser (Path B) worth building? | **Yes, build it (10 Oct).** | Phase 4. **Built 12 Oct**, for text and pictures, with Deployment running the saved model ([phase 4](#phase-4-head-on-a-frozen-encoder-in-the-browser), 7.4). |
| 3 | Is running on an attached kernel (Path C) in scope? | **Yes, build Path C and hold the browser spike (13 Oct).** On 10 Oct the owner asked why LoRA cannot be trained in the browser. It can, for small models, and the earlier text here was wrong to say it cannot (see phase 5 and phase 6). A kernel reaches the 1B-plus models people LoRA, which no browser path can; the spike only reaches models head tuning already serves. | Phase 5, **built 13 Oct** (7.4). Phase 6 stays unbuilt, with its reasons and what would reopen it in [remaining_and_held_out.md](remaining_and_held_out.md). |
| 4 | Storage: a cap or a clean-up screen? | **No fixed cap. A storage manager in the Projects module** that shows which module is using the most space and exactly what is using it, and lets the owner delete what they do not want (10 Oct). The Deployment plan builds on it ([deployment_module_plan.md](deployment_module_plan.md), 4.11). | Section 9. **Built 12 Oct** (7.4). |
| 5 | The Model Builder's own training holds out the last 20% of rows as they come. Fix it? | **Yes (10 Oct).** | Done. See 7.1. |

## 7. Built since the first implementation (10 and 12 October)

Nothing here is committed. The owner commits.

### 7.1 The validation split (decision 5): done

- **What was wrong.** With no `split` column, the TF.js code the Model Builder generates passed `validationSplit: 0.2` to `model.fit`, and TF.js takes those rows from the end of the data as it comes, before shuffling (its own documentation says so). A CSV sorted by class was validated on its last class or two only, and the model saw few or none of those in training.
- **The fix.** [components/studio/builder/tfCodeGenerator.ts](components/studio/builder/tfCodeGenerator.ts) now carries a helper, `HOLD_OUT_HELPER` (exported so tests run the same text), and the tabular branch calls `__holdOut(trainRows, <label column or null>, 0.2)` when the data gives no validation rows. It takes 20% at random from every class, with a fixed seed so two runs validate on the same rows, keeps each half in the file's order (a run with shuffling off is not fed one class at a time), keeps a one-row class in training, and takes a regression target from one pool. It logs `Validating on N of M rows, held out at random from every class (the same rows every run); training on K.` The old `validationSplit` branch stays as the fallback for data where no class has two rows. Both single-output and multi-output tabular paths use it; a multi-output model balances on its first classification head.
- **Left alone on purpose.** The synthetic demo path (random data, so order does not matter), image and query-backed paths (no validation pass), and the Python target (its `train_test_split(..., test_size=0.2, random_state=42)` shuffles; it is random, not stratified).
- **Wording.** The Training dialog now says "at random and from every class, the same rows on every run" ([dialogs.tsx](components/studio/builder/dialogs.tsx)).
- **Tests.** [__tests__/builder/holdOut.test.ts](__tests__/builder/holdOut.test.ts), 10 tests: the helper alone (every class, determinism, order, tiny classes, regression, nothing to hold out), the generated code, and a real TF.js run on a class-sorted file. `__tests__/builder/tfCodeGenerator.test.ts` now expects `let trainRows` and `let valRows`. The whole `__tests__/builder` folder passed (126) after the change.
- **A correction to what was reported on 7 Oct.** The 33% accuracy in the first smoke test was most likely an undertrained tiny model (about 36 optimizer steps in all at Adam's default 0.001), not this bug. A probe on easy, well-separated data showed the old path reporting 100% validation accuracy as well; what it lost was any signal about the other classes. The same default learning rate also made the new real-run test flaky (sometimes chance after 200 steps), so that test's graph sets an Adam learning rate of 0.05. Anything else that trains a very small model for a few hundred steps with the default will have the same trap.

### 7.2 The encoder reference in the artifact (part of decision 2): done, used since 12 October

- [lib/ml/modelArtifact.ts](lib/ml/modelArtifact.ts) has `ModelEncoderRef` (`kind` "text" or "image", Hub `modelId`, `dtype`, `pooling`, `normalize`, `dimension`), an `isModelEncoderRef` guard, an optional `ModelArtifactFile.encoder`, and the same field on `SaveModelArtifactMeta`, which `serializeModelArtifact` copies.
- [public/tfjs-worker.js](public/tfjs-worker.js) passes `meta.encoder` through `dlway.saveModel` and `dlwaySerializeModel` (the worker cannot import the TypeScript module, so the two are hand-kept in step, as that file's header says).
- On 10 October nothing wrote or read the field. Since 12 October the head tuner writes it, the Model Builder's generator writes it for a head graph, `registerBrowserModel` copies it into the asset's metadata, and Deployment, the registry and the guards read it ([phase 4](#phase-4-head-on-a-frozen-encoder-in-the-browser)).

### 7.3 Investigated on 10 October, built on 12 October

Head-only tuning (phase 4) and the storage manager (section 9) were read through in full and designed on 10 October; no file for either existed. Both are built now: see 7.4.

### 7.4 Built on 12 October

**Defects the storage manager depends on (9.2), with tests that fail on the old code:**
- `removeDataset` freed no bytes, and **also deleted the file list of any dataset that shared its files** (a duplicate dataset lost its rows). Both fixed; it now returns the bytes it freed ([removeDatasetBytes.test.ts](__tests__/dataHub/store/removeDatasetBytes.test.ts)). `removeVersions` uses the same two helpers.
- A model's file can carry more references than the project has assets: `deleteBrowserModel` ([lib/ml/browserModels.ts](lib/ml/browserModels.ts)) deletes the asset and the bytes unless another asset names the same content ([deleteBrowserModel.test.ts](__tests__/lib/ml/deleteBrowserModel.test.ts)).
- `deleteProject` left the project's rows in the dataset, version, file-list, blob, profile, recipe, job and pipeline stores. [lib/storage/projectRecords.ts](lib/storage/projectRecords.ts) removes them (and keeps a file list another project's version still uses), called from `deleteProject`; the test fails with the call removed.
- A Fine-Tune run kept `tunedModelAssetId` after its model was deleted; `viewFromAsset` now treats a missing model as not kept.
- The result cache was read: it is small JSON in `kv` rows with no file bytes, so the manager measures it as part of its pipeline and nothing hides.

**The storage manager** (section 9): `lib/storage/` and the **Storage** tab of Projects, 11 integration tests on a fixture project, 11 on the arithmetic, 5 on the encoder cache; a browser pass in both themes ([scripts/storage-ui-smoke.mjs](scripts/storage-ui-smoke.mjs)).

**Deployment's packages in the manager** (second pass): [lib/storage/builtin/deployment.ts](lib/storage/builtin/deployment.ts) lists each pipeline package with its targets and model, claims its asset, and deletes it; a deletion plan now carries a `note` (what the delete leaves alone), shown in the confirm; Projects opens on its Storage tab when asked (`requestOpenView({ view: "projects", tab: "storage" })`), which the Pipeline packages tab's "manage storage" link does. 5 tests ([deployment.test.ts](__tests__/lib/storage/deployment.test.ts)) and a step in the storage smoke.

**The old-versions confirm** (second pass, 9.4): "remove old versions" now names each version that stays and why ("v9: the table's current version; one of the newest 5", "used by the pipeline …"), from compaction's own plan; the list is cut at 8 with a count. Tested in [manager.test.ts](__tests__/lib/storage/manager.test.ts).

**Path C: a LoRA run on an attached kernel** (13 October, phase 5). Fine-Tune → Hugging Face Hub → **Write a LoRA script** now has a **Run it on a kernel** card. With a Jupyter or Kaggle server attached (the header's Where Python runs menu), the card looks at the kernel (GPU, whether PyTorch can use it, packages, whether it reaches the Hub, disk) and warns; **Send the data and start** sends the script and the rows and starts the run there as a process of its own, which DLWAY watches and which outlives the tab, a kernel interrupt and a kernel restart. The screen shows its stages, the loss at each step, each epoch's validation numbers against always answering the most common class, and what the kernel printed; **Stop** asks it to stop after its step (the best epoch is kept) and ends it if it does not; a run left by a reload is listed as running and **Reconnect** picks it up. When it ends its adapter comes back into the project as an export bundle (weights, config, tokenizer, README) with **Download adapter (.zip)**; **Remove from the kernel** deletes the run's folder. How it is built:
- [lib/fineTune/kernel/](lib/fineTune/kernel/): `protocol.ts` (the lines a run writes and how they fold into the screen's state), `snippets.ts` (the Python run on the kernel: look, upload, launch, poll, stop, list, read a piece, clean up, and the launcher), `api.ts` (those as typed calls, patient while the kernel is busy), `job.ts` (start, watch, stop, fetch; a look that finds the kernel busy is skipped, eight in a row that fail are "lost contact", not "failed"), `drive.ts` (seeing a run through into the project), `records.ts` (the run's record, made at the start and kept up to date, and the adapter bundle), `preflight.ts`.
- The script is the ordinary one with `kernel: true` ([hfFineTuneCodeGenerator.ts](components/studio/builder/hfFineTuneCodeGenerator.ts)): a callback that writes `metrics.jsonl` and watches a `STOP` file, checkpoints kept apart from the adapter, the baseline, the result with a confusion matrix, a README on using the adapter. The ordinary script is unchanged (a test says so).
- The screen: `useKernelRun.ts`, `KernelSetup.tsx`, `KernelPanels.tsx`, and small branches in the run panels; the run lives in the same list and panels as the others (`method: "lora"`).
- Checked: 34 tests in three files (the protocol, the Python on a real process, the job against a stand-in kernel that is a real Python process, the driver against a project and the storage manager, the generated script compiled by real Python); the snippets run on Linux and Windows; a real Jupyter server with a real 4-million-parameter model, driven from the real app in both themes ([scripts/kernel-lora-smoke.mjs](scripts/kernel-lora-smoke.mjs): attach, look, run, adapter zip unzipped and checked, a run stopped, a run left by reloading and reconnected, files removed); and a 40 MB adapter through the real server, hash-checked ([kernelAdapterTransfer.live.test.ts](__tests__/live/kernelAdapterTransfer.live.test.ts), needs `KERNEL_URL`).
- Findings on the way: the old Script card said a real fine-tune was better run elsewhere (changed); a kernel that sees a GPU through a CPU-only PyTorch would have run slowly without saying why (the card now says); `os.kill(pid, 0)` ends a process on Windows (so liveness is asked another way there); the kernel keeping the log file open stopped the folder being removed on Windows (closed); the final evaluation after training was taken for another epoch and overwrote the epoch's numbers (the callback stops reporting when training ends).
- **Not checked, and the limits:** Kaggle and Colab themselves, which decide how long a session and a process left running after the browser went away live; the relay's behaviour with a real public server (the relay path is the same calls the Tune module already makes, paced to its rate limit); a CUDA run (this machine's kernel had a CPU-only PyTorch); a language model that means anything (the causal-LM script was run end to end on CPU, with a tiny random GPT-2, so its baseline loss, epochs and adapter are shown working and its numbers say nothing). The adapter cannot be run in the browser or in Deployment: transformers.js has no LoRA. What is left is in [remaining_and_held_out.md](remaining_and_held_out.md).

**WebGPU for picture encoders** (second pass). Measured first, in this browser on an RTX 3050 6 GB laptop GPU (WebGPU available, `@huggingface/transformers` 4.2.0, a bare page, one machine, warm, 12 to 16 inputs):

   | | WASM q8 (today) | WASM fp32 | WebGPU q8 | WebGPU fp32 |
   | --- | --- | --- | --- | --- |
   | DINOv2-small, 224 px, ms per picture one at a time | 233 | 628 | 646 | **47** |
   | DINOv2-small, ms per picture in a batch of 12 | 229 | 665 | 460 | **25** |
   | MiniLM-L6, ms per text one at a time | 9.4 | 17 | 171 | 32 |
   | MiniLM-L6, ms per text in a batch of 16 | 5.4 | 10 | 20 | 11 |
   | one input alone against the same input in a batch (lowest cosine) | 0.98 to 0.995 | 1.0 | 0.98 to 0.996 | 1.0 |

What it said: **for pictures, fp32 on WebGPU is 5 times faster than today one at a time (9 times in a batch)**, its vectors are the same as fp32 on WASM (cosine 1.0), and an fp32 vector does not change with the batch. **For text WebGPU gains nothing**, and q8 on WebGPU is slower than on WASM for both; q8 stays batch-dependent on both devices (0.98 to 0.996), so the one-at-a-time rule for q8 stays. Built on that: `chooseEncoderDevice` ([lib/ml/encoders.ts](lib/ml/encoders.ts)) sends only a **picture encoder at fp32** to the GPU, when the browser has one; the runtime makes the GPU session, runs a probe picture on it, and stays on the processor if either fails; the loaded encoder says its `device`; the progress line says "on the graphics card" and the result's Encoder line says "fp32 · read on the graphics card" (recorded as `encoderDevice` on the run). The model's `encoder.dtype` is the only thing recorded about the vector space, and fp32 vectors are the same on both devices, so a model tuned on the GPU runs without one, more slowly. The precision choice already existed; the screen's hint now says what fp32 does for pictures. The cost is the download (DINOv2-small: about 88 MB against about 23 MB). Checked in a browser with the GPU enabled: `SMOKE_ENCODER_DTYPE=fp32 node scripts/head-tune-images-smoke.mjs` (the runner's `head-tune-images-gpu`), which tunes, reads the result line, and classifies a picture in Deployment; 2 unit tests on the device rule.

**A head on an encoder in the pipeline steps** (second pass): the Evaluate Model and Batch Predict steps score one. [lib/ml/encodedRows.ts](lib/ml/encodedRows.ts) runs the model's encoder over the text column (or the pictures named in `media_ref`), one input at a time for a quantized encoder, and the vectors go to the same worker path as any model's rows. The column comes from the model (`inputColumn`, recorded by the head tuner and now by a head drawn as a graph) or the step's new **Input column** setting; `resolveModelHead` refuses an encoder head unless a step says it can embed (`allowEncoder`), so Explain still refuses it. A row with no text is counted (Evaluate) or left unscored and marked (Batch predict); a picture whose file is gone is counted the same way, or fails a Batch predict set to fail. 8 tests ([encoderHeadSteps.test.ts](__tests__/lib/pipelines/encoderHeadSteps.test.ts), [modelSaving.test.ts](__tests__/lib/ml/modelSaving.test.ts)) with a stand-in encoder and worker; the real encoder is the code the head-tune smokes run.

**Phase 4**: see [the phase](#phase-4-head-on-a-frozen-encoder-in-the-browser). **I5** of the companion plan: see [finetune_model_builder_integration_plan.md](finetune_model_builder_integration_plan.md) 5.1.

**Documentation**: the Fine-Tuning and Model Builder pages, a Storage section of Projects, Deployment's playground for encoder models and the privacy page ([lib/content/docs.ts](lib/content/docs.ts), [docPages.ts](lib/content/docPages.ts)); the Deployment plan's lines that said there was no storage manager plan.

**Checks.** At the start of the day the full suite had 4,688 passing and one failing test (a test of the standalone page that had gone stale against the page's own source; fixed). After the first pass: **4,846 passing, none failing**, `tsc` clean, ESLint clean on every file this work touched. After the second pass: **4,886 passing**, `tsc` and ESLint clean on what was touched; three live-parity test files (`__tests__/live/formula*Parity.live.test.ts`, `__tests__/scratch/formula.live.test.ts`) cannot load because another person's untracked `__tests__/helpers/formulaFuzz.ts` was saved half-written (an unterminated string), and `tsc` stops at it too, so the type check was run with that file and its importers excluded; and all eight browser scripts (nine runs with the GPU one) pass in the light and dark themes through `scripts/run-smokes.mjs`. Browser passes, each in the light and dark themes where it says so: the storage manager (both), a head tuned on text with the real Hub and all-MiniLM-L6-v2 (both), a head tuned on pictures with DINOv2-small (both), a head drawn as a graph (both). The existing smokes were re-run: `fine-tune-ui-smoke`, `builder-handoff-smoke` and `builder-hub-smoke` pass. **The smoke scripts (second pass, same day).** `model-builder-ui-smoke` was not flaky in the page. Its last step waited for `/^stopped/`, which matches two elements (the status line and the log), so it failed there every time once the earlier failures stopped; the earlier failures (a timeout, a layer count after Delete) came while other people's edits made the dev server recompile and reload the page mid-test, which the run could not tell from a failure of the page. Now: the browser set-up, `settle` (blur and move the pointer away from the sidebar), `newEmptyProject`, `visibleText` (the visible one of two matches), `dropFromDisk` and the dev-server check are in [scripts/smoke-helpers.mjs](scripts/smoke-helpers.mjs), used by all eight scripts, so a fix lands in each. A run that fails while the dev server reports a compile error says so and exits 75, and [scripts/run-smokes.mjs](scripts/run-smokes.mjs) waits and runs it again; `SMOKE_DEBUG=1` prints the dev server's messages. `model-builder-ui-smoke` also reads `RESEARCH_THEME` now (it ignored it before, so its earlier "dark" run was a light run). All eight pass in the light and dark themes through the runner.

**Where the environment differed.** `node_modules` is a Windows install and the shell is WSL, so the tools run with the Windows Node (`/mnt/d/Installed/nodejs/node.exe`); see [10.3](#103-other-things-the-reading-turned-up). A dev server for this repo was already running on port 3010 (not started here); the browser passes used it.

## 8. Not in this plan

- Fine-tuning inside the Model Builder as a graph: see the companion plan.
- Provisioning GPUs or scheduling remote jobs.
- Continuing a head-on-encoder model on new rows from the Fine-Tune screen. It is refused with a reason in phase 4; tuning the head again means choosing the encoder again.
- Training a transformer in the browser is **not excluded by a hard limit**, only by size of work: see phase 6.

## 9. Storage manager (Projects module)

**Built 12 October.** [lib/storage/](lib/storage/) and [components/studio/projects/](components/studio/projects/). The design below was followed; **"As built"** notes say where it differs or is not done.

Decision 4. The owner's words: a manage-storage interface in the Projects module that shows exactly which module is taking the most space and exactly what is taking it, and lets them delete what they deem useless. The Deployment plan (4.11) is written against it: it expects a provider interface so Deployment can list and safely delete its own bundles without a screen of its own, the existing 80% warning level, and a confirm step that names what a delete breaks. **No written design for the manager existed anywhere in the repository; this section is that design.**

### 9.1 What the code does today (read, not run)

- Bytes live in four places: **the content-addressed blob store** (OPFS under `dlway/projects/<projectId>/blobs/`, tracked by IndexedDB `blobs` rows `[projectId, hash]` with `size`, `refCount`, `legacy`, `createdAt`, `opfsKey`; [lib/dataHub/storage/opfs.ts](lib/dataHub/storage/opfs.ts)); **the legacy flat store** (OPFS `dlway-datasets/<key>`, no reference counts, referenced by asset metadata `blobKey`, `rowIndexKey`, `inlineSpillKey`, and by `legacy-<key>` blob rows; [lib/dataHub/storage.ts](lib/dataHub/storage.ts)); **IndexedDB records** (`assets`, `datasets`, `versions`, `trees`, `profiles`, `recipes`, `jobs`, the `pipeline*` / `nodeRuns` / `nodeAttempts` / `runEvents` / `assetSnapshots` stores, the `research*` stores and `kv`; [lib/idb/schema.ts](lib/idb/schema.ts)); and **`localStorage`** (the project index, with each browser-only project's file contents in `SavedSession.fileContents`).
- About 25 call sites write blobs (datasets and their versions, models, export bundles, fitted preprocessing, pipeline packages, research documents, figures and runs, Hugging Face imports, transforms, the Structure Manager). Do not enumerate them in the manager; find what owns a blob by scanning (9.2).
- **The existing [StorageManager.tsx](components/studio/datahub/StorageManager.tsx)** is a raw list of legacy flat-store keys with a quota bar (warning at 80%), a "clean up orphaned files" button and a job that runs `gcProject`. It cannot say what a file is. The Projects manager replaces it or links to it; decide when building.
- Safe deletion already exists in pieces: `removeVersions` and [lib/pipelines/catalogue/compaction.ts](lib/pipelines/catalogue/compaction.ts) (old dataset versions, with a check of what refers to each), `planRunPrune` / `pruneRunHistory` / `deleteRuns` ([lib/pipelines/runs/store.ts](lib/pipelines/runs/store.ts)), `deleteDefinition` (a pipeline with its revisions and runs), `deleteResearchSession` (with blob release), `removeAsset`, and `clearBlobReferences` + `gcProject`.

### 9.2 Defects found that the manager depends on

1. **`datasetStore.removeDataset` frees no bytes.** Its comment says the blobs are "reconciled independently", but nothing does that: the only callers of `clearBlobReferences` / `releaseBlob` / `gcProject` are `removeVersions`, archive-to-disk, bundle import, the Hugging Face import, and research. Deleting a dataset permanently from the Data Hub's Trash leaves its files in the project's blob store. **Fix first**, mirroring `removeVersions`: collect the hashes of the removed trees' rows (`assetBlobRefs`), drop those a remaining tree still uses, `clearBlobReferences` for the rest, then `gcProject`. Add a test (the existing dataset store tests use `fake-indexeddb` and the OPFS shim).
2. **A model's blob can carry more references than the project has assets.** `registerBrowserModel` always calls `saveModelArtifact` (a `putBlob`, which bumps the reference count on identical content) and then, with `reuseExisting`, may return the existing asset without adding a new one. So deleting a model asset and calling `releaseBlob` once can leave the count above zero and the bytes for ever. Delete a model with: remove the asset, check that no other record in the project names the hash, `clearBlobReferences`, `gcProject`.
3. **`deleteProject` leaves records behind.** It removes the manifest, the research data, the legacy flat blobs the assets name, and (through `deleteResearchProject`) the project's whole OPFS tree, but not the project's rows in `datasets`, `versions`, `trees`, `blobs`, `profiles`, `recipes`, `jobs`, or the `pipeline*` stores. They are small, but they are never reclaimed and would show in the manager as unexplained usage. Consider removing them there, or listing "left over from deleted projects" in the manager.
4. A Fine-Tune run keeps `tunedModelAssetId` after its model is deleted, so "Use in Deployment" does nothing. `viewFromAsset` in [components/studio/finetune/runView.ts](components/studio/finetune/runView.ts) should treat a missing asset as not kept.
5. [lib/pipelines/runtime/resultCache.ts](lib/pipelines/runtime/resultCache.ts) keeps a result cache per pipeline (`clearResultCache` is called by `deleteDefinition`). Where it keeps its bytes was not read; find out before claiming the manager measures everything.

**Outcomes of 9.2 (12 October):** 1, fixed, and a second defect of the same function found and fixed (it removed a file list another dataset shared). 2, fixed with `deleteBrowserModel`. 3, fixed in `lib/storage/projectRecords.ts`, which `deleteProject` calls. 4, fixed in `viewFromAsset`. 5, read: the result cache holds references in small `kv` rows and no bytes; the manager measures those rows with the pipeline they belong to.

### 9.3 Design

**Library, `lib/storage/` (new, no React):**

- `types.ts`: `StorageModule` (`dataHub`, `prepFlow`, `modelBuilder`, `fineTune`, `pipelines`, `research`, `dashboard`, `deployment`, `code`, `other`, with labels and the Studio view each opens), `StorageItem` (`id`, `module`, `kind`, `title`, `subtitle`, `bytes`, `frees`, `createdAt`, `updatedAt`, `usedBy`, `target`, `actions`, `keep?`), and the report shape.
- `providers.ts`: `registerStorageProvider({ id, module, scan(projectId), describeDelete(item), deleteItem(item) })`. The built-in providers are the ones in 9.5. **Deployment registers its own later** (`lib/deploy/storage.ts`, per its plan) and the manager never touches a bundle's files directly.
- `scan.ts`: `scanProjectStorage(projectId, { signal, onProgress })`. On demand only (when the Storage view opens), yielding to the UI between batches.
- `dependents.ts`: what refers to an id, generalised from `findReferences` in compaction.ts (it scans pipeline definitions, revisions, run node results and asset metadata as text, since an id is unique enough that finding it anywhere is a reference). Compaction keeps its own copy; leave it.
- `actions.ts`: `describeDeletion(projectId, target)` returns the dependents and the bytes that would be freed; `deleteItem(projectId, target)` calls the existing safe function for the kind (9.5) and then `gcProject`.
- `cacheStorage.ts`: the origin-wide Cache Storage inventory (9.6).

**Measurement (decided):**

1. Blob rows for the project from the `blobs` store (range `[projectId, ""]` to `[projectId, "￿"]`, as `gcProject` does).
2. Owners of each blob hash: the `trees` rows of each version's file list via `assetBlobRefs` ([lib/dataHub/bundle/format.ts](lib/dataHub/bundle/format.ts)), mapped file list to version to dataset; and, for everything else, a match of `/(sha256|mrkl)-[0-9a-f]{64}/` over each record's JSON (assets, pipeline stores, research stores, `kv` rows with this `projectId`). Scanning for the hash is what keeps this correct for writers nobody remembers. The same pass measures each record's size (JSON length; say "about").
3. Legacy flat-store files counted once, through the `legacy-<key>` blob rows and the asset metadata keys; sizes from `listBlobs()`.
4. A blob nobody refers to is **Unused files**: reclaimable with `clearBlobReferences` + `gcProject`.
5. Browser-only project files from the saved session (`fileContents`), as the `code` module, **view-only** (they are the owner's work; link to the Explorer).
6. Origin total from `navigator.storage.estimate()` and `persisted()` ([lib/dataHub/quota.ts](lib/dataHub/quota.ts), `storageEstimate()` in opfs.ts); whatever the scan does not explain is shown as "Other, in this browser", not hidden.

**Two numbers per item.** `bytes` is what it holds, counting a shared file in full; `frees` is what deleting it gives back (files nothing else uses, plus its own records). A module's total counts each blob once, so the modules add up to the project's total. A blob shared across modules (rare) goes to the first module in priority order and appears under the other as "also in …".

**As built (9.3).** `types.ts`, `usage.ts` (the arithmetic, pure: who names what, `bytes`, `frees`, modules that add up, the "Unused files" item), `providers.ts` (`registerStorageProvider`, the surface Deployment registers on), `scan.ts` (reads, yielding to the UI, and a blob table that includes the old flat store's files), `actions.ts` (`describeDeletion`, `deleteStorageItem(s)`), `dependents.ts` (what refers to an item, in words), `cacheStorage.ts`, `projectRecords.ts`, and built-in providers for datasets, pipelines, research, the project's small records and the project's files, and every other asset (with trained models as their own kind). A provider reports the files an item names and the bytes it holds; the manager works out what is shared, so no provider has to know about another. After any delete, the manager rescans, lets go of exactly the files the deleted item named that nothing now names, sweeps, and (for a file under the old flat store's key, which every project shares) runs that store's own cross-project sweep. **Differences from the design:** only the open project can be deleted from (the dataset store, research and pipelines all work on the project that is open, and research needs its write lock); another project can be looked at. Research papers are split three ways (read by one session, by several, by none) so `frees` stays true. A dataset's older versions are removed by compaction's own plan, but the screen does not list the reasons each remaining version stays.

### 9.4 Screen

In the Projects module ([components/studio/Projects.tsx](components/studio/Projects.tsx)): a Projects / Storage switch in its header, and a new `components/studio/projects/StorageView.tsx` on the shared kit (`datahub/ui/hub.tsx`).

- **Top:** the browser's usage against its quota (warning at 80%, the same level `isNearQuota` uses), whether storage is persistent with a button to ask (`navigator.storage.persist()`), and the project picker (the open project by default).
- **Modules:** one bar per module, largest first, each with its bytes, its share, and a count of items.
- **Open a module:** its items largest first with size, `frees`, age, what uses it, and Delete. Select several and delete together. Datasets show their old versions with "remove old versions" (compaction's plan, with its reasons each version stays). Pipelines show their run history with "keep the newest N" (`planRunPrune`).
- **Unused files** and **Downloaded encoder models** (9.6) as rows of their own.
- **Confirm:** names the item, the bytes freed, and everything that refers to it ("used by the pipeline X, a model trained on it"). The owner decides; the manager does not block, except where a function already refuses (a running pipeline).
- "Clean up unused files" runs inline; the Data Hub's job-based clean-up is not needed.

### 9.5 What each kind uses to delete

| Kind | Delete with | Note |
| --- | --- | --- |
| Dataset | `useDatasetStore.removeDataset` | After defect 1 is fixed. Needs the dataset store loaded for the project (`ensureDatasetStoreLoaded` in `lib/pipelines/assets`). |
| Old dataset versions | `planCompaction` / `applyCompaction` | Already checks pins, pipelines, runs and other assets. |
| Trained model (browser) | New helper in `lib/ml/` | Defect 2. Does not touch the model's training-run record. |
| Pipeline | `deleteDefinition` | Refuses while a run is active. |
| Pipeline run history | `planRunPrune`, `pruneRunHistory`, `deleteRuns` | Never removes the run holding an incremental step's position. |
| Research session | `deleteResearchSession` | Releases the papers' blobs. |
| Any other asset | `removeAsset`, then free its blob if no other record names the hash | Model graphs, generated code, recipes, bundles, reports. |
| Unused files | `clearBlobReferences`, `gcProject` | |
| Downloaded model | `caches.delete` / `cache.delete` | Origin-wide. |

### 9.6 Downloaded encoder models

Phase 4 makes the browser download encoders (tens to hundreds of MB), cached by transformers.js in Cache Storage under the key `transformers-cache` (`env.cacheKey` in `@huggingface/transformers` 4.2.0; it uses the Cache API when available). That is not per project and not in the blob store, so it needs its own section: group the cached responses by Hub repo (the URL is `https://huggingface.co/<repo>/resolve/<revision>/<file>`), take sizes from `Content-Length` and fall back to the body's size, and offer to delete one model's files. Say that other projects' models may use the same encoder, and that it is downloaded again the next time it is needed.

**As built (9.4 to 9.6).** The Storage tab beside Projects: the browser's use against its quota (80% warning, a "Keep my data" button for `persist()`), one bar for each module, the items of the chosen module largest first with `holds` and `frees`, multi-select, items under 1 KB folded away, "Open" into the owning module, a confirm that names what refers to the item and what it gives back, and the downloaded encoders as their own card. Items nothing can delete (your files, the Studio's records) show a lock and say why. **Not built from 9.4:** the "remove old versions" list that shows each remaining version's reasons, and the Data Hub's older `StorageManager.tsx` is still there beside it.

### 9.7 Verification

**Done (12 October).** [__tests__/lib/storage/manager.test.ts](__tests__/lib/storage/manager.test.ts): a project with two datasets that share a file, a model, a pipeline with seven runs, a research session with a stored paper, a file nothing names, and your own file; the modules add up to the total; each delete (a dataset, a model, a research session, a pipeline, the unused files, a run history trimmed to its newest, a dataset's old versions) gives back exactly the file bytes the item said, read from the `blobs` rows and the OPFS files afterwards; a running pipeline, a view-only item, an action an item does not offer and a project that is not open are each refused with a reason. [usage.test.ts](__tests__/lib/storage/usage.test.ts) covers the arithmetic alone, [cacheStorage.test.ts](__tests__/lib/storage/cacheStorage.test.ts) the encoder cache, and [projectRecords.test.ts](__tests__/lib/storage/projectRecords.test.ts) a deleted project's rows. The defect tests fail on the old code. The browser pass ([scripts/storage-ui-smoke.mjs](scripts/storage-ui-smoke.mjs), both themes) builds two tables with the same file and a trained model through the UI, opens Projects then Storage, checks the bars and the "shares files with" tags, deletes the model, then one of the tables (the file the other uses stays), and checks the list follows. **Not checked:** that the browser's own reported usage falls (headless Chromium reports it in coarse steps), so the check is on the list and on the blob rows instead.

## 10. Where to pick up

For whoever continues, on another account or machine. Everything is uncommitted.

### 10.1 First

1. Run `tsc --noEmit` and `vitest run` (with the Windows Node, see 10.3). On 12 October both were clean: 4,846 tests passing, none failing.
2. Read 7.4, then phase 4, then section 9, then the companion plan's 5.1.
3. The working tree holds other people's uncommitted work as well (about a thousand files differ from the index, mostly line endings; `git diff --ignore-cr-at-eol` shows the real changes). What this work added is mostly new files: `lib/storage/`, `lib/fineTune/head/`, `lib/ml/encoders.ts`, `components/studio/projects/`, `components/studio/finetune/HeadPanels.tsx` and `useHeadTune.ts`, their tests under `__tests__/`, and the smoke scripts (`storage-ui-smoke`, `head-tune-ui-smoke`, `head-tune-images-smoke`, `head-graph-ui-smoke`, the shared `smoke-helpers.mjs` and the runner `run-smokes.mjs`). The existing files it changed are listed by `git status`; the notable ones are `lib/dataHub/store/datasetStore.ts`, `lib/ml/browserModels.ts`, `lib/ml/inferencePipeline.ts`, `lib/ml/standaloneExport.ts`, `lib/fineTune/*`, `components/studio/Projects.tsx`, `components/studio/Deployment.tsx`, `components/studio/builder/` (`hubGraph.ts`, `validation.ts`, `useBuilderGraph.ts`, `BuilderCanvas.tsx`, `tfCodeGenerator.ts`, `templates.ts`, `dialogs.tsx`, `editorState.ts`) and `lib/project-store.ts` (one call in `deleteProject`).

### 10.2 What is left

Decided on 13 October: **Path C** (phase 5) is built; the **browser LoRA spike** (phase 6) is held. Fixed-cap storage was decided against. [remaining_and_held_out.md](remaining_and_held_out.md) is the short list of what is held, waiting for a decision and not done.

Not done, in the order it would most likely be wanted:
1. **Deployment's storage provider, for bundles and releases** (the Deployment plan, phase 2). **Done** (13 October, `lib/deploy/storage.ts`): bundles and releases are listed in the manager, trimmed there, and a build that would not fit is refused. The pipeline packages are listed under Deployment too (7.4).
2. **Explain for a head on an encoder. Done for a head on a TEXT encoder (20 November 2026), by word.** Explain now lists such a model as "Head on a text encoder" and opens a panel of its own instead of the table screen: the person writes or picks a text, each word is left out in turn, and every word is marked by how far the chance of the class moves ([lib/ml/explain/words.ts](lib/ml/explain/words.ts), [textHead.ts](lib/ml/explain/textHead.ts), [WordsPanel.tsx](components/studio/ml/explain/WordsPanel.tsx)). It is leave-one-out and says it is not SHAP (the effects do not add up, and two words that matter only together each show less). Up to 80 words, at least 2. Checked by [__tests__/lib/explain/words.test.ts](__tests__/lib/explain/words.test.ts) (10 tests: the arithmetic, and the whole path with a real saved head, real TF.js and a stand-in encoder) and by `node scripts/explain-words-ui-smoke.mjs` in a browser with the real encoder (trains a head in Model Builder, then explains a positive and a negative sentence). **Not done:** a head on a *picture* encoder (the useful explanation is a region of the picture, a new method), a head that predicts a number, and a pipeline step that *starts from* an encoder head (to train it further), which still has no meaning for one.
3. **A folder of pictures added through the Add data wizard cannot be tuned: said, not fixed.** Verified in a browser (the picture smoke does it): the wizard recognises an ImageFolder ("2 class-labeled subfolders") and keeps it as one dataset of files (kind `manifest`, for the Structure manager); it makes no table, so Fine-Tune and the Model Builder, which read a `media_ref` manifest, find nothing ("No table is loaded"). A folder **dropped on the library page** goes through the older media import and does make that table, with the class read from each picture's folder. Fine-Tune's dataset card now says this when a picture encoder is chosen and the project holds such a folder, and the Fine-Tune docs name the route that works. What is not done, and is the Data Hub's to decide: whether the wizard should offer the table too (an action beside the Structure manager's Manifest tab, writing the `media_ref` / `label` table from the files and the folder roles; `deriveClassLabels` already reads the classes), or the library drop and the wizard should be one path. The Data Hub's own folder docs ("One folder, one dataset") describe the tree, which is the wizard's and Add folder's behaviour and not the library drop's.
4. **Pictures in the Model Builder's head graph** (the graph's Text input is text only), and a hidden-layer unit count check that is smarter than the ordinary one for a head.
5. **Encoder speed: what is still open.** Pictures at full precision now run on the GPU (7.4). Not done: a GPU path for anything else (measured, and not worth it: a text encoder is too small for the card to pay and a quantized one is slower there than on the processor); **fp16** weights (half the fp32 download, but need the `shader-f16` feature, and not measured); larger picture encoders (ViT-base) and a GPU with less memory than this one's 6 GB; and the **text encoder's own speed** on the processor, which is about 100 texts a second quantized and was not changed.
6. **Persisting embeddings** across sessions (they are kept for the session only), which would add a line to the storage manager's encoder card.
7. **The storage manager's polish, what is left:** retiring the Data Hub's older `StorageManager.tsx` or pointing it at the new one (a Data Hub decision: it also offers a background "reconcile" job and the job history, and the `gc` job handler names it as its only caller); deleting from a project that is not open (each module's delete works on the open project, and research needs its write lock); and a clear action for an item whose files are not in browser storage (`missingFiles` is shown, with no repair: what repair means differs by kind, a file to add again, a package to build again, a model to train again, so it is a per-module action and not one button).

### 10.3 Other things the reading turned up

- **The shell is WSL and `node_modules` is a Windows install.** The Linux Node fails on a missing `@rollup/rollup-linux-x64-gnu`. Run the tools with the Windows Node (`/mnt/d/Installed/nodejs/node.exe node_modules/vitest/vitest.mjs run`, and the same for `typescript/bin/tsc`, `eslint/bin/eslint.js`, and the `scripts/*-smoke.mjs` files, which use Windows Edge through `.research-validation/browser`). `tsc` takes about 20 seconds that way and 3.5 minutes under the Linux Node. Do not change `node_modules` to get Linux binaries.
- A dev server for this repository was running on port 3010 (started by someone else; a second `next dev` refuses to start in the same directory). WSL cannot reach it; the Windows Node and PowerShell can. Pass `RESEARCH_TEST_URL=http://localhost:3010/studio/projects` and `WSLENV=RESEARCH_TEST_URL:RESEARCH_THEME` to the scripts.
- **The smokes run against a live `next dev`.** Anyone saving a file makes it recompile; a half-written file fails to compile ("Unterminated template"); a change to a shared module reloads the page and drops the screen's state (Fine-Tune went back to its setup screen in the middle of a run). That is the usual reason for a smoke that fails at a different step each time: check `SMOKE_DEBUG=1` output (`turbopack-connected` counts page loads; `building` counts rebuilds) before suspecting the test. Two more things about driving the browser: "Browse files" opens the browser's native picker where there is one, so the helper removes `showOpenFilePicker`; and after a DevTools-protocol drop the tab swallows every later click, so `dropFromDisk` drops in a second tab and reloads the first.
- The app shell's sidebar stays open over the page while it has keyboard focus, so a click on a left-hand control right after a click on the sidebar can be intercepted. In a script, blur the active element and move the pointer away first (`document.activeElement.blur()`).
- Radix's AlertDialog has the role `alertdialog`, not `dialog`; a confirm in the storage manager is found with the first.
- A test that opens a project and touches Research must close it in `afterEach` (`setActiveProjectId(null)`), or the next test's project queues behind the first one's Web Lock and sees `LOCK_LOST`.
- A later non-epoch `dlway.reportMetrics` in a run through the shared run console ([lib/studio/runConsole.ts](lib/studio/runConsole.ts)) **replaces** `run.result`. The starting-weights report (`kind: "warmStart"`) is read from it by [lib/ml/modelSaving.ts](lib/ml/modelSaving.ts); do not add another non-epoch report to builder-generated code without moving that.
- Tools habits that bit: heredocs mangle backslashes and nested template literals, so write patch scripts with the file tools; many files are CRLF in the working tree and LF in the index, and a patch that rewrites a file must keep each file's own line endings.
- The Hub's model API returns file sizes only with `?blobs=true`.

### 10.4 Reminders for the owner

Nothing is waiting on you for Path C; the browser LoRA spike is held (see [remaining_and_held_out.md](remaining_and_held_out.md)), and the Data Hub's wizard-versus-library-drop question (10.2, item 3) is the one open decision. The head tuner reads up to 20,000 rows and a head graph up to 5,000; if either limit feels wrong, `HEAD_MAX_ROWS` and `HEAD_GRAPH_MAX_ROWS` are where they live.
