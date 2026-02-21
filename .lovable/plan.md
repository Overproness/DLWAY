

# Plan: Fix 5 Bugs + Add Data Preview Overlay + Train Button + Dashboard Data Awareness

## Issues to Fix

### 1. Model Builder auto-switches to Code Editor on every node change
**Root cause**: `handleGenerateCode` in `Studio.tsx` (line 152-155) calls `setActiveView("code")` every time code is generated. The `useEffect` in `BuilderCanvas` calls `onGenerateCode` on every node/connection change, which triggers the view switch.

**Fix**: Remove `setActiveView("code")` from `handleGenerateCode`. The generated code should silently update the file without switching views. Only show a toast on manual "Generate Code" button click.

**File**: `src/pages/Studio.tsx` line 152-155

---

### 2. `require is not defined` when running `node src/train.js`
**Root cause**: The JS sandbox's `require` function resolves `./model` by stripping `./` to get `model`, then looks up `fileContents["model"]`. But the file is stored as `src/model.js`. The require resolver doesn't account for:
- The calling file's directory (e.g., `src/`)
- File extension resolution (`.js`, `.ts`)

**Fix**: Update the `require` function in `runJavaScript` to:
1. Resolve paths relative to the currently executing file's directory
2. Try appending `.js`, `.ts`, `/index.js` if exact match fails

```typescript
require: (mod: string) => {
  if (mod.startsWith("./") || mod.startsWith("../")) {
    // Resolve relative to the executing file's directory
    const dir = filename.includes("/") ? filename.substring(0, filename.lastIndexOf("/")) : "";
    const candidates = [
      dir ? `${dir}/${mod.replace(/^\.\//, "")}` : mod.replace(/^\.\//, ""),
    ];
    // Try with extensions
    const base = candidates[0];
    const tries = [base, `${base}.js`, `${base}.ts`, `${base}/index.js`];
    for (const path of tries) {
      if (fileContents[path]) {
        // execute module...
      }
    }
  }
}
```

**File**: `src/components/studio/CodeEditor.tsx` lines 1064-1081

---

### 3. Data Hub folder open only shows root files, not subfolders
**Root cause**: `handleOpenFolder` in `DataHub.tsx` (line 229) only iterates `dirHandle.entries()` one level deep — it skips entries with `handle.kind === "directory"`.

**Fix**: Add recursive scanning for subdirectories (2 levels deep):

```typescript
for await (const [name, handle] of dirHandle.entries()) {
  if (handle.kind === "file") {
    // ... existing file handling
  } else if (handle.kind === "directory") {
    // Recurse into subdirectory
    for await (const [subName, subHandle] of handle.entries()) {
      if (subHandle.kind === "file") {
        const file = await subHandle.getFile();
        await addFile(file, `${dirHandle.name}/${name}`);
      }
    }
  }
}
```

**File**: `src/components/studio/DataHub.tsx` lines 222-248

---

### 4. Dashboard field list always shows hardcoded mock data dimensions/measures
**Root cause**: Line 478 passes `dimensions` and `measures` from `mockData.ts` to `FieldList`, regardless of whether a `sharedDataset` is loaded.

**Fix**: When `sharedDataset` is present, derive dimensions and measures from the dataset columns instead of using mock data. Numeric columns become measures, string columns become dimensions. Show a notice when the dataset has no visualizable data (all text, etc.).

```typescript
const { activeDimensions, activeMeasures } = useMemo(() => {
  if (!sharedDataset) return { activeDimensions: dimensions, activeMeasures: measures };
  const dims: Field[] = [];
  const meas: Field[] = [];
  sharedDataset.headers.forEach(h => {
    const type = detectColType(sharedDataset, h);
    if (type === "float64") {
      meas.push({ name: h, type: "measure", id: h });
    } else {
      dims.push({ name: h, type: "dimension", id: h });
    }
  });
  return { activeDimensions: dims, activeMeasures: meas };
}, [sharedDataset]);
```

Also update the chart data aggregation to use `sharedDataset.records` instead of `rawData` when a dataset is active. Show a fallback message when data isn't chartable.

**File**: `src/components/studio/Dashboard.tsx` lines 448-478

---

### 5. Add data preview tooltip on Input node hover in Model Builder
When hovering over an Input node and `sharedDataset` is present, show a floating tooltip with:
- Dataset name and shape
- First 3 rows as a mini table
- Column names with types

Implementation: Add hover state tracking in `BuilderCanvas` and render a positioned tooltip div near the hovered Input node.

**File**: `src/components/studio/builder/BuilderCanvas.tsx`

---

### 6. Add "Train" button in Model Builder toolbar
Add a button next to "Generate Code" that:
1. Generates TF.js code
2. Dispatches `studio:runCode` event (or calls a new callback prop)
3. Does NOT switch views — training output streams to Code Editor terminal in background

This requires a new `onRunCode` callback prop from Studio, or we can use the existing event system.

**Files**: `src/components/studio/builder/BuilderCanvas.tsx`, `src/pages/Studio.tsx`

---

### 7. Add data usage guide in Dashboard code mode
When in Code mode with a dataset loaded, show a collapsible "How to use your data" guide panel explaining:
- `hubData` is an array of objects, one per row
- `dataHeaders` lists column names
- Example: `hubData.map(d => d.column_name)`
- How to aggregate, filter, map data for D3 charts

**File**: `src/components/studio/Dashboard.tsx`

---

## Summary of Changes

| File | Changes |
|---|---|
| `src/pages/Studio.tsx` | Remove `setActiveView("code")` from `handleGenerateCode`; add `onRunCode` callback for Train button |
| `src/components/studio/CodeEditor.tsx` | Fix `require()` path resolution to handle directory-relative imports and extension resolution |
| `src/components/studio/DataHub.tsx` | Add recursive subdirectory scanning in `handleOpenFolder` |
| `src/components/studio/Dashboard.tsx` | Derive fields from `sharedDataset` when active; show guide in code mode; handle non-chartable data |
| `src/components/studio/builder/BuilderCanvas.tsx` | Add data preview tooltip on Input node hover; add Train button in toolbar |

## Implementation Order

1. Fix view-switching bug (Studio.tsx) -- highest impact, 1 line
2. Fix require resolution (CodeEditor.tsx) -- fixes "require is not defined"
3. Fix Data Hub folder recursion (DataHub.tsx)
4. Fix Dashboard field list (Dashboard.tsx) -- derives from dataset
5. Add data preview overlay (BuilderCanvas.tsx)
6. Add Train button (BuilderCanvas.tsx + Studio.tsx)
7. Add data guide in Dashboard code mode (Dashboard.tsx)

