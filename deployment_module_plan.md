# Deployment module plan

**Status:** Phases 0 and 1 are built and tested (13 October 2026), and phases 2 and 3 (16 October). Phase 3 was tested against stand-ins for Hugging Face and GitHub, and its note lists what only a real account can show. Phase 4 was built the same day and run for real in Python, apart from the attached-kernel link, a real Streamlit or Hugging Face deploy and `docker build`, which its note lists. Phase 5 (raw values) was built the same day; its held-out scoring and a full end-to-end run through a real pipeline were added on 17 October (see "Follow-up" under its note), and the second of them found that a model a pipeline trained could not find its preparation at all. Phase 6 (Hugging Face models) was built the same day and run for real in Edge, on the processor and on this machine's graphics card, with a phone-sized touch screen; a real phone, a real Space and a real account are what it leaves (its note lists them). Phase 7 (ONNX) was built on the same day and run for real in Edge and in a Python with no TensorFlow installed; its note lists what was left. Phase 8 (automation) was built on the same day; its note lists what it was not run against. Phase 9 is the list of things for after launch, each to be planned when it is reached, and none of it is built. Written on 7 October 2026. The decisions in [section 8](#8-decisions) were answered on 10 October 2026, in two rounds, and are folded into the text below. The plan is kept as written, and each finished phase has a **Built** note at its head that says what was done, where it differs from the plan, and what was left.

**Repository reviewed:** DLWAY Web Studio, `main` at `5422057` on 7 October. File and line references were checked again on 10 October at `ab513db`, and those that had moved are corrected. Phases 0 and 1 were built on 13 October against `781e8c8`.

**How the findings were checked:** By reading the code on 7 October. On 13 October the fixes for the first findings were run in a browser: [scripts/deploy-ui-smoke.mjs](scripts/deploy-ui-smoke.mjs) trains models in the Studio and exports their pages, and [scripts/deploy-bundle-smoke.mjs](scripts/deploy-bundle-smoke.mjs) opens built bundles from a plain static server and from disk. The findings themselves were not reproduced before they were fixed (see the Phase 0 note).

**Objective:** Make Deployment the place where a trained model becomes something other people can use: a web page, a widget on the developer's own site, a Streamlit or Gradio app, or an API. The app is built from the model without configuration, checked, and published with one click.

**Navigation:** [Summary](#1-summary) · [What is wrong today](#2-what-is-wrong-today) · [Rebuild or upgrade](#3-rebuild-or-upgrade) · [Target design](#4-target-design) · [Feature catalogue](#5-feature-catalogue) · [Phases](#6-phases) · [Verification](#7-verification) · [Decisions](#8-decisions) · [Limits and risks](#9-limits-and-risks) · [Not in this plan](#10-not-in-this-plan)

## 1. Summary

**Rebuild or upgrade.** Rebuild the screen and everything that generates exported files. Keep how models are stored, listed and linked to their runs. Confirmed on 10 October. [Section 3](#3-rebuild-or-upgrade) lists each file.

**Why the module does not work today.** Three of the sixteen findings in section 2 explain most of it:

- A binary classifier can never be deployed. The check wants one score per class name. The Model Builder gives a binary model one output and two class names, so the check fails, and the playground and the export only appear after it passes.
- No model carries the preprocessing it was trained with. A model trained on PrepFlow output asks the visitor for scaled and encoded values, in number boxes, and a blank counts as 0.
- "Live" means one all-zero input ran in this tab. Nothing is published, nothing is recorded, and the state is gone on reload.

**What the plan builds.** Three things carry the whole design:

1. A **signature** for every model: what a person enters (fields, an image, text, audio) and what comes back (classes, a number, an image). It is worked out from the model, its training run and its dataset, and the person reviews it once. The website's form, the Streamlit widgets and the API's request format are all generated from it.
2. One **runtime**: a small script that loads a model with its signature and makes predictions. The Studio's playground, the preview, the exported website and the embeddable widget all run this one script, so what is tested is what ships. Python apps get a one-file twin, held to the same answers by test cases that travel with the model.
3. A **deployment** record: which model version, which signature, which app, where it was published, and every release of it.

**What a person can make from one model:**

| Output | Where the model runs | For | Hosting cost |
| --- | --- | --- | --- |
| Web app (a ready-made site) | The visitor's browser | Anyone with the link | Free on static hosting |
| Widget and JavaScript module | The visitor's browser, inside the developer's own site | Developers | None beyond their site |
| Streamlit or Gradio app | A server | Python-first users | Free on Streamlit Community Cloud. Hugging Face needs a paid plan |
| REST API with a Dockerfile | A server | Other programs | Whatever host they choose |
| Model files with a model card | Wherever they are taken | TF.js users, ONNX users after phase 7 | None |

DLWAY hosts none of these (decided 10 October). A published app lives in the person's own Hugging Face or GitHub account, or wherever they take the files.

**Order of work.** Each phase ships on its own. Sizes are my rough relative estimates.

| Phase | Ships | Size |
| --- | --- | --- |
| 0 | Today's module made honest and working for binary and multi-output models. **Built 13 Oct** | Small |
| 1 | Signature, runtime, bundle format, records. No new screen. **Built 13 Oct** | Large |
| 2 | Artboards first, then the new screen, the web app with inputs chosen by model type, download, widget, bundle trimming shown in the Projects storage manager. **Built 16 Oct** | Large |
| 3 | Sign in with Hugging Face. One-click publish to a static Space, a model repository and GitHub Pages. Releases and rollback. **Built 16 Oct, not yet tried on a real account** | Medium |
| 4 | Streamlit, Gradio, FastAPI and notebook apps, running the model on Keras. **Built 16 Oct; run locally, not on a real Streamlit or Hugging Face host** | Medium to large |
| 5 | Visitors enter raw values: the fitted preprocessing travels with the model. **Built 16 Oct; held to the real transforms, and (17 Oct) run through a real pipeline's lineage and scored on held-out rows** | Medium to large |
| 6 | Hugging Face Hub models with a proper app per task. **Built 16 Oct; run in desktop Edge with phone emulation, not on a phone or a real Space** | Medium |
| 7 | ONNX export, which Python apps then move onto. Quantised weights, imported model files | Large |
| 8 | Pipelines publish deployments. Copilot and command palette | Small to medium |
| 9 | After launch: feedback, monitoring, explanations, classical models, kernel models | Open |

**Decisions.** All seven were answered on 10 October 2026, and a second round the same day settled what the first left open. [Section 8](#8-decisions) records each answer and what it changed in this plan, and lists the two things the plan now needs from outside itself.

## 2. What is wrong today

### 2.1 What exists

| Piece | Where | What it does |
| --- | --- | --- |
| The view | [components/studio/Deployment.tsx](components/studio/Deployment.tsx) | Three tabs (models you trained, a Hub model, pipeline packages), then modality selects, a Validate button, a playground and an export button. One 905-line component. |
| Running a model | [lib/ml/inferencePipeline.ts](lib/ml/inferencePipeline.ts), [lib/ml/postprocessing.ts](lib/ml/postprocessing.ts), [lib/ml/preprocessing/imagePreprocess.ts](lib/ml/preprocessing/imagePreprocess.ts), [textPreprocess.ts](lib/ml/preprocessing/textPreprocess.ts), [tabularPreprocess.ts](lib/ml/preprocessing/tabularPreprocess.ts) | Turns an image, text or a row of numbers into a tensor, runs TF.js on the main thread, formats the first output. |
| The check | [lib/ml/deploymentValidation.ts](lib/ml/deploymentValidation.ts) | Runs one all-zero input (or the word "test" for a Hub model) and judges the output's shape. |
| Hub models | [lib/ml/huggingFacePipeline.ts](lib/ml/huggingFacePipeline.ts), [components/studio/deployment/HFModelBrowser.tsx](components/studio/deployment/HFModelBrowser.tsx) | Loads a transformers.js pipeline for one of 14 tasks and calls it with one input. |
| Exported page | [lib/ml/standaloneExport.ts](lib/ml/standaloneExport.ts), `buildHFStandaloneHtml` in the view | One HTML file built from string lines. The model is embedded as base64. |
| Pipeline packages | [lib/pipelines/adapters/buildPackageAdapter.ts](lib/pipelines/adapters/buildPackageAdapter.ts), [lib/ml/deploymentPackages.ts](lib/ml/deploymentPackages.ts), [lib/ml/packageSmokeCheck.ts](lib/ml/packageSmokeCheck.ts), [components/studio/deployment/PipelinePackages.tsx](components/studio/deployment/PipelinePackages.tsx) | A pipeline step that smoke-checks a model, honours a quality gate, and stores the exported page, the model file and a manifest as a `deploymentConfig` asset. |
| Model storage | [lib/ml/modelArtifact.ts](lib/ml/modelArtifact.ts), [lib/ml/browserModels.ts](lib/ml/browserModels.ts), [lib/ml/modelArtifactStore.ts](lib/ml/modelArtifactStore.ts), [lib/ml/modelRegistry.ts](lib/ml/modelRegistry.ts), [lib/ml/modelSaving.ts](lib/ml/modelSaving.ts) | Every trained model is kept, in the project folder or in browser storage, and linked to its run, graph and dataset. This part is sound. |

### 2.2 Findings

All sixteen were read in the code.

| # | Finding | Evidence | Effect |
| --- | --- | --- | --- |
| F1 | **A binary classifier cannot be deployed.** The check requires as many scores as class names. A binary model from the Model Builder has one sigmoid output and two class names. | [deploymentValidation.ts:45-49](lib/ml/deploymentValidation.ts#L45-L49), [tfCodeGenerator.ts:432](components/studio/builder/tfCodeGenerator.ts#L432), [tfCodeGenerator.ts:1044](components/studio/builder/tfCodeGenerator.ts#L1044). The playground and export render only once the check passes: [Deployment.tsx:768](components/studio/Deployment.tsx#L768), [:869](components/studio/Deployment.tsx#L869). | "Expected 2 class scores, got 1", and nothing further can be done with the model. The pipeline's check accepts the same model ([packageSmokeCheck.ts:43](lib/ml/packageSmokeCheck.ts#L43)), so the two disagree. |
| F2 | **"Live" is not a deployment.** Passing the check shows a Live badge, logs "Deployed … validated and live" and raises the account's `modelsDeployed` count. Training a model in the Code editor raises the same count. | [Deployment.tsx:445-450](components/studio/Deployment.tsx#L445-L450), [CodeEditor.tsx:1485-1486](components/studio/CodeEditor.tsx#L1485-L1486). All of the view's state is component state. | Nothing is reachable by anyone else. Settings shows "Models deployed" as a count of training runs and checks. A reload forgets the chosen model, its modality correction and the result. |
| F3 | **No model carries its preprocessing.** The artifact has a `prepFlow` field and the playground would apply it, but the worker's `saveModel` never passes one and nothing else sets it. The form is number boxes only, and a blank or non-numeric value becomes 0. | [tfjs-worker.js:486-494](public/tfjs-worker.js#L486-L494), [inferencePipeline.ts:69](lib/ml/inferencePipeline.ts#L69), [Deployment.tsx:479](components/studio/Deployment.tsx#L479), [tabularPreprocess.ts:12](lib/ml/preprocessing/tabularPreprocess.ts#L12). | A model trained on scaled or one-hot-encoded data asks a visitor for those prepared values. Category columns cannot be entered at all. A missing value silently changes the prediction. |
| F4 | **The exported page is not the playground.** Inference is written three times: TypeScript for the playground, JavaScript string lines for the exported page, and worker scripts for pipelines. The exported page has no preprocessing step. | [standaloneExport.ts:29-148](lib/ml/standaloneExport.ts#L29-L148), [inferencePipeline.ts](lib/ml/inferencePipeline.ts), [lib/pipelines/ml/predictRows.ts](lib/pipelines/ml/predictRows.ts). | What was tried in the Studio is not what is shipped, and each fix has to be made three times. |
| F5 | **Binary and multi-output results are shown wrongly.** Only the first output is formatted, and a single sigmoid score is labelled `class_0`. | [postprocessing.ts:41](lib/ml/postprocessing.ts#L41), [:47](lib/ml/postprocessing.ts#L47), [standaloneExport.ts:105](lib/ml/standaloneExport.ts#L105). [lib/ml/predictions.ts](lib/ml/predictions.ts) decodes both correctly for pipelines and is not used here. | A two-head model shows one head. A binary model shows a made-up label. |
| F6 | **Hub tasks that need more than one input cannot be used, and object detection cannot be checked at all.** The check calls every pipeline with the word "test"; the playground has one text box or one file. Object detection's output is "unknown", which disables the Validate button, and the selects that would correct it are disabled for Hub models. | [deploymentValidation.ts:18](lib/ml/deploymentValidation.ts#L18), [:85](lib/ml/deploymentValidation.ts#L85), [huggingFacePipeline.ts:49](lib/ml/huggingFacePipeline.ts#L49), [Deployment.tsx:717](components/studio/Deployment.tsx#L717), [:760](components/studio/Deployment.tsx#L760). | Zero-shot classification (needs labels), question answering (needs a question and a context) and zero-shot image classification fail or mislead. Object detection is listed and unreachable. **Closed in phase 6:** every task has a page that asks for what it needs, and the check runs the model. |
| F7 | Hub results are printed as raw JSON. The exported Hub page imports transformers.js from the CDN without a version, and writes the model id into the page unescaped. | [Deployment.tsx:228-233](components/studio/Deployment.tsx#L228-L233), [:120](components/studio/Deployment.tsx#L120), [:161](components/studio/Deployment.tsx#L161). | Unreadable results. An exported page can break when the library publishes a new major version. **Closed in phase 6:** results are shown in their own forms, the library is pinned, and nothing a model or a page is called is read as markup. |
| F8 | The exported page for a trained model writes feature names into `innerHTML` unescaped, holds the whole model as one base64 string, loads TF.js from a CDN with no integrity check, and predicts on the main thread. Image size is guessed by dropping every dimension equal to 1. | [standaloneExport.ts:60-63](lib/ml/standaloneExport.ts#L60-L63), [:30](lib/ml/standaloneExport.ts#L30), [:157](lib/ml/standaloneExport.ts#L157), [:80-83](lib/ml/standaloneExport.ts#L80-L83). | A column name containing `<` or `"` breaks the form or injects markup. Large models freeze or crash the page. |
| F9 | Typed text is tokenised with a hashing scheme that training never used. The generated training code reads numeric columns only. Text output is shown as token ids. | [textPreprocess.ts:3-12](lib/ml/preprocessing/textPreprocess.ts#L3-L12), [postprocessing.ts:67](lib/ml/postprocessing.ts#L67). | A deployed text model receives ids unrelated to the ids it was trained on, unless the data happened to be prepared the same way. |
| F10 | Audio input is not supported for a model trained in DLWAY. | [Deployment.tsx:791-796](components/studio/Deployment.tsx#L791-L796). | A dead end for those models. |
| F11 | Classical models and models trained on an attached kernel cannot be deployed. The first leave no artifact; the second leave a `.keras` or `.joblib` file on the kernel. | [trainClassicalAdapter.ts:4-6](lib/pipelines/adapters/trainClassicalAdapter.ts#L4-L6), [pythonCodeGenerator.ts:340](components/studio/builder/pythonCodeGenerator.ts#L340), [:556](components/studio/builder/pythonCodeGenerator.ts#L556). | Two of the three ways to train a model in DLWAY lead nowhere. |
| F12 | The check is weak. It uses zeros only, never a real row, and refuses a regression model with more than one output. | [deploymentValidation.ts:28](lib/ml/deploymentValidation.ts#L28), [:66](lib/ml/deploymentValidation.ts#L66). | A model with broken preprocessing passes. A multi-target regression fails. |
| F13 | The view records nothing. `deploymentConfig` assets come only from pipelines, and the project's `deploymentId` slot is never set. | [project-store.ts:139](lib/project-store.ts#L139) has no other reference. | No history, no versions, no lineage from a model to where it was published. |
| F14 | The docs and the README describe exports that do not exist: "a quantized model, a browser bundle, or a server wrapper". [lib/plans.ts](lib/plans.ts) still gives each plan a number of "model deployments", which nothing reads. The pricing page that showed those numbers was switched off after this plan was first written. | [docs.ts:88](lib/content/docs.ts#L88), [:375](lib/content/docs.ts#L375), [README.md:100](README.md#L100), [lib/permissions.ts](lib/permissions.ts), [app/pricing/page.tsx](app/pricing/page.tsx). | The product promises more than the module does. |
| F15 | The Studio's own headers switch the camera and microphone off for every page. | [next.config.ts:17](next.config.ts#L17). | A webcam or microphone input cannot be tried inside the Studio until that header changes. The change was approved on 10 October ([4.12](#412-the-screen)). |
| F16 | The screen is the old card form, not on the shared kit the Data Hub, Research and Model Builder use. | [Deployment.tsx](components/studio/Deployment.tsx). | Out of step with the rest of the Studio. |

## 3. Rebuild or upgrade

Rebuild the screen and the export code. Keep the storage. This was confirmed on 10 October 2026. The parts to replace are imported almost nowhere else, so the rebuild is contained: `inferencePipeline.ts`, `deploymentValidation.ts` and the three preprocess files are used only by the view, and `standaloneExport.ts` only by the view and the pipeline package step.

| Decision | Files | Why |
| --- | --- | --- |
| **Keep as is** | `modelArtifact.ts`, `modelArtifactStore.ts`, `browserModels.ts`, `modelRegistry.ts`, `modelSaving.ts`, `readSavedModel.ts`, `modelHeads.ts`, `predictions.ts` | Sound, tested, and shared with Fine-Tune and Pipelines. |
| **Keep and extend** | `deploymentPackages.ts` (becomes the reader for old pipeline packages), `packageSmokeCheck.ts` (its judging moves into the one check engine), `buildPackageAdapter.ts` (re-pointed at the new bundle builder), `HFModelBrowser.tsx` (shared with Fine-Tune), `huggingFacePipeline.ts` (its task list is used by Fine-Tune and Pipelines) | Other modules depend on them. |
| **Replace** | `Deployment.tsx`, `PipelinePackages.tsx`, `standaloneExport.ts`, `deploymentValidation.ts`, `inferencePipeline.ts`, `postprocessing.ts`, `imagePreprocess.ts`, `textPreprocess.ts`, `tabularPreprocess.ts`, `emerging/serveTimeCompute.ts` (unused) | Their logic moves into the runtime, once. |
| **Must not break** | The view id `deploy` and its URL `/studio/deployment`. `openDeploymentWith(path)`. Open-view requests with `tab: "packages"` or `target.modelPath`. Existing `deploymentConfig` assets with `metadata.source === "pipeline"`. The pipeline operation id `deploy.buildPackage` and its `browserDemo` and `modelFile` targets. | Model Builder, Fine-Tune, Pipelines and saved pipeline definitions point at them. |

The old view stays in place until phase 2 replaces it in one step. The ten files in the Replace row are deleted then, together with [__tests__/lib/ml/standaloneExport.test.ts](__tests__/lib/ml/standaloneExport.test.ts). The bundle builder's tests take over what that file covers.

## 4. Target design

### 4.1 Principles

1. **What is tested is what ships.** One runtime runs in the playground, the preview and the published site.
2. **Derived, then confirmed.** Inputs and outputs are worked out from what the project already knows. The person corrects what is wrong, once, and the correction is kept with the model.
3. **Visitors enter what they know.** A deployed form asks for raw values (an age, a colour), not the scaled and encoded values the network consumes.
4. **Nothing silent.** A blank field is an error or a stated default, never a hidden zero.
5. **Honest words.** "Checked", "Built" and "Published" mean what they say. A file set on disk is not called live.
6. **Local first, and nothing hosted by DLWAY.** Publishing goes from the browser to the person's own account. DLWAY's server holds no model, no app and no token, and building, checking and publishing never pass through it.
7. **Plain files.** A bundle is ordinary HTML, JavaScript and standard model files. It works without DLWAY being online, and a developer can read and change it.
8. **One engine.** The screen and the pipeline step build, check and publish through the same code.

### 4.2 Vocabulary

| Term | Meaning |
| --- | --- |
| Signature | What goes into a model and what comes out, in a person's terms: fields with types and ranges, an image size, class labels. |
| Runtime | The script that loads a model and its signature and predicts. JavaScript for browsers, one Python file for servers. |
| Bundle | The files of one build: model files, signature, app description, runtime, test cases. Stored by content hash, like pipeline packages today. |
| Target | The kind of thing a bundle is: web app, widget, Streamlit app, API, model files. |
| Destination | Where a bundle is sent: a download, a Hugging Face Space, a GitHub repository, the project folder. |
| Deployment | One model's ongoing record: its signature, app, targets, destinations and releases. |
| Release | One publish of one bundle to one destination, with its URL, its checks and the model version it used. |
| Test cases | Sample inputs with the outputs the Studio got for them. Every target re-runs them to prove it gives the same answers. |

### 4.3 What can be deployed

| Model | Today | Runs with | Phase |
| --- | --- | --- | --- |
| A TF.js model from the Model Builder, the Code editor, a pipeline or Fine-Tune | Yes, with the faults in section 2 | TF.js. ONNX Runtime too after phase 7 | 1 and 2 |
| A Hugging Face Hub model that transformers.js can run | Partly | transformers.js | 6 |
| An imported file: a TF.js `model.json` (Teachable Machine included), an ONNX file, a DLWAY model file | No | TF.js or ONNX Runtime | 7 |
| A classical model (tree, forest, SVM and the rest) | Not offered. Classical models are now saved as files of their own, and Deployment lists them with a note saying why they are not deployable here (`ClassicalModelsNote`) | A small format of its own | 9 |
| A model trained on an attached kernel (`.keras`, `.joblib`) | No. The file stays on the kernel | Python targets only | 9 |
| A Hub encoder with a DLWAY head | Built into the current Deployment view (12 October): `runInference` embeds the input through the encoder, then the head answers; the standalone page does the same | transformers.js with TF.js | Carried into the runtime (13 October) as an `encoded` input: the encoder runs first, from the pinned transformers.js. Unit-tested for its pooling, and not yet run in a browser |

### 4.4 The signature

The signature is the centre of the module. A sketch of its shape:

```ts
interface ModelSignature {
  input:
    | { kind: "tabular"; fields: Field[]; prep?: PrepProgram }   // prep arrives in phase 5
    | { kind: "image"; height: number; width: number; channels: 1 | 3 | 4; fit: "stretch" | "cover" | "contain"; scale: "0..1" | "-1..1" }
    | { kind: "text"; maxLength: number; tokenizer: TokenizerSpec }
    | { kind: "audio"; sampleRate: number; seconds: number }
    | { kind: "tensor"; shape: number[]; dtype: string };            // the fallback, for developers
  outputs: Output[];                                                  // one per head, in the model's order
}
interface Field {
  name: string; label: string; help?: string; unit?: string;
  type: "number" | "integer" | "category" | "boolean" | "text" | "date";
  options?: string[];                 // for a category
  min?: number; max?: number;         // the range seen in training
  default?: string | number;          // the median, or the most common value
  required: boolean;
}
type Output =
  | { kind: "classes"; name: string; labels: string[]; form: "softmax" | "sigmoid" | "logits"; topK: number }
  | { kind: "binary"; name: string; labels: [string, string]; threshold: number }
  | { kind: "number"; name: string; unit?: string; decimals: number; inverse?: PrepProgram }
  | { kind: "image" | "text" | "tensor"; name: string };
```

**Where each fact comes from**, in order of trust:

| Fact | Source |
| --- | --- |
| Input shape, feature names, class names, heads | The saved artifact. |
| Target column, task, the dataset and graph used | The model's asset and its training-run asset ([modelSaving.ts](lib/ml/modelSaving.ts)). |
| Field types, ranges, categories, defaults | The Data Hub profile of the dataset version the run trained on. |
| Output activation, image size | The model graph's Input and Output nodes, when the model came from the builder. |
| Preprocessing from raw values to model features | The fitted PrepFlow or `fittedPreprocessing` asset upstream of that dataset version, found through lineage (phase 5). |
| Anything still unknown | Asked of the person, as a finding with one control. |

`resolve()` returns the signature with a list of findings, each either blocking ("the output is unknown: say whether it is classes or a number") or a warning ("three columns were not numeric and were trained as 0: they are left out of the form"). Corrections are saved on the deployment and offered back to the model's asset, so the next deployment of that model starts correct.

**Recording more at training time.** `dlway.saveModel` would pass through what deployment needs and training already knows: the target column, the task and output activation, the image size and scaling, the columns that were not numeric, and the `prepFlow` and `tokenizer` fields that exist in the format and are never filled today. All are optional, so older models still load and the format version stays 1. The worker's hand-ported copy of the serialiser in [public/tfjs-worker.js](public/tfjs-worker.js) changes with [modelArtifact.ts](lib/ml/modelArtifact.ts). **Not done in phase 1** (see its note): the signature gets what it needs from the saved topology, which says whether an output is one sigmoid unit, a softmax or a number, and from the model's asset. What remains to record is for phase 5.

**As built (13 October)**, in [lib/deploy/signature/](lib/deploy/signature/). The types differ from the sketch in four ways. There is an `encoded` input kind for a head on a pretrained encoder. `prep` and an output's `inverse` are left out until phase 5. A `sigmoid` form is a multi-label output, as `softmax` and `logits` are. And a model's output form is read from its saved topology ([topology.ts](lib/deploy/signature/topology.ts)), which is how a binary model is told from a regression model: both are one unit. `resolveSignature()` returns the signature, the findings and whether any of them blocks a build.

### 4.5 The runtime

A framework-free TypeScript module under `lib/deploy/runtime/`, built by a script into `public/deploy-runtime/<version>/`, versioned and cached the way the DuckDB bundle is.

```js
const model = await DLWAY.load("./");            // reads dlway.json beside it
const result = await model.predict({ age: 42, plan: "pro" });
// → { churn: { label: "yes", confidence: 0.83, scores: { no: 0.17, yes: 0.83 } } }
```

- **Back ends:** TF.js first. ONNX Runtime Web in phase 7 (`onnxruntime-web` is already installed as a dependency of transformers.js). transformers.js for Hub models in phase 6.
- **Steps:** validate the input against the signature, preprocess, predict in a Web Worker, decode each output. **As built:** the runtime has its own decoder, held to `lib/ml/predictions.ts` and `lib/ml/decodeOutputs.ts` by tests on the same rows, because the file that ships cannot import the app. It predicts on the main thread; the worker arrives with the preview frame in phase 2.
- **Hardware:** WebGPU, then WebGL, then WASM, chosen at load with the choice reported.
- **Libraries:** pinned versions from the CDN with integrity hashes by default. A "self-contained" option copies them into the bundle, for offline use and for hosts that block CDNs.
- **Files:** it fetches files relative to itself by default. The Studio's preview hands it the same files from memory instead.
- **Python twin:** `dlway_runtime.py`, one file, the same steps, reading the same `dlway.json`. It runs the model on Keras from phase 4, and on ONNX Runtime from phase 7 wherever the exporter covers the model ([phase 4](#phase-4-python-apps)).

The Studio imports the same modules for its own playground and for checks. The preview frame and every published site load the built file.

### 4.6 The bundle

```
my-model/
  index.html              the web app
  app.json                what the page shows: blocks, labels, theme
  dlway.json              manifest: model files and hashes, back end, signature, check results
  model/model.json        standard TF.js format, loadable without DLWAY
  model/group1-shard1of3.bin
  runtime/                dlway-runtime.js, dlway-app.js, dlway-worker.js, theme.css
  tests.json              test cases
  README.md               model card and how to host the folder
```

- Model weights are binary shards in the standard TF.js layout, not base64 inside HTML. That removes the one-third size overhead, lets browsers cache them, and means the model is usable without DLWAY's runtime.
- A **single-file** variant inlines everything into one HTML file for a small model. It is the one form that works when double-clicked from disk; a folder of modules has to be served.
- Python targets add `app.py`, `dlway_runtime.py`, `requirements.txt`, `selftest.py` and, for the API, a `Dockerfile`. Until phase 7 the requirements include TensorFlow's CPU build, which is what makes these apps large.
- Test cases are made from field defaults and random values inside the training ranges. Real dataset rows go in only when the person ticks a box, because a published bundle is public.

### 4.7 Targets

| Target | Contents | Phase |
| --- | --- | --- |
| Web app | A complete static site, described in [4.9](#49-the-web-app-builder) | 2 |
| Single HTML file | The web app in one file, for small models | 2 |
| Widget | `<dlway-model src="…">` as a web component, and an iframe snippet that resizes itself | 2 |
| JavaScript module | The runtime with a typed `predict()`, plus copy-and-paste snippets for plain JavaScript, React, Vue and Svelte | 2 |
| Model files | TF.js files with a model card. ONNX after phase 7 | 2, 7 |
| Streamlit app | `streamlit_app.py` with widgets from the signature, a batch tab for a CSV, cached model loading | 4 |
| Gradio app | `app.py` with an interface and examples from the signature | 4 |
| REST API | FastAPI with `POST /predict`, `POST /predict/batch`, `GET /signature`, `GET /healthz`, generated request models, an optional API key, a `Dockerfile` | 4 |
| Notebook | An `.ipynb` that loads the model and predicts, for Colab and Kaggle | 4 |
| Hub model app | A page per task that runs a Hub model with transformers.js, with the weights fetched from the Hub or copied into the bundle | 6 |

### 4.8 Destinations

The facts in the right-hand column were checked on 7 October 2026 against the linked pages.

| Destination | Takes | The person needs | Notes |
| --- | --- | --- | --- |
| Download `.zip` | Every target | Nothing | Always offered. |
| Project folder | Every target | A folder open | Written to `deploy/<name>/`, so their own Source Control and CI pick it up. |
| Hugging Face static Space | Web app, Hub model app | A Hugging Face account, signed in from the Studio. A pasted token also works | [Static Spaces are free for everyone](https://huggingface.co/docs/hub/en/spaces-sdks-static). Created and filled from the browser with [`@huggingface/hub`](https://www.npmjs.com/package/@huggingface/hub). |
| Hugging Face Gradio or Docker Space | Gradio app. Streamlit and the API as Docker | A paid Hugging Face plan | [Gradio and Docker Spaces need a paid plan to create](https://huggingface.co/docs/hub/en/spaces-overview); a free account may run two Gradio Spaces on ZeroGPU. Spaces has no Streamlit SDK: Streamlit runs as a Docker Space. The screen says this before the person starts. |
| Hugging Face model repository | Model files and card | The same sign-in or token | Publishes the model, not an app. |
| GitHub Pages | Web app | A GitHub token with contents, Pages and administration write | [GitHub's REST API accepts cross-origin calls](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests), so no CORS proxy is needed, and [Pages can be switched on by API](https://docs.github.com/en/rest/pages/pages). |
| GitHub, then Streamlit Community Cloud | Streamlit app | The GitHub token and a Streamlit account | Streamlit [deploys from a GitHub repository through its own page](https://docs.streamlit.io/deploy/streamlit-community-cloud/deploy-your-app/deploy) and has no public API to create an app. DLWAY pushes the repository and opens that page. Whether the page can be pre-filled from a URL is to be confirmed in phase 4. |
| Attached kernel, temporary link | Gradio app | A kernel attached | [A Gradio share link lasts 72 hours](https://www.gradio.app/guides/sharing-your-app) and dies with the kernel. Good for showing someone today. |
| Netlify, Cloudflare Pages, Vercel | Web app | Their own account | Not automated. Users report that Netlify's deploy API [fails cross-origin calls from a browser](https://answers.netlify.com/t/the-access-control-allow-origin-header-contains-multiple-values-but-only-one-is-allowed-when-trying-to-deploy-zip-file-through-netlify-api-endpoint/78674) and that Cloudflare's Pages API has no cross-origin support. These are forum reports, not official statements, and Vercel's API was not checked. If they hold, automating these hosts would need a relay on DLWAY's server for the person's token, which is ruled out below. The README gives drag-and-drop steps instead. |

**Nothing is hosted by DLWAY** (decided 10 October). There is no DLWAY link for a deployed app, no copy of a bundle or a model on DLWAY's server, and no relay that a token passes through. Every destination in the table is the person's own account or their own disk. A destination that could only be reached through such a relay is left out.

**Connecting Hugging Face: sign in, or paste a token** (decided 10 October). "Sign in with Hugging Face" can be done with no server of DLWAY's, so it fits the decision above.

- **Why it needs no server.** Hugging Face [allows OAuth apps that have no client secret](https://huggingface.co/docs/hub/en/oauth), secured with PKCE instead. [`@huggingface/hub`](https://www.npmjs.com/package/@huggingface/hub) builds the sign-in address and exchanges the returned code for a token inside the browser. The token travels from Hugging Face to the browser and nowhere else.
- **The flow.** The button opens Hugging Face's consent page in a popup. Hugging Face sends the popup back to a small page of DLWAY's own, `/oauth/callback/huggingface`, which finishes the exchange, passes the result to the Studio tab and closes. The Studio is never navigated away from, so no unsaved work is at risk. If the popup is blocked, the same flow runs as a full-page redirect and returns to the deployment it left.
- **What is asked for:** `openid profile` and `contribute-repos`. Hugging Face describes that scope as creating repositories and reaching only the ones the app created. It cannot reach any other repository in the account. A wider scope is asked for only by a feature that needs it, at the moment it is used: `gated-repos` for a gated Hub model, `read-repos` for a private dataset in the Data Hub.
- **One connection for the whole Studio.** The result is kept in the existing token store, [lib/huggingface/token.ts](lib/huggingface/token.ts), together with its expiry, its scopes and the account name. Everything that reads that store today, such as Data Hub imports and the Hugging Face refresh step in pipelines, uses the signed-in account with no change. The Data Hub's import wizard, the one place a token is typed today, gets the same sign-in control.
- **Expiry.** A sign-in token expires. Hugging Face's reply says when, and the library has no renewal. Once it has expired the screen says so, and one click signs in again. Unattended publishing from a pipeline (phase 8) therefore needs a pasted token.
- **How Hugging Face knows DLWAY.** Two ways, tried in this order in phase 3:
  1. A metadata document that the site serves itself at `/.well-known/oauth-cimd`. Hugging Face reads it and uses its address as the client id. Nothing is registered by hand, and a self-hosted copy of DLWAY at another address works the same way. It is a fixed public file. No token and no user data pass through it.
  2. An app registered once in Hugging Face's settings, created without a secret, with its client id in `NEXT_PUBLIC_HF_OAUTH_CLIENT_ID`. Local development needs this one in any case, because Hugging Face's servers cannot read a document on `localhost`.
- **The pasted token stays**, under "Use a token instead". It serves a build with no sign-in configured, unattended publishing, and anyone who prefers a fine-grained token of their own. The screen checks it and names the permission that is missing.

GitHub is unchanged: the token from Settings.

**What "one click" means.** Pressing Deploy on a trained model creates the deployment with every setting derived, and opens it with a working preview. Pressing Publish sends it to the connected destination and shows the link and a QR code. Connecting an account happens once, and a sign-in that has expired is renewed with one click. After that, a returning person can use "Deploy and publish" as a single action.

### 4.9 The web app builder

The web app is a page described by `app.json` and drawn by a small set of web components. The builder edits that description beside a live preview. A person who wants more can edit the exported HTML and CSS directly.

**The starting page is chosen from the signature:**

| Model | Starting page |
| --- | --- |
| Tabular to classes | A form with one control per field, then the predicted class and a bar per class |
| Tabular to a number | The same form, then the number with its unit, updating as sliders move |
| Image to classes | Drop, browse, paste or webcam, then the top classes with bars |
| Image to image | The input and the output side by side |
| Text to classes | A text box, then classes with bars |
| Several outputs | One result card per output |
| Unknown | A plain console taking and returning JSON, for developers |
| Hub tasks (phase 6) | Chat, summarise, translate, question answering, zero-shot labels, entity highlighting, speech to text, captioning, detection boxes |

**Inputs by field type:** a number box or slider with the training range, a dropdown for a category, a switch for a boolean, a date picker. Each has a label, help text, a unit, a default and a required flag, all editable. A value outside the training range is allowed and flagged.

**Blocks:** header with title, tagline and logo. Description in Markdown. Inputs. Results. Example inputs that fill the form when clicked. Batch scoring: upload a CSV, get a table and a download. Model details from the model card. Disclaimer. Footer.

**Settings:** light, dark or automatic theme, accent colour, corner radius, custom CSS. Page title, description and social preview image. Every visible string editable, which is also how the page is translated. How many classes to show, the decision threshold for a binary model, what to say when confidence is low, decimals and units for a number. Whether the page works offline and can be installed.

**Built in:** a notice that the model runs on the visitor's device and nothing is uploaded. Download progress and which hardware was chosen. Keyboard use, labelled controls and announced results.

### 4.10 Checks

One engine, used by the screen and by the pipeline step. It replaces both of today's checks.

| Check | Blocks publishing | Phase |
| --- | --- | --- |
| The model loads in the runtime that ships, inside the preview frame | Yes | 1 |
| Every output is finite and has the shape the signature declares. A single sigmoid is understood as binary | Yes | 0 |
| The test cases give the reference answers in the built bundle | Yes | 1 |
| The signature has no unknown input or output | Yes | 1 |
| A connected quality-gate decision approves this exact model | Yes | 1, as today |
| A gated or non-redistributable Hub model's weights are not copied into the bundle | Yes | 6 |
| Download size, load time, memory and time per prediction, measured on this device for each back end | Warning | 2 |
| Example inputs or test cases contain real rows, or values that look like emails or phone numbers | Warning | 2 |
| Class labels are missing, or the model card has no licence or stated limits | Warning | 2 |
| The model graph was edited after this model was trained | Warning | 2 |
| The bundle, fed raw held-out rows, scores within two points of the model's recorded evaluation | Warning | 5 (built 17 Oct) |

The last check is the one that catches wrong preprocessing: a bundle that scores far below the evaluation is transforming its inputs differently from training.

### 4.11 Records and storage

A deployment is a `deploymentConfig` asset with `metadata.source === "deploy"`. Its inputs are the model asset and, when present, the gate decision and the fitted preprocessing, so the lineage graph shows where a model went. It holds the signature corrections, the app description, the chosen targets, the connected destinations and a list of releases. Bundle files live in the content-addressed blob store, as pipeline package files do, so an identical rebuild is recognised and an old release can be published again.

- A model saved only in the project folder has no asset or hash. Deploying it first imports it into browser storage with the existing `importDiskModel`.
- A deployment pins a model by hash. When a newer model exists in the same line (the same graph, a later run of the same pipeline, a fine-tune of it), the deployment shows "A newer version exists" with the metrics side by side and an Update button.
- The account's `modelsDeployed` counts publishes, and nothing else. It is a figure in Settings, not a limit: DLWAY hosts nothing, so there is nothing to meter.

**Storage** (decided 10 October). Models and bundles sit in the same blob store in the browser and count against the same quota. The rules below were confirmed as proposed, with no fixed cap. They are shown and managed in the **storage manager of the Projects module**, which was built on 12 October ([finetune_module_plan.md](finetune_module_plan.md) section 9; `lib/storage/`, the **Storage** tab of Projects). Deployment gets no storage screen of its own.

What Deployment decides for its own bundles:

- **Old bundles are trimmed automatically. Models never are.** For each destination a deployment keeps its current release and the one before it, so a rollback is always possible, plus its latest unpublished build. Older builds are dropped when a new one is made. These numbers are defaults and can be changed per deployment.
- **Files shared between bundles are stored once.** The store is keyed by content, so two releases of the same model share its weight files and a new release of an unchanged model costs little. A bundle takes one reference on each of its files and gives back exactly those when it is dropped. The store's own collection (`gcProject` in [lib/dataHub/storage/opfs.ts](lib/dataHub/storage/opfs.ts)) then frees a file only when no bundle still uses it.
- **A build that would not fit is refused before it starts**, with what could be deleted to make room.
- A published app depends on none of this. Deleting a bundle in the browser does not take a site down.

What Deployment gives the storage manager, from `lib/deploy/storage.ts`:

- **What it holds.** For each deployment, every bundle with its size, how much of that is shared with other bundles, its age and its role: current release, previous release or unpublished build.
- **What depends on what.** Which deployments pin a model, so the manager can say what breaks before a model is deleted.
- **A safe delete.** One call that removes a bundle, gives back its file references and updates the deployment's record. The manager calls it and never deletes a bundle's files directly.
- **A way in.** A "Manage storage" link in Deployment opens the manager on this project's deployments. Each deployment also shows one line with the size of its releases.

The manager exists, so the adapter is written against it. **Built for what Deployment holds today (12 October, second pass):** the pipeline packages have a provider, [lib/storage/builtin/deployment.ts](lib/storage/builtin/deployment.ts), which lists each package under Deployment with its targets, its model and its check, claims its asset so nothing is counted twice, and deletes through the project's asset removal; the confirm step says what the delete leaves alone (a package already downloaded or published keeps working; the model stays). Deleting a model already warns that a package was built from it (the package names it in its `inputs`). The Pipeline packages tab has a "manage storage" link that opens the Storage tab ([test](__tests__/lib/storage/deployment.test.ts), [smoke](scripts/storage-ui-smoke.mjs)). **Not built, because the things do not exist yet:** bundles, releases and their roles, the trimming, the size check before a build, and a provider in `lib/deploy/storage.ts` for them. Each is written against the same `registerStorageProvider`, and the manager needs no change for them. A module's way in is `registerStorageProvider` in [lib/storage/providers.ts](lib/storage/providers.ts): the provider's `scan` returns one item for each deployment, with the files its bundles name (`hashes`, which the manager sizes and checks against every other item, so a file a model also uses is shared and not freed) and the bytes its records hold; `describeDelete` says what a delete would break or refuses it; `deleteItem` is the safe delete described above, and the manager then lets go of whatever file nothing names any more. The manager already has the rules Deployment would otherwise add: the 80% warning, a confirm step that names what refers to the item, and the "frees" figure next to "holds". Deployment follows them. The Data Hub's older StorageManager.tsx, a raw list of flat-store keys, was retired on 21 November; the Data Hub's storage entries now open this manager too.

### 4.12 The screen

Designed from what the module does, on the shared kit in [components/studio/datahub/ui/hub.tsx](components/studio/datahub/ui/hub.tsx).

**Artboards come first** (decided 10 October). A design file, `design/Deployment.dc.html`, is drawn before the screen is built, as [design/ModelBuilder.dc.html](design/ModelBuilder.dc.html) was for the Model Builder. This section is its brief.

- **Who and when.** Claude draws it while phases 0 and 1 are built, and shows it to you before phase 2's screen work starts. Changes are made on the artboards first.
- **One proposal.** The choice between one and two was left to Claude. Everything is drawn once, except the main deployment view, which gets two options side by side: the five sections as tabs beside a fixed preview, and the five sections as one page with the preview docked. That is the one layout question worth seeing both ways before building.
- **What it covers.** The start state. One deployment in each of its five sections. The preview at three widths. Hugging Face signed out, signed in and expired. Publishing with nothing connected yet. The storage line with its link to the storage manager, and a build refused for lack of space. Each blocked state. Both themes.

The screen itself:

- **Left: deployments.** Each with its model, its targets and a state: Draft, Checks failing, Ready, Published, Out of date. Pipeline packages listed below. A "Manage storage" link at the foot of the list opens the Projects storage manager ([4.11](#411-records-and-storage)). The module opens on the last deployment, or on a start state.
- **Start state: choose a model.** This project's models, a Hub model, or an imported file. Each project model shows whether it can be deployed and, if not, why and where to go.
- **Main: one deployment**, in five sections that are always reachable:
  1. **Inputs and outputs.** The signature with its findings.
  2. **App.** The builder.
  3. **Targets.** What to build, with each target's options and the generated code readable in place.
  4. **Checks.** Each result, with what to do about it.
  5. **Publish.** Destinations, releases, links, QR code, embed code, rollback.
- **Right: the preview.** The built bundle running in a sandboxed frame, at phone, tablet or desktop width, showing the hardware in use and the time per prediction. It is the playground: there is no separate one.
- **Header:** Publish, Download, Copy embed code.

The preview frame is a static page under `public/deploy-runtime/`, loaded with `sandbox="allow-scripts"` so that it cannot read the Studio's storage or cookies, and given the bundle's files by message. [proxy.ts](proxy.ts) gives that path its own content security policy, as it does for the three sandbox workers.

**Camera and microphone in the preview** (approved 10 October, including the hand-over below). [next.config.ts:17](next.config.ts#L17) changes from `camera=(), microphone=()` to `camera=(self), microphone=(self)`. `geolocation=()` stays. That lets the Studio's own pages ask for the camera and microphone, and no one else.

The approved value is not expected to reach the preview frame itself. [Chrome's documentation](https://developer.chrome.com/docs/privacy-security/permissions-policy) says a header limited to `self` blocks a cross-origin frame even when the frame is given `allow`, and a sandboxed frame without same-origin access counts as cross-origin. **The phase 2 spike (15 October, Edge, real browser) confirmed this**: with `sandbox="allow-scripts"` and with `allow="camera; microphone"` added, `getUserMedia` in the frame fails with "Invalid security origin" and the console says "Permissions policy violation: camera is not allowed in this document". The other spike results are in the phase 2 note. So the two cases differ:

- **In the Studio's preview**, the capture is done by the Studio page. It shows its own camera or microphone dialog and hands the photo or clip to the frame as if it were a dropped file. The model sees the same input either way.
- **In a published site**, the page asks the visitor's browser directly. The Studio's header does not apply there.

The header is not made wider than `self`, and the frame is not given same-origin access. Either would be a new decision.

### 4.13 Code layout

What is built (16 October) is marked ✓. The rest is the plan.

```
lib/deploy/
  pins.ts ✓                the CDN libraries a page loads, pinned (TF.js with its integrity hash, transformers.js)
  signature/     ✓ types.ts, topology.ts, resolve.ts      · lowerPrep.ts (phase 5)
  runtime/       ✓ decode.ts, prep.ts, files.ts, model.ts, shell.ts, index.ts, controls.ts, results.ts, batch.ts, capture.ts, markdown.ts, csv.ts, styles.ts, describe.ts, measure.ts, widget.ts
                   backends/{onnx,transformers}.ts, worker.ts (later)
  app/           ✓ spec.ts, defaults.ts   (what the runtime draws the page from; the builder edits it)
  bundle/        ✓ manifest.ts, files.ts, modelFiles.ts, tests.ts, runtimeFiles.ts, build.ts, zip.ts
  targets/       ✓ html.ts, webApp.ts, singleFile.ts, page.ts
                   ✓ index.ts (the five targets), embed.ts, types.ts, snippets.ts, head.ts, offline.ts, hubPage.ts · streamlit.ts, gradio.ts, fastapi.ts, notebook.ts, python/dlway_runtime.py (phase 4)
  publish/       huggingface.ts, huggingfaceAuth.ts, github.ts, projectFolder.ts   (phase 3)
  checks/        ✓ run.ts, review.ts                       · evaluateBundle.ts (phase 5)
  card.ts ✓, facts.ts ✓, profile.ts ✓    the model card, what the project recorded about a model, the Data Hub profile it was trained on
  export/onnx/   writer.ts, layers/, parity.ts (phase 7)
  records.ts ✓, storage.ts ✓   (releases and trimming; the storage manager's provider and the size check before a build)
lib/ml/decodeOutputs.ts ✓   the one decoder the playground and exported pages use
lib/huggingface/token.ts           the existing token store, extended for sign-in: expiry, scopes, account
app/oauth/callback/huggingface/    the page that finishes a Hugging Face sign-in
app/.well-known/oauth-cimd/        the metadata document Hugging Face reads
components/studio/deployment/ ✓  the screen, one file per section
design/Deployment.dc.html ✓        the artboards the screen is built from
public/deploy-runtime/ ✓           the built runtime and latest.json, committed (see below)
scripts/build-deploy-runtime.mjs ✓, scripts/deploy-ui-smoke.mjs ✓, scripts/deploy-bundle-smoke.mjs ✓
```

The runtime imports only types from the rest of `lib/`. It is built by [scripts/build-deploy-runtime.mjs](scripts/build-deploy-runtime.mjs) with `esbuild`, which is now listed in `devDependencies` (it was added with `npm install --package-lock-only`, the procedure this repository needs because a plain `npm install` has damaged `node_modules` here before). **The build is committed**, like a lock file, so a fresh checkout works with no build step. Its folder is named by a hash of the runtime's *source*, not of esbuild's output, so a different esbuild minifying the same code does not change it. `npm run check:deploy-runtime` fails when the source has changed and nobody rebuilt, it runs before every `npm run build`, and a test runs it too. After changing anything in `lib/deploy/runtime/`, run `npm run build:deploy-runtime`. `@huggingface/hub` is added in phase 3 the same way.

### 4.14 Fit with the other plans

[trust_and_gpu_plan.md](trust_and_gpu_plan.md) was written two days after this plan. The two agree, and four points connect them:

- **Free, with no tiers.** There is no deployment limit to enforce. `modelsLimit` in [lib/plans.ts](lib/plans.ts) is unread and nothing in this module uses it. The pricing page is switched off, and that plan leaves it alone.
- **A DLWAY account, and the person's own tokens.** That plan keeps the account required to open the Studio (it dropped a signed-out mode on 10 October), and no downloadable or self-hostable build is planned. Neither changes this module: building, checking and publishing use the person's own Hugging Face or GitHub credentials from the browser, which are separate from their DLWAY sign-in, and nothing passes through DLWAY's server.
- **Libraries from DLWAY's own origin.** The Studio's preview loads TF.js and the runtime from `public/deploy-runtime/`, never from a CDN. A published bundle is the person's own file set. It loads libraries from the CDN by default, with integrity hashes on the TF.js tag, and can carry them instead (phase 2).
- **Network inventory.** Publishing sends a bundle's files to `huggingface.co` or `api.github.com`, into the person's own account. Signing in talks to `huggingface.co` as well. Each gets an entry in that plan's network inventory when phase 3 is built.

**The Projects storage manager** is designed in [finetune_module_plan.md](finetune_module_plan.md) section 9 and was built on 12 October. [4.11](#411-records-and-storage) says what Deployment gives it and expects of it.

[finetune_module_plan.md](finetune_module_plan.md): its storage question, a cap or a clean-up screen for kept models, is answered by that storage manager, with no fixed cap. Its phase 4 is built (12 October): the existing Deployment view already runs a head on a Hub encoder, so [4.3](#43-what-can-be-deployed)'s "Hub encoder with a DLWAY head" is no longer waiting, and the new screen only has to carry it over. Its phase 5 is still held, and LoRA adapters ([section 10](#10-not-in-this-plan)) wait on it.

## 5. Feature catalogue

Everything considered, with the phase it lands in. "Asked" marks what the request named.

### Making the app

| Feature | Asked | Phase |
| --- | --- | --- |
| A website generated from the model, with inputs chosen by its type | Asked | 2 |
| One-click deploy from the Model Builder, Fine-Tune and a pipeline run | Asked | 2 |
| Live preview that runs the real bundle | | 2 |
| Editable labels, help text, units, defaults and ranges per field | | 2 |
| Theme, logo, colours, custom CSS | | 2 |
| Example inputs | | 2 |
| Batch scoring of a CSV in the page | | 2 |
| Webcam and microphone inputs | | 2. In the Studio's preview the capture goes through the Studio page ([4.12](#412-the-screen)) |
| Works offline and installable | | 2 |
| Translated or reworded page text | | 2 |
| Raw-value inputs with the fitted preprocessing applied | | 5 |
| Per-task apps for Hub models, including streaming chat | Asked | 6 |

### For developers

| Feature | Asked | Phase |
| --- | --- | --- |
| Run in the visitor's browser with TF.js | Asked | 1 |
| Web component and iframe embed | Asked | 2 |
| JavaScript module with a typed `predict()` and framework snippets | Asked | 2 |
| Model files in standard TF.js format with a model card | | 2 |
| transformers.js apps with a choice of precision and hardware | Asked | 6 |
| ONNX export with ONNX Runtime Web | Asked | 7 |
| Weights quantised to 16-bit floats or 8-bit integers, with the accuracy change measured | | 7 |
| Import and deploy an ONNX or TF.js file trained elsewhere | | 7 |

### Python and servers

| Feature | Asked | Phase |
| --- | --- | --- |
| Streamlit app | Asked | 4 |
| Gradio app | Asked ("services like that") | 4 |
| REST API with Docker and generated request types | | 4 |
| Inference notebook | | 4 |
| A self-test that fails loudly when the app's answers differ from the Studio's | | 4 |
| Temporary public link from an attached kernel | | 4 |

### Publishing

| Feature | Asked | Phase |
| --- | --- | --- |
| Download and single-file export | | 2 |
| Hugging Face static Space | | 3 |
| GitHub Pages | | 3 |
| Write into the project folder | | 3 |
| Link, QR code and social preview card | | 3 |
| Sign in with Hugging Face, with a pasted token as the other way | | 3 |
| Releases, rollback, "a newer model exists" | | 3 |
| Unpublish from the Studio | | 3 |
| Hugging Face model repository | | 3 |
| Hugging Face Gradio and Docker Spaces | | 4 |
| GitHub then Streamlit Community Cloud | Asked | 4 |
| Publish from a pipeline after a quality gate | | 8 |

### Trust and upkeep

| Feature | Asked | Phase |
| --- | --- | --- |
| One check engine with real test cases | | 1 |
| Size, load time and speed measured on the device | | 2 |
| Model card generated from the run, the data and the evaluation | | 2 |
| Storage: automatic trimming of old bundles, a size check before a build, and Deployment's bundles listed in the Projects storage manager | | 2 |
| Licence and gated-model awareness | | 6 |
| Bundle scored on held-out rows | | 5 |
| Visitor feedback (thumbs and a corrected label), downloadable or sent to a webhook, importable into the Data Hub | | 9 |
| Monitoring from a prediction log: volume, speed, input drift against the training profile | | 9 |
| "What moved this prediction" for tabular models | | 9 |
| Password-encrypted weights | | 9 |
| Classical models and kernel-trained models deployable | | 9 |
| Copilot and command-palette actions | | 8 |

## 6. Phases

Each phase leaves the module working. Before any change to [proxy.ts](proxy.ts), [next.config.ts](next.config.ts) or a route, read the matching guide in `node_modules/next/dist/docs/`, as [AGENTS.md](AGENTS.md) requires.

### Phase 0: honest and working

| Work | Fixes | Kept after phase 2 |
| --- | --- | --- |
| A smoke script, `scripts/deploy-ui-smoke.mjs`, in the style of the Model Builder's: train a binary and a three-class tabular model with no folder, open Deployment, check, predict, export. It fails today. | Reproduces F1 and F5 | Yes. It grows with each phase |
| One decoder. The playground and the exported page use `lib/ml/predictions.ts`, and every output of a multi-output model is shown. | F5 | Yes. It moves into the runtime |
| One check. The view judges with `judgeSmokeOutput` and `judgeSmokeHeads`, which already understand a binary model and several outputs. | F1, F12 | Yes. It becomes the check engine |
| Stop raising `modelsDeployed` when a model is trained and when a check passes. | F2 | Yes |
| Say "Checked", not "Live" or "Deployed". | F2 | No |
| Build the exported form with DOM calls instead of `innerHTML`. Escape the Hub page. Pin its transformers.js version to the installed one. | F7, F8 | No |
| Mark the Hub tasks that cannot work with one input as arriving later, with the reason. | F6 | No |
| Correct the docs and README to what exists. | F14 | Yes |

**Done when:** the smoke script passes for a binary model from training to a correct, correctly labelled prediction in the exported page.

The rebuild is confirmed, so the three rows marked "No" are work on a screen and an export that phase 2 deletes. They are small, and they stop the current module misleading people while phases 1 and 2 are built. Skip them only if those phases follow without a gap.

**Built (13 October).** Every row is done, and the done-when holds: [scripts/deploy-ui-smoke.mjs](scripts/deploy-ui-smoke.mjs) trains a two-class model with one sigmoid output, a three-class model and a model with two outputs in the Explorer with no folder, opens Deployment, checks each, tries each in the playground, exports each page, and opens that page on a separate origin in Edge. Each page loaded TF.js under its integrity hash and gave the answer the Studio had given, with the same class names.

- **The decoder** is `lib/ml/decodeOutputs.ts`, built on `lib/ml/predictions.ts`. The exported page cannot import it, so the page carries a copy (`decodeScores`) and `__tests__/lib/ml/exportedPages.test.ts` runs the two on seven kinds of row.
- **The check** judges with `judgeSmokeOutput` and `judgeSmokeHeads`. A model with several outputs is judged output by output, and one whose record lists a different number of outputs than it returns fails by saying so.
- **The page** builds its form with DOM calls, and the Hub page moved from the view into `lib/ml/standaloneExport.ts` so it can be tested: its model id is escaped, in markup and in script. Both pages' library versions are pinned in one file, `lib/deploy/pins.ts`, and a test holds them to the installed packages.
- **Beyond the plan:** the TF.js tag of a trained model's page now carries an integrity hash (the file the CDN serves is byte-identical to the installed package's, which a test checks), and a model with several outputs no longer needs an output kind chosen for it before it can be checked.
- **The four Hub tasks** that need more than one input (zero-shot text and image classification, question answering, object detection) are listed in the task menu, not selectable, with the reason beside each.
- **Differs from the plan:** the plan said the smoke script would fail first. It was written after the fixes, so it has only ever passed. The binary case is pinned by a unit test that would have failed against the old check, but I did not run it against the old code. The findings themselves were never reproduced in a browser.
- **Left as it was, on purpose:** the old playground still turns a blank field into 0, and the old page still guesses a picture's size. Both are replaced by the runtime, which asks for a value and reads the size from the signature.

### Phase 1: foundations

No new screen. The old playground is re-pointed at the runtime to prove it.

- `lib/deploy/signature`: the types, `resolve()` and its findings, from the artifact, the assets, the dataset profile and the model graph.
- Record more at training time, as described in [4.4](#44-the-signature), in the worker, both TF.js generators, the pipeline's training step and the Fine-Tune run.
- `lib/deploy/runtime` with the TF.js back end, moved-in preprocessing and decoding, a worker, and the build script.
- `lib/deploy/bundle`: the manifest, TF.js model files, hashes, test cases, the zip.
- `lib/deploy/checks`: the one engine.
- `lib/deploy/records.ts`: deployments and releases. Old pipeline packages still list and download.
- `buildPackageAdapter` builds through the new bundle builder. `browserDemo` now means the web app target; `modelFile` is unchanged.

**Done when:** one bundle gives identical predictions in the Studio and when served from a plain static file server, and its test cases pass in both. The existing package adapter tests pass without edits to their expectations.

Phases 0 and 1 need no new screen, so Claude draws the artboards for phase 2 while they are built and shows them to you before phase 2's screen work starts.

**Built (13 October).** All of it except the three items under "Differs from the plan". 123 new tests (`__tests__/deploy/`, `__tests__/lib/ml/`), and the full suite passes apart from one test of someone else's unfinished McNemar transform.

- **Signature** ([lib/deploy/signature/](lib/deploy/signature/)): types, a reader for the saved topology's outputs, and `resolveSignature()`. Tested on real topologies that TF.js saved, for a binary model, a softmax, a softmax that is its own layer, a regression, a model with two outputs, pictures, text, an encoder head, audio, and each missing fact.
- **Runtime** ([lib/deploy/runtime/](lib/deploy/runtime/)): decoding, preprocessing by the signature (a blank field is an error, never 0), loading a bundle from an address or from memory, the bundle's own test cases, and the basic web app a bundle shows. It builds to one 15 KB script.
- **Bundle** ([lib/deploy/bundle/](lib/deploy/bundle/)): the model as standard TF.js files (`tf.loadLayersModel("model/model.json")` loads it with no DLWAY code, which a test does), `dlway.json`, sample inputs with the answers the Studio got (made from the signature, never from training rows), the runtime, the page, a README, and a zip. The same model builds the same bytes every time. Single-file pages are in `lib/deploy/targets/singleFile.ts`.
- **Checks** ([lib/deploy/checks/run.ts](lib/deploy/checks/run.ts)): the signature is known, the bundle loads in the runtime that ships, every output is the right form, the sample inputs reproduce. Broken bundles (bad JSON, wrong-size weights, NaN weights, altered expected answers) each fail the right check and skip the ones that cannot run.
- **Records and storage** ([lib/deploy/records.ts](lib/deploy/records.ts), [lib/deploy/storage.ts](lib/deploy/storage.ts)): a deployment per model, releases kept in the blob store with one reference per file, automatic trimming, a provider that lists releases in the Projects storage manager (one item per release, the runtime every bundle carries counted once, deleted through `dropRelease`), and the size check before a build with what could be deleted to make room. This was planned for phase 2. It is done now because the manager had been built.
- **The pipeline step** now builds its page through all of this: [lib/deploy/targets/page.ts](lib/deploy/targets/page.ts), `buildSingleFilePage()`. The package's manifest records which bundle the page came from.
- **In a real browser** ([scripts/deploy-bundle-smoke.mjs](scripts/deploy-bundle-smoke.mjs)): two bundles (a model with one sigmoid output, a model with two outputs) served from a plain static file server, and their single-file pages opened from disk. TF.js loaded under its integrity hash on WebGL, all four sample inputs passed against what the CPU had answered, and the form gave the CPU's answer. This is what the done-when asked for.
- **Artboards** ([design/Deployment.dc.html](design/Deployment.dc.html)): 13 boards in both themes. One proposal, with option A (five sections as tabs beside a fixed preview) and option B (one page, preview docked) for the main view. The brief was 4.12.

**Differs from the plan:**

- **No worker.** The runtime predicts on the main thread. Moving it into a worker belongs with the sandboxed preview frame in phase 2, which has to solve loading scripts inside that frame anyway.
- **The old playground was not re-pointed at the runtime.** Phase 2 deletes it. What proves "what is tested is what ships" is the runtime reading a bundle, in tests and in a browser, and the pipeline step building its page through it.
- **Recording more at training time was not done** (see 4.4): it would have changed the generated code's exact text, which five tests pin, to record a fact the model's asset already holds. The signature does not need it. Preprocessing and the tokenizer wait for phase 5.
- **The existing package adapter tests did not pass unedited, and could not.** A page built through the runtime is proven to load its model, and those tests used made-up models (`topology: { marker: "x" }`) that nothing can load. Their behaviours are unchanged. The edits were: real untrained models in the fixtures (`__tests__/helpers/realModel.ts`), a test-setup shim that serves `/deploy-runtime/` from `public/` as the dev server does, and four assertions about the old page's internals (`tf.loadLayersModel`, `formatHead(ARTIFACT.heads[h]`, `2 outputs (species, width)`) replaced by assertions about the new page.
- **The check engine is not yet what the pipeline step uses.** The step keeps its worker-based smoke check, whose tests pin how it works. The Deployment screen is the engine's first user (phase 2), and the two judge outputs the same way for every model either can read.

**Not exercised in a browser, only in tests:** a picture model, a text model, and a head on an encoder through the runtime; the camera. The browser runs covered a table model with one output and one with two. *(23 November 2026: a head on a picture encoder was run in the preview, in a real browser with the real encoder, and it failed: the sandboxed frame has no Cache API and transformers.js threw on its first read. `lib/deploy/runtime/prep.ts` now switches the library's cache off where it cannot be used, and the preview classifies the picture; see the Fine-Tune plan, 10.2. A text head goes through the same code and is covered by the unit test, not yet by a browser run of the preview. The camera and a picture model that is not a head are still untried.)*

**Follow-up (17 October): files from the real tools.** [scripts/make-real-onnx-fixtures.py](scripts/make-real-onnx-fixtures.py) writes eleven files with torch 2.14.1 (the TorchScript exporter every tutorial shows, and the default exporter of current PyTorch, which writes opset 20; a table classifier, a channels-first convolutional network ending in a softmax, a model that reads 64-bit token ids, one exported with the batch fixed at 1, and a 4 MB one whose weights the default exporter wrote beside the file) and skl2onnx 1.20.0 with scikit-learn 1.9.1 (a logistic regression with and without the ZipMap, a scaler and a logistic regression in one pipeline, a random forest, and a boosted regressor), each with what the framework itself answered for one fixed input. They are kept in [__tests__/deploy/fixtures/real-onnx/](__tests__/deploy/fixtures/real-onnx/) with the versions of the tools. [importRealOnnx.test.ts](__tests__/deploy/importRealOnnx.test.ts) holds the reader, the signature and the runtime to them: nine of the eleven are read, offered and give the framework's numbers in the page's own runtime, and two are refused by name; the same nine give them in the Python runtime on ONNX Runtime ([pythonFixtures.test.ts](__tests__/deploy/pythonFixtures.test.ts), `deploy-python-check.py`); and in a browser, two of them (a logistic regression and a forest) were brought in through the start screen and the preview on ONNX Runtime Web showed scikit-learn's probabilities ([deploy-onnx-smoke.mjs](scripts/deploy-onnx-smoke.mjs)).

- **Found: a classifier converted with skl2onnx's default options was offered and could not run.** Its probabilities are a list of maps (the `ZipMap`), which ONNX Runtime does not return ("Non tensor type is temporarily not supported"), and the importer read them as a tensor output and called the file ready. It is refused now, by name, with `options={id(model): {'zipmap': False}}` as the way to convert it again.
- **Found: the probabilities of a scikit-learn classifier were put through a softmax a second time.** The file ends in a `Normalizer` (or a tree ensemble), not a `Softmax`, so they were taken for raw scores, which flattens them (82% became 50%) unless the person found the correction. An output that ends in a Normalizer, or that skl2onnx names `probabilities`, is read as probabilities.
- **Not done.** The label output of a scikit-learn classifier (the class's index, beside the probabilities) is kept as a raw number on the page, with the probabilities beside it. PyTorch's default exporter writes the weights of a larger model beside the file (a 4 MB model gave a 4.6 KB `.onnx` and a 4 MB `.onnx.data`), which one file cannot carry; the file is refused and the card says to export with `external_data=False`. Other converters (tf2onnx, onnxmltools, Hugging Face Optimum) were not.

**Found on the way, for later:**

- A model with a made-up topology can no longer be packaged. That is the intent, and the message says why and how to package the model file alone.
- The jsdom test environment is a second JavaScript realm, so TF.js (which tests arrays with `instanceof`) fails on arrays that jsdom's `JSON.parse` makes. The tests that run a page in jsdom give the page Node's `JSON`, `Array` and typed arrays. A browser has one realm.
- A write tool turned the escape ` ` inside a regular expression into the character itself. The two places that need those characters build them from code points.

### Phase 2: the screen and the web app

- **Before the screen: the artboards.** `design/Deployment.dc.html`, drawn by Claude during phases 0 and 1 from the brief in [4.12](#412-the-screen) and shown to you. The screen is built from them, with the chosen option for the main view. The spike and the web app shell below do not wait for them.
- First task, a spike: module scripts and workers inside the sandboxed preview frame. A frame without same-origin access needs cross-origin headers on `public/deploy-runtime/` and workers started from blob URLs. The same spike confirms that the camera cannot be delegated to that frame under a `self`-only header.
- The screen from [4.12](#412-the-screen).
- The web app builder from [4.9](#49-the-web-app-builder), with the starting page per model type.
- Targets: web app, single file, widget, JavaScript module, model files. Download as a zip.
- The measured checks and the model card.
- Storage, from [4.11](#411-records-and-storage): **built in phase 1** (the trimming, the size check before a build, and the provider that lists Deployment's bundles in the Projects storage manager). What is left for this phase is to call them: trim after each build, refuse a build that would not fit, show each deployment's one line of storage with its link, and add a test in the screen's smoke that a deployment's bundles appear in the manager.
- Camera and microphone: the header change in [next.config.ts](next.config.ts) and the capture hand-over from the Studio page to the preview.
- "Deploy" on the Model Builder's kept-model strip, the Fine-Tune result and a pipeline run opens a ready deployment. The old view, its nine replaced companions and the old export's test file are deleted.

**Done when:** a person with no project folder trains a model, presses Deploy, sees a working app in the preview without touching a setting, downloads it, and the downloaded site gives the same predictions when served elsewhere. The smoke script covers exactly that, in both themes. Every blocked state names the next action. A deployment's bundles appear in the Projects storage manager with their sizes, deleting one there frees its space and updates the deployment, and a build that would not fit is refused with a reason.

**Built (16 October).** Everything above, and `node scripts/deploy-ui-smoke.mjs` runs it in a real browser in both themes (it also trains four models, a table model with one output, a three-class model, a model with two outputs and a small picture model).

**The spike (15 October, Edge with WebGL).** A page under `public/deploy-runtime/`, framed with `sandbox="allow-scripts"` and the policy now in [proxy.ts](proxy.ts):

- A frame needs its own response headers to be framed at all: the app's `X-Frame-Options: DENY` and `frame-ancestors 'none'` stop it. The preview page gets `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`.
- The policy's `sandbox` directive makes the page sandboxed **however it is opened**, even as a top-level page (`window.origin` is `null`, `localStorage` throws), so a page of ours that runs a script it is sent cannot be turned against the Studio's origin by opening it in a window. The page also refuses to act unless `window.origin === "null"` and it is framed.
- Classic scripts from our origin load. Module scripts and `fetch` from the opaque origin need `Access-Control-Allow-Origin` on the file (set for `/deploy-runtime/`) and an absolute address. Workers cannot be started from our origin's files (`cannot be accessed from origin 'null'`); a blob-URL worker works. The preview does not need a worker: the frame is its own page.
- The runtime is loaded from a **blob URL made from the bundle's own `runtime/dlway-runtime.js`**, so what runs in the preview is the code that ships.
- **TF.js's `tf.min.js` throws under a policy that forbids eval**: a shim inside it falls back to evaluating a string when its first attempt fails in strict mode. Defining `window.regeneratorRuntime` before the script loads keeps the first attempt from failing, and the frame then runs with `unsafe-eval` off. (A published bundle on a host with its own strict policy would hit the same; the README does not promise otherwise.)
- WebGL works in the frame. The camera does not (see 4.12).

**What was built:**

- **The preview** ([public/deploy-runtime/preview.html](public/deploy-runtime/preview.html), [preview-frame.js](public/deploy-runtime/preview-frame.js), [PreviewFrame.tsx](components/studio/deployment/PreviewFrame.tsx)): the frame is given the bundle's files by message, loads the Studio's own pinned TF.js from `public/deploy-runtime/vendor/` (copied from `node_modules` by [scripts/postinstall-tfjs.mjs](scripts/postinstall-tfjs.mjs), which refuses a file that is not the pinned one by hash), runs the bundle's runtime, and answers: loaded, tests, measure, what is typed in the form, and a request for a photo. A change to the page redraws it in place and keeps what was typed and answered; only a new model, signature or runtime loads it again. Phone, tablet and desktop widths, scaled to fit.
- **Camera and microphone:** `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`. The frame asks the Studio, which shows [CaptureDialog](components/studio/deployment/CaptureDialog.tsx) and hands the photo over as a file. The smoke checks the photo reaches the model, that the frame itself is refused the camera, and the header's exact value. The dialog also records a clip, which a Hugging Face speech page asks for in phase 6 (the page's **Record** button, through the same dialog, in the preview; on a published site the page asks for the microphone itself, when the visitor presses it).
- **The app** ([lib/deploy/app/](lib/deploy/app/), [lib/deploy/runtime/](lib/deploy/runtime/)): `app.json` (page, look, blocks and their order, a control for each field, how each output is shown, examples, the model card, every visible string, offline), the starting page from the signature, and the shell redrawn from it: a number box or slider, a drop-down, a switch, a text box, or a picture that can be dropped, chosen, pasted or taken with the camera; results as bars, a number with its unit and decimals, a binary threshold, a message under a chosen confidence; examples that fill and run; batch scoring of a CSV with a download; "About this model". Text goes in as text everywhere (a test with hostile names). The runtime builds to three files: the script, the same code as an ES module, and a 1.4 KB widget.
- **The builder** ([AppTab](components/studio/deployment/AppTab.tsx)) edits all of that beside the preview. "Add the current values" turns what is typed in the preview into an example.
- **Targets** ([lib/deploy/targets/](lib/deploy/targets/)): web app, single file, widget (`<dlway-model src>` in a shadow root, and an iframe that sizes itself), JavaScript module (typed `predict()` checked with the TypeScript compiler, and snippets for JavaScript, React, Vue and Svelte), model files with a model card. A page set to work offline gets a service worker, a manifest and an icon. Each target is made from the same bundle; the generated files can be read in place.
- **Checks** ([lib/deploy/checks/review.ts](lib/deploy/checks/review.ts), [measure.ts](lib/deploy/runtime/measure.ts)): warnings for what looks like an email address, phone number or card number in the examples, the page's words, the model card or the sample inputs; no licence or limits on the card; a design edited after training; a large download; a single file that would be large. Download size, load time, memory and time per prediction are measured in the frame, on each back end it has (WebGL and CPU here). The preview's own run of the sample inputs is a check beside the others.
- **The screen** ([components/studio/deployment/](components/studio/deployment/)), from artboard option A: a list on the left (state, targets, when built, the project's storage and the link to the manager), a start screen with each model's readiness read in the background, five sections that are always reachable, the preview on the right (behind a button in a narrow window), and the pipeline packages, which are listed and open in their own panel. A Hugging Face model has its own start ([HubStart](components/studio/deployment/HubStart.tsx)) and its own first section, **Model** ([HubModelTab](components/studio/deployment/HubModelTab.tsx)), in the same screen; its other four sections are the same ones.
- **Storage:** a build is refused up front when the browser has no room, naming what is needed, what is free and what could be deleted; each settled build is stored as the deployment's latest unpublished build and the earlier ones are let go; the list shows what the deployments hold. The smoke checks that the bundles appear in the Projects storage manager with their files and what they free, and that a build with no room is refused.
- **Ways in:** "Deploy" on the Model Builder's kept-model strip and its Runs tab, on a Fine-Tune result, and on a model a pipeline run made, opens a deployment of that model with its page already built. The storage manager's "Open" opens a deployment. `openDeploymentWith`, `tab: "packages"` and `target.modelPath` work as they did.
- **Deleted:** `components/studio/deployment/PipelinePackages.tsx`, `lib/ml/standaloneExport.ts` (its Hub page moved to [lib/deploy/targets/hubPage.ts](lib/deploy/targets/hubPage.ts)), `deploymentValidation.ts`, `inferencePipeline.ts`, `postprocessing.ts`, `imagePreprocess.ts`, `textPreprocess.ts`, `tabularPreprocess.ts`, `emerging/serveTimeCompute.ts`, and, because nothing else read it, `lib/ml/decodeOutputs.ts`; with their tests. What those tests covered lives in `__tests__/deploy/`: the pinned library versions and the Hub page ([pages.test.ts](__tests__/deploy/pages.test.ts)), a head on an encoder through the runtime with a stand-in encoder library ([encoded.test.ts](__tests__/deploy/encoded.test.ts)), and the exact token ids of the hashing scheme (a model trained on them must read the same ids years later).
- **Browser checks of the other features:** the offline page (reloaded with the network off), the widget as a web component with its styles in a shadow root and as an iframe that sizes itself, and the downloaded folder and single file from a plain static server and from disk. The storage, builder-handoff and fine-tune smokes were updated for the new screen and pass.

**Differs from the plan:**

- **The Python targets are drawn as "Not built yet" cards** (Streamlit, Gradio, REST API, notebook) so the road is visible; they cannot be ticked.
- **The Publish section has the download, the releases and the embed code.** Sending a build to Hugging Face or GitHub is phase 3 and goes into the same section.
- **No worker for TF.js.** The preview frame is its own page, so a long prediction does not freeze the Studio's. A bundle is still built on the Studio's main thread, as the risks section says.
- **The size check is the browser's quota** (a build is refused when it would not fit), not a limit measured on large models. None was needed to meet the done-when.
- **The artboards' "Out of date" state** (a newer model exists) and "Published" wait for phase 3, which records where a release went.
- **Models in the project folder are copied into browser storage** when deployed, with the existing `importDiskModel`, as 4.11 said. A model that cannot be read is said so.
- **`lib/deploy/app/` is part of the runtime's version**, since the runtime imports it; the build script hashes it with `runtime/`.

**Not exercised:** Firefox and Safari; a model of hundreds of megabytes; WebGPU; a text model through the page (tested in jsdom); the camera on a real device (a fake camera was used); a screen reader.

**Found on the way, for later:**

- `tf.io.fromMemory(topology, specs, data)` is deprecated; the runtime calls the one-argument form now.
- The Next.js `Permissions-Policy` header, the frame's `Access-Control-Allow-Origin` and the cache headers on `/deploy-runtime/` only take effect after the dev server restarts.
- A `<button>` inside a `<button>` (an example chip with a remove button) is a hydration error; the chips are spans with a button.
- `display: block` on an image beats the `hidden` attribute; the page's stylesheet says `[hidden] { display: none !important }`.
- Playwright's `isDisabled()` is false for a disabled `<option>`; the smoke reads the attribute.

### Phase 3: publish

- **First task, a spike on sign-in**, run on a preview deployment with `@huggingface/hub`'s own helpers. It tries the metadata-document route, then the registered-app route. It also finds out what `contribute-repos` really allows on a static Space: creating it, updating it and deleting it.
- **Sign in with Hugging Face**, as set out in [4.8](#48-destinations): the popup, the callback page, the redirect fallback, the token store extended with expiry, scopes and account, the expired state, and "Use a token instead". The Data Hub's import wizard gets the same control.
- **The callback page and analytics.** The Studio's own analytics ([lib/analytics/](lib/analytics/), on every page through `AnalyticsProvider`) records module names, click labels, timings and error messages, not addresses, so the sign-in code in the callback's address is not sent. The page still removes the code from its address as soon as it has read it, shows an error that never contains it, and is checked for this: a test loads it with a code in its address and asserts that nothing the analytics client sends contains the code.
- Hugging Face publishing: create or update a static Space, publish a model repository. With a pasted token, check that it can write and name the missing permission when it cannot.
- GitHub: create or update a repository through the REST API with the token already in Settings, and switch Pages on. The screen lists the three permissions a fine-grained token needs.
- Project folder: write the bundle to `deploy/<name>/`.
- Releases: link, QR code (`qrcode` is installed), status, rollback to an earlier bundle, "a newer model exists".
- Unpublish: delete the Space or switch Pages off, after a confirmation. Nothing is hosted by DLWAY, so this is the only way a site comes down from the Studio. If `contribute-repos` turns out not to allow deleting, Unpublish links to the Space's settings on Hugging Face. It never asks for a wider scope.
- `modelsDeployed` counts publishes, as a figure and not a limit.

**Done when:** from a trained model, a person signs in with Hugging Face in one popup, presses Publish, and gets a public URL on a static Space that predicts correctly on a phone. Publishing a retrained model to the same deployment updates that URL. The same works with a pasted token in a build that has no sign-in configured.

**Built (16 October).** Everything above, tested against stand-ins for Hugging Face and GitHub. **No real account was used, so the parts that only a real service can answer are listed under "Not exercised", and they are the ones to try first.** `node scripts/deploy-publish-smoke.mjs` runs the whole journey in a real browser, in both themes, with the two services answered by the script (Playwright routes on `huggingface.co` and `api.github.com`), and `node scripts/datahub-hf-signin-smoke.mjs` runs the Data Hub's sign-in the same way. Both are in `scripts/run-smokes.mjs`.

**The spike.** It could not be run against the real service, for the reason below, so it was a reading of `@huggingface/hub` 2.17.8 plus the fake:

- `oauthLoginUrl` keeps its nonce and PKCE verifier in `localStorage` and `oauthHandleRedirect` reads them back, so the popup, which is the same origin, finishes what the Studio page started, and a redirect fallback would too. Hugging Face's own login page cannot be opened by a headless browser from here (its CDN refuses it), and a sign-in would need a person at the consent page.
- The metadata-document route (`/.well-known/oauth-cimd`) needs a public https address, because Hugging Face has to read the document. It works only on a deployed copy, so on localhost the registered app's client id (`NEXT_PUBLIC_HF_OAUTH_CLIENT_ID`) is the way, as the plan expected. Both are in `hfClientId()`, in that order.
- **Whether `contribute-repos` can delete a Space is not known.** Unpublish tries; a 403 gives the Space's settings page and a message that says DLWAY does not ask for more. Neither the delete nor the refusal has been seen from Hugging Face.

**What was built:**

- **Sign-in** ([lib/huggingface/](lib/huggingface/)): `oauth.ts` (the popup opened at once and sent to Hugging Face when its address is ready, so a browser does not block it; the redirect fallback with `returnTo`), `oauthConfig.ts`, the callback page ([app/oauth/callback/huggingface/](app/oauth/callback/huggingface/)) that takes the code out of its own address the moment it has read it and shows errors that never contain it, the metadata document route, `token.ts` extended with how the connection was made, its scopes, the account and when it expires (a token that has expired gives nothing back, so nothing sends one Hugging Face would refuse), and `useHfConnection`, which re-reads when a sign-in finishes in the popup or in another tab and the moment one expires. The same `HuggingFaceConnect` control is in Deployment and, with a sign-in button added beside the token, in the Data Hub's Hugging Face step.
- **Hugging Face** ([lib/deploy/publish/huggingface.ts](lib/deploy/publish/huggingface.ts)): a static Space (created, filled, updated so that it holds exactly the release, deleted) and, beyond the Space, **a model repository**: the model files, with the model card as the README under the licence and tags Hugging Face reads, and the note on loading the files as `USAGE.md`. A pasted token is asked whose it is and whether it can write, and the missing permission is named. Every refusal becomes a message that says what to do.
- **GitHub Pages** ([github.ts](lib/deploy/publish/github.ts)): the token already in Settings; a repository made through the git-data API (blobs, a tree with no base so the repository holds exactly the release, a commit, the ref) and Pages switched on, or off.
- **Project folder** ([projectFolder.ts](lib/deploy/publish/projectFolder.ts)): `deploy/<name>/` replaced as a whole, through the editor.
- **Records:** a deployment records where each release is live (the destination, the address a visitor opens, the account, how the person was connected, when). A live release is never trimmed, and a rolled-back release becomes the current one by being newer. "Roll back to this" sends a kept release again. **A newer model of the same line** (the same design, or a fine-tune of it) is offered with its numbers beside this one's and one click to point the deployment at it; the list says "Out of date".
- **The Publish tab** has the three destinations, the model repository, the download, the releases (Live, roll back, delete), and the link, QR code, embed code and a social-card picture. Publishing waits for the build that matches the page as it is now.

**Differs from the plan:**

- **The model repository was added.** The plan listed it in 4.8 and in this phase's work.
- **A model repository is made from a new build and has no rollback button**; Hugging Face keeps its earlier versions in the repository's history.
- **A Space published with a pasted token cannot be updated with a sign-in**, which can only change what it created; the screen says so and the publication records which connection made it.
- **`Publication.url` is the address a visitor opens** (`https://owner-name.hf.space`), not the Space's page on Hugging Face, which is a link beside it. The first version stored the page, and the embed code built from it pointed at a page that cannot be framed.

**Not exercised (try these first, with a throwaway Hugging Face account and GitHub repository):**

- **A real sign-in:** the consent page, the scopes, the eight-hour token, the popup on Safari and Firefox, a blocked popup falling back to the redirect.
- **Large files.** The fake answered "regular" to every file. A real static Space tracks `*.bin` with git LFS, so the model's shards go up through Hugging Face's LFS endpoints, which the browser has to be allowed to reach and upload to from this origin. If that fails, the likely fix is to commit a `.gitattributes` without that rule, since shards are at most 4 MB.
- Whether `contribute-repos` may create a Space under a **name that is taken**, update it and delete it (above), and whether it may create a model repository.
- GitHub: a fine-grained token with the three permissions, Pages switching on for a repository made a moment ago, and the 409 an update gets.
- The **newer-model banner** in a browser (it is tested as a function, not on the screen).
- The model repository's README on Hugging Face: whether the metadata passes its validation.

**Found on the way, for later:**

- A **stale build could be published.** After an edit the previous bundle stays on screen while the next is made, and the Publish and Download buttons had stayed on for it. Publishing and downloading now wait for the build that matches the page as it is. The Download button had the same fault since phase 2.
- **Trimming** counted a live release against the quota only when it sorted before a newer one, so two releases made in the same millisecond could keep the wrong one. The live ones are now counted first.
- The Studio's own Content-Security-Policy already allows connections to any `https:` host, so the sign-in and the uploads needed no header change. The preview frame's policy is narrower and is untouched.
- Hugging Face's `.hf.space` address has no trailing slash; the snippets add one.

### Phase 4: Python apps

- `dlway_runtime.py` and `selftest.py`.
- **The model runs on Keras** (decided 10 October). `dlway_runtime.py` rebuilds the model from the TF.js topology in `model/model.json` and fills in the weights from the shards, matched by layer name and weight order. The two libraries lay weights out the same way. The `tensorflowjs` Python package is not added to the apps.
- **What that covers.** Every layer the Model Builder saves today is a standard one with a Keras counterpart, and no custom layer class is involved. Its attention blocks are generated as a dense placeholder ([tfCodeGenerator.ts:188-190](components/studio/builder/tfCodeGenerator.ts#L188-L190)), and GELU and SiLU as built-in activations. If the builder gains real attention layers, this mapping grows with it.
- **First task, a spike on a kernel or in CI**, since this machine has no Python: which Keras to pin. TF.js writes its topology in the Keras 2 configuration format, so the expected pin is `tf-keras` beside `tensorflow-cpu`. Keras 3 is tried as well and preferred if it reads every layer family. The spike loads one model per family (dense, convolution, recurrent, embedding, normalisation, merge) and compares outputs with the Studio's.
- `requirements.txt` pins `tensorflow-cpu`, never the GPU build. Install size, start time and memory are measured on Streamlit Community Cloud during this phase and shown on the target, so a model too large for a free host is known before publishing.
- Each app runs `selftest.py` when it starts and shows the failure in place of the form when its answers differ from the Studio's.
- ONNX replaces Keras as the default in phase 7 for every model its exporter covers. Keras stays for the rest.
- Generators for Streamlit, Gradio, FastAPI with Docker, and the notebook, each a thin file over the runtime.
- Destinations: Hugging Face Gradio and Docker Spaces with the paid-plan notice, GitHub then Streamlit Community Cloud, and the temporary Gradio link from an attached kernel.
- For Hub models, the same apps generated around `transformers.pipeline`.

**Done when:** a Streamlit app generated from a tabular classifier passes its self-test in CI and on a real Streamlit Community Cloud deploy, and gives the Studio's answers for the test cases.

**Built (16 October), except the attached-kernel link below.** `node scripts/deploy-python-smoke.mjs` (with `DLWAY_PYTHON` pointing at a Python that has the pinned libraries, see the top of the file) runs it for real: ten families of layers give TensorFlow.js's numbers, 29 generated apps run and answer as the model does, and a damaged model is refused by name. It is in `scripts/run-smokes.mjs` and is left out when `DLWAY_PYTHON` is not set. It was run on this machine: Windows, Python 3.11.9, TensorFlow 2.21.0, tf-keras 2.21.0, Streamlit 1.66.0, Gradio 6.30.0, FastAPI 0.143.2, uvicorn 0.54.0, PyTorch 2.14.1 and transformers 5.20.0, which are now the pins ([lib/deploy/targets/python/pins.ts](lib/deploy/targets/python/pins.ts)). This machine does have Python now, in a clean virtual environment made for the run, so the note in section 7 that it has none is out of date.

**The spike (which Keras).**

- **tf-keras 2.21 reads every family of layers the Model Builder draws, with TensorFlow.js's numbers.** A model of each was built in TensorFlow.js, saved, rebuilt in Python from `model/model.json` and the shards, and run on inputs that are not zeros (a picture of a different size from the model's among them): dense with every activation, dropout, batch and layer normalisation, convolution in one, two and three dimensions, depthwise, separable and transposed, max, average and global pooling, embedding with LSTM and with GRU, simple RNN, add, average, multiply, concatenate and reshape in a graph, and a model with two outputs. Every number was within `1e-3 + 1e-3 × |expected|`, the bundle's own tolerance. No layer needed a fix-up.
- **Keras 3.15 reads none of them.** Its `model_from_json` cannot find the class `Sequential` or `Model` in the Keras 2 configuration format TensorFlow.js writes. The plan said to prefer Keras 3 if it read every family; it reads none, so the pin is tf-keras, and the READMEs say why.
- **`tensorflow`, not `tensorflow-cpu`.** tf-keras depends on `tensorflow`, so asking for `tensorflow-cpu` as well installs both. The requirements name `tensorflow` and `tf-keras`. On Linux that wheel is the larger one; it does not use a graphics card unless CUDA libraries are installed. The size, start time and memory on Streamlit Community Cloud were **not measured**: there is no account here. The Targets section says a Python app needs a large install and may take a minute to start.

**What was built:**

- **The Python runtime** ([lib/deploy/python/](lib/deploy/python/)): `dlway_runtime.py` loads a bundle, checks the hash of every file of the model against `dlway.json`, rebuilds the model on tf-keras, copies the weights in layer by layer (and reads 16-bit and 8-bit quantised ones), turns an input into what the model reads exactly as the JavaScript runtime does (a blank required field is an error, never 0; the hashing tokenizer; a picture scaled with TensorFlow's legacy bilinear resize, the one `tf.image.resizeBilinear` uses), reads the answer back by the signature, and runs the bundle's own test cases. `dlway_app.py` is what the apps share (the page's words from `app.json`, how a field is asked for, how an answer is shown, scoring a CSV). `selftest.py` runs the test cases; every app runs it at start and shows a failure in place of the form. The Python files have a version of their own in `public/deploy-runtime/latest.json`, so changing them does not change the version of the script every web page loads.
- **The targets** ([lib/deploy/targets/python/](lib/deploy/targets/python/)): a Streamlit app (a form with a control for each field, examples, the answer with bars, a CSV tab, a Dockerfile), a Gradio app (the same inputs and examples, a CSV tab), a REST API (`POST /predict`, `POST /predict/batch`, `GET /signature`, `GET /healthz`, a request type written from the signature, an optional `X-API-Key`, a 503 with the reason when the self-test fails, a Dockerfile) and a notebook (unzips itself on Colab, loads the model, predicts, self-tests). A model that reads through a Hugging Face encoder, or takes audio, is not offered, and the card says why. They are on the Targets section, and download as zips.
- **A new test case.** A picture model's bundle now carries a small picture (`pixels`), so that scaling a picture to the model's size is tested in every copy, in the browser and in Python. Before, a picture model's only test was zeros. The runtime was rebuilt.
- **Destinations:** a **Gradio or Docker Space** on Hugging Face (Gradio as a Gradio Space; Streamlit and the API as Docker Spaces), with the paid-plan notice shown first and, when Hugging Face refuses to create one, a message that names the plan; and **GitHub, then Streamlit Community Cloud**: the Streamlit app pushed to a public repository, and the steps for Streamlit's own page, with the value to paste. The project folder still gets the web app.
- **A Hugging Face model as a Python app** ([hub.ts](lib/deploy/targets/python/hub.ts)): a Streamlit app, a Gradio app or an API around `transformers.pipeline`, from the Hub panel. Built on 16 October for the ten tasks that take one input (a text, a picture or an audio file); the four tasks that need more were refused, and only two tiny random models were run. **On 17 October all fourteen tasks were covered, with the tasks that ask for more than one thing, and thirty-four apps were run for real** (see "Follow-up: the Hugging Face apps" below).

**Differs from the plan:**

- **Streamlit Community Cloud cannot be pre-filled from a link.** Streamlit's page documents only the form and a "Paste GitHub URL" box; no parameters for the repository, branch or main file. DLWAY pushes the repository and gives the URL to paste.
- **The attached kernel's temporary Gradio link was not built.** It needs a way to write a folder with binary files into a kernel and start a long process there. The Fine-Tune module has one, but I have not checked that it fits the decision that nothing passes through a DLWAY server, since its note speaks of a relay. It needs a decision before it is built.
- **A release of a Python app is not kept as a release of its own.** The Python files are made from the bundle and the runtime, so the release record holds the bundle, and there is no roll back for these destinations. A model repository works the same way.
- **One Python Space is tracked for each deployment.** Publishing another app makes another Space and says so; the first stays on Hugging Face until it is deleted there.

**Not exercised:**

- **A real Streamlit Community Cloud deploy, a real Gradio or Docker Space on Hugging Face, and `docker build` of the Dockerfiles.** The Docker daemon on this machine was not running, and the disk is nearly full; the Dockerfiles are plain, and were not built. Nor was the Space README metadata checked by Hugging Face.
- **Other systems.** One operating system (Windows) and one Python (3.11). TensorFlow 2.21 has wheels for 3.10 to 3.13, and the READMEs say so.
- The Python apps in a browser, by a person: they were driven by Streamlit's own test harness, by Gradio's client and by FastAPI's test client.
- The preview of what a Streamlit app looks like is not in the Studio.
- The Hugging Face apps with audio (they need ffmpeg, which is not installed here), a GPU, or a model of real size: they were run with tiny models (a few hundred kilobytes to 25 MB). A chat model with a chat template was not run: the conversation path was run against a stand-in for the pipeline.

**Follow-up (17 October): the Hugging Face apps.** Run for real, in a Python 3.11 environment made for it (PyTorch 2.14.1, transformers 5.20.0, Streamlit 1.66.0, Gradio 6.30.0, FastAPI 0.143.2, installed to 1.4 GB on the D: drive) and in a second one with transformers 4.57.6: `DLWAY_PYTHON_HUB_ONLY=1 DLWAY_PYTHON=… DLWAY_PYTHON_HUB4=… node scripts/deploy-python-smoke.mjs` ([the top of the file](scripts/deploy-python-smoke.mjs) says how to make them). 34 apps ran and answered as their pipeline does: text and picture classification, zero-shot classification of a text and of a picture (with the labels), question answering (question and passage), object detection (with the threshold, and boxes drawn on the picture), fill in the blank, entity recognition, text generation, summarisation, translation (also by a model that knows many languages, with the two language codes), and picture captioning, each in the Streamlit, Gradio and API form where it makes sense.

- **What was built.** [hub.ts](lib/deploy/targets/python/hub.ts) writes the apps from a description of each task: the first input, the other inputs (labels, a passage, two language codes, how sure a box must be), how the answer is read, and the pipeline's keyword arguments. The settings chosen for the page (the labels it starts with, the sentence a label is tested with, how many answers are listed, how long an answer may be, the system prompt and temperature of a chat) are written into the app as its starting values, and are the keywords of `hub_model.run`. An API takes the other inputs as fields (as form fields beside an upload). A detector's Streamlit and Gradio apps draw the boxes.
- **Found: transformers 5 has no pipeline for summarisation, translation, question answering or picture captioning** ("The task summarization has been removed from transformers"), so the apps that phase 4 made for summarisation, translation and captioning could not run with the pinned version, and nobody had run them. They are now pinned to transformers 4.57.6, the last release that has them. That version needs `huggingface-hub` below 1.0 and the pinned Gradio 6.30.0 needs it above 1.16, so a Gradio app for these tasks is pinned to Gradio 6.17.3, the newest that installs beside it. Both pins are in [pins.ts](lib/deploy/targets/python/pins.ts), the smoke checks them, and each app's README says why. This is a decision to look at later: transformers 4.x will not get new models.
- **Found: a model's own settings can override the app's.** GPT-2's configuration asks for sampling, so an app with "no temperature" still sampled; it is now told not to.
- **Differs.** A chat is one message and one answer: there is no running conversation in the Python apps.

**Found on the way, for later:**

- **TensorFlow.js's `fromPixels` keeps the first N of red, green, blue and alpha.** A one-channel picture model therefore reads the red values of a colour photo, not its brightness. The web page does this today and the Python runtime copies it so that they agree. For a colour photo given to a grey-scale model it is probably not what was meant; it deserves its own decision.
- A picture is the only input whose test case could not be made from the signature before; the new case fixes it.
- `AppTest`, Streamlit's test harness, has no file uploader, so the CSV tab and the picture upload are tested through the functions behind them.

### Phase 5: raw inputs

- A small **prep program**: about fifteen primitive steps (fill a missing value, scale, clip, log, one-hot, ordinal, map categories, date parts, tokenise with a fitted vocabulary, select and order columns). `lowerPrep.ts` translates a fitted PrepFlow or `fittedPreprocessing` asset into it and names any step it cannot express.
- An interpreter for it in the JavaScript runtime and in `dlway_runtime.py`. Two short interpreters instead of seventy transforms ported twice.
- The resolver follows lineage from the model's dataset version to the fitted preprocessing and offers "Visitors enter raw values" when every step translates. Otherwise it keeps feature-value inputs and says which step blocked it.
- A transform applied to the target column (scaling, a log) is inverted on the output.
- The bundle is scored on raw held-out rows and compared with the recorded evaluation.
- Typed text becomes correct for a model whose text was tokenised by PrepFlow, which fixes F9 for those models.

**Done when:** a model trained on a PrepFlow that scales numbers and one-hot encodes a category is deployed with a form asking for the original number and a dropdown of the original categories, and scores the same on held-out rows as its evaluation, in the browser and in the Streamlit app.

This phase can move ahead of phase 4 if tabular web apps matter more than Python apps.

**Built (16 October).** The program, its two interpreters and the way a model's preparation is found and carried are built and tested; the parts that need real data or a real deployed model are listed under "Not exercised". `node scripts/deploy-prep-smoke.mjs` runs it in a browser, and `node scripts/deploy-python-smoke.mjs` runs the Python side (both are in `scripts/run-smokes.mjs`).

**What was built:**

- **The prep program** ([lib/deploy/runtime/program.ts](lib/deploy/runtime/program.ts)): twelve steps: fill a missing value, scale a number (`affine`: standardising and min-max are the same step with different numbers), clip, flag an outlier, one-hot, ordinal, look a category up (frequency encoding, grouping rare categories), change case, trim, take the parts of a date, weigh the words of a text (TF-IDF), rename. It lives in the runtime every page carries, and again in Python ([dlway_prep.py](lib/deploy/python/dlway_prep.py)).
- **Held to the real transforms** ([__tests__/deploy/prep.test.ts](__tests__/deploy/prep.test.ts)): each transform is fitted on a table, run on rows it has not seen (unseen categories, missing values, extremes, `true` as a category, non-breaking spaces, a date in four forms), and the program written from it is run on the same rows: the same numbers, to 1e-9. The same rows and answers are then given to the Python interpreter, which agrees on all of them. A row the real pipeline leaves with a missing value makes the program say which number is missing, instead of making one up.
- **Writing a pipeline as a program** ([lib/deploy/prep/lower.ts](lib/deploy/prep/lower.ts)): follows the table's columns through the steps, finds which raw columns the model's features need (the target and unused columns are not asked for), which of them the preparation fills when they are left blank (so a visitor may leave them blank), which have a known set of categories, and, for a scaled target, how to give the answer back in the data's own units. A step it cannot express is named (`Cast type is not a step the page can run yet`), and the model keeps its feature-value form. Steps that choose rows (filters, sorting, resampling) are left out on purpose: they have nothing to do for one row asked about; so are the training-only steps (splitting, oversampling), which the pipeline itself skips.
- **Finding the preparation** ([find.ts](lib/deploy/prep/find.ts)): from the model's data version, up through what the data was made from, to the nearest fitted preprocessing (a pipeline's Fit preprocessing step records it among its output's inputs); or the preparation a model carries itself (its artifact's `prepFlow`, which `dlway.saveModel` now passes through when a model is saved from code).
- **The signature and the screen:** a table model is asked for the raw columns (a category from the categories the preparation knows, a date from the browser's date control, a yes/no as a switch); "What visitors enter" on the Inputs section chooses between the values in the data (the default when it can) and the numbers the model reads, and lists the steps that stop it when it cannot. The page, the Python apps (Streamlit, Gradio, the API's request type, the notebook) and the CSV scorer all take raw columns. A scaled target is given back in its own units.
- **Checks** ([check.ts](lib/deploy/prep/check.ts)): the program is run beside the real fitted pipeline on rows made from the signature (the starting values, both ends of every range, every category of every field, a blank where a blank is allowed, random ones), and the numbers must be the same. It runs in the Studio, where the pipeline is; the bundle's own sample inputs then show that every copy of the program answers as this one does.
- **Typed text** ([tokenizer.ts](lib/deploy/prep/tokenizer.ts)): the three schemes of PrepFlow's Text Tokenization step (whitespace with its fitted vocabulary, hashing, character), in the runtime and in Python, held to the real step on texts with accents, an emoji, tabs and unseen words. A text model whose preparation has one tokenizing step reads typed text with that scheme and vocabulary, and the "tokenizer was not recorded" warning goes.

**Differs from the plan:**

- **Twelve steps, for eighteen transforms, and not for every transform.** What is lowered: impute (statistic, constant), z-score, min-max, winsorize, outlier treatment (cap or flag), one-hot, ordinal, frequency encoding, rare-label grouping, normalise case, trim, date parts, TF-IDF, rename; column selection, reordering and dropping are followed by name. Everything else in the registry (cast type, bin, target and WoE encoding, derive column, column math, imputing by a model, PCA…) is named when it stops a model.
- **A text column or date column is read in the forms the formula language reads** (year first, month first, an optional time; a zone, when written, is not applied). "5 March 2021" is not read; the page's date control gives 2021-03-05.
- **A step the program cannot express blocks raw values even if the model does not need what it makes.** The registry does not say which columns a step touches, so this is the safe side.
- **The bundle was not scored on raw held-out rows against the recorded evaluation on 16 October.** That needs the raw table's rows, which means the Data Hub's query engine, inside Deployment. It is built now: see "Follow-up" below.
- **The target is only inverted when it was only scaled.** A target that was clipped, encoded or logged keeps the model's own units, and the screen does not say they are the data's.

**Not exercised:**

- **A model trained behind a pipeline's Fit preprocessing step, end to end in the Studio** (16 October). No test built that whole chain. It was built on 17 October and found a fault: see "Follow-up" below.
- Models whose data came through PrepFlow's panel directly (it keeps no fitted state, so nothing is found: the model keeps its feature-value form), and the Data Hub's Transform recipes, which are SQL, not these steps.
- A real held-out table, and the recorded evaluation (built on 17 October: below).
- A text model trained on a PrepFlow-tokenised column: nothing in the Studio makes one today (the generated training code reads numbers only), so the tokenizer is tested against the step, not against a model built that way.

**Follow-up (17 October): held-out scoring and a run through a real pipeline.**

- **The fault the run found: a model a pipeline trained could not find its preparation, or its data.** `findPrep` and `profileForModel` started from `dataVersionId` and `datasetAssetId` on the model's own record, which Model Builder writes and a pipeline's Train step does not (the step records the version on the training run behind the model). So for the model this phase exists for, Deployment never offered raw values, and had no ranges for its inputs. [lineage.ts](lib/deploy/lineage.ts) (`trainedOn`) now reads either, and `findPrep` starts its walk from the model itself. [heldOutLineage.test.ts](__tests__/deploy/heldOutLineage.test.ts) fails without the change (the page asks for the prepared numbers) and passes with it.
- **The run.** A raw table is read, split, a PrepFlow workflow (standardise two numbers, one-hot a category) is fitted on the training rows by the real Fit preprocessing step, a model is trained on the prepared rows and evaluated on the prepared test rows, and Deployment is opened on it. Everything is real but one thing: the TF.js worker, which here trains and predicts for real with TF.js on the CPU. Run twice: against a CSV-backed stand-in for DuckDB, and (with `DLWAY_LIVE_DUCKDB=wasm`) against DuckDB-WASM, the engine the tab runs. Both: the page asks for age, income and plan from the plans the data has; the preparation is found by the lineage; the bundle scores the 60 raw test rows exactly as the Evaluate step scored the prepared ones (the test holds them to a tenth of a point); a page that takes the prepared numbers scores the same on the prepared rows; and when the fitted preprocessing is swapped for one fitted on other numbers (so that the program agrees with it perfectly, and "raw values give the preprocessing's numbers" still passes) the new check warns that the page scores far lower. That last case is the one no other check can see.
- **The check** ([score.ts](lib/deploy/heldOut/score.ts), [gather.ts](lib/deploy/heldOut/gather.ts), wired into [buildDeployment.ts](lib/deploy/buildDeployment.ts) and the Deployment screen). It finds the score the Evaluate step (or a Model Builder run) recorded for the model, on its test rows else its validation rows; reads those rows from the data version through the query engine (the raw version the preprocessing was fitted on when the page asks for the data's own values, the version the model was evaluated on when it takes prepared numbers), by the `split` column; gives up to a thousand of them, spread evenly, to the bundle's own model one at a time, as a visitor's are; and compares accuracy (a class) or R² (a number, in the data's own units). Two points apart is fine; for a sample of a large set the allowance is three standard errors of the sample. Further apart is a **warning** (it never blocks). It is skipped, with the reason, when nothing recorded an evaluation, the data has no split, the preparation changed the target for good, or fewer than twenty rows could be scored. The rows read are kept for the session, so editing the page does not read the data again; a Model Builder run writes its evaluation a moment after the model is kept, so a build made before it is made again when it lands.
- **The quantised weights.** The build the check scores is the one made at the precision chosen, so the Targets section now shows, under the 16-bit and 8-bit choices, the score of the smaller model on the data's own held-out rows beside the drift measured on inputs made from the model's shape.
- **Run in a browser.** [deploy-heldout-smoke.mjs](scripts/deploy-heldout-smoke.mjs): a table with a split is uploaded to the Data Hub, a classifier is trained in Model Builder (which scores it on each part), Deploy is pressed, and the Checks section scores the page on all 60 test rows through DuckDB-WASM in the tab: 100.0% against 100.0% recorded.
- **Not done.** The pipeline was not built through the pipeline editor in a browser (the Node run uses the real coordinator, adapters and stores, and the real DuckDB-WASM, but not the tab's storage or its worker), and a PrepFlow workflow was not built in the PrepFlow panel by hand. Held-out scoring covers a model that reads a table of values: not a picture, a text or an encoded model, and not one with several outputs. A target changed for good by the preparation (a log, an encoding) is not scored.

**Found on the way, for later:**

- **PrepFlow's panel throws its fitted state away.** A dataset made there carries no record of the numbers it was made with, so a model trained on it cannot take raw values at deployment. Recording the fitted pipeline with the version, as the pipeline step does, would fix it.
- `PipelineRunner.transform` on a one-row table skips Constant Column Removal (it needs two rows to tell), so the real pipeline and a column-dropping step agree only because the program ends by picking the model's columns by name.
- `Transform.trainingOnly` is false for filters, so applying a fitted pipeline to new data drops rows that fail a filter. A page asked about one row would have no answer; it is given one.

### Phase 6: Hub models

- Before choosing: whether transformers.js can run the model, which precisions it offers and their sizes, licence, gated status.
- The model runs in a worker with a choice of precision and of WebGPU or WASM.
- An app per task, with the inputs each task needs: labels for zero-shot, question and context, languages for translation, a microphone for speech, boxes drawn for detection, streaming for chat. This closes F6 and F7.
- An option to copy the weights into the bundle, so the site does not depend on the Hub. Refused for gated models.

**Done when:** a zero-shot classifier and a speech-to-text model are each published as a static Space and work on a phone.

**Built (16 October).** The pages, the worker, the facts before choosing, the copy of the weights and the screen are built and run in a real browser; what needs a real Space, a real phone or a real account is listed under "Not exercised". `node scripts/deploy-hub-ui-smoke.mjs` runs the Studio's side, and `node scripts/deploy-hub-bundle-smoke.mjs`, `deploy-hub-tasks-smoke.mjs` and `deploy-hub-gpu-smoke.mjs` open the bundles from a plain static file server on a 390-pixel touch screen, the way a published site is opened (all four are in `scripts/run-smokes.mjs`; the last three need the fixtures written first, see the top of each).

**What was built:**

- **A Hub deployment** ([lib/deploy/records.ts](lib/deploy/records.ts), `Deployment.hub`): the project's record holds what to load and how (the model, the task, the commit it is pinned to, the precision on each back end, the back end, the task's settings, and whether the files travel with the page), and no model: the model stays on the Hub. One per model and task. Its builds are releases like any other, so storage, trimming, rollback, publishing and the Releases list work unchanged (`saveRelease` takes anything with files, a hash and a runtime version).
- **The tasks** ([tasks.ts](lib/deploy/hub/tasks.ts)): fourteen, each with what the page asks for, how the answer is shown and its settings (which a visitor may change, which only the publisher). Text classification, zero-shot classification, entity recognition, question answering, summarisation, translation, chat and text generation, fill in the blank, picture classification, zero-shot picture classification, captioning, object detection, speech to text, audio classification. A Hub label the page cannot serve (text to image, depth, segmentation, embeddings) is said, with the reason, never hidden.
- **Before choosing** ([facts.ts](lib/deploy/hub/facts.ts), [HubStart](components/studio/deployment/HubStart.tsx)): the Hub's model API read into: whether transformers.js can run it (ONNX files and a config), the parts a pipeline loads (one model file, or encoder and merged decoder), the precisions every part comes in and what each costs, the files beside the weights, the licence, gated and private, and the commit. Search is narrowed to the models that carry the transformers.js tag, and each task has a small model to start from. Pure, and held to answers shaped like the Hub's own.
- **The page** ([lib/deploy/hub/runtime/](lib/deploy/hub/runtime)): drawn from the same `app.json` as a trained model's page, so the builder, the look, the words and the model card are one thing, with plain DOM calls throughout. Per task: a text, labels, a question and a passage, the two languages of a model that translates between many (M2M100, NLLB and mBART-50 each with their own codes), a picture (drop, choose, paste, camera), a sound (file or microphone), a conversation. Answers: bars, names marked in the text with a colour to a kind, the answer marked in its passage, boxes placed as shares of the picture, text with a Copy button, what was said with when. A model larger than 40 MB is loaded when the visitor asks and the page says how large it is; a smaller one when the page opens. A failure is told in words ("A file of x could not be found…", "…needs a Hugging Face login…", "…needs more memory than this device has"), with **Try again**.
- **The worker** ([worker.ts](lib/deploy/hub/runtime/worker.ts)): transformers.js is imported there from its pinned address and nowhere else. It chooses the back end ([device.ts](lib/deploy/hub/runtime/device.ts): automatic uses the graphics chip for a model that writes text and the processor for the rest; a chip with no 16-bit maths, or no chip, is run on the processor and the page says so), moves to the processor when the chip refuses the model, once more when it fails on its first answer, streams a conversation and stops it on request. Started on a scope of its own with a library of its own, it is tested without a browser ([hubWorker.test.ts](__tests__/deploy/hubWorker.test.ts)). It is a classic script that loads the library with `import()`, so that it also starts from a page opened from disk (a module worker made from a blob does not).
- **Copying the files into the bundle** ([weights.ts](lib/deploy/hub/weights.ts)): the files transformers.js reads at the precisions the page may use (both, unless it is told to use the processor alone), fetched at the pinned commit and laid out as `model/<id>/…`, held in memory for the session so that editing the page does not download them again. Refused for a gated or private model (its owner has not said everyone may have a copy), above 800 MB, when the browser has no room, and when a file would be over GitHub's 100 MB (said, not refused: a Space takes it). The page reads them from its own site; in the preview, from addresses made for the files the frame was given.
- **The screen:** a start (search, paste an id or an address, start from a small one) that reads the Hub before anything is chosen; a **Model** section (what the Hub says, the commit, a note when the model has changed since, how it runs, the settings, where the files come from); the App section reused (with no batch block, and the words only a Hub page has); Targets (the folder, one file, and the Python apps as downloads); Checks (static facts, then the model run in the preview on this device); Publish with the places that make sense (a static Space, GitHub Pages, the project folder; not a model repository for a model that is on the Hub already, and the Python Spaces are not offered).
- **The preview** runs the page in the same sandboxed frame, with the worker made from the bundle's own file: no storage, no cache, the Studio's microphone and camera dialog, and a policy that already allowed transformers.js, the Hub and its CDN.

**Differs from the plan:**

- **The worker is a classic script, not a module worker.** A module worker made from a blob does not start from a page opened from disk, and the single-file page should.
- **Whisper needed a workaround that the page makes by itself.** In the runtime that transformers.js 4.2.0 pins, every Whisper model is refused with "Can't create a session … TransposeDQWeightsForMatMulNBits" and nothing the page can set on the first try avoids it, nor can the runtime be asked again after it has refused. The page therefore starts a new worker and asks it to load with the runtime's rewriting of quantized graphs switched off (`disable_quant_qdq`), which loads the same file. This costs one failed attempt (a few seconds, with the files already downloaded) the first time a visitor opens a speech page, and is remembered for the rest of the visit. When a later transformers.js fixes it, the retry stays harmless.
- **"Works on a phone" was run on a 390-pixel touch screen in desktop Edge**, with the model downloaded over this machine's connection, not on a phone. The page scrolls nowhere sideways, the controls are tapped, and a model above 40 MB waits to be asked.
- **Starting precisions:** the processor starts on 8-bit (what the library starts it on), or on 4-bit for a model that writes text when that is a quarter smaller; the graphics chip on 4-bit-with-16-bit for a model that writes text and full precision for the rest, or on the processor's file when the repository has nothing else. Eight-bit files on the chip are warned of, not refused: the classifier in the smoke ran on the chip at 8-bit.
- **Entity pieces are joined.** transformers.js's grouping gave "Hu" and "gging Face" for "Hugging Face"; spans of one kind with nothing between them are one name again.
- **The Python apps are not extended.** They cover the tasks that take one input, as in phase 4; the tasks that need a second input (labels, a question and a passage) or draw boxes are named as not covered. They are downloads for a Hugging Face model, and are not published to a Space.

**Not exercised:**

- **A real Static Space or GitHub Pages site, and a real phone.** The files the Space would serve are the files the smoke served from its own server, so the page is known to work as a folder at the root of a host; a project site at `/repo/` (GitHub Pages) is covered by the page reading its model folder from a path made from the page's own address, which the smoke tests at the root only.
- **Models beyond the ones run.** Run for real: zero-shot (mobilebert), question answering (distilbert), entity recognition (bert-base-NER), object detection (DETR), translation (opus-mt), a conversation (SmolLM2-135M-Instruct, also on the graphics chip), speech (whisper-tiny.en). Not run: summarisation, captioning, fill in the blank, picture classification, zero-shot picture classification, audio classification and a translation between many languages (their calls and answer shapes are held to the library's documented ones in tests). The larger models in the starter list (distilbart, ViT-GPT2, CLIP) take minutes on a processor.
- **The chip refusing a model.** The fallback is tested with a library that refuses; no model in the smoke was refused by a real chip.
- **A browser other than Edge**, and WebGPU on a phone.
- **A gated model with a token.** The facts are read with the person's token when they are connected, but a published page cannot download a gated model, so it is refused rather than tried.
- **The language lists** are the common ones, not every language a model knows; a model whose codes are not in them is typed into the page's field by hand (the field is free text in the builder's settings).

**Found on the way, for later:**

- **The library's `localModelPath` must be a path, not an address.** Given an address it loads the weights and then silently skips the tokenizer, because its check that a file exists ignores addresses. The page gives it a path made from its own address.
- **A failed session cannot be retried in the same worker.** After `Can't create a session`, a second `pipeline()` with other options fails the same way in the same page; only a new worker starts clean.
- **`session.disable_quant_qdq`** loads the 8-bit Whisper files that the library's default refuses (tried on `Xenova/whisper-tiny.en`; `onnx-community/whisper-tiny` and `Xenova/whisper-tiny` gave the same refusal by default). Whisper's half-precision files were only tried on a page that had already had a session refused, where they failed in `GetIndexFromName`, which proves nothing: they have not been tried on a clean page.
- **A Hugging Face repository may hold generation configs and processors the library probes for** (404s from the page's own server for a copied model); the smoke ignores those and nothing else.

### Phase 7: smaller, faster, portable

- **ONNX export** from the saved topology and weights, in three stages by layer family: dense and merge layers (every tabular model), then convolution and pooling, then embeddings, recurrent layers and attention. An export is offered only after ONNX Runtime Web reproduces TF.js's outputs on the test cases and on random inputs. A layer the exporter does not know is named, and the TF.js targets are unaffected.
- ONNX Runtime as a back end in both runtimes. For Python apps it becomes the default wherever the exporter covers the model, and their requirements drop TensorFlow. Keras stays for the rest. A deployment already published on Keras is offered the switch as a new release. Nothing changes under a published app by itself.
- **Quantised weights** for the TF.js files, to 16-bit floats or 8-bit integers. TF.js reads both natively. The size saved and the accuracy change on held-out rows are shown before the person chooses.
- **Imported files:** an ONNX file or a TF.js `model.json`, with the signature read from the file where possible and completed by the person. Teachable Machine's labels file is read.

**Done when:** a convolutional image classifier exports to ONNX, passes parity, and its Gradio app installs without TensorFlow.

**Built (16 October).** All four items, run for real: `node scripts/deploy-onnx-smoke.mjs` drives the Studio in Edge (the export offered only after ONNX Runtime Web gave TF.js's numbers in a sandboxed frame; the page on ONNX Runtime Web in the preview and as a downloaded site served from elsewhere; 8-bit weights with their cost shown first; the Gradio app with no TensorFlow in its requirements; an ONNX file made elsewhere and a Teachable Machine download brought in), and `DLWAY_PYTHON_ONNX_ONLY=1 DLWAY_PYTHON=<venv python> node scripts/deploy-python-smoke.mjs` runs the Python side in a virtual environment that has onnxruntime, Streamlit, Gradio, FastAPI and Jupyter and **no TensorFlow** (19 bundles in 10 families, 15 generated apps). The "done when" is met: a convolutional classifier exported, passed the gate in the browser, and its Gradio, Streamlit, API and notebook ran on ONNX Runtime with TensorFlow absent.

**What was built:**

- **The exporter** ([lib/deploy/onnx/](lib/deploy/onnx)): the topology and weights written as ONNX (opset 17, IR 8) by a protocol-buffer writer of its own ([proto.ts](lib/deploy/onnx/proto.ts)), one converter per layer ([layers.ts](lib/deploy/onnx/layers.ts)): dense, activations, dropout and noise layers, flatten, reshape, permute, repeat vector, every merge layer, batch and layer normalisation, convolution (1D, 2D, 3D, depthwise, separable, transposed), pooling and global pooling in one to three dimensions, zero padding, embeddings, simple RNN, LSTM, GRU and the bidirectional wrapper (with every way to join), in all three stages the plan listed except attention, which the Model Builder does not draw. Every family the Model Builder draws, and many settings of each, give TF.js's numbers to 1e-5 under ONNX Runtime ([onnxExport.test.ts](__tests__/deploy/onnxExport.test.ts), 25 tests). A layer or setting it cannot write is named with the reason (a layer TF.js cannot run either, like causal convolution padding, is refused in those words) and the TF.js targets are unaffected.
- **ONNX Runtime as a back end** ([runtime/onnx.ts](lib/deploy/runtime/onnx.ts), [runtime/loaded.ts](lib/deploy/runtime/loaded.ts)): `loadModel` reads `manifest.model.format` and runs the model on TF.js or ONNX Runtime, with one `Engine` shape under both so `predict`, `runTests` and the decoders are the same code. The ONNX engine turns what a person gives into numbers in plain code, because ONNX Runtime has no `fromPixels` or `resizeBilinear`: a picture is read and scaled by [prep.ts](lib/deploy/runtime/prep.ts) (`resizeToModel`, held to `tf.image.resizeBilinear` to 1e-3 and to 1.5e-5 in Python), whole-number ids are 64-bit where the file says so, and a picture goes in channels first where the file says so. The manifest names the library (`runtime.backend`, `runtime.onnx` with the script's integrity hash), the page, the README, the snippets, the offline cache and the widget load whichever it names ([targets/library.ts](lib/deploy/targets/library.ts)). Pinned in [pins.ts](lib/deploy/pins.ts) to the `onnxruntime-web` that is installed (the build transformers.js 4.2.0 runs, which the Hub pages already use): the WebAssembly-only script (50 KB, under its hash) and its engine (13 MB, fetched by the library from the same folder of jsDelivr).
- **Python**: [dlway_runtime.py](lib/deploy/python/dlway_runtime.py) has an `OnnxEngine` beside the Keras one, and a plain numpy bilinear resize in place of the TensorFlow one, so a model on ONNX Runtime needs numpy, onnxruntime and (for pictures) Pillow. The generated requirements, READMEs, notebook install cell and Dockerfile follow the bundle's model: a Python target made from an ONNX bundle names no TensorFlow ([targets/python/common.ts](lib/deploy/targets/python/common.ts)).
- **The gate** ([onnx/gate.ts](lib/deploy/onnx/gate.ts), [onnx/parity.ts](lib/deploy/onnx/parity.ts), [onnx/remote.ts](lib/deploy/onnx/remote.ts), [useOnnxGate.ts](components/studio/deployment/useOnnxGate.ts)): the ONNX bundle is built, TF.js answers sixteen raw inputs made from the shape of the model's input (ranges of numbers, ids below the vocabulary), and ONNX Runtime Web, in a hidden frame of the preview's own page, answers them and the bundle's own sample inputs. The ONNX choices are offered only when every number is inside the tolerance bundles are held to. The Studio has no ONNX Runtime of its own (its scripts are held to its own policy), so a model is asked questions where it will run: `openRemoteModel` gives back a `LoadedModel` whose work is done in the frame (messages `remote-open`, `remote-call`, `remote-close` in [preview-frame.js](public/deploy-runtime/preview-frame.js); the engine's two files are handed over as blob addresses because the frame may not fetch from the Studio). The answer is kept for the session.
- **The screen** ([FormatCard.tsx](components/studio/deployment/FormatCard.tsx), at the top of Targets): what runs the model in the browser (TF.js, or ONNX Runtime Web once offered), in Python (ONNX Runtime where it can, or Keras), and how the weights are stored. `Deployment.format` keeps it. With ONNX Runtime chosen for the web, the preview, the checks (the TF.js side by the check engine, the ONNX side by the gate, as one more result in the report), the download and the publish all use the ONNX bundle. The Python targets and the model repository use `BuildState.variants` (the ONNX bundle, the ONNX file), so the same build serves all of them; the model files target carries `model/model.onnx` beside the TF.js files. A Python app that is live on Keras is told that the next release would run on ONNX Runtime, and nothing changes until it is published again (`Publication.runsOn`).
- **Quantised weights** ([quantize.ts](lib/deploy/quantize.ts)): 16-bit floats and 8-bit integers in TF.js's own weights-manifest form, read by TF.js, by the runtime a bundle carries, by the Python runtime (checked on three families) and by the ONNX exporter (which writes the dequantised values, so the ONNX file and the TF.js files give the same answers). The card shows the size each saves and how far the answers move on inputs made from the shape of what the model reads.
- **Imported files** ([lib/deploy/import/](lib/deploy/import)): **A model file** on the start screen takes an ONNX file, a TF.js `model.json` with its `.bin` files, or the zip Teachable Machine downloads (opened in the browser, its `metadata.json` labels become the classes and its pixel scale is set to -1..1). A TF.js model is loaded and kept like any trained model; an ONNX file is read by a reader of its own ([onnxReader.ts](lib/deploy/import/onnxReader.ts): inputs, outputs, shapes, types, how many numbers, the operator that ends each output) and kept in the project as a blob that its deployment holds a reference on (`Deployment.onnx`). The signature is read from the file ([onnxSignature.ts](lib/deploy/import/onnxSignature.ts)): a rank-2 input is a table, a three-dimensional one a picture (height, width, channels, or channels first), anything else raw numbers; a Softmax ends probabilities; and what a file cannot say becomes findings with a control in Inputs and outputs (class names, pixel scale, raw scores or probabilities). A file the page cannot be made for (several inputs, an open size, a fixed batch above 1, weights in other files, types other than 32-bit floats or whole numbers) is refused with the reason.

**Differs from the plan:**

- **The accuracy change of quantised weights was not measured on held-out rows** on 16 October: a deployment does not keep them, and reading them back needed the Data Hub's engine, which was the same gap as phase 5's. Phase 5's follow-up closes it where the model was evaluated: the card shows the smaller model's score on the held-out rows beside the drift measured on inputs made from the model's shape.
- **ONNX Runtime Web runs on WebAssembly only.** The 13 MB engine is the plain one; the WebGPU one is 26 MB and TF.js's own WebGL path is usually as fast for these models. A visitor's first load is bigger than with TF.js (13 MB against 1.5 MB), which the card says before ONNX is chosen. ONNX is therefore never the default for the web, and is the default for Python wherever it passes.
- **ONNX is not an option for a Hugging Face model's page** (those run transformers.js, which uses ONNX already) or for classical models.
- **The attention stage** is not written: no layer of the Model Builder is attention.
- **The check that holds an export to TF.js runs in the browser and not in Python.** The Python runtime is held to TF.js's numbers separately, in a real Python (`pythonFixtures.test.ts` and `deploy-python-check.py`), for the same bundles. A different version of onnxruntime than the pinned one is not tried.
- **The imported ONNX file's sample answers are ONNX Runtime's own.** Nothing else has run the model, so the tests hold copies to the answers it gave when it was brought in, and the page says that.

**Not exercised:**

- **Other browsers**, and ONNX Runtime Web on a phone (a 13 MB engine on a slow connection).
- **ONNX files from real tools** (done on 17 October; see "Follow-up" below). On 16 October the imported files were written with this repository's own writer in the shapes PyTorch and scikit-learn write them, and no file from `torch.onnx.export` or `skl2onnx` was brought in.
- **A published Python app switched from Keras to ONNX** on a real Space (the record and the note are tested; the Space was not).
- **`docker build` and a real Streamlit Cloud deploy** of an ONNX app (as phase 4).
- **Windows-only paths of the Python smoke**: it ran on Python 3.11 on Windows with onnxruntime 1.31.0; 3.10 to 3.13 and other systems are not tried.

**Found on the way, for later:**

- **A stale runtime fails quietly in the frame.** The frame runs the bundle's own runtime; a channels-first page built after the runtime source changed but before `npm run build:deploy-runtime` fed the model the wrong shape and said so only as "invalid dimensions for input". The runtime build test catches it in `npm run build`.
- **A redraw of the preview threw away a photo being taken.** The effect that sends the page's description depended on the bundle object, so a build that ended (the check of the ONNX export finishing is enough) redrew the page and dropped the pending capture; it now depends on what the frame was given to run, not on the object.
- **`this.at += this.varint()` reads `this.at` before it moves.** (In the protocol-buffer reader; a skipped field landed in the wrong place until it was split into two lines.)
- **ONNX Runtime's CPU kernels refuse the batch-first recurrent layout the standard allows** and refuse dilation with automatic padding; the exporter writes the first with transposes and the second with explicit pads.

### Phase 8: automation

- A pipeline step, `deploy.publish`, that publishes a deployment's newest bundle to its destination after a quality gate approves. A scheduled retrain can then update a published app unattended, while the tab is open and a pasted Hugging Face token is saved. A sign-in token expires within hours, so with only that the step stops and asks for one click to sign in again.
- Copilot tools to create, inspect and publish a deployment. Command-palette actions.
- Docs and tutorial rewritten to match what was built. (The docs and README were corrected to what exists in phase 0, and are rewritten again as each phase lands.) The pricing page is switched off and no plan touches it.

**Built (16 October).** All three items. What runs: the step through the real adapter against the real records, build and checks, with Hugging Face's library stood in for ([publishAdapter.test.ts](__tests__/lib/pipelines/publishAdapter.test.ts)); the Copilot's tools the same way ([tools-deployments.test.ts](__tests__/copilot/tools-deployments.test.ts)); the template through the graph validator; and the palette command in a real browser. What was not run is listed under "Not exercised".

**What was built:**

- **`deploy.publish`, "Publish deployment"** ([publishAdapter.ts](lib/pipelines/adapters/publishAdapter.ts)): settings are the deployment, the place (a static Space, a model repository, a Python Space with the app named, GitHub Pages, a GitHub repository for Streamlit, or the project folder) and an optional name. Inputs are a model and a quality gate's decision, both optional. It is the Publish section run by a pipeline, and is made of the same parts: [buildDeployment.ts](lib/deploy/buildDeployment.ts) derives the signature, the page, the weights, the ONNX export and every check from the deployment's own settings (what the screen's hooks do, as one call with no React in it), and [publishDeployment.ts](lib/deploy/publishDeployment.ts) builds, checks and sends. A failing check, a rejected gate or a failing publish sends nothing and leaves what is live as it was; the deployment follows the new model (and the banner that offers a newer one clears) only after a publish has succeeded. It reaches outside the project, so it is classed `external-write`, never retried by itself and never reused from a cache, like the database write. The ONNX check needs a page to run its frame in, and a step run where there is none keeps the page on TF.js and the Python apps on Keras and says so as a warning.
- **A sign-in that has run out** ([publishApprovals.ts](lib/pipelines/runtime/publishApprovals.ts), [PublishSignInDialog.tsx](components/studio/pipelines/PublishSignInDialog.tsx)): a pasted token does not expire and is what an unattended run uses. When the connection is missing or the sign-in has run out and somebody started the run by hand, the step asks through a dialog for one click to sign in again (the click is what lets the browser open the popup) and goes on; a scheduled or triggered run cannot ask, so it stops and says to paste a token or sign in and run again. The question follows the write approval's pattern: a handler the dialog registers, a timeout of thirty minutes, "no" when the run is cancelled.
- **A template** ("Retrain a model and keep a live page up to date", [templates.ts](lib/pipelines/templates/templates.ts)): read → split → train → evaluate → gate → publish, with the deployment as a third pick that offers only deployments of a model trained here (not a package a pipeline built, not a Hugging Face model's or an imported file's).
- **Copilot tools** ([lib/copilot/tools/deployments.ts](lib/copilot/tools/deployments.ts)): `deployments_list`, `deployments_get` (what it takes and gives, what is not known yet, where it is live, kept releases, a newer model), `deployments_create` (a record for a model, builds nothing), `deployments_check` (builds and checks in memory, sends nothing) and `deployments_publish`. Reading and checking never ask; making a record asks like an edit; publishing asks like running code and cannot sign in or paste a token for the person (with no connection it says where to connect). The system prompt tells the agent never to say something was published unless the tool returned an address.
- **Command palette** ([CommandPalette.tsx](components/studio/editor/CommandPalette.tsx)): "Deployment: bring in a model file", "…how the model runs and what to build", "…the checks of the open deployment", "…publish the open deployment", and typing a deployment's name offers to open it. They go through the Studio's open-view request, which the Deployment view now reads for a section and for the start screen's "A model file" tab.
- **A Python app that is live on Keras** is told, in the Python Space and Streamlit cards, that the next release would run on ONNX Runtime, and nothing changes until it is published again (`Publication.runsOn`). (This is phase 7's last promise, kept here because it needs the publish code.)
- **Docs and tutorial**: the Deployment, Pipeline steps, packaging, Copilot and tutorial pages and the README say what exists, including the Python apps' two back ends, bringing in a file, smaller weights, the pipeline step and the tools.

**Differs from the plan:**

- **"Asks for one click to sign in again" is a dialog and not a stop only for a run somebody started.** A run nobody started cannot show a popup, so it stops with the reason, as the plan said it would for a sign-in alone.
- **The step publishes a model trained here.** A Hugging Face model's deployment or a file brought in is published from the screen: their pages come from no model a pipeline trains.
- **The pipeline needs the tab open**, as every pipeline does: it runs in the browser. A scheduled run happens only while the Studio is open in a tab.

**Not exercised:**

- **The step in a real run of a published pipeline, in a browser** (a schedule, the dialog's click, the popup). The coordinator part IS run together: journey 4.6 in [journeys.test.ts](__tests__/lib/pipelines/journeys.test.ts) trains, gates and publishes through the real coordinator, job runner, adapters and stores (Hugging Face's library stood in for), and a failed gate leaves the live page as it was. What no test ran together is the schedule, the sign-in dialog and the popup in a browser, and no real Hugging Face or GitHub account was used.
- **A scheduled run with a pasted token against the real service**, the case this phase exists for.
- **The Copilot tools driven by a model.** They were called directly.

**Phase 9 is not started.** Each of its items is its own piece of work to be planned when it is reached.

### Phase 9: after launch

Each is its own piece of work, to be planned when reached: visitor feedback and its import into the Data Hub; monitoring and drift from prediction logs; explanations; password-encrypted weights; a serialisation format for classical models; deploying models trained on a kernel, which needs binary file transfer from the kernel first.

## 7. Verification

**What runs today (16 October):**

- ONNX: `npx vitest run __tests__/deploy` (the exporter against TF.js for every family, the runtime on ONNX Runtime, the gate, quantised weights, imports, records); `node scripts/deploy-onnx-smoke.mjs` (Studio, Edge, network); `DLWAY_PYTHON_ONNX_ONLY=1 DLWAY_PYTHON=<python> node scripts/deploy-python-smoke.mjs` (no TensorFlow).

- `node scripts/deploy-publish-smoke.mjs` and `node scripts/datahub-hf-signin-smoke.mjs`: publishing and the Data Hub's sign-in, in a browser, with Hugging Face and GitHub answered by the script. They show that the requests are the ones meant, in the right order, to nobody else, and that no credential reaches the Studio's server. They cannot show that the real services accept them.

- `npx vitest run __tests__/deploy`: signature, runtime parity, the app description and the page drawn from it in a DOM, bundles, every target, the generated types compiled with TypeScript, offline files, the model card, the warnings, measuring, the widget, a head on an encoder, the pinned library versions, checks, records, storage. Plus `__tests__/lib/ml/encoderModels.test.ts` and `__tests__/builder/headGraph.test.ts`, which meet the same models.
- `node scripts/deploy-ui-smoke.mjs`: the Studio's Deployment screen, in a browser, with a dev server (`RESEARCH_TEST_URL=http://localhost:3005/studio/projects`, `RESEARCH_THEME=dark` for the dark theme). It needs the network for TF.js. It uses a fake camera.
- `DLWAY_BUNDLE_FIXTURE=.research-validation/bundle-fixture npx vitest run __tests__/deploy/fixture.test.ts`, then `node scripts/deploy-bundle-smoke.mjs`: bundles from a plain static server and from disk, in a browser. No Studio and no login. (It does not know the page changed in phase 2; the UI smoke now covers the downloaded page.)
- `scripts/storage-ui-smoke.mjs`, `builder-handoff-smoke.mjs`, `fine-tune-ui-smoke.mjs`: the screens that point at Deployment.
- `node scripts/deploy-hub-ui-smoke.mjs`: a Hugging Face model in the Studio: the card read from the Hub, a zero-shot page in the sandboxed preview, the Checks section running the model, an edit of the page without a reload, the model's files copied into the page and the preview running from them (and asking Hugging Face for nothing), the Publish section's places, the downloaded folder, and a speech model that waits to be asked, writes down a recording and takes one through the Studio's microphone dialog. It needs the network.
- `DLWAY_HUB_FIXTURE=.research-validation/hub-fixture npx vitest run __tests__/deploy/hubFixture.test.ts`, then `node scripts/deploy-hub-bundle-smoke.mjs` (zero-shot, the same with the files copied in, speech and the single-file page, on a phone-sized touch screen), `node scripts/deploy-hub-tasks-smoke.mjs` (question answering, entities, boxes, translation, a conversation with a second turn) and `node scripts/deploy-hub-gpu-smoke.mjs` (the graphics chip, where there is one).
- `npm run check:deploy-runtime`: whether the committed runtime matches its source.

**Planned for the rest:**

- **Unit:** the resolver's findings for each kind of model and each missing fact. Decoding for softmax, single sigmoid, several heads and regression. Bundle builds are deterministic and hash the same twice. Each generator's output for each model type, as snapshots. The prep program against `PipelineRunner.transform` on the same rows. The ONNX writer's bytes for small fixed models.
- **Browser smoke:** `scripts/deploy-ui-smoke.mjs`: train, deploy, predict in the preview, download, serve the zip from a throwaway static server, open it, and compare predictions and test cases. Run in Chromium and Firefox; a published site must not depend on Chromium-only APIs.
- **Signed-in pass, by hand:** publish to a throwaway Hugging Face account, once through sign-in and once with a pasted token, and to a throwaway GitHub repository. Update, roll back, unpublish.
- **Sign-in:** the token store gives nothing back once a sign-in token has expired. A callback whose state does not match is rejected. A blocked popup falls back to the redirect. No analytics request leaves the callback page. A feature that needs a scope the sign-in lacks asks for it and does not fail silently.
- **Python:** `node scripts/deploy-python-smoke.mjs` (with `DLWAY_PYTHON`): every family of layers against TensorFlow.js, every generated app run, a damaged model refused. It runs on a developer's machine; it is not in CI, because it installs TensorFlow. From phase 7, the same under ONNX Runtime.
- **Storage:** a deployment's bundles are listed in the Projects storage manager. Deleting one there lowers the usage the browser reports and updates the deployment. A build that would not fit is refused. A model that a deployment pins cannot be deleted without the warning. Trimming never removes a current release or the one before it, and never frees a file another bundle still uses.
- **Camera and microphone:** a photo captured through the Studio page reaches the model as the same tensor as that photo dropped as a file. The response header carries `self` and nothing wider.
- **Regression:** the pipeline package tests, the journeys test, and the Model Builder and Fine-Tune smoke scripts keep passing.
- **Accessibility:** keyboard-only use and a screen-reader pass of the generated app for each starting page.

## 8. Decisions

All seven were answered on 10 October 2026. A second round the same day settled what the first answers left open, and the table shows where each one stands now.

| # | Question | Answer | What it changed here |
| --- | --- | --- | --- |
| 1 | Rebuild the screen and the export code? | Yes | [Section 3](#3-rebuild-or-upgrade) stands. Ten files and one test file go at the end of phase 2. |
| 2 | Does DLWAY host anything? | No, nothing | [4.8](#48-destinations) has no DLWAY-hosted link and no destination that needs a relay. `modelsDeployed` is a figure, not a limit ([4.11](#411-records-and-storage)). |
| 3 | How do Python apps run a TF.js model? | Keras first, ONNX later | [Phase 4](#phase-4-python-apps) rebuilds the model in Keras. [Phase 7](#phase-7-smaller-faster-portable) makes ONNX the default where it covers the model. |
| 4 | How does a person connect Hugging Face? | Sign in with Hugging Face, if it can be done. It can. A pasted token stays as the other way | [4.8](#48-destinations) and [phase 3](#phase-3-publish). The sign-in runs in the browser alone, so decision 2 holds. |
| 5 | Artboards before the screen? | Yes. Claude draws them while the plan is worked on, as one proposal or two at Claude's choice | One proposal, with two options for the main view only, drawn during phases 0 and 1 ([4.12](#412-the-screen)). |
| 6 | Camera and microphone in the Studio? | Approved as `self` only, with the capture done by the Studio page | The header becomes `camera=(self), microphone=(self)` in phase 2 and is not widened ([4.12](#412-the-screen)). |
| 7 | Storage | Trimming and a warning, no fixed cap, integrated with the Projects storage manager | [4.11](#411-records-and-storage). Deployment has no storage screen of its own. |

**What the plan now needs from outside itself:**

- **The Projects storage manager, before phase 2's storage work.** Built (12 October), and Deployment's provider for bundles and releases is written (13 October, [lib/deploy/storage.ts](lib/deploy/storage.ts)). Nothing is needed from outside any more for storage.
- **One registration on Hugging Face, before sign-in can be tested on this machine.** A public OAuth app, created by you in Hugging Face's settings without a secret, with `http://localhost/oauth/callback/huggingface` among its redirect addresses. Its client id is not a secret. If the metadata-document route works in phase 3's spike, production needs nothing more. If it does not, the same app also gets the production address.

**Still open, and not blocking:**

- Whether phase 5 (raw inputs) goes ahead of phase 4 (Python apps). Section 6 puts Python first.
- The Fine-Tune plan's two held phases, noted in [4.14](#414-fit-with-the-other-plans).

## 9. Limits and risks

- **Weights are public.** Any model that runs in a visitor's browser can be downloaded by that visitor. The screen says so before the first publish. A server target is the answer for a model that must stay private.
- **Size.** A model of a few hundred megabytes is impractical on a phone. The measured checks show download size and memory before publishing.
- **No threads on static hosts.** Multi-threaded WASM needs headers that GitHub Pages and static Spaces do not let a site set. The runtime uses WebGPU or single-threaded WASM there.
- **Folders need a server.** An unzipped bundle does not run when double-clicked, because browsers block module loading from disk. The single-file export is the form that does.
- **Text models trained in DLWAY** stay limited until their tokenisation is a recorded PrepFlow step (phase 5). Until then the signature marks them as taking token ids.
- **ONNX coverage.** The exporter is the largest piece of new engineering and will not cover every layer at first. The parity gate keeps a wrong export from shipping.
- **Python parity** rests on the self-test, since the Studio cannot run Python against a TF.js model itself.
- **Which Keras.** TF.js writes its topology in the Keras 2 format, and it is not yet known whether Keras 3 reads all of it. The phase 4 spike settles the pin. Until it has run, the Keras route is unproven on real models.
- **Heavy Python apps until phase 7.** TensorFlow makes a generated app slow to install and to start, and a larger model may not fit a free host's memory. Phase 4 measures this and the target shows it before publishing.
- **The camera preview is not the published path.** In the Studio a photo is captured by the Studio page and handed to the preview. A published site opens the camera itself. The model's input is the same, the widget around it is not, so the live camera widget is checked on a served bundle with a fake camera in the smoke script.
- **Nothing hosted means nothing DLWAY can take down or count.** A published site stays up until the person removes it, from the Studio or on the host. DLWAY sees none of its traffic.
- **Storage belongs to the browser.** Clearing site data removes the project's models and bundles. Published apps are unaffected, and the project folder destination is the copy that survives.
- **The runtime is a committed build.** Every change to `lib/deploy/runtime/` needs `npm run build:deploy-runtime`, or a published bundle carries old code. `npm run build` and a test both refuse a stale one. Bundles already published keep the runtime they were built with, and that runtime reads format 1 of `dlway.json`: a future format has to keep reading format 1, or a bundle's own runtime has to stay beside it.
- **TF.js runs on the main thread when a bundle is built in the Studio, or in a pipeline step.** The model is loaded once, to get the answers the sample inputs are expected to give, and disposed. For a small model that takes milliseconds; for a model of hundreds of megabytes it holds that much GPU memory for a moment. Phase 2's size check should refuse models above a limit it measures, and the worker (4.5) is the longer answer.
- **A bundle is only as checked as the browser that built it.** The sample inputs' expected answers come from the TF.js backend of the browser that built the bundle. A different backend rounds differently, so the comparison has a tolerance (`abs 0.001 + rel 0.001`), which held between a CPU and WebGL here for small models and is untested for large ones.
- **Other people's services.** Hugging Face's plan rules for Spaces, GitHub's API and Streamlit's deploy page can change. Each destination is one file in `lib/deploy/publish/`, and the facts in 4.8 carry the date they were checked.
- **Sign-in rests on two things not yet run.** The metadata-document route is documented by Hugging Face and untested with the library here. What `contribute-repos` allows on a Space, deleting in particular, is taken from its one-line description. Phase 3's spike settles both. The registered app and the pasted token are the fallbacks.
- **A sign-in reaches only what it created.** A Space published with a pasted token cannot be updated through sign-in. A Space published from one copy of DLWAY is expected not to be reachable from a copy at another address, because each address is a different app to Hugging Face. Each destination records which connection published it, and the screen says so when they do not match.
- **Tokens in the browser.** A write token kept in IndexedDB is readable by any script on the origin. The existing "Remember on this device" choice applies, and the screen asks for the narrowest scope that works. A sign-in token is the smaller risk of the two: it reaches only repositories DLWAY created, and it expires. The GitHub token is kept in plain `localStorage` today. How it is stored is the trust plan's work, and this module uses whatever that settles on.

## 10. Not in this plan

- Anything hosted by DLWAY (decided 10 October): links for deployed apps, copies of bundles or models on DLWAY's server, a relay for tokens, inference servers, autoscaling, GPU provisioning.
- Sign-in with GitHub. It was not asked for and not looked into. GitHub keeps the pasted token.
- Publishing into a Hugging Face organisation. A Space goes under the person's own name.
- A fixed storage cap (decided 10 October: none), and a storage screen inside Deployment. The Projects storage manager is that screen ([4.11](#411-records-and-storage)).
- One-click publishing to Netlify, Cloudflare Pages or Vercel, for the reason in 4.8. Worth re-checking if one of them becomes wanted.
- Streamlit or Gradio running inside the browser through Pyodide ([stlite](https://github.com/whitphx/stlite), Gradio Lite). Pyodide has neither TensorFlow nor ONNX Runtime, and [Gradio Lite is currently failing to start on Spaces](https://discuss.huggingface.co/t/gradio-lite-mostly-dead-on-all-spaces/169640).
- Native mobile formats (TensorFlow Lite, Core ML) and microcontrollers.
- Apps that chain several models, and A/B tests between versions.
- Local serving endpoints in a desktop build of DLWAY.
- LoRA adapters, which wait on Fine-Tune phase 5.
