# Fine-Tune and Model Builder integration plan

**Status:** Phases I0 to I4 are implemented (7 October 2026). **I5 (head-only graphs in the browser) is built (12 October 2026)**, for text, on top of the Fine-Tune module's phase 4 ([finetune_module_plan.md](finetune_module_plan.md)); see [5.1](#51-i5-decided-10-october-built-12-october). Where the earlier work differs from the plan: the Fine-Tune form keeps its own engine for continuing a model (stratified hold-out, best epoch, base-versus-tuned evaluation), so `tfFineTuneCodeGenerator.ts` is still used for every model and the "same script from the form and from a graph" test in I2 is not met; "Tune it as a graph" is the bridge instead. The Hugging Face blocks are written into the existing option-driven script generator through one mapping (`hubGraph.ts`), which the Fine-Tune form now goes through too. I4's figures are worked out from each model's `config.json` for BERT, RoBERTa, ELECTRA, DistilBERT, GPT-2 and the Llama-style families, and could not be checked against a real `print_trainable_parameters()` here (no PyTorch or PEFT on the build machine). Colab stays download-only and no time estimate is shown. The text below is the plan as written, before the work, edited where the work changed it.

**Repository reviewed:** DLWAY Web Studio, 6 October 2026 (`main` at `5422057`).

**Companion plan:** [finetune_module_plan.md](finetune_module_plan.md) covers the Fine-Tune module on its own. Its phase 0 is a prerequisite for everything here.

**Design source:** [design/ModelBuilder.dc.html](design/ModelBuilder.dc.html), artboards 2f and 1h (a Hugging Face fine-tune drawn as a graph) and 2d and 1f (the memory check).

**Objective:** Make designing, training, fine-tuning and deploying a model one continuous path, and let a fine-tune be drawn in the Model Builder where a graph says something a form cannot.

**Navigation:** [The seams today](#2-the-seams-today) · [Three integrations](#3-three-integrations) · [What the artboards need](#4-what-the-artboards-need) · [Phases](#5-phases) · [Decisions needed](#6-decisions-needed)

## 1. Summary

Today the two modules do not meet. The Model Builder trains a model and, for most people, does not keep it; the Fine-Tune module lists kept models and finds none. Where a model is kept, nothing records which graph produced it, and the builder has no idea of a frozen layer or of starting from existing weights.

Three integrations follow, in order of value for the work involved:

1. **Handoff.** A trained model is kept, linked to its graph, and one click from Fine-Tune and Deploy.
2. **Fine-tune as a graph, for DLWAY's own models.** Open a trained model in the builder with its weights, mark layers frozen or trainable, swap the head, and train. This is real transfer learning with what the Studio already runs.
3. **Hub models as blocks.** The artboards' picture: a pretrained encoder, an adapter and a head on the canvas, generating a Python fine-tune. Most of this is new, and some of what the artboards show has no source of truth yet.

## 2. The seams today

| # | Seam | Where | Effect |
| --- | --- | --- | --- |
| S1 | A model trained from the builder is saved only into an open project folder. | [CodeEditor.tsx](components/studio/CodeEditor.tsx) run path; finding F1 of the module plan | Nothing reaches Fine-Tune or Deploy for most people. |
| S2 | A finished run offers nothing to do with the model. | [builder/Dock.tsx](components/studio/builder/Dock.tsx) | The person has to know to go to another module, where the model then is not. |
| S3 | A saved model does not record the model graph or the dataset version it came from. | The editor's save handler registers no asset | No lineage from design to model; a model cannot be reopened as its graph. |
| S4 | A graph cannot say "frozen" or "start from these weights". Fine-tuning freezes "all but the last N layers" by position. | [builder/layerRegistry.ts](components/studio/builder/layerRegistry.ts) has no trainable setting; [tfFineTuneCodeGenerator.ts](components/studio/builder/tfFineTuneCodeGenerator.ts) | Transfer learning cannot be designed, only approximated by a number. |
| S5 | Two generators train the same kind of model differently. The builder's handles targets, splits, early stopping and checkpoints; the fine-tune generator encodes data its own way. | [builder/tfCodeGenerator.ts](components/studio/builder/tfCodeGenerator.ts), [builder/tfFineTuneCodeGenerator.ts](components/studio/builder/tfFineTuneCodeGenerator.ts) | A model tuned on the data it was trained on is prepared differently the second time. |
| S6 | The builder has no pretrained blocks, and the Hub script generator takes options, not a graph. | [builder/hfFineTuneCodeGenerator.ts](components/studio/builder/hfFineTuneCodeGenerator.ts) | The artboards' graph would be a picture with nothing behind it. |
| S7 | The resource estimate counts every parameter as trainable. | [builder/resourceEstimator.ts](components/studio/builder/resourceEstimator.ts) | Memory and "trainable" figures are wrong for a partly frozen model. |

## 3. Three integrations

### 3.1 Handoff

- **Keep the model** (module plan, phase 0), registering a `modelArtifact` asset whose inputs are the model graph asset and the dataset, and a `trainingRun` asset with the settings and the final metrics.
- **Say what was kept.** The run dock's result line names the saved model and where it is (project folder or this browser).
- **Offer the next step** on a finished run: "Fine-tune", "Deploy" and "Add to pipeline", each opening the other module with this model already chosen, through the existing `requestOpenView` mechanism.
- **Come back.** A model in Fine-Tune or Deploy that has a linked graph offers "Open its design", which makes that graph the active one in the builder.

### 3.2 Fine-tune as a graph, for DLWAY's own models

What a graph adds over the Fine-Tune form is exactly what the form cannot say: which layers stay frozen, and what replaces the head.

- **Open a trained model as a graph with weights.** From a model with a linked graph: the builder loads the graph and notes the model as its starting weights. A model with no graph (imported, or trained from hand-written code) stays in the Fine-Tune form.
- **A trainable setting on every weighted layer**, shown on the card as a lock, with "Freeze everything above here" on a selected layer.
- **Starting weights as a training setting.** "Start from: random | the weights of `<model>`". Weights are matched to layers by name; a layer that is new or whose shape changed starts fresh, and the pre-train check lists which layers are warm and which are not.
- **Head replacement is ordinary editing.** Delete the old final layers, add new ones, connect; the warm-start list shows the result.
- **One generator.** The builder's TF.js generator gains starting weights and per-layer trainable flags. The Fine-Tune module's "continue training" path then calls this generator with the model's own graph, and `tfFineTuneCodeGenerator.ts` remains only for models that have no graph. (S4, S5)
- **Estimates that know about frozen layers.** Parameter and memory figures split into trainable and frozen; frozen layers hold no gradients or optimizer state. (S7)

The Python (Keras) target can follow the same design once the kernel can be handed the starting weights; until then the starting-weights control is offered for the browser runtime only and says so.

### 3.3 Hub models as blocks

A separate family of nodes, because a pretrained transformer is not a stack of the builder's layers:

| Block | Settings | Becomes in the script |
| --- | --- | --- |
| Text input | column, maximum tokens | the tokenizer call |
| Pretrained model | Hub model id, chosen through the existing search | `AutoModel…from_pretrained` |
| LoRA adapter | r, alpha, dropout, target modules | `LoraConfig` and `get_peft_model` |
| Task head | task, number of classes from the target column | the model class and its labels |
| Output | target column | labels and metrics |

Rules that keep it honest:

- **These blocks generate Python only.** The runtime control shows the browser as unavailable for such a graph, with the reason. Head-only tuning in the browser (module plan, phase 4) is the exception: a graph of pretrained model, frozen, plus a head of ordinary layers can run in the browser, and that is a real case to support.
- **The two families do not mix freely.** Ordinary layers may follow a pretrained model as its head; nothing else connects across. Validation says which connections are refused and why.
- **The script is generated from the graph**, by a new generator that replaces today's option-driven one, so editing a block changes the script. The Fine-Tune module's export path then builds the same small graph behind its form.

## 4. What the artboards need

Each element of artboards 2f and 1h, and where its content would come from.

| Element | Source | Status |
| --- | --- | --- |
| The five nodes | New block family (3.3) | To build |
| "66.9M params" | The Hub's model information reports a parameter total for models published as safetensors. Shown when present, otherwise left out. | Needs a field added to the detail route; confirm the field per model |
| "0.6M trainable · 0.9%" | Computed from the adapter's r and target modules and the model's `config.json` (layer count and widths), for architectures DLWAY knows. Otherwise the script's own `print_trainable_parameters()` output after a run. | To build; exact only for known architectures |
| "LoRA adapter · q,v" | A target-modules setting, with per-architecture defaults | To build; missing from today's generator |
| "FROZEN BACKBONE" band | Derived from the graph: every pretrained block without full fine-tuning | To build |
| `finetune.py` pane with Copy | The Code tab of the dock, already there | Exists once the generator is graph-driven |
| "Open in Colab" | DLWAY cannot open a notebook in Colab for the user. What is possible: download a notebook that Colab opens, or push it to a GitHub repository the user has connected and link to Colab's GitHub address. | Download: small. Push and link: needs Source Control credentials |
| "Est. T4 · ~14 min / epoch" | No source. An honest figure needs a measured step time on the actual hardware. Possible only after a run has started on an attached kernel. | Left out until kernel runs exist (module plan, phase 5) |
| "↓ finetune.py" | The existing download | Exists |

The memory check on artboards 2d and 1f is delivered separately in the Model Builder and is reused here: it needs the trainable and frozen split from 3.2 to be right for a partly frozen model.

## 5. Phases

| Phase | Work | Depends on | Done when |
| --- | --- | --- | --- |
| I0 | Handoff (3.1): keep the model with lineage, name it in the dock, next-step actions, "Open its design". | Module plan phase 0 | Train in the builder, press Fine-tune, arrive with the model chosen; from the tuned model, open its design. Covered by the smoke test. |
| I1 | Trainable setting, freeze-above, split estimates (3.2). | I0 | A frozen layer's weights are unchanged after a run (checked in a test that compares weights), and the estimate shows the split. |
| I2 | Starting weights and the single generator (3.2). | I1 | Tuning from the form and tuning the same model as a graph produce the same script for the same settings. `tfFineTuneCodeGenerator.ts` is used only for graphless models. |
| I3 | Block family, validation and the graph-driven Python generator (3.3); Fine-Tune's export path moved onto it. | Module plan phase 3 | Each task DLWAY lists generates a script that runs on a kernel for a tiny dataset; editing a block changes the script. |
| I4 | Parameter figures and trainable share (section 4). | I3 | Figures match the script's own printout on three known models; unknown architectures show no figure. |
| I5 | Head-only graphs in the browser. | Module plan phase 4, I3 | A pretrained block plus Dense head trains in the browser and runs in Deploy. **Built 12 October** ([5.1](#51-i5-decided-10-october-built-12-october)). |

### 5.1 I5 (decided 10 October, built 12 October)

**The idea, as designed and as built: turn the head graph into an ordinary graph, and reuse everything.** A graph of `hf_text` → `hf_pretrained` → ordinary layers → `output` is, to the estimator, the memory check, the validation and the code generator, an ordinary model whose Input is the encoder's vector. All of it is in `components/studio/builder/` and `lib/fineTune/head/`.

1. **Rules** (`hubGraph.ts`). `hubFamily` says which kind a graph is: a **head on the encoder** once ordinary layers are drawn and there is no adapter or Task head, a **LoRA fine-tune** otherwise. `connectionRefusal` allows Dense, Dropout, BatchNorm, LayerNorm and the activation layers after a Pretrained model, refuses anything else (a Conv layer "makes one vector for each text … does not read a vector"), refuses an adapter or a Task head once ordinary layers follow the model (and the reverse), and does not take the Output straight off the model. It takes the graph's connections as a fourth argument, which the editor passes at each of its four call sites. `hubGraphProblems` has a list for a head graph: the blocks, a regression Output, the columns against the data, an encoder that cannot run here or reads pictures (the Hub's answer, from `encoderSupport`), and a limit of 5,000 rows (`HEAD_GRAPH_MAX_ROWS`). An Output that names no task is read as a classifier, as the generator reads it; regression is left out of this version on purpose.
2. **The synthetic graph.** `headGraphToModelGraph(graph, dimension)` replaces the Text input and the Pretrained model with one Input of the encoder's vector size. The vector size before the encoder has run is read from the model's `config.json` (`hidden_size`, `dim`, `d_model` or `n_embd`), and the measured size replaces it after Train. `validateGraph` runs the blocks' problems and then the ordinary validation on that graph and on `headDatasetShell` (a header-only table with one row for each class, zeros for vectors), so "units against classes" and the like are the ordinary checks' own. `useBuilderGraph` computes the estimate, the memory check, the reachable set and the Code tab on that graph.
3. **A table of embeddings stands in for the dataset.** At Train time `prepareHeadRun` runs the encoder over the Text input's column (one text at a time for a quantized encoder, with progress in a toast; see phase 4 of the module plan for why) and makes rows `e0 … e383`, the class column, and the data's own split column when it has one, under the **real dataset's name** so the kept model is linked to it. The generated code reads them as `hubData`. The Code tab, before a run, shows the same code against the header-only table.
4. **The saved model names its encoder.** `GenerateTFJSCodeOptions.encoder` sets the modality (`{ input: "text", output: "classification" }`), writes `encoder` into the `saveModel` metadata and leaves out `featureNames`. The generator also starts a head at **a learning rate of 0.02** instead of Adam's 0.001 (the trap of the module plan's 7.1: a graph trained at 0.001 for 160 steps answered the wrong way round in a test); an Adam layer on the canvas still decides, and the code says so in a comment.
5. **Size of the data in the run.** The table travels as `hubData` text inside the generated code. Rounded to five decimals, 5,000 rows of 384 is about 17 MB of text, which is why a head graph reads up to 5,000 rows where the Fine-Tune head tuner, which hands the vectors over as arrays, reads 20,000. Handing the table over through `RunExtras` was not needed.
6. **The screen.** A **Head on a text encoder** template (Text input, an encoder, one sigmoid unit, an Output; two classes are one sigmoid unit and a binary Output, as the builder draws them, and a column with more classes asks for a unit each and says so). The runtime control shows "Runs in the browser · encoder frozen" for a head graph (and "Browser unavailable · script" for a LoRA one); Train is on, and reads the texts first (the button says "Reading…"); the Pretrained card keeps its "Frozen backbone" band and shows the vector's size ("384 per text"); the status line gives the encoder's own parameters as frozen; the Add-input suggestions are not offered. The kept model has the **Fine-tune** and **Deploy** actions of any run.
7. **Fine-Tune's "Tune a head here"** has **Open as a graph**, which draws the same head (`headGraphFromSettings`, a linear probe or with a hidden layer and dropout) through `openHubGraphInBuilder`, with the epochs, batch size and early stopping carried over.

**Verified.** [__tests__/builder/headGraph.test.ts](__tests__/builder/headGraph.test.ts) (24 tests): the rules, the family, the problems, the synthetic graph and table, and **two real runs on TF.js** (a softmax head and the builder's binary drawing): the encoder reads a dataset, the generated code trains, the kept model names its encoder, and Deployment's inference reads text through it and answers. [scripts/head-graph-ui-smoke.mjs](scripts/head-graph-ui-smoke.mjs), both themes, with the real Hub and all-MiniLM-L6-v2: the template, the encoder card, the browser runtime, the columns, a Conv layer not connected, the code, Train, the model kept, Deployment's playground ranking a fresh sentence "Positive". The existing [scripts/builder-hub-smoke.mjs](scripts/builder-hub-smoke.mjs) (the LoRA family, including the refused ordinary layer, which is still refused while an adapter is present) and `builder-handoff-smoke` still pass; two older tests that asserted the superseded refusal text were updated.

**Pictures in a graph: built 23 November 2026** (a Picture input, a template, the pictures read for the graph's table; [the Fine-Tune plan, 10.2](finetune_module_plan.md)). **Not done.** Python (Keras) for a head graph (it is TF.js only, in the browser); the adapter-style trainable-share figures for a head; a Start-from for a head graph.

I0 to I2 use only what the Studio already runs and deliver real transfer learning. I3 onward is the artboards' picture and is mostly new surface.

## 6. Decisions needed

1. **Order.** Is I0 to I2 (transfer learning for DLWAY's own models) the right first target, with the Hub blocks after? It is the larger gain for less new surface.
2. **One module or two.** Once a fine-tune can be drawn in the builder, should Fine-Tune remain a separate module (a quick form and the run history) or become a mode of the builder? This plan assumes it remains.
3. **Colab.** Download-only, or push to a connected GitHub repository and link?
4. **Time estimates.** Leave them out until measured, as proposed, or show a labelled rough guide?

**Status of these four:** the owner did not answer them. I0 to I4 were built with the defaults each question states (transfer learning first; Fine-Tune stays a separate module; Colab is download-only; no time estimate shown). Raise them again if any default is wrong.

## 7. Not in this plan

- LoRA or full transformer training in the browser. Not excluded by a hard limit, only by the size of the work; the module plan's phase 6 says what it would take and proposes a spike.
- Converting a Hub model into the builder's ordinary layers.
- Rebuilding a graph from a saved model's topology when no graph is linked.
