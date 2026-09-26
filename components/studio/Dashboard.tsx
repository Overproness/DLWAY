import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Download, Copy, X, Plus,Pencil,Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import { toPng } from "html-to-image";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { MarksPanel } from "./dashboard/MarksPanel";
import { ChartTypePalette } from "./dashboard/ChartTypePalette";
import { CanvasWidget } from "./dashboard/CanvasWidget";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import { useTheme } from "@/hooks/use-theme";
import type { DataSource, SharedDataset } from "@/lib/dataHub/types";
import { DataHubCell, DataRegistry, CursorDataSource } from "@/lib/dataHub/types";
import type {
  DashboardWidget,
  Field,
  DashboardFilters,
  DashboardPage,
  FilterCondition,
  CrossFilterState,
  DrillthroughContext,
  DashboardBookmark,
  DashboardStory,
  CalculatedField,
  AggFn,
  ShelfRole,
  DashboardParameter,
} from "./dashboard/types";
import { DEFAULT_MARKS, createDashboardPage, createFilterId, createShelfState, createCalculatedFieldId, SINGLE_FIELD_SHELVES, createParameterId, createStoryId } from "./dashboard/types";
import { augmentRecordsWithCalculatedFields, calculatedFieldColumnId } from "./dashboard/calculatedFields";
import { aggregateValues } from "./dashboard/aggFns";
import { ParametersPanel } from "./dashboard/ParametersPanel";
import { getShelfSlots, SIZE_CHART_TYPES } from "./dashboard/shelfConfig";
import {
  aggregateCursorDataset,
  AggregateResult,
} from "./dashboard/aggregateCursor";
import { aggregateDatabaseDataset } from "@/components/studio/dashboard/aggregate";
import { useAccountStore } from "@/lib/account-store";
import { applyRowFilters, applyTopNFilters, conditionsForWidget, getDistinctValues } from "./dashboard/filterEngine";
import { FiltersShelf } from "./dashboard/FiltersShelf";
import { BookmarksPanel } from "./dashboard/BookmarksPanel";
import { StoryPanel } from "./dashboard/StoryPanel";
import { loadDashboardDocument, saveDashboardDocument } from "@/lib/dashboard-store";
import { PipelineRefreshBanner } from "@/components/studio/dashboard/PipelineRefreshBanner";
import { DashboardDataVersions } from "@/components/studio/dashboard/DashboardDataVersions";
import { useDatasetPins, usePinnedSources } from "@/components/studio/dashboard/datasetPins";

const NO_DATASET = "__none__";

function inlineToShared(
  source: Extract<DataSource, { access: "inline" }>,
): SharedDataset {
  return {
    name: source.name,
    headers: source.headers,
    rows: source.rows,
    records: source.records,
  };
}

async function cursorToShared(
  source: Extract<DataSource, { access: "cursor" }>,
  sampleSize = 5000,
): Promise<SharedDataset> {
  const cursor = await openCursorForSource(source);
  const rows = await cursor.getSampleRows(sampleSize);
  const records = rows.map((row) => {
    const rec: Record<string, DataHubCell> = {};
    cursor.headers.forEach((h, i) => {
      rec[h] = row[i];
    });
    return rec;
  });
  return { name: source.name, headers: cursor.headers, rows, records };
}

function detectColType(
  dataset: SharedDataset,
  header: string,
): "float64" | "str" | "mixed" {
  // Blank/missing cells are excluded from the ratio (not just from the numerator) — a real-world
  // CSV column like Latitude/Longitude that's numeric everywhere it HAS a value but has a handful
  // of blank rows (missing geodata, trailing empty rows, …) used to count every blank against the
  // numeric ratio and fall all the way to "str", silently reclassifying it as a dimension — which
  // then made it undroppable on any measure-only shelf well (e.g. Azure Map's Latitude/Longitude,
  // scatter's X/Y) even though downstream aggregation already treats blanks as 0/ignorable
  // (`Number(row[m]) || 0`) everywhere else.
  const vals = dataset.records
    .map((r) => r[header])
    .filter((v) => v !== "" && v != null);
  if (vals.length === 0) return "str";
  const numericCount = vals.filter(
    (v) => typeof v === "number" || !isNaN(Number(v)),
  ).length;
  if (numericCount === vals.length) return "float64";
  if (numericCount === 0) return "str";
  return "str";
}

/** Year-like integer columns (e.g. "year", or a plain 4-digit-year column
 *  regardless of name) read as fully numeric via detectColType, but they're
 *  a category/date axis, not something to SUM — Tableau/Power BI both treat
 *  them as a discrete field by default. Caught here so e.g. Gapminder's
 *  "year" lands in Dimensions and can be dropped straight onto a Columns/
 *  Rows well without the user having to manually flip its type first. */
function looksLikeYearColumn(dataset: SharedDataset, header: string): boolean {
  if (/\byear\b/i.test(header)) return true;
  const vals = dataset.records.map((r) => r[header]).filter((v) => v !== "" && v != null);
  if (vals.length === 0) return false;
  return vals.every((v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1000 && n <= 2100;
  });
}

// ── PNG export helpers ────────────────────────────────────────────────────
// Each chart tile renders inside a sandboxed, cross-origin iframe (see
// ChartArea.tsx's <iframe sandbox="allow-scripts">, deliberately without
// allow-same-origin so generated D3 code can never touch the parent page).
// html-to-image (used for the rest of the canvas — widget chrome, native
// controls like Slicer/Button) can't rasterize a cross-origin iframe's
// content at all; that's the browser's same-origin policy, not something a
// library option can work around. So each iframe is asked directly (via
// postMessage) to hand back its own content as a self-contained SVG image —
// see ChartArea.tsx's "dlway-capture" listener — which is then drawn on top
// of the base screenshot at that iframe's exact on-canvas position.
interface ChartCapture {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function requestChartCapture(iframe: HTMLIFrameElement, canvasRect: DOMRect): Promise<ChartCapture | null> {
  const win = iframe.contentWindow;
  if (!win) return Promise.resolve(null);
  const rect = iframe.getBoundingClientRect();
  return new Promise((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== win) return;
      const data = e.data as { source?: string; type?: string; dataUrl?: string } | undefined;
      if (data?.source !== "dlway-chart" || data?.type !== "capture-result") return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(
        data.dataUrl
          ? { dataUrl: data.dataUrl, x: rect.left - canvasRect.left, y: rect.top - canvasRect.top, width: rect.width, height: rect.height }
          : null,
      );
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resolve(null);
    }, 2000);
    window.addEventListener("message", onMessage);
    win.postMessage("dlway-capture", "*");
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image failed to load"));
    img.src = src;
  });
}

async function compositeChartCaptures(
  base: HTMLImageElement,
  captures: ChartCapture[],
  scale: number,
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = base.width;
  canvas.height = base.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return base.src;
  ctx.drawImage(base, 0, 0);
  for (const capture of captures) {
    try {
      const img = await loadImageElement(capture.dataUrl);
      ctx.drawImage(img, capture.x * scale, capture.y * scale, capture.width * scale, capture.height * scale);
    } catch {
      // Leave this tile's blank area from the base screenshot as-is.
    }
  }
  return canvas.toDataURL("image/png");
}

const CANVAS_ID = "dashboard-canvas";

// Chart types whose natural unit is a raw row (a point, a value, a distribution)
// rather than a value summed per dimension member. These can render with just
// measures dropped — no Columns dimension required — using a sample of the
// widget's raw records instead of a grouped aggregate.
// (boxplot is deliberately excluded — a box plot's whole point is quartiles
// *per group*, so it always needs a real Columns dimension to group by.)
const ROW_LEVEL_CHART_TYPES = new Set([
  "scatter",
  "scatter-plot",
  "histogram",
  "packed-bubble",
  "azure-maps",
]);
// card/kpi/gauge have no Columns well at all (shelfConfig.ts) — a single
// aggregate value/target, summed (or averaged/etc. per measure) across every
// row regardless of grouping. Handled separately from ROW_LEVEL_CHART_TYPES
// below since that path samples to ROW_LEVEL_SAMPLE_SIZE raw rows, which
// would silently truncate a KPI/gauge total on a dataset bigger than the cap.
const NO_DIMENSION_CHART_TYPES = new Set(["card", "kpi", "gauge"]);
const ROW_LEVEL_SAMPLE_SIZE = 5000;

// Resolves any shelf field bound to a list-kind parameter (Field.paramId) to that parameter's
// current value before data is read — a "Measure" parameter listing Sales/Profit/Quantity lets
// the user swap which column drives a chart without re-dragging fields. Applied once, at the
// single entry point every aggregation branch in computeWidgetChartData reads shelves from, so
// none of those branches need their own parameter-awareness.
function resolveWidgetShelvesForParams(widget: DashboardWidget, parameters: DashboardParameter[]): DashboardWidget {
  const hasParamField = (Object.keys(widget.shelves) as ShelfRole[]).some((role) =>
    widget.shelves[role].some((f) => f.paramId),
  );
  if (!hasParamField) return widget;
  const resolveField = (f: Field): Field => {
    if (!f.paramId) return f;
    const param = parameters.find((p) => p.id === f.paramId);
    if (!param || param.kind !== "list") return f;
    const value = String(param.currentValue);
    return { ...f, id: value, name: value, calc: false };
  };
  const resolveList = (fields: Field[]) => fields.map(resolveField);
  return {
    ...widget,
    shelves: {
      columns: resolveList(widget.shelves.columns),
      rows: resolveList(widget.shelves.rows),
      color: resolveList(widget.shelves.color),
      size: resolveList(widget.shelves.size),
      shape: resolveList(widget.shelves.shape),
      detail: resolveList(widget.shelves.detail),
      tooltip: resolveList(widget.shelves.tooltip),
      playAxis: resolveList(widget.shelves.playAxis),
    },
  };
}


interface DashboardViewProps {
  dataRegistry: DataRegistry;
}

export function DashboardView({ dataRegistry }: DashboardViewProps) {
  // ── Persistence — restore a previously-saved dashboard for this project, if
  // any (see lib/dashboard-store.ts). NOT read via a useState lazy initializer:
  // this component is server-rendered for the initial HTML (it's "use client"
  // but still SSR'd, per Next.js default), and localStorage doesn't exist on
  // the server — a lazy initializer reading it would make the very first
  // client render's state differ from what the server sent, which is exactly
  // a React hydration mismatch. So every piece of state below still starts at
  // the same SSR-safe default it always did, and gets hydrated afterward in
  // an effect further down (which only ever runs client-side, after mount —
  // by definition too late to affect the server-rendered HTML).

  const { resolvedTheme } = useTheme();
  // The dashboard can be held on one version of a dataset (see dashboard/datasetPins.ts); everything below draws from `sources`.
  const { pins: datasetPins, setPin: setDatasetPin } = useDatasetPins();
  const sources = usePinnedSources(dataRegistry.sources, datasetPins);
  // ── Multi-dashboard pages ────────────────────────────────────────────────────
  // Each page owns its own widgets + filters; everything else (dataset cache,
  // aggregation cache, field-type overrides) is shared across pages since it's
  // keyed by widget/dataset id, which stay globally unique.
  const [pages, setPages] = useState<DashboardPage[]>(() => [createDashboardPage("Dashboard 1")]);
  const [activePageId, setActivePageId] = useState<string>(() => pages[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Dashboard-tab rename / drill-through-config / delete dialogs (replace
  // window.prompt/window.confirm so they match the rest of the app's UI).
  const [renameTarget, setRenameTarget] = useState<DashboardPage | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [drillthroughTarget, setDrillthroughTarget] = useState<DashboardPage | null>(null);
  const [drillthroughValue, setDrillthroughValue] = useState("");
  const [deletePageTarget, setDeletePageTarget] = useState<DashboardPage | null>(null);
  // Right rail tab — Format (MarksPanel) vs Filters (FiltersShelf), its own
  // dedicated pane instead of a cramped row squeezed under the shelves.
  const [rightPanelTab, setRightPanelTab] = useState<"format" | "filters">("format");
  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0];
  const widgets = activePage.widgets;
  const filters = activePage.filters;

  const setWidgets = useCallback(
    (updater: DashboardWidget[] | ((prev: DashboardWidget[]) => DashboardWidget[])) => {
      setPages((prev) =>
        prev.map((p) =>
          p.id === activePageId
            ? { ...p, widgets: typeof updater === "function" ? (updater as (w: DashboardWidget[]) => DashboardWidget[])(p.widgets) : updater }
            : p,
        ),
      );
    },
    [activePageId],
  );

  const setFilters = useCallback(
    (updater: DashboardFilters | ((prev: DashboardFilters) => DashboardFilters)) => {
      setPages((prev) =>
        prev.map((p) =>
          p.id === activePageId
            ? { ...p, filters: typeof updater === "function" ? (updater as (f: DashboardFilters) => DashboardFilters)(p.filters) : updater }
            : p,
        ),
      );
    },
    [activePageId],
  );

  // ── Filters (visual/page scope), cross-filtering, drill-through, bookmarks ──
  // All-pages-scoped filter conditions live outside any single page.
  const [globalFilters, setGlobalFilters] = useState<FilterCondition[]>([]);

  const setFilterConditionsForPage = useCallback(
    (pageId: string, updater: (prev: FilterCondition[]) => FilterCondition[]) => {
      setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, filterConditions: updater(p.filterConditions) } : p)));
    },
    [],
  );

  const addFilterCondition = useCallback(
    (condition: Omit<FilterCondition, "id">) => {
      setFilterConditionsForPage(activePageId, (prev) => [...prev, { ...condition, id: createFilterId() }]);
    },
    [activePageId, setFilterConditionsForPage],
  );

  const updateFilterCondition = useCallback(
    (id: string, updater: (c: FilterCondition) => FilterCondition) => {
      const inPage = activePage.filterConditions.some((c) => c.id === id);
      if (inPage) {
        setFilterConditionsForPage(activePageId, (prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
      } else {
        setGlobalFilters((prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
      }
    },
    [activePage.filterConditions, activePageId, setFilterConditionsForPage],
  );

  const removeFilterCondition = useCallback(
    (id: string) => {
      setFilterConditionsForPage(activePageId, (prev) => prev.filter((c) => c.id !== id));
      setGlobalFilters((prev) => prev.filter((c) => c.id !== id));
    },
    [activePageId, setFilterConditionsForPage],
  );

  const setCrossFilter = useCallback(
    (pageId: string, crossFilter: CrossFilterState | null) => {
      setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, crossFilter } : p)));
    },
    [],
  );

  const setDrillthroughFields = useCallback((pageId: string, fields: string[]) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, drillthroughFields: fields } : p)));
  }, []);

  // Ephemeral "you drilled through here" state — powers the Back pill.
  const [drillthroughContext, setDrillthroughContext] = useState<DrillthroughContext | null>(null);

  const [bookmarks, setBookmarks] = useState<DashboardBookmark[]>([]);

  // ── Stories (ordered bookmark sequences with captions — see types.ts) ──────
  const [stories, setStories] = useState<DashboardStory[]>([]);
  const addStory = useCallback((name: string) => {
    setStories((prev) => [...prev, { id: createStoryId(), name, pointBookmarkIds: [] }]);
  }, []);
  const updateStory = useCallback((id: string, updater: (s: DashboardStory) => DashboardStory) => {
    setStories((prev) => prev.map((s) => (s.id === id ? updater(s) : s)));
  }, []);
  const deleteStory = useCallback((id: string) => {
    setStories((prev) => prev.filter((s) => s.id !== id));
  }, []);
  // Which story is currently playing in the StoryPlayer bar, and which step it's on.
  const [activeStory, setActiveStory] = useState<{ storyId: string; stepIndex: number } | null>(null);

  // ── Parameters (minimal: number-range/list values usable in chart titles) ──
  const [parameters, setParameters] = useState<DashboardParameter[]>([]);
  const addParameter = useCallback((p: Omit<DashboardParameter, "id">) => {
    setParameters((prev) => [...prev, { ...p, id: createParameterId() }]);
  }, []);
  const updateParameter = useCallback((id: string, updater: (p: DashboardParameter) => DashboardParameter) => {
    setParameters((prev) => prev.map((p) => (p.id === id ? updater(p) : p)));
  }, []);
  const removeParameter = useCallback((id: string) => {
    setParameters((prev) => prev.filter((p) => p.id !== id));
  }, []);
  // Only list-kind parameters make sense to bind a shelf field to (their values are candidate
  // field ids/names) — a number-range parameter binds to bin size instead, see MarksPanel.
  const listParameters = useMemo(() => parameters.filter((p) => p.kind === "list"), [parameters]);

  // Floating "Drill through to…" menu, positioned next to the widget that was
  // right-clicked (see the message listener below).
  const [drillthroughMenu, setDrillthroughMenu] = useState<{
    field: string;
    value: string | number;
    x: number;
    y: number;
  } | null>(null);

  // Bridges postMessage events from chart iframes (cross-filter clicks,
  // drill-through right-clicks — see shared/theme.ts's crossFilterEmitSnippet)
  // into page state.
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const msg = event.data;
      if (!msg || msg.source !== "dlway-chart") return;
      if (msg.type === "url-action") {
        if (typeof msg.url === "string" && msg.url) window.open(msg.url, "_blank", "noopener,noreferrer");
        return;
      }
      if (!msg.field) return;
      if (msg.type === "cross-filter") {
        const cf = activePage.crossFilter;
        const isSame =
          cf && cf.field === msg.field && String(cf.value) === String(msg.value) && cf.sourceWidgetId === msg.widgetId;
        setCrossFilter(activePageId, isSame ? null : { field: msg.field, value: msg.value, sourceWidgetId: msg.widgetId });
        setDrillthroughMenu(null);
      } else if (msg.type === "drillthrough") {
        const sourceWidget = widgets.find((w) => w.id === msg.widgetId);
        if (!sourceWidget) return;
        setDrillthroughMenu({
          field: msg.field,
          value: msg.value,
          x: Math.max(0, sourceWidget.x + sourceWidget.width - 220),
          y: sourceWidget.y + 8,
        });
      } else if (msg.type === "drilldown") {
        if (!msg.widgetId) return;
        setWidgets((prev) =>
          prev.map((w) => (w.id === msg.widgetId ? { ...w, drillPath: [...(w.drillPath ?? []), String(msg.value)] } : w)),
        );
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [activePage.crossFilter, activePageId, setCrossFilter, widgets, setWidgets]);

  const navigateDrillthrough = useCallback(
    (targetPageId: string) => {
      if (!drillthroughMenu) return;
      const { field, value } = drillthroughMenu;
      setDrillthroughContext({ field, value, returnPageId: activePageId });
      setFilterConditionsForPage(targetPageId, (prev) => [
        ...prev,
        { id: createFilterId(), field, fieldType: "dimension", op: "in", values: [value], scope: "page" },
      ]);
      setActivePageId(targetPageId);
      setSelectedId(null);
      setDrillthroughMenu(null);
    },
    [drillthroughMenu, activePageId, setFilterConditionsForPage],
  );

  const goBackFromDrillthrough = useCallback(() => {
    if (!drillthroughContext) return;
    setFilterConditionsForPage(activePageId, (prev) =>
      prev.filter(
        (c) => !(c.field === drillthroughContext.field && c.op === "in" && String(c.values?.[0]) === String(drillthroughContext.value)),
      ),
    );
    setActivePageId(drillthroughContext.returnPageId);
    setSelectedId(null);
    setDrillthroughContext(null);
  }, [drillthroughContext, activePageId, setFilterConditionsForPage]);

  const handleSlicerSelectionChange = useCallback(
    (widgetId: string, values: (string | number)[]) => {
      setWidgets((prev) => prev.map((w) => (w.id === widgetId ? { ...w, sliceSelection: values } : w)));
    },
    [setWidgets],
  );

  const captureBookmark = useCallback(
    (name: string) => {
      const sliceSelections: Record<string, (string | number)[]> = {};
      widgets.forEach((w) => {
        if (w.chartType === "slicer" && w.sliceSelection) sliceSelections[w.id] = w.sliceSelection;
      });
      const bookmark: DashboardBookmark = {
        id: createFilterId(),
        name,
        pageId: activePageId,
        filterConditions: activePage.filterConditions,
        crossFilter: activePage.crossFilter,
        sliceSelections,
        selectedWidgetId: selectedId,
      };
      setBookmarks((prev) => [...prev, bookmark]);
    },
    [widgets, activePageId, activePage.filterConditions, activePage.crossFilter, selectedId],
  );

  const applyBookmark = useCallback((b: DashboardBookmark) => {
    setPages((prev) =>
      prev.map((p) =>
        p.id === b.pageId
          ? {
              ...p,
              filterConditions: b.filterConditions,
              crossFilter: b.crossFilter,
              widgets: p.widgets.map((w) => (b.sliceSelections[w.id] ? { ...w, sliceSelection: b.sliceSelections[w.id] } : w)),
            }
          : p,
      ),
    );
    setActivePageId(b.pageId);
    setSelectedId(b.selectedWidgetId);
  }, []);

  const deleteBookmark = useCallback((id: string) => {
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
  }, []);

  const updateBookmarkCaption = useCallback((bookmarkId: string, caption: string) => {
    setBookmarks((prev) => prev.map((b) => (b.id === bookmarkId ? { ...b, caption } : b)));
  }, []);

  // Jumps the StoryPlayer bar to a given step and replays that step's bookmark.
  const goToStoryStep = useCallback(
    (storyId: string, stepIndex: number) => {
      const story = stories.find((s) => s.id === storyId);
      if (!story) return;
      const clamped = Math.max(0, Math.min(stepIndex, story.pointBookmarkIds.length - 1));
      const bookmark = bookmarks.find((b) => b.id === story.pointBookmarkIds[clamped]);
      if (bookmark) applyBookmark(bookmark);
      setActiveStory({ storyId, stepIndex: clamped });
    },
    [stories, bookmarks, applyBookmark],
  );

  const playStory = useCallback((storyId: string) => goToStoryStep(storyId, 0), [goToStoryStep]);

  const addPage = useCallback(() => {
    const page = createDashboardPage(`Dashboard ${pages.length + 1}`);
    setPages((prev) => [...prev, page]);
    setActivePageId(page.id);
    setSelectedId(null);
  }, [pages.length]);

  const duplicatePage = useCallback((id: string) => {
    setPages((prev) => {
      const src = prev.find((p) => p.id === id);
      if (!src) return prev;
      const clone: DashboardPage = {
        ...src,
        id: crypto.randomUUID(),
        name: `${src.name} copy`,
        widgets: src.widgets.map((w) => ({ ...w, id: crypto.randomUUID() })),
      };
      const idx = prev.findIndex((p) => p.id === id);
      const next = [...prev];
      next.splice(idx + 1, 0, clone);
      setActivePageId(clone.id);
      return next;
    });
    setSelectedId(null);
  }, []);

  const renamePage = useCallback((id: string, name: string) => {
    setPages((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));
  }, []);

  const removePage = useCallback(
    (id: string) => {
      setPages((prev) => {
        if (prev.length <= 1) return prev; // always keep at least one page
        const next = prev.filter((p) => p.id !== id);
        if (id === activePageId) {
          setActivePageId(next[0].id);
          setSelectedId(null);
        }
        return next;
      });
    },
    [activePageId],
  );

  const switchPage = useCallback(
    (id: string) => {
      if (id === activePageId) return;
      setActivePageId(id);
      setSelectedId(null);
    },
    [activePageId],
  );

  // Lets users fix numeric-but-categorical columns (e.g. "Year") that the
  // auto-detector below classifies as measures — keyed by dataset so the same
  // column name in different datasets can't collide.
  const [fieldTypeOverrides, setFieldTypeOverrides] = useState<Record<string, "dimension" | "measure">>({});

  // ── Calculated fields (Tableau-style formula fields, scoped per dataset) ───
  const [calculatedFields, setCalculatedFields] = useState<CalculatedField[]>([]);

  const addCalculatedField = useCallback(
    (datasetId: string, name: string, expression: string, resultType: "measure" | "dimension") => {
      setCalculatedFields((prev) => [...prev, { id: createCalculatedFieldId(), name, expression, resultType, datasetId }]);
    },
    [],
  );

  const updateCalculatedField = useCallback(
    (id: string, updates: Partial<Pick<CalculatedField, "name" | "expression" | "resultType">>) => {
      setCalculatedFields((prev) => prev.map((c) => (c.id === id ? { ...c, ...updates } : c)));
    },
    [],
  );

  const removeCalculatedField = useCallback((id: string) => {
    setCalculatedFields((prev) => prev.filter((c) => c.id !== id));
  }, []);

  // ── Persistence — restore + autosave the whole dashboard with the project ──
  // See lib/dashboard-store.ts for where this actually lives (a project
  // asset, mirrored to .dlway/visualizations/dashboard.json for disk-backed
  // folders). Every piece of state above starts at its SSR-safe default
  // (blank single page, no filters/bookmarks/etc.) — deliberately NOT read
  // from localStorage in a useState lazy initializer, because this component
  // is server-rendered for the initial HTML (it's "use client" but still
  // SSR'd) and localStorage doesn't exist on the server. Reading it in an
  // initializer would make the client's first render produce different
  // output than what the server sent, i.e. a hydration mismatch. Loading it
  // here instead, in an effect that only ever runs client-side after mount,
  // is the correct place for exactly that reason.
  useEffect(() => {
    const doc = loadDashboardDocument();
    if (!doc) return;
    /* eslint-disable react-hooks/set-state-in-effect -- restoring client-only
       persisted state post-mount (see the comment above); not something the
       component could compute during its own render without breaking SSR. */
    setPages(doc.pages);
    setActivePageId(doc.activePageId && doc.pages.some((p) => p.id === doc.activePageId) ? doc.activePageId : doc.pages[0].id);
    setGlobalFilters(doc.globalFilters ?? []);
    setBookmarks(doc.bookmarks ?? []);
    setStories(doc.stories ?? []);
    setParameters(doc.parameters ?? []);
    setFieldTypeOverrides(doc.fieldTypeOverrides ?? {});
    setCalculatedFields(doc.calculatedFields ?? []);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const skipNextAutosaveRef = useRef(true);
  useEffect(() => {
    if (skipNextAutosaveRef.current) {
      // Skip the save that would otherwise fire immediately on mount, before
      // the hydration effect above has had a chance to load anything (its
      // setState calls land on the NEXT render, re-firing this effect with
      // the real data — this only skips the very first, pre-hydration pass).
      skipNextAutosaveRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      saveDashboardDocument({
        pages,
        activePageId,
        globalFilters,
        bookmarks,
        stories,
        parameters,
        calculatedFields,
        fieldTypeOverrides,
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [pages, activePageId, globalFilters, bookmarks, stories, parameters, calculatedFields, fieldTypeOverrides]);

  // ── Multi-dataset cache ──────────────────────────────────────────────────────
  const [datasetCache, setDatasetCache] = useState<
    Record<string, SharedDataset>
  >({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [errorIds, setErrorIds] = useState<Record<string, string>>({});

  // ── Aggregation cache (cursor + database inline) ──────────────────────────
  // Declared before the dataset effect below, which clears entries when a dataset gets a new version.
  const [aggregateCache, setAggregateCache] = useState<
    Record<string, AggregateResult>
  >({});
  const [aggregating, setAggregating] = useState<Set<string>>(new Set());

  // The dataset version each cached dataset was loaded from. A dataset that gets a new version (an
  // upload, a transform, or a pipeline's dashboard refresh) is dropped from the caches below and
  // loaded again — otherwise an open dashboard would keep drawing the rows it first read.
  const loadedVersionRef = useRef<Record<string, string>>({});

  // Resolve any dataset needed by any widget (samples for inline/cursor)
  useEffect(() => {
    const neededIds = new Set(
      widgets.map((w) => w.datasetId).filter(Boolean) as string[],
    );
    const staleIds = [...neededIds].filter((id) => {
      const loaded = loadedVersionRef.current[id];
      const current = sources.find((s) => s.id === id)?.versionId;
      return !!loaded && !!current && loaded !== current && !loadingIds.has(id);
    });
    if (staleIds.length > 0) {
      for (const id of staleIds) delete loadedVersionRef.current[id];
      const staleWidgets = new Set(widgets.filter((w) => w.datasetId && staleIds.includes(w.datasetId)).map((w) => w.id));
      setDatasetCache((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !staleIds.includes(id))));
      setErrorIds((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !staleIds.includes(id))));
      setAggregateCache((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !staleWidgets.has(key.split(":")[0]))));
      return; // the state changes above re-run this effect, which then loads the new version
    }
    neededIds.forEach((id) => {
      if (datasetCache[id] || loadingIds.has(id) || errorIds[id]) return;
      const source = sources.find((s) => s.id === id);
      if (!source) return;
      if (source.versionId) loadedVersionRef.current[id] = source.versionId;
      setLoadingIds((prev) => new Set(prev).add(id));
      const resolve =
        source.access === "inline"
          ? Promise.resolve(inlineToShared(source))
          : cursorToShared(source);
      resolve
        .then((ds) => setDatasetCache((prev) => ({ ...prev, [id]: ds })))
        .catch((err) =>
          setErrorIds((prev) => ({
            ...prev,
            [id]: err instanceof Error ? err.message : String(err),
          })),
        )
        .finally(() =>
          setLoadingIds((prev) => {
            const n = new Set(prev);
            n.delete(id);
            return n;
          }),
        );
    });
  }, [widgets, sources, datasetCache, loadingIds, errorIds]);

  // Database API wrapper (same as DataHub)
  const getValidToken = useAccountStore((state) => state.getValidToken);
  const databaseApi = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T> => {
      const token = await getValidToken();
      if (!token) throw new Error("Sign in is required.");
      const res = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...(init?.headers || {}),
        },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok)
        throw new Error(body?.error || `Request failed with ${res.status}`);
      return body as T;
    },
    [getValidToken],
  );

  // Aggregate cursor or database sources when shelves are configured
  useEffect(() => {
    widgets.forEach((widget) => {
      const source = sources.find(
        (s) => s.id === widget.datasetId,
      );
      const isDbSource =
        source?.access === "inline" &&
        source.queryBacked &&
        source.connectionId &&
        source.tableRef;
      const isCursorSource = source?.access === "cursor";
      if (!source || (!isDbSource && !isCursorSource)) return;

      const groupByField = widget.shelves.columns.find(
        (f) => f.type === "dimension",
      )?.id;
      const measureFields = [
        ...widget.shelves.rows
          .filter((f) => f.type === "measure")
          .map((f) => f.id),
        ...widget.shelves.columns
          .filter((f) => f.type === "measure")
          .map((f) => f.id),
      ];
      if (!groupByField || measureFields.length === 0) return;

      const cacheKey = `${widget.id}:${groupByField}:${measureFields.join(",")}`;
      if (aggregateCache[cacheKey] || aggregating.has(cacheKey)) return;

      setAggregating((prev) => new Set(prev).add(cacheKey));

      const runAggregation = isDbSource
        ? aggregateDatabaseDataset(
            source.connectionId!,
            source.tableRef!,
            groupByField,
            measureFields,
            databaseApi,
          )
        : isCursorSource
          ? aggregateCursorDataset(
              source as CursorDataSource, // safe because we checked isCursorSource
              groupByField,
              measureFields,
              undefined,
              undefined,
            )
          : Promise.reject(new Error("Unexpected source type for aggregation"));

      runAggregation
        .then((result) =>
          setAggregateCache((prev) => ({ ...prev, [cacheKey]: result })),
        )
        .catch((err) => {
          console.error("[Dashboard] aggregation failed:", cacheKey, err);
          setErrorIds((prev) => ({
            ...prev,
            [cacheKey]: err instanceof Error ? err.message : String(err),
          }));
        })
        .finally(() =>
          setAggregating((prev) => {
            const n = new Set(prev);
            n.delete(cacheKey);
            return n;
          }),
        );
    });
  }, [widgets, sources, aggregateCache, aggregating, databaseApi]);

  // ── Selected widget & its dataset ───────────────────────────────────────────
  const selectedWidget = widgets.find((w) => w.id === selectedId);
  const selectedDataset = selectedWidget?.datasetId
    ? datasetCache[selectedWidget.datasetId]
    : null;

  // Build dimensions/measures from the selected widget's dataset (for the FieldList).
  // Year-like numeric columns auto-detect as dimensions (looksLikeYearColumn);
  // any other numeric-but-categorical column still lands as a measure by
  // default — users can flip either way via fieldTypeOverrides (FieldList's
  // convert button).
  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!selectedDataset || !selectedWidget?.datasetId)
      return { activeDimensions: [] as Field[], activeMeasures: [] as Field[] };
    const datasetId = selectedWidget.datasetId;
    const dims: Field[] = [];
    const meas: Field[] = [];
    selectedDataset.headers.forEach((h) => {
      const override = fieldTypeOverrides[`${datasetId}:${h}`];
      const autoIsMeasure = detectColType(selectedDataset, h) === "float64" && !looksLikeYearColumn(selectedDataset, h);
      const t = override ?? (autoIsMeasure ? "measure" : "dimension");
      if (t === "measure") meas.push({ name: h, type: "measure", id: h });
      else dims.push({ name: h, type: "dimension", id: h });
    });
    calculatedFields
      .filter((cf) => cf.datasetId === datasetId)
      .forEach((cf) => {
        const f: Field = { name: cf.name, type: cf.resultType, id: calculatedFieldColumnId(cf.id), calc: true };
        if (cf.resultType === "measure") meas.push(f);
        else dims.push(f);
      });
    return { activeDimensions: dims, activeMeasures: meas };
  }, [selectedDataset, selectedWidget?.datasetId, fieldTypeOverrides, calculatedFields]);

  // Selected dataset's records with calculated-field columns injected — used
  // by the Filters well's value pickers and the calc-field editor's live
  // validation sample, so both see calc fields exactly like real columns.
  const selectedDatasetAugmented = useMemo(() => {
    const datasetId = selectedWidget?.datasetId;
    if (!selectedDataset || !datasetId) return selectedDataset;
    const cfs = calculatedFields.filter((cf) => cf.datasetId === datasetId);
    if (cfs.length === 0) return selectedDataset;
    return { ...selectedDataset, records: augmentRecordsWithCalculatedFields(selectedDataset.records, cfs) };
  }, [selectedDataset, selectedWidget?.datasetId, calculatedFields]);

  // Full-dataset scans for the Marks panel's sort-by-value dropdowns —
  // memoized so they only re-run when the relevant dimension/color field or
  // the dataset itself changes, not on every unrelated Dashboard re-render
  // while the Format tab happens to be open.
  const sortFieldValues = useMemo(() => {
    const dimField = selectedWidget?.shelves.columns.find((f) => f.type === "dimension")?.id;
    if (!dimField || !selectedDatasetAugmented) return [];
    return getDistinctValues(selectedDatasetAugmented.records, dimField, 500);
  }, [selectedWidget, selectedDatasetAugmented]);
  const columnSortFieldValues = useMemo(() => {
    const colorField = selectedWidget?.shelves.color[0]?.id;
    if (!colorField || !selectedDatasetAugmented) return [];
    return getDistinctValues(selectedDatasetAugmented.records, colorField, 500);
  }, [selectedWidget, selectedDatasetAugmented]);

  const handleToggleFieldType = useCallback(
    (field: Field) => {
      if (!selectedWidget?.datasetId) return;
      const key = `${selectedWidget.datasetId}:${field.name}`;
      const nextType = field.type === "dimension" ? "measure" : "dimension";
      setFieldTypeOverrides((prev) => ({ ...prev, [key]: nextType }));
    },
    [selectedWidget],
  );

  // ── Widget manipulation ──────────────────────────────────────────────────────
  const addWidget = useCallback(
    (chartType: string, x: number, y: number) => {
      const newWidget: DashboardWidget = {
        id: crypto.randomUUID(),
        chartType: chartType as DashboardWidget["chartType"],
        shelves: createShelfState(),
        marks: { ...DEFAULT_MARKS },
        customPalette: undefined,
        datasetId: dataRegistry.activeId, // default to currently active dataset
        x,
        y,
        width: 320,
        height: 280,
      };
      setWidgets((prev) => [...prev, newWidget]);
      setSelectedId(newWidget.id);
    },
    [dataRegistry.activeId, setWidgets],
  );

  const removeWidget = useCallback(
    (id: string) => {
      setWidgets((prev) => prev.filter((w) => w.id !== id));
      // Clear aggregate cache entries for this widget
      setAggregateCache((prev) => {
        const next = { ...prev };
        Object.keys(next).forEach((k) => {
          if (k.startsWith(`${id}:`)) delete next[k];
        });
        return next;
      });
      if (selectedId === id) setSelectedId(null);
    },
    [selectedId, setWidgets],
  );

  const updateWidget = useCallback(
    (id: string, updater: (w: DashboardWidget) => DashboardWidget) => {
      setWidgets((prev) => prev.map((w) => (w.id === id ? updater(w) : w)));
    },
    [setWidgets],
  );

  // Breadcrumb "back" — truncates a widget's drill-down path to its first `toLevel` entries
  // (0 = fully reset to the top hierarchy level).
  const handleDrillUp = useCallback(
    (widgetId: string, toLevel: number) => {
      updateWidget(widgetId, (w) => ({ ...w, drillPath: (w.drillPath ?? []).slice(0, toLevel) }));
    },
    [updateWidget],
  );

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const chartKey = e.dataTransfer.getData("application/chart-type");
    if (!chartKey) return;
    const canvas = document.getElementById(CANVAS_ID);
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - 160;
    const y = e.clientY - rect.top - 30;
    addWidget(chartKey, Math.max(0, x), Math.max(0, y));
  };

  // ── Shelf & Marks handlers ──────────────────────────────────────────────────
  const handleShelfDrop = useCallback(
    (shelf: ShelfRole, field: Field, originShelf?: ShelfRole) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => {
        // Dragged from another shelf (not FieldList) — move instead of copy,
        // so a field can be dragged straight from e.g. Columns to Tooltip.
        const shelves =
          originShelf && originShelf !== shelf
            ? { ...w.shelves, [originShelf]: w.shelves[originShelf].filter((f) => f.id !== field.id) }
            : w.shelves;
        return {
          ...w,
          shelves: {
            ...shelves,
            // Legend/Size/Shape are single-field shelves — a new drop replaces the old one.
            [shelf]: SINGLE_FIELD_SHELVES.has(shelf)
              ? [field]
              : shelves[shelf].some((f) => f.id === field.id)
                ? shelves[shelf]
                : [...shelves[shelf], field],
          },
        };
      });
    },
    [selectedId, updateWidget],
  );

  const handleShelfRemove = useCallback(
    (shelf: ShelfRole, fieldId: string) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({
        ...w,
        shelves: {
          ...w.shelves,
          [shelf]: w.shelves[shelf].filter((f) => f.id !== fieldId),
        },
      }));
    },
    [selectedId, updateWidget],
  );

  // Changes a measure field's aggregation function (Sum/Average/Count/…) —
  // scans every shelf since the same field could in principle live on more
  // than one (e.g. Rows and Columns for a scatter's x/y measures).
  const handleShelfAggChange = useCallback(
    (fieldId: string, agg: AggFn) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => {
        const applyAgg = (fields: Field[]) => fields.map((f) => (f.id === fieldId ? { ...f, agg } : f));
        return {
          ...w,
          shelves: {
            ...w.shelves,
            columns: applyAgg(w.shelves.columns),
            rows: applyAgg(w.shelves.rows),
            size: applyAgg(w.shelves.size),
          },
        };
      });
    },
    [selectedId, updateWidget],
  );

  // Binds/unbinds a shelf field to a list-kind parameter — scans every shelf for the same
  // reason handleShelfAggChange does (a field can live on more than one shelf role).
  const handleShelfParamChange = useCallback(
    (fieldId: string, paramId: string | undefined) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => {
        const applyParam = (fields: Field[]) => fields.map((f) => (f.id === fieldId ? { ...f, paramId } : f));
        return {
          ...w,
          shelves: {
            columns: applyParam(w.shelves.columns),
            rows: applyParam(w.shelves.rows),
            color: applyParam(w.shelves.color),
            size: applyParam(w.shelves.size),
            shape: applyParam(w.shelves.shape),
            detail: applyParam(w.shelves.detail),
            tooltip: applyParam(w.shelves.tooltip),
            playAxis: applyParam(w.shelves.playAxis),
          },
        };
      });
    },
    [selectedId, updateWidget],
  );

  const updateMarks = useCallback(
    (marks: DashboardWidget["marks"]) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({ ...w, marks }));
    },
    [selectedId, updateWidget],
  );

  const updatePalette = useCallback(
    (palette: string[] | undefined) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({ ...w, customPalette: palette }));
    },
    [selectedId, updateWidget],
  );

  const updateCustomBackground = useCallback(
    (bg: { url: string; opacity: number } | undefined) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({ ...w, customBackground: bg }));
    },
    [selectedId, updateWidget],
  );

  const updateWidgetPosition = useCallback(
    (id: string, pos: { x: number; y: number }) => {
      updateWidget(id, (w) => ({ ...w, x: pos.x, y: pos.y }));
    },
    [updateWidget],
  );

  const updateWidgetSize = useCallback(
    (id: string, size: { width: number; height: number }) => {
      updateWidget(id, (w) => ({
        ...w,
        width: size.width,
        height: size.height,
      }));
    },
    [updateWidget],
  );

  // Every condition that should apply to a given widget's data: its own visual
  // filters + this page's filters + all-pages filters + the page's active
  // cross-filter (unless this widget is the one that produced it) + any
  // slicer widgets on the page (a slicer filters everything except itself).
  // Cross-filter/slicer conditions are dropped for widgets whose dataset
  // doesn't even have that field — otherwise an unrelated widget on the same
  // page would render empty (every row fails an "is one of" match against a
  // column it doesn't have) instead of simply being unaffected.
  const effectiveConditionsFor = useCallback(
    (widget: DashboardWidget): FilterCondition[] => {
      const base = conditionsForWidget(widget.id, activePage.filterConditions, globalFilters);
      const widgetHeaders = widget.datasetId ? datasetCache[widget.datasetId]?.headers : undefined;
      const hasField = (field: string) => !widgetHeaders || widgetHeaders.includes(field);

      const extra: FilterCondition[] = [];
      const cf = activePage.crossFilter;
      if (cf && cf.sourceWidgetId !== widget.id && hasField(cf.field)) {
        extra.push({ id: "__cross_filter__", field: cf.field, fieldType: "dimension", op: "in", values: [cf.value], scope: "page" });
      }
      for (const w of widgets) {
        if (w.chartType !== "slicer" || w.id === widget.id) continue;
        const boundField = w.shelves.columns[0];
        const field = boundField?.id;
        if (!field || !w.sliceSelection || w.sliceSelection.length === 0 || !hasField(field)) continue;
        if (boundField.type === "measure" && w.sliceSelection.length === 2) {
          const [lo, hi] = w.sliceSelection as number[];
          extra.push({ id: `__slicer_${w.id}_gte__`, field, fieldType: "measure", op: "gte", numValue: lo, scope: "page" });
          extra.push({ id: `__slicer_${w.id}_lte__`, field, fieldType: "measure", op: "lte", numValue: hi, scope: "page" });
        } else {
          extra.push({ id: `__slicer_${w.id}__`, field, fieldType: "dimension", op: "in", values: w.sliceSelection, scope: "page" });
        }
      }
      return [...base, ...extra];
    },
    [activePage.filterConditions, activePage.crossFilter, globalFilters, widgets, datasetCache],
  );

  // ── Chart data per widget ────────────────────────────────────────────────────
  const computeWidgetChartData = useCallback(
    (rawWidget: DashboardWidget) => {
      const widget = resolveWidgetShelvesForParams(rawWidget, parameters);
      const source = sources.find(
        (s) => s.id === widget.datasetId,
      );
      // Drill-down (treemap/matrix): when Columns holds 2+ dimension fields, they form an
      // outer->inner hierarchy. drillPath (already-selected values at each shallower level)
      // picks which level is actively grouped-by, and constrains rows to that branch — distinct
      // from drill-through, which is a separate whole-page navigation (see DrillthroughContext).
      const hierarchyDims = widget.shelves.columns.filter((f) => f.type === "dimension");
      const drillPath = widget.drillPath ?? [];
      const activeLevel = Math.min(drillPath.length, Math.max(hierarchyDims.length - 1, 0));
      const groupByField = hierarchyDims[activeLevel]?.id;
      const measureFieldObjs = [
        ...widget.shelves.rows.filter((f) => f.type === "measure"),
        ...widget.shelves.columns.filter((f) => f.type === "measure"),
      ];
      const measureFields = measureFieldObjs.map((f) => f.id);
      const aggFor = (id: string): AggFn => measureFieldObjs.find((f) => f.id === id)?.agg ?? "sum";

      if (measureFields.length === 0) {
        return { chartData: [], measureKeys: measureFields, hasConfig: false };
      }

      const drillConditions: FilterCondition[] = drillPath.slice(0, activeLevel).map((value, i) => ({
        id: `__drilldown_${i}__`,
        field: hierarchyDims[i].id,
        fieldType: "dimension",
        op: "in",
        values: [value],
        scope: "visual",
      }));
      const conditions = [...effectiveConditionsFor(widget), ...drillConditions];

      // No dimension in Columns — card/kpi/gauge have no Columns well at all
      // (single aggregate value/target over the whole dataset); row-level
      // chart types (scatter, histogram, packed-bubble) render one mark per
      // raw record instead. Everything else still needs a dimension.
      if (!groupByField) {
        if (NO_DIMENSION_CHART_TYPES.has(widget.chartType)) {
          const ds = widget.datasetId ? datasetCache[widget.datasetId] : null;
          if (!ds) {
            return { chartData: [], measureKeys: measureFields, hasConfig: false };
          }
          const dsRecords = augmentRecordsWithCalculatedFields(
            ds.records,
            calculatedFields.filter((cf) => cf.datasetId === widget.datasetId),
          );
          const filteredRecords = applyRowFilters(dsRecords, conditions);
          const vals: Record<string, number> = {};
          measureFields.forEach((m) => {
            vals[m] = aggregateValues(
              filteredRecords.map((row) => Number(row[m]) || 0),
              aggFor(m),
            );
          });
          return { chartData: [{ name: "Total", ...vals }], measureKeys: measureFields, hasConfig: true };
        }
        if (!ROW_LEVEL_CHART_TYPES.has(widget.chartType)) {
          return { chartData: [], measureKeys: measureFields, hasConfig: false };
        }
        const ds = widget.datasetId ? datasetCache[widget.datasetId] : null;
        if (!ds) {
          return { chartData: [], measureKeys: measureFields, hasConfig: false };
        }
        const dsRecords = augmentRecordsWithCalculatedFields(
          ds.records,
          calculatedFields.filter((cf) => cf.datasetId === widget.datasetId),
        );
        const filteredRecords = applyRowFilters(dsRecords, conditions);
        const sizeField = widget.shelves.size[0];
        const colorField = widget.shelves.color[0];
        const shapeField = widget.shelves.shape[0];
        const detailField = widget.shelves.detail[0];
        const tooltipFields = widget.shelves.tooltip;
        const playAxisField = widget.shelves.playAxis[0];

        // Tableau/Power BI semantics: any *dimension* on Color/Shape/Detail
        // raises the mark's level of detail. Color=Continent with nothing
        // else present aggregates every measure down to one mark per
        // continent (not one per raw row) — only an empty Color/Shape/Detail
        // keeps the chart at true row-level, one mark per record. Play Axis
        // (e.g. Year) is included the same way so each animation frame gets
        // its own aggregated row, but it's tracked separately from the other
        // three below since it must NEVER end up composited into a mark's
        // identity/name — that would break frame-to-frame point continuity.
        const lodFieldsMap = new Map<string, Field>();
        [colorField, shapeField, detailField, playAxisField].forEach((f) => {
          if (f && f.type === "dimension") lodFieldsMap.set(f.id, f);
        });
        const lodFields = Array.from(lodFieldsMap.values());

        if (SIZE_CHART_TYPES.has(widget.chartType) && lodFields.length > 0) {
          const groups = new Map<
            string,
            { keyParts: Record<string, string>; values: Record<string, number[]>; firstRow: Record<string, unknown> }
          >();
          for (const row of filteredRecords) {
            const keyParts: Record<string, string> = {};
            lodFields.forEach((f) => {
              keyParts[f.id] = String(row[f.id] ?? "");
            });
            const groupKey = lodFields.map((f) => keyParts[f.id]).join("␟");
            if (!groups.has(groupKey)) groups.set(groupKey, { keyParts, values: {}, firstRow: row });
            const g = groups.get(groupKey)!;
            measureFields.forEach((m) => {
              (g.values[m] ??= []).push(Number(row[m]) || 0);
            });
            if (sizeField) (g.values[sizeField.id] ??= []).push(Number(row[sizeField.id]) || 0);
            tooltipFields.forEach((f) => {
              if (f.type === "measure") (g.values[f.id] ??= []).push(Number(row[f.id]) || 0);
            });
          }
          const chartData = Array.from(groups.values())
            .slice(0, ROW_LEVEL_SAMPLE_SIZE)
            .map((g) => {
              const vals: Record<string, number | string> = {};
              measureFields.forEach((m) => {
                vals[m] = aggregateValues(g.values[m] ?? [], aggFor(m));
              });
              if (sizeField) vals[sizeField.id] = aggregateValues(g.values[sizeField.id] ?? [], sizeField.agg ?? "sum");
              lodFields.forEach((f) => {
                vals[f.id] = g.keyParts[f.id];
              });
              tooltipFields.forEach((f) => {
                vals[f.id] = f.type === "measure" ? aggregateValues(g.values[f.id] ?? [], f.agg ?? "sum") : String(g.firstRow[f.id] ?? "");
              });
              const name = detailField
                ? g.keyParts[detailField.id]
                : colorField && colorField.type === "dimension"
                  ? g.keyParts[colorField.id]
                  : lodFields.filter((f) => f.id !== playAxisField?.id).map((f) => g.keyParts[f.id]).join(" / ") ||
                    g.keyParts[playAxisField?.id ?? ""];
              return { name, ...vals };
            });
          return { chartData, measureKeys: measureFields, hasConfig: true };
        }

        // No dimension anywhere on Color/Shape/Detail — true row-level, one
        // mark per raw record (uncommon: usually means the chart isn't
        // encoding any category yet).
        const extraFieldIds = Array.from(
          new Set(
            [sizeField?.id, colorField?.id, shapeField?.id, detailField?.id, ...tooltipFields.map((f) => f.id)].filter(
              Boolean,
            ) as string[],
          ),
        );
        const chartData = filteredRecords
          .slice(0, ROW_LEVEL_SAMPLE_SIZE)
          .map((row, i) => {
            const vals: Record<string, number | string> = {};
            measureFields.forEach((m) => {
              vals[m] = Number(row[m]) || 0;
            });
            extraFieldIds.forEach((f) => {
              if (f === sizeField?.id) {
                vals[f] = Number(row[f]) || 0;
                return;
              }
              const raw = row[f];
              vals[f] = typeof raw === "number" ? raw : String(raw ?? "");
            });
            const name = detailField ? String(row[detailField.id] ?? `Row ${i + 1}`) : `Row ${i + 1}`;
            return { name, ...vals };
          });
        return { chartData, measureKeys: measureFields, hasConfig: true };
      }

      const isDbSource =
        source?.access === "inline" &&
        source.queryBacked &&
        source.connectionId &&
        source.tableRef;

      // Cursor or database (query-backed) source — use aggregated result.
      // NOTE: filters/slicers/cross-filtering only apply to in-browser (inline)
      // datasets for now — the streaming aggregators below don't yet accept
      // filter predicates, so cursor/DB-backed visuals stay unfiltered.
      if (source?.access === "cursor" || isDbSource) {
        const cacheKey = `${widget.id}:${groupByField}:${measureFields.join(",")}`;
        const result = aggregateCache[cacheKey];
        if (!result) {
          return {
            chartData: [],
            measureKeys: measureFields,
            hasConfig: false,
          }; // still aggregating
        }
        return {
          chartData: applyTopNFilters(result.chartData, conditions),
          measureKeys: measureFields,
          hasConfig: true,
        };
      }

      // Inline source (non‑query) — use pre-loaded datasetCache
      const dsRaw = widget.datasetId ? datasetCache[widget.datasetId] : null;
      if (!dsRaw) return { chartData: [], measureKeys: [], hasConfig: false };
      const dsRawRecords = augmentRecordsWithCalculatedFields(
        dsRaw.records,
        calculatedFields.filter((cf) => cf.datasetId === widget.datasetId),
      );
      const ds = { ...dsRaw, records: applyRowFilters(dsRawRecords, conditions) };

      // Legend/Color shelf — pivot a second dimension into series, à la Tableau's
      // Color shelf. Only the first measure is used (matching how Tableau's own
      // color-encoded charts work: one measure, broken down by the color field).
      // Boxplot/violin are exempt: they compute their own per-category stats
      // straight from rawRecords (boxplot also uses Color as a secondary
      // grouping dimension) — pivoting here would corrupt `data`.
      const colorField =
        widget.chartType === "boxplot" || widget.chartType === "violin" ? undefined : widget.shelves.color[0]?.id;
      if (colorField) {
        const measureField = measureFields[0];
        const agg = aggFor(measureField);
        const colorTotalValues = new Map<string, number[]>();
        const pivoted = new Map<string, Map<string, number[]>>();
        for (const row of ds.records) {
          const catKey = String(row[groupByField] ?? "");
          const colorKey = String(row[colorField] ?? "");
          const v = Number(row[measureField]) || 0;
          if (!pivoted.has(catKey)) pivoted.set(catKey, new Map());
          const catRow = pivoted.get(catKey)!;
          if (!catRow.has(colorKey)) catRow.set(colorKey, []);
          catRow.get(colorKey)!.push(v);
          if (!colorTotalValues.has(colorKey)) colorTotalValues.set(colorKey, []);
          colorTotalValues.get(colorKey)!.push(v);
        }
        // Cap to the top N color values by total so a high-cardinality field
        // (e.g. a free-text column) doesn't explode into hundreds of series.
        const topColorKeys = Array.from(colorTotalValues.entries())
          .map(([k, vals]) => [k, aggregateValues(vals, agg)] as const)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([k]) => k);
        const chartData = Array.from(pivoted.entries()).map(([name, vals]) => {
          const row: Record<string, number> = {};
          topColorKeys.forEach((k) => {
            row[k] = aggregateValues(vals.get(k) ?? [], agg);
          });
          return { name, ...row };
        });
        return { chartData: applyTopNFilters(chartData, conditions), measureKeys: topColorKeys, hasConfig: true };
      }

      const grouped = new Map<string, Record<string, number[]>>();
      for (const row of ds.records) {
        const key = String(row[groupByField] ?? "");
        if (!grouped.has(key)) {
          const init: Record<string, number[]> = {};
          measureFields.forEach((m) => {
            init[m] = [];
          });
          grouped.set(key, init);
        }
        const g = grouped.get(key)!;
        measureFields.forEach((m) => {
          g[m].push(Number(row[m]) || 0);
        });
      }

      const chartData = Array.from(grouped.entries()).map(([name, valsByMeasure]) => {
        const row: Record<string, number> = {};
        measureFields.forEach((m) => {
          row[m] = aggregateValues(valsByMeasure[m], aggFor(m));
        });
        return { name, ...row };
      });

      return { chartData: applyTopNFilters(chartData, conditions), measureKeys: measureFields, hasConfig: true };
    },
    [datasetCache, aggregateCache, sources, effectiveConditionsFor, calculatedFields, parameters],
  );

  // computeWidgetChartData re-groups/re-aggregates a widget's full dataset —
  // it used to run fresh for every widget on every render (hover, selection,
  // an unrelated widget being dragged, ...), which for an inline dataset
  // means re-scanning every row each time. Widgets render in a widgets.map()
  // loop, so a real per-item useMemo isn't available (hooks can't run a
  // variable number of times) — this is a manual memo cache keyed by widget
  // id instead. The cache key covers everything the computation actually
  // reads: the widget's chart-relevant config (chart type, dataset id,
  // shelves — deliberately excluding x/y/w/h, so dragging or resizing a
  // widget doesn't invalidate its own cached data), the effective filter
  // conditions, and the identity of the three large shared structures the
  // computation closes over. A miss just falls through to the exact
  // original computation, so a wrong/stale cache key can only cost a
  // redundant recompute — never wrong chart data.
  const chartDataMemoRef = useRef<
    Map<
      string,
      {
        fp: string;
        datasetCache: typeof datasetCache;
        aggregateCache: typeof aggregateCache;
        calculatedFields: typeof calculatedFields;
        result: ReturnType<typeof computeWidgetChartData>;
      }
    >
  >(new Map());

  const getWidgetChartData = useCallback(
    (widget: DashboardWidget) => {
      const fp = JSON.stringify({
        chartType: widget.chartType,
        datasetId: widget.datasetId,
        shelves: widget.shelves,
        conditions: effectiveConditionsFor(widget),
        // Included so a parameter-bound shelf field (Field.paramId) actually invalidates the
        // cache when the parameter's current value changes, not just when shelves themselves do.
        paramValues: parameters.map((p) => p.currentValue),
        drillPath: widget.drillPath,
      });
      const cached = chartDataMemoRef.current.get(widget.id);
      if (
        cached &&
        cached.fp === fp &&
        cached.datasetCache === datasetCache &&
        cached.aggregateCache === aggregateCache &&
        cached.calculatedFields === calculatedFields
      ) {
        return cached.result;
      }
      const result = computeWidgetChartData(widget);
      chartDataMemoRef.current.set(widget.id, { fp, datasetCache, aggregateCache, calculatedFields, result });
      return result;
    },
    [computeWidgetChartData, effectiveConditionsFor, datasetCache, aggregateCache, calculatedFields, parameters],
  );

  // `widget.shelves.tooltip.map(f => f.id)` below would otherwise allocate a
  // new array every render even when the tooltip shelf hasn't changed, which
  // defeats both CanvasWidget's memo and ChartArea's own d3Code useMemo
  // (tooltipFields sits in its dependency array) — same cache-by-id idiom as
  // chartDataMemoRef above, keyed on the joined field ids instead of a
  // computed fingerprint since that's cheap and exact here.
  const tooltipFieldsCacheRef = useRef<Map<string, { key: string; ids: string[] }>>(new Map());
  const getTooltipFields = useCallback((widget: DashboardWidget): string[] => {
    const ids = widget.shelves.tooltip.map((f) => f.id);
    const key = ids.join(",");
    const cached = tooltipFieldsCacheRef.current.get(widget.id);
    if (cached && cached.key === key) return cached.ids;
    tooltipFieldsCacheRef.current.set(widget.id, { key, ids });
    return ids;
  }, []);

  // ── Export ──────────────────────────────────────────────────────────────────
  const exportCanvas = async () => {
    const node = document.getElementById(CANVAS_ID);
    if (!node) return;
    try {
      // skipFonts avoids html-to-image scanning every stylesheet in the
      // document to embed web fonts — including cross-origin ones it has no
      // CORS access to (Google Fonts, the Monaco editor CDN CSS, VSCode's
      // codicon font), which throws a SecurityError reading `cssRules` and
      // was breaking the export entirely. The dashboard canvas itself only
      // ever uses system/UI fonts, so there's nothing worth embedding anyway.
      // backgroundColor reads the canvas's own computed background instead
      // of a hardcoded color, so the export matches the app's actual
      // light/dark theme rather than always exporting on a dark fill.
      const backgroundColor = getComputedStyle(node).backgroundColor || undefined;
      const canvasRect = node.getBoundingClientRect();

      // Ask every chart iframe for its own content in parallel with the base
      // screenshot — see the ChartCapture helpers above for why this is
      // necessary (html-to-image can't see inside them at all).
      const iframes = Array.from(node.querySelectorAll("iframe"));
      const [baseDataUrl, captureResults] = await Promise.all([
        toPng(node, { backgroundColor, skipFonts: true }),
        Promise.all(iframes.map((iframe) => requestChartCapture(iframe, canvasRect))),
      ]);
      const captures = captureResults.filter((c): c is ChartCapture => c !== null);

      const base = await loadImageElement(baseDataUrl);
      // toPng renders at devicePixelRatio by default, so its output pixel
      // size doesn't match the CSS-pixel rects captures were measured in.
      const scale = base.width / (canvasRect.width || base.width);
      const finalDataUrl = captures.length ? await compositeChartCaptures(base, captures, scale) : baseDataUrl;

      // Matches --studio-bg's actual light/dark values (app/globals.css) — html-to-image
      // rasterizes a cloned node and doesn't reliably resolve `var()` for this option,
      // so the two theme colors are inlined rather than reading the CSS custom property.
      const exportBackground =
        resolvedTheme === "dark" ? "hsl(240, 10%, 3%)" : "hsl(240, 8%, 97%)";
      const dataUrl = await toPng(node, { backgroundColor: exportBackground });
      const link = document.createElement("a");
      link.download = "dashboard.png";
      link.href = finalDataUrl;
      link.click();
    } catch (error) {
      console.error("Export failed:", error);
    }
  };

  const isSelected = !!selectedWidget;

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex overflow-hidden h-full">
      {/* Left: Chart type palette — always visible */}
      <ChartTypePalette />

      {/* FieldList — always in DOM, width animates in/out */}
      <div
        className="flex-shrink-0 overflow-hidden transition-all duration-200 ease-in-out h-full"
        style={{
          width: isSelected ? "13rem" : "0px",
          opacity: isSelected ? 1 : 0,
        }}
      >
        <div className="w-52 h-full">
          <FieldList
            dimensions={activeDimensions}
            measures={activeMeasures}
            onDragStart={() => {}}
            onToggleType={handleToggleFieldType}
            calculatedFields={calculatedFields.filter((cf) => cf.datasetId === selectedWidget?.datasetId)}
            sampleRows={selectedDatasetAugmented?.records.slice(0, 50) ?? []}
            onSaveCalculatedField={(existing, name, expression, resultType) => {
              if (!selectedWidget?.datasetId) return;
              if (existing) updateCalculatedField(existing.id, { name, expression, resultType });
              else addCalculatedField(selectedWidget.datasetId, name, expression, resultType);
            }}
            onDeleteCalculatedField={removeCalculatedField}
          />
        </div>
      </div>

      {/* Center: Shelves + Canvas */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 h-full">
        <PipelineRefreshBanner />
        <DashboardDataVersions
          datasetIds={[...new Set(widgets.map((w) => w.datasetId).filter((id): id is string => !!id))]}
          pins={datasetPins}
          setPin={setDatasetPin}
        />
        {/* Dataset picker bar — affects the selected widget */}
        <div className="flex-shrink-0 flex items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Dataset
          </span>
          <Select
            value={selectedWidget?.datasetId ?? NO_DATASET}
            disabled={!selectedId}
            onValueChange={(value) => {
              const newId = value === NO_DATASET ? null : value;
              if (!selectedId) return;
              updateWidget(selectedId, (w) => ({
                ...w,
                datasetId: newId,
                shelves: createShelfState(),
              }));
            }}
          >
            <SelectTrigger className="h-7 text-xs min-w-[160px]">
              <SelectValue placeholder="No dataset" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_DATASET}>No dataset</SelectItem>
              {sources.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                  {s.access === "cursor"
                    ? ` (${s.totalRows.toLocaleString()} rows)`
                    : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectedId &&
            selectedWidget?.datasetId &&
            loadingIds.has(selectedWidget.datasetId) && (
              <span className="text-[11px] text-muted-foreground">
                Loading…
              </span>
            )}
          {selectedId &&
            selectedWidget?.datasetId &&
            errorIds[selectedWidget.datasetId] && (
              <span className="text-[11px] text-destructive">
                {errorIds[selectedWidget.datasetId]}
              </span>
            )}
          {/* Aggregation status for cursor or database sources */}
          {selectedWidget?.datasetId &&
            !loadingIds.has(selectedWidget.datasetId) &&
            !errorIds[selectedWidget.datasetId] &&
            (() => {
              const source = sources.find(
                (s) => s.id === selectedWidget.datasetId,
              );
              const isDbSource =
                source?.access === "inline" &&
                source.queryBacked &&
                source.connectionId &&
                source.tableRef;
              const isCursorSource = source?.access === "cursor";
              if (!isDbSource && !isCursorSource) return null;

              const groupByField = selectedWidget?.shelves.columns.find(
                (f) => f.type === "dimension",
              )?.id;
              const measureFields = [
                ...(selectedWidget?.shelves.rows
                  .filter((f) => f.type === "measure")
                  .map((f) => f.id) ?? []),
                ...(selectedWidget?.shelves.columns
                  .filter((f) => f.type === "measure")
                  .map((f) => f.id) ?? []),
              ];
              const cacheKey =
                groupByField && measureFields.length
                  ? `${selectedWidget.id}:${groupByField}:${measureFields.join(",")}`
                  : null;
              const isAggregating = cacheKey && aggregating.has(cacheKey);
              const aggResult = cacheKey ? aggregateCache[cacheKey] : null;
              if (isAggregating) {
                return (
                  <span className="text-[11px] text-primary">Aggregating…</span>
                );
              }
              if (aggResult) {
                return (
                  <span className="text-[11px] text-muted-foreground/70">
                    Aggregated {aggResult.rowsProcessed.toLocaleString()} rows.
                  </span>
                );
              }
              return null;
            })()}
        </div>

        {/* Shelves — always in DOM, max-height animates in/out */}
        <div
          className="flex-shrink-0 transition-all duration-200 ease-in-out overflow-y-auto"
          style={{
            maxHeight: isSelected ? "20rem" : "0px",
            opacity: isSelected ? 1 : 0,
          }}
        >
          <div className="border-b border-studio-border bg-studio-panel">
            {getShelfSlots(selectedWidget?.chartType).map((slot) => (
              <div key={slot.role} className="border-b border-studio-border" title={slot.hint}>
                <Shelf
                  label={slot.label}
                  shelfRole={slot.role}
                  fields={selectedWidget?.shelves[slot.role] ?? []}
                  onDrop={(f, origin) => handleShelfDrop(slot.role, f, origin)}
                  onRemove={(id) => handleShelfRemove(slot.role, id)}
                  onChangeAgg={handleShelfAggChange}
                  acceptType={slot.acceptType}
                  parameters={listParameters}
                  onChangeParam={handleShelfParamChange}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Canvas */}
        <div
          id={CANVAS_ID}
          className="flex-1 relative overflow-auto bg-studio-bg"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleCanvasDrop}
          onClick={() => {
            setSelectedId(null);
            setDrillthroughMenu(null);
          }}
          style={{ minHeight: 400 }}
        >
          {widgets.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground pointer-events-none">
              <div className="text-center">
                <p className="text-sm">Drag a chart type here</p>
                <p className="text-xs text-muted-foreground/60 mt-1">
                  from the left panel
                </p>
              </div>
            </div>
          )}
          {widgets.map((widget) => {
            const { chartData, measureKeys, hasConfig } =
              getWidgetChartData(widget);
            const widgetDataset = widget.datasetId
              ? datasetCache[widget.datasetId]
              : null;
            // Pass aggregation status per widget
            const source = sources.find(
              (s) => s.id === widget.datasetId,
            );
            const isDbSource =
              source?.access === "inline" &&
              source.queryBacked &&
              source.connectionId &&
              source.tableRef;
            const isCursor = source?.access === "cursor";
            // Hierarchy-aware: with 2+ dimension fields on Columns, the active level is
            // whichever one drillPath hasn't already selected a value for (see the identical
            // derivation in computeWidgetChartData, which this must stay consistent with).
            const hierarchyDims = widget.shelves.columns.filter((f) => f.type === "dimension");
            const activeLevel = Math.min((widget.drillPath ?? []).length, Math.max(hierarchyDims.length - 1, 0));
            const groupByField = hierarchyDims[activeLevel]?.id;
            const measureFields = [
              ...widget.shelves.rows
                .filter((f) => f.type === "measure")
                .map((f) => f.id),
              ...widget.shelves.columns
                .filter((f) => f.type === "measure")
                .map((f) => f.id),
            ];
            const cacheKey =
              (isCursor || isDbSource) && groupByField && measureFields.length
                ? `${widget.id}:${groupByField}:${measureFields.join(",")}`
                : null;
            const isAggregating = cacheKey ? aggregating.has(cacheKey) : false;

            return (
              <CanvasWidget
                key={widget.id}
                widget={widget}
                selected={widget.id === selectedId}
                onSelect={setSelectedId}
                onRemove={removeWidget}
                onResizeStop={updateWidgetSize}
                onDragStop={updateWidgetPosition}
                chartData={chartData}
                measureKeys={measureKeys}
                hasConfig={hasConfig}
                rawRecords={widgetDataset?.records}
                isAggregating={isAggregating}
                groupByField={groupByField}
                onSlicerSelectionChange={handleSlicerSelectionChange}
                colorField={widget.shelves.color[0]?.id}
                sizeField={widget.shelves.size[0]?.id}
                shapeField={widget.shelves.shape[0]?.id}
                detailField={widget.shelves.detail[0]?.id}
                tooltipFields={getTooltipFields(widget)}
                playAxisField={widget.shelves.playAxis[0]?.id}
                bookmarks={bookmarks}
                onApplyBookmark={applyBookmark}
                parameters={parameters}
                onDrillUp={handleDrillUp}
              />
            );
          })}

          {/* Drill-through menu — appears after right-clicking a mark */}
          {drillthroughMenu && (() => {
            const targets = pages.filter((p) => p.id !== activePageId && p.drillthroughFields?.includes(drillthroughMenu.field));
            return (
              <div
                className="absolute z-30 w-56 rounded border border-studio-border bg-studio-panel shadow-xl text-xs py-1"
                style={{ left: drillthroughMenu.x, top: drillthroughMenu.y }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider text-muted-foreground border-b border-studio-border">
                  Drill through on &quot;{String(drillthroughMenu.value)}&quot;
                </div>
                {targets.length === 0 ? (
                  <div className="px-2.5 py-2 text-[11px] text-muted-foreground">
                    No drill-through page for <b>{drillthroughMenu.field}</b>. Right-click a dashboard tab below to set one as a target.
                  </div>
                ) : (
                  targets.map((p) => (
                    <button
                      key={p.id}
                      className="w-full text-left px-2.5 py-1.5 hover:bg-primary/10 hover:text-primary transition-colors"
                      onClick={() => navigateDrillthrough(p.id)}
                    >
                      Drill through to {p.name}
                    </button>
                  ))
                )}
              </div>
            );
          })()}
        </div>

        {/* Dashboard page tabs — Tableau/Excel-style strip for multiple dashboards */}
        <div className="flex-shrink-0 flex items-center gap-1 border-t border-studio-border bg-studio-panel px-2 py-1 overflow-x-auto">
          {drillthroughContext && (
            <button
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] bg-accent/15 text-accent hover:bg-accent/25 transition-colors shrink-0"
              onClick={goBackFromDrillthrough}
              title={`Back to the page you drilled through from`}
            >
              ← Back
            </button>
          )}
          {pages.map((page) => (
            <div
              key={page.id}
              role="button"
              tabIndex={0}
              className={`group flex items-center gap-1 rounded px-2 py-1 text-[11px] cursor-pointer shrink-0 ${
                page.id === activePageId
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-muted/50"
              }`}
              onClick={() => switchPage(page.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  switchPage(page.id);
                }
              }}
              onDoubleClick={() => {
                setRenameValue(page.name);
                setRenameTarget(page);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setDrillthroughValue((page.drillthroughFields ?? []).join(", "));
                setDrillthroughTarget(page);
              }}
              title="Double-click to rename · right-click to set as a drill-through target"
            >
              {!!page.drillthroughFields?.length && (
                <span className="text-[9px] px-1 rounded bg-accent/20 text-accent" title={`Drill-through target: ${page.drillthroughFields.join(", ")}`}>
                  ⤵
                </span>
              )}
              <span className="max-w-[10rem] truncate">{page.name}</span>
              <button
                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameValue(page.name);
                  setRenameTarget(page);
                }}
                title="Rename dashboard"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation();
                  setDrillthroughValue((page.drillthroughFields ?? []).join(", "));
                  setDrillthroughTarget(page);
                }}
                title="Configure drill-through target"
              >
                <Link2 className="h-3 w-3" />
              </button>
              <button
                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                onClick={(e) => {
                  e.stopPropagation();
                  duplicatePage(page.id);
                }}
                title="Duplicate dashboard"
              >
                <Copy className="h-3 w-3" />
              </button>
              {pages.length > 1 && (
                <button
                  className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeletePageTarget(page);
                  }}
                  title="Delete dashboard"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
          <button
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted/50 shrink-0"
            onClick={addPage}
            title="Add dashboard"
          >
            <Plus className="h-3 w-3" /> New dashboard
          </button>
        </div>
      </div>

      {/* Rename dashboard */}
      <Dialog
        open={!!renameTarget}
        onOpenChange={(open) => !open && setRenameTarget(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename dashboard</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && renameTarget && renameValue.trim()) {
                renamePage(renameTarget.id, renameValue.trim());
                setRenameTarget(null);
              }
            }}
            autoFocus
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (renameTarget && renameValue.trim()) {
                  renamePage(renameTarget.id, renameValue.trim());
                }
                setRenameTarget(null);
              }}
            >
              Rename
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Configure drill-through target field(s) */}
      <Dialog
        open={!!drillthroughTarget}
        onOpenChange={(open) => !open && setDrillthroughTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Drill-through target — &quot;{drillthroughTarget?.name}&quot;
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Comma-separated field name(s), matching Columns dimensions used elsewhere. Leave blank to clear.
          </p>
          <Input
            value={drillthroughValue}
            onChange={(e) => setDrillthroughValue(e.target.value)}
            placeholder="e.g. region, product"
            autoFocus
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDrillthroughTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (drillthroughTarget) {
                  setDrillthroughFields(
                    drillthroughTarget.id,
                    drillthroughValue.split(",").map((f) => f.trim()).filter(Boolean),
                  );
                }
                setDrillthroughTarget(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dashboard confirmation */}
      <AlertDialog
        open={!!deletePageTarget}
        onOpenChange={(open) => !open && setDeletePageTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{deletePageTarget?.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deletePageTarget) removePage(deletePageTarget.id);
                setDeletePageTarget(null);
              }}
              className={buttonVariants({ variant: "destructive" })}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Right rail — Format (MarksPanel) / Filters (FiltersShelf) tabs, width animates in/out */}
      <div
        className="flex-shrink-0 overflow-hidden transition-all duration-200 ease-in-out h-full"
        style={{
          width: isSelected ? "16rem" : "0px",
          opacity: isSelected ? 1 : 0,
        }}
      >
        <div className="w-64 h-full flex flex-col bg-studio-sidebar border-l border-studio-border">
          <div className="shrink-0 flex border-b border-studio-border">
            {(["format", "filters"] as const).map((tab) => {
              const filterCount =
                activePage.filterConditions.filter((c) => c.scope === "visual" && c.widgetId === selectedId).length +
                activePage.filterConditions.filter((c) => c.scope === "page").length +
                globalFilters.length;
              return (
                <button
                  key={tab}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                    rightPanelTab === tab
                      ? "text-primary border-b-2 border-primary -mb-px"
                      : "text-muted-foreground hover:text-foreground/80"
                  }`}
                  onClick={() => setRightPanelTab(tab)}
                >
                  {tab === "format" ? "Format" : "Filters"}
                  {tab === "filters" && filterCount > 0 && (
                    <span className="flex items-center justify-center h-3.5 min-w-[0.875rem] px-1 rounded-full bg-primary/20 text-primary text-[9px] leading-none">
                      {filterCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex-1 min-h-0">
            {rightPanelTab === "format" ? (
              <MarksPanel
                marks={selectedWidget?.marks ?? DEFAULT_MARKS}
                customPalette={selectedWidget?.customPalette}
                chartType={selectedWidget?.chartType ?? "line"}
                onMarksChange={updateMarks}
                onPaletteChange={updatePalette}
                filters={filters}
                onFiltersChange={setFilters}
                seriesCount={
                  selectedWidget
                    ? selectedWidget.shelves.color[0]
                      ? 2
                      : [...selectedWidget.shelves.rows, ...selectedWidget.shelves.columns].filter((f) => f.type === "measure").length
                    : 1
                }
                sortFieldValues={sortFieldValues}
                columnSortFieldValues={columnSortFieldValues}
                bookmarks={bookmarks}
                customBackground={selectedWidget?.customBackground}
                onCustomBackgroundChange={updateCustomBackground}
                parameters={parameters}
              />
            ) : (
              <FiltersShelf
                visualConditions={activePage.filterConditions.filter((c) => c.scope === "visual" && c.widgetId === selectedId)}
                pageConditions={activePage.filterConditions.filter((c) => c.scope === "page")}
                allPagesConditions={globalFilters}
                selectedWidgetId={selectedId}
                records={selectedDatasetAugmented?.records ?? []}
                measureFields={activeMeasures}
                onAdd={(scope, condition) =>
                  scope === "all_pages"
                    ? setGlobalFilters((prev) => [...prev, { ...condition, id: createFilterId(), scope }])
                    : addFilterCondition({ ...condition, scope })
                }
                onUpdate={updateFilterCondition}
                onRemove={removeFilterCondition}
              />
            )}
          </div>
        </div>
      </div>

      {/* Parameters + Bookmarks + Export — floating toolbar. Shifts left of the
          right rail when it's open so it never overlaps Format/Filters content. */}
      <div
        className="fixed bottom-12 z-50 flex items-center gap-2 transition-[right] duration-200 ease-in-out"
        style={{ right: isSelected ? "17.5rem" : "1.5rem" }}
      >
        <ParametersPanel
          parameters={parameters}
          onCreate={addParameter}
          onUpdate={updateParameter}
          onDelete={removeParameter}
        />
        <BookmarksPanel
          bookmarks={bookmarks}
          onApply={applyBookmark}
          onCapture={captureBookmark}
          onDelete={deleteBookmark}
        />
        <StoryPanel
          stories={stories}
          bookmarks={bookmarks}
          onAdd={addStory}
          onUpdate={updateStory}
          onDelete={(id) => {
            deleteStory(id);
            if (activeStory?.storyId === id) setActiveStory(null);
          }}
          onUpdateBookmarkCaption={updateBookmarkCaption}
          onPlay={playStory}
        />
        {widgets.length > 0 && (
          <Button
            onClick={exportCanvas}
            size="sm"
            className="gap-1.5 shadow-lg"
          >
            <Download className="h-4 w-4" /> Export PNG
          </Button>
        )}
      </div>

      {/* Story Player — appears while a story is playing; each Prev/Next replays
          that step's bookmark (filters/cross-filter/slicer state) via applyBookmark. */}
      {activeStory && (() => {
        const story = stories.find((s) => s.id === activeStory.storyId);
        if (!story) return null;
        const bookmarkId = story.pointBookmarkIds[activeStory.stepIndex];
        const bookmark = bookmarks.find((b) => b.id === bookmarkId);
        return (
          <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 w-[min(90vw,32rem)] rounded-lg border border-studio-border bg-studio-panel shadow-xl px-4 py-2.5">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-primary">{story.name}</span>
              <span className="text-[10px] text-muted-foreground ml-auto">
                {activeStory.stepIndex + 1} / {story.pointBookmarkIds.length}
              </span>
              <button className="text-muted-foreground hover:text-foreground" onClick={() => setActiveStory(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-xs text-foreground/90 mb-2 min-h-[1.5em]">
              {bookmark?.caption || <span className="italic text-muted-foreground">No caption for this step.</span>}
            </p>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-[10px] px-2"
                disabled={activeStory.stepIndex === 0}
                onClick={() => goToStoryStep(activeStory.storyId, activeStory.stepIndex - 1)}
              >
                ← Prev
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-[10px] px-2"
                disabled={activeStory.stepIndex >= story.pointBookmarkIds.length - 1}
                onClick={() => goToStoryStep(activeStory.storyId, activeStory.stepIndex + 1)}
              >
                Next →
              </Button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
