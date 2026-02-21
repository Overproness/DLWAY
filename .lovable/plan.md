
# Prevent Browser Tab Freezing: Offload Heavy Computation to Workers

## Problem

Three operations currently run on the main thread and can freeze/crash the browser tab:

1. **General JavaScript execution** (`runJavaScript` in CodeEditor.tsx): Non-TensorFlow JS/TS code runs synchronously via `new Function()` on the main thread. If user code has heavy loops, large data processing, or long-running operations, the UI freezes completely.

2. **CSV/TSV/JSON parsing** (DataHub.tsx): `parseCSV`/`parseTSV` parse files synchronously. A 30MB CSV with 500K rows will freeze the tab for several seconds.

3. **Data preprocessing** (DataHub.tsx): Operations like "Normalize", "Fill Missing Values", "One-Hot Encode" run on the main thread.

Note: TensorFlow.js training, Python execution, and D3 visualizations are already properly offloaded (TF.js Worker, Pyodide Worker, and sandboxed iframe respectively).

## Solution

Create two new Web Workers and update existing code to delegate work to them.

### 1. General JavaScript Worker (`public/js-sandbox-worker.js`)

A new worker that executes arbitrary JS/TS code in a background thread, mirroring the existing main-thread sandbox but off the main thread.

- Accepts messages: `{ type: "run", code, id, filename, hubData, dataHeaders, dataName }`
- Provides `console`, `process`, `require`, `setTimeout`, `JSON`, `Math`, etc. in the execution scope
- Supports the same `require()` resolution as the current sandbox, but the bundled file contents are sent alongside the code
- Posts back: `output`, `error`, `done` messages (same format as TF.js worker)
- Includes a timeout safety net (e.g., 60 seconds max) to prevent infinite loops from permanently locking a worker

### 2. Data Processing Worker (`public/data-worker.js`)

A new worker for parsing and preprocessing data files.

- Accepts messages:
  - `{ type: "parse-csv", text, id }` -- returns parsed headers + rows
  - `{ type: "parse-tsv", text, id }` -- returns parsed headers + rows  
  - `{ type: "preprocess", operation, headers, rows, id }` -- returns transformed data
- Posts back: `{ type: "result", id, data }` or `{ type: "error", id, text }`
- Moves all the `parseCSV`, `parseTSV`, and preprocessing logic into the worker

### 3. `useJSSandbox` Hook (`src/hooks/use-js-sandbox.tsx`)

A new React hook (following the pattern of `usePyodide` and `useTFJS`) that manages the JS sandbox worker lifecycle.

- Spawns `js-sandbox-worker.js`
- Exposes `runCode(code, options, fileContents, filename, hubData)` 
- Handles `output`, `error`, `done` message routing via callbacks
- Exposes a `status` state: `"ready" | "running"`

### 4. `useDataWorker` Hook (`src/hooks/use-data-worker.tsx`)

A new React hook for the data processing worker.

- Spawns `data-worker.js`
- Exposes `parseFile(text, type): Promise<{headers, rows}>` 
- Exposes `preprocess(op, headers, rows): Promise<{headers, rows}>`
- Returns promise-based results

### 5. CodeEditor.tsx Changes

- Import and use `useJSSandbox` hook
- Replace the current `runJavaScript` callback (lines 1041-1141) to delegate to the worker instead of using `new Function()` on the main thread
- The `require()` resolution and file bundling logic stays on the main thread (it's fast -- just string concatenation), but execution moves to the worker
- The inline sandbox `new Function(...)` call becomes a `postMessage` to the worker

### 6. DataHub.tsx Changes

- Import and use `useDataWorker` hook
- Replace synchronous `parseCSV`/`parseTSV` calls in `addFile` with async `parseFile()` from the hook
- Replace preprocessing operations with async `preprocess()` calls
- Show loading indicators during async parsing (already has `isLoading` state)

### 7. ResourceMonitor.tsx Enhancements

Two additions to the existing Resources tab:

**Sparkline History**: Keep a rolling array (last 60 data points) of `{ heapPct, gpuPct, timestamp }` snapshots. Render two small Recharts `LineChart` sparklines (one for heap, one for GPU) below the existing progress bars.

**WebGPU Adapter Info**: When the TF.js worker reports `backend: "webgpu"`, attempt to query `navigator.gpu.requestAdapter()` on the main thread to read `adapter.info` (vendor, architecture, description). Display this in the Runtime section. If WebGPU is unavailable, show "N/A".

## Files to Create

| File | Purpose |
|---|---|
| `public/js-sandbox-worker.js` | General JS code execution worker |
| `public/data-worker.js` | CSV/TSV parsing and preprocessing worker |
| `src/hooks/use-js-sandbox.tsx` | React hook managing JS sandbox worker |
| `src/hooks/use-data-worker.tsx` | React hook managing data worker |

## Files to Modify

| File | Change |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Replace `runJavaScript` to use worker; import `useJSSandbox` |
| `src/components/studio/DataHub.tsx` | Use `useDataWorker` for parsing and preprocessing |
| `src/components/studio/ResourceMonitor.tsx` | Add sparkline history charts and WebGPU adapter info |

## Implementation Order

1. Create `public/js-sandbox-worker.js` and `src/hooks/use-js-sandbox.tsx`
2. Create `public/data-worker.js` and `src/hooks/use-data-worker.tsx`
3. Update `CodeEditor.tsx` to use the JS sandbox worker
4. Update `DataHub.tsx` to use the data worker
5. Enhance `ResourceMonitor.tsx` with sparklines and GPU info

## Technical Details

### JS Sandbox Worker Architecture

```text
Main Thread                         Worker Thread
-----------                         -------------
runCode(code, files, filename)  --> postMessage({type:"run", ...})
                                    |
                                    v
                                    Bundle code (inline requires)
                                    Execute via AsyncFunction
                                    console.log -> postMessage({type:"output"})
                                    |
onOutput(text) <----------------  postMessage({type:"output", text})
onDone()       <----------------  postMessage({type:"done"})
```

The worker receives the full `fileContents` map so it can resolve `require()` calls internally. This avoids back-and-forth messaging for module resolution.

### Safety: Infinite Loop Protection

The JS sandbox worker will use a 60-second timeout. If execution exceeds this, the worker self-terminates and the hook respawns a fresh one. This prevents runaway code from permanently blocking a worker thread.

### Data Worker Message Protocol

```text
Main Thread                              Worker Thread
-----------                              -------------
parseFile(text, "csv")              -->  postMessage({type:"parse-csv", text, id})
                                         |
                                         v
                                         Run parseCSV(text)
                                         |
resolve({headers, rows})  <-----------  postMessage({type:"result", id, data})
```

### Sparkline in ResourceMonitor

- Store up to 60 snapshots in a `useRef` array (not state, to avoid re-renders every second)
- Use a `useState` counter that increments every 5 seconds to trigger a re-render for the sparkline
- Render two tiny `LineChart` components (height: 32px) from Recharts, one for heap% and one for GPU%
- Color the lines using the same green/yellow/red thresholds
