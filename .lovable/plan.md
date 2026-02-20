
# Five Major Upgrades: Monaco Toggles, AI Copilot, Notebook, Python Runtime (Pyodide), and JavaScript Runtime

## Overview

Five interconnected features to implement:

1. **Monaco toggles wired** — minimap, word wrap, and line numbers from the command palette actually update Monaco options in real time.
2. **AI Copilot panel** — a streaming chat sidebar using Lovable AI where users ask about their code and insert suggestions into Monaco at the cursor.
3. **Jupyter-style Notebook** — a new Studio view with Python and Markdown cells, cell output, and cell management.
4. **Real Python runtime** — Pyodide loaded in a Web Worker so Python code in notebook cells (and the terminal) actually executes in the browser.
5. **Real JavaScript runtime** — `eval()` / `Function()` based sandbox for JS cells/files that executes in the browser immediately.

---

## Feature 1: Wire Monaco Toggles from Command Palette

### The Problem
Lines 327–329 of `CodeEditor.tsx` declare `wordWrap`, `showMinimap`, and `showLineNumbers` as state using `_setWordWrap`, `_setShowMinimap`, `_setShowLineNumbers` (underscore-prefixed setters — meaning they are never called anywhere). The command palette emits `"view.minimap"`, `"view.wordWrap"`, `"view.lineNumbers"` action IDs but the handler in `Studio.tsx` (lines 100–105) has a comment saying "These are handled by Monaco directly via triggerMonaco in the palette" — they are not. Nothing updates these states.

### Fix

**In `CodeEditor.tsx`:**
- Remove the underscore prefix from `_setWordWrap`, `_setShowMinimap`, `_setShowLineNumbers` so they become callable setters: `setWordWrap`, `setShowMinimap`, `setShowLineNumbers`.
- Expose a new prop `editorSettingsCommand?: string | null` to `CodeEditorView`. When this prop changes to one of the three command IDs, the component toggles the corresponding state and then calls `editorSettingsCommandHandled?.()` to clear it.

**In `Studio.tsx`:**
- In `handlePaletteAction`, instead of the no-op comment block, set a new `editorSettingsCommand` state for `"view.minimap"`, `"view.wordWrap"`, `"view.lineNumbers"`.
- Pass `editorSettingsCommand` as a prop to `CodeEditorView`.
- `CodeEditorView` uses a `useEffect` watching this prop to toggle its internal state.

This wires the command palette commands to live Monaco re-renders because `monacoOptions` is derived from `wordWrap`, `showMinimap`, `showLineNumbers`, so changing these states re-renders Monaco with updated options.

---

## Feature 2: AI Copilot Chat Panel

### Architecture

The AI Copilot will use the Lovable AI Gateway without Supabase (pure client-side streaming via `fetch`) since this project has no Supabase connected. We'll call the gateway directly from the client using `VITE_SUPABASE_PUBLISHABLE_KEY` if available, but more importantly the project doesn't need a backend since we can use a publicly accessible approach.

Wait — looking at the useful-context, Lovable AI requires Supabase/Cloud. Since there is no Supabase connected, we need to either:
- Connect Lovable Cloud first, OR
- Build a mock/local AI copilot that uses Monaco's built-in completions

Given the complexity, the safest approach for this plan is to build the full Copilot UI and wire it to stream from the Lovable AI gateway via fetch, with a graceful fallback message if no API key is available. The Copilot will need a Cloud connection. We'll note this to the user.

**Actually, re-reading the constraints:** We can use the Lovable AI gateway directly in a Lovable Cloud project. Let's check if this project can use it. Since there's no Supabase connected and the system prompt says to "enable Lovable Cloud first" - we'll build the UI and stub the AI call with a clear "Connect Lovable Cloud to enable AI" message, but wire all the real code so it's immediately functional once connected. We'll use the `fetch` approach directly to `https://ai.gateway.lovable.dev/v1/chat/completions`.

### UI Layout

A new activity bar icon (sparkle/bot icon) in `Studio.tsx` opens a `"copilot"` view. The copilot view renders as a full-height panel replacing the code editor's left sidebar content — OR better, it's a floating right-side panel that overlays on top of the editor area (like GitHub Copilot Chat in VS Code), so both the editor and chat are visible simultaneously.

**Implementation: right-side resizable panel inside the code editor view.**

Add a `showCopilot` boolean prop to `CodeEditorView`. When true, a right-side panel (~300px) appears alongside the editor using `ResizablePanelGroup`.

### New file: `src/components/studio/CopilotPanel.tsx`

```
COPILOT CHAT
─────────────────────────
[Ask about your code...]

  [Code context: train_model.py] ×

  ✦ You
  What does the forward() method do?

  ✦ Copilot
  The `forward()` method defines the...
  [Insert at cursor] [Copy]

  ──────────────────────
  [💬 Ask Copilot...  ] [Send ↵]
```

**Features:**
- Shows current file as context chip (the full file content is sent as context in the system prompt)
- Pre-built quick actions: "Explain this file", "Find bugs", "Generate docstring", "Optimize"
- Streaming responses token by token (via SSE)
- Each assistant response has an "Insert at cursor" button that calls `editor.executeEdits()` to insert the code block at the cursor position in Monaco
- "Copy" button for the full response
- Conversation history maintained in state (role: user/assistant array)
- Uses `google/gemini-3-flash-preview` as the model

### System prompt (sent on backend/inline):
```
You are an AI coding assistant embedded in an AI Studio IDE for deep learning and ML.
The user is working on: {filename}
Current file content:
{fileContent}

Help the user understand, improve, or extend their code. When suggesting code, always use proper Python/PyTorch syntax. Format code in markdown code blocks.
```

### Insert at cursor
When user clicks "Insert at cursor", extract all code blocks from the assistant message (```python ... ```) and use Monaco's API:
```ts
editor.executeEdits('copilot', [{
  range: editor.getSelection() || new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
  text: codeContent,
  forceMoveMarkers: true
}]);
```

---

## Feature 3: Jupyter-style Notebook Panel

### New Studio View: `"notebook"`

Add a `BookOpen` icon to the activity bar in `Studio.tsx` that opens the `NotebookView`.

### New file: `src/components/studio/Notebook.tsx`

**Cell types:**
- `code` — Python or JavaScript, editable via a Monaco `<Editor>` instance (small height, `minimap: false`, `lineNumbers: "on"`, `scrollBeyondLastLine: false`)
- `markdown` — Shows a textarea in edit mode, renders as HTML in view mode (use a simple markdown renderer)

**Cell structure:**
```typescript
interface NotebookCell {
  id: string;
  type: "code" | "markdown";
  language: "python" | "javascript";
  content: string;
  output: CellOutput[];
  status: "idle" | "running" | "done" | "error";
  executionCount: number | null;
}

interface CellOutput {
  type: "text" | "error" | "image";
  content: string;
}
```

**Notebook UI (mimics Jupyter):**
```
[+ Code] [+ Markdown]  [▶ Run All]  [⟳ Restart]  [🐍 Python 3 (Pyodide)]
─────────────────────────────────────────────────────────
[1] ▶  ┌─────────────────────────────────────────────┐
       │ import numpy as np                          │
       │ x = np.linspace(0, 10, 100)                 │
       │ print(x[:5])                                │
       └─────────────────────────────────────────────┘
       [0.  0.10101... 0.20202...]

[2] ▶  ┌──── Markdown ──────────────────────────────┐
       │ # Results                                   │
       │ The model achieved **98.4%** accuracy.      │
       └─────────────────────────────────────────────┘
       # Results
       The model achieved 98.4% accuracy.
```

**Each cell has:**
- Left gutter: execution count `[1]`, run button `▶`, and a colored status indicator
- Top right: cell type badge, delete button, move up/down
- Monaco editor for code cells (auto-height via line count)
- Output area below: text output, error output (red), or base64 image output
- Click anywhere in markdown output to switch to edit mode

**Keyboard shortcuts within notebook:**
- `Shift+Enter` — run cell and move to next
- `Ctrl+Enter` — run cell, stay
- `A` — insert cell above (when cell is selected but editor not focused)
- `B` — insert cell below
- `DD` — delete cell
- `M` — change to Markdown, `Y` — change to Code

---

## Feature 4: Real Python Execution via Pyodide

### Architecture

Pyodide runs Python in a Web Worker to avoid blocking the main thread. We'll load Pyodide from CDN (`https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js`) inside a Web Worker.

### New file: `public/pyodide-worker.js`

A Web Worker that:
1. Loads Pyodide on first `init` message
2. On `run` message, calls `pyodide.runPythonAsync(code)` and captures stdout/stderr via `pyodide.setStdout()` / `pyodide.setStderr()`
3. Posts back `{ type: "output", text }` for stdout, `{ type: "error", text }` for exceptions, `{ type: "done" }` when finished
4. Supports `interrupt` message to terminate running code

### New hook: `src/hooks/use-pyodide.tsx`

```typescript
export function usePyodide() {
  const workerRef = useRef<Worker | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "running" | "error">("loading");
  
  useEffect(() => {
    workerRef.current = new Worker("/pyodide-worker.js");
    // Listen for ready, output, error, done messages
  }, []);
  
  const runCode = useCallback(async (code: string, onOutput: (text: string) => void, onDone: () => void) => {
    // Post run message to worker
  }, []);
  
  return { status, runCode };
}
```

### Integration with Notebook

When user runs a Python cell:
1. Set cell status to `"running"`, clear old outputs
2. Call `runCode(cell.content, onOutput, onDone)` from `usePyodide`
3. As output chunks arrive, append to `cell.output` array (streaming feel)
4. On done, set status to `"done"` and increment execution count

### Integration with Terminal

In the existing `handleTerminalCommand` in `CodeEditor.tsx`, add a `python` case that uses Pyodide to run the active file content (or the typed command) and pipes real output to the terminal lines.

### Packages available in Pyodide
Pyodide ships with numpy, pandas, matplotlib (output as base64 PNG images), scipy, sklearn. When matplotlib is used, capture the figure as base64 and render as `<img>` in cell output.

---

## Feature 5: Real JavaScript Execution

### Architecture

JavaScript runs directly in the browser using `Function()` constructor with a sandboxed scope. This is simpler than Pyodide — no worker needed for basic use. For safety, we wrap the user code and override `console.log`, `console.error`, etc. to capture output.

### Implementation

```typescript
function runJavaScript(code: string): { outputs: string[]; error: string | null } {
  const outputs: string[] = [];
  const sandbox = {
    console: {
      log: (...args: unknown[]) => outputs.push(args.map(String).join(" ")),
      error: (...args: unknown[]) => outputs.push("[error] " + args.map(String).join(" ")),
      warn: (...args: unknown[]) => outputs.push("[warn] " + args.map(String).join(" ")),
    },
    setTimeout: undefined, // blocked
    fetch: undefined, // blocked
  };
  try {
    const fn = new Function(...Object.keys(sandbox), code);
    fn(...Object.values(sandbox));
    return { outputs, error: null };
  } catch (e) {
    return { outputs, error: String(e) };
  }
}
```

### Integration with Notebook
- JavaScript cells use this `runJavaScript` function instead of Pyodide
- Output is synchronous (displayed immediately after run)
- The language switcher in each cell allows toggling between Python and JavaScript

### Integration with Code Editor Terminal
- `node <file.js>` terminal command runs the active JS file content through this runner and outputs to the terminal

---

## Technical Details

### Files to Create
- `src/components/studio/CopilotPanel.tsx` — AI chat sidebar with streaming, insert-at-cursor
- `src/components/studio/Notebook.tsx` — Jupyter-style notebook with cells, outputs, keyboard shortcuts
- `src/hooks/use-pyodide.tsx` — Pyodide Web Worker hook for Python execution
- `public/pyodide-worker.js` — Web Worker that loads Pyodide and runs Python

### Files to Modify

**`src/components/studio/CodeEditor.tsx`:**
- Fix `_setWordWrap` → `setWordWrap`, `_setShowMinimap` → `setShowMinimap`, `_setShowLineNumbers` → `setShowLineNumbers`
- Add new prop `editorSettingsCommand?: string | null` and `onEditorSettingsHandled?: () => void`
- Add `useEffect` to toggle the three states when `editorSettingsCommand` changes
- Add Pyodide `python <file>` execution support in `handleTerminalCommand`
- Add `node <file>` JavaScript execution support in `handleTerminalCommand`
- Add `showCopilot` prop and render `CopilotPanel` as a right-side `ResizablePanel` when active

**`src/pages/Studio.tsx`:**
- Add `"notebook"` and `"copilot"` to `StudioView` type
- Add `BookOpen` (notebook) and `BotMessageSquare` (copilot) icons to the activity bar
- Add `editorSettingsCommand` state + `handleEditorSettingsCommand` setter
- In `handlePaletteAction`, replace the no-op comment for `view.minimap`, `view.wordWrap`, `view.lineNumbers` with `setEditorSettingsCommand(actionId)`
- Pass `editorSettingsCommand` and `onEditorSettingsHandled` to `CodeEditorView`
- For copilot: when `activeView === "copilot"`, set `showCopilot={true}` on `CodeEditorView` instead of switching away from the code editor (so you see both simultaneously)
- For notebook: render `<NotebookView />` component

### Implementation Order
1. **Monaco toggles** — smallest change, highest value, fix `CodeEditor.tsx` and `Studio.tsx` (the `_` prefix fix + prop wiring)
2. **Notebook view** — new `Notebook.tsx` + routing in `Studio.tsx`
3. **Pyodide Python runtime** — `pyodide-worker.js` + `use-pyodide.tsx` hook + connect to notebook cells
4. **JavaScript runtime** — inline `runJavaScript` utility + connect to JS notebook cells and terminal
5. **AI Copilot panel** — `CopilotPanel.tsx` + `showCopilot` prop in `CodeEditorView`

### Important Note on AI Copilot
The AI Copilot feature calls the Lovable AI gateway (`https://ai.gateway.lovable.dev/v1/chat/completions`). This requires the project to be connected to Lovable Cloud. We'll build the full streaming UI but include a graceful "Connect Lovable Cloud to activate AI Copilot" banner if the API is unavailable, so the feature is complete and immediately usable once Cloud is connected.

### Pyodide Load Strategy
Pyodide's full bundle is ~10MB. We lazy-load it only when:
- The user opens the Notebook view for the first time, OR
- The user runs a `python` command in the terminal

A loading indicator ("Loading Python runtime...") shows during the ~3-5s initial load. Subsequent uses are instant (cached in the worker).

### No new npm packages needed
- Pyodide: loaded from CDN inside the Web Worker (no npm install)
- JavaScript runtime: native browser `Function()` constructor
- AI streaming: native browser `fetch()` with SSE parsing
- All existing UI packages (Monaco, Shadcn, Resizable) already installed
