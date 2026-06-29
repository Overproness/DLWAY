# PROJECT.md — Dashboard Visual Editor Architecture

## 1. Overview

The **Visual Editor** is a drag‑and‑drop dashboard builder inside the Studio application.  
Users can place multiple charts on a free‑form canvas, bind data columns to each chart, customise their appearance (colours, labels, tooltips), and export the entire dashboard as a PNG image.

Behind the scenes, every chart is rendered by a pure **D3.js** code snippet inside a sandboxed `<iframe>`.  
The D3 code is generated dynamically from user‑defined configurations (chart type, selected fields, style options).  
This means the same D3 templates used in the **code editor** are also available in the visual editor – no duplicated chart logic.

The system is built with **React** + **TypeScript**, using **D3 v7** (loaded via CDN inside iframes), **react‑rnd** for draggable/resizable widgets, and **react‑colorful** for smooth colour pickers.

---

## 2. Folder Structure

```
src/components/studio/
├── chart-registry/
│   └── index.ts                # All supported chart types, categories, icons
├── d3-templates/               # (Legacy) Code editor templates – used only in code mode
│   ├── index.ts                # Aggregates template strings by key
│   ├── kpi.ts
│   ├── tabular.ts
│   └── ...                     # Other categories (comparison, distribution, …)
├── dashboard/                  # All visual‑editor components
│   ├── CanvasWidget.tsx        # Draggable/resizable widget (Rnd container)
│   ├── ChartArea.tsx           # Renders the D3 chart inside an iframe
│   ├── ChartTypePalette.tsx    # Left sidebar – draggable list of chart types
│   ├── FieldList.tsx           # Left sidebar – available dimensions & measures
│   ├── Shelf.tsx               # Drop zones for “Columns” and “Rows”
│   ├── MarksPanel.tsx          # Right sidebar – chart type, opacity, bar size, custom palette
│   ├── types.ts                # Core TypeScript interfaces (Widget, Shelf, Marks, …)
│   └── chartGenerators/        # D3 code generators used by ChartArea
│       ├── index.ts            # Maps chart type keys → generator functions
│       ├── types.ts            # VisualChartConfig, ChartDataRow, ChartGenerator type
│       ├── theme.ts            # Shared palette, D3 snippet builders
│       ├── comparison.ts       # Column, bar, line, combo, clustered, bullet
│       ├── composition.ts      # Stacked bar/column, area, treemap, donut, funnel, waterfall
│       ├── distribution.ts     # Histogram, boxplot, scatter, packed bubble, circle view
│       ├── geographic.ts       # Symbol map, choropleth, density map, polygon map
│       ├── kpi.ts              # Card, multi‑row card, KPI, gauge, table, matrix
│       ├── relationship.ts     # Heatmap, highlight table, gantt, decomposition tree
│       └── placeholders.ts     # Stubs for Shape Map, Azure Maps, etc.
└── Dashboard.tsx               # Main container – state, canvas, side panels
```

---

## 3. Key Concepts

### 3.1 Chart generation pipeline

1. User drops dimensions / measures onto the **Shelf** of a selected widget.
2. The widget’s configuration (chart type, fields, marks) is stored in a `DashboardWidget` object.
3. Inside `Dashboard.tsx`, we aggregate raw dataset rows into `chartData` (grouped by the first dimension column, summed measures).
4. `ChartArea` component receives `chartData`, `chartType`, `measureKeys`, marks, and custom palette.
5. It calls `getGenerator(chartType)` from `chartGenerators/index.ts` to obtain a **generator function**.
6. The generator returns a string of D3 JavaScript code that uses the provided data, dimensions, and styles.
7. `ChartArea` injects this code into an `<iframe>` `srcdoc`, along with the D3 library. The iframe renders the chart in a sandbox.

### 3.2 Visual vs Code mode

The `Dashboard.tsx` previously supported two modes: **visual** (drag‑and‑drop) and **code** (Monaco editor + D3 preview).  
The current implementation focuses on the **visual mode with a canvas** and multiple widgets. The code mode is still accessible via a toggle but is not the primary user flow.

### 3.3 Widget system

A **widget** represents one chart instance. Each widget has:

- `id` – unique identifier
- `chartType` – key from `CHART_REGISTRY`
- `shelves` – selected `columns` (dimensions/measures) and `rows` (measures)
- `marks` – visual options: `barSize`, `opacity`, `showLabels`, `showTooltip`
- `customPalette` – optional user‑defined array of hex colours
- `x`, `y`, `width`, `height` – canvas position and size (for free‑form layout)

Widgets are rendered as `react‑rnd` components, allowing drag and resize.

---

## 4. File‑by‑File Description

### 4.1 `chart-registry/index.ts`

Defines all available chart types in one place.

```typescript
export type ChartCategory = "comparison" | "distribution" | "composition" | …;
export interface ChartTypeMeta {
  key: string;           // unique id (e.g. "column", "donut")
  label: string;         // human-readable name
  category: ChartCategory;
  templateKey: string;   // key into D3_TEMPLATES (code editor)
  iconName: string;      // Lucide icon name
  description: string;   // tooltip text
}

export const CHART_REGISTRY: ChartTypeMeta[] = [ … 40+ entries … ];

// Helper functions:
export function getAllChartTypes(): ChartTypeMeta[];
export function chartsByCategory(cat: ChartCategory): ChartTypeMeta[];

export const CHART_CATEGORIES = [ … ];   // readonly array of categories
```

Used by:
- `ChartTypePalette` to list draggable chart types.
- `MarksPanel` to populate the chart‑type dropdown.
- `CanvasWidget` to display the chart name in its title bar.

### 4.2 `d3-templates/` (Legacy)

These files contain **hard‑coded D3 code strings** for the code editor.  
They are no longer used by the visual editor but remain for the “Code” mode.

- `d3-templates/index.ts`: `D3_TEMPLATES` record mapping template keys to `{ label, code, dataHint }`.
- `d3-templates/kpi.ts`: Exports strings like `card`, `multi_row_card`, `kpi`, `gauge`.
- `d3-templates/tabular.ts`: Exports `table`, `matrix`, `highlight_table`.

Other files (`comparison.ts`, `distribution.ts`, etc.) follow the same pattern but were not shown in the conversation.

### 4.3 `dashboard/types.ts`

Core types used across the dashboard:

```typescript
export type ChartType = …;   // union of all chart registry keys (e.g. "column" | "bar" | …)

export interface Field {
  name: string;
  type: "dimension" | "measure";
  id: string;
}

export interface ShelfState {
  columns: Field[];
  rows: Field[];
}

export interface MarksConfig {
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
}

export interface DashboardWidget {
  id: string;
  chartType: ChartType;
  shelves: ShelfState;
  marks: MarksConfig;
  customPalette?: string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DashboardFilters { … }   // segment & region toggles (not fully utilised)
```

### 4.4 `dashboard/ChartArea.tsx`

**Purpose**: Render a single chart inside an iframe using D3.

**Props**:
- `data` – aggregated chart data (e.g. `[{ name: "West", Sales: 5000 }, …]`)
- `measureKeys` – list of measure field names
- `chartType` – registry key
- `barSize`, `opacity`, `showLabels`, `showTooltip` – marks options
- `hasConfig` – whether enough fields are placed to render
- `rawRecords` – raw dataset rows (for scatter plots, maps)
- `customPalette` – optional hex colour array
- `width`, `height` – container pixel dimensions (passed from widget)

**Key logic**:
- Calls `getGenerator(chartType)` from `chartGenerators/index.ts`.
- Builds a `VisualChartConfig` with all settings.
- Generates D3 code string.
- Constructs an iframe `srcdoc` that loads D3 and executes the code.
- If no config, shows a “Drop fields” placeholder.

**Important note**: The iframe is sandboxed (`sandbox="allow-scripts"`) and isolated. This means the chart cannot interact with the parent page except via postMessage (not currently used).

### 4.5 `dashboard/CanvasWidget.tsx`

**Purpose**: Wraps `ChartArea` in a draggable and resizable container (`react‑rnd`).

**Props**: widget object, selection state, event handlers for select/remove/resize/drag, chart data.

**Key behaviour**:
- Uses `Rnd` with `dragHandleClassName="widget-drag-handle"` so only the title bar can drag, not the iframe.
- Title bar shows the chart type name (from registry) and a delete button.
- On resize/drag stop, it calls `onResizeStop` and `onDragStop` to update the widget’s dimensions/position in the parent state.
- Selected state is visualised with a `ring-2 ring-primary` border.

### 4.6 `dashboard/ChartTypePalette.tsx`

**Purpose**: Left sidebar showing all chart types grouped by category, each draggable to the canvas.

- Uses `CHART_REGISTRY` and `CHART_CATEGORIES`.
- Each item sets `draggable="true"` and `onDragStart` sets the data transfer with the chart key as `"application/chart-type"`.
- Styled as a compact list with category headers.

### 4.7 `dashboard/FieldList.tsx`

**Purpose**: Shows available dimensions and measures from the dataset. Fields can be dragged to the shelf.

- Receives `dimensions` and `measures` arrays (derived from dataset headers).
- Renders each field with a drag icon and type indicator (accent for dimension, primary for measure).

### 4.8 `dashboard/Shelf.tsx`

**Purpose**: Drop zones for “Columns” and “Rows”. Accepts dragged fields.

- Displays current fields as removable badges.
- `onDrop` parses the dragged field JSON and adds it to the appropriate shelf.
- `acceptType` prop can restrict to “dimension” or “measure”.

### 4.9 `dashboard/MarksPanel.tsx`

**Purpose**: Right sidebar for adjusting chart‑specific visual properties.

**Props**:
- `marks: MarksConfig`
- `customPalette?: string[]`
- `chartType: ChartType`
- `onMarksChange`, `onPaletteChange`, `onFiltersChange`

**Controls**:
- Chart type selector (dropdown grouped by category).
- Bar size slider (only shown for column/bar charts).
- Opacity slider.
- **Custom palette** – 8 colour swatches with a smooth `react‑colorful` picker (popover) and hex input. Only one picker open at a time via `openPickerIndex` state.
- Show labels / tooltip checkboxes.
- Segment / region filter toggles (if dataset provides them).

### 4.10 `chartGenerators/` – D3 Code Generators

These are the **engine** that produces the D3 JavaScript for every chart type.

#### `types.ts`
```typescript
export interface VisualChartConfig {
  measureKeys: string[];
  groupByKey: string | null;
  colorKey?: string | null;
  sizeKey?: string | null;
  labelKey?: string | null;
  barSize?: number;
  opacity?: number;
  showLabels?: boolean;
  showTooltip?: boolean;
  isDark?: boolean;
  palette?: string[];         // custom colours passed from MarksPanel
}

export interface ChartDataRow {
  name: string;
  [key: string]: string | number;   // measures are numbers, others strings
}

export type ChartGenerator = (
  data: ChartDataRow[],
  rawRecords: Record<string, unknown>[],
  config: VisualChartConfig
) => string;   // returns D3 code
```

#### `theme.ts`
- Exports `DEFAULT_PALETTE` and `paletteSnippet(custom?: string[])` that generates `const COLORS = […]` D3 code.
- Also contains colour constants like `TEXT_DIM`, `GRID_DASH`, etc., used by generators.

#### `index.ts`
- Maps every `chartType` key from `CHART_REGISTRY` to a generator function.
- Example:
  ```typescript
  "column": comparison.column,
  "donut": composition.donut,
  ...
  ```
- Exports `getGenerator(key)`.

#### Individual generator files (e.g. `comparison.ts`, `composition.ts`, …)

Each file exports multiple `ChartGenerator` functions (e.g. `column`, `bar`, `line`, …).  
They all follow the same pattern:

1. Accept aggregated `data` (already grouped), `rawRecords` (for scatter/map), and `config`.
2. Build a D3 code string that:
   - Sets `const data = …` and `const keys = …`.
   - Defines margins, SVG group, scales, axes, grid lines.
   - Draws the main shapes (rects, circles, paths) using D3 join.
   - Applies the colour palette, opacity, labels.
   - If `showTooltip` is true, includes a tooltip div snippet.
3. Return the code string (using template literals with backticks).

**Key generators**:

- `comparison.ts`: `column`, `bar` (horizontal), `clusteredColumn`, `clusteredBar`, `line`, `dualLine`, `combo`, `bullet`.
- `composition.ts`: `stackedColumn`, `stackedBar100`, `stackedColumn100`, `area`, `treemap`, `donut`, `ribbon`, `funnel`, `waterfall`.
- `distribution.ts`: `histogram`, `boxplot`, `scatter`, `packedBubble`, `circleView`, `sideBySideCircle`.
- `geographic.ts`: `symbolMap`, `choropleth`, `densityMap`, `polygonMap`.
- `kpi.ts`: `card`, `multiRowCard`, `kpi`, `gauge`, `table`, `matrix` (table/matrix are here as they are data presentation, not visualisations).
- `relationship.ts`: `heatmap`, `highlightTable`, `gantt`, `decompositionTree`.

#### `placeholders.ts`
- Contains stub generators for charts not yet fully implemented (Shape Map, Azure Maps, Key Influencers, Q&A Visual, Smart Narrative). They just show a “coming soon” message.

### 4.11 `Dashboard.tsx`

**Main container** – orchestrates the whole visual editor.

**State**:
- `widgets: DashboardWidget[]` – all widgets on the canvas.
- `selectedId: string | null` – which widget is currently active (shows shelves, marks).
- `filters: DashboardFilters` – (unused) segment/region filters.

**Key functions**:
- `addWidget(chartType, x, y)` – creates a new widget and adds to canvas.
- `removeWidget(id)` – deletes a widget.
- `updateWidget(id, updater)` – immutably updates a widget’s properties.
- `handleCanvasDrop(e)` – reads the chart type from the drag event and places a new widget at drop coordinates.
- `handleShelfDrop(shelf, field)` – adds a field to the selected widget’s shelf.
- `handleShelfRemove(shelf, fieldId)` – removes a field.
- `updateMarks(marks)` – updates the selected widget’s marks.
- `updatePalette(palette)` – updates custom colour palette.
- `getWidgetChartData(widget)` – aggregates raw dataset records into chart‑ready `{ name, …measure }` objects, using the widget’s shelf configuration.
- `exportCanvas()` – uses `html-to-image` to capture the canvas div as a PNG and trigger download.

**Layout**:
- Left: `ChartTypePalette` (always visible).
- Center: Optionally `FieldList` and `Shelves` (only when a widget is selected), then the `Canvas` area (id `"dashboard-canvas"`) where `CanvasWidget` components are positioned absolutely using `react‑rnd`.
- Right: `MarksPanel` (only when a widget is selected).
- Floating export button (visible when widgets exist).

**Widget selection logic**:
- Clicking a `CanvasWidget` selects it (sets `selectedId`).
- Clicking on empty canvas area does not deselect (to deselect, the user must click the “X” on a widget or select another widget).
- When a widget is selected, its shelves, marks, and field list are displayed for editing.

---

## 5. Interaction Flow

1. **User loads the dashboard** with a dataset (e.g. Superstore).  
   The dataset headers are analysed: numeric columns → “measures”, others → “dimensions”.

2. **Adding a chart**:  
   Drag a chart type from the `ChartTypePalette` to the canvas.  
   A new `DashboardWidget` is created with default position, size, and empty shelves.

3. **Binding data**:  
   Select a widget (click on it).  
   The `FieldList` and `Shelves` appear.  
   Drag a dimension (e.g. “Region”) to the **Columns** shelf and a measure (e.g. “Sales”) to the **Rows** shelf.  
   The widget immediately updates, `getWidgetChartData` runs, and `ChartArea` generates new D3 code. The iframe reloads with the chart.

4. **Customising appearance**:  
   With the widget selected, the `MarksPanel` shows its options.  
   Change opacity, toggle labels, adjust bar size, or pick custom colours.  
   The D3 code regenerates and the iframe updates.

5. **Arranging the dashboard**:  
   Drag the title bar of any widget to reposition it.  
   Drag the edges to resize.  
   The D3 code inside the iframe uses the widget’s `width` and `height`, so the chart scales accordingly.

6. **Exporting**:  
   Click the “Export PNG” button. The entire canvas (including all widgets) is captured as an image and downloaded.

---

## 6. State Management

All state is **local React state** inside `Dashboard.tsx`. There is no global store or persistence layer (yet).  
Widgets are stored as an array; updates are immutable (`setWidgets(prev => prev.map(...))`).

The **selected widget** is derived from `selectedId`; this drives the visibility of the field list, shelves, and marks panel.

`getWidgetChartData` is a **memoised callback** that recomputes only when the dataset or widget shelves change.

The D3 code string inside `ChartArea` is also **memoised** with dependencies on the chart data, type, and marks.

---

## 7. Notes on Current Limitations and Planned Changes

**Current limitations**:

- The D3 charts are **static inside iframes** – they do not support rich interactions like hover tooltips, click selection, or keyboard navigation.
- The scrollable container with dynamic width (for bar charts) is not yet implemented; all charts use fixed viewBox dimensions equal to the widget size.
- The marks panel is still limited to opacity, bar size, labels, and tooltips. Axis customisation, sort options, and filters are not available.
- The canvas does not have a grid/snap, and z‑ordering is basic.
- No undo/redo.

**Planned refactoring (as discussed)**:

- Move each chart type into its own folder (`chartGenerators/bar/`, `chartGenerators/line/`, etc.) with shared modules for scrolling, tooltips, axis, interaction, export, and accessibility.
- Enhance D3 renderers to produce interactive charts: hover tooltips, bar highlighting, selection, keyboard navigation, top‑N filtering, sort controls, colour modes, and inline title editing.
- Add a more sophisticated marks panel that can adjust axes, add reference lines, annotations, and other Tableau‑like features.
- Keep the same pipeline (config → generator → iframe), so the transition will be backward‑compatible.

This document serves as a reference for developers working on the visual editor.