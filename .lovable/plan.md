
# Plan: 5 Improvements — Training Chart Lines, Minimap Drag, TF.js Fix, Terminal/Output Split, D3 Dashboard

## Issue 1: `ReferenceError: Cannot access 'tf' before initialization`

**Root Cause (critical bug):** In `public/tfjs-worker.js` line 159, the regex transforms:
```js
const tf = require('@tensorflow/tfjs');
// becomes:
const tf = tf;  ← TDZ error! Can't reference 'tf' before it's initialized
```
The regex `.replace(/require\(['"]@tensorflow\/tfjs['"]\)/g, "tf")` replaces just the `require(...)` call, leaving `const tf = tf` which is a JavaScript Temporal Dead Zone error.

**Fix:** Change the replacement to also strip the full `const/let/var X = require('@tensorflow/tfjs')` assignment, since `tf` is already a global in the worker. Add a new regex **before** the existing one:

```js
// NEW line to add first:
.replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"]@tensorflow\/tfjs['"]\)\s*;?/g, "// tf is available globally as $1 alias\nconst $1 = (typeof tf !== 'undefined') ? tf : undefined;")
// Then keep the existing:
.replace(/require\(['"]@tensorflow\/tfjs['"]\)/g, "tf")
```

Wait — the cleanest fix is to detect `const X = require('@tensorflow/tfjs')` and replace the whole statement with `const X = tf;`:

```js
.replace(/(?:const|let|var)\s+(\w+)\s*=\s*require\(['"](?:@tensorflow\/tfjs|@tensorflow\/tfjs-core)['"]\)\s*;?/gm, "const $1 = tf;")
```

This must be added **before** the existing require replacement line so it runs first on the full statement pattern. The existing `.replace(/require\(['"]\@tensorflow\/tfjs['"]\)/g, "tf")` can stay as a fallback for bare `require()` calls not in assignment context.

**File:** `public/tfjs-worker.js` — add the new regex on line ~149 (before the existing ones).

---

## Issue 2: Training Chart — Add Validation Loss + Val Accuracy Lines with Toggles

**Current state:** `TrainingChart` (in `CodeEditor.tsx` lines 600-641) shows only `loss` and `accuracy`. The default `train.js` already logs `val_loss` and `val_acc`.

**Data model change:** Expand `EpochDataPoint` interface (line 591):
```typescript
interface EpochDataPoint {
  epoch: number;
  loss: number;
  accuracy: number;
  valLoss?: number;
  valAccuracy?: number;
}
```

**Parser change** in `runTFJSCode` `onOutput` (line 1133). Current regex only captures 3 groups. Extend it:
```typescript
// Before:
const epochMatch = text.match(/Epoch\s+(\d+)\/\d+.*?loss:\s*([\d.]+).*?acc(?:uracy)?:\s*([\d.]+)/i);

// After:
const epochMatch = text.match(/Epoch\s+(\d+)\/\d+/i);
const lossMatch = text.match(/\bloss:\s*([\d.]+)/i);
const accMatch = text.match(/\bacc(?:uracy)?:\s*([\d.]+)/i);
const valLossMatch = text.match(/val_loss:\s*([\d.]+)/i);
const valAccMatch = text.match(/val_acc(?:uracy)?:\s*([\d.]+)/i);
if (epochMatch && lossMatch) {
  const point: EpochDataPoint = {
    epoch: parseInt(epochMatch[1]),
    loss: parseFloat(lossMatch[1]),
    accuracy: accMatch ? parseFloat(accMatch[1]) : 0,
    valLoss: valLossMatch ? parseFloat(valLossMatch[1]) : undefined,
    valAccuracy: valAccMatch ? parseFloat(valAccMatch[1]) : undefined,
  };
  ...
}
```

**TrainingChart component changes:**
- Add `lineToggles` state: `{ loss: true, accuracy: true, valLoss: true, valAccuracy: true }`
- Add toggle buttons in the header next to each legend item (click to show/hide that line)
- Add two new `<Line>` entries for val_loss (dashed red) and val_acc (dashed green):
  ```tsx
  {lineToggles.valLoss && (
    <Line yAxisId="loss" type="monotone" dataKey="valLoss" stroke="#f87171"
      strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
  )}
  {lineToggles.valAccuracy && (
    <Line yAxisId="acc" type="monotone" dataKey="valAccuracy" stroke="#4ade80"
      strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
  )}
  ```
- Legend entries become clickable toggle buttons with opacity 0.4 when disabled

**File:** `src/components/studio/CodeEditor.tsx`
- Line 591: expand `EpochDataPoint` interface
- Lines 600-641: update `TrainingChart` component (add `lineToggles` state, add val lines, add toggle buttons)
- Lines 1133-1141: update epoch parsing regex in `runTFJSCode`

---

## Issue 3: Minimap Drag Support (Drag Viewport Rectangle)

**Current state:** `BuilderMinimap` in `BuilderCanvas.tsx` (lines 58-139) only has a click handler (`handleClick` on the SVG element) that centers the canvas on the clicked point. No drag support.

**Design:** When the user mousedowns on the viewport indicator rectangle (the blue rect), they should be able to drag it around the minimap to pan the canvas. Dragging anywhere else on the minimap still does click-to-center.

**Implementation:**

Add `isDraggingVP` and `dragOffset` refs to `BuilderMinimap`:
```typescript
const isDraggingVP = useRef(false);
const dragStartWorld = useRef({ x: 0, y: 0 });
const dragStartPan = useRef({ x: 0, y: 0 });
```

On the viewport `<rect>`:
```tsx
<rect
  x={vpX} y={vpY} width={vpW} height={vpH}
  fill="hsl(var(--primary))" fillOpacity="0.07"
  stroke="hsl(var(--primary))" strokeWidth="1.5" strokeOpacity="0.8"
  rx="1"
  style={{ cursor: "grab" }}
  onMouseDown={(e) => {
    e.stopPropagation(); // prevent SVG's onClick
    isDraggingVP.current = true;
    dragStartWorld.current = { x: e.clientX, y: e.clientY };
    dragStartPan.current = { x: pan.x, y: pan.y };
  }}
/>
```

On the SVG element, add `onMouseMove` and `onMouseUp`:
```tsx
onMouseMove={(e) => {
  if (!isDraggingVP.current) return;
  const dx = e.clientX - dragStartWorld.current.x;
  const dy = e.clientY - dragStartWorld.current.y;
  // dx in minimap pixels → world pixels = dx / scaleX → canvas pan delta = -worldDelta * zoom
  const newPanX = dragStartPan.current.x - (dx / scaleX) * zoom;
  const newPanY = dragStartPan.current.y - (dy / scaleY) * zoom;
  setPan({ x: newPanX, y: newPanY });
}}
onMouseUp={() => { isDraggingVP.current = false; }}
onMouseLeave={() => { isDraggingVP.current = false; }}
```

Change the `onClick` handler on the SVG to `onMouseDown` (not onClick) so the click-to-center only fires when NOT dragging the viewport rect:
```tsx
onMouseDown={(e) => {
  if (isDraggingVP.current) return;
  // ... existing click-to-center logic, but now on mousedown for better feel
}}
// Replace onClick with onMouseUp that checks if a drag happened
```

Actually cleanest approach: keep `onClick` for click-to-center but add `e.stopPropagation()` in the viewport rect's `onMouseDown` so click events on the viewport rect don't propagate to the SVG's `onClick`.

**File:** `src/components/studio/builder/BuilderCanvas.tsx` — update `BuilderMinimap` function (lines 58-139)

---

## Issue 4: Separate Terminal (Interactive) from Output (Read-only)

**Current state:** The terminal tabs at line 1917 are `["Terminal", "npm", "Output", "Problems", "GitLens"]`. All text output from running `node src/train.js` goes into `terminalLines` (shown in "Terminal" tab). The "Output" tab just shows a static placeholder string.

**Desired behavior:**
- **Output tab**: Shows stdout/stderr from running scripts (what `terminalLines` currently shows minus the `$ command` lines and prompts)
- **Terminal tab**: Interactive command-line (where the user types commands) — this is actually what the current "Terminal" tab already does, it's just that the output is mixed in with the prompts

**Approach:** Rather than a full split, the cleanest UX (minimal complexity) is:

1. **Keep Terminal tab** exactly as-is (interactive with command input + history of all lines including output)
2. **Change Output tab** to show a separate `outputLines` state — pure stdout/stderr output without the `$ command` prompts and `$ _` cursor lines, populated whenever a script runs

Add new state: `const [outputLines, setOutputLines] = useState<string[]>(["No output yet. Run a file (▶) to see output here."]);`

In `runTFJSCode`'s `onOutput` callback, also push to `outputLines`:
```typescript
onOutput: (text, _level) => {
  // existing terminalLines update ...
  setOutputLines(prev => [...prev, text]); // pure output, no prompts
},
onDone: () => {
  setOutputLines(prev => [...prev, "─── Run complete ───"]);
  // ...existing
}
```

Similarly in `runJavaScript`, push outputs to `outputLines`.

In `renderTerminal`, the "Output" tab renders:
```tsx
activeTermTab === "Output" ? (
  <ScrollArea className="flex-1 p-3">
    <pre className="font-mono text-xs leading-5 whitespace-pre-wrap">
      {outputLines.map((line, i) => (
        <div key={i} className={getTermLineClass(line)}>{renderTermLine(line) || "\u00A0"}</div>
      ))}
    </pre>
  </ScrollArea>
) : (/* current terminal content */)
```

Add a "Clear Output" button in the Output tab header.

Also fix the npm tab: add a message explaining that npm installs are simulated and packages load from CDN at runtime. This sets correct expectations.

**File:** `src/components/studio/CodeEditor.tsx`
- Add `outputLines` state (~line 706)
- Add `setOutputLines` calls in `runTFJSCode` and `runJavaScript`
- Update `renderTerminal` Output tab section (~line 1939-1963)

---

## Issue 5: D3 Code Editor in the Dashboard

**Design:** Add a "Code" mode toggle to the Dashboard. When toggled, the Marks panel area (right sidebar) is replaced by a Monaco editor where users write D3.js visualization code. The `ChartArea` is replaced by an `<svg>` element rendered by the D3 code. A "Run" button executes the code and renders the D3 output in the chart area.

**Why D3 in a browser iframe:** D3 manipulates the DOM directly — it can't work inside a `new Function()` sandbox the same way. The cleanest approach:
- Render a sandboxed `<iframe>` with `srcdoc` containing an HTML page that loads D3 from CDN and runs the user's code
- The iframe has a fixed `width` and `height` matching the chart area
- The user's D3 code targets `d3.select('#chart')` and the iframe's body contains `<svg id="chart" width="100%" height="100%">`

**UI layout in "Code" mode:**
```
┌─────────────────────────────────────────────┬──────────────────┐
│  [Drag-Drop Mode] [Code Mode ●]             │  Run ▶           │
├────────────────────────┬────────────────────┤                  │
│  Monaco Editor         │  D3 Canvas (iframe)│                  │
│  (write D3 code here)  │  <svg output>      │                  │
│                        │                    │                  │
└────────────────────────┴────────────────────┘
```

**Actually simpler layout** — keep the existing shelf/marks layout but replace the chart area with the split Monaco+iframe view:

```
┌── Columns shelf ────────────────────────────────────────────┐
├── Rows shelf ───────────────────────────────────────────────┤
├── Chart Title bar  [Drag] [Code ●]                          ┤
├── Left: Monaco (D3 code)  │  Right: iframe D3 render ───────┤
└─────────────────────────────────────────────────────────────┘
```

**Implementation:**

In `Dashboard.tsx`:
1. Add `dashMode: "visual" | "code"` state (default `"visual"`)
2. Add `d3Code` state with a default D3 starter:
```typescript
const DEFAULT_D3_CODE = `// D3.js Visualization
// Available: d3, svg (your canvas element)
// Width/height available as: width, height

const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const g = d3.select(svg)
  .append('g')
  .attr('transform', \`translate(\${margin.left},\${margin.top})\`);

// Sample dataset
const data = [
  { label: 'A', value: 30 },
  { label: 'B', value: 80 },
  { label: 'C', value: 45 },
  { label: 'D', value: 60 },
  { label: 'E', value: 20 },
  { label: 'F', value: 90 },
  { label: 'G', value: 55 },
];

const x = d3.scaleBand().domain(data.map(d => d.label)).range([0, w]).padding(0.3);
const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value)]).nice().range([h, 0]);

g.append('g').attr('transform', \`translate(0,\${h})\`).call(d3.axisBottom(x));
g.append('g').call(d3.axisLeft(y));

g.selectAll('.bar')
  .data(data)
  .join('rect')
  .attr('class', 'bar')
  .attr('x', d => x(d.label))
  .attr('y', d => y(d.value))
  .attr('width', x.bandwidth())
  .attr('height', d => h - y(d.value))
  .attr('fill', '#6366f1')
  .attr('rx', 4);
`;
```

3. Add `d3Output` state and `runD3Code` function that builds an iframe `srcdoc`:
```typescript
const buildIframeSrc = (code: string, width: number, height: number) => `
<!DOCTYPE html>
<html>
<head>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { background: transparent; overflow: hidden; }
    svg { display: block; }
    text { font-family: system-ui, sans-serif; font-size: 11px; fill: #94a3b8; }
    .domain, .tick line { stroke: #334155; }
  </style>
</head>
<body>
  <svg id="chart" width="${width}" height="${height}"></svg>
  <script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>
  <script>
    const svg = document.getElementById('chart');
    const width = ${width};
    const height = ${height};
    try {
      ${code}
    } catch(e) {
      d3.select('body').append('div').style('color','#f87171').style('padding','16px').style('font-family','monospace').style('font-size','12px').text('Error: ' + e.message);
    }
  </script>
</body>
</html>
`;
```

4. In the chart area, when `dashMode === "code"`, render:
   - Left half: Monaco editor (`<Editor>` from `@monaco-editor/react`) with the D3 code
   - Right half: `<iframe>` with `srcDoc={iframeSrc}` + a "Run ▶" button that rebuilds `iframeSrc`
   - The iframe rerenders only when user clicks "Run" (not live, to avoid thrashing D3)

5. Add mode toggle buttons in the Chart Title bar area.

**File:** `src/components/studio/Dashboard.tsx` — add `dashMode`, `d3Code`, `iframeSrc` state; add mode toggle; conditionally render the code+preview split view.

---

## Summary of Files to Modify

| File | Changes |
|---|---|
| `public/tfjs-worker.js` | Fix `const tf = require(...)` → `const tf = tf` TDZ bug |
| `src/components/studio/CodeEditor.tsx` | Expand `EpochDataPoint`; update `TrainingChart` with val lines + toggles; update epoch regex; add `outputLines` state; wire Output tab |
| `src/components/studio/builder/BuilderCanvas.tsx` | Add minimap drag support for viewport rectangle |
| `src/components/studio/Dashboard.tsx` | Add "Code" mode with Monaco + D3 iframe sandbox |

## Files to Create

None — all changes to existing files.

## Implementation Order

1. `public/tfjs-worker.js` — fix TF.js TDZ bug (unblocks training)
2. `src/components/studio/CodeEditor.tsx` — val loss/acc lines + toggles in chart; separate Output tab
3. `src/components/studio/builder/BuilderCanvas.tsx` — minimap drag
4. `src/components/studio/Dashboard.tsx` — D3 code mode
