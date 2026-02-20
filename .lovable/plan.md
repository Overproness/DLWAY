
# Add Full VS Code Feature Suite to the Studio Editor

## Important Context: What's Actually Possible in a Browser

This is a critical distinction that must be understood upfront. The request is to give users "all VS Code features." Here is an honest breakdown of what is possible in a browser-based environment vs. what is fundamentally impossible without a backend:

**What CAN be built in the browser (we will build all of these):**
- Extensions marketplace UI — install/manage extensions (UI layer, with simulated registry of popular ML/Python extensions)
- Source Control (Git) panel — full UI for staging, committing, diff viewing, branch management (powered by in-memory state, since we have no actual git repo server)
- Codebase-wide search — search across all file contents in the virtual filesystem, not just filenames
- Command Palette (F1 / Cmd+Shift+P) — a real searchable palette for every editor action
- Explorer panel enhancements — right-click context menus, new file/folder creation, rename, delete
- Multiple editor groups (split pane, horizontal + vertical)
- Editor breadcrumb navigation
- Go-to-definition / peek definition (Monaco provides this natively for Python via `python` language mode)
- Problems panel with real Monaco diagnostics
- Outline panel (Monaco's document symbol provider)
- Settings UI (JSON settings editor, like VS Code's settings.json)
- Integrated terminal (already partially done)
- Keyboard shortcut customization
- Theme switcher with multiple preset themes (VS Code Dark+, Monokai, Solarized, GitHub Dark, etc.)

**What CANNOT be done in a pure browser without a backend server:**
- Actually running a real language server (pyright, pylsp) for Python IntelliSense — Monaco's built-in Python support is basic tokenization only, not a full LSP
- Real extension execution — VS Code extensions are Node.js programs; they cannot run in a browser sandbox
- Real git operations (actual commit history, real push/pull to GitHub) — requires a git server process
- Actual code execution (running Python files) — requires a Python runtime

The plan will build the full visual/UX layer for all features with realistic simulated data for the "backend-dependent" features, making the experience feel complete.

---

## Feature 1: Command Palette (Cmd+Shift+P / F1)

**Current state:** The `⌘K Search commands...` input in the top bar does nothing.

**Implementation:**
- Wire the top bar search input (and global `Cmd+Shift+P` / `F1` key listener) to open a `CommandDialog` (using existing `cmdk` library already installed)
- The palette shows all available commands with icons and keyboard shortcuts:
  - File commands: New File, Open File, Save, Save All, Close Tab, Close All
  - Edit commands: Format Document, Toggle Comment, Find/Replace
  - View commands: Toggle Terminal, Toggle Sidebar, Split Editor Right, Toggle Minimap, Toggle Word Wrap
  - Navigation: Go to Line, Go to File (fuzzy search), Go to Symbol
  - Run: Run Code, Clear Terminal
  - Theme: Change Color Theme (opens sub-picker)
  - Extensions: Open Extensions panel
  - Source Control: Open Source Control panel, Commit Changes
- Executing a command from the palette triggers the correct action via callbacks
- File path: new `src/components/studio/editor/CommandPalette.tsx`

---

## Feature 2: Codebase-Wide Search (Cmd+Shift+F)

**Current state:** The "Search" sidebar only filters file *names*, not file *contents*.

**Implementation (replaces the current search sidebar):**
- Search input with options: Match Case (Aa), Match Whole Word (ab|), Use Regex (.*)
- Include/Exclude file pattern fields (like VS Code's `files to include / exclude`)
- Search runs across all `fileContents` values in state, returning per-file match groups
- Results displayed as a collapsible tree: filename header → list of matching lines with highlighted match text and line number
- Clicking a match opens the file and jumps to that line via `editor.revealLineInCenter(lineNumber)`
- Result count shown: "X results in Y files"
- Replace mode: secondary input + "Replace All" button that does a string replace across all files

---

## Feature 3: Source Control (Git) Panel

A completely new sidebar panel triggered by the `GitBranch` icon in the activity bar.

**UI structure (mirrors VS Code's Source Control panel exactly):**

```
SOURCE CONTROL  [✓ Commit]  [⋮]
─────────────────────────────
  Message: [Type commit message...]
  
  CHANGES  (3)
  ├── M  train_model.py
  ├── A  generated_model.py
  └── D  old_utils.py
  
  STAGED CHANGES  (1)
  └── M  config.json
```

**Features:**
- Current branch shown at top ("main") with branch switcher dropdown
- Unstaged changes list with M (modified) / A (added) / D (deleted) badges
- Stage file: click `+` next to filename
- Unstage file: click `-` in staged list
- Diff viewer: clicking a changed file opens a Monaco `DiffEditor` component (Monaco supports this natively via `import { DiffEditor } from '@monaco-editor/react'`) showing the original vs. modified content side-by-side
- Commit message input + "Commit" button (simulates commit, adds entry to log)
- Branches section: list of branches, click to "switch" (updates display), "New Branch" button
- Git log section: shows simulated commit history with author, time, message
- Sync/Push/Pull buttons in toolbar (show success toast)
- File path: new `src/components/studio/SourceControl.tsx`

---

## Feature 4: Extensions Marketplace Panel

A new panel for the Extensions activity bar icon.

**UI structure:**
```
EXTENSIONS  [🔍 Search Extensions...]
────────────────────────────────────
  INSTALLED (4)
  ├── Python  (ms-python)  ★ 75M  [✓ Enabled]
  ├── Pylance  (ms-python)  ★ 30M  [✓ Enabled]
  ├── GitLens  (eamodio)  ★ 25M  [✓ Enabled]
  └── Jupyter  (ms-toolsai)  ★ 55M  [✓ Enabled]
  
  POPULAR FOR ML/AI
  ├── GitHub Copilot  ★ 20M  [Install]
  ├── Black Formatter  ★ 5M   [Install]
  ├── isort  ★ 3M   [Install]
  ├── autoDocstring  ★ 4M   [Install]
  └── Rainbow CSV  ★ 6M   [Install]
```

**Features:**
- Search bar that filters both installed and marketplace extensions
- Each extension card shows: icon (generated from publisher initials), name, publisher, star rating, install count, description
- "Install" button → simulates install with progress spinner → moves to Installed list + shows success toast
- "Disable" / "Uninstall" on installed extensions
- Clicking an extension opens a detail view (within the panel or as a tab) showing README-style description, changelog, version history
- Category filter chips: All, Programming Languages, Linters, Formatters, Themes, AI, Debuggers
- File path: new `src/components/studio/Extensions.tsx`

---

## Feature 5: Explorer Panel Enhancements

**Current state:** Files are read-only in the tree; no right-click, no new file/folder.

**Additions:**
- Right-click context menu on any file or folder:
  - New File, New Folder, Rename, Delete, Copy Path, Reveal in Explorer
- New File button in the Explorer header (the `+` icon VS Code has)
- Inline rename: clicking Rename replaces the name with an `<input>` field
- Delete: removes from virtual file tree state
- New File: prompts for name inline, creates entry in state with empty content and opens it in the editor
- All file tree state moves into `useState` (it's currently a static `const`)

---

## Feature 6: Activity Bar Expansion

**Current state:** The left icon bar has 6 icons. We need to add new ones for the new panels.

**Updated activity bar icons (top):**
1. Explorer (Files) — existing
2. Search — updated to codebase-wide content search
3. Source Control (git icon) — NEW
4. Extensions (puzzle piece icon) — NEW
5. Model Builder — existing
6. Data Hub — existing
7. Dashboard — existing
8. Deployment — existing

This requires updating `Studio.tsx` to add two new `StudioView` values (`"git"` and `"extensions"`) and rendering the new panels.

---

## Feature 7: Monaco Native Features (Already Available, Just Needs Enabling)

These are built into Monaco but not yet configured:

- **Command Palette inside Monaco:** `Cmd+Shift+P` inside the Monaco editor already opens Monaco's built-in command palette. We need to ensure it's not being swallowed by other handlers.
- **Multiple Cursors:** Already works in Monaco (Alt+click)
- **Find & Replace in file:** `Cmd+F` and `Cmd+H` already work inside Monaco
- **Go to Line:** `Ctrl+G` already works
- **Folding:** Already works in Monaco (click the fold arrows in gutter)
- **Format Document:** `Shift+Alt+F` — works for JSON (Monaco has a built-in JSON formatter). For Python, we enable `formatOnSave` with Monaco's basic formatter.
- **Bracket matching:** Already enabled via `bracketPairColorization`
- **Word highlight:** Already works — clicking a word highlights all occurrences
- **Rename symbol:** `F2` — works within a single file
- **Peek Definition / Go to Definition:** `F12` / `Alt+F12` — works for Monaco's built-in language support
- **IntelliSense / Autocomplete:** Monaco's built-in keyword and snippet suggestions for Python already fire. We'll ensure `suggest.showKeywords: true` and `suggest.showSnippets: true` are in options.

---

## Technical Details

### New files to create:
- `src/components/studio/editor/CommandPalette.tsx` — global command palette (Cmd+Shift+P / F1)
- `src/components/studio/SourceControl.tsx` — Git panel with diff editor, staging, branches, commit log
- `src/components/studio/Extensions.tsx` — Extensions marketplace panel

### Files to modify:
- `src/components/studio/CodeEditor.tsx`:
  - Convert static `fileTree` const to `useState`
  - Add right-click context menu on files/folders
  - Add new file/folder creation (inline input)
  - Upgrade "Search" panel to codebase-wide content search (replacing filename-only search)
  - Add Monaco `DiffEditor` for showing diffs when user clicks changed files from the Git panel
  - Expose `editorRef` via prop callback so command palette can call `editor.trigger(...)` on it
  - Enable `suggest.showSnippets: true` and `quickSuggestions: true` in Monaco options

- `src/pages/Studio.tsx`:
  - Add `"git"` and `"extensions"` to the `StudioView` type
  - Add Git and Extensions icons to the activity bar
  - Wire the top-bar `⌘K` input to open the CommandPalette component
  - Add global `F1` and `Cmd+Shift+P` keyboard listener
  - Pass shared `editorRef` from CodeEditor up to Studio so CommandPalette can call editor actions

### Implementation order:
1. **Command Palette** — highest impact, touches nothing else, pure UI addition
2. **Activity bar + routing** — add git and extensions views to Studio.tsx
3. **Codebase-wide search** — upgrade the existing search panel in CodeEditor.tsx  
4. **Explorer enhancements** — convert file tree to state, add right-click menu, new file/folder
5. **Source Control panel** — new SourceControl.tsx with DiffEditor
6. **Extensions panel** — new Extensions.tsx marketplace UI
7. **Monaco options tuning** — enable all remaining built-in features (snippets, quick suggestions, etc.)
