

# Resource Estimation and Pre-Training Warnings

## Overview

Add a system that calculates model parameter counts and estimated VRAM requirements in real-time as the user builds a model (in the Model Builder or code editor), and warns the user **before** training if the model exceeds available resources. This prevents crashes, frozen tabs, and wasted time.

## How it works

### 1. Real-time parameter estimation in Model Builder

As the user adds/modifies layers on the canvas, a new utility function `estimateModelResources` walks the node graph and calculates:

- **Total parameters** (weights + biases) for each layer
- **Estimated VRAM** needed (parameters x 4 bytes for float32, x3 for gradients + optimizer state during training)
- **Per-layer breakdown** shown in the Properties Panel

The results display as a persistent summary bar at the bottom of the Model Builder toolbar, e.g.:
```
Parameters: 1,245,186 | Est. VRAM: ~14.3 MB | Status: OK
```

Color-coded status:
- Green: estimated VRAM is under 50% of available
- Yellow: estimated VRAM is 50-80% of available  
- Red: estimated VRAM exceeds 80% of available or exceeds total system memory

### 2. Pre-training resource check

When the user clicks "Train" (in Model Builder) or runs a TF.js script via `node`, the system:

1. Checks current resource stats from the ResourceMonitor (JS heap usage, GPU memory)
2. If the model has an estimate, compares estimated VRAM against free resources
3. If resources are insufficient, shows a warning dialog with:
   - What the model needs vs. what's available
   - Suggestions (reduce batch size, reduce layer sizes, use a simpler model)
   - "Run Anyway" and "Cancel" buttons

### 3. During-training safeguards

The existing ResourceMonitor already tracks live stats. We add:

- A threshold alert: if GPU memory usage exceeds 90% or JS heap exceeds 85% during training, show a non-blocking toast warning
- The user can choose to stop training from the Resources tab

## Technical Details

### New file: `src/components/studio/builder/resourceEstimator.ts`

A pure function that takes the node graph and calculates resource estimates:

```
estimateModelResources(nodes, connections) => {
  totalParams: number,
  trainableParams: number,
  estimatedVRAMBytes: number,   // params * 4 bytes * 3 (weights + gradients + optimizer)
  perLayerParams: Map<nodeId, { params: number, outputShape: number[] }>,
  warnings: string[]            // e.g. "Embedding layer has 2.5M params"
}
```

Parameter calculation logic per layer type:
- **Dense**: `inputSize * units + units` (weights + bias)
- **Conv2D**: `filters * (inputChannels * kernelH * kernelW) + filters`
- **LSTM**: `4 * ((inputSize + hiddenSize) * hiddenSize + hiddenSize) * numLayers` (x2 if bidirectional)
- **GRU**: `3 * ((inputSize + hiddenSize) * hiddenSize + hiddenSize) * numLayers`
- **Embedding**: `vocabSize * embedDim`
- **BatchNorm**: `4 * numFeatures` (gamma, beta, running mean/var)
- **Transformer Encoder**: `numLayers * (4 * dModel^2 + 2 * dModel * dimFF + ...)` 
- **Dropout, Flatten, Pooling, Activation**: 0 params
- Shape propagation flows through the graph to infer input sizes for each layer

### Changes to `BuilderCanvas.tsx`

- Import and call `estimateModelResources` whenever `nodes` or `connections` change (same effect as the existing auto-code-gen)
- Display the summary in the toolbar row (next to the existing "N nodes, M edges" badge)
- In the "Train" button click handler, add a pre-flight check that compares the estimate against `resourceStats` from the parent component
- If resources look tight, show an `AlertDialog` with details before proceeding

### Changes to `PropertiesPanel.tsx`

- Accept and display per-layer parameter count for the selected node
- Show as a small info line: "Params: 16,512 | Output: [batch, 128]"

### Changes to `ResourceMonitor.tsx`

- Accept an optional `modelEstimate` prop
- Display a "Model Requirements" section showing estimated VRAM alongside current usage
- Add a visual comparison bar (estimated vs available)
- During training, if memory exceeds 90%, emit a warning via toast

### Changes to `CodeEditor.tsx`

- Pass `resourceStats` to the Train button's pre-flight check
- When `studio:runCode` is dispatched, check resource headroom first
- Show warning toast during training if thresholds are exceeded

### Changes to `Studio.tsx`

- Thread `resourceStats` and `modelEstimate` through to BuilderCanvas and CodeEditor

## Files to Create

| File | Purpose |
|---|---|
| `src/components/studio/builder/resourceEstimator.ts` | Pure parameter counting and VRAM estimation logic |

## Files to Modify

| File | Change |
|---|---|
| `src/components/studio/builder/BuilderCanvas.tsx` | Call estimator on graph changes, show summary bar, pre-train check |
| `src/components/studio/builder/PropertiesPanel.tsx` | Show per-layer param count |
| `src/components/studio/ResourceMonitor.tsx` | Add "Model Requirements" section with estimate vs available comparison |
| `src/components/studio/CodeEditor.tsx` | Pre-train resource check, runtime threshold warnings |
| `src/pages/Studio.tsx` | Thread resourceStats and model estimate through components |

## Implementation Order

1. Create `resourceEstimator.ts` with parameter counting and shape propagation
2. Integrate into `BuilderCanvas.tsx` -- summary bar and pre-train dialog
3. Update `PropertiesPanel.tsx` with per-layer stats
4. Update `ResourceMonitor.tsx` with model requirements section
5. Update `CodeEditor.tsx` and `Studio.tsx` to thread data and add runtime warnings

