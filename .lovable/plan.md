
# Plan: D3 Data Hub Integration, D3 Templates, Minimap Drag Fix, and Testing

## Architecture Overview

The challenge with sharing Data Hub data to the Dashboard's D3 sandbox is that `DataHubView` and `DashboardView` are sibling components in `Studio.tsx`. Since all views stay mounted (CSS `display:none`), we can **lift the shared dataset state up to `Studio.tsx`** and pass it as props — no global state library needed, clean and simple.

---

## Feature 1: Expose Data Hub Dataset in D3 Sandbox

### State Lifting (`src/pages/Studio.tsx`)

Add a shared dataset state in `Studio.tsx`:

```typescript
interface SharedDataset {
  name: string;
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
}
const [sharedDataset, setSharedDataset] = useState<SharedDataset | null>(null);
```

Pass a callback to `DataHubView`:
```tsx
<DataHubView onDatasetChange={setSharedDataset} />
```

Pass the dataset to `DashboardView`:
```tsx
<DashboardView sharedDataset={sharedDataset} />
```

### DataHub Changes (`src/components/studio/DataHub.tsx`)

Add an `onDatasetChange` prop:
```typescript
interface DataHubViewProps {
  onDatasetChange?: (dataset: SharedDataset | null) => void;
}
```

In `selectFile`, when a CSV/TSV is selected, call `onDatasetChange` with the parsed data:
```typescript
const selectFile = (f: LoadedFile) => {
  setSelectedFile(f);
  if (f.parsed) {
    setHeaders(f.parsed.headers);
    setRows(f.parsed.rows);
    // Convert rows to records array for easy D3 use
    const records = f.parsed.rows.map(row => {
      const rec: Record<string, string | number> = {};
      f.parsed!.headers.forEach((h, i) => { rec[h] = row[i]; });
      return rec;
    });
    onDatasetChange?.({ name: f.name, headers: f.parsed.headers, rows: f.parsed.rows, records });
  }
};
```

Also call `onDatasetChange(null)` in `removeFile` if the selected file is removed.

### Dashboard Changes (`src/components/studio/Dashboard.tsx`)

Accept the `sharedDataset` prop:
```typescript
interface DashboardViewProps {
  sharedDataset?: SharedDataset | null;
}
```

Inject the dataset into the D3 iframe's `buildIframeSrc` function as a serialized JS variable:
```typescript
function buildIframeSrc(code: string, isDark: boolean, dataset?: SharedDataset | null): string {
  const dataVar = dataset
    ? `const data = ${JSON.stringify(dataset.records)};
       const dataHeaders = ${JSON.stringify(dataset.headers)};
       const dataName = "${dataset.name}";`
    : `// No dataset loaded — use Data Hub to load a CSV/JSON file
       // then it will be available here as: data, dataHeaders, dataName
       const data = [];
       const dataHeaders = [];
       const dataName = "";`;
  ...
  // Inside the sandbox script, inject dataVar before the user code
}
```

The iframe's `<script>` block becomes:
```javascript
const svg = document.getElementById('chart');
const width = window.innerWidth;
const height = window.innerHeight;
// Data Hub dataset (if loaded):
const data = [...]; // injected
const dataHeaders = [...]; // injected
const dataName = "..."; // injected
try {
  ${code}
} catch(e) { ... }
```

**Important:** The default D3 template code declares `const data = [...]` which will now conflict with the injected `data` variable. We rename the injection variable to `hubData` to avoid shadowing and update the comment in the editor header explaining how to use it:

```typescript
// Inject as hubData, dataHeaders, dataName:
const dataVar = dataset
  ? `const hubData = ${JSON.stringify(dataset.records)};
     const dataHeaders = ${JSON.stringify(dataset.headers)};
     const dataName = "${dataset.name}";`
  : `const hubData = []; const dataHeaders = []; const dataName = "";`;
```

Add a **Data Hub badge** in the Code mode editor header showing whether a dataset is loaded:
```tsx
{sharedDataset ? (
  <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full flex items-center gap-1">
    <Database className="h-2.5 w-2.5" /> {sharedDataset.name} ({sharedDataset.records.length} rows)
  </span>
) : (
  <span className="text-[10px] text-muted-foreground/50">No dataset — load in Data Hub</span>
)}
```

**Files:** `src/pages/Studio.tsx`, `src/components/studio/DataHub.tsx`, `src/components/studio/Dashboard.tsx`

---

## Feature 2: D3 Visualization Templates Dropdown

### Templates to Add

| Template | D3 Technique |
|---|---|
| Bar Chart | `d3.scaleBand` + `rect` (current default — keep) |
| Line Chart | `d3.scaleLinear` + `d3.line` path |
| Pie / Donut Chart | `d3.pie` + `d3.arc` |
| Scatter Plot | `d3.scaleLinear` + `circle` |
| Force-Directed Graph | `d3.forceSimulation` |
| Area Chart | `d3.area` path |

### Implementation

Add a `D3_TEMPLATES` map in `Dashboard.tsx`:

```typescript
const D3_TEMPLATES: Record<string, { label: string; code: string }> = {
  bar: { label: "Bar Chart", code: DEFAULT_D3_CODE },
  line: { label: "Line Chart", code: LINE_CHART_CODE },
  pie: { label: "Pie / Donut", code: PIE_CHART_CODE },
  scatter: { label: "Scatter Plot", code: SCATTER_CODE },
  area: { label: "Area Chart", code: AREA_CHART_CODE },
  force: { label: "Force Graph", code: FORCE_GRAPH_CODE },
};
```

Each template is a full, runnable D3.js snippet. Examples:

**Line Chart (`LINE_CHART_CODE`):**
```javascript
// Line Chart
// hubData / data variables available if loaded from Data Hub
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const dataset = hubData.length > 0 ? hubData : [
  { x: 0, y: 10 }, { x: 1, y: 40 }, { x: 2, y: 25 },
  { x: 3, y: 60 }, { x: 4, y: 45 }, { x: 5, y: 80 }
];
// ... full line chart implementation
```

**Pie/Donut (`PIE_CHART_CODE`):**
```javascript
// Pie / Donut Chart — uses hubData if available
const dataset = hubData.length > 0
  ? hubData.slice(0, 8).map((d, i) => ({ label: Object.values(d)[0], value: +Object.values(d)[1] || i+1 }))
  : [{ label: 'A', value: 30 }, { label: 'B', value: 50 }, ...];
const pie = d3.pie().value(d => d.value);
const arc = d3.arc().innerRadius(Math.min(w,h)/4).outerRadius(Math.min(w,h)/2.2);
// ... full donut implementation
```

**Scatter Plot (`SCATTER_CODE`):**
```javascript
// Scatter Plot
const dataset = hubData.length > 0
  ? hubData.map(d => ({ x: +Object.values(d)[0] || 0, y: +Object.values(d)[1] || 0 }))
  : Array.from({length: 60}, () => ({ x: Math.random()*100, y: Math.random()*100 }));
// ... full scatter implementation with tooltips
```

**Force Graph (`FORCE_GRAPH_CODE`):**
```javascript
// Force-Directed Graph
const graphNodes = [{ id: 'A' }, { id: 'B' }, ...];
const links = [{ source: 'A', target: 'B' }, ...];
const sim = d3.forceSimulation(graphNodes)
  .force('link', d3.forceLink(links).id(d => d.id).distance(60))
  .force('charge', d3.forceManyBody().strength(-200))
  .force('center', d3.forceCenter(width/2, height/2));
// ... full force graph with drag
```

### Dropdown UI

In the Code mode editor header, replace the bare "Reset" button with a template selector + reset button:

```tsx
<div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center justify-between">
  <div className="flex items-center gap-2">
    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">d3.js</span>
    {/* Template selector */}
    <select
      value={selectedTemplate}
      onChange={(e) => {
        setSelectedTemplate(e.target.value);
        setD3Code(D3_TEMPLATES[e.target.value].code);
      }}
      className="text-[10px] bg-transparent border border-studio-border rounded px-1.5 py-0.5 text-muted-foreground cursor-pointer hover:border-primary/50"
    >
      {Object.entries(D3_TEMPLATES).map(([key, { label }]) => (
        <option key={key} value={key}>{label}</option>
      ))}
    </select>
  </div>
  <div className="flex items-center gap-2">
    {/* Dataset badge */}
    {sharedDataset ? (
      <span className="text-[10px] bg-emerald-500/10 text-emerald-400 px-2 py-0.5 rounded flex items-center gap-1">
        ⬡ {sharedDataset.name} · {sharedDataset.records.length} rows
      </span>
    ) : (
      <span className="text-[10px] text-muted-foreground/40">no dataset</span>
    )}
    <button onClick={() => setD3Code(D3_TEMPLATES[selectedTemplate].code)} title="Reset template">
      <RefreshCw className="h-2.5 w-2.5" />
    </button>
  </div>
</div>
```

**File:** `src/components/studio/Dashboard.tsx`
- Add `selectedTemplate` state (default `"bar"`)
- Add all template code constants above `DashboardView`
- Add `D3_TEMPLATES` map
- Update editor header with template dropdown + dataset badge
- Update `buildIframeSrc` to inject `hubData`/`dataHeaders`/`dataName`

---

## Minimap Drag — Current State Assessment

After reading `BuilderCanvas.tsx` lines 58-172, the minimap drag is **already implemented correctly**:

- `isDraggingVP` ref tracks drag state (line 82)
- `dragStartClient` ref captures starting mouse position (line 83)
- `dragStartPan` ref captures initial pan (line 84)
- `handleVPMouseDown` on the viewport rect stops propagation and sets refs (lines 99-104)
- `handleSvgMouseMove` applies delta correctly: `pan - (dx / scaleX) * zoom` (lines 106-115)
- `handleSvgMouseUp` and `handleSvgMouseLeave` clear the drag flag (line 117)

**Potential issue with the drag UX:** The `cursor` style on the viewport rect reads `isDraggingVP.current` — but since `.current` doesn't trigger re-renders, the cursor style won't change during the drag. This is cosmetic only. The drag itself works because `handleSvgMouseMove` on the SVG parent fires correctly.

**One real bug:** The `handleSvgClick` handler checks `if (isDraggingVP.current) return;` — but since `isDraggingVP` is set to `false` in `handleSvgMouseUp` before the click event fires, after a drag the click handler may still fire and teleport the view. This needs to be fixed with a `hasDragged` ref that tracks whether a meaningful drag occurred (mouse moved more than ~3px during the mousedown) and suppresses the click-to-center.

**Fix:**
```typescript
const hasDragged = useRef(false);

const handleVPMouseDown = (e: React.MouseEvent<SVGRectElement>) => {
  e.stopPropagation();
  isDraggingVP.current = true;
  hasDragged.current = false; // reset
  dragStartClient.current = { x: e.clientX, y: e.clientY };
  dragStartPan.current = { x: pan.x, y: pan.y };
};

const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
  if (!isDraggingVP.current) return;
  const dx = e.clientX - dragStartClient.current.x;
  const dy = e.clientY - dragStartClient.current.y;
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) hasDragged.current = true; // mark as real drag
  setPan({
    x: dragStartPan.current.x - (dx / scaleX) * zoom,
    y: dragStartPan.current.y - (dy / scaleY) * zoom,
  });
};

const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
  if (hasDragged.current) { hasDragged.current = false; return; } // suppress post-drag click
  // ... click-to-center logic
};
```

**File:** `src/components/studio/builder/BuilderCanvas.tsx` — update `BuilderMinimap` (lines 82-97)

---

## Summary of Files to Modify

| File | Changes |
|---|---|
| `src/pages/Studio.tsx` | Add `sharedDataset` state; pass `onDatasetChange` to `DataHubView`; pass `sharedDataset` to `DashboardView` |
| `src/components/studio/DataHub.tsx` | Accept `onDatasetChange` prop; call it in `selectFile` and `removeFile` |
| `src/components/studio/Dashboard.tsx` | Accept `sharedDataset` prop; inject `hubData` into iframe via `buildIframeSrc`; add `D3_TEMPLATES` map with 6 templates; add template dropdown + dataset badge in editor header; add `selectedTemplate` state |
| `src/components/studio/builder/BuilderCanvas.tsx` | Fix minimap drag click-suppression bug with `hasDragged` ref |

## Files to Create

None.

## Implementation Order

1. `BuilderCanvas.tsx` — fix minimap drag (1 targeted change, unblocks UX testing)
2. `Studio.tsx` — lift `sharedDataset` state
3. `DataHub.tsx` — emit dataset on file select
4. `Dashboard.tsx` — consume dataset + add templates + inject `hubData` into iframe

## Technical Notes

- **`hubData` not `data`:** The default D3 templates define their own `const data = [...]` inside the user code. If we injected as `data`, it would either conflict or prevent users from defining their own `data`. Using `hubData` as the injected name is non-conflicting and descriptive. All templates will show comments explaining `// Use hubData to access your Data Hub dataset`.
- **JSON serialization limit:** `JSON.stringify(dataset.records)` for large CSVs (200+ rows) can produce large `srcdoc` strings. Since DataHub caps parsing at 200 rows (line 30: `lines.slice(1, 201)`), the max size is bounded. Even 200 rows × 20 columns of numbers is ~50KB — fine for `srcdoc`.
- **Template code constants:** Each template is a complete, standalone code string defined as a `const` above the component. They include comments pointing to `hubData` so users know how to switch their templates to use real data.
- **`select` dropdown styling:** We use a native `<select>` element styled with Tailwind to match the dark theme. This avoids needing a Radix Select for this small UI element and keeps the header compact.
