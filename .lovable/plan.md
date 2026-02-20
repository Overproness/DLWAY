
# Plan: Fix 6 Issues Across Code Editor, Data Hub, and Model Builder

## Issue Analysis

### Bug 1: `ReferenceError: Cannot access 'tf' before initialization`
**Root cause**: In `public/tfjs-worker.js` line 151, the regex replacement for `const tf = require('@tensorflow/tfjs')` produces:
```js
const tf = (typeof tf !== 'undefined' ? tf : globalThis.tf);
```
This is a **Temporal Dead Zone (TDZ)** bug — `const tf` is being declared, but the initializer immediately references `tf` in the same statement. The TDZ means `tf` is in scope but not yet initialized, so `typeof tf` throws `ReferenceError` before the check even runs.

**Fix**: Change the replacement so it doesn't redeclare `tf` at all — just reference the global `tf` directly:
```js
.replace(
  /(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm,
  "/* tf is available globally */\nconst $1 = globalThis.tf;"
)
```
Using `globalThis.tf` directly is TDZ-safe since it doesn't reference the variable being declared.

Also, the code file is `.js` but the content has `import torch` (PyTorch). That's the **Model Builder code generation** issue — separate fix.

---

### Bug 2: TF.js template should auto-install & run on selection
**Current behavior**: User clicks "TensorFlow.js + WebGPU" on the welcome screen → files are loaded → nothing else happens. The user has to manually open terminal and type commands.

**Fix**: In `loadTemplate("tensorflow")`, immediately after loading files, fire off a simulated `npm install` and show progress in the terminal. Open the terminal automatically, run the install sequence, then show a "Ready to train" message. This way the user sees installation progress while they explore the files.

```typescript
const loadTemplate = (key) => {
  // ... existing file loading ...
  setProjectOpened(true);
  
  if (key === "tensorflow") {
    // Auto-install and show progress
    setTerminalOpen(true);
    setActiveTermTab("Terminal");
    simulateTFJSInstall(); // fires npm install @tensorflow/tfjs sequence
  }
};
```

The install simulation uses the existing `handleNpmCommand` machinery.

---

### Bug 3: Open Folder shows no files
**Root cause**: In `openFolder()` (CodeEditor.tsx line 843), the loop reads the folder using `dir.entries()` and pushes files into `files: FileItem[]` and `contents: Record<string, string>`. However, for files directly in the folder root, the key in `contents` is just `name` (e.g. `"model.js"`). But for nested files, it's `"src/model.js"`. The `activeFile` is set to the first key of `contents` — this might be `"model.js"` — but the `fileTree` uses `name` without the folder prefix, so the explorer can't find it.

**Real bug**: The `fileTree` is not structured as a proper tree from the folder scan. Files in subfolders are stored in `fileTree` as a flat `FileItem` without path info. The explorer renders based on `fileTree`, but the `fileContents` uses the full path as key. The disconnect means files show in `fileContents` but the explorer tree is wrong.

**Fix**: Restructure `openFolder` to build the `fileTree` properly from the scanned directory, ensuring that `item.name` in the tree matches the keys used in `fileContents`. Also ensure the first file displayed is actually a real file with content.

Additionally add a `webkitdirectory` attribute for the folder fallback input, and recursively scan 2 levels deep (not just 1).

---

### Bug 4: Large `.txt` file crashes Data Hub (the SIGILL / "Aw Snap")
**Root cause**: The GloVe `.txt` file is likely hundreds of MB. `addFile()` in DataHub.tsx calls `file.text()` synchronously on any `.txt` extension (line 168-172). This reads the entire file into a JS string in memory, which for a 800MB GloVe file, immediately exhausts the browser tab's memory → SIGILL (illegal instruction, OOM kill by OS).

**Fix**: Add a **file size guard** in `addFile()`. If the file is > 50MB, skip reading its text content and mark it as `"binary"` type regardless of extension. Show a warning toast.

```typescript
const MAX_READ_SIZE = 50 * 1024 * 1024; // 50 MB

if ((isCsv || isTsv || isJson || isTxt) && file.size <= MAX_READ_SIZE) {
  const text = await file.text();
  // ... parse etc
} else if (file.size > MAX_READ_SIZE) {
  toast({ title: "File too large", description: `${file.name} (${formatBytes(file.size)}) is too large to preview. Max 50 MB.` });
}
```

---

### Bug 5: Model Builder generates PyTorch (Python) code, not TF.js, and the file is `.js`
**Two sub-issues**:
1. **Wrong language**: `codeGenerator.ts` generates PyTorch Python code (`import torch`, `nn.Module`, etc.) but the file is named `generated_model.js`.
2. **Manual button press**: User wants live code generation as they drag nodes.

**Fix for language**: Create a **new `tfCodeGenerator.ts`** that generates TensorFlow.js code using `tf.sequential`, `tf.layers.dense`, etc. Replace the `generatePyTorchCode` call in `BuilderCanvas.tsx` with `generateTFJSCode`. The file will correctly be `.js` with proper TF.js syntax.

**Fix for live generation**: Add a `useEffect` in `BuilderCanvas.tsx` that fires whenever `nodes` or `connections` change, generates the code, and calls `onGenerateCode`. This creates the `generated_model.js` file in the editor automatically without pressing a button. Keep the "Generate Code" button for explicit manual trigger + toast feedback.

```typescript
// Auto-generate on every change
useEffect(() => {
  if (nodes.length === 0) return;
  const code = generateTFJSCode(nodes, connections, sharedDataset);
  onGenerateCode?.(code);
}, [nodes, connections]);
```

The `generated_model.js` file gets created/updated in CodeEditor via the existing `generatedCode` effect.

---

### Bug 6: Welcome screen lacks "Recent Projects" — user has to re-open folder every time
**Current state**: `ProjectOpenScreen` renders Open Folder / Open File(s) / 4 templates. No recent projects.

**Fix**: Use `localStorage` to persist recently opened template choices and opened project names. On the welcome screen, show a "Recent" section above the templates. Since we can't re-open actual local folders (File System Access API doesn't persist handles across page reloads without explicit permission), we persist templates and their configurations.

**Implementation**:
- On `loadTemplate(key)`, save `{ key, name, timestamp }` to `localStorage` under `"studio:recentProjects"`.
- `ProjectOpenScreen` reads this on mount and shows up to 3 recent items.
- Clicking a recent item calls `onTemplate(key)` with the saved key.
- For folder opens: persist `projectName` and the template key `"folder"`, show it in recents with a folder icon.

```typescript
// In ProjectOpenScreen:
const [recents, setRecents] = useState<RecentProject[]>(() => {
  try { return JSON.parse(localStorage.getItem("studio:recentProjects") || "[]"); }
  catch { return []; }
});
```

---

## Files to Modify

| File | Changes |
|---|---|
| `public/tfjs-worker.js` | Fix TDZ bug in `require('@tensorflow/tfjs')` regex replacement |
| `src/components/studio/CodeEditor.tsx` | 1. Auto-run `npm install` after TF template load; 2. Fix `openFolder` to build correct fileTree with paths; 3. Add localStorage recent projects to `ProjectOpenScreen`; 4. Save recents on template load / folder open |
| `src/components/studio/DataHub.tsx` | Add 50MB file size guard in `addFile()` |
| `src/components/studio/builder/codeGenerator.ts` | Rename to keep (or keep as PyTorch reference) |
| `src/components/studio/builder/tfCodeGenerator.ts` | **New file**: Generate TF.js `tf.sequential` code |
| `src/components/studio/builder/BuilderCanvas.tsx` | 1. Import `generateTFJSCode` instead of `generatePyTorchCode`; 2. Add `useEffect` for live auto-generation on node/connection changes; 3. Remove or repurpose the "Generate Code" button |

---

## Technical Details

### TF.js Code Generator (`tfCodeGenerator.ts`)

The new generator maps node types to `tf.layers.*` calls:

```typescript
export function generateTFJSCode(nodes, connections, dataset?) {
  const sorted = topoSort(nodes, connections);
  const lines = [];
  
  lines.push("// Auto-generated TensorFlow.js model");
  lines.push("// hubData is pre-injected from Data Hub");
  lines.push("const tf = require('@tensorflow/tfjs');");
  lines.push("");
  lines.push("const model = tf.sequential({");
  lines.push("  layers: [");
  
  moduleNodes.forEach((node, i) => {
    lines.push(`    ${tfLayer(node)},`);
  });
  
  lines.push("  ]");
  lines.push("});");
  lines.push("");
  lines.push("model.compile({");
  lines.push("  optimizer: tf.train.adam(0.001),");
  lines.push("  loss: 'categoricalCrossentropy',");
  lines.push("  metrics: ['accuracy'],");
  lines.push("});");
  lines.push("");
  lines.push("model.summary();");
  
  if (dataset) {
    lines.push(`\n// Dataset: ${dataset.name} (${dataset.records.length} rows)`);
    lines.push(`// Columns: ${dataset.headers.join(', ')}`);
  }
  
  return lines.join("\n");
}
```

Layer mapping for TF.js:
- `dense` → `tf.layers.dense({ units: N, activation: 'relu' })`
- `conv2d` → `tf.layers.conv2d({ filters: N, kernelSize: K, activation: 'relu' })`
- `lstm` → `tf.layers.lstm({ units: N, returnSequences: false })`
- `dropout` → `tf.layers.dropout({ rate: 0.5 })`
- `flatten` → `tf.layers.flatten()`
- `batch_norm` → `tf.layers.batchNormalization()`
- `embedding` → `tf.layers.embedding({ inputDim: N, outputDim: D })`
- `max_pool2d` → `tf.layers.maxPooling2d({ poolSize: [2, 2] })`
- `gru` → `tf.layers.gru({ units: N })`

### Fix for `openFolder` file path resolution

Current code at lines 862-869 stores children with `{ name: cname }` and content at `contents[fullPath]` where `fullPath = "${name}/${cname}"`. But when the explorer renders, it uses `item.name` (= `cname`, e.g. `"model.js"`) for display but the `fileContents` lookup uses the full path. The lookup fails.

Fix: store `fullPath` in the FileItem as a `path` field, or restructure the tree to use full paths as display names. The cleanest fix is to set `setActiveFile(firstFilePath)` where `firstFilePath` is the actual key in `contents`, not just `Object.keys(contents)[0]`.

Looking at the current code more carefully at line 877:
```typescript
const firstFile = Object.keys(contents)[0] || "";
```
This IS the full path key. The real problem is that `files.length > 0` check might be false if the folder had no non-hidden non-node_modules files, OR the `fileTree` doesn't match the `fileContents` keys.

The actual bug: the explorer renders `item.name` (the short filename), but when you click a file in the explorer, it probably passes `item.name` as the key to look up in `fileContents`. If the content is stored as `"src/model.js"` but the explorer passes `"model.js"`, the lookup fails and the editor shows empty.

Fix: Ensure `FileItem.name` for files inside folders is stored as the full relative path (or add a `path` property that's used for content lookup). Update the explorer click handler to use the full path.

### npm auto-install for TF.js template

After `loadTemplate("tensorflow")` sets `projectOpened(true)`, call:
```typescript
setTimeout(() => {
  // Parse package.json for dependencies
  handleNpmCommand("npm install");
}, 300); // small delay to let state settle
```

This triggers the existing npm install simulation with progress logging.

### Recent projects in localStorage

```typescript
interface RecentProject {
  key: keyof typeof TEMPLATES | "folder";
  name: string;
  timestamp: number;
}

function saveRecent(key: string, name: string) {
  const recents: RecentProject[] = JSON.parse(localStorage.getItem("studio:recentProjects") || "[]");
  const filtered = recents.filter(r => r.key !== key);
  const updated = [{ key, name, timestamp: Date.now() }, ...filtered].slice(0, 5);
  localStorage.setItem("studio:recentProjects", JSON.stringify(updated));
}
```

In `ProjectOpenScreen`, render recents above templates when `recents.length > 0`.
