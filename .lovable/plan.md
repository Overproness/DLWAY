
# Plan: hubData Injection, Insert Data Snippet, Model Builder Input-Shape Hint, and E2E Test Verification

## Overview of 3 Targeted Changes

All three features follow from the same `sharedDataset` prop that's already wired up through `Studio.tsx → CodeEditorView` and `Studio.tsx → ModelBuilderView → BuilderCanvas`. The data is there — we just need to use it in three specific places.

---

## Change 1: Inject `hubData` into TF.js and JS Sandboxes (CodeEditor.tsx)

### Current state
- `runTFJSCode` (line 1150) calls `tfjsRunCode(code, ...)` — passes code verbatim, no dataset injection
- `runJavaScript` (line 952) creates a `sandbox` object with `console`, `process`, `require`, etc. — no `hubData` entry

### Plan

**For `runTFJSCode`** — prepend a preamble to the code string before passing it to the worker:
```typescript
const preamble = sharedDataset
  ? `// Data Hub dataset injected automatically\nconst hubData = ${JSON.stringify(sharedDataset.records)};\nconst dataHeaders = ${JSON.stringify(sharedDataset.headers)};\nconst dataName = "${sharedDataset.name}";\n\n`
  : `const hubData = [];\nconst dataHeaders = [];\nconst dataName = "";\n\n`;
const fullCode = preamble + code;
tfjsRunCode(fullCode, { ... }, isTS, filename);
```

The preamble is prepended so line number offsets are transparent to the user (TF.js errors will report lines offset by the preamble length, but this is acceptable). We also print a one-line info message to the terminal showing the dataset was loaded.

**For `runJavaScript`** — add `hubData`, `dataHeaders`, and `dataName` to the `sandbox` object (line 958):
```typescript
const sandbox = {
  hubData: sharedDataset?.records ?? [],
  dataHeaders: sharedDataset?.headers ?? [],
  dataName: sharedDataset?.name ?? "",
  console: { ... },
  // ... rest of sandbox unchanged
};
```

This is cleaner for JS sandbox — no string prepending needed, it's just another sandbox variable.

**File:** `src/components/studio/CodeEditor.tsx`
- Line ~1150-1170: In `runTFJSCode`, prepend the preamble before calling `tfjsRunCode`; also print `[info] hubData loaded: N rows` if dataset present
- Line ~958-995: In `runJavaScript` sandbox object, add `hubData`, `dataHeaders`, `dataName` fields

---

## Change 2: "Insert Data Snippet" Button in the Code Editor Toolbar

### Current state
The toolbar for the primary editor pane (lines 1900-1928) shows:
- TF.js status indicator
- Saved flash
- Save button
- Split editor button
- RUN button

### Plan

Add a new button between Save and Split (or between Split and RUN):

```tsx
{sharedDataset && (
  <Button
    variant="ghost"
    size="sm"
    className="h-7 gap-1.5 text-xs px-2 text-primary border border-primary/20 hover:bg-primary/10"
    title={`Insert hubData snippet (${sharedDataset.name})`}
    onClick={() => {
      // Detect active file language
      const numericHeaders = sharedDataset.headers.filter(h => {
        const vals = sharedDataset.records.map(r => r[h]);
        return vals.every(v => typeof v === "number" || !isNaN(Number(v)));
      });
      const featureHeaders = numericHeaders.slice(0, -1); // all but last
      const labelHeader = numericHeaders[numericHeaders.length - 1] || sharedDataset.headers[sharedDataset.headers.length - 1];
      
      const snippet = [
        `// Data Hub: ${sharedDataset.name} (${sharedDataset.records.length} rows × ${sharedDataset.headers.length} cols)`,
        `// hubData is pre-injected — available globally`,
        `// Columns: ${sharedDataset.headers.join(", ")}`,
        ``,
        `const xs = tf.tensor2d(hubData.map(d => [${featureHeaders.map(h => `d.${h}`).join(", ")}]));`,
        `const ys = tf.tensor1d(hubData.map(d => +d.${labelHeader}));`,
        `console.log('Dataset shape — xs:', xs.shape, 'ys:', ys.shape);`,
      ].join("\n");
      
      const editor = primaryEditorRef.current as any;
      if (editor) {
        const position = editor.getPosition();
        editor.executeEdits("insert-data-snippet", [{
          range: {
            startLineNumber: position.lineNumber,
            startColumn: position.column,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          },
          text: snippet,
        }]);
        editor.focus();
        toast.success(`Data snippet inserted — ${sharedDataset.records.length} rows ready as hubData`);
      } else {
        // Fallback: copy to clipboard
        navigator.clipboard.writeText(snippet);
        toast.success("Snippet copied to clipboard");
      }
    }}
  >
    <Database className="h-3 w-3" />
    Insert Data
  </Button>
)}
```

This button:
1. Only renders when `sharedDataset !== null`
2. Auto-detects numeric columns for features (all but the last numeric), uses the last column as label
3. Uses Monaco's `executeEdits` to insert at cursor position (not replace file content)
4. Falls back to clipboard copy if the editor ref isn't available
5. Shows a toast confirming the insertion

**File:** `src/components/studio/CodeEditor.tsx`
- Lines 1900-1928 (toolbar area): Add the conditional "Insert Data" button before the RUN button
- Need `Database` icon — already imported at line 16 (not yet — need to add it to the import)

Wait, let me check the actual import: line 11-16 shows `ChevronRight, ChevronDown, Folder, FolderOpen, Play, Save, X, Loader2, Columns2, FileCode, FileJson, FileText, FileSpreadsheet, FileType, Plus, FolderPlus, CaseSensitive, WholeWord, Regex, ChevronUp, Search, RefreshCw, FolderOpen as FolderOpenIcon, FileUp, Zap, Terminal, PackageOpen`. No `Database` icon. We need to add it.

---

## Change 3: Input Shape Hint in Model Builder

### Current state
- `BuilderCanvas` (line 213) receives `sharedDataset` prop (already wired)
- The dataset badge is shown in the toolbar at line 765-770
- Empty state (line 880-887) shows "Drag layers from the palette" message
- No Input node hint exists

### Plan

Show a dismissable banner below the toolbar (or as a floating card on the canvas) when:
1. `sharedDataset` is not null (a dataset is loaded)
2. No node of type `"input"` exists in `nodes`

```tsx
{/* Dataset input-shape hint */}
{sharedDataset && !nodes.some(n => n.type === "input") && !hintDismissed && (
  <div className="shrink-0 flex items-center gap-3 px-4 py-2 border-b border-studio-border bg-primary/5 text-[11px]">
    <div className="flex items-center gap-2 flex-1">
      <Database className="h-3.5 w-3.5 text-primary shrink-0" />
      <span className="text-foreground">
        <strong>{sharedDataset.name}</strong> has{" "}
        <strong>{sharedDataset.headers.length} features</strong>.{" "}
        Try adding an <strong>Input</strong> layer with shape{" "}
        <code className="bg-muted px-1 rounded text-primary font-mono">[{sharedDataset.headers.length}]</code>.
      </span>
    </div>
    <Button
      size="sm"
      variant="ghost"
      className="h-6 text-[10px] text-primary hover:bg-primary/10 px-2 shrink-0"
      onClick={() => {
        // Add an Input node pre-configured with the dataset's feature count
        addNode("input");
        // We need to also update its config — but addNode uses getDefaultConfig
        // We'll handle this by updating after insertion, or by suggesting in the hint text
        setHintDismissed(true);
      }}
    >
      Add Input Layer
    </Button>
    <button
      className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted shrink-0"
      onClick={() => setHintDismissed(true)}
    >
      <X className="h-3 w-3 text-muted-foreground" />
    </button>
  </div>
)}
```

**State management:** Add `const [hintDismissed, setHintDismissed] = useState(false);` inside `BuilderCanvas`. Also reset it when `sharedDataset` changes (so new datasets re-show the hint):
```typescript
useEffect(() => {
  setHintDismissed(false);
}, [sharedDataset?.name]);
```

**"Add Input Layer" button behavior:**
- Calls `addNode("input")` to place an Input node at the center of the canvas
- Then immediately updates its config to set `units` (input shape) to the number of numeric features in the dataset
- The `getDefaultConfig("input")` from `layerRegistry.ts` typically returns a config with `units: 784` — we override this with `sharedDataset.headers.length`

For the shape pre-fill, we need to update the node config immediately after creation. Since `addNode` is async (uses setState), we can add a `afterAddNode` effect or expose a `addNodeWithConfig` variant. The cleaner approach: pass the override config directly in `addNode`:

```typescript
// Extend addNode to accept optional initial config overrides
const addNode = useCallback((type: string, x?: number, y?: number, configOverrides?: Record<string, string | number>) => {
  const config = { ...getDefaultConfig(type), ...configOverrides };
  // ... rest unchanged
}, [...]);
```

In the hint button:
```typescript
onClick={() => {
  const featureCount = sharedDataset.headers.length;
  addNode("input", undefined, undefined, { units: featureCount });
  setHintDismissed(true);
}}
```

**Placement:** The hint banner is rendered between the toolbar (`<div className="h-10 border-b...">`) and the canvas (`<div ref={canvasRef}...>`). It's part of the flex column inside the main content area, so it pushes the canvas down — compact and non-intrusive.

**File:** `src/components/studio/builder/BuilderCanvas.tsx`
- Line 213: Add `hintDismissed` state
- Line 277: Extend `addNode` to accept optional `configOverrides` parameter
- Lines 720-786 (toolbar): No changes
- Lines 786-810 (after toolbar, before canvas div): Add the hint banner JSX
- Need `useEffect` to reset `hintDismissed` when `sharedDataset?.name` changes

---

## Summary of Files to Modify

| File | Changes |
|---|---|
| `src/components/studio/CodeEditor.tsx` | 1. Add `Database` to lucide imports; 2. Inject `hubData` preamble in `runTFJSCode`; 3. Add `hubData`/`dataHeaders`/`dataName` to JS sandbox; 4. Add "Insert Data" toolbar button |
| `src/components/studio/builder/BuilderCanvas.tsx` | 1. Add `hintDismissed` state + reset effect; 2. Extend `addNode` with `configOverrides`; 3. Add hint banner between toolbar and canvas |

No new files, no new dependencies.

---

## Implementation Order

1. **`BuilderCanvas.tsx`** — 3 small targeted changes, low risk
2. **`CodeEditor.tsx`** — 4 changes: import + 2 sandbox injections + 1 toolbar button

---

## Technical Notes

- **`hubData` naming consistency**: Both sandboxes (TF.js worker and JS sandbox) expose `hubData`. The Dashboard D3 iframe already uses `hubData`. All modules use the same variable name — users only need to learn one name.
- **TF.js preamble line offset**: Prepending N lines to the code means TF.js error line numbers will be offset by N. A practical mitigation: print a comment at the top of the preamble like `// === hubData preamble (${N} lines) ===` so users can mentally subtract. For production, a proper source-map would fix this, but for this use-case it's acceptable.
- **JS sandbox vs preamble**: For `runJavaScript`, we inject `hubData` directly into the sandbox object (cleaner, no line offset issue). For `runTFJSCode`, we use a code preamble since the TF.js worker receives a string and the sandbox is controlled inside the worker.
- **"Add Input Layer" shape**: The hint says "shape [N]" where N = `sharedDataset.headers.length`. For classification tasks, users typically use N-1 features (excluding the label column). The hint uses the full column count and lets the user adjust in the Properties Panel — this is the safer default to avoid incorrectly guessing which column is the label.
- **Hint reset on dataset change**: Using `useEffect(() => setHintDismissed(false), [sharedDataset?.name])` means if the user loads a different CSV, the hint reappears for the new dataset. If they dismiss and then the same file stays active, the hint stays dismissed.
- **`addNode` configOverrides**: The change is backward-compatible — `configOverrides` is an optional parameter with `undefined` as default, so all existing `addNode(type)` calls continue to work unchanged.
