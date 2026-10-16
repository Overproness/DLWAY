import { useState, useCallback, useMemo, useEffect, useLayoutEffect, useRef } from "react";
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
import { canRepeatValue, nextAggFor, ROWS_FIELD, ROWS_FIELD_ID, shelfItemId } from "./dashboard/aggFns";
import { booleanCategoryOrder, booleanWordsOf, isBooleanLikeColumn } from "@/lib/ml/preprocessing/booleanWords";
import { Shelf } from "./dashboard/Shelf";
import { MarksPanel } from "./dashboard/MarksPanel";
import { ChartTypePalette } from "./dashboard/ChartTypePalette";
import { CanvasWidget } from "./dashboard/CanvasWidget";
import { CanvasControls, type ZoomMode } from "./dashboard/CanvasControls";
import { CanvasMinimap, type ViewportMetrics } from "./dashboard/CanvasMinimap";
import { CANVAS_PADDING, clampCanvasSize, clampZoom, fitWidgetsToCanvas, fitZoom, withCanvasSize, type CanvasSize } from "./dashboard/canvasView";
import { toast } from "sonner";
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
import { augmentRecordsWithCalculatedFields, calculatedFieldColumnId, compileMeasures } from "./dashboard/calculatedFields";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { createMeasureId, defaultFormatFor, isDatasetMeasureFieldId, measureIdOf, measuresAsFields } from "@/lib/formula/datasetMeasures";
import { checkField, createFieldId, fieldIdOf, fieldsAsCalculated, isDatasetFieldId } from "@/lib/formula/datasetFields";
import type { DatasetField } from "@/lib/dataHub/model/types";
import type { ColumnFormatSpec } from "@/lib/ml/preprocessing/columnFormat";
import { ParametersPanel } from "./dashboard/ParametersPanel";
import { allowsRawValues, getShelfSlots } from "./dashboard/shelfConfig";
import { getColorTarget } from "./dashboard/colorModes";
import {
  aggregateCursorDataset,
  AggregateResult,
} from "./dashboard/aggregateCursor";
import { aggregateDatabaseDataset } from "@/components/studio/dashboard/aggregate";
import { useAccountStore } from "@/lib/account-store";
import { getDistinctValues, slicerRecords } from "./dashboard/filterEngine";
import { applyBookmarkToPages, bookmarkOfPage, drillthroughCondition, drillthroughTargets, nextCrossFilter, storyStep, withoutDrillthrough } from "./dashboard/interactions";
import { computeWidgetChartData as computeChartData, effectiveConditionsFor as effectiveConditionsForWidget, streamedMeasureIds, valueLabelsFor } from "./dashboard/chartData";
import { computeResultsForDataset } from "@/lib/pipelines/report/chartResults";
import { FiltersShelf } from "./dashboard/FiltersShelf";
import { BookmarksPanel } from "./dashboard/BookmarksPanel";
import { StoryPanel } from "./dashboard/StoryPanel";
import { loadDashboardDocument, createDashboardSaver, publishDashboardDraft, clearDashboardDraft, DASHBOARD_EXTERNAL, type DashboardDocument } from "@/lib/dashboard-store";
import { getActiveProjectId } from '@/lib/project-store';
import { PipelineRefreshBanner } from "@/components/studio/dashboard/PipelineRefreshBanner";
import { D4Notice } from "@/components/studio/dashboard/D4Notice";
import { findD4Impact } from "@/components/studio/dashboard/d4Impact";
import { DashboardDataVersions } from "@/components/studio/dashboard/DashboardDataVersions";
import { useDatasetPins, usePinnedSources } from "@/components/studio/dashboard/datasetPins";
import { useLiveModelSources } from "@/components/studio/dashboard/liveModelSources";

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
  // True/false columns (real booleans, or Yes/No text) are categories: Number(true) is 1, so without this a boolean column was a measure.
  if (isBooleanLikeColumn(vals)) return "str";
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

function requestChartCapture(iframe: HTMLIFrameElement, canvasRect: DOMRect, zoom = 1): Promise<ChartCapture | null> {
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
          ? { dataUrl: data.dataUrl, x: (rect.left - canvasRect.left) / zoom, y: (rect.top - canvasRect.top) / zoom, width: rect.width / zoom, height: rect.height / zoom }
          : null,
      );
    };
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resolve(null);
    }, 5000);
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
    const img = await loadImageElement(capture.dataUrl);
    ctx.drawImage(img, capture.x * scale, capture.y * scale, capture.width * scale, capture.height * scale);
  }
  return canvas.toDataURL("image/png");
}

const CANVAS_ID = "dashboard-canvas";
const MINIMAP_PREF_KEY = "dlway:dashboard:minimap";

interface DashboardViewProps {
  dataRegistry: DataRegistry;
}

export function DashboardView({ dataRegistry }: DashboardViewProps) {
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState('');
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
  const pinnedSources = usePinnedSources(dataRegistry.sources, datasetPins);
  // The model results (Model results, Model curves, Model confusion) are offered like any dataset once a model has been scored.
  const liveSources = useLiveModelSources();
  const sources = useMemo(() => [...pinnedSources, ...liveSources.filter((live) => !pinnedSources.some((s) => s.id === live.id))], [pinnedSources, liveSources]);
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

  // ── Page canvas: fixed page size, zoom and minimap ───────────────────────────
  const canvasSize = useMemo(() => withCanvasSize(activePage).canvas, [activePage]);
  const [zoomMode, setZoomMode] = useState<ZoomMode>("fit");
  const [showMinimap, setShowMinimap] = useState(false);
  const [viewport, setViewport] = useState<ViewportMetrics>({ scrollLeft: 0, scrollTop: 0, clientWidth: 0, clientHeight: 0, originLeft: CANVAS_PADDING, originTop: CANVAS_PADDING });
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const zoom = zoomMode === "fit" ? fitZoom({ width: viewport.clientWidth, height: viewport.clientHeight }, canvasSize) : clampZoom(zoomMode);
  const zoomRef = useRef(zoom);
  // Where to keep the page steady after a zoom: the page point that was under (clientX, clientY).
  const zoomAnchor = useRef<{ pageX: number; pageY: number; viewX: number; viewY: number } | null>(null);

  // The minimap preference is per browser, and off until the user turns it on. Read after mount
  // because localStorage does not exist on the server render.
  useEffect(() => {
    try {
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a client-only preference post-mount */
      setShowMinimap(localStorage.getItem(MINIMAP_PREF_KEY) === "1");
    } catch {
      /* storage blocked: stay off */
    }
  }, []);
  const changeMinimap = useCallback((on: boolean) => {
    setShowMinimap(on);
    try {
      localStorage.setItem(MINIMAP_PREF_KEY, on ? "1" : "0");
    } catch {
      /* the choice still applies for this visit */
    }
  }, []);

  const measureViewport = useCallback(() => {
    const el = viewportRef.current;
    const box = pageBoxRef.current;
    if (!el) return;
    setViewport((prev) => {
      const next = {
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        originLeft: box?.offsetLeft ?? CANVAS_PADDING,
        originTop: box?.offsetTop ?? CANVAS_PADDING,
      };
      return Object.keys(next).every((k) => next[k as keyof ViewportMetrics] === prev[k as keyof ViewportMetrics]) ? prev : next;
    });
  }, []);

  const changeZoom = useCallback(
    (mode: ZoomMode, anchor?: { viewX: number; viewY: number }) => {
      const el = viewportRef.current;
      const box = pageBoxRef.current;
      if (el && box && mode !== "fit") {
        const viewX = anchor?.viewX ?? el.clientWidth / 2;
        const viewY = anchor?.viewY ?? el.clientHeight / 2;
        zoomAnchor.current = {
          pageX: (el.scrollLeft + viewX - box.offsetLeft) / zoomRef.current,
          pageY: (el.scrollTop + viewY - box.offsetTop) / zoomRef.current,
          viewX,
          viewY,
        };
      }
      setZoomMode(mode === "fit" ? "fit" : clampZoom(mode));
    },
    [],
  );

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // After the page has been laid out at the new zoom, scroll so the anchored point has not moved.
  useLayoutEffect(() => {
    const el = viewportRef.current;
    const box = pageBoxRef.current;
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    if (el && box && anchor) {
      el.scrollLeft = box.offsetLeft + anchor.pageX * zoom - anchor.viewX;
      el.scrollTop = box.offsetTop + anchor.pageY * zoom - anchor.viewY;
    }
    measureViewport();
  }, [zoom, canvasSize, measureViewport]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    measureViewport();
    const observer = new ResizeObserver(measureViewport);
    observer.observe(el);
    el.addEventListener("scroll", measureViewport, { passive: true });
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      changeZoom(zoomRef.current * (e.deltaY < 0 ? 1.1 : 1 / 1.1), { viewX: e.clientX - rect.left, viewY: e.clientY - rect.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measureViewport);
      el.removeEventListener("wheel", onWheel);
    };
  }, [measureViewport, changeZoom]);

  const changeCanvasSize = useCallback(
    (requested: CanvasSize) => {
      const size = clampCanvasSize(requested);
      const { widgets: fitted, moved } = fitWidgetsToCanvas(widgets, size);
      setPages((prev) => prev.map((p) => (p.id === activePageId ? { ...p, canvas: size, widgets: fitted } : p)));
      if (moved > 0) toast.info(`${moved} chart${moved === 1 ? " was" : "s were"} moved to fit the smaller page`);
    },
    [widgets, activePageId],
  );

  const navigateMinimap = useCallback((pageX: number, pageY: number) => {
    const el = viewportRef.current;
    const box = pageBoxRef.current;
    if (!el || !box) return;
    el.scrollTo({ left: box.offsetLeft + pageX * zoomRef.current - el.clientWidth / 2, top: box.offsetTop + pageY * zoomRef.current - el.clientHeight / 2 });
  }, []);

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
        setCrossFilter(activePageId, nextCrossFilter(activePage.crossFilter, { field: msg.field, value: msg.value, widgetId: msg.widgetId }));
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
      setFilterConditionsForPage(targetPageId, (prev) => [...prev, drillthroughCondition(createFilterId(), field, value)]);
      setActivePageId(targetPageId);
      setSelectedId(null);
      setDrillthroughMenu(null);
    },
    [drillthroughMenu, activePageId, setFilterConditionsForPage],
  );

  const goBackFromDrillthrough = useCallback(() => {
    if (!drillthroughContext) return;
    setFilterConditionsForPage(activePageId, (prev) => withoutDrillthrough(prev, drillthroughContext));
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
      const bookmark = bookmarkOfPage(createFilterId(), name, { id: activePageId, widgets, filterConditions: activePage.filterConditions, crossFilter: activePage.crossFilter }, selectedId);
      setBookmarks((prev) => [...prev, bookmark]);
    },
    [widgets, activePageId, activePage.filterConditions, activePage.crossFilter, selectedId],
  );

  const applyBookmark = useCallback((b: DashboardBookmark) => {
    setPages((prev) => applyBookmarkToPages(prev, b));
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
      const step = storyStep(story, bookmarks, stepIndex);
      if (step.bookmark) applyBookmark(step.bookmark);
      setActiveStory({ storyId, stepIndex: step.stepIndex });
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
        widgets: src.widgets.map((w) => ({ ...w, id: crypto.randomUUID(), research: undefined })),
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
  // One-time notices already dismissed. A dashboard made after the D4 change starts with it; a saved one without the key is told once (see D4Notice).
  const [acknowledgedNotices, setAcknowledgedNotices] = useState<string[]>(["d4"]);

  // ── Calculated fields (Tableau-style formula fields, scoped per dataset) ───
  const [ownCalculatedFields, setCalculatedFields] = useState<CalculatedField[]>([]);
  // The measures saved on the datasets are calculated fields too, so every chart that reads a dashboard's own calculated fields reads these. They live on
  // the dataset (lib/formula/datasetMeasures.ts), not in the dashboard document, so another dashboard on the same data sees them.
  const datasets = useDatasetStore((s) => s.datasets);
  const setDatasetMeasures = useDatasetStore((s) => s.setMeasures);
  const datasetMeasureFields = useMemo(() => Object.values(datasets).flatMap((d) => measuresAsFields(d.id, d.measures)), [datasets]);
  // The bins and groups saved on the datasets are calculated dimensions too, for the same reason (lib/formula/datasetFields.ts).
  const setDatasetFields = useDatasetStore((s) => s.setFields);
  const datasetFieldCalcs = useMemo(() => Object.values(datasets).flatMap((d) => fieldsAsCalculated(d.id, d.fields)), [datasets]);
  const calculatedFields = useMemo(() => [...ownCalculatedFields, ...datasetMeasureFields, ...datasetFieldCalcs], [ownCalculatedFields, datasetMeasureFields, datasetFieldCalcs]);
  // The number format a chart falls back on when it sets none: the measure's own, else its column's format saved with the dataset's current version.
  const versions = useDatasetStore((s) => s.versions);
  const defaultFormats = useMemo(() => {
    const out: Record<string, ReturnType<typeof defaultFormatFor>> = {};
    for (const w of widgets) {
      const dataset = w.datasetId ? datasets[w.datasetId] : undefined;
      out[w.id] = defaultFormatFor([...w.shelves.rows, ...w.shelves.columns], dataset, dataset ? versions[dataset.currentVersionId]?.columnFormats : undefined);
    }
    return out;
  }, [widgets, datasets, versions]);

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
    setAcknowledgedNotices(doc.acknowledgedNotices ?? []);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    const projectId = getActiveProjectId(); if (!projectId) return;
    const handle = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId: string; document: DashboardDocument }>).detail;
      if (detail.projectId !== projectId) return;
      const doc = detail.document;
      setPages(doc.pages.map(withCanvasSize)); setActivePageId(doc.activePageId);
      setGlobalFilters(doc.globalFilters); setBookmarks(doc.bookmarks); setStories(doc.stories ?? []);
      setParameters(doc.parameters); setCalculatedFields(doc.calculatedFields); setFieldTypeOverrides(doc.fieldTypeOverrides);
      if (doc.acknowledgedNotices) setAcknowledgedNotices(doc.acknowledgedNotices);
    };
    window.addEventListener(DASHBOARD_EXTERNAL, handle);
    return () => { window.removeEventListener(DASHBOARD_EXTERNAL, handle); clearDashboardDraft(projectId); };
  }, []);
  const skipNextAutosaveRef = useRef(true);
  const saverRef = useRef(createDashboardSaver());
  useEffect(() => {
    if (skipNextAutosaveRef.current) {
      // Skip the save that would otherwise fire immediately on mount, before
      // the hydration effect above has had a chance to load anything (its
      // setState calls land on the NEXT render, re-firing this effect with
      // the real data — this only skips the very first, pre-hydration pass).
      skipNextAutosaveRef.current = false;
      return;
    }
    const projectId = getActiveProjectId(); if (!projectId) return;
    const document = {
        pages,
        activePageId,
        globalFilters,
        bookmarks,
        stories,
        parameters,
        calculatedFields: ownCalculatedFields,
        fieldTypeOverrides,
        acknowledgedNotices,
      };
    publishDashboardDraft(projectId, document);
    saverRef.current.schedule(document, projectId);
  }, [pages, activePageId, globalFilters, bookmarks, stories, parameters, ownCalculatedFields, fieldTypeOverrides, acknowledgedNotices]);
  // Switching project (or leaving the Studio) removes the dashboard before an edit made just now has been
  // saved. Write it then, to the project it was made in, instead of dropping it.
  useEffect(() => {
    const saver = saverRef.current;
    return () => saver.flush();
  }, []);

  // ── Multi-dataset cache ──────────────────────────────────────────────────────
  const [datasetCache, setDatasetCache] = useState<
    Record<string, SharedDataset>
  >({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [errorIds, setErrorIds] = useState<Record<string, string>>({});
  // The order a dataset keeps for the values of a column or field (Low, Medium, High), for the first field on each chart's category axis.
  const valueOrders = useMemo(() => {
    const out: Record<string, string[] | undefined> = {};
    for (const w of widgets) {
      const orders = w.datasetId ? datasets[w.datasetId]?.valueOrders : undefined;
      const category = w.shelves.columns[0];
      let order = orders && category ? orders[category.name] : undefined;
      // A true/false category is two entries in a fixed order, No then Yes, so it reads the same on every chart (and its two colours stay put).
      if (!order && category?.booleanWords && w.datasetId) {
        const records = datasetCache[w.datasetId]?.records;
        if (records) order = booleanCategoryOrder(records.map((r) => r[category.id]));
      }
      out[w.id] = order;
    }
    return out;
  }, [widgets, datasets, datasetCache]);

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
      const measureFields = streamedMeasureIds(widget.shelves);
      if (!groupByField || measureFields.length === 0) return;
      // A measure needs the rows of each bar, which a streamed or database source does not hand over; the chart says so (chartData.ts).
      const formulaMeasures = compileMeasures(calculatedFields.filter((cf) => cf.datasetId === widget.datasetId)).byId;
      if (measureFields.some((id) => formulaMeasures.has(id))) return;
      // The server-side database sum has no "Number of rows"; those widgets are drawn from the rows loaded here instead.
      if (isDbSource && measureFields.includes(ROWS_FIELD_ID)) return;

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
  }, [widgets, sources, aggregateCache, aggregating, databaseApi, calculatedFields]);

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
      else {
        // A true/false column (Yes/No, true/false) can be counted as Yes, as a share of Yes or as No, and keeps the words the data uses.
        const words = booleanWordsOf(selectedDataset.records.map((r) => r[h]));
        dims.push({ name: h, type: "dimension", id: h, ...(words ? { booleanWords: words } : {}) });
      }
    });
    const forDataset = calculatedFields.filter((cf) => cf.datasetId === datasetId);
    const formulaMeasures = compileMeasures(forDataset).byId;
    forDataset.forEach((cf) => {
        const id = calculatedFieldColumnId(cf.id);
        const f: Field = { name: cf.name, type: cf.resultType, id, calc: true, ...(formulaMeasures.has(id) ? { formulaMeasure: true } : {}) };
        if (cf.resultType === "measure") meas.push(f);
        else dims.push(f);
    });
    // "Number of rows" is always offered as a value, first, as in Power BI's "Count of <table>".
    return { activeDimensions: dims, activeMeasures: [ROWS_FIELD, ...meas] };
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
      const width = Math.min(320, canvasSize.width);
      const height = Math.min(280, canvasSize.height);
      const newWidget: DashboardWidget = {
        id: crypto.randomUUID(),
        chartType: chartType as DashboardWidget["chartType"],
        shelves: createShelfState(),
        marks: { ...DEFAULT_MARKS },
        customPalette: undefined,
        datasetId: dataRegistry.activeId, // default to currently active dataset
        x: Math.min(Math.max(0, x), canvasSize.width - width),
        y: Math.min(Math.max(0, y), canvasSize.height - height),
        width,
        height,
      };
      setWidgets((prev) => [...prev, newWidget]);
      setSelectedId(newWidget.id);
    },
    [dataRegistry.activeId, setWidgets, canvasSize.width, canvasSize.height],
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
    // The page is drawn scaled by the zoom, so convert the pointer from screen pixels to page pixels.
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom - 160;
    const y = (e.clientY - rect.top) / zoom - 30;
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
            ? { ...w.shelves, [originShelf]: w.shelves[originShelf].filter((f) => shelfItemId(f) !== shelfItemId(field)) }
            : w.shelves;
        const onShelf = shelves[shelf];
        const alreadyThere = onShelf.some((f) => shelfItemId(f) === shelfItemId(field));
        let next: Field[];
        if (SINGLE_FIELD_SHELVES.has(shelf)) {
          // Legend/Size/Shape are single-field shelves — a new drop replaces the old one.
          next = [field];
        } else if (!alreadyThere) {
          next = [...onShelf, field];
        } else if (originShelf !== shelf && canRepeatValue(field) && (shelf === "rows" || shelf === "columns")) {
          // The same column dropped on a value well again is another value, as in Power BI: an average and a median of MonthlyCharges side by side. It starts as a
          // calculation the well does not have yet for that column, and the pill is changed from there.
          const sameColumn = onShelf.filter((f) => f.id === field.id);
          const copy: Field = { ...field, uid: `${field.id}#${crypto.randomUUID().slice(0, 8)}`, agg: originShelf ? field.agg : nextAggFor(sameColumn.map((f) => f.agg)) };
          next = [...onShelf, copy];
        } else {
          next = onShelf;
        }
        return { ...w, shelves: { ...shelves, [shelf]: next } };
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
          [shelf]: w.shelves[shelf].filter((f) => shelfItemId(f) !== fieldId),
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
        const applyAgg = (fields: Field[]) => fields.map((f) => (shelfItemId(f) === fieldId ? { ...f, agg } : f));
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

  // Sets how a value field's numbers are written. Scans every shelf, as the two handlers around it do.
  const handleShelfFormatChange = useCallback(
    (fieldId: string, format: ColumnFormatSpec | undefined) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => {
        const apply = (fields: Field[]) => fields.map((f) => (shelfItemId(f) === fieldId ? { ...f, format } : f));
        return {
          ...w,
          shelves: {
            columns: apply(w.shelves.columns),
            rows: apply(w.shelves.rows),
            color: apply(w.shelves.color),
            size: apply(w.shelves.size),
            shape: apply(w.shelves.shape),
            detail: apply(w.shelves.detail),
            tooltip: apply(w.shelves.tooltip),
            playAxis: apply(w.shelves.playAxis),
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
        const applyParam = (fields: Field[]) => fields.map((f) => (shelfItemId(f) === fieldId ? { ...f, paramId } : f));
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

  // Every condition that should apply to a widget's data lives in dashboard/chartData.ts (effectiveConditionsFor); this binds it to the page on screen.
  const effectiveConditionsFor = useCallback(
    (widget: DashboardWidget): FilterCondition[] =>
      effectiveConditionsForWidget(widget, { page: { filterConditions: activePage.filterConditions, crossFilter: activePage.crossFilter }, globalFilters, widgets, datasetCache }),
    [activePage.filterConditions, activePage.crossFilter, globalFilters, widgets, datasetCache],
  );

  // ── The D4 notice: which visuals may show other numbers since empty cells, text in arithmetic and a division by 0 changed meaning. Worked out once the data of every dataset the
  // dashboard draws is loaded; a dashboard with nothing affected is marked as told without saying anything.
  const d4Pending = !acknowledgedNotices.includes("d4");
  const d4Findings = useMemo(() => {
    if (!d4Pending) return null;
    const ids = [...new Set(pages.flatMap((p) => p.widgets.map((w) => w.datasetId)).filter((id): id is string => !!id))];
    if (ids.some((id) => !datasetCache[id])) return null; // not loaded yet
    return findD4Impact({ pages, calculatedFields, records: (id) => (datasetCache[id]?.records as Record<string, unknown>[] | undefined) ?? null });
  }, [d4Pending, pages, calculatedFields, datasetCache]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- nothing to tell about: remember that, so a later change is not mistaken for this one
    if (d4Findings && d4Findings.length === 0) setAcknowledgedNotices((cur) => (cur.includes("d4") ? cur : [...cur, "d4"]));
  }, [d4Findings]);

  // ── Chart data per widget ────────────────────────────────────────────────────
  // The computation itself is in dashboard/chartData.ts; this binds it to the data and settings on screen.
  const computeWidgetChartData = useCallback(
    (rawWidget: DashboardWidget) => computeChartData(rawWidget, { parameters, sources, datasetCache, aggregateCache, calculatedFields, conditionsFor: effectiveConditionsFor }),
    [datasetCache, aggregateCache, sources, effectiveConditionsFor, calculatedFields, parameters],
  );

  // The tables behind every chart that reads one dataset, as the dashboard computes them now — what the refresh banner sets a pipeline's stored results against.
  const liveChartResults = useCallback(
    (datasetId: string) => {
      const dataset = datasetCache[datasetId];
      return dataset ? computeResultsForDataset({ pages, globalFilters, parameters, calculatedFields }, datasetId, dataset, sources) : null;
    },
    [datasetCache, pages, globalFilters, parameters, calculatedFields, sources],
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
  const [chartDataMemo] = useState<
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
  >(() => new Map());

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
      const cached = chartDataMemo.get(widget.id);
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
      chartDataMemo.set(widget.id, { fp, datasetCache, aggregateCache, calculatedFields, result });
      return result;
    },
    [chartDataMemo, computeWidgetChartData, effectiveConditionsFor, datasetCache, aggregateCache, calculatedFields, parameters],
  );

  // `widget.shelves.tooltip.map(f => f.id)` below would otherwise allocate a
  // new array every render even when the tooltip shelf hasn't changed, which
  // defeats both CanvasWidget's memo and ChartArea's own d3Code useMemo
  // (tooltipFields sits in its dependency array) — same cache-by-id idiom as
  // chartDataMemo above, keyed on the joined field ids instead of a
  // computed fingerprint since that's cheap and exact here.
  const [tooltipFieldsCache] = useState<Map<string, { key: string; ids: string[] }>>(() => new Map());
  const getTooltipFields = useCallback((widget: DashboardWidget): string[] => {
    const ids = widget.shelves.tooltip.map((f) => f.id);
    const key = ids.join(",");
    const cached = tooltipFieldsCache.get(widget.id);
    if (cached && cached.key === key) return cached.ids;
    tooltipFieldsCache.set(widget.id, { key, ids });
    return ids;
  }, [tooltipFieldsCache]);

  // ── Export ──────────────────────────────────────────────────────────────────
  const exportCanvas = async () => {
    const node = document.getElementById(CANVAS_ID);
    if (!node || exporting) return;
    setExporting(true); setExportError('');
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

      // Capture frames before html-to-image's expensive DOM cloning, which can
      // delay their message delivery beyond the capture deadline.
      const iframes = Array.from(node.querySelectorAll("iframe"));
      const captureResults = await Promise.all(iframes.map((iframe) => requestChartCapture(iframe, canvasRect, zoom)));
      const captures = captureResults.filter((c): c is ChartCapture => c !== null);
      if (captures.length !== iframes.length) throw new Error('A chart did not respond. Wait for the charts to render and try exporting again.');
      // The export is the page itself at its real size, whatever the zoom on screen is.
      const width = canvasSize.width, height = canvasSize.height;
      const baseDataUrl = await toPng(node, { backgroundColor, skipFonts: true, width, height, style: { overflow: 'visible', width: width + 'px', height: height + 'px', transform: 'none' } });

      const base = await loadImageElement(baseDataUrl);
      // toPng renders at devicePixelRatio by default, so its output pixel
      // size doesn't match the CSS-pixel rects captures were measured in.
      const scale = base.width / (width || base.width);
      const finalDataUrl = captures.length ? await compositeChartCaptures(base, captures, scale) : baseDataUrl;

      const link = document.createElement("a");
      link.download = "dashboard.png";
      link.href = finalDataUrl;
      link.click();
    } catch (error) {
      console.error("Export failed:", error);
      setExportError(error instanceof Error ? error.message : 'PNG export failed.');
    } finally { setExporting(false); }
  };

  const isSelected = !!selectedWidget;

  // How many series the selected chart draws, for the Marks panel: two as soon as a Color field splits it, else its values.
  const selectedSeriesCount = selectedWidget
    ? selectedWidget.shelves.color[0]
      ? 2
      : [...selectedWidget.shelves.rows, ...selectedWidget.shelves.columns].filter((f) => f.type === "measure").length
    : 1;
  // The names a colour can be picked for on it: the values of its category field (each bar), or its series (as the legend names them).
  const colorNames = useMemo(() => {
    if (!selectedWidget) return [];
    const target = getColorTarget(selectedWidget.chartType, selectedSeriesCount);
    if (target === "categories") return sortFieldValues.map((v) => ({ key: String(v), label: String(v) }));
    if (target === "series") {
      const labels = valueLabelsFor(selectedWidget);
      return getWidgetChartData(selectedWidget).measureKeys.map((key) => ({ key, label: labels[key] ?? key }));
    }
    return [];
  }, [selectedWidget, selectedSeriesCount, sortFieldValues, getWidgetChartData]);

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
            canSaveOnDataset={!!selectedWidget?.datasetId && !!datasets[selectedWidget.datasetId]}
            onSaveBinField={(field, name, definition) => {
              const datasetId = selectedWidget?.datasetId;
              const dataset = datasetId ? datasets[datasetId] : undefined;
              if (!datasetId || !dataset) return false;
              const bin: DatasetField = { id: createFieldId(), kind: "bin", name, source: field.name, ...definition };
              const columns = (selectedDataset?.headers ?? []);
              const taken = [...(dataset.fields ?? []).map((f) => f.name), ...(dataset.measures ?? []).map((m) => m.name)];
              if (!checkField(bin, columns, taken).ok) return false;
              void setDatasetFields(datasetId, [...(dataset.fields ?? []), bin]);
              return true;
            }}
            onSaveCalculatedField={(existing, name, expression, resultType, scope) => {
              const datasetId = selectedWidget?.datasetId;
              if (!datasetId) return;
              const kept = datasets[datasetId]?.measures ?? [];
              if (existing && isDatasetMeasureFieldId(existing.id)) {
                // A measure that lives on the dataset is changed there.
                const id = measureIdOf(existing.id);
                void setDatasetMeasures(datasetId, kept.map((m) => (m.id === id ? { ...m, name, expression } : m)));
              } else if (scope === "dataset") {
                if (existing) removeCalculatedField(existing.id);
                void setDatasetMeasures(datasetId, [...kept, { id: createMeasureId(), name, expression }]);
              } else if (existing) updateCalculatedField(existing.id, { name, expression, resultType });
              else addCalculatedField(datasetId, name, expression, resultType);
            }}
            onDeleteCalculatedField={(id) => {
              const datasetId = selectedWidget?.datasetId;
              if (isDatasetFieldId(id) && datasetId) void setDatasetFields(datasetId, (datasets[datasetId]?.fields ?? []).filter((f) => f.id !== fieldIdOf(id)));
              else if (isDatasetMeasureFieldId(id) && datasetId) void setDatasetMeasures(datasetId, (datasets[datasetId]?.measures ?? []).filter((m) => m.id !== measureIdOf(id)));
              else removeCalculatedField(id);
            }}
          />
        </div>
      </div>

      {/* Center: Shelves + Canvas */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 h-full">
        <PipelineRefreshBanner liveResults={liveChartResults} />
        {d4Pending && d4Findings && d4Findings.length > 0 && (
          <D4Notice
            findings={d4Findings}
            onDismiss={() => setAcknowledgedNotices((cur) => (cur.includes("d4") ? cur : [...cur, "d4"]))}
            onShow={(finding) => {
              setActivePageId(finding.pageId);
              setSelectedId(finding.widgetId);
            }}
          />
        )}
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
              const measureFields = selectedWidget ? streamedMeasureIds(selectedWidget.shelves) : [];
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
                  onChangeFormat={handleShelfFormatChange}
                  acceptType={slot.acceptType}
                  allowRaw={allowsRawValues(selectedWidget?.chartType)}
                  parameters={listParameters}
                  onChangeParam={handleShelfParamChange}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Canvas: a fixed-size page inside a scrolling, zoomable viewport */}
        <div className="relative flex-1 min-h-0" style={{ minHeight: 400 }}>
          <div
            ref={viewportRef}
            className="absolute inset-0 flex overflow-auto bg-foreground/[0.05]"
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleCanvasDrop}
            onClick={() => {
              setSelectedId(null);
              setDrillthroughMenu(null);
            }}
          >
            <div
              className="m-auto shrink-0"
              style={{ padding: CANVAS_PADDING, width: canvasSize.width * zoom + CANVAS_PADDING * 2, height: canvasSize.height * zoom + CANVAS_PADDING * 2 }}
            >
              <div ref={pageBoxRef} className="relative" style={{ width: canvasSize.width * zoom, height: canvasSize.height * zoom }}>
                <div
                  id={CANVAS_ID}
                  className="absolute left-0 top-0 bg-studio-bg shadow-lg ring-1 ring-foreground/15"
                  style={{ width: canvasSize.width, height: canvasSize.height, transform: `scale(${zoom})`, transformOrigin: "0 0" }}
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
            const { chartData, measureKeys, hasConfig, notice, matrix, totals } =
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
            const measureFields = streamedMeasureIds(widget.shelves);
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
                notice={notice}
                matrix={matrix}
                totals={totals}
                rawRecords={widget.chartType === "slicer" && widgetDataset ? slicerRecords(widget, widgetDataset.records, effectiveConditionsFor(widget)) : widgetDataset?.records}
                researchFiltersActive={!!widget.research && effectiveConditionsFor(widget).length > 0}
                researchDataSampled={!!widget.research && source?.access === 'cursor' && (source.totalRows ?? 0) > (widgetDataset?.records.length ?? 0)}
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
                zoom={zoom}
                defaultValueFormat={defaultFormats[widget.id]}
                valueOrder={valueOrders[widget.id]}
              />
            );
          })}

          {/* Drill-through menu — appears after right-clicking a mark */}
          {drillthroughMenu && (() => {
            const targets = drillthroughTargets(pages, drillthroughMenu.field, activePageId);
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
              </div>
            </div>
          </div>
          {showMinimap && (
            <CanvasMinimap
              size={canvasSize}
              widgets={widgets}
              zoom={zoom}
              metrics={viewport}
              selectedId={selectedId}
              onNavigate={navigateMinimap}
            />
          )}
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
          <CanvasControls
            size={canvasSize}
            onSizeChange={changeCanvasSize}
            zoom={zoom}
            zoomMode={zoomMode}
            onZoomModeChange={(mode) => changeZoom(mode)}
            minimap={showMinimap}
            onMinimapChange={changeMinimap}
          />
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
              Drill-through target, &quot;{drillthroughTarget?.name}&quot;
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
                seriesCount={selectedSeriesCount}
                sortFieldValues={sortFieldValues}
                colorNames={colorNames}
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
                parameters={parameters}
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
            disabled={exporting}
            size="sm"
            className="gap-1.5 shadow-lg"
          >
            <Download className="h-4 w-4" /> {exporting ? 'Exporting…' : 'Export PNG'}
          </Button>
        )}
        {exportError && <p role="alert" className="max-w-xs text-xs text-destructive">{exportError}</p>}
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
