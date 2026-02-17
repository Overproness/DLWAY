

# Fix All Non-Functional Studio Components

## Overview
This plan addresses all 10 reported issues across the Studio IDE. Every hardcoded value will become dynamic, every button will do something, and every panel will have real content.

---

## Issue 1: Code Editor is not editable + hardcoded status bar

**Current problem**: The code area is read-only `<span>` elements. The status bar shows hardcoded "Ln 24, Col 1".

**Fix**:
- Replace the code display with a `<textarea>` (styled as a code editor) that tracks content per file via a `Record<string, string>` state
- Store cursor position (line/col) dynamically using `onSelect` / `onKeyUp` events on the textarea
- Update `StatusBar` to accept props (`line`, `col`, `language`, `encoding`) passed from the active editor state
- The status bar language will change based on the active file extension (`.py` = Python, `.json` = JSON, `.csv` = CSV, etc.)

**Files changed**: `CodeEditor.tsx`, `StatusBar.tsx`, `Studio.tsx`

---

## Issue 2: RUN button does nothing + terminal tabs don't work

**Current problem**: RUN button has no onClick. Terminal tabs switch state but all show the same content.

**Fix**:
- RUN button triggers a simulated training run: clears terminal, then appends lines with `setInterval` (epoch logs appearing one by one with realistic delays)
- Each terminal tab gets its own content:
  - **Terminal**: Shows the running training output
  - **Output**: Shows model summary / print output
  - **Debug Console**: Shows debug-level messages
  - **Problems**: Shows lint-style warnings/errors (e.g., "Unused import on line 3")
  - **GitLens**: Shows simulated git blame info

**Files changed**: `CodeEditor.tsx`

---

## Issue 3: Cannot close open editor tabs

**Current problem**: The X button on tabs has `opacity-0` and never becomes visible because there's no `group` class on the parent.

**Fix**:
- Add `group` class to the tab button wrapper
- Change the X icon to always be visible (with hover highlight) so users can clearly close tabs

**Files changed**: `CodeEditor.tsx`

---

## Issue 4: Search files doesn't work

**Current problem**: The search input in the sidebar (when `showSearch=true`) is just a static input that does nothing.

**Fix**:
- Add search state and filter the file tree based on the query
- Show matching files with highlighted match text
- Clicking a search result opens the file in the editor
- Show "No results" when nothing matches

**Files changed**: `CodeEditor.tsx`

---

## Issue 5: Model Builder allows absurd values (e.g., 131283819313901890389013 units)

**Current problem**: Input fields for layer config have no validation.

**Fix**:
- Add min/max constraints per config key:
  - `units`: 1-10000
  - `filters`: 1-2048
  - `kernel_size`: 1-11
  - `pool_size`: 1-5
  - `batch_size`: 1-1024
  - `rate`: 0.0-1.0 (already a slider)
  - `momentum`: 0.0-1.0
- Use `type="number"` with `min`/`max` attributes
- Clamp values on blur to prevent out-of-range entries
- Show a small validation hint below fields that are out of range

**Files changed**: `ModelBuilder.tsx`

---

## Issue 6: Model Builder is click-only, not true drag-and-drop

**Current problem**: Layers are added via "+" buttons only. Nodes cannot be repositioned on the canvas.

**Fix**:
- Make layer palette items draggable with `draggable` attribute and `onDragStart`
- Make the canvas a drop target with `onDragOver`/`onDrop` that calculates drop position and inserts the layer at that index
- Make existing nodes on the canvas draggable to reorder them (drag a node up/down to change its position in the sequence)
- Visual feedback: show a drop indicator line between nodes when dragging over the canvas
- Keep the "+" buttons as an alternative method

**Files changed**: `ModelBuilder.tsx`

---

## Issue 7: Preprocessing doesn't work (nothing happens)

**Current problem**: Checking preprocessing ops and clicking "Apply" does nothing visible.

**Fix**:
- Add processing state (loading spinner on the Apply button)
- After a simulated delay, visually transform the data grid:
  - **Normalize**: Scale numeric columns to [0, 1] range and update the displayed values
  - **Fill Missing Values**: Insert some NaN values into the sample data, then replace them with column means on apply
  - **Tokenize**: Add a text column to sample data, show tokenized output
  - **One-Hot Encode**: Show expanded binary columns for the "label" column
- Show a success toast after preprocessing completes
- Show a "Preprocessed" badge on the toolbar after operations are applied

**Files changed**: `DataHub.tsx`

---

## Issue 8: Account panel is empty

**Fix**: Build a real Account panel with:
- Profile card: Avatar (JD initials), name "Jane Doe", email, "Pro Plan" badge
- Usage stats: API calls, storage used, models trained (with progress bars)
- Recent activity list (last 5 actions with timestamps)
- Connected services section (GitHub, Google linked status)
- "Sign Out" button

**Files changed**: `Studio.tsx` (new component rendered inline or a new `AccountPanel.tsx`)

---

## Issue 9: Model isn't exported (Deployment export buttons do nothing)

**Current problem**: Export buttons are static.

**Fix**:
- Each export button triggers a simulated export flow:
  1. Button changes to "Exporting..." with a spinner
  2. After 2-3 seconds, shows a success state with a download link
  3. Actually generates and downloads a small JSON file containing the model architecture (from the Model Builder's node state, or a mock if none configured)
- The Static Website option generates a simple HTML string with embedded mock TF.js code and triggers a `.html` file download
- Show toast notification on export completion

**Files changed**: `Deployment.tsx`

---

## Issue 10: Settings panel is empty

**Fix**: Build a Settings panel with:
- **Editor Settings**: Font size slider (12-24px), tab size toggle (2/4 spaces), word wrap toggle, minimap toggle, line numbers toggle
- **Theme**: Theme selector (System/Dark/Light) using the existing `useTheme` hook
- **AI Settings**: Auto-complete toggle, suggestion delay slider
- **Keyboard Shortcuts**: Table showing key bindings (Cmd+S Save, Cmd+R Run, Cmd+K Command Palette, etc.)
- All settings stored in state (no persistence needed)

**Files changed**: `Studio.tsx` (new component rendered inline or a new `SettingsPanel.tsx`)

---

## Technical Details

### New files to create:
- `src/components/studio/AccountPanel.tsx`
- `src/components/studio/SettingsPanel.tsx`

### Files to modify:
- `src/components/studio/CodeEditor.tsx` (editable code, RUN simulation, tab close fix, search)
- `src/components/studio/StatusBar.tsx` (dynamic props)
- `src/components/studio/ModelBuilder.tsx` (validation, drag-and-drop reorder)
- `src/components/studio/DataHub.tsx` (preprocessing simulation)
- `src/components/studio/Deployment.tsx` (export simulation + file download)
- `src/pages/Studio.tsx` (wire up StatusBar props, render Account/Settings panels)

### Implementation order:
1. StatusBar dynamic props + Studio wiring
2. CodeEditor fixes (editable, tabs, search, RUN, terminal tabs)
3. ModelBuilder (validation + drag-and-drop)
4. DataHub preprocessing
5. Deployment exports
6. Account and Settings panels

