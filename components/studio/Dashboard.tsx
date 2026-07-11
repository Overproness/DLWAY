import { useState, useCallback, useMemo, useEffect } from "react";
import { Download, Copy, X, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toPng } from "html-to-image";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { MarksPanel } from "./dashboard/MarksPanel";
import { ChartTypePalette } from "./dashboard/ChartTypePalette";
import { CanvasWidget } from "./dashboard/CanvasWidget";
import { openCursorForSource } from "@/lib/dataHub/cursor";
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
} from "./dashboard/types";
import { DEFAULT_MARKS, createDashboardPage, createFilterId } from "./dashboard/types";
import {
  aggregateCursorDataset,
  AggregateResult,
} from "./dashboard/aggregateCursor";
import { aggregateDatabaseDataset } from "@/components/studio/dashboard/aggregate";
import { useAccountStore } from "@/lib/account-store";
import { applyRowFilters, applyTopNFilters, conditionsForWidget } from "./dashboard/filterEngine";
import { FiltersShelf } from "./dashboard/FiltersShelf";
import { BookmarksPanel } from "./dashboard/BookmarksPanel";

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
  const vals = dataset.records.map((r) => r[header]);
  const numericCount = vals.filter(
    (v) => typeof v === "number" || (v !== "" && !isNaN(Number(v))),
  ).length;
  if (numericCount === vals.length) return "float64";
  if (numericCount === 0) return "str";
  return "str";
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
]);
const ROW_LEVEL_SAMPLE_SIZE = 5000;

interface DashboardViewProps {
  dataRegistry: DataRegistry;
}

export function DashboardView({ dataRegistry }: DashboardViewProps) {
  // ── Multi-dashboard pages ────────────────────────────────────────────────────
  // Each page owns its own widgets + filters; everything else (dataset cache,
  // aggregation cache, field-type overrides) is shared across pages since it's
  // keyed by widget/dataset id, which stay globally unique.
  const [pages, setPages] = useState<DashboardPage[]>(() => [createDashboardPage("Dashboard 1")]);
  const [activePageId, setActivePageId] = useState<string>(() => pages[0].id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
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

  const setDrillthroughField = useCallback((pageId: string, field: string | null) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, drillthroughField: field } : p)));
  }, []);

  // Ephemeral "you drilled through here" state — powers the Back pill.
  const [drillthroughContext, setDrillthroughContext] = useState<DrillthroughContext | null>(null);

  const [bookmarks, setBookmarks] = useState<DashboardBookmark[]>([]);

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
      if (!msg || msg.source !== "dlway-chart" || !msg.field) return;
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
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [activePage.crossFilter, activePageId, setCrossFilter, widgets]);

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

  // ── Multi-dataset cache ──────────────────────────────────────────────────────
  const [datasetCache, setDatasetCache] = useState<
    Record<string, SharedDataset>
  >({});
  const [loadingIds, setLoadingIds] = useState<Set<string>>(new Set());
  const [errorIds, setErrorIds] = useState<Record<string, string>>({});

  // Resolve any dataset needed by any widget (samples for inline/cursor)
  useEffect(() => {
    const neededIds = new Set(
      widgets.map((w) => w.datasetId).filter(Boolean) as string[],
    );
    neededIds.forEach((id) => {
      if (datasetCache[id] || loadingIds.has(id) || errorIds[id]) return;
      const source = dataRegistry.sources.find((s) => s.id === id);
      if (!source) return;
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
  }, [widgets, dataRegistry.sources, datasetCache, loadingIds, errorIds]);

  // ── Aggregation cache (cursor + database inline) ──────────────────────────
  const [aggregateCache, setAggregateCache] = useState<
    Record<string, AggregateResult>
  >({});
  const [aggregating, setAggregating] = useState<Set<string>>(new Set());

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
      const source = dataRegistry.sources.find(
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
  }, [widgets, dataRegistry.sources, aggregateCache, aggregating, databaseApi]);

  // ── Selected widget & its dataset ───────────────────────────────────────────
  const selectedWidget = widgets.find((w) => w.id === selectedId);
  const selectedDataset = selectedWidget?.datasetId
    ? datasetCache[selectedWidget.datasetId]
    : null;

  // Build dimensions/measures from the selected widget's dataset (for the FieldList).
  // Numeric-but-categorical columns (e.g. "Year") auto-detect as measures; users can
  // flip them via fieldTypeOverrides (FieldList's convert button).
  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!selectedDataset || !selectedWidget?.datasetId)
      return { activeDimensions: [] as Field[], activeMeasures: [] as Field[] };
    const datasetId = selectedWidget.datasetId;
    const dims: Field[] = [];
    const meas: Field[] = [];
    selectedDataset.headers.forEach((h) => {
      const override = fieldTypeOverrides[`${datasetId}:${h}`];
      const t = override ?? (detectColType(selectedDataset, h) === "float64" ? "measure" : "dimension");
      if (t === "measure") meas.push({ name: h, type: "measure", id: h });
      else dims.push({ name: h, type: "dimension", id: h });
    });
    return { activeDimensions: dims, activeMeasures: meas };
  }, [selectedDataset, selectedWidget?.datasetId, fieldTypeOverrides]);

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
        shelves: { columns: [], rows: [], color: [] },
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
    (shelf: "columns" | "rows" | "color", field: Field) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({
        ...w,
        shelves: {
          ...w.shelves,
          // Legend/Color is a single-field shelf — a new drop replaces the old one.
          [shelf]:
            shelf === "color"
              ? [field]
              : w.shelves[shelf].some((f) => f.id === field.id)
                ? w.shelves[shelf]
                : [...w.shelves[shelf], field],
        },
      }));
    },
    [selectedId, updateWidget],
  );

  const handleShelfRemove = useCallback(
    (shelf: "columns" | "rows" | "color", fieldId: string) => {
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
        const field = w.shelves.columns[0]?.id;
        if (!field || !w.sliceSelection || w.sliceSelection.length === 0 || !hasField(field)) continue;
        extra.push({ id: `__slicer_${w.id}__`, field, fieldType: "dimension", op: "in", values: w.sliceSelection, scope: "page" });
      }
      return [...base, ...extra];
    },
    [activePage.filterConditions, activePage.crossFilter, globalFilters, widgets, datasetCache],
  );

  // ── Chart data per widget ────────────────────────────────────────────────────
  const getWidgetChartData = useCallback(
    (widget: DashboardWidget) => {
      const source = dataRegistry.sources.find(
        (s) => s.id === widget.datasetId,
      );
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

      if (measureFields.length === 0) {
        return { chartData: [], measureKeys: measureFields, hasConfig: false };
      }

      const conditions = effectiveConditionsFor(widget);

      // No dimension in Columns — only row-level chart types (scatter, histogram,
      // boxplot, packed-bubble) can render this: one mark per raw record instead
      // of one mark per dimension member. Everything else still needs a dimension.
      if (!groupByField) {
        if (!ROW_LEVEL_CHART_TYPES.has(widget.chartType)) {
          return { chartData: [], measureKeys: measureFields, hasConfig: false };
        }
        const ds = widget.datasetId ? datasetCache[widget.datasetId] : null;
        if (!ds) {
          return { chartData: [], measureKeys: measureFields, hasConfig: false };
        }
        const filteredRecords = applyRowFilters(ds.records, conditions);
        const chartData = filteredRecords
          .slice(0, ROW_LEVEL_SAMPLE_SIZE)
          .map((row, i) => {
            const vals: Record<string, number> = {};
            measureFields.forEach((m) => {
              vals[m] = Number(row[m]) || 0;
            });
            return { name: `Row ${i + 1}`, ...vals };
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
      const ds = { ...dsRaw, records: applyRowFilters(dsRaw.records, conditions) };

      // Legend/Color shelf — pivot a second dimension into series, à la Tableau's
      // Color shelf. Only the first measure is used (matching how Tableau's own
      // color-encoded charts work: one measure, broken down by the color field).
      const colorField = widget.shelves.color[0]?.id;
      if (colorField) {
        const measureField = measureFields[0];
        const colorTotals = new Map<string, number>();
        const pivoted = new Map<string, Record<string, number>>();
        for (const row of ds.records) {
          const catKey = String(row[groupByField] ?? "");
          const colorKey = String(row[colorField] ?? "");
          const v = Number(row[measureField]) || 0;
          if (!pivoted.has(catKey)) pivoted.set(catKey, {});
          const catRow = pivoted.get(catKey)!;
          catRow[colorKey] = (catRow[colorKey] ?? 0) + v;
          colorTotals.set(colorKey, (colorTotals.get(colorKey) ?? 0) + v);
        }
        // Cap to the top N color values by total so a high-cardinality field
        // (e.g. a free-text column) doesn't explode into hundreds of series.
        const topColorKeys = Array.from(colorTotals.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([k]) => k);
        const chartData = Array.from(pivoted.entries()).map(([name, vals]) => {
          const row: Record<string, number> = {};
          topColorKeys.forEach((k) => {
            row[k] = vals[k] ?? 0;
          });
          return { name, ...row };
        });
        return { chartData: applyTopNFilters(chartData, conditions), measureKeys: topColorKeys, hasConfig: true };
      }

      const grouped = new Map<string, Record<string, number>>();
      for (const row of ds.records) {
        const key = String(row[groupByField] ?? "");
        if (!grouped.has(key)) {
          const init: Record<string, number> = {};
          measureFields.forEach((m) => {
            init[m] = 0;
          });
          grouped.set(key, init);
        }
        const g = grouped.get(key)!;
        measureFields.forEach((m) => {
          g[m] += Number(row[m]) || 0;
        });
      }

      const chartData = Array.from(grouped.entries()).map(([name, vals]) => ({
        name,
        ...vals,
      }));

      return { chartData: applyTopNFilters(chartData, conditions), measureKeys: measureFields, hasConfig: true };
    },
    [datasetCache, aggregateCache, dataRegistry.sources, effectiveConditionsFor],
  );

  // ── Export ──────────────────────────────────────────────────────────────────
  const exportCanvas = async () => {
    const node = document.getElementById(CANVAS_ID);
    if (!node) return;
    try {
      const dataUrl = await toPng(node, { backgroundColor: "#0f1117" });
      const link = document.createElement("a");
      link.download = "dashboard.png";
      link.href = dataUrl;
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
          />
        </div>
      </div>

      {/* Center: Shelves + Canvas */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0 h-full">
        {/* Dataset picker bar — affects the selected widget */}
        <div className="flex-shrink-0 flex items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Dataset
          </span>
          <select
            className="h-7 text-xs rounded border border-studio-border bg-studio-bg px-2 min-w-[160px]"
            value={selectedWidget?.datasetId ?? ""}
            disabled={!selectedId}
            onChange={(e) => {
              const newId = e.target.value || null;
              if (!selectedId) return;
              updateWidget(selectedId, (w) => ({
                ...w,
                datasetId: newId,
                shelves: { columns: [], rows: [], color: [] },
              }));
            }}
          >
            <option value="">No dataset</option>
            {dataRegistry.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.access === "cursor"
                  ? ` (${s.totalRows.toLocaleString()} rows)`
                  : ""}
              </option>
            ))}
          </select>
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
              const source = dataRegistry.sources.find(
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
            <div className="border-b border-studio-border">
              <Shelf
                label="Columns"
                fields={selectedWidget?.shelves.columns ?? []}
                onDrop={(f) => handleShelfDrop("columns", f)}
                onRemove={(id) => handleShelfRemove("columns", id)}
              />
            </div>
            <div className="border-b border-studio-border">
              <Shelf
                label="Rows"
                fields={selectedWidget?.shelves.rows ?? []}
                onDrop={(f) => handleShelfDrop("rows", f)}
                onRemove={(id) => handleShelfRemove("rows", id)}
              />
            </div>
            <Shelf
              label="Legend"
              fields={selectedWidget?.shelves.color ?? []}
              onDrop={(f) => handleShelfDrop("color", f)}
              onRemove={(id) => handleShelfRemove("color", id)}
              acceptType="dimension"
            />
            <FiltersShelf
              visualConditions={activePage.filterConditions.filter((c) => c.scope === "visual" && c.widgetId === selectedId)}
              pageConditions={activePage.filterConditions.filter((c) => c.scope === "page")}
              allPagesConditions={globalFilters}
              selectedWidgetId={selectedId}
              records={selectedDataset?.records ?? []}
              measureFields={activeMeasures}
              onAdd={(scope, condition) =>
                scope === "all_pages"
                  ? setGlobalFilters((prev) => [...prev, { ...condition, id: createFilterId(), scope }])
                  : addFilterCondition({ ...condition, scope })
              }
              onUpdate={updateFilterCondition}
              onRemove={removeFilterCondition}
            />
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
            const source = dataRegistry.sources.find(
              (s) => s.id === widget.datasetId,
            );
            const isDbSource =
              source?.access === "inline" &&
              source.queryBacked &&
              source.connectionId &&
              source.tableRef;
            const isCursor = source?.access === "cursor";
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
                onSelect={(id) => setSelectedId(id)}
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
              />
            );
          })}

          {/* Drill-through menu — appears after right-clicking a mark */}
          {drillthroughMenu && (() => {
            const targets = pages.filter((p) => p.id !== activePageId && p.drillthroughField === drillthroughMenu.field);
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
              className={`group flex items-center gap-1 rounded px-2 py-1 text-[11px] cursor-pointer shrink-0 ${
                page.id === activePageId
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-muted/50"
              }`}
              onClick={() => switchPage(page.id)}
              onDoubleClick={() => {
                const name = window.prompt("Rename dashboard", page.name);
                if (name && name.trim()) renamePage(page.id, name.trim());
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                const field = window.prompt(
                  `Drill-through target field for "${page.name}" (must match a Columns dimension used elsewhere). Leave blank to clear.`,
                  page.drillthroughField ?? "",
                );
                if (field !== null) setDrillthroughField(page.id, field.trim() || null);
              }}
              title="Double-click to rename · right-click to set as a drill-through target"
            >
              {page.drillthroughField && (
                <span className="text-[9px] px-1 rounded bg-accent/20 text-accent" title={`Drill-through target: ${page.drillthroughField}`}>
                  ⤵
                </span>
              )}
              <span className="max-w-[10rem] truncate">{page.name}</span>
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
                    if (window.confirm(`Delete "${page.name}"?`)) removePage(page.id);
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

      {/* MarksPanel — always in DOM, width animates in/out */}
      <div
        className="flex-shrink-0 overflow-hidden transition-all duration-200 ease-in-out h-full"
        style={{
          width: isSelected ? "16rem" : "0px",
          opacity: isSelected ? 1 : 0,
        }}
      >
        <div className="w-64 h-full">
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
          />
        </div>
      </div>

      {/* Bookmarks + Export — floating toolbar */}
      <div className="fixed bottom-12 right-6 z-50 flex items-center gap-2">
        <BookmarksPanel
          bookmarks={bookmarks}
          onApply={applyBookmark}
          onCapture={captureBookmark}
          onDelete={deleteBookmark}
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
    </div>
  );
}
