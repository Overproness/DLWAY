

# Resource Utilization Monitor for AI Studio

## Overview

Add a real-time resource monitor that displays system and GPU metrics while training is running, directly within the IDE. This eliminates the need to open Task Manager or browser DevTools during model training.

## Approach

Add a **"Resources"** tab to the existing terminal panel tabs (alongside Terminal, npm, Output, Problems, GitLens). During training, it shows live-updating gauges for CPU, memory, GPU memory, and tensor counts. The data comes from two sources:

1. **TF.js Worker**: Periodically posts `tf.memory()` stats (GPU bytes, tensor count, data buffers) during training via a new `resource-stats` message type
2. **Main thread**: Uses `performance.memory` (Chrome) and `navigator.hardwareConcurrency` for JS heap and CPU core info

## What the user sees

The Resources tab shows:

```text
+----------------------------------------------------------+
|  RESOURCES                              [Auto] [1s]      |
|                                                           |
|  CPU Cores: 8          JS Heap: 45 MB / 4096 MB          |
|  [========----------] 22%                                |
|                                                           |
|  GPU Memory (WebGL):                                     |
|  Allocated: 41.5 MB    In Use: 1.4 MB    Free: 40.1 MB  |
|  [==----------------] 3%                                 |
|                                                           |
|  Tensors: 26           Data Buffers: 26                  |
|  Total Bytes: 1.4 MB                                     |
|                                                           |
|  Backend: webgl        TF.js: v4.17.0                    |
+----------------------------------------------------------+
```

- Gauges update every second during training
- When idle, shows last known stats with a "paused" indicator
- Color coding: green (0-60%), yellow (60-85%), red (85%+)

## Technical Details

### 1. Worker changes (`public/tfjs-worker.js`)

Add a resource stats reporter that fires periodically during active runs:

- New `startResourceReporting(id)` function: sets a 1-second interval that calls `tf.memory()` and posts a `resource-stats` message back
- New `stopResourceReporting()` function: clears the interval
- Called at start/end of `runUserCode`
- Message format: `{ type: "resource-stats", id, data: { numTensors, numBytes, numDataBuffers, numBytesInGPU, numBytesInGPUAllocated, numBytesInGPUFree, backend, unreliable } }`

### 2. Hook changes (`src/hooks/use-tfjs.tsx`)

- Handle new `resource-stats` message type
- Expose `resourceStats` state and pass to CodeEditor
- Add `onResourceStats` callback to `RunOptions`

### 3. CodeEditor changes (`src/components/studio/CodeEditor.tsx`)

- Add "Resources" to `termTabs` array
- New `ResourceMonitor` component rendering the gauges
- State for `resourceHistory` (array of snapshots for sparkline/trend)
- Pull `performance.memory` on main thread for JS heap stats
- Render progress bars with color coding based on utilization percentage

### 4. Studio changes (`src/pages/Studio.tsx`)

- No changes needed -- resource data flows through existing CodeEditor props

### Files to modify

| File | Change |
|---|---|
| `public/tfjs-worker.js` | Add periodic `tf.memory()` reporting during runs |
| `src/hooks/use-tfjs.tsx` | Handle `resource-stats` messages, expose stats state |
| `src/components/studio/CodeEditor.tsx` | Add "Resources" tab with live gauges and progress bars |

### Implementation order

1. Add resource reporting to the worker
2. Update the hook to handle the new message type
3. Build the Resources tab UI in CodeEditor
4. Test with a training run to verify live updates

