
# Replace Custom Editor with Monaco Editor (Real VS Code)

## What's changing

The custom-built editor (transparent textarea + SyntaxHighlighter overlay + Minimap) will be completely ripped out and replaced with the real Monaco Editor — the same engine that powers VS Code. The three custom editor files (`SyntaxHighlighter.tsx`, `Minimap.tsx`, `CommandPalette.tsx`) will be deleted and all their imports removed from `CodeEditor.tsx`.

---

## Package to install

`@monaco-editor/react` — the official React wrapper for Monaco. No Vite plugin or webpack config needed. It works out of the box with Vite via CDN loading by default. This is the simplest and most production-ready approach.

```
npm install @monaco-editor/react
```

---

## What gets deleted

- `src/components/studio/editor/SyntaxHighlighter.tsx` — entire file removed
- `src/components/studio/editor/Minimap.tsx` — entire file removed  
- `src/components/studio/editor/CommandPalette.tsx` — entire file removed
- All imports of these three files inside `CodeEditor.tsx`

---

## What `CodeEditor.tsx` becomes

The file tree sidebar, tabs, breadcrumb, terminal panel, and keyboard shortcuts all **stay**. Only the inner editor pane (the textarea + overlay + minimap section) gets replaced with the `<Editor>` component from `@monaco-editor/react`.

### Monaco Editor configuration

- `language`: auto-detected from the file extension (`.py` → `python`, `.json` → `json`, `.md` → `markdown`, `.txt` → `plaintext`, `.csv` → `plaintext`)
- `theme`: `"vs-dark"` when the app is in dark mode, `"light"` when in light mode — wired to the existing `useTheme` hook
- `value`: the per-file content from `fileContents` state
- `onChange`: updates `fileContents[activeFile]` in state
- `onMount`: captures the editor instance to:
  - read cursor position (`onDidChangeCursorPosition`) → updates `cursorLine` / `cursorCol` for the StatusBar
  - register `Cmd+S` / `Ctrl+S` keybinding to trigger save (using Monaco's built-in `addCommand` API)
  - register `Cmd+K` / `Ctrl+K` to open command palette
- `options`: full VS Code-style options:
  ```ts
  {
    fontSize: 13,
    fontFamily: "'Fira Code', 'Cascadia Code', monospace",
    fontLigatures: true,
    minimap: { enabled: true },
    scrollBeyondLastLine: false,
    lineNumbers: "on",
    renderLineHighlight: "line",
    tabSize: 4,
    insertSpaces: true,
    wordWrap: "off",
    automaticLayout: true,   // critical for resizable panels
    padding: { top: 8 },
    cursorBlinking: "smooth",
    cursorSmoothCaretAnimation: "on",
    bracketPairColorization: { enabled: true },
    formatOnPaste: true,
    suggest: { showKeywords: true }
  }
  ```

### Split editor

The split editor pane (second `renderEditorPane` call) also gets a Monaco `<Editor>` instance with its own file/language/value — same approach, separate `onMount` ref.

### Command palette

Remove the custom `CommandPalette` component entirely. Instead, wire the top-center search input in `Studio.tsx` (the `⌘K Search commands...` input) to open Monaco's native command palette via `editor.trigger('keyboard', 'editor.action.quickCommand', {})`. This gives users the real VS Code command palette with all built-in commands (Go to Line, Format Document, Change Language Mode, etc.).

Alternatively, keep a small custom dropdown for app-level commands (Run, Split, Toggle Terminal) while Monaco handles editor-level commands internally.

---

## Theme syncing

Monaco needs to know the current theme. The `resolvedTheme` from `useTheme` will be passed as a prop into `CodeEditorView` and used to set `theme="vs-dark"` or `theme="light"` on the Monaco `<Editor>` component. When the user cycles the theme in the top bar, Monaco re-renders with the new theme automatically.

---

## Status bar cursor tracking

Monaco provides `editor.onDidChangeCursorPosition(e => { line: e.position.lineNumber, col: e.position.column })`. This replaces the manual `onKeyUp`/`onSelect` textarea tracking. The callback fires `onCursorChange` up to `Studio.tsx` to update the status bar.

---

## What stays exactly the same (no changes)

- File tree sidebar with folder expand/collapse
- Tab bar with open/close, modified indicator dots
- Breadcrumb bar
- Terminal panel (all 5 tabs, command input, RUN simulation)
- Keyboard shortcuts for toggle terminal (Cmd+J), save (Cmd+S via Monaco's addCommand)
- `generatedCode` prop — when Model Builder generates code, it opens in Monaco under a new `generated_model.py` tab
- StatusBar component — receives live line/col from Monaco's cursor API
- Split editor layout using `ResizablePanelGroup`

---

## Technical Details

### Files to create
None — this is a cleanup + replace operation.

### Files to delete
- `src/components/studio/editor/SyntaxHighlighter.tsx`
- `src/components/studio/editor/Minimap.tsx`
- `src/components/studio/editor/CommandPalette.tsx`

### Files to modify
- `src/components/studio/CodeEditor.tsx` — major edit: remove textarea/overlay/minimap/command palette, add `<Editor>` from `@monaco-editor/react`
- `src/pages/Studio.tsx` — pass `resolvedTheme` into `CodeEditorView` so Monaco knows which theme to use

### Implementation order
1. Install `@monaco-editor/react`
2. Rewrite `CodeEditor.tsx` replacing the editor pane with Monaco, keeping all surrounding UI intact
3. Delete the three now-unused editor helper files
4. Update `Studio.tsx` to pass theme prop
