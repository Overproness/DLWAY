# Fine-Tune module plan

**Status:** Phases 0 to 3 are implemented (6 October 2026), along with bounded loading of datasets too large for the registry. Phase 4 (head-only tuning on a frozen encoder) and phase 5 (LoRA on an attached kernel) are not started; each waits on a decision in section 6. The text below is the plan as written, before the work.

**Repository reviewed:** DLWAY Web Studio, 6 October 2026 (`main` at `5422057`).

**Companion plan:** [finetune_model_builder_integration_plan.md](finetune_model_builder_integration_plan.md) covers how fine-tuning and the Model Builder meet. This plan covers the Fine-Tune module itself.

**Objective:** Make fine-tuning work for the person who opens the module today, then make it a complete tool: pick a base model, pick data, see whether and how it can be tuned here, run it with live results, compare the result with the base, and use the new model elsewhere in DLWAY.

**Navigation:** [What is wrong today](#2-what-is-wrong-today) · [Target design](#3-target-design) · [Phases](#4-phases) · [Verification](#5-verification) · [Decisions needed](#6-decisions-needed)

## 1. Summary

The module does not work for most people because there is nothing to fine-tune. A model trained in the Model Builder is only saved when a project folder is open; without one, the save is skipped, and the module's list says "No saved models yet — train one in Model Builder first" straight after training one. Everything else in the module sits behind that list or behind a Hugging Face search that needs a live DLWAY session.

The plan has six phases. Phase 0 removes the blockers and is the only part needed for the module to "work". Phases 1 and 2 turn it into one reliable engine with a proper screen. Phases 3 to 5 extend what can be tuned: better Hugging Face support, tuning a new head on a frozen pretrained encoder in the browser, and running LoRA on an attached kernel.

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
| B. New head on a frozen encoder | A Hub embedding or classification model that transformers.js can run | In the browser: encoder embeds the rows once, a small TF.js head trains on the embeddings | A DLWAY model that names its encoder and holds the head | 4 |
| C. LoRA on a kernel | Any Hub model | On an attached Jupyter or Kaggle kernel, as a background job the screen polls | Adapter weights fetched back as a project asset | 5 |
| D. Export | Any Hub model, or a project model that cannot run here | Not run by DLWAY | A script or notebook bundle | 0, improved in 3 |

Path B is the honest in-browser answer for Hub models: transformers.js can run an encoder but cannot back-propagate through it, so only a head is trained. The screen calls it "head only" and says so.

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

- Embed the dataset's text or image column with a transformers.js encoder, in a worker, with progress, caching embeddings by model and dataset version.
- Train a TF.js head on the embeddings with the phase 1 engine.
- Save a model that names its encoder and holds the head, and teach Deploy to run the pair.

**Done when:** a text classifier is tuned on a few hundred rows in the browser and runs in Deploy. Limits (rows, model size, time per row measured on the device) are shown before starting.

### Phase 5: LoRA on an attached kernel

- Start the script as a background process on the kernel and poll a metrics file, so a run outlives the 120 to 290 second stream.
- Live chart and log from the polled metrics; Stop interrupts the process.
- Fetch the adapter back as a project asset. Running it in Deploy needs the base model on the kernel as well, which is its own piece of work.

**Depends on:** how long a Kaggle or Jupyter kernel stays up unattended. If a run cannot survive the tab closing, the screen has to say so.

## 5. Verification

- **Unit:** `plan.ts` findings for each data problem; `run.ts` with a fake worker; record shapes; the script generator's output for each task.
- **Browser smoke, new:** `scripts/fine-tune-ui-smoke.mjs`, in the style of the Model Builder's: train, tune, reload, find the tuned model in Fine-Tune and Deploy, with no folder. A second pass with a folder once a folder can be stood in for in a headless browser (an OPFS directory crashed the page when tried on 6 October).
- **Signed-in pass:** Hub search, a gated model, script export, on the QA account.
- **Regression:** the Model Builder smoke and the pipelines fine-tune step tests keep passing after phase 1 moves the engine.

## 6. Decisions needed

1. **Phase 0 scope.** Saving every trained model changes the Code editor's runner. Is that acceptable as the fix, or should saving stay folder-only with an explicit "Keep this model" button after a run?
2. **Path B.** Is head-only tuning in the browser worth building, given it is the only way a Hub model can be tuned without leaving DLWAY or attaching a kernel?
3. **Path C.** Is running on an attached kernel in scope, given the kernel limits, or should Hub models stay export-only?
4. **Storage.** Browser-stored models count against the origin's quota. Should there be a per-project cap or a clean-up screen before phase 0 ships?

## 7. Not in this plan

- Fine-tuning inside the Model Builder as a graph: see the companion plan.
- Training transformer weights in the browser. No runtime available to the Studio can do it.
- Provisioning GPUs or scheduling remote jobs.
