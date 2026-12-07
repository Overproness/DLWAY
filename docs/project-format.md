# The portable project format (v1)

A DLWAY project in a folder that **another program can use**: the Web Studio writes it, a Python runner trains from it, the Desktop IDE launches that runner, and the Web Studio reads the result back. This document is the specification. The definition is the zod schemas in [`lib/portable/schema.ts`](../lib/portable/schema.ts); the JSON Schemas generated from them are in [`public/schemas/portable/v1/`](../public/schemas/portable/v1/), and are what Python and Rust validate against.

## Status

This document describes **version 1 of the format**. What exists today (Phases 0 to 4 of the plan):

| Part | State |
|---|---|
| The schemas, the JSON Schemas, the canonical-JSON hash shared with Research | **Built and tested** |
| Two golden fixtures: [`iris-mlp`](../__tests__/fixtures/portable/v1/iris-mlp), [`digits-cnn`](../__tests__/fixtures/portable/v1/digits-cnn) | **Built.** Real Parquet; every hash recomputed by a test. Each holds a design, a dataset version and one *pending* run. There is **no completed run**: its weights and metrics must come from the runner or the browser, and are added when those exist. |
| Opening a folder no longer reads binary or large files into the editor | **Built, partly verified.** The decision logic ([`lib/studio/folderScan.ts`](../lib/studio/folderScan.ts)) is unit-tested; its wiring into the Code editor is type-checked but **has not been run in a browser**, so the plan's check (a 200 MB Parquet file does not slow opening or grow page memory) is still to do. |
| The IR compiler and the canvas's portability badge ([`lib/portable/ir/`](../lib/portable/ir)) | **Built and tested** (Phase 1), including against TensorFlow.js. |
| The PyTorch generator ([`lib/portable/lower/pytorch.ts`](../lib/portable/lower/pytorch.ts)), the Python runner ([`lib/portable/runner/python/`](../lib/portable/runner/python)), the dataset export and Parquet writer ([`lib/portable/data/`](../lib/portable/data)), writing the whole project to a folder or a zip ([`export.ts`](../lib/portable/export.ts), [`write.ts`](../lib/portable/write.ts), [`zip.ts`](../lib/portable/zip.ts)), the "Export portable project" command | **Built and tested** (Phase 2). The runner has been run on CPU only; no GPU run has been made. |
| Weights between TF.js and the canonical layout, `weights.safetensors` ([`lib/portable/weights/`](../lib/portable/weights)), the browser's and the runner's training held equal (batch-norm, losses, Adam, AdamW, SGD, RMSProp), browser runs written to `dlway/runs/` ([`browserRun.ts`](../lib/portable/browserRun.ts), [`keepRun.ts`](../lib/portable/keepRun.ts)), a native run warm-started from one | **Built and tested** (Phase 3). Writing a browser run at the end of a real run is wired but **has not been run in a browser** (see the plan's status). |
| Reading runs back into the Web ([`read.ts`](../lib/portable/read.ts), [`importRuns.ts`](../lib/portable/importRuns.ts), [`weights/tfModel.ts`](../lib/portable/weights/tfModel.ts)), the Runs tab's "Check for new runs" | **Built and tested** (Phase 4), including a run trained by the Python runner whose model, deployed page and Evaluate numbers match the runner's. Read once in a real browser (headless Chromium, a folder in the page's private file system, `scripts/portable-roundtrip-smoke.mjs`); not yet through the browser's own folder picker and permission prompt. |
| "Open in Desktop" | **Built on both sides** (26 November 2026): the web Studio's *Scale to GPU* and Projects-page button, and the Desktop's Portable Projects panel (`DLWAY-IDE`). The CUDA, stop, resume, kill and edited-file cases of the reference-laptop checklist below were run on an RTX 3050 through the Desktop's code; the Desktop window itself has not been clicked through. |

## Layout

```
<project folder>/
  dlway.json                                 marker + index
  dlway/
    designs/<design-slug>/
      graph.json                             the canvas graph, as the Builder keeps it
      ir.json                                the portable model, compiled from graph.json
      pytorch/
        model.py                             an nn.Module generated from ir.json
        runner/                              train / evaluate / predict / self_check   (specified)
        requirements.txt
      tfjs/model.json                        the last browser build                    (specified)
    datasets/<dataset-slug>/v<N>/
      manifest.json
      data.parquet                           or  images/…  +  labels.parquet           (images: specified)
    runs/<run-id>/
      config.json                            what the runner is asked to do
      run.json                               what ran. Written last: its presence means the run is over
      events.jsonl                           progress, appended while the run goes
      history.json  weights.safetensors  model.onnx  checkpoint.pt                      (written by the runner)
    env/
      environment.json
  .dlway/                                    the Web Studio's own browser-state mirror. Not part of this format.
```

`dlway/` is visible on purpose: a person should be able to open the folder and read `model.py`. `.dlway/` stays hidden and is not part of this format: it is the two Studios' own.

**The Studio workspace travels beside the format**, so a folder opens in the other Studio with its data, preparation steps, models, runs and dashboards: `.dlway/records.json` (written and read by [`lib/projectFolder/records.ts`](../lib/projectFolder/records.ts); secrets are never in it) and the dataset files it names under `.dlway/store/projects/<project-id>/blobs/`. The Web Studio writes it while a project has a folder; the Desktop writes it beside its own `.dlway/project.db`. Each write has a revision: an app loads a revision once and never overwrites one it has not seen.

## Conventions

**Paths** are relative to the project folder, use `/`, and contain no `..`, `.` or empty segment, no drive letter (`:`), no backslash and no control character. The JSON Schema checks the pattern; the segment rule needs a function ([`isSafeRelativePath`](../lib/portable/schema.ts)), which every reader must apply.

**Hashes** are written `sha256:` followed by 64 lowercase hex digits. Three things are hashed:

| Hash | Of |
|---|---|
| a **file** (`files` in `dlway.json`, `sha256` in a manifest or an artifact) | the file's bytes |
| a **JSON value** (`irHash`, `provenance.graphHash`) | the **canonical JSON** of the parsed value, as UTF-8 |
| a dataset version's **`contentHash`** | the canonical JSON of the array `[[path, sha256], …]` of its files, sorted by path |

**Canonical JSON**: object keys sorted by UTF-16 code unit at every level, no whitespace, numbers as ECMAScript writes them (`1e-8`, `1e+21`, `0.000001`, `-0` as `0`). It is implemented twice, [`canonicalJson`](../lib/portable/hash.ts) in TypeScript and `PYTHON_CANONICAL` beside it in Python, and a test holds the two to the same bytes, including keys outside the Basic Multilingual Plane. File formatting does not matter to a JSON-value hash; only the parsed value does.

**Objects are open.** A reader keeps a field it does not know and does not refuse the file. A writer never changes the meaning of an existing field in the same `formatVersion`.

**Times** are ISO 8601 UTC (`2026-11-01T10:15:12.000Z`).

## `dlway.json`

The marker and an **index**. The folder is the truth; the index is a convenience either side can rebuild by walking `dlway/`.

| Field | Meaning |
|---|---|
| `format` | `"dlway-project"` |
| `formatVersion` | `1` |
| `id`, `name` | the Web project's id (the Desktop keys its folder registry on it) and its name |
| `revision` | integer, bumped by every writer. Two writers that saw the same revision and both wrote have conflicted. |
| `writer` | `{ app: "web-studio" \| "desktop" \| "runner", version, at }` |
| `designs[]` | `{ id, slug, path, irHash, portable, notPortable: [{ nodeId, reason }] }`. `portable` is false exactly when `notPortable` lists blockers. |
| `datasets[]` | `{ id, slug, versions: [{ id, number, path, treeId, contentHash, rows, bytes, storage }] }`. `storage` is `folder` (the files are here) or `external` (too large to copy; the manifest's `source` says where to get them). |
| `runs[]` | **finished** runs only: `{ id, path, designId, datasetVersionId, runtime, status }`. A folder with `config.json` and no `run.json` is a run in progress elsewhere. |
| `files` | every file a DLWAY writer produced, with the hash it wrote. A different hash on disk means somebody edited the file; a writer then asks Keep / Replace / Keep both instead of overwriting. `dlway.json` itself is not listed. |

**Version check first.** Before trusting anything else, a reader parses only the header (`projectCompatibility`): `format` is `dlway-project` and `formatVersion` is a positive integer. A version **newer** than the reader understands is read-only for it. The v1 schema itself refuses a version-2 file, so a reader that skips the check fails loudly rather than misreading.

**Consistency** (`projectConsistencyProblems`) is separate from validity, because a stale index must stay readable: duplicate ids or slugs, a run naming a design or dataset version the index lacks, `portable` contradicting `notPortable`. These are reported, not thrown.

## The design

### `graph.json`

The Model Builder's graph, unchanged: `{ nodes: [{ id, type, x, y, config }], connections: [{ id, fromNode, fromPort, toNode, toPort }], viewport, training }`. It is the source; `ir.json` is compiled from it. Node ids look like `node_3_1761955200000`, and the TF.js layer for a weighted node is named `L_<node id>`.

### `ir.json`: the portable model

The IR says **what the model is**, never what a library does when a value is left off. Every default is written out.

| Field | Meaning |
|---|---|
| `irVersion` | `1` |
| `designId` | the design this was compiled from |
| `input` | `{ shape, layout }`: `shape` excludes the batch axis. `layout` is `NC` (a vector), `NTC` (a sequence: steps, then features), `NHWC` or `NCHW`, as the data is stored. A tabular feature list is read in order and reshaped **row-major** into `shape`. |
| `ops[]` | in **topological order**: an op reads `"input"` or an op listed before it |
| `output` | `{ id, kind }`: the op whose result is the model's answer, and whether that is `logits`, `probabilities` or `values`. A canvas that ends in softmax is `probabilities`; the loss then reads probabilities. |
| `parameters[]` | the contract between runtimes (below) |
| `training` | loss, optimizer, epochs, batch size, shuffle, **seed**, early stopping |
| `data` | task, features, target, **classes in the order the outputs are in**, split |
| `provenance` | `graphHash` (of `graph.json`) and the compiler's name |

**Ops** (the v1 portable subset). `id` is a Python-style identifier and becomes the PyTorch submodule name; `nodeId` (optional) is the canvas node it came from; a Dense or Conv with an activation becomes **two ops** that share the node.

| `kind` | inputs | `params` |
|---|---|---|
| `dense` | 1 | `units`, `bias` |
| `conv2d` | 1 | `filters`, `kernel` [kh, kw], `stride` [sh, sw], `padding`, `dilation` [dh, dw], `bias` |
| `maxpool2d` | 1 | `kernel`, `stride`, `padding` |
| `avgpool2d` | 1 | `kernel`, `stride`, `padding`, `countIncludePad` |
| `globalavgpool2d`, `globalmaxpool2d`, `flatten` | 1 | — |
| `reshape` | 1 | `shape` (a vector or sequence read as another of the same size, row-major) |
| `embedding` | 1 | `vocab`, `dim` (token ids in, read from a vector of numbers; an id outside `[0, vocab)` is an error on the PyTorch side) |
| `conv1d` | 1 | `filters`, `kernel`, `stride`, `padding` (`pads: [before, after]`), `dilation`, `bias` (over `[steps, channels]`) |
| `maxpool1d`, `avgpool1d` | 1 | `kernel`, `stride` (windows are never padded) |
| `spatialdropout1d`, `alphadropout` | 1 | `rate` (the identity when the model is used) |
| `depthwiseconv2d` | 1 | `kernel`, `stride`, `padding`, `bias` (one kernel for each channel; depth multiplier 1) |
| `separableconv2d` | 1 | `filters`, `kernel`, `stride`, `padding`, `bias` (a depthwise convolution, then a 1×1 one that holds the bias) |
| `convtranspose2d` | 1 | `filters`, `kernel`, `stride`, `crop` (`pads` cut from the full result), `outputPadding` (cells after it that only the bias reaches), `bias` |
| `lstm`, `gru`, `simple_rnn` | 1 | `units`, `returnSequences`, `bidirectional`, `dropout` |
| `batchnorm` | 1 | `epsilon`, `runningAverageDecay` (not either library's `momentum`, which mean opposite things) |
| `layernorm` | 1 | `epsilon` (over the last axis) |
| `dropout` | 1 | `rate` |
| `relu`, `silu`, `sigmoid`, `tanh`, `softmax` | 1 | — (softmax over the last axis) |
| `leaky_relu` | 1 | `negativeSlope` |
| `gelu` | 1 | `approximate`: `none` or `tanh` |
| `add`, `multiply`, `average` | ≥ 2 | — (element by element; the shapes must be the same) |
| `subtract` | 2 | — (first minus second) |
| `concat` | ≥ 2 | `axis` (in the IR's layout, batch excluded) |
| `mish` | 1 | — |
| `groupnorm` | 1 | `groups` (must divide the channels, or the features of a vector), `epsilon` |
| `instancenorm` | 1 | `epsilon` (each channel of each sample on its own; a channel of a vector is one number, which has no spread: it is an error) |
| `rmsnorm` | 1 | `epsilon` (over the last axis; a scale and no shift) |
| `adaptiveavgpool2d` | 1 | `output` [h, w] (the windows PyTorch's `AdaptiveAvgPool2d` uses; the ONNX file is written bin by bin when the sizes do not divide) |
| `permute` | 1 | `dims` (the axes of a sequence or a feature map in a new order, 1-indexed, batch excluded) |
| `repeatvector` | 1 | `n` (a vector becomes `n` copies of itself, as a sequence) |
| `timedense` | 1 | `units`, `bias` (one Dense applied to every step) |
| `convtranspose1d` | 1 | `filters`, `kernel`, `stride`, `crop`, `outputPadding`, `bias` |
| `attention` | 1 | `heads`, `dim`, `dropout` (multi-head self-attention over a sequence; each head has its own query, key and value) |
| `crossattention` | 2 | `heads`, `dim` (queries from the first input, keys and values from the second) |
| `positionalencoding` | 1 | `maxLen` (sinusoidal, added; a table, not a weight) |
| `transformerencoder` | 1 | `dModel`, `heads`, `layers`, `ff`, `dropout` (PyTorch's `nn.TransformerEncoder`, batch first, post-norm) |
| `transformerdecoder` | 2 | `dModel`, `heads`, `layers`, `ff`, `dropout` (target, then memory) |
| `feedforward` | 1 | `dModel`, `ff`, `activation`, `dropout` (two Dense layers with the activation between) |

A bidirectional LSTM, GRU or SimpleRNN is the same op with `bidirectional: true` (its weights are `forward_kernel`, `backward_kernel`, …).

**No TF.js layer (`pytorchOnly`).** The layers that TF.js has no layer for (Mish, Subtract, GroupNorm, InstanceNorm, RMSNorm, AdaptiveAvgPool2D, Permute, RepeatVector, TimeDistributed, Bidirectional, Conv1DTranspose, CrossAttention, PositionalEncoding, TransformerEncoder, TransformerDecoder, FeedForward) carry `pytorchOnly: true` on each of their ops. A design with one trains on PyTorch and deploys as ONNX: the browser cannot build a TF.js model of it, so a run of it is imported without one and the ONNX file the run wrote is what Deployment offers. A test compares PyTorch with a plain-loop reading of the IR (`__tests__/portable/referenceInterpreter.ts`) and ONNX Runtime with PyTorch.

`padding` is always `{ mode: "explicit", pads: [top, left, bottom, right] }`. TensorFlow's `same` with a stride above 1 pads unevenly and PyTorch's does not allow it, so the amounts are written down.

Everything else (Conv3D, Lambda, Split, Hugging Face blocks, classical nodes, **more than one Output head**) is **not portable in v1**. The compiler returns one `{ nodeId, reason }` per such node and `dlway.json` records them.

**Parameters.** One entry per tensor of the model: `name` is `<op id>.<leaf>` with leaf one of `weight`, `bias`, `running_mean`, `running_var`, `num_batches_tracked` (and `in_proj_weight`, `in_proj_bias`, and a recurrent layer's `kernel` names), **exactly the key PyTorch's `state_dict()` uses**; a layer made of modules has their path between (`n2.layers.0.self_attn.in_proj_weight`, `n1.depthwise.weight`, `cross.q.0.weight`); `shape` and `dtype` are the **canonical (PyTorch) layout**. `buffer: true` marks a tensor that is kept but not trained. `tfjs` says where the tensor lives in a TF.js model and how to get from there to canonical:

| `tfjs` field | Meaning |
|---|---|
| `layer`, `var` | the TF.js layer name and its variable (`kernel`, `bias`, …) |
| `perm` | the axis permutation that turns the TF.js tensor into the canonical one (a Conv kernel is `[kh, kw, in, out]` in TF.js and `[out, in, kh, kw]` in PyTorch: `[3, 2, 0, 1]`; a Dense kernel is `[in, out]` against `[out, in]`: `[1, 0]`; a Conv1D kernel `[k, in, out]` against `[out, in, k]`: `[2, 1, 0]`; a depthwise kernel `[kh, kw, in, 1]` against `[in, 1, kh, kw]`: `[2, 3, 0, 1]`; a transposed kernel `[kh, kw, out, in]` against `[in, out, kh, kw]`: `[3, 2, 0, 1]`) |
| `flattenFrom.hwc` | for the first Dense after a Flatten of an NHWC tensor: its input rows are in H·W·C order in TF.js and C·H·W order in PyTorch, and are re-ordered |

**Training.** `loss.kind` is `cross_entropy`, `bce`, `mse`, `mae` or `huber`; `loss.from` says whether the model's output is `logits`, `probabilities` or `values`. `optimizer.kind` is `adam`, `adamw`, `sgd` or `rmsprop`; `epsilon` is written out (TF.js's Adam default is `1e-7`, PyTorch's `1e-8`).

**Data.** `classes` is the class order; it is pinned here so that **no runtime ever derives it** (the browser sorts class names as JavaScript strings, NumPy does not). It is empty for a regression, exactly two for `binary`, at least two for `classification`. `split` is `{ column }` (a column of the data holding `train`, `validation` or `test`) or `{ file }`.

**From the canvas.** The compiler (`lib/portable/ir/fromBuilderGraph.ts`) writes the IR of the model **the browser builds**, because the browser stays the source of browser runs. Where a canvas field is ignored by the code generator, the IR follows the generator, and the design carries a *note* (a notice that never makes it browser-only):

| Canvas says | The browser does | The IR has |
|---|---|---|
| MaxPool2D `Stride` ≠ `Kernel` | builds the pool without a stride, so it moves by its size | `stride` = `kernel` |
| Concatenate `Dim` | always joins on the last axis | `axis` = last axis |
| BatchNorm `Momentum` (default 0.1) | passes it to TF.js, where it weights the *old* average; `0` becomes 0.99 | `runningAverageDecay` = that number; `epsilon` 0.001 |
| BatchNorm `Num Features`, LayerNorm `Norm Shape` | take the size from the layer before | that size |
| Adam `Weight Decay`, CrossEntropy `Label Smoothing` | ignored | `0` |
| Weight initializers | each layer's own | **Glorot-uniform kernels, zero biases** for every layer, whatever the canvas says; a note when it says otherwise. A runtime lowers to exactly that. |

A design is **browser-only** (a blocker, one per node) when the IR cannot carry it (a layer type outside the v1 list, a frozen layer, an unsupported activation or axis, a second Input or Output head, a sequence-shaped Input, RMSProp until its single-step comparison passes) or when the browser cannot build what the canvas asks for (a fused LeakyReLU or SiLU on a Dense or Conv2D layer, which TensorFlow.js does not have). A Flatten of a feature map is tracked as *H·W·C-ordered* until a Dense layer reads it (`flattenFrom`); Add, Concatenate or a normalisation layer that would mix or reorder it is blocked, because the two libraries would pair different elements. Op ids are the canvas node ids made into identifiers (`n_…` when one starts with a digit), so a layer keeps its `state_dict` key under unrelated edits.

Compiling to a whole IR also needs a dataset: one Output head names the target; a table is fed to the model as flat vectors (an Input of `[n]` over `n` feature columns), an image-folder dataset as images; `classes` are pinned in the browser's string order; `split` is always `{ column: "__split" }`, a column the data export (Phase 2) writes from the browser's own split.

## Datasets

`dlway/datasets/<slug>/v<N>/manifest.json`:

| Field | Meaning |
|---|---|
| `datasetId`, `versionId`, `versionNumber` | the Web Studio's ids; versions are immutable |
| `treeId` | the Web Studio's content id of the version (opaque to every other reader) |
| `contentHash` | see Conventions |
| `files[]` | `{ path, sha256, bytes }`; `path` is relative to the **project** folder |
| `rows`, `schema` | row count and `[{ name, type }]` (Arrow type names) |
| `roles` | `{ features, target, split }` column names |
| `classes` | as in the IR |
| `source` | where the data can be fetched again: `kaggle`, `huggingface`, `url`, `file`, `database` or `derived`, with `ref`, `revision`, `fetchedAt` |

A runner verifies each file's `sha256` before it trains and refuses with `DATA_HASH_MISMATCH` if one differs. A version over 2 GB, or with more files than a zip can hold (60,000), is left out of a **zip** (the folder export copies it): the zip's `dlway.json` then lists the version as `storage: "external"` without its files, and the runner reports `DATA_NOT_PRESENT` (with the manifest's `source`) instead of failing on files it does not know about. Over 4 GB a zip cannot hold the project at all.

**What the exporter writes** (`lib/portable/data/exportVersion.ts`). A table is **`data.parquet`**: the feature columns the IR names, in that order, as `double` (`Number(cell) || 0`, which is what the browser's generated code does to a cell), the target column, and `__split`. A classification's target is written as the **strings** the browser compares (`String(cell)`, so `1.0` is `"1.0"` exactly when the browser says so, and no runtime parses a class name); a regression's as `double`. An image dataset is **`images/<n>.<ext>`** (the bytes the Data Hub holds, untouched) and **`labels.parquet`** with `path` (relative to the version folder), the target and `__split`. `roles.features` is `["path"]` for images. The Parquet files are written by a small dependency-free writer (`lib/portable/data/parquet.ts`: PLAIN, uncompressed, no nulls, a fixed row-group size) because their bytes are hashed: the same table always makes the same bytes. `pyarrow` and `hyparquet` read them.

**`__split`** holds `train`, `validation`, `test`, or `excluded` (a row the browser would not use). It is the browser's own rule, computed once here and never re-derived: a `split` column of the dataset says which rows train (`train`), validate (`val`, written as `validation`) and test (`test`); other values are `excluded`; with no validation rows, 20% of the training rows are held out at random, drawn from every class (the label column), by a generator seeded with 42. An **image dataset holds nothing out by itself** (the browser's image loop has no validation), so with no `split` column every row trains. The algorithm is `lib/portable/data/split.ts`, held equal by a test to `HOLD_OUT_HELPER`, the text the generated training code carries.

**Images.** The runner fits an image to the model's input exactly as the browser does: the first `channels` colour channels of the decoded RGBA image (so one channel is the red channel), `tf.image.resizeBilinear` with TensorFlow.js's defaults (no align-corners, no half-pixel centres, which is neither Pillow's nor torch's resize), then divided by 255. A test holds the Python function to TensorFlow.js on six shapes. Image datasets keep their files under `images/` with a `labels.parquet` of `path`, the Data Hub's `sample_id` (when the pictures have one), `label` and the split. `predict.py` copies a `sample_id` column of its input into the first column of its output, so a prediction is traced to its picture.

## Runs

**`config.json`** is written before a run and never changed: `{ formatVersion, id, designId, irHash, datasetVersionId, dataContentHash, training, startFrom, createdBy }`. `startFrom` is the path of an earlier run's `weights.safetensors`, or `null`.

**`run.json`** is written **last, atomically** (a temporary file and a rename), so its presence means the run is over. It holds what was asked (`config`, `seed`), what actually ran (`hardware`, `environment`: the versions that were really in use, which is the reproducibility record), the outcome (`status`: `completed`, `failed` or `stopped`; `metrics`; `error` for a failure), the artifacts (`weights`, `onnx`, each `{ path, sha256 }`, or `null`), and timing. A completed run has weights; a failed run says why; the run cannot finish before it starts.

**`events.jsonl`** is appended while a run goes, one JSON object per line, each with `kind` and `t` (a Unix time in milliseconds). Known kinds: `started`, `epoch` (`epoch`, `totalEpochs`, `loss`, optional `valLoss`, `accuracy`, `valAccuracy`), `checkpoint`, `warning`, `completed`, `failed`. **A reader skips a kind it does not know.**

**The runner contract** (built: `lib/portable/runner/python/`, bundled by `npm run build:portable-runner` into `lib/portable/runner/files.generated.ts` and written to each design's `pytorch/runner/`).

```
python dlway/designs/<slug>/pytorch/runner/train.py    --run dlway/runs/<id> [--device auto|cuda|cpu|mps] [--resume]
python …/runner/evaluate.py --run … --split validation|test [--device …]
python …/runner/predict.py  --run … --input <file.parquet> --output <file.parquet> [--device …]
python …/runner/self_check.py --design dlway/designs/<slug>
python …/runner/probe_memory.py --run dlway/runs/<id> [--device auto|cuda] [--sizes 16,32,64]
```

Run from the project folder (the one that holds `dlway.json`); the runner finds everything else through it.

- **Before it trains** it checks, and fails with a stable `code` and exit 2: `IR_HASH_MISMATCH` (ir.json is not the one the run was configured for), `DATA_HASH_MISMATCH` (a file, or the content hash, differs from the manifest), `DATA_NOT_PRESENT`, `DATA_INVALID` (a class the IR does not list, no training rows), `DEVICE_UNAVAILABLE`, `RUN_EXISTS` (a finished run is never overwritten), `FORMAT_TOO_NEW`.
- **While it trains** it writes `events.jsonl` (`started` with the device and hardware, an `epoch` and a `checkpoint` per epoch, `warning`s, `completed` or `failed`) and `checkpoint.pt` after each epoch (tensors and numbers only, so it loads with `weights_only=True`).
- **When it ends** it writes `history.json`, `weights.safetensors` (PyTorch layout, named by the IR's `parameters`, with PyTorch's integer `num_batches_tracked` for each batch-norm), `model.onnx` when the `onnx` package is installed (opset 17; its failure is a `warning`, never a failure of the run), and **`run.json` last**, atomically. A run that fails still leaves a `run.json` (`status: "failed"`, with `error`) and a `failed` event.
- **Stop and resume.** SIGINT, SIGTERM (and SIGBREAK on Windows), or a file called **`stop.request`** in the run folder (how a program that cannot signal a console process asks; looked for at most five times a second, removed when answered and at the start of a run), stops it at the next batch: an epoch cut short is discarded, the weights are those after the last whole epoch, and `run.json` says `status: "stopped"`. `--resume` continues from `checkpoint.pt` (weights, optimizer state, and both random generators), and a run stopped and resumed ends with the **same weights, bit for bit,** as one that was never stopped (on CPU). A `completed` run cannot be resumed.
- **What it trains is what the browser trains:** the loss reads probabilities and clips them to `[1e-7, 1 - 1e-7]` as TensorFlow.js does; Adam's epsilon is the IR's; AdamW's weight decay is decoupled; accuracy of a binary head is `p > 0.5`; early stopping stops when the monitored value has not improved for `patience` epochs and does not restore the best weights. Test rows, if any, are evaluated once at the end (`testLoss`, `testAccuracy` in `metrics`). Two places where PyTorch's own layer or optimizer is **not** TensorFlow.js's are matched to the browser, not to PyTorch: **batch-norm** updates its running variance with the *biased* batch variance (PyTorch uses the unbiased one: a factor of n/(n-1) at every step), and **RMSProp** adds its epsilon inside the square root, applies the learning rate before the momentum buffer, and a centred one subtracts the epsilon inside the root (`torch.optim.RMSprop` does none of these). `model.py` carries the first as small `BatchNorm1d`/`BatchNorm2d` subclasses with the same `state_dict()` keys; the runner carries the second as its own optimizer. A test trains the same model from the same weights on the same rows in TensorFlow.js and in the runner (MLPs with batch-norm under Adam, AdamW and RMSProp with momentum; a CNN with max-pool and batch-norm under SGD with momentum) and requires the per-epoch losses to agree to 2·10⁻⁴ and the weights, batch-norm statistics included, to 5·10⁻⁴; unbiased variance instead of biased makes all four fail.
- **Seeds.** One seed seeds Python, NumPy and PyTorch, and the shuffle has a generator of its own. Deterministic algorithms are requested; an operation that has none warns. The same seed does not give the same weights on the browser and on PyTorch: the two have different random generators. It gives the same weights on the same machine.

Exit codes: `0` completed or stopped, `2` configuration or data error, `3` out of memory, `1` anything else (a loss that went non-finite is `NON_FINITE_LOSS`, exit 1).

**Out of memory (`dlway_oom.py`, beside `train.py`; one source for every host in `lib/training/oom/python/`).** A step that runs out of GPU memory is redone in smaller pieces of the **same** batch (the update is the one it would have been), then with activation checkpointing, then (only if the run allows it, and the portable runner does not) in lower precision; an error in the optimizer or a lost CUDA context is answered by a restart from the last checkpoint. What a reader of the folder can rely on:

- **Exit code 3 means one of two things, told apart by `run.json`.** With **no `run.json`**, the run is asking to be started again with `--resume` (it wrote `oom_state.json`, which holds what the guard had already learned, so the next process does not repeat it). With a **`run.json` whose `status` is `failed`** (`error.code` is `OUT_OF_MEMORY`, `error.message` a measured diagnosis), nothing smaller was left to try and the run is over.
- **Events.** `memory` (peak and capacity, once per epoch), `oom` (`phase`, the `microBatch` and `accumulation` that failed, `effectiveBatch`, `requestedBytes` when the error says, and the device's memory), `recovery` (`action`: `retry`, `split`, `checkpointing`, `precision`, `reload`, `restart`; `from` and `to`, each `{ microBatch, accumulation, checkpointing, precision }`; `effectiveBatch`; `changesNumbers`, `true` only for a lower precision; `lostSteps`; `message` in plain words) and `recovery-failed`. Each carries the `step` it happened at. A reader skips what it does not know.
- **`run.json`** gains `recoveries` (the `oom` and `recovery` events, newest 200) and `finalTraining` (`microBatch`, `accumulation`, `checkpointing`, `precision` the run finished with), both **only when the run recovered at least once**. A run that never ran short has neither.
- **`--no-oom-recovery`** switches the guard off: an out-of-memory error ends the run as any other error does.
- **Testing without a GPU:** `DLWAY_OOM_INJECT="step=2,micro>4,phase=backward,times=1,fatal,fresh"` raises a stand-in error (`step`: the 1-based step; `micro>n`: only while the piece has more than n rows; `phase`: `forward`, `backward` or `optimizer`; `fatal`: a lost CUDA context; `fresh`: only before a restart). It does nothing when unset.

**`probe_memory.py`** measures, before a run trains, the GPU memory one real training step of the run's design on its own training rows takes at several batch sizes (around the run's own, or `--sizes`), and prints one JSON object: the card, what a run may use (`limitBytes`: on Windows the share the out-of-memory guard holds a run to, elsewhere what is free), the peak of each size, the first size that ran out of memory, the largest size that peaks below nine tenths of the limit (`largestFitting`) and the number of training rows (`trainRows`). It takes one step first that it does not count (CUDA's start-up and the optimizer's state). It writes nothing, so the run can still be trained. Model Builder's "Measure GPU memory" uses it.

**`self_check.py`** loads `model.py`, requires its `state_dict()` to have exactly the IR's `parameters` (names and shapes; PyTorch's `num_batches_tracked` is allowed), requires the `ir.json:` hash in `model.py`'s header to be the hash of the `ir.json` beside it, and runs one forward pass of zeros. Exit 0 when the two agree, 2 (`MODEL_MISMATCH`) with each disagreement when they do not.

**`model.py`** takes a batch in the IR's layout (`[N, H, W, C]` for an image, `[N, F]` for a vector) and moves a feature map to channel-first itself, so a caller never has to know PyTorch's layout; a feature-map output is returned in the layout the data is stored in. Explicit padding is reproduced exactly (an uneven one with `F.pad`). A layer is a submodule named by its op id, so a layer whose id `torch.nn.Module` already uses (`forward`, `train`, …) is refused with its name.

## Weights

**`weights.safetensors`** holds a run's tensors in the [safetensors](https://huggingface.co/docs/safetensors) format: PyTorch layout, named by the IR's `parameters` (`<op id>.weight`, `.bias`, `.running_mean`, `.running_var`), plus an `int64` `<op id>.num_batches_tracked` for each batch-norm (PyTorch keeps one; TensorFlow.js has none, so a file made from a browser model carries a 0). Float32 and int64 only. The reader (`lib/portable/weights/safetensors.ts`) validates its input: the header's size, every tensor's offsets inside the data, tensors that tile the data without gap or overlap, sizes that match shape and dtype. The writer is deterministic (tensors in name order, header padded to 8 bytes), so a hash of the file means something. Python's `safetensors` reads what it writes and it reads what Python's writes.

**Converting** is `tfjsToCanonical(weights, ir)` and `canonicalToTfjs(tensors, ir)` (`lib/portable/weights/convert.ts`), driven by the IR's `parameters` and nothing else: each entry names the TF.js layer and variable it lives in and how to permute it (`weightLayout.ts` says what `perm` and `flattenFrom` mean). Neither throws on a mismatch a person can cause. They return the problems, each naming a weight: a weight the design needs and the model lacks, a weight the model has that the design does not list, another shape, quantized or non-float32 weights. A round trip is bit for bit.

**Browser runs** are written in the same layout: `dlway/runs/<id>/{config.json, run.json, history.json, weights.safetensors}` with `runtime: "browser-tfjs"` (no `events.jsonl`: the browser reports epochs, not a stream with times). The browser does not seed its weights or its shuffle, so `seed` is the seed the design was exported with and `environment.seeded` is `"false"`; `hardware` is `{ device: "browser" }`. A run is written **only** into a project that already holds its design and dataset version (an export wrote them), and only if it really is a run of the exported design: the canvas it started from must lower to the exported IR (same ops, parameters, head and optimizer), have the training settings the IR records, and the model's weights must be exactly the IR's parameters. Otherwise nothing is written and the reason is shown (`lib/portable/browserRun.ts`); a project with no folder, or no exported design, says nothing. The run is added to `dlway.json` (`revision` + 1) only after its files are written, and not at all if another app wrote the index meanwhile. The Web's own `trainingRun` record gains `runtime`, `seed` and `portableRunPath`.

**Warm start.** `config.json`'s `startFrom` (`dlway/runs/<id>/weights.safetensors`, a browser run's or a native one's) makes a native run start from those weights. The runner loads them with `strict=False` and reports, in a `warning` event, which tensors the file lacked or the model does not have.

## Reading runs back

The Web Studio looks in `dlway/runs/` when the Runs tab opens, when the person comes back to the browser tab (at most every 20 seconds), and when they press **Check for new runs**. Only the button may ask the browser for permission to read the folder again; the other two look quietly and say nothing if they may not. Nothing is written to the folder.

**What each run folder is** (`lib/portable/read.ts`, `scanRuns`):

| In the folder | The run is | The Runs tab |
|---|---|---|
| a valid `run.json` whose `id` is the folder's name | finished (`completed`, `stopped` or `failed`) | imported, see below |
| `run.json` that is not JSON, does not match the schema, or names another id | broken | listed as *unreadable*, with the reason |
| `config.json` only | prepared by an export, never started | listed as *not started* |
| `events.jsonl` written to in the last 5 minutes, no `run.json` | running somewhere else | *in progress elsewhere*, with its epoch |
| `events.jsonl` older than that, no `run.json` | stopped without finishing | *incomplete*, with its last epoch and whether a `checkpoint.pt` is there to `--resume` from |
| nothing a run has | broken | *unreadable* |

**Importing a finished run.** The run becomes a `trainingRun` record (`trainingRun_portable_<run id>`) and, when its weights can be used, a `modelArtifact` (`modelArtifact_portable_<run id>`) in the browser's model store: the same two kinds of record a browser run leaves, so the model pickers, Compare, Explain, Evaluate and Deployment use them unchanged. A run is imported once: an id the project already has a record of (imported before, or a browser run kept in the folder, which carries `portableRunId`/`portableRunPath`) is skipped without being read again. The record carries the epochs (from `history.json`, else the event log), metrics, duration, the dataset version, the canvas the run used (so "Restore the design it used" works), and where it ran: `runtime`, `seed`, `hardware`, `runner` (the writer), `runEnvironment`, `runStatus`, `runError`, `portableRunId`, `portableRunPath`. A record made before these existed reads as a browser run.

**Nothing is trusted.** The model is built only if: the project lists the run's design; that design's `irHash` is the one the run hashed (the project was not exported again since); `ir.json` is valid and hashes to it; `graph.json` still lowers to exactly that IR; `weights.safetensors` is inside the run's own folder and is the file `run.json` hashed; it is a valid safetensors file; and its tensors are exactly the IR's `parameters` (names and shapes). After the model is saved the converter reads its weights back and requires them to be the file's. A run that fails any of these is still recorded, without a model, with the reason (`modelNote`), shown in the Runs tab; it is not retried until the record is removed. A failed run is recorded as failed, with its error.

**Scored on import.** Compare lists the `evaluationRun` records an Evaluate step (or the end of a Model Builder run) leaves, and an imported run has none. So when a run's model is imported and reads a table, it is scored on the dataset version in the project folder, with the split the run itself used: `readTabularVersion` (`lib/portable/data/readVersion.ts`) reads `data.parquet` after checking the manifest, the file's hash and that the version is still the data the run hashed, and `__split` becomes the Studio's `split` column (`validation` is `val`; `excluded` rows are in no part). `recordNeuralRunEvaluations` then writes the same train, validation and test records a run trained here leaves, predicting on the page's own thread with the model just built (no worker, so no network). It is an extra and never fails an import: pictures (scored with an Evaluate step), data too large to be in the folder, data that is not the data the run read, or a failure leave the run imported and unscored, with the reason.

**Removing a run.** A run that came from the folder is removed with **Remove** in the Runs tab (two clicks), which removes its record, its model and its scores; or by any other deletion of its record (the Storage view's). The folder's files are not touched, and the run's id is remembered (`studio:dismissedRuns:<project>`, `lib/portable/dismissed.ts`) so looking again does not bring it back. The tab says how many removed runs are still in the folder and offers **bring them back**, which forgets the list and imports them again.

**The model's topology** is the one the browser would have built from the same canvas (`lib/portable/weights/tfModel.ts`): a Sequential model for a chain of layers, a functional model when layers join or split, each weighted layer named after its node. The browser builds its layers by running the text the code generator writes (`tf.layers.dense({ ... })`); the page's content security policy does not allow that, so the same text is read by a small parser that understands only a factory name and an object of numbers, strings, booleans and arrays, and the factory is called directly. Nothing from the folder is evaluated. A test builds every oracle graph this way and from the script the generator really writes, and requires the same topology.

## Environment

`dlway/env/environment.json`: the Python range, a torch **range** (the right CUDA, ROCm or MPS build is the installer's choice; `torchBackend: "auto"` lets it read the driver), the other packages' ranges, the TF.js version the browser side uses, and `runnerTemplate`. A `requirements.lock.txt` of the exact versions a runner was tested with is written once a runner exists; the fixtures do not have one because no runner has been tested yet.

## Versioning

`formatVersion` (this document), `irVersion` (the model) and `runnerTemplate` (the runner's code) are independent, and each changes only for an incompatible change. Additive fields keep the version. A writer never rewrites a file written by a newer major version. Migrations are pure functions with golden fixtures per version (specified: `lib/portable/migrate.ts`, not built; v1 has nothing to migrate from).

## What JSON Schema cannot say

Readers in other languages must apply these themselves; the zod schemas apply them in TypeScript.

- A path has no `.`, `..` or empty segment.
- In `ir.json`: op ids are unique and are not `input`; every op reads `input` or an earlier op; `output.id` is an op; every parameter belongs to an op, and none is listed twice; the class count fits the task.
- In `run.json`: it does not finish before it starts; a completed run has weights; a failed run has an `error`.
- In `dlway.json`: consistency of the index (above).

## Validating a document

```bash
npm run build:portable-schema     # regenerate public/schemas/portable/v1/ from lib/portable/schema.ts
npm run check:portable-schema     # fail if the committed files are out of date
```

```python
import json
from jsonschema import Draft202012Validator
schema = json.load(open("public/schemas/portable/v1/ir.schema.json"))
Draft202012Validator(schema).validate(json.load(open("dlway/designs/my-design/ir.json")))
```

## Differences from the plan

This document is what was built. Where it differs from the original design:

- `run.json`, `config.json` and `manifest.json` carry `formatVersion` (the plan's examples did not), so a run folder or a dataset folder copied out of its project still says what it is.
- An op carries an optional `nodeId`, the canvas node it came from, for diagnostics and for mapping findings back to the canvas.
- `run.json` has an optional `error` (`code`, `message`), required when `status` is `failed`.
- `events.jsonl` lines are validated only as `{ kind, t }`, plus a stricter schema for `epoch`; later modules add kinds.
- RMSProp is portable (the plan held it back until a single-step comparison passed; it passes, and the runner has its own optimizer for it). `config.json`'s `startFrom` is honoured by the runner.
- A `stopped` run has a `run.json` and its weights (the plan said a stopped run is "checkpointed"); `--resume` accepts a `stopped` or `failed` run and refuses a `completed` one.
- A dataset's `__split` may also be `excluded`; a classification's target column is stored as strings; an image dataset's `roles.features` is `["path"]`.
- Initial weights: every layer starts from Glorot-uniform weights and zero biases (the browser's defaults), whatever initializer the canvas names; see "From the canvas".
- Reading runs back adds a state the plan did not name: a run folder with only `config.json` is *not started* (every export prepares one), shown quietly, not as an incomplete run. A failed run is imported as a record (so the history shows it), without a model.
- A prediction can be traced to its picture: an image dataset's `labels.parquet` keeps the Data Hub's `sample_id` (the plan's `path`, `label`, `__split`), and `predict.py` carries it into its output. Both are additive, so `runnerTemplate` stays `portable-runner@1`.
- The imported model's topology comes from the design's `graph.json` (the canvas as exported), not from `ir.json`: the IR is split into finer ops than the browser's layers (a Dense with an activation is two), and a topology built from it would differ from a browser-trained model's. The IR still decides which weights belong where.
- The Web Studio no longer counts an optimizer, loss or note on the canvas as a layer when it guesses a model's input modality. Before, a design with an Adam node was saved as "unknown" and Deployment could not build a form for it (`lib/ml/modalityHeuristics.ts`).

## Fixtures

`__tests__/fixtures/portable/v1/` is written by [`scripts/make-portable-fixtures.py`](../scripts/make-portable-fixtures.py) (needs `pyarrow`, `numpy`, `scikit-learn`) and checked by `__tests__/portable/`. The tests recompute every hash from the committed bytes in TypeScript, read the Parquet back with `hyparquet`, validate with zod, and (with `DLWAY_PYTHON` set to a Python that has `jsonschema`) validate the documents against the published JSON Schemas with Python's validator. Each fixture's `model.py` is the generator's output for its `ir.json`, byte for byte (`__tests__/portable/fixtureModels.test.ts`). `make-portable-fixtures.py` keeps the committed one when it rebuilds the folder; to refresh it after a generator change, regenerate it from `ir.json` and update its hash in `dlway.json`.

## Checklist for the reference laptop (run in Phase 5)

Run on the RTX 3050 6 GB Laptop GPU on 26 November 2026, through the Desktop's domain code (`src-tauri/src/domain/portable`) driving the runner, on a project exported by the web Studio in a browser:

- [x] a CUDA run (`started` says `cuda`, epochs stream)
- [x] cancel and resume (a `stopped` run with a checkpoint; the resumed run continues from it)
- [ ] a run while the Web Studio has the folder open (the browser's folder picker cannot be driven by a script)
- [x] a stale `dlway.json` (a run is added to the newer index, never over it)
- [x] a run killed mid-write (no `run.json`; *incomplete* once quiet; resumes)
- [x] a file edited outside DLWAY (`IR_HASH_MISMATCH`, exit 2, a failed `run.json`)
