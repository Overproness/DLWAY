
# Plan: Unified Data Integration Architecture — hubData Schema Preview, Multi-Folder Data Sources, and Cross-Module Data Sharing

## User's Workflow Vision

The user described this exact loop:
```
Open Project Folder → Connect Data Sources
         ↓
  Data Hub (preview, preprocess)
         ↓
  Visualize → preprocess more → visualize again
         ↓
  Code Editor (write training code that reads this data)
         ↓
  Model Builder (design architecture)
         ↓
  Visualize training results
```

This requires a **single shared data context** accessible across all Studio modules: Data Hub, Dashboard, Code Editor, and Model Builder. Currently, only a single `sharedDataset` flows from DataHub → Dashboard. We need to dramatically expand this.

---

## Current Architecture Gaps

After reading all relevant files:

1. **`Studio.tsx`** — holds one `sharedDataset: SharedDataset | null`. Only wired to DataHub and Dashboard.
2. **`DataHubView`** — accepts one `onDatasetChange` callback, emits the *currently selected* file's parsed data. Only 1 active dataset at a time, no multi-folder concept.
3. **`Dashboard.tsx`** — receives `sharedDataset`, injects `hubData` into the D3 iframe. But the schema preview panel (columns + first 3 rows) doesn't exist yet.
4. **`CodeEditorView`** — receives no dataset at all. The Code Editor has no awareness of what data was loaded.
5. **`ModelBuilderView`** — no dataset integration whatsoever.

---

## Plan Overview

### Part 1: hubData Schema Preview Panel in Dashboard Code Mode (immediate, self-contained)
### Part 2: Upgrade `SharedDataset` to Multi-Dataset Registry
### Part 3: Wire Dataset Registry to all Studio modules (Code Editor file generation, Model Builder awareness, Data Hub multi-folder)

---

## Part 1: hubData Schema Preview Panel (Dashboard)

This is a collapsible panel shown **below the Monaco editor header** in Code mode. It shows:
- Column names with detected data types (float64 / string / mixed)
- First 3 data rows in a compact table
- Collapsible with a chevron toggle, open by default when a dataset is present

### Component: `DataSchemaPreview`

Location: inline in `Dashboard.tsx`, rendered between the editor toolbar and the `<Editor>` Monaco component.

```tsx
function DataSchemaPreview({ dataset }: { dataset: SharedDataset }) {
  const [open, setOpen] = useState(true);
  const preview = dataset.rows.slice(0, 3);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button className="w-full flex items-center justify-between px-3 py-1.5 border-b border-studio-border text-[10px] text-muted-foreground hover:bg-muted/20 transition-colors">
          <span className="flex items-center gap-1">
            <Database className="h-2.5 w-2.5" />
            Schema — {dataset.headers.length} columns, {dataset.records.length} rows
          </span>
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="overflow-x-auto border-b border-studio-border" style={{ maxHeight: 120 }}>
          <table className="w-full text-[9px] font-mono">
            <thead>
              <tr className="border-b border-studio-border bg-muted/30">
                {dataset.headers.map(h => (
                  <th key={h} className="px-2 py-1 text-left text-muted-foreground whitespace-nowrap">
                    {h}
                    <span className="text-primary/50 ml-1">{detectColType(dataset, h)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.map((row, i) => (
                <tr key={i} className="border-b border-studio-border/50">
                  {dataset.headers.map((h) => (
                    <td key={h} className="px-2 py-0.5 text-muted-foreground whitespace-nowrap max-w-[80px] truncate">
                      {String(row[h] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
```

Helper to detect column type:
```typescript
function detectColType(dataset: SharedDataset, header: string): string {
  const vals = dataset.records.map(r => r[header]);
  const numericCount = vals.filter(v => typeof v === "number" || !isNaN(Number(v))).length;
  if (numericCount === vals.length) return "float64";
  if (numericCount === 0) return "str";
  return "mixed";
}
```

### Placement in Dashboard.tsx Code Mode Layout

The left panel (Monaco editor) becomes a 3-row flex column:
```
┌─── Monaco Panel ─────────────────────────────────────┐
│ [d3.js] [Bar Chart ▼] ...  [dataset badge] [Reset]   │  ← header
├──────────────────────────────────────────────────────┤
│ Schema: 5 columns, 200 rows              ▼           │  ← DataSchemaPreview (collapsible)
│ label  | x      | y      | r     | cat             │
│ float64| float64| float64| float64| str            │
│ 0.1    | 12.3   | 44.5   | 3.2   | A              │
│ 0.8    | 9.1    | 22.0   | 5.1   | B              │
│ 0.3    | 15.7   | 38.9   | 4.0   | C              │
├──────────────────────────────────────────────────────┤
│ Monaco Editor                                        │  ← monaco (flex-1)
│ // Bar chart code here...                            │
└──────────────────────────────────────────────────────┘
```

When no dataset is loaded, the schema panel shows a placeholder hint: `"Load a dataset in Data Hub to see schema here"`.

**Imports needed in Dashboard.tsx:** `Collapsible`, `CollapsibleTrigger`, `CollapsibleContent` from `@/components/ui/collapsible`; `ChevronDown`, `ChevronRight` from lucide-react.

---

## Part 2: Upgrade to Multi-Dataset Registry

### New Type: `DataRegistry` (in `Studio.tsx`)

```typescript
export interface DataSource {
  id: string;                         // uuid or timestamp
  name: string;                        // filename or folder name
  folderPath?: string;                 // folder label if from a folder
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
  addedAt: number;                     // Date.now()
  isActive: boolean;                   // currently selected/active dataset
}

export interface DataRegistry {
  sources: DataSource[];
  activeId: string | null;
}
```

Replace `sharedDataset: SharedDataset | null` with `dataRegistry: DataRegistry`. Derive `activeDataset` as:
```typescript
const activeDataset = dataRegistry.sources.find(s => s.id === dataRegistry.activeId) ?? null;
```

**Callbacks passed to child components:**
- `onDataRegistryChange: (registry: DataRegistry) => void` → passed to DataHubView
- `dataRegistry` → passed to DashboardView, CodeEditorView

### DataHub changes for Multi-Folder Support

Currently `DataHubView` stores its own `loadedFiles` state. We evolve this:

**New UX in DataHub sidebar:** Instead of just a file list, group files by folder:
```
▼ my-project/              [folder icon]
     data.csv              ← click to activate
     labels.json
▼ dataset-v2/              [folder icon]
     train.csv             ← currently active (highlighted)
     test.csv
  + Add Files...
  + Open Folder...
```

When a file is clicked → `setDataRegistry` is called with that file as the new `activeId`.

When "Open Folder..." is clicked → all CSVs/JSONs in that folder are added as sources under a folder group.

**`onDataRegistryChange` callback from DataHub → Studio.tsx:**
```typescript
interface DataHubViewProps {
  dataRegistry: DataRegistry;
  onDataRegistryChange: (registry: DataRegistry) => void;
}
```

DataHub internally calls `onDataRegistryChange` whenever:
1. A file is added (new `DataSource` pushed into `sources`)
2. A file is selected (change `activeId`)
3. A file is removed (filter `sources`)

### Active Dataset Derivation

In `Studio.tsx`:
```typescript
const activeDataset: DataSource | null = useMemo(
  () => dataRegistry.sources.find(s => s.id === dataRegistry.activeId) ?? null,
  [dataRegistry]
);
```

Pass `activeDataset` to Dashboard and CodeEditor.

---

## Part 3: Cross-Module Data Integration

### 3A: Code Editor — Dataset Access

Pass `sharedDataset` (or `activeDataset`) to `CodeEditorView`:
```tsx
<CodeEditorView
  ...existing props...
  sharedDataset={activeDataset}
/>
```

In `CodeEditorView`, use this to:
1. **Show a "Data" indicator** in the status bar or terminal when a dataset is loaded:
   ```
   Terminal | npm | Output | Problems | Data (200 rows)
   ```
2. **Add a "Data" tab in the terminal panel**: Shows the same schema preview as the dashboard — column names, types, first 10 rows in a compact table. This lets the user see what `data` looks like while writing training code.
3. **Inject dataset as a global variable in TF.js/JS runs**: When running `node src/train.js`, automatically prepend the serialized dataset to the execution environment so code can reference `const hubData = [...]`:
   ```typescript
   // In runTFJSCode, prepend to the code:
   const injectedPreamble = sharedDataset
     ? `// Dataset injected from Data Hub\nconst hubData = ${JSON.stringify(sharedDataset.records)};\nconst dataHeaders = ${JSON.stringify(sharedDataset.headers)};\n\n`
     : "";
   const fullCode = injectedPreamble + code;
   ```
4. **Generate data-loading snippet**: A toolbar button "Insert Data" that inserts a code snippet using the column names from the active dataset:
   ```javascript
   // Data Hub dataset — 200 rows, columns: label, x, y, r
   // hubData is pre-loaded as a global array of objects
   const xs = tf.tensor2d(hubData.map(d => [d.x, d.y, d.r]));
   const ys = tf.tensor1d(hubData.map(d => d.label));
   ```

### 3B: Model Builder — Dataset Awareness

Pass `activeDataset` to `ModelBuilderView`:
```tsx
<ModelBuilderView onGenerateCode={handleGenerateCode} sharedDataset={activeDataset} />
```

In `BuilderCanvas.tsx`, use the dataset to:
1. **Auto-suggest input shape**: When no input node exists and a dataset is loaded, show a hint:
   ```
   Tip: Your dataset has 5 features. Try adding an Input layer with shape [5].
   ```
2. **Show dataset info in toolbar**: A small badge like `⬡ train.csv · 200 rows` in the model builder toolbar, with a link to switch to DataHub.
3. **Pre-populate generated code**: When generating PyTorch/TF.js code, include a comment block:
   ```python
   # Dataset: train.csv (200 rows × 5 columns)
   # Columns: label, x, y, r, category
   # Usage: hubData = load_csv('train.csv')
   ```

---

## Implementation Order

| Step | File | Change |
|---|---|---|
| 1 | `src/components/studio/Dashboard.tsx` | Add `DataSchemaPreview` component + `detectColType` helper; import Collapsible; add ChevronDown/Right imports; render panel in Code mode editor left panel |
| 2 | `src/pages/Studio.tsx` | Replace `SharedDataset` with `DataSource` + `DataRegistry`; add `activeDataset` memo; pass `dataRegistry` + `onDataRegistryChange` to DataHub; pass `activeDataset` to Dashboard, CodeEditor, ModelBuilder |
| 3 | `src/components/studio/DataHub.tsx` | Accept `dataRegistry` + `onDataRegistryChange` props; add multi-source list in sidebar grouped by folder; add unique IDs to each source; update all `selectFile` / `removeFile` logic to operate on registry |
| 4 | `src/components/studio/CodeEditor.tsx` | Accept `sharedDataset` prop; add "Data" terminal tab showing schema + first 10 rows; inject `hubData` preamble in `runTFJSCode` + `runJavaScript`; add "Insert Data Snippet" toolbar button |
| 5 | `src/components/studio/ModelBuilder.tsx` | Accept `sharedDataset` prop; pass to `BuilderCanvas` |
| 6 | `src/components/studio/builder/BuilderCanvas.tsx` | Accept `sharedDataset`; show dataset badge in toolbar; show input-shape hint; annotate generated code |

---

## Immediate Deliverables (Steps 1-4)

Given the scope, we'll implement everything in one pass but prioritize:

- **Step 1** (Schema preview) is self-contained with no prop changes — just adds UI inside Dashboard.tsx.
- **Step 2-3** (Registry upgrade) changes the data model but is backward-compatible — all existing behavior preserved, just richer.
- **Step 4-6** (Cross-module wiring) adds the new integration points.

---

## Technical Notes

- **`DataSource` ID generation**: Use `Date.now().toString(36) + Math.random().toString(36).slice(2)` — no uuid dependency needed.
- **Multi-folder grouping in DataHub sidebar**: Group by `source.folderPath`, show ungrouped files under a "Files" header. The currently active source gets a primary-colored indicator dot.
- **Schema panel: `records` vs `rows`**: The schema preview table uses `dataset.records` (array of objects keyed by header) for easy column access, not the parallel `rows` array. This is cleaner for displaying `row[header]`.
- **Collapsible schema defaults open**: If `sharedDataset` just changed (i.e., user selected a new file), auto-open the schema panel. This can be done with a `useEffect` that resets `open = true` when `dataset?.name` changes.
- **Code injection safety**: The `hubData` preamble is injected *only* in TF.js/JS execution (not Python — Python has its own data loading conventions). For Python, we can instead generate a pandas snippet as a comment.
- **D3 template selection persistence**: When user switches templates in the dropdown and then switches away and back to Code mode, the selected template and code are preserved (they're in state, not reset).
- **Type consistency**: `SharedDataset` type in `Studio.tsx` is exported and imported by `DataHub.tsx` and `Dashboard.tsx`. The new `DataSource` extends it with `id`, `folderPath`, `addedAt`, `isActive` — all existing code using the `name`/`headers`/`rows`/`records` fields continues to work unchanged.
