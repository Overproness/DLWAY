# Remaining and held out

What is not built in the Fine-Tune, storage and Model Builder work, and why. Written 13 October 2026, after the second pass and Path C. [finetune_module_plan.md](finetune_module_plan.md) (7.4 for what is built, 10 for where to pick up) and [finetune_model_builder_integration_plan.md](finetune_model_builder_integration_plan.md) carry the detail; this file is the short list. Everything here is uncommitted work in a tree other people are also editing.

Three kinds of item, in this order: held on purpose, waiting for a decision, and not done yet.

## Held on purpose

### The browser LoRA spike (phase 6)

**What it is.** Train LoRA on a small transformer (DistilBERT first) in the browser, in TF.js on the WebGPU backend: load the Hub weights, add LoRA to the query and value projections, train a few steps on a short text task, and measure the real step time and peak memory. Check the forward pass against PyTorch's on the same input. It is a spike, not a feature: days of work to find out whether the feature is worth building.

**Why it is held.** Decided on 13 October to build Path C (a kernel) and hold this.
- It only reaches models of about 100 million parameters or fewer, which head tuning (built, measured) already serves for classification. A kernel reaches the 1B-plus models people actually want to LoRA, which no browser path can.
- Every architecture would be written again in TF.js and checked against PyTorch. The check needs a machine with Python and PyTorch; the build machine for this repository did not have PyTorch (the kernel test environment of 13 October does, which would help).
- The hardware is not the obstacle. Measured on 12 October on an RTX 3050 6 GB laptop GPU, the encoder forward pass ran at about 0.45 TFLOPS through ONNX Runtime on WebGPU. That was inference in ONNX Runtime, not training in TF.js, so it says the GPU is fast enough and nothing about TF.js's speed for transformer training, which is the open question the spike would answer.

**When to revisit.** If users hit head tuning's accuracy ceiling on small encoders (a head scores well below what a LoRA run on a kernel reaches on the same rows), or if a way to run the adapter in the browser appears, which would let a browser-tuned model be deployed too. Phase 6 of the Fine-Tune plan has the spike's exact definition.

## Waiting for a decision

- **A folder added through the Add data wizard cannot be tuned.** The wizard keeps an ImageFolder as one dataset of files for the Structure manager and makes no table; Fine-Tune and the Model Builder read a `media_ref` table, which a folder dropped on the library page does make. Fine-Tune now says so; the question is whether the wizard should also make the table (an action beside the Structure manager's Manifest tab, writing `media_ref` and `label` from the files and folder roles; `deriveClassLabels` already reads the classes) or whether the two paths should become one. Data Hub's call. (Plan 10.2, item 3.)
- **Retiring the Data Hub's older storage dialog: done (21 November).** The Projects Storage tab gained "Clean up unused files" (the old dialog's orphan sweep, plus the open project's own unreferenced files), the three Data Hub entries (the sidebar button, the home tile and the command palette) now open that tab, and `StorageManager.tsx` is gone. The two things only the dialog had were not kept: the raw list of every stored file with a delete beside each (the Storage tab lists the same files by what uses them, and refuses a delete that something depends on) and the link to job history from inside it (Data Hub's own Jobs screen still has it). The `gc` job handler stays; the code editor enqueues it on close.
- **Fixed storage cap.** Decided against on 10 October. Not to be built.

## Not done yet

In the order they would most likely be wanted.

- **Pictures in the Model Builder's head graph.** The graph's Text input is text only. A picture variant touches about ten files: a Picture input block, the graph's validation and column rules, embedding the pictures for the graph's table, the template, the generator's encoder option, the inspector, the card text, and tests and a smoke. "Open as a graph" from Fine-Tune is text only for the same reason. (Plan 10.2, item 4.)
- **Explain for a head on an encoder.** Evaluate and Batch predict score one; Explain refuses it, with the reason. Its methods work on table columns, and for a text the useful explanation is by word (leave a word out and watch the answer move), which is a new method.
- **A provider for Deployment's bundles and releases** in the storage manager, with the trimming and the size check before a build. The bundles do not exist yet; pipeline packages already have a provider. It registers from `lib/deploy/storage.ts` when they do; the manager needs no change.
- **Persisting embeddings across sessions.** They are kept for the session only. Re-reading costs about 100 texts a second (quantized) or 47 ms a picture on the GPU, so it is a convenience, not a need; it would add a line to the storage manager's encoder card.
- **Storage manager, what is left:** deleting from a project that is not open (each module's delete works on the open project; research needs its write lock), and a repair for an item whose files are not in browser storage (what repair means differs by kind, so it is a per-module action).
- **Encoder speed, what is open:** fp16 weights (half the fp32 download; need the `shader-f16` feature; not measured), larger picture encoders (ViT-base), and a GPU with less memory than 6 GB.
- **A smarter hidden-layer unit check for a head** than the ordinary one.

## Path C, what it leaves for later

Path C (phase 5, LoRA on an attached kernel) is built, on 13 October: Fine-Tune → Hugging Face Hub → **Write a LoRA script** → **Run it on a kernel**. [finetune_module_plan.md](finetune_module_plan.md) 7.4 says what it does and how it was checked ([docs/remote-compute.md](docs/remote-compute.md) has the mechanism). These are the parts it does not do, or that have not been checked.

**Not checked.**
- **Kaggle and Colab.** It was run against a real local Jupyter server (Linux, with a real 4-million-parameter model, a stop, a reload with a reconnect, a 40 MB transfer, in both themes). What a provider does with a process left running after the browser went away, how long it keeps a session alive, and how its Jupyter server treats output sent fast are the provider's, and were not tried. The first Kaggle run is the real test of "it outlives the tab"; the screen says "lost contact" and offers Reconnect rather than calling a run failed, but it cannot make a provider keep its session.
- **A CUDA run.** The test kernel could see a GPU but had a CPU-only PyTorch (the card warns about exactly that). Mixed precision on a GPU is in the script and was not run.
- **The relay with a public server.** Direct and relay use the same calls, and the relay's rate limit is respected by the pacing, but only the direct path was driven.
- **A language model that means something.** The causal-LM script ran end to end on CPU with a tiny random GPT-2; its numbers say nothing.

**Not built.**
- **Running the tuned adapter in the browser or in Deployment.** transformers.js cannot apply a LoRA adapter, so the result of a kernel run is an adapter you download and use with PEFT, not a model Deployment can serve. The way to make it one is to have the kernel merge the adapter into the base model and export it to ONNX, then bring that back as an ordinary encoder model. That is an idea, not verified, and a large download for anything but small models.
- **A LoRA script for pictures.** There is a template for text only (as before).
- **Gated Hugging Face models.** The kernel needs its own access token for them; DLWAY does not send one.
- **Resuming when the provider ended the session.** A run survives the tab closing, a reload, a kernel interrupt and a kernel restart, and DLWAY reconnects to it; it does not survive the folder or the process being gone.
- **Reconnecting by itself.** A run left by a reload is listed as running and needs **Reconnect** to be looked at again; nothing looks at it until you do.
- **More than one run at a time on the screen.** The screen shows one run in progress. Several can exist on the kernel; each is picked up in turn.
- **Adapters over about 300 MB** are left on the kernel with the path to them, and data over 25 MB is not sent. Both limits are constants (`MAX_FETCH_BYTES` in [lib/fineTune/kernel/job.ts](lib/fineTune/kernel/job.ts), `MAX_DATASET_BYTES` in [useKernelRun.ts](components/studio/finetune/useKernelRun.ts)).
- **Cleaning up by itself.** A run's folder stays on the kernel until **Remove from the kernel**.
