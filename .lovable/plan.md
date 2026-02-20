
# 7-Feature Studio Upgrade Plan

## Important Caveat: Terminal "Run on Local System"
Item 6 — "The Terminal should actually run commands on the local system" — is **not possible** in a browser-based app. A browser sandbox cannot execute arbitrary shell commands on the user's OS (no filesystem access, no process spawning). This is a fundamental browser security constraint, not a limitation of this codebase. What we can do (and will do) is make the terminal feel more realistic: it will run Python via real Pyodide execution and JavaScript via the sandboxed Function() runner, and show better error messages for other commands. A note about this will be included in the plan output.

---

## Feature 1: Remove Notebook View

**Files to change:**
- `src/pages/Studio.tsx` — remove the `"notebook"` entry from `sidebarIcons`, remove it from the `StudioView` type, remove `<NotebookView />` from `renderView()`, remove the `import { NotebookView }` line
- Delete `src/components/studio/Notebook.tsx`

**Why:** The user wants the Notebook removed. Clean deletion — no other file references it.

---

## Feature 2: Package Installer for Pyodide (pip install UI)

This adds a **Package Manager panel** inside the Code Editor's terminal area, available as a new terminal tab called **"Packages"**.

**Where:** Inside `CodeEditor.tsx`, in the terminal panel, add a new tab "Packages" alongside "Terminal", "Output", "Debug Console", "Problems", "GitLens".

**UI for Packages tab:**
```
┌─────────────────────────────────────────────────────┐
│  PACKAGE MANAGER (Pyodide / micropip)               │
│  ─────────────────────────────────────────────────  │
│  [numpy          ] [Install]  Python 3.11 (Pyodide)│
│                                                     │
│  Installing numpy...  ████████░░░░  [spinner]       │
│                                                     │
│  ✓ numpy 1.26.4       [Installed]                  │
│  ✓ pandas 2.1.0       [Installed]                  │
│  ✓ matplotlib 3.8.0   [Installed]                  │
│  ─────────────────────────────────────────────────  │
│  Type package name and press Install.               │
│  Powered by micropip (Pyodide)                      │
└─────────────────────────────────────────────────────┘
```

**Implementation:**
- Add `installPackages` from `usePyodide()` hook to `CodeEditorView` (hook is already created — just needs to be imported and used here)
- State: `packageInput` (string), `installingPackage` (string|null), `installedPackages` (array of `{name, version, status}`), `pyodideStatus`
- "Install" button calls `installPackages([packageInput])`, shows spinner with "Installing {name}..." text, then adds to installed list on success
- Pre-populated with commonly available packages: numpy, pandas, matplotlib, scipy (already bundled in Pyodide, so they install instantly)
- The `usePyodide` hook's `status` field is exposed to show "Loading Python runtime..." while Pyodide initializes, and "Ready" once done

**File to modify:** `src/components/studio/CodeEditor.tsx`
- Import `usePyodide` at the top
- Add `packageInput`, `installingPackage`, `installedPackages` state
- Add "Packages" to `termTabs` array
- Render the Package Manager UI when `activeTermTab === "Packages"`

---

## Feature 3: Copilot Sparkle Icon Toggle

**Problem:** Clicking the ✦ Sparkles icon in the bottom of the activity bar calls `setActiveView("copilot")` unconditionally. It should toggle — if already in copilot mode, clicking again should return to `"code"`.

**Fix in `src/pages/Studio.tsx`:**
Change the `onClick` handler for the copilot icon from:
```ts
onClick={() => setActiveView(item.id)}
```
to a toggle specifically for the copilot icon:
```tsx
onClick={() => setActiveView(prev => prev === "copilot" ? "code" : prev === item.id ? "code" : item.id)}
```

Since the bottom icons use the same `.map()` render as `bottomIcons`, we need to handle the copilot one specially. The simplest approach: render the bottom icons with a toggle handler:
```tsx
onClick={() => {
  setActiveView(prev => prev === item.id ? (item.id === "copilot" ? "code" : prev) : item.id);
}}
```

More precisely: for ALL bottom icons, clicking when already active should deactivate (return to "code" for copilot, or just toggle off). We can make this a general "click active icon to deselect" rule for all bottom icons (user, settings, copilot).

**The keyboard shortcut `⌘⇧A` in `Studio.tsx` already does the toggle correctly** (line 146–148) — we just need to apply the same logic to the click handler.

---

## Feature 4: Full Editor Settings (connected to Monaco)

**Problem:** `SettingsPanel.tsx` has local state that doesn't connect to Monaco. The sliders and switches do nothing to the actual editor.

**Solution: Lift editor settings state to `Studio.tsx` using a shared context/callback pattern.**

Create a new `EditorSettings` interface in `Studio.tsx`:
```typescript
interface EditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: "on" | "off";
  minimap: boolean;
  lineNumbers: "on" | "off";
  autoComplete: boolean;
  suggestionDelay: number;
  fontFamily: string;
  cursorBlinking: "smooth" | "blink" | "solid";
  renderLineHighlight: "none" | "gutter" | "line" | "all";
  formatOnPaste: boolean;
  formatOnSave: boolean;
}
```

These settings live in `useState<EditorSettings>` in `Studio.tsx` and are passed:
1. Down to `SettingsPanel` as `settings` + `onSettingsChange` callback props
2. Down to `CodeEditorView` as an `editorSettings` prop which is spread into `monacoOptions`

**`SettingsPanel.tsx` changes:**
- Accept `settings: EditorSettings` and `onSettingsChange: (s: EditorSettings) => void` props
- Remove all internal state (the `useState` calls for fontSize, tabSize, etc.)
- All controls (`Slider`, `Switch`, `Button`) call `onSettingsChange({ ...settings, [field]: newValue })`
- Add new settings controls:
  - Font Family dropdown (Fira Code, Cascadia Code, JetBrains Mono, Consolas, monospace)
  - Cursor Style (smooth, blink, solid)
  - Render Line Highlight (line, all, none, gutter)
  - Format on Paste toggle
  - Format on Save toggle

**`CodeEditorView` changes:**
- Accept `editorSettings?: EditorSettings` prop
- `monacoOptions` uses `editorSettings` fields instead of internal state:
  - `fontSize: editorSettings?.fontSize ?? 13`
  - `minimap: { enabled: editorSettings?.minimap ?? true }`
  - `wordWrap: editorSettings?.wordWrap ?? "off"`
  - etc.
- The `editorSettingsCommand` prop (minimap/word wrap/line number toggles from Command Palette) now calls `onSettingsChange` instead of local state setters — keeping a single source of truth

**`Studio.tsx` changes:**
- Add `editorSettings` state with defaults matching current hardcoded Monaco options
- Pass `editorSettings` and `onSettingsChange` to both `SettingsPanel` and `CodeEditorView`
- When `editorSettingsCommand` fires (`view.minimap`, `view.wordWrap`, `view.lineNumbers`), update `editorSettings` instead of calling `setEditorSettingsCommand`

---

## Feature 5: Working Command Palette

**Current state of the Command Palette:** The `CommandPalette.tsx` component is well-built and already registered in `Studio.tsx`. It opens on `⌘⇧P` / `F1`. The commands ARE wired to `handlePaletteAction`. The palette already works for navigation, theme switching, and Monaco actions (Format Document, Go to Line, etc.).

**What's broken/missing:**
- `view.split` action is in the palette but never handled in `handlePaletteAction` (falls to `default: break`)
- `file.new`, `file.newFolder`, `file.closeTab`, `file.saveAll` are also unhandled
- The Monaco-direct actions (format, find, go-to-line) work fine via `triggerMonaco`

**Fixes in `Studio.tsx` `handlePaletteAction`:**
```typescript
case "view.split":
  // dispatch a custom event that CodeEditorView listens to
  window.dispatchEvent(new CustomEvent("studio:toggleSplit"));
  break;
case "file.new":
  window.dispatchEvent(new CustomEvent("studio:newFile"));
  break;
case "file.newFolder":
  window.dispatchEvent(new CustomEvent("studio:newFolder"));
  break;
case "file.closeTab":
  window.dispatchEvent(new CustomEvent("studio:closeTab"));
  break;
case "file.saveAll":
  window.dispatchEvent(new CustomEvent("studio:saveAll"));
  break;
```

**Fixes in `CodeEditor.tsx`:**
- Add `useEffect` that listens for `studio:toggleSplit`, `studio:newFile`, `studio:newFolder`, `studio:closeTab`, `studio:saveAll` custom events and calls the appropriate handlers (`setSplitMode`, `setNewItemParent`, `closeTab`, etc.)

This completes the command palette so every listed command actually executes.

---

## Feature 6: Editable Keyboard Shortcuts

**Current state:** `SettingsPanel.tsx` has a static hardcoded list of shortcuts displayed as `<kbd>` tags — read-only, can't be edited.

**New implementation — full editable shortcuts manager:**

The shortcuts are stored as `EditorShortcut[]` in `Studio.tsx` state (colocated with `editorSettings`):
```typescript
interface EditorShortcut {
  id: string;
  action: string;
  description: string;
  keys: string;       // displayed shortcut, e.g. "⌘ + S"
  keysRaw: string;    // raw for matching, e.g. "meta+s"
  isEditing?: boolean;
}
```

Default shortcuts mirror everything currently hardcoded in the Studio:
- Save File (⌘S), Run Code (⌘R), Toggle Terminal (⌘J), Open Command Palette (⌘⇧P), Open Search (⌘⇧F), Source Control (⌘⇧G), Extensions (⌘⇧X), Explorer (⌘⇧E), Settings (⌘,), AI Copilot (⌘⇧A), Split Editor, Format Document (⇧⌥F), Toggle Comment (⌘/), Find in File (⌘F), Go to Line (⌘G), Rename Symbol (F2), Go to Definition (F12), Word Wrap (⌥Z), Toggle Minimap, Toggle Line Numbers

**`SettingsPanel.tsx` Keyboard Shortcuts section changes:**
- Each row gets an "Edit" (pencil) button
- Clicking "Edit" puts that row into recording mode — a `<kbd>` element turns into a capture input field with `onKeyDown` that records the pressed key combination
- While recording: `e.preventDefault()`, build a shortcut string from `e.metaKey`, `e.ctrlKey`, `e.shiftKey`, `e.altKey`, `e.key` → display as "⌘ + ⇧ + S" format
- Press Enter or click away to confirm; press Escape to cancel
- "Reset to default" button per row (small icon) restores original shortcut
- "Reset All" button at the top of the shortcuts card

The recorded shortcut updates the `EditorShortcut` in `editorSettings` state in `Studio.tsx`, and the global `useEffect` keyboard handler in `Studio.tsx` (currently hardcoded) is rewritten to dynamically read from the `shortcuts` state to determine which action to fire.

---

## Feature 7: Data Hub — Local File System Access

**Current state:** The Data Hub (`DataHub.tsx`) shows a hardcoded static tree and hardcoded CSV data that never changes.

**New implementation — real local file loading via File System Access API:**

The File System Access API (`window.showOpenFilePicker()` and `window.showDirectoryPicker()`) is natively supported in Chrome, Edge, and Opera (covering ~75% of users). We use it with a graceful fallback to `<input type="file" multiple>` for Firefox/Safari.

**UI Changes to `DataHub.tsx`:**

**1. Empty State (no files loaded yet):**
```
┌───────────────────────────────────────────────┐
│                                               │
│           📁  Connect Your Data               │
│                                               │
│   [📂 Open Files...]   [📁 Open Folder...]   │
│                                               │
│   Supports: CSV, JSON, Parquet, Excel,        │
│   NPZ, TXT, TSV, and more                    │
│                                               │
└───────────────────────────────────────────────┘
```

**2. After loading, the left sidebar shows the actual loaded files** (real filenames, real file sizes from `File.size`)

**3. Clicking a file previews its content:**
- **CSV/TSV**: Parsed and shown in the data grid table (using the browser's native `FileReader` + manual CSV parser)
- **JSON**: Shown pretty-printed in a read-only Monaco editor or a code block
- **Excel (.xlsx)**: Show "Binary file — {size}. Use Python to process." with a code snippet
- **NPZ**: Show metadata description
- **TXT**: Plain text shown in the viewer
- All unsupported types: show filename + size + "Binary file"

**4. Dataset Info panel** updates to show real values:
- Shape: actual row/column counts from parsed CSV
- Dtypes: detected from column values (all numbers → float64, mixed → object)
- Memory: `File.size` from the File API

**5. Preprocessing** still works exactly as before — the loaded data replaces `rows` / `headers` state.

**Implementation:**
```typescript
// Open files via file picker
const handleOpenFiles = async () => {
  try {
    // File System Access API (Chrome/Edge)
    if ('showOpenFilePicker' in window) {
      const handles = await (window as any).showOpenFilePicker({ multiple: true });
      for (const handle of handles) {
        const file = await handle.getFile();
        addFileToHub(file);
      }
    } else {
      // Fallback: programmatically click a hidden <input type="file">
      fileInputRef.current?.click();
    }
  } catch (e) { /* user cancelled */ }
};

const handleOpenFolder = async () => {
  try {
    if ('showDirectoryPicker' in window) {
      const dirHandle = await (window as any).showDirectoryPicker();
      for await (const [name, handle] of dirHandle.entries()) {
        if (handle.kind === 'file') {
          const file = await handle.getFile();
          addFileToHub(file, dirHandle.name);
        }
      }
    }
  } catch (e) { /* user cancelled */ }
};

// CSV parser
const parseCSV = (text: string) => {
  const lines = text.split('\n').filter(Boolean);
  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  const rows = lines.slice(1, 201).map(line => // max 200 rows for preview
    line.split(',').map(cell => {
      const v = cell.trim().replace(/^"|"$/g, '');
      const n = Number(v);
      return isNaN(n) || v === '' ? v : n;
    })
  );
  return { headers, rows };
};
```

**State additions to `DataHub.tsx`:**
```typescript
interface LoadedFile {
  name: string;
  file: File;
  folder?: string;
  parsed?: { headers: string[]; rows: (string | number)[][] };
  text?: string;
}

const [loadedFiles, setLoadedFiles] = useState<LoadedFile[]>([]);
const [selectedFile, setSelectedFile] = useState<LoadedFile | null>(null);
const [isLoading, setIsLoading] = useState(false);
```

The left sidebar tree is replaced with the `loadedFiles` list. A hidden `<input type="file" multiple accept=".csv,.json,.txt,.tsv,.xlsx,.npz">` ref handles the fallback.

---

## Files to Modify

| File | Changes |
|---|---|
| `src/pages/Studio.tsx` | Add `EditorSettings` + `EditorShortcut` state; fix copilot toggle; pass settings/shortcuts to panels; fix unhandled palette actions; add `studio:*` custom event dispatchers |
| `src/components/studio/CodeEditor.tsx` | Import+use `usePyodide`; add Packages tab; accept+apply `editorSettings` prop; listen for `studio:*` custom events |
| `src/components/studio/SettingsPanel.tsx` | Accept `settings`+`onSettingsChange`+`shortcuts`+`onShortcutsChange` props; make all controls live-connected; add editable shortcuts with key recording |
| `src/components/studio/DataHub.tsx` | Replace static hardcoded tree with real file picker; parse CSV/JSON/TXT from real `File` objects; show real metadata |
| `src/components/studio/Notebook.tsx` | Delete this file |

## Files to Create

None — all work is modifications to existing files.

## Implementation Order

1. **Delete Notebook** — one-liner removal from Studio.tsx + file deletion
2. **Copilot toggle fix** — 3-line change in Studio.tsx activity bar click handler
3. **Shared EditorSettings state** — lift state to Studio.tsx, wire SettingsPanel + CodeEditorView together
4. **Editable shortcuts** — extend SettingsPanel with key-recording UI, make Studio.tsx keyboard handler dynamic
5. **Package installer** — add Packages tab to terminal, import usePyodide into CodeEditorView
6. **Complete Command Palette** — handle missing action IDs in Studio.tsx + custom events in CodeEditor
7. **Data Hub file loading** — replace static tree/data with real File API in DataHub.tsx
