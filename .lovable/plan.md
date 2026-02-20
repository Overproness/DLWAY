
# Plan: State Persistence, N8N Model Builder Overhaul, and Python REPL Color Improvements

## What We're Solving

### 1. State Loss on Tab Switching (All Studio Views)
**Root cause:** `Studio.tsx` uses `renderView()` which conditionally renders components. When you switch tabs (e.g. model → code → model), React unmounts and remounts the components, destroying all local state in `CodeEditorView`, `BuilderCanvas`, `DataHubView`, `DashboardView`, and `DeploymentView`.

**Fix: Render all views simultaneously, toggle visibility with CSS**
Instead of:
```tsx
// Destroys state on every switch
case "model": return <ModelBuilderView />
```
We do:
```tsx
// All views always rendered, hidden via CSS
<div style={{ display: activeView === "model" ? "flex" : "none" }}>
  <ModelBuilderView />
</div>
```
This is the same pattern VS Code itself uses. All component state survives tab switches because nothing is ever unmounted.

**File:** `src/pages/Studio.tsx` — replace `renderView()` switch with always-rendered divs using `display: none` for inactive views.

---

### 2. Model Builder — N8N Style Improvements

#### 2a. JSON Export/Import (Copy & Paste Model)
Add a JSON import/export system to `BuilderCanvas.tsx`:

**Export button** → serializes `{ nodes, connections }` to JSON → copies to clipboard + shows modal with copy button:
```json
{
  "version": "1.0",
  "nodes": [
    { "id": "node_1001", "type": "input", "x": 300, "y": 100, "config": { "shape": "784" } }
  ],
  "connections": [
    { "id": "conn_1", "fromNode": "node_1001", "fromPort": 0, "toNode": "node_1002", "toPort": 0 }
  ]
}
```

**Import button** → opens a textarea modal where user pastes JSON → validates schema → calls `setNodes()` + `setConnections()` → clears canvas and loads the pasted model. Invalid JSON shows a toast error.

UI: Two new buttons in the toolbar: `[ ↑ Export JSON ]` and `[ ↓ Import JSON ]`.

**File:** `src/components/studio/BuilderCanvas.tsx`

#### 2b. Better Node Connections (Bigger Hit Areas + Visual Polish)

**Current problems:**
1. Port circles are tiny (12×12px) and hard to click
2. No visual feedback while dragging a connection (the pending line is there but subtle)
3. Input ports don't highlight when you hover near them while dragging a connection

**Fixes in `BuilderNode.tsx`:**

Port size: increase from `w-3 h-3` (12px) to `w-5 h-5` (20px) with a bigger invisible click target:
```tsx
// Before: 12px port
<div className="w-3 h-3 rounded-full border-2 ..." />

// After: 20px port with a 32px invisible touch target
<div className="relative w-5 h-5 flex items-center justify-center">
  <div className="absolute inset-0 -m-3 rounded-full" /> {/* big hit area */}
  <div className="w-5 h-5 rounded-full border-2 ... group-hover:scale-125 transition-transform" />
</div>
```

Port labels: show "IN" / "OUT" labels on hover so users know which is which.

Port glow on hover: add `hover:shadow-[0_0_6px_2px_hsl(var(--primary)/0.5)]` to give a glow effect when hovering over a connectable port.

**Pending connection line in `ConnectionLine.tsx`:** 
- Change pending line stroke from grey `hsl(var(--muted-foreground))` to primary color `hsl(var(--primary))` with full opacity
- Add a pulsing animated dot at the drag end:
  ```tsx
  {pending && <circle cx={x2} cy={y2} r={4} fill="hsl(var(--primary))" className="animate-pulse" />}
  ```
- Increase strokeDasharray gap to make it more visible: `"8 4"` instead of `"6 4"`

**Canvas-level "snap to port" UX:** In `handlePortMouseUp`, give a larger snap radius. Currently it only triggers if you mouseup exactly on the port div. We add a `handleCanvasMouseUp` fallback that finds the nearest input port within 30px of the cursor and connects to it automatically — this makes establishing connections much easier.

**File:** `src/components/studio/builder/BuilderNode.tsx`, `ConnectionLine.tsx`, `BuilderCanvas.tsx`

---

### 3. Python REPL Real-time Output Coloring

**Current state of `termColorize` (line 1520–1536 in CodeEditor.tsx):**
- Detects REPL prompts (`>>>`, `...`) — ✓ working
- Detects error lines containing "Traceback" or "Error:" — ✓ working  
- But doesn't colorize numbers, strings, booleans, or builtin names *within* output lines

**Enhanced colorizer approach:**

Instead of returning a single CSS class string, upgrade `termColorize` to return a **React node with inline spans** for rich coloring within a single line. This enables per-token coloring like a real Python shell:

```
>>> 2 + 2          ← green prompt (already done)
4                  ← number: blue/cyan color
>>> "hello"        ← green prompt  
'hello'            ← string: yellow/orange color
>>> True           ← bool: purple color
True               ← bool output: purple color
>>> [1, 2, 3]      ← list output: colored brackets
>>> x = {"a": 1}
```

**Implementation:**

Rename `termColorize` to return both a class AND optional parsed segments. Add a separate `renderTermLine(line: string): React.ReactNode` function:

```typescript
function renderTermLine(line: string): React.ReactNode {
  // Error lines: entire line red
  if (line.startsWith("Traceback") || /^(TypeError|ValueError|SyntaxError|NameError|AttributeError|IndexError|KeyError|RuntimeError|Exception|ZeroDivisionError)/.test(line)) {
    return <span className="text-red-400">{line}</span>;
  }
  // Indented error context (from tracebacks): red dimmed
  if (/^\s+File "/.test(line) || /^\s+/.test(line) && line.includes("^")) {
    return <span className="text-red-400/70">{line}</span>;
  }
  // REPL output lines (not prompts) — tokenize for colors
  if (!line.startsWith(">>>") && !line.startsWith("...") && !line.startsWith("$")) {
    return colorizeOutput(line);
  }
  // Prompts stay green
  if (line.startsWith(">>>")) return <span className="text-green-400">{line}</span>;
  if (line.startsWith("...")) return <span className="text-yellow-400/80">{line}</span>;
  // Default: use existing class-based coloring
  return line;
}

function colorizeOutput(line: string): React.ReactNode {
  // Tokenize: strings, numbers, booleans, None, builtins
  const tokens: { text: string; cls: string }[] = [];
  let remaining = line;
  
  while (remaining.length > 0) {
    // Python string literals
    const strMatch = remaining.match(/^('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/);
    if (strMatch) { tokens.push({ text: strMatch[0], cls: "text-yellow-300" }); remaining = remaining.slice(strMatch[0].length); continue; }
    
    // Numbers (int, float, hex)
    const numMatch = remaining.match(/^-?\d+\.?\d*(?:[eE][+-]?\d+)?/);
    if (numMatch) { tokens.push({ text: numMatch[0], cls: "text-cyan-300" }); remaining = remaining.slice(numMatch[0].length); continue; }
    
    // Booleans and None
    const boolMatch = remaining.match(/^(True|False|None)\b/);
    if (boolMatch) { tokens.push({ text: boolMatch[0], cls: "text-purple-400" }); remaining = remaining.slice(boolMatch[0].length); continue; }
    
    // Regular text  
    tokens.push({ text: remaining[0], cls: "" });
    remaining = remaining.slice(1);
  }
  
  return <>{tokens.map((t, i) => t.cls ? <span key={i} className={t.cls}>{t.text}</span> : t.text)}</>;
}
```

Then in the terminal render (line ~1801), replace the simple class-based render:
```tsx
// Before:
<div key={i} className={`${termColorize(line)} text-muted-foreground`}>{line}</div>

// After:
<div key={i} className={`${getTermLineClass(line)} text-muted-foreground`}>
  {renderTermLine(line)}
</div>
```

**File:** `src/components/studio/CodeEditor.tsx`

---

### 4. Fix the Python REPL End-to-End

**Current issue:** The REPL relies on `pyodideRunCode` from `usePyodide()`. Looking at the hook (`use-pyodide.tsx`), Pyodide is loaded from CDN (`https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js`) in a Web Worker. The worker messages flow through `callbacksRef` keyed by run ID.

**Problem in `runReplLine` (line 1333–1337):**
```typescript
pyodideRunCode(line, {
  onOutput: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
  onError: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
  onDone: () => {},
});
```

The `onOutput` removes the last line (`slice(0, -1)`), assuming the last line is `">>>"`. But by the time the async callback fires, other lines may have been appended. We need to use a **functional update that only removes the trailing `>>>` if it's there**:

```typescript
onOutput: (text) => setTerminalLines(prev => {
  const last = prev[prev.length - 1];
  const base = (last === ">>>" || last === "... ") ? prev.slice(0, -1) : prev;
  return [...base, text, ">>>"];
}),
onError: (text) => setTerminalLines(prev => {
  const last = prev[prev.length - 1];
  const base = (last === ">>>" || last === "... ") ? prev.slice(0, -1) : prev;
  return [...base, text, ">>>"];
}),
```

Also: the REPL header line currently appends `">>> "` (with a space) but matching in `termColorize` checks for `">>> "` vs `">>>"`. Normalize: always use `">>>"` (no trailing space) as the prompt sentinel value, and the input field shows the prompt separately.

**Additional fix:** `2 + 2` in Python REPL uses `pyodideRunCode` which runs `setStdout` — but expressions that return a value (not `print()`) don't go to stdout, they go nowhere. Real Python REPL does `repr()` on the result. Fix: wrap the user's single-expression line in:
```python
try:
    _repl_result = {line}
    if _repl_result is not None:
        print(repr(_repl_result))
except SyntaxError:
    exec(compile({line!r}, "<stdin>", "exec"))
```

This is done in `runReplLine` before passing to `pyodideRunCode`.

**File:** `src/components/studio/CodeEditor.tsx` — update `runReplLine`.

---

## Files to Modify

| File | What Changes |
|---|---|
| `src/pages/Studio.tsx` | Replace `renderView()` with always-mounted CSS-hidden divs for persistent state |
| `src/components/studio/builder/BuilderCanvas.tsx` | Add JSON export/import modal; snap-to-port on release |
| `src/components/studio/builder/BuilderNode.tsx` | Bigger ports (20px) with large invisible hit targets; port labels; glow effect |
| `src/components/studio/builder/ConnectionLine.tsx` | Better pending line (primary color, pulsing dot at tip) |
| `src/components/studio/CodeEditor.tsx` | REPL fixes (expression repr, output line management); rich terminal colorizer with `renderTermLine` |

## Files to Create

None — all changes are to existing files.

## Implementation Order

1. **State persistence** — `Studio.tsx` CSS-visibility approach (foundational, affects all views)
2. **Python REPL fix** — `runReplLine` wrapping + output line management (fixes `2 + 2` not showing output)
3. **Terminal colorizer upgrade** — `renderTermLine` with token coloring
4. **Node connections** — `BuilderNode.tsx` bigger ports + `ConnectionLine.tsx` better pending line
5. **JSON export/import** — `BuilderCanvas.tsx` modal + toolbar buttons

## Technical Notes

- **State persistence pattern:** The CSS `display: none` approach works perfectly with React's reconciler — components are mounted once and stay in the DOM. This is identical to how browser tab UIs (Chrome DevTools, VS Code) maintain state. The only concern is memory — all views stay in RAM simultaneously — but since this is a dev tool, that's expected.
- **Python REPL `2 + 2`:** Without the `repr()` wrapper, expressions silently return values that never reach stdout. The fix adds a try/except: try as expression first (to get repr output), fall back to exec for statements (assignments, imports, etc.).
- **Connection snap radius:** We add a `findNearestInputPort(canvasX, canvasY, radius=40)` helper in `BuilderCanvas` that iterates all nodes and their input ports to find the closest one within 40 canvas pixels of the mouse release point.
