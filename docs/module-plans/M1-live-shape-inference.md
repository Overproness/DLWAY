# M1 — Live shape inference on the canvas

**Status:** Built (24 November 2026), not yet looked at in a browser. See [§15](#15-implementation-status-24-november-2026). The rest of this document is the plan as written.

**Written:** 31 October 2026, from the code on branch `claude/jolly-goldberg-qz7b6w`. Every "today" claim in §2 was read from this repository.

**Source:** module M1 of *DLWAY Competitive Landscape & Module Roadmap* (11 October 2026): "As nodes connect, tensor shapes propagate. Mismatched edges turn red with a plain-language reason ('Linear expects 512, got 3136'), and one click inserts Flatten/Reshape/an adapter. It is the clearest proof that the visual layer adds value over code." Priority P0, effort S–M, differentiation High, risk Low. It is step 1 of the report's one-minute demo (§7.2).

**Navigation:** [Summary](#1-summary) · [Where we are](#2-where-we-are) · [What the canvas gets wrong today](#3-what-the-canvas-gets-wrong-today) · [Options](#4-options-considered) · [Design](#5-design) · [Phases](#6-phases) · [Testing](#7-testing) · [Risks](#8-risks) · [Decisions](#9-decisions-needed) · [Out of scope](#10-out-of-scope) · [Effort](#11-effort) · [Demo and claims](#12-demo-and-claims) · [Relation to other modules](#13-relation-to-other-modules) · [Files](#14-file-map)

---

## 1. Summary

**What exists.** The canvas already shows an output shape and a parameter count on every layer, and the Inspector shows "input → output". Both come from `estimateModelResources` in [resourceEstimator.ts](../../components/studio/builder/resourceEstimator.ts). The Problems tab ([validation.ts](../../components/studio/builder/validation.ts)) catches some dataset mismatches with one-field fixes: the Input size against the feature count, the last layer's units against the number of classes, and the final activation against the task.

**Why that is not M1.** The estimator is a parameter counter that passes a shape along, not a shape checker:
- **It never reports a mismatch.** A Conv2D fed a flat vector, an Add of 32 and 64 channels, and a Reshape to the wrong size all get a confident shape.
- **Its shapes are often wrong.** Conv2D ignores stride and padding, pooling ignores its window, Concatenate guesses "last dimension × 2", and a merge reads only its first input.
- **Connections have no error state.** `BuilderEdge.tsx` draws every connection in the same colour.
- **Fixes can only set one field.** No fix can insert a layer, though `insertOnConnection` already exists for the memory check.

**A larger problem surfaced while reading the code:** the canvas sometimes shows a model the browser does not build.
- **17 layer types have no TF.js mapping.** In a straight-line model they are left out of the code as comments, and training runs without them. This includes all the transformer blocks used by the "Transformer Encoder" and "GPT-style Decoder" templates.
- **Two attention layers become a placeholder Dense.**
- **Several fields shown in the Inspector are ignored by the generated code:** MaxPool2D stride, Concatenate dim, LSTM layers/bidirectional, and BatchNorm features.
- **BatchNorm momentum is passed in PyTorch's convention to TF.js and Keras, which read it the opposite way.**

A shape checker that mirrors the canvas instead of the code would put a correct-looking label on a model that doesn't exist. §3 lists every case.

**The plan:**
1. **Phase 0: make the code honour what the canvas shows.** Fix the shape-affecting fields the code ignores, and mark every layer the browser cannot build.
2. **A real shape engine.** One rule per layer type, written to match **what `tfCodeGenerator.ts` emits** (the code that actually runs). Each rule returns the output shape, the exact parameter count, and any problem with a plain-language reason. **Every rule is tested against TensorFlow.js itself in vitest.** `@tensorflow/tfjs` is a dependency and already runs in tests (`__tests__/helpers/tfNodeWorker.ts`), so each rule is checked against the real library, not against our belief about it.
3. **Problems carry fixes that edit the graph:** insert Flatten / GlobalAvgPool2D / Reshape / a 1×1 Conv2D projection on a connection, set a field, or make a field follow its input.
4. **The canvas shows it:**
   - connections carry their tensor shape;
   - a bad connection turns red (error) or amber (warning) with the reason on hover and the fixes one click away;
   - layers downstream of an error show "?" instead of a made-up shape;
   - the Inspector lists every input of a merge.
5. **Optional verification by TF.js:** when Train is pressed, or on request, the model is built (not trained) in the TF.js worker and its real per-layer shapes are compared with the engine's.

`estimateModelResources` keeps its signature but is computed by the new engine. The memory check, the warm-start planner, the Resources tab and the Train dialog therefore all get correct shapes and parameter counts with no change of their own.

---

## 2. Where we are

### 2.1 What the canvas shows and checks

| Piece | Today | Evidence |
|---|---|---|
| Shape propagation | `estimateModelResources(nodes, connections)`: topological walk; each node's input is **its first parent's** output (`parents[0]`); a `switch` computes `outShape` and `params`. Unknown types pass the input through unchanged. | `resourceEstimator.ts:84-430`, in particular lines 115-120 ("Get input shape from first parent") and 418-421 (default) |
| Where shapes appear | Node chip (`formatShape(layer.outputShape)` + params) for layers an Input reaches; Inspector "input → output"; Resources tab per-layer rows; Train dialog; memory estimate; warm-start plan | `BuilderCanvas.tsx:186-205, 812-813`; `Inspector.tsx:463-480`; `Dock.tsx:236`; `dialogs.tsx:550`; `memoryEstimate.ts`; `startingWeights.ts:97-112` |
| Problems | `validateGraph(graph, dataset, encoder)`: no input; unknown layer; unconnected or partially connected inputs; cycle; Output target missing or not a column; split column used as target; flat Input size ≠ fed feature count; single head's last-layer units ≠ classes; final activation ≠ task. | `validation.ts:57-181` |
| Fix model | `GraphProblem.fix = { label, nodeId, key, value }`: one field. Applied by `updateConfig`. | `validation.ts:16-27`; `BuilderCanvas.tsx:228-234` |
| Node problem badge | Worst severity per node → coloured border and ⚠ icon. | `BuilderCanvas.tsx:180-184`; `BuilderNode.tsx:70-94` |
| Connections | One style; hover offers "insert a layer here" and "remove". No state, no label. | `BuilderEdge.tsx`; `FlowCanvas.tsx:210-224` |
| Connection rules | `canConnect`: not to itself, not twice, port free, no cycle. Nothing about shapes. | `graph.ts:50-55` |
| Inserting on a connection | `insertOnConnection(graph, connectionId, node, linkId)` and the reducer action `insertLayer(connectionId, type)`, used by the hover "+" and by the memory check's pooling fix. | `graph.ts:182-…`; `useBuilderGraph.ts:463-469`; `memoryEstimate.ts:166-171` |
| Strict shape inference elsewhere | The Research module's `inferShapes` checks shapes for 14 operations and throws on mismatch, but only for paper-generated architectures. | [lib/research/generation/shapeInference.ts](../../lib/research/generation/shapeInference.ts) |
| Tests | `memoryEstimate.test.ts` calls `estimateModelResources` on small chains; `tfCodeGenerator*.test.ts` cover the generator. No test compares a shape with TF.js. | `__tests__/builder/` |

### 2.2 How the browser actually builds the model

This is the behaviour the engine must match, because it is what trains.
- **Straight line:** a model with no branching is a `tf.sequential` stack in topological order (`tfCodeGenerator.ts:681-700`).
- **Branching:** a model with a merge or a fan-out uses the functional API (`tfCodeGenerator.ts:628-647`). It needs exactly one Input, and it **throws** for a layer with no mapping.
- **Several Outputs:** that is the multi-output path, with one auto-sized Dense head per Output (`tfCodeGenerator.ts:648-679`).
- **Input shape:** the Input node's `shape` field, else an image manifest's `modelMeta.imageShape` (else the first row's height × width × 3), else the number of feature columns (`tfCodeGenerator.ts:537-556`).
- **Dense on a tensor of rank > 1:** acts on the last axis (Keras semantics), which is legal in TF.js.

---

## 3. What the canvas gets wrong today

Found while reading for this plan. These are not hypothetical: each row cites the line.

### 3.1 Layers on the palette that the browser does not build

`tfLayerCore` has no case for these 17 types and returns `/* <type>, no TF.js mapping */` (`tfCodeGenerator.ts:213`):

> `lambda`, `permute`, `repeat_vector`, `conv1d_transpose`, `bidirectional`, `time_distributed`, `cross_attention`, `positional_encoding`, `transformer_encoder`, `transformer_decoder`, `feed_forward`, `group_norm`, `instance_norm`, `rms_norm`, `adaptive_avg_pool2d`, `mish`, `subtract`

- **Straight-line model:** the comment is written into the layer list (`tfCodeGenerator.ts:690-694`), so **the layer is silently missing from the trained model**.
- **Branching model:** the functional path throws "No faithful functional mapping" (line 639).
- **Attention:** `multi_head_attention` and `self_attention` become `tf.layers.dense({ units: embed_dim }) /* placeholder */` (lines 198-200).
- **Templates affected:** "Transformer Encoder" and "GPT-style Decoder" (`templates.ts:70, 128`) are built mostly from these layers.

### 3.2 Inspector fields the generated code ignores or misreads

| Layer | Field shown | What the TF.js code does | Line |
|---|---|---|---|
| MaxPool2D | Kernel, **Stride** | `poolSize` only; stride defaults to the pool size, padding "valid" | `tfCodeGenerator.ts:174` |
| AvgPool2D | Kernel (no stride field) | `poolSize` only | `:178` |
| SeparableConv2D | Stride | not passed | `:133` |
| Concatenate | **Dim** (default 1) | reads `c.axis`, which doesn't exist, so it is always `-1`. The Keras generator does read `dim`, so the two disagree for images, where Keras axis 1 is the height. | `:205`; `pythonCodeGenerator.ts:160` |
| LSTM / GRU | **Num Layers**, **Bidirectional** | ignored; one layer, one direction | `:140-142` |
| LSTM / GRU | (no field) | reads `c.return_sequences`, which the registry doesn't define, so it is always `false`. A second LSTM after a first therefore gets a flat vector and fails. | `:140-142`; `layerRegistry.ts` LSTM def |
| BatchNorm | **Num Features** | ignored (TF.js infers it); the estimator counts parameters from it, so the count is wrong unless it happens to match | `:167`; `resourceEstimator.ts:330-334` |
| BatchNorm | **Momentum** (default 0.1, PyTorch's convention) | passed unchanged as Keras momentum, which means the opposite: running statistics follow the latest batch at 90 % instead of 10 %. The "ResNet Block" template sets 0.1 on both its BatchNorms (`templates.ts:46, 48`). | `:167`; `layerRegistry.ts` batch_norm def; Keras generator `pythonCodeGenerator.ts:135` does the same |
| LayerNorm | Norm Shape | ignored (TF.js normalises the last axis); the estimator counts parameters from it | `:169`; `resourceEstimator.ts:336-339` |

### 3.3 Shapes the estimator computes wrongly

| Layer | Estimator | Truth (TF.js as generated) |
|---|---|---|
| Conv2D / Conv1D / Conv3D | spatial size unchanged | `same`: ⌈n / stride⌉; `valid`: ⌊(n − k) / stride⌋ + 1 |
| MaxPool2D / AvgPool2D | ⌊n / stride⌋ with stride field (default 2) | ⌊(n − k) / k⌋ + 1 (pool size = stride, valid) |
| Concatenate | last dim × max(inputs, 2) | sum of the inputs' sizes on the axis; all other sizes must match |
| Add / Multiply / Average | first input's shape | all inputs must have the same shape (TF.js broadcasting of size-1 axes aside) |
| Reshape | the target shape, verbatim (a `-1` stays `-1`) | the target with `-1` resolved; fails if the sizes differ |
| LSTM (bidirectional) | `[2 × hidden]` | `[hidden]` (bidirectional ignored, §3.2) |
| Dense after a Conv without Flatten | `[h, w, units]` (correct) | correct, but **nothing tells the person** that the model now outputs a grid per example |
| Any type without a case | input passed through | for the 17 types of §3.1, the layer doesn't exist |

---

## 4. Options considered

| Option | What it is | Verdict |
|---|---|---|
| A. Patch `resourceEstimator.ts` case by case | Fix the wrong cases, add mismatch strings. | No. The estimator has no notion of a failed rule, multiple inputs, unknown sizes or fixes. Patching it adds a second checker beside `validation.ts`. |
| **B. A rule-per-layer shape engine, tested against TF.js** | New module; each layer type has one rule; the estimator becomes an adapter over it; every rule is checked against the real TF.js in tests. | **Recommended.** Instant, synchronous and testable, with no TF.js on the main thread. |
| C. Ask TF.js on every edit | Build the model symbolically in the TF.js worker after each edit. | No, as the primary mechanism. It needs the worker (a CDN load, about 1 MB) warm all the time, it competes with a running training for the single runner (`tfjsLease.ts`), and its error messages are TF.js's, not plain language. **Kept as a verification tier** (§5.7). |
| D. Reuse Research's `inferShapes` | Extend the Research engine to the canvas's types. | Partly. It is strict and good for its 14 operations, but its IR differs from the canvas graph and it covers a fraction of the palette. M3 plans a shared operation core; M1's engine is the canvas-side half, and §13 says how they meet. |

---

## 5. Design

### 5.1 The shape engine

New folder `components/studio/builder/shapes/`.

```ts
/** Sizes after the batch axis. null = not known until data arrives (a sequence's length). */
export type Dim = number | null;
export type Shape = Dim[];

export interface NodeShapes {
  inputs: (Shape | null)[];   // one per input port, in port order; null = upstream unknown or failed
  output: Shape | null;       // null = cannot be computed (an error here or upstream)
  params: number;             // exact, as TF.js counts them for the generated layer
  trainable: number;
  /** Values a field takes from its input when left on "auto" (BatchNorm features, LayerNorm shape). */
  derived?: Record<string, number | string>;
  /** How the browser builds this node: built as drawn, built as a placeholder, or left out. */
  build: "built" | "placeholder" | "skipped" | "not-a-layer";
}

export interface ShapeReport {
  nodes: Map<string, NodeShapes>;
  edges: Map<string, { shape: Shape | null; issueIds: string[] }>;
  issues: ShapeIssue[];
}

export function inferGraphShapes(graph: ModelGraph, context: ShapeContext): ShapeReport;
```

- `ShapeContext` holds the bound dataset's hints (fed feature count, image shape from `modelMeta`, target heads and class counts). It is computed with the same helpers `validation.ts` uses (`fedFeatureColumns`, `collectOutputHeads`, `computeLabelValues`), so the engine describes the code that will run.
- **Order and inputs:** topological order (`topoSort` from `tfCodeGenerator.ts`, the same order the code uses). Each node gets **all** its inputs, ordered by `toPort`. The shared `topoSort` is used, not the estimator's copy that appends cycle members at the end. A cycle is already an error in `validateGraph`, and the engine returns no shapes for nodes on it.
- **Rules:** each layer type has exactly one rule, `(node, inputs: Shape[], ctx) → { output, params, issues, derived, build }`, in a table keyed by type and grouped by family (`rules/core.ts`, `conv.ts`, `pool.ts`, `recurrent.ts`, `merge.ts`, `norm.ts`, `activation.ts`, `attention.ts`, `io.ts`). Shared helpers handle output size, spatial size, product and broadcasting.
- **No silent passthrough:** a type with no rule gets `output: null` and an "unchecked" note, never its input's shape. A test fails if any registry type with `inputs > 0` and a tensor category has neither a rule nor an explicit entry in the `UNCHECKED_TYPES` list.
- **Errors don't cascade:** a node whose input is `null` because of an earlier error has `output: null` and no issue of its own. The canvas shows "?" with "depends on an earlier problem". One root cause gives one red mark, not twenty.
- **Speed:** O(nodes + connections), synchronous, memoised on the graph object like today's `estimate` (`useBuilderGraph.ts:295`). Budget: under 2 ms for 200 nodes, enforced by a test.
- **The estimator becomes an adapter.** `estimateModelResources(nodes, connections)` keeps its exact return type (`ModelEstimate`) and is computed from `inferGraphShapes`. A layer with `output: null` gets `outputShape: []` and `params: 0`, exactly as an unreached layer does today, so no consumer changes. The code-string parser at the bottom of `resourceEstimator.ts` (the editor's estimate for hand-written TF.js) is untouched.

### 5.2 Rules: the behaviour each one must match

Rules mirror `tfLayerCore` *after* Phase 0's fixes. The highlights:

| Family | Rule (shapes exclude batch) | Checks that raise issues |
|---|---|---|
| Input | the `shape` field; `?`/`-1` → `null` (unknown) | shape vs dataset (exists, moves here); image manifest `modelMeta.imageShape` vs Input shape (new) |
| Dense | `[...in[:-1], units]`; params `in[-1]·units + bias` | rank > 1 → warning "acts on each position" (§5.3, E2), escalated where it reaches an Output |
| Conv1D/2D/3D, Depthwise, Separable, Conv2DTranspose | rank 2/3/4 required; spatial size by padding and stride; channels → filters | wrong rank (E1); a spatial size ≤ 0 (E3); kernel larger than the input with `valid` |
| Pooling 1D/2D | rank 2/3; window = pool size, stride per Phase 0 | wrong rank; window larger than the input (E3) |
| Global pooling | rank 3 → `[C]` | wrong rank |
| Flatten | `[∏ in]`; `null` if any input size is unknown | — |
| Reshape | target with one `-1` resolved | sizes differ (E5); more than one `-1`; `-1` does not divide |
| Embedding | `[...in, dim]`; input must be integer ids | input is not ids (a float feature table); the vocabulary is smaller than the largest id seen in the data (warning, from profile stats when available) |
| LSTM / GRU / SimpleRNN | rank 2 → `[units]`, or `[steps, units]` with return sequences (Phase 0 field) | wrong rank (E1); a recurrent layer fed by another without return sequences |
| BatchNorm / LayerNorm / GroupNorm… | shape unchanged; `derived.num_features = channels`, `derived.normalized_shape = in[-1]` | a field set by hand that differs from its input (warning: TF.js ignores it, the PyTorch export would fail) (E7) |
| Activations, Dropout | unchanged | — |
| Add / Multiply / Average | all inputs equal (or broadcastable by TF.js's rules) → that shape | differ (E4); a single connected input |
| Concatenate | equal rank; equal on every axis but the concat axis; output sums that axis | rank differs; another axis differs (E4) |
| Output | records the final tensor | rank > 1 or size ≠ classes / 1 (E6); this replaces and extends `validation.ts`'s units check |
| Loss, Optimizer, Comment, Group | `build: "not-a-layer"`, no shape | — |
| The 17 types of §3.1 | `build: "skipped"`, `output: null` | E8, an **error** that blocks Train (D2, decided) |
| Attention placeholders | `build: "placeholder"`, shape of the Dense placeholder | E8 warning: "the browser builds a plain Dense here" |

### 5.3 Issues and their messages

```ts
export interface ShapeIssue {
  id: string;                       // stable: `${code}:${nodeId}[:${connectionId}]`, so a dismissed issue stays dismissed
  code: ShapeIssueCode;             // E1…E9 below
  severity: "error" | "warning";
  nodeId: string;                   // the layer that cannot accept its input
  connectionId?: string;            // the connection that carries the bad tensor (what turns red)
  message: string;                  // plain language, uses layer names ("Dense 2"), sizes with ×
  detail?: string;                  // one line of why, for the tooltip's second line
  fixes: GraphFix[];                // §5.4, best first
}
```

**Writing rules for messages:**
- Use the layer's name as the canvas shows it, with the existing `layerNames()` numbering from `MemoryCheck.tsx`.
- Write sizes as `13 × 13 × 32` with the meaning of the axes where known ("a 13 × 13 grid with 32 channels").
- Say what the layer needs, then what it got, then what would fix it. No TF.js error text.

| Code | When | Example message (the shape the demo hits first) |
|---|---|---|
| E1 rank | a layer needs a different number of axes | "Conv2D 1 needs an image-shaped input (height × width × channels). It gets 784 numbers in a row. Reshape them to 28 × 28 × 1 first." |
| E2 dense-on-grid | Dense gets rank > 1 (warning); error when that tensor reaches the model's end | "Dense 1 gets a 7 × 7 grid with 64 channels and works on each of its 49 positions separately, so the model ends in 7 × 7 × 10 numbers per example instead of 10. Put a Flatten (→ 3,136) or a GlobalAvgPool2D (→ 64) before it." |
| E3 collapse | a window larger than what is left, or a size ≤ 0 | "MaxPool2D 3 gets a 1 × 1 grid, smaller than its 2 × 2 window, so nothing is left to pool. Remove it, or use 'same' padding in Conv2D 2." |
| E4 merge | Add/Multiply/Average shapes differ; Concatenate off-axis sizes differ | "Add 1 adds 16 × 16 × 32 to 16 × 16 × 64. Both inputs must be the same shape. Give Conv2D 4 32 filters, or put a 1 × 1 Conv2D with 64 filters on the shortcut." |
| E5 reshape | element counts differ | "Reshape 1 asks for 16 × 16 (256 numbers) but gets 784. 28 × 28 would hold them." |
| E6 head | the tensor at the model's end (into an Output, or the last layer before the loss when there is no Output) doesn't fit the target | "The model ends in 7 × 7 × 10 numbers per example, but target 'label' needs 10 (one per class)." |
| E7 field | a size field disagrees with the input | "BatchNorm 2 is set to 64 features, but its input has 32 channels. The browser ignores this setting; the PyTorch export would fail. Let it follow the input." |
| E8 build | the browser skips the layer or builds a placeholder | "TransformerEncoder 1 is not built in browser training: TF.js has no such layer. The model trains without it. Remove it, or train on a kernel." |
| E9 unknown | a size can't be known (a `?` Input feeding Flatten) | "Flatten 1 needs every size to be known, but the sequence length is open. Give the Input a fixed length." |

`validation.ts` keeps its structural checks (no input, unconnected, cycle, target column, split column). The shape engine's issues are mapped to `GraphProblem`s and merged into the same list, so the Problems tab, node badges and pre-train check (`fails`) pick them up through the existing path (`useBuilderGraph.ts:398`). An error, or a warning with `fails: true` (E2 at an Output, E6, E8 on a branched model), counts as "this run is expected to fail" in the pre-train question.

### 5.4 Fixes that edit the graph

`GraphProblem.fix` becomes a list of `GraphFix`, keeping the old single-field shape as one of its kinds:

```ts
export type GraphFix =
  | { kind: "set"; label: string; nodeId: string; key: string; value: string | number }          // today's fix
  | { kind: "auto"; label: string; nodeId: string; key: string }                                  // field follows its input (E7)
  | { kind: "insert"; label: string; connectionId: string; layer: string; config?: Record<string, string | number> }
  | { kind: "remove"; label: string; nodeId: string };                                            // bridges the gap (E3)
```

| Issue | Fixes offered (first = primary button) |
|---|---|
| E1, Conv/Pool fed a flat vector | Insert Reshape to the dataset's `imageShape`, or to √n × √n × 1 when n is a perfect square, or to n × 1 × 1 otherwise (the Reshape's sizes are computed, never guessed blank) |
| E1, Recurrent fed a flat vector | Insert Reshape `n × 1` (a sequence of n steps of one feature); or, when the input is ids, Insert Embedding |
| E1, Dense-family fed nothing usable | — (the message explains) |
| E2 | Insert Flatten · Insert GlobalAvgPool2D (only for rank 3) |
| E3 | Remove the layer · Set an earlier conv's padding to `same` (the nearest conv upstream) |
| E4, Add channel mismatch | Set the deeper branch's filters to match · Insert 1 × 1 Conv2D (filters = the other side) on the shortcut connection |
| E4, Concatenate spatial mismatch by a factor of 2 | Insert MaxPool2D (2) on the larger branch |
| E5 | Set the Reshape shape to the nearest valid one (keep all but the first size, resolve that with `-1`) |
| E6 | Insert Flatten before the last Dense (when the rank > 1) · the existing units/activation fixes |
| E7 | Let it follow the input (`auto`) · Set to N |
| E8 | Remove the layer · (for attention) Insert the nearest built equivalent where one exists |

**Applying a fix** goes through the reducer as one undoable action. `insert` reuses `insertOnConnection` through the existing `insert` action with an optional config. After applying, the engine reruns on the next render and the issue disappears, or a new one appears where the fix moved the problem. A fix is only offered if applying it to a copy of the graph removes its own issue, the same "try it on a copy" approach `suggestMemoryFixes` uses (`memoryEstimate.ts:213-…`).

### 5.5 Auto fields

Fields whose correct value is fixed by the input become "Auto (32 from input)" by default: BatchNorm `num_features`, InstanceNorm `num_features`, GroupNorm `num_channels`, LayerNorm/RMSNorm `normalized_shape`.
- **Registry:** `FieldDef` gains `derived?: "channels" | "lastDim" | "trailingShape"`.
- **Inspector:** shows the derived value greyed with an "Override" toggle.
- **Generators:** they read `report.nodes.get(id).derived` when the field is `"auto"`. The PyTorch generator needs this. TF.js ignores the field either way.
- **Migration:** existing designs keep their stored numbers. A number equal to the derived value is shown as auto. A different one raises E7 with the "Let it follow the input" fix.

### 5.6 What the canvas shows

1. **Shapes on connections.** Each connection can carry a small mono label at its midpoint, `13×13×32`, from `report.edges`. By default the label shows on hover and permanently on connections with an issue. A canvas toolbar toggle, "Shapes on connections", shows them all, remembered per browser like the memory budget.
2. **Bad connections.**
   - **Error:** red stroke (`--hub-danger`), dashed, ⚠ at the midpoint.
   - **Warning:** amber (`--hub-warn`).
   - **Hover:** the message and the detail line.
   - **Click the ⚠:** a popover with the message and the fix buttons, in the same visual language as the memory-check fixes (`MemoryCheck.tsx`).
   - **Keyboard:** the ⚠ is a focusable button, and Problems-tab entries select their connection.
   - `BuilderEdgeData` gains `shape`, `severity` and `issueIds`. `FlowCanvas.tsx` builds per-edge data from the report, so `edgeData` stops being one shared object.
3. **Nodes.** The shape chip shows the engine's output. It shows `?` with "depends on an earlier problem" when the output is `null` downstream of an error, and nothing for non-layers. A `skipped` layer gets a struck-through title and a "Not built in browser" tag. A `placeholder` gets a "Placeholder in browser" tag.
4. **Inspector.** "In" lists every input with its port (`In 1: 16×16×32 · In 2: 16×16×64`), then "Out", params and trainable params, and the node's issues with their fixes. Auto fields are shown as in §5.5.
5. **While connecting (Phase 3 stretch).** As a connection is dragged over a target port, the engine runs on the would-be graph. A red or green tint on the port and a one-line tooltip say what would happen. Connecting is never blocked: an imperfect connection is a normal step while building.
6. **Problems tab.** Shape issues are grouped under "Shapes", each with its fix buttons. Clicking an entry selects its layer, or its connection where it has one.

### 5.7 Verification by TF.js (tier 2)

- **What:** a "build only" variant of the generated code. It stops after the model is constructed, names **every** layer `S_<nodeId>` (weighted layers keep `L_<nodeId>`), and reports `[name, outputShape, countParams()]` per layer, or the thrown error. The variant is `generateTFJSCode(..., { buildOnly: true })`.
- **When:**
  - automatically when Train is pressed, as part of the pre-train check (the worker is about to be used anyway);
  - on demand from a "Check with TensorFlow.js" button in the Problems tab;
  - never on every edit (Option C).
  It waits for the runner to be free (`tfjsLease.ts`). It does not interrupt a training run.
- **What it does with the answer:**
  - **Every node matches:** the header shows a small "Shapes checked by TF.js ✓" until the next edit.
  - **A node differs:** the canvas shows TF.js's shape for it with a "TF.js says" note. The difference is kept in a local, per-browser log, and nothing is sent anywhere, since analytics are a separate decision (`trust_and_gpu_plan.md` D12). A developer setting shows the log so engine bugs get fixed.
  - **TF.js throws where the engine saw no error:** TF.js's message is shown, labelled as such, beside a "this is a gap in DLWAY's checker" note.
- **Kernel and PyTorch:** when the runtime is an attached kernel, the same build-only idea applies to the generated Keras code. A PyTorch `meta`-device dry run belongs to M3's `self_check.py` (§13), not here.

### 5.8 Phase 0: making the code match the canvas

The engine can only be honest about a model the code actually builds as drawn, so these come first.

| Change | Where | Behaviour change for existing designs |
|---|---|---|
| MaxPool2D honours **Stride**; AvgPool2D gets a Stride field (default = kernel) and honours it; SeparableConv2D honours Stride | `tfCodeGenerator.ts:133, 174-179` | Only designs whose pool stride differs from its kernel (default 2 = 2 is unchanged). Saved trained models are unaffected (their topology is saved with them). |
| Concatenate: field becomes **Axis** with "Channels / features (last)" as the default (= -1, what TF.js always did); stored `dim` values migrate to -1. The Keras generator reads the same field. | `layerRegistry.ts`; `tfCodeGenerator.ts:205`; `pythonCodeGenerator.ts:160` | Keras image graphs change from height-axis (a likely accident) to channel-axis concatenation, matching the browser. |
| LSTM/GRU: add **Return sequences** (default off), and **build Num Layers and Bidirectional** (D3, decided): stacking is a loop of `tf.layers.lstm/gru` with `returnSequences: true` on every layer but the last, and Bidirectional wraps each in `tf.layers.bidirectional` (concat merge). The Keras generator does the same with `layers.Bidirectional`. | `layerRegistry.ts`; `tfCodeGenerator.ts:140-142`; `pythonCodeGenerator.ts` | Designs that set Num Layers > 1 or Bidirectional now get the network they asked for: more parameters, and for Bidirectional an output twice as wide (the engine shows it). |
| BatchNorm momentum: keep the PyTorch convention on the canvas (default 0.1) and pass `1 − momentum` to TF.js and Keras | `tfCodeGenerator.ts:167`; `pythonCodeGenerator.ts:135` | **Yes:** BatchNorm designs train with the intended running-average speed from now on. Decision D4. |
| The 17 unmapped types: a model containing one is reported as an **error** (E8) that blocks Train, instead of training without it (D2, decided). | `validation.ts` (via the engine) | Designs that trained "successfully" without those layers now cannot be trained until the layer is removed; the message says why and offers Remove. |
| Export `tfLayerCore` (or a small `buildLayerExpression(node)`) for the tests' TF.js oracle | `tfCodeGenerator.ts` | none |

---

## 6. Phases

Estimates are for one person. The two-person schedule is in §11.

### Phase 0 — Make the code honour the canvas (≈ 3–4 days)

1. The changes in §5.8.
2. The test oracle (`__tests__/builder/shapes/oracle.ts`): given a layer node and an input shape, build `tf.sequential([inputLayer, <generated layer expression>])` with the real `@tensorflow/tfjs` in Node. Return its output shape and `countParams()`, or the error.
3. Characterisation tests that pin the new codegen behaviour (strides, axis, return sequences, momentum).

*Done when:* pooling stride, concat axis and BatchNorm momentum are honoured by both generators; a 2-layer bidirectional LSTM builds in TF.js with the oracle's shape and parameter count; each unmapped type produces an E8 error that blocks Train; `npm test` passes.

### Phase 1 — The shape engine (≈ 1.5 weeks)

1. `shapes/` with the types of §5.1 and rules for every type TF.js builds, plus explicit `skipped`/`placeholder` entries for §3.1.
2. `estimateModelResources` re-implemented as an adapter over `inferGraphShapes`. Existing callers are unchanged.
3. **Oracle tests:** for every rule, a grid of configurations (kernel 1/2/3/5, stride 1/2/3, padding same/valid, units, filters) × input shapes (valid and invalid ranks, sizes 1–64). The engine must agree with TF.js on the output shape, the parameter count, and whether it fails. About 2,000 cases, generated, under 30 s.
4. **Graph-level oracle:** each of the nine templates and 200 seeded random chains/branches built from the generated *whole-model* code (`generateTFJSCode` with `buildOnly`), compared node by node.
5. Coverage test: every registry type has a rule or an `UNCHECKED_TYPES` entry.
6. Speed test: a 200-node graph under 2 ms (median of 20).
7. `memoryEstimate.test.ts` and `frozenAndStartingWeights.test.ts` updated where the old, wrong shapes were asserted.

*Done when:* all oracle cases agree; the nine templates show the same shapes and parameter counts as TF.js's `model.summary()`.

### Phase 2 — Issues and fixes (≈ 1 week)

1. Issue codes E1–E9 with the message catalogue (`shapes/messages.ts`) and fixes (`shapes/fixes.ts`). Each fix is tried on a copy first (§5.4).
2. `GraphFix` union; `GraphProblem.fix` → `fixes` (the old field read for compatibility); the reducer gains an `insert` with config and a `remove`-and-bridge action; `applyFix` dispatches by kind.
3. `validation.ts`: its units/activation head checks move into E6, and shape issues are merged into `validateGraph`'s output.
4. Auto fields (§5.5): registry `derived`, Inspector display, migration rule.
5. Tests: each code has at least one positive and one negative case; applying each fix removes its issue (or replaces it with a strictly later one); undo restores the graph exactly.

*Done when:* the five example graphs of §5.3 each show their message, and their primary fix leaves the graph with no shape issue.

### Phase 3 — On the canvas (≈ 1 week)

1. Edge data per connection; red/amber/dashed styles; midpoint label; ⚠ button with the fix popover; hover tooltip.
2. "Shapes on connections" toggle; node `?`, "Not built in browser" and "Placeholder in browser" tags; Inspector multi-input and auto fields; Problems tab "Shapes" group.
3. (Stretch) Drag-time port hint.
4. Light and dark themes, both checked; keyboard path from the Problems tab to a connection.
5. UI tests in `__tests__/components/builder/builderUi.test.ts` style, plus a CDP smoke script `scripts/shape-inference-ui-smoke.mjs`. It runs the demo of §12: connection red → Insert Flatten → green, shapes updated.

*Done when:* the §12 demo runs in Chrome without a console error, in both themes.

### Phase 4 — Verification by TF.js (≈ 3–4 days)

1. `generateTFJSCode(..., { buildOnly: true })` with every layer named.
2. A silent worker request (no Code-editor console output) that returns per-layer shapes; queued behind `tfjsLease`.
3. The pre-train check runs it. The Problems tab has "Check with TensorFlow.js". The header badge, "TF.js says" overrides, and the local mismatch log are added.

*Done when:* for the nine templates the check reports "✓"; a deliberately broken engine rule (in a test build) is caught and shown.

### Phase 5 — Documentation and demo (≈ 2–3 days)

1. A Docs page section "How the canvas checks shapes" and a short tutorial, through `lib/content/`.
2. A note in `README.md`'s Model Builder paragraph.
3. A demo graph saved as a template ("Broken CNN, fix me"): optional, decision D6.

---

## 7. Testing

| Level | What | Where |
|---|---|---|
| Oracle, per layer | every rule against real TF.js in Node, about 2,000 generated cases: shape, params, fails or not | `__tests__/builder/shapes/rules.oracle.test.ts` |
| Oracle, per graph | nine templates + 200 seeded random graphs, whole-model `buildOnly` code vs engine, node by node | `__tests__/builder/shapes/graph.oracle.test.ts` |
| Unit | each issue code (positive and negative), message text snapshots, each fix removes its issue, undo, auto-field migration, no cascading errors | `__tests__/builder/shapes/*.test.ts` |
| Regression | existing builder tests keep passing; memory and warm-start tests updated only where the old shapes were wrong (each such change commented with the TF.js value) | `__tests__/builder/` |
| Performance | 200-node graph < 2 ms median | `__tests__/builder/shapes/perf.test.ts` |
| UI | edge state, popover fixes, toggle, Inspector multi-input | `__tests__/components/builder/`, `scripts/shape-inference-ui-smoke.mjs` |

The oracle is the reason this module can be called correct. It turns "we believe TF.js does X" into a test that fails when it doesn't. It also protects the engine against TF.js-behaviour assumptions in later edits.

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| A rule disagrees with TF.js in a case the grid didn't cover | Medium | Medium: a wrong label | Seeded random graph oracle; tier-2 verification on Train; the local mismatch log. |
| Phase 0 behaviour changes surprise someone with an existing design | Medium | Low–Medium | Changes are listed in the release notes and in a one-time note on designs that are affected (pool stride ≠ kernel, BatchNorm present). Saved trained models are unaffected. |
| Too many warnings make the canvas noisy | Medium | Medium | No cascading; E2 is a warning unless it reaches an Output; issue ids are stable, so a dismissed warning stays dismissed for that node. |
| Labels on many connections clutter large graphs | Medium | Low | Hover-only by default; toggle. |
| Hub/head graphs (`hf_*`) and classical graphs behave differently | Low | Low | Excluded: they keep their own checks (`hubGraph.ts`, classical generator). The engine returns early for them, as `validateGraph` does today. |
| Making E8 an error blocks people who were training transformer templates | High (for those templates) | Medium | D2: an error is honest; a warning with "trains without these layers" is the soft option. Either way the canvas stops implying they train. |

---

## 9. Decisions needed

| # | Decision | Recommendation |
|---|---|---|
| D1 | Dense on a grid (rank > 1): warning or error? | **Warning**, escalated to an error only where that tensor reaches an Output head. Per-position Dense is legal and sometimes intended. **Decided 1 Nov 2026: as recommended.** |
| D2 | A layer the browser cannot build (§3.1): error that blocks Train, or warning? | **Error.** Training a model that silently differs from the drawing is the worst outcome for a visual tool. The message offers Remove. **Decided 31 Oct 2026: as recommended.** |
| D3 | LSTM/GRU Num Layers and Bidirectional: build them, or hide them? | **Build them.** `tf.layers.bidirectional` exists and stacking is a loop. Return sequences becomes a visible field. About 1 day extra in Phase 0. **Decided 31 Oct 2026: as recommended.** |
| D4 | Fix the BatchNorm momentum convention now (changes how BatchNorm designs train)? | **Yes, in Phase 0.** It is a correctness bug in two generators. **Decided 31 Oct 2026: yes — the fix is part of Phase 0 (§5.8).** |
| D5 | Shapes on connections: always, or on hover? | **On hover and on problem connections**, with a toggle for all. **Decided 1 Nov 2026: as recommended.** |
| D6 | Ship a "Broken CNN, fix me" demo template? | **Yes, as a tutorial project, not on the template list**, so new users don't start from a broken model. **Decided 1 Nov 2026: as recommended.** |
| D7 | Is tier-2 verification (TF.js build on Train) in v1? | **Yes.** It costs about 3 days and turns "we checked" into "TF.js agreed". **Decided 1 Nov 2026: as recommended.** |

---

## 10. Out of scope

- Hugging Face (`hf_*`) and classical-ML graphs (their own checks exist).
- Building the 17 unmapped layers in TF.js (§3.1). M1 makes their absence visible. Building them is separate work, and for the transformer blocks it is substantial.
- Batch-size-dependent checks and memory (M2, skipped by request; M2 will benefit from the corrected shapes automatically).
- Shape inference for hand-written code in the editor (the estimator's code parser stays as it is).
- PyTorch-side verification (M3's `self_check.py`).
- Blocking connections at drag time.

---

## 11. Effort

| Phase | One person |
|---|---|
| 0 Code honours canvas | 4–5 days (includes building LSTM/GRU layers and bidirectional, D3) |
| 1 Engine + oracle | 1.5 weeks |
| 2 Issues + fixes | 1 week |
| 3 Canvas UI | 1 week |
| 4 TF.js verification | 3–4 days |
| 5 Docs + demo | 2–3 days |
| **Total** | **≈ 5 weeks; about 2.5–3 weeks with two people** (Phase 3 UI can start against the Phase 1 types while Phase 2 is written) |

This is larger than the report's "S–M". The reason is §3: the existing estimator is approximate for most of the palette, and several fields aren't honoured by the code. A minimal version (Phases 1–3 for the portable subset of M3 only: Dense, Conv2D, pooling, Flatten, BatchNorm, Dropout, activations, Add, Concatenate) fits in **about 2 weeks for one person**. It would still carry the demo, but would leave the rest of the palette with today's approximate shapes. Phase 0 stays mandatory either way.

---

## 12. Demo and claims

**The demo (report §7.2, step 1), as delivered:**
1. Load the "Simple CNN (MNIST)" template (28 × 28 × 1 → two same-padded Conv2D/MaxPool2D pairs → Flatten → Dense 128 → Dropout → Dense 10). Every connection shows its shape on hover. The header says "Shapes checked by TF.js ✓" after a Train-dialog check.
2. Delete the Flatten and reconnect MaxPool2D 2 to Dense 1. That connection turns amber ("Dense 1 gets a 7 × 7 grid with 64 channels …"). The last connection turns red: "The model ends in 7 × 7 × 10 numbers per example, but the target needs 10." This is the report's own example in DLWAY's words: 7 × 7 × 64 = 3,136.
3. Click the ⚠, then **Insert Flatten**. A Flatten appears on the connection, both connections turn back to normal, and Dense 1 shows `3,136 → 128` with 401,536 parameters.
4. Load "ResNet Block" and give its second Conv2D 32 filters. The Add turns red: "Add 1 adds 32 × 32 × 32 to 32 × 32 × 64. Both inputs must be the same shape …". **Set Conv2D 2 to 64 filters**, or **Insert 1 × 1 Conv2D on the shortcut**, fixes it.

**Safe claims after this module:**
- "The canvas computes every layer's tensor shape as you edit, and each rule is tested against TensorFlow.js itself."
- "A connection that cannot work turns red with a plain-language reason, and a one-click fix that edits the graph."
- "The canvas tells you when the browser cannot build a layer you drew."

**Not to claim:** "first shape-aware visual builder". MATLAB Deep Network Designer has an analyzer, and PerceptiLabs had previews (report §5.1).

---

## 13. Relation to other modules

- **M3 (portable IR):** M3's `fromBuilderGraph` reads shapes from M1's engine instead of the estimator. The M3 plan's "cross-check with `resourceEstimator.ts`" becomes "with the M1 engine". M3's PyTorch generator reads M1's auto fields (`num_features`, `normalized_shape`). Building M1 first removes about two days from M3 Phase 1.
- **M2 (skipped):** the memory estimate already reads `perLayerParams`. It becomes accurate for conv strides, padding and pooling with no change to `memoryEstimate.ts`.
- **M10 (Training X-ray):** it attaches diagnoses to nodes by the same node ids and layer names. It uses the engine's shapes to label activation histograms.
- **M12 (canvas copilot):** an agent edit can be validated by running `inferGraphShapes` on the edited graph before it is applied. The issue messages double as the agent's explanation.

---

## 14. File map

New:

```
components/studio/builder/shapes/
  types.ts                 Dim, Shape, NodeShapes, ShapeReport, ShapeIssue, GraphFix
  infer.ts                 inferGraphShapes (walk, inputs by port, no-cascade)
  rules/{io,core,conv,pool,recurrent,norm,activation,merge,attention}.ts
  unchecked.ts             UNCHECKED_TYPES (explicit, tested)
  messages.ts              E1–E9 text, layer naming via layerNames()
  fixes.ts                 fix candidates, tried on a copy
  verify.ts                tier-2: buildOnly request + comparison
__tests__/builder/shapes/
  oracle.ts                TF.js single-layer and whole-model builders
  rules.oracle.test.ts, graph.oracle.test.ts, issues.test.ts, fixes.test.ts, perf.test.ts
scripts/shape-inference-ui-smoke.mjs
```

Changed:

```
components/studio/builder/resourceEstimator.ts   estimateModelResources → adapter over the engine
components/studio/builder/tfCodeGenerator.ts     §5.8 fixes; buildOnly option; export layer expression
components/studio/builder/pythonCodeGenerator.ts concat axis, BatchNorm momentum
components/studio/builder/layerRegistry.ts       pool stride, concat Axis, LSTM/GRU return sequences, `derived` fields
components/studio/builder/validation.ts          merge shape issues; head checks → E6; GraphProblem.fixes
components/studio/builder/useBuilderGraph.ts     report memo; insert-with-config and remove-and-bridge actions
components/studio/builder/BuilderCanvas.tsx      applyFix by kind; node `?` / build tags
components/studio/builder/FlowCanvas.tsx         per-edge data from the report
components/studio/builder/BuilderEdge.tsx        severity styles, label, ⚠ popover
components/studio/builder/BuilderNode.tsx        `?` chip, build tags
components/studio/builder/Inspector.tsx          multi-input, auto fields, node issues
components/studio/builder/Dock.tsx               Problems "Shapes" group, "Check with TensorFlow.js"
components/studio/builder/dialogs.tsx            tier-2 check in the pre-train dialog
public/tfjs-worker.js (or its client)            silent build-only request
```

---

## 15. Implementation status (24 November 2026)

**Built, not committed.** The engine, the canvas, the checks against TensorFlow.js and the Docs page are in the working tree.

- **Engine:** `components/studio/builder/shapes/` (rules for every layer the browser builds, graph inference, issues E1 to E9, fixes tried on a copy and kept only if the issue goes, the `resolve-reshape` fix, the list of layers the browser does not build). The memory estimate (`resourceEstimator.ts`) is now an adapter over the engine; the old estimate is kept as `estimateByApproximation`.
- **Canvas:** shape labels and red or amber connections with one-click fixes (`BuilderEdge.tsx`, `FlowCanvas.tsx`), a shape and weight count on each card (`BuilderNode.tsx`), the **Shapes** group in the Problems tab (`Dock.tsx`, `validation.ts`), a Fix action in the editor state (`editorState.ts`, `useBuilderGraph.ts`), the **Check with TensorFlow.js** bar (`useShapeCheck.ts`).
- **Builder settings the engine needed:** Stride on pooling layers (0 is the window's size), Axis on Concatenate, Return sequences, BatchNorm momentum in PyTorch's meaning. The TF.js and PyTorch code generators and the portable IR (`lib/portable/ir/fromBuilderGraph.ts`) read the same settings (`layerSettings.ts`).
- **Tests:** `__tests__/builder/shapes/` holds an oracle suite that builds each layer in real TensorFlow.js and requires the same shape, weight count and refusal (`rules.oracle.test.ts`, `graph.oracle.test.ts`), plus issue, coverage and verify tests. TF.js quirks the oracle found and the rules copy are written in the rules' comments (Flatten needs rank 2 or more, Reshape's -1 stays open, merges broadcast right-aligned, Concatenate counts its axis with the batch at 0, DepthwiseConv2D accepts four axes).
- **Docs:** the page "How the Canvas Checks Shapes" (`lib/content/docPages.ts`).

**Not done:** the canvas has not been looked at in a browser in this pass (the Studio's sign-in gate stops an automated session, and it is not bypassed); the result is checked by tests and the TF.js oracle only. The Transformer and GPT templates may carry E8 errors by design (their attention blocks are placeholders in the browser).

## Seen in a browser (26 November 2026)

With a real sign-in (headless Chromium): the shapes and parameter counts drawn on the nodes of a table model and of a small CNN, the "Shapes checked by TF.js" badge after a check, the problems list ("Adam has no input, connect a layer into it") and the pre-train dialog that asks before training a graph with problems. The Model Builder header was crowded at 1500 px (the model's name shrank to "m…" and the dataset pill overlapped the version): the shape and Scale to GPU labels now show only when the header is at least 100 rem wide.
