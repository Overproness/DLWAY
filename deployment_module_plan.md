# Deployment module plan

**Status:** Phases 0 and 1 are built and tested (13 October 2026). Phase 2 onwards is not started. Written on 7 October 2026. The decisions in [section 8](#8-decisions) were answered on 10 October 2026, in two rounds, and are folded into the text below. The plan is kept as written, and each finished phase has a **Built** note at its head that says what was done, where it differs from the plan, and what was left.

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
| 2 | Artboards first, then the new screen, the web app with inputs chosen by model type, download, widget, bundle trimming shown in the Projects storage manager | Large |
| 3 | Sign in with Hugging Face. One-click publish to a static Space and GitHub Pages. Releases and rollback | Medium |
| 4 | Streamlit, Gradio, FastAPI and notebook apps, running the model on Keras | Medium to large |
| 5 | Visitors enter raw values: the fitted preprocessing travels with the model | Medium to large |
| 6 | Hugging Face Hub models with a proper app per task | Medium |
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
| F6 | **Hub tasks that need more than one input cannot be used, and object detection cannot be checked at all.** The check calls every pipeline with the word "test"; the playground has one text box or one file. Object detection's output is "unknown", which disables the Validate button, and the selects that would correct it are disabled for Hub models. | [deploymentValidation.ts:18](lib/ml/deploymentValidation.ts#L18), [:85](lib/ml/deploymentValidation.ts#L85), [huggingFacePipeline.ts:49](lib/ml/huggingFacePipeline.ts#L49), [Deployment.tsx:717](components/studio/Deployment.tsx#L717), [:760](components/studio/Deployment.tsx#L760). | Zero-shot classification (needs labels), question answering (needs a question and a context) and zero-shot image classification fail or mislead. Object detection is listed and unreachable. |
| F7 | Hub results are printed as raw JSON. The exported Hub page imports transformers.js from the CDN without a version, and writes the model id into the page unescaped. | [Deployment.tsx:228-233](components/studio/Deployment.tsx#L228-L233), [:120](components/studio/Deployment.tsx#L120), [:161](components/studio/Deployment.tsx#L161). | Unreadable results. An exported page can break when the library publishes a new major version. |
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
| The bundle, fed raw held-out rows, scores within two points of the model's recorded evaluation | Warning | 5 |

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

The manager exists, so the adapter is written against it. **Built for what Deployment holds today (12 October, second pass):** the pipeline packages have a provider, [lib/storage/builtin/deployment.ts](lib/storage/builtin/deployment.ts), which lists each package under Deployment with its targets, its model and its check, claims its asset so nothing is counted twice, and deletes through the project's asset removal; the confirm step says what the delete leaves alone (a package already downloaded or published keeps working; the model stays). Deleting a model already warns that a package was built from it (the package names it in its `inputs`). The Pipeline packages tab has a "manage storage" link that opens the Storage tab ([test](__tests__/lib/storage/deployment.test.ts), [smoke](scripts/storage-ui-smoke.mjs)). **Not built, because the things do not exist yet:** bundles, releases and their roles, the trimming, the size check before a build, and a provider in `lib/deploy/storage.ts` for them. Each is written against the same `registerStorageProvider`, and the manager needs no change for them. A module's way in is `registerStorageProvider` in [lib/storage/providers.ts](lib/storage/providers.ts): the provider's `scan` returns one item for each deployment, with the files its bundles name (`hashes`, which the manager sizes and checks against every other item, so a file a model also uses is shared and not freed) and the bytes its records hold; `describeDelete` says what a delete would break or refuses it; `deleteItem` is the safe delete described above, and the manager then lets go of whatever file nothing names any more. The manager already has the rules Deployment would otherwise add: the 80% warning, a confirm step that names what refers to the item, and the "frees" figure next to "holds". Deployment follows them. The Data Hub's older [StorageManager.tsx](components/studio/datahub/StorageManager.tsx), a raw list of flat-store keys, is still there and is not what Deployment links to.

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

The approved value is not expected to reach the preview frame itself. [Chrome's documentation](https://developer.chrome.com/docs/privacy-security/permissions-policy) says a header limited to `self` blocks a cross-origin frame even when the frame is given `allow`, and a sandboxed frame without same-origin access counts as cross-origin. The phase 2 spike confirms this. So the two cases differ:

- **In the Studio's preview**, the capture is done by the Studio page. It shows its own camera or microphone dialog and hands the photo or clip to the frame as if it were a dropped file. The model sees the same input either way.
- **In a published site**, the page asks the visitor's browser directly. The Studio's header does not apply there.

The header is not made wider than `self`, and the frame is not given same-origin access. Either would be a new decision.

### 4.13 Code layout

What is built (13 October) is marked ✓. The rest is the plan.

```
lib/deploy/
  pins.ts ✓                the CDN libraries a page loads, pinned (TF.js with its integrity hash, transformers.js)
  signature/     ✓ types.ts, topology.ts, resolve.ts      · lowerPrep.ts (phase 5)
  runtime/       ✓ decode.ts, prep.ts, files.ts, model.ts, shell.ts, index.ts
                   backends/{onnx,transformers}.ts, worker.ts (later)
  app/           spec.ts, defaults.ts, shell/ (the web components), theme.css      (phase 2)
  bundle/        ✓ manifest.ts, files.ts, modelFiles.ts, tests.ts, runtimeFiles.ts, build.ts, zip.ts
  targets/       ✓ html.ts, webApp.ts, singleFile.ts, page.ts
                   widget.ts, module.ts, modelFiles.ts (phase 2) · streamlit.ts, gradio.ts, fastapi.ts, notebook.ts, python/dlway_runtime.py (phase 4)
  publish/       huggingface.ts, huggingfaceAuth.ts, github.ts, projectFolder.ts   (phase 3)
  checks/        ✓ run.ts                                  · evaluateBundle.ts (phase 5)
  export/onnx/   writer.ts, layers/, parity.ts (phase 7)
  records.ts ✓, storage.ts ✓   (releases and trimming; the storage manager's provider and the size check before a build)
lib/ml/decodeOutputs.ts ✓   the one decoder the playground and exported pages use
lib/huggingface/token.ts           the existing token store, extended for sign-in: expiry, scopes, account
app/oauth/callback/huggingface/    the page that finishes a Hugging Face sign-in
app/.well-known/oauth-cimd/        the metadata document Hugging Face reads
components/studio/deployment/   the screen, one file per section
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

**Not exercised in a browser, only in tests:** a picture model, a text model, and a head on an encoder through the runtime; the camera. The browser runs covered a table model with one output and one with two.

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

### Phase 5: raw inputs

- A small **prep program**: about fifteen primitive steps (fill a missing value, scale, clip, log, one-hot, ordinal, map categories, date parts, tokenise with a fitted vocabulary, select and order columns). `lowerPrep.ts` translates a fitted PrepFlow or `fittedPreprocessing` asset into it and names any step it cannot express.
- An interpreter for it in the JavaScript runtime and in `dlway_runtime.py`. Two short interpreters instead of seventy transforms ported twice.
- The resolver follows lineage from the model's dataset version to the fitted preprocessing and offers "Visitors enter raw values" when every step translates. Otherwise it keeps feature-value inputs and says which step blocked it.
- A transform applied to the target column (scaling, a log) is inverted on the output.
- The bundle is scored on raw held-out rows and compared with the recorded evaluation.
- Typed text becomes correct for a model whose text was tokenised by PrepFlow, which fixes F9 for those models.

**Done when:** a model trained on a PrepFlow that scales numbers and one-hot encodes a category is deployed with a form asking for the original number and a dropdown of the original categories, and scores the same on held-out rows as its evaluation, in the browser and in the Streamlit app.

This phase can move ahead of phase 4 if tabular web apps matter more than Python apps.

### Phase 6: Hub models

- Before choosing: whether transformers.js can run the model, which precisions it offers and their sizes, licence, gated status.
- The model runs in a worker with a choice of precision and of WebGPU or WASM.
- An app per task, with the inputs each task needs: labels for zero-shot, question and context, languages for translation, a microphone for speech, boxes drawn for detection, streaming for chat. This closes F6 and F7.
- An option to copy the weights into the bundle, so the site does not depend on the Hub. Refused for gated models.

**Done when:** a zero-shot classifier and a speech-to-text model are each published as a static Space and work on a phone.

### Phase 7: smaller, faster, portable

- **ONNX export** from the saved topology and weights, in three stages by layer family: dense and merge layers (every tabular model), then convolution and pooling, then embeddings, recurrent layers and attention. An export is offered only after ONNX Runtime Web reproduces TF.js's outputs on the test cases and on random inputs. A layer the exporter does not know is named, and the TF.js targets are unaffected.
- ONNX Runtime as a back end in both runtimes. For Python apps it becomes the default wherever the exporter covers the model, and their requirements drop TensorFlow. Keras stays for the rest. A deployment already published on Keras is offered the switch as a new release. Nothing changes under a published app by itself.
- **Quantised weights** for the TF.js files, to 16-bit floats or 8-bit integers. TF.js reads both natively. The size saved and the accuracy change on held-out rows are shown before the person chooses.
- **Imported files:** an ONNX file or a TF.js `model.json`, with the signature read from the file where possible and completed by the person. Teachable Machine's labels file is read.

**Done when:** a convolutional image classifier exports to ONNX, passes parity, and its Gradio app installs without TensorFlow.

### Phase 8: automation

- A pipeline step, `deploy.publish`, that publishes a deployment's newest bundle to its destination after a quality gate approves. A scheduled retrain can then update a published app unattended, while the tab is open and a pasted Hugging Face token is saved. A sign-in token expires within hours, so with only that the step stops and asks for one click to sign in again.
- Copilot tools to create, inspect and publish a deployment. Command-palette actions.
- Docs and tutorial rewritten to match what was built. (The docs and README were corrected to what exists in phase 0, and are rewritten again as each phase lands.) The pricing page is switched off and no plan touches it.

### Phase 9: after launch

Each is its own piece of work, to be planned when reached: visitor feedback and its import into the Data Hub; monitoring and drift from prediction logs; explanations; password-encrypted weights; a serialisation format for classical models; deploying models trained on a kernel, which needs binary file transfer from the kernel first.

## 7. Verification

**What runs today (13 October):**

- `npx vitest run __tests__/deploy` and the deployment tests in `__tests__/lib/ml/`: signature, runtime parity, bundles, checks, records, storage, exported pages.
- `node scripts/deploy-ui-smoke.mjs`: the Studio's Deployment screen, in a browser, with a dev server (`RESEARCH_TEST_URL=http://localhost:3005/studio/projects`). It needs the network for TF.js.
- `DLWAY_BUNDLE_FIXTURE=.research-validation/bundle-fixture npx vitest run __tests__/deploy/fixture.test.ts`, then `node scripts/deploy-bundle-smoke.mjs`: bundles from a plain static server and from disk, in a browser. No Studio and no login.
- `npm run check:deploy-runtime`: whether the committed runtime matches its source.

**Planned for the rest:**

- **Unit:** the resolver's findings for each kind of model and each missing fact. Decoding for softmax, single sigmoid, several heads and regression. Bundle builds are deterministic and hash the same twice. Each generator's output for each model type, as snapshots. The prep program against `PipelineRunner.transform` on the same rows. The ONNX writer's bytes for small fixed models.
- **Browser smoke:** `scripts/deploy-ui-smoke.mjs`: train, deploy, predict in the preview, download, serve the zip from a throwaway static server, open it, and compare predictions and test cases. Run in Chromium and Firefox; a published site must not depend on Chromium-only APIs.
- **Signed-in pass, by hand:** publish to a throwaway Hugging Face account, once through sign-in and once with a pasted token, and to a throwaway GitHub repository. Update, roll back, unpublish.
- **Sign-in:** the token store gives nothing back once a sign-in token has expired. A callback whose state does not match is rejected. A blocked popup falls back to the redirect. No analytics request leaves the callback page. A feature that needs a scope the sign-in lacks asks for it and does not fail silently.
- **Python:** `selftest.py` over fixture bundles in CI, under the Keras pinned in phase 4 and under ONNX Runtime from phase 7. This machine has no Python, so Python output cannot be checked locally; a kernel can stand in when one is attached.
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
