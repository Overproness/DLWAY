
# Plan: Live Training Chart, Canvas Minimap, and Feature Testing

## What the Tests Revealed

After reading the full codebase, I can confirm:

1. **State Persistence** — Already correctly implemented in `Studio.tsx` (lines 338–365). All views use `display: activeView === "..." ? "flex" : "none"` so components stay mounted. This is working correctly; no fix needed.

2. **Model Builder** — The JSON export/import, code generation, and connection logic all exist and appear correct. The main remaining pain points are:
   - Connecting nodes is still fiddly because when you start dragging from an output port, the `mouseup` on `window` in the `useEffect` (line 317–321) fires and cancels `pendingConnection` before the canvas-level snap fires. We need to fix this race condition.
   - The minimap is completely absent.

3. **Live Training Chart** — Not yet built at all. The `runTFJSCode` function at line 1059 streams every line into `terminalLines` as a string. We need to parse those strings for epoch data and render a Recharts chart inline in the terminal.

---

## Feature 1: Live Training Progress Chart in Terminal

### Where the data flows
When TF.js trains a model, the `onOutput` callback in `runTFJSCode` receives text lines like:
```
Epoch 1/5 — loss: 2.3026 — accuracy: 0.11%
Epoch 2/5 — loss: 2.1142 — accuracy: 23.45%
...
```
These come from the `onEpochEnd` callback in user training code.

### Implementation

**New state in `CodeEditorView`:**
```typescript
interface EpochDataPoint { epoch: number; loss: number; accuracy: number; }
const [trainingData, setTrainingData] = useState<EpochDataPoint[]>([]);
const [showTrainingChart, setShowTrainingChart] = useState(false);
```

**Parse epoch lines in `runTFJSCode`'s `onOutput`:**
```typescript
onOutput: (text, _level) => {
  // Parse: "Epoch 3/10 — loss: 1.2345 — accuracy: 67.89%"
  const epochMatch = text.match(/Epoch\s+(\d+)\/\d+.*?loss:\s*([\d.]+).*?acc(?:uracy)?:\s*([\d.]+)/i);
  if (epochMatch) {
    const point = {
      epoch: parseInt(epochMatch[1]),
      loss: parseFloat(epochMatch[2]),
      accuracy: parseFloat(epochMatch[3]),
    };
    setTrainingData(prev => [...prev, point]);
    setShowTrainingChart(true);
  }
  // ...rest of terminal line appending
}
```

Reset training data when a new run starts:
```typescript
// At the top of runTFJSCode:
setTrainingData([]);
setShowTrainingChart(false);
```

**New `TrainingChart` component** (defined inside or alongside `CodeEditor.tsx`):
- Uses Recharts `ResponsiveContainer`, `LineChart`, dual Y-axes
- Left Y-axis: Loss (red line)
- Right Y-axis: Accuracy (green line)
- X-axis: Epoch number
- Animated with `isAnimationActive`
- Shown inline in the terminal area, between the scroll area and the input bar, when `showTrainingChart && trainingData.length > 0`
- Has a close/collapse button (×) to dismiss it

**Layout in terminal:**
```
┌── Terminal ──────────────────────────────────────────┐
│ $ node src/train.js                                  │
│ ✓ WebGPU backend initialized                         │
│ Epoch 1/5 — loss: 2.302 — accuracy: 10.43%          │
│ Epoch 2/5 — loss: 1.981 — accuracy: 24.12%          │
├── Live Training Chart (collapses/dismissible) ───────┤
│  [Loss ──]  [Acc --]                                 │
│  2.5 ┤╲                                              │
│  1.5 ┤  ╲  acc rising                                │
│  0.5 ┤    ─────                                      │
│       1    2    3    4    5  (epoch)                  │
└──────────────────────────────────────────────────────┘
│ $ _  (terminal input)                                │
```

**File:** `src/components/studio/CodeEditor.tsx`
- Add `trainingData`, `showTrainingChart` state (lines after line 654)
- Add `TrainingChart` component (before `CodeEditorView` function or as a named function inside it)
- Modify `runTFJSCode` `onOutput` to parse and set training data (line ~1075)
- Render chart in `renderTerminal()` between `ScrollArea` and input bar (around line 1880)

---

## Feature 2: Model Builder Minimap Overlay

### Design
A minimap is a small thumbnail of the entire canvas, fixed to the bottom-right corner of the canvas area. It shows all nodes as tiny colored rectangles, connections as lines, and a viewport rectangle showing the current visible area.

**Size:** 200×140px panel, semi-transparent background, rounded corners, subtle border.

**Elements:**
- Background: `bg-studio-panel/90 border border-studio-border`
- Node rectangles: colored blocks (using def.color class → extract to a plain hex or use primary hue)
- Connection lines: thin SVG lines
- Viewport indicator: white/primary semi-transparent rectangle showing what's visible
- Click to navigate: clicking a position on the minimap centers the canvas view there

### Implementation — new `BuilderMinimap` component

**Where it goes:** Inside `BuilderCanvas.tsx`, rendered as an `absolute bottom-4 right-4` overlay on the canvas div.

**Props it needs:**
```typescript
interface MinimapProps {
  nodes: BuilderNodeData[];
  connections: Connection[];
  pan: { x: number; y: number };
  zoom: number;
  canvasSize: { w: number; h: number };
  onNavigate: (dx: number, dy: number) => void;
}
```

**Computing the minimap scale:**
1. Find the bounding box of all nodes: minX, maxX, minY, maxY (plus 80px padding)
2. Map node positions into a 200×140 minimap coordinate space
3. Compute where the current viewport rectangle sits in that coordinate space

```typescript
// In BuilderMinimap:
const MINI_W = 200, MINI_H = 140;

// Compute bounding box of all nodes
const padding = 80;
const minX = Math.min(...nodes.map(n => n.x)) - padding;
const maxX = Math.max(...nodes.map(n => n.x + 180)) + padding;
const minY = Math.min(...nodes.map(n => n.y)) - padding;
const maxY = Math.max(...nodes.map(n => n.y + 64)) + padding;
const worldW = maxX - minX || 800;
const worldH = maxY - minY || 600;

const scaleX = MINI_W / worldW;
const scaleY = MINI_H / worldH;

// Project node position
const miniX = (node.x - minX) * scaleX;
const miniY = (node.y - minY) * scaleY;
const miniNodeW = Math.max(180 * scaleX, 4);
const miniNodeH = Math.max(64 * scaleY, 3);
```

**Viewport rectangle** (what portion of the world is visible):
```typescript
// The canvas shows world coordinates from:
// worldVisibleMinX = -pan.x / zoom
// worldVisibleMinY = -pan.y / zoom
// worldVisibleW = canvasSize.w / zoom
// worldVisibleH = canvasSize.h / zoom
const vpX = (-pan.x / zoom - minX) * scaleX;
const vpY = (-pan.y / zoom - minY) * scaleY;
const vpW = (canvasSize.w / zoom) * scaleX;
const vpH = (canvasSize.h / zoom) * scaleY;
```

**Click to navigate:**
```typescript
const handleMinimapClick = (e: React.MouseEvent<SVGSVGElement>) => {
  const rect = e.currentTarget.getBoundingClientRect();
  const mx = e.clientX - rect.left; // minimap coords
  const my = e.clientY - rect.top;
  // Convert to world coords
  const worldX = mx / scaleX + minX;
  const worldY = my / scaleY + minY;
  // Set pan so this world point is centered on canvas
  const newPanX = canvasSize.w / 2 - worldX * zoom;
  const newPanY = canvasSize.h / 2 - worldY * zoom;
  setPan({ x: newPanX, y: newPanY });
};
```

**Minimap toggle button:** A small map icon in the canvas toolbar to show/hide the minimap.

**Minimap visibility state:**
```typescript
const [showMinimap, setShowMinimap] = useState(true);
```

**Canvas size tracking:** Use a `ResizeObserver` on `canvasRef` to keep `canvasSize` state updated.

**File:** `src/components/studio/builder/BuilderCanvas.tsx`
- Add `showMinimap`, `canvasSize` state
- Add minimap toggle button to toolbar (Map icon from lucide-react)
- Add `BuilderMinimap` as an inline function component or a new file
- Pass `canvasRef` size via ResizeObserver
- Render `<BuilderMinimap />` as absolute overlay in canvas div

### Fix the Connection Drag Race Condition

The `useEffect` at line 317–321 adds a global `window.mouseup` handler that calls `setPendingConnection(null)`. This fires before `handleCanvasMouseUp` gets a chance to do the snap-to-port. We need to remove this effect — the canvas `onMouseUp` and the individual port `onMouseUp` handlers already cover all cases. The global handler was added "just in case" but it's causing the bug.

**Fix:** Remove the `useEffect` that adds `window.addEventListener("mouseup", handleUp)` and instead rely on the canvas `onMouseUp` + port `onPortMouseUp` properly.

Actually looking more carefully — the `handlePortMouseUp` already handles connection on port, and `handleCanvasMouseUp` handles the snap-to-nearest. The global window handler just cleans up if the user releases the mouse outside the canvas entirely (e.g. over a browser tab). We can make it smarter: instead of always canceling, only cancel if mouse is released truly outside the canvas bounds.

**Better fix:** Keep the global handler but check if the mouse is inside the canvas bounds:
```typescript
useEffect(() => {
  const handleUp = (e: MouseEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) {
      setPendingConnection(null);
    }
  };
  window.addEventListener("mouseup", handleUp);
  return () => window.removeEventListener("mouseup", handleUp);
}, []);
```

This way, releasing inside the canvas goes through `handleCanvasMouseUp` (with snap), and releasing truly outside the browser window cancels the drag cleanly.

---

## Files to Modify

| File | Changes |
|---|---|
| `src/components/studio/CodeEditor.tsx` | Add `trainingData`/`showTrainingChart` state; add `TrainingChart` component; modify `runTFJSCode` onOutput to parse epoch data; add chart to `renderTerminal()` |
| `src/components/studio/builder/BuilderCanvas.tsx` | Add `showMinimap`/`canvasSize` state; fix global mouseup handler; add minimap toggle to toolbar; add `BuilderMinimap` component; wire canvas size via ResizeObserver; render minimap overlay |

## Implementation Order

1. Fix connection drag race condition in `BuilderCanvas.tsx` (small targeted fix)
2. Add minimap in `BuilderCanvas.tsx`
3. Add live training chart in `CodeEditor.tsx`

## Technical Notes

- **Minimap with CSS color classes:** Node `def.color` is a Tailwind class string like `"bg-blue-500/20 border-blue-500/50"`. We can't use CSS class names to get actual colors in SVG. Instead we'll use a fixed color palette keyed by node category (e.g., all conv nodes → blue, all activation nodes → green, etc.) with hardcoded hex values for the minimap rects.
- **Training chart pattern match:** The default `train.js` logs `Epoch N/M — loss: X — accuracy: Y%`. The regex `Epoch\s+(\d+).*?loss:\s*([\d.]+).*?acc(?:uracy)?:\s*([\d.]+)` matches this. For TF.js which logs `acc` not `accuracy`, both patterns are handled.
- **Chart height:** The training chart panel is `h-48` (192px), shown only when `showTrainingChart && trainingData.length >= 1`. It animates in smoothly.
- **Recharts is already installed** (version 2.15.4) — no new dependencies needed.
- **State persistence is confirmed working** — the CSS display:none approach in Studio.tsx is correct and already implemented. Switching between Code Editor and Model Builder preserves state.
