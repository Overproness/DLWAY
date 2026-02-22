

# Code Editor Improvements: File System, Run Logic, and Code-Based Resource Estimation

## Three Problems to Fix

### 1. Run button always runs default/hardcoded code
When the user opens their own files, `fileContents` is merged on top of the default template contents using spread (`{ ...prev, ...contents }`). This means the default files (like `src/train.js`) still exist in the map. If the user's folder doesn't have a file matching the `activeFile` key, the editor may show stale content or the wrong file gets executed.

**Fix**: When opening a folder, replace `fileContents` entirely (not merge). The `activeFile` state already points to the correct file, and `runActiveFile` already reads `fileContents[activeFile]`, so the run button will execute whatever is currently displayed -- but only if the contents map is clean.

### 2. Folder structure not rendering properly (only 1 level deep)
The current `openFolder` only iterates one level of subdirectories. Nested folders like `src/components/Header.tsx` are missed entirely. Real projects have deep nesting.

**Fix**: Implement recursive directory scanning using an async recursive function that walks the full directory tree. Build a proper nested `FileItem[]` tree with correct `name` paths (e.g., `src/components/Header.tsx`).

### 3. Empty/new folders should show boilerplate as "unsaved"
When opening an empty folder or creating a new project, the user should see starter files marked with a dot indicator (unsaved).

**Fix**: When an opened folder has zero files, populate with a minimal boilerplate (`index.js`, `package.json`) and mark them as unsaved by not adding them to `originalContents`.

### 4. Code-based TF.js resource estimation
When writing TF.js code directly (not using Model Builder), the system should parse the code to estimate parameters and warn before training.

**Fix**: Create a lightweight static analysis function that parses `tf.layers.*` calls from code strings, extracts layer configs, and feeds them through the existing `resourceEstimator`.

---

## Technical Details

### File: `src/components/studio/CodeEditor.tsx`

**A. Fix `openFolder` -- full recursive scan + clean state**

Replace the current `openFolder` function:
- Add a recursive `scanDirectory(dirHandle, basePath)` helper that walks all nested subdirectories
- Build a properly nested `FileItem[]` tree where folder nodes use display names and file nodes use full paths as keys
- Replace `fileContents` entirely instead of merging: `setFileContents(contents)` not `setFileContents(prev => ({ ...prev, ...contents }))`
- Handle empty folders: if no files found, populate with boilerplate and set them as unsaved

**B. Fix `handleFolderInputChange` (fallback `<input>` path)**

Same recursive approach for the `webkitdirectory` input fallback -- properly reconstruct folder structure from `webkitRelativePath`.

**C. Track `originalContents` as state (not just initial)**

Currently `originalContents` is set once with `useState(defaultFileContents)` and never updated. This means:
- User-opened files always show as "modified" (dot indicator) since they aren't in `originalContents`
- Template files loaded after initial render aren't tracked

Change `originalContents` to a mutable state via `useState` + setter, and update it when:
- A template is loaded
- A folder is opened (set `originalContents` to the opened files' contents)
- Boilerplate is injected into an empty folder (leave those OUT of `originalContents` so they show as unsaved)

**D. Fix `loadTemplate` to also reset `originalContents`**

When loading a template, set `originalContents` to match the template contents so those files don't show the unsaved dot.

### File: `src/components/studio/builder/resourceEstimator.ts`

**E. Add `estimateFromCode(code: string): ModelEstimate`**

A new exported function that:
1. Uses regex to find `tf.layers.dense({...})`, `tf.layers.conv2d({...})`, etc.
2. Extracts config objects (units, filters, kernelSize, inputShape, etc.)
3. Converts them into the same node/connection format used by `estimateModelResources`
4. Returns a `ModelEstimate`

Pattern matching targets:
- `tf.sequential({ layers: [...] })` -- ordered list
- `tf.layers.dense({ units: N, inputShape: [M] })` -- individual calls
- `model.add(tf.layers....)` -- sequential add pattern

### File: `src/components/studio/CodeEditor.tsx`

**F. Integrate code-based estimation**

- When the active file contains TF.js code (`@tensorflow/tfjs`), run `estimateFromCode` on the file contents
- Use `useMemo` to recompute only when `fileContents[activeFile]` changes and the file contains TF.js imports
- Pass the estimate to `ResourceMonitor` via the existing `modelEstimate` prop pattern
- Before running TF.js code (in `runTFJSCode`), check the estimate against available resources and show warning toast if needed

### File: `src/pages/Studio.tsx`

**G. Thread model estimate from CodeEditor to ResourceMonitor**

- Add a `modelEstimate` state to Studio
- Pass a callback `onModelEstimate` to `CodeEditorView`
- Forward `modelEstimate` to `ResourceMonitor` (already accepts this prop)

---

## Files to Modify

| File | Changes |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Recursive folder scan, clean state on open, mutable originalContents, code-based estimation integration, pre-run resource check |
| `src/components/studio/builder/resourceEstimator.ts` | Add `estimateFromCode()` for parsing TF.js code |
| `src/pages/Studio.tsx` | Thread modelEstimate state between CodeEditor and ResourceMonitor |

## Implementation Order

1. Fix `resourceEstimator.ts` -- add `estimateFromCode`
2. Fix `CodeEditor.tsx` -- recursive folder scan, clean state, mutable originalContents, empty folder boilerplate, code estimation integration
3. Update `Studio.tsx` -- thread model estimate

