import { useState, useCallback, useMemo, useEffect } from "react";
import { Download } from "lucide-react";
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
} from "./dashboard/types";
import {
  aggregateCursorDataset,
  AggregateResult,
} from "./dashboard/aggregateCursor";
import { aggregateDatabaseDataset } from "@/components/studio/dashboard/aggregate";
import { useAccountStore } from "@/lib/account-store";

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

interface DashboardViewProps {
  dataRegistry: DataRegistry;
}

export function DashboardView({ dataRegistry }: DashboardViewProps) {
  const [widgets, setWidgets] = useState<DashboardWidget[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<DashboardFilters>({
    segments: {},
    regions: {},
    dateRange: [0, 100],
  });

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

  // Build dimensions/measures from the selected widget's dataset (for the FieldList)
  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!selectedDataset)
      return { activeDimensions: [] as Field[], activeMeasures: [] as Field[] };
    const dims: Field[] = [];
    const meas: Field[] = [];
    selectedDataset.headers.forEach((h) => {
      const t = detectColType(selectedDataset, h);
      if (t === "float64") meas.push({ name: h, type: "measure", id: h });
      else dims.push({ name: h, type: "dimension", id: h });
    });
    return { activeDimensions: dims, activeMeasures: meas };
  }, [selectedDataset]);

  // ── Widget manipulation ──────────────────────────────────────────────────────
  const addWidget = useCallback(
    (chartType: string, x: number, y: number) => {
      const newWidget: DashboardWidget = {
        id: crypto.randomUUID(),
        chartType: chartType as DashboardWidget["chartType"],
        shelves: { columns: [], rows: [] },
        marks: {
          barSize: 40,
          opacity: 90,
          showLabels: false,
          showTooltip: true,
        },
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
    [dataRegistry.activeId],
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
    [selectedId],
  );

  const updateWidget = useCallback(
    (id: string, updater: (w: DashboardWidget) => DashboardWidget) => {
      setWidgets((prev) => prev.map((w) => (w.id === id ? updater(w) : w)));
    },
    [],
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
    (shelf: "columns" | "rows", field: Field) => {
      if (!selectedId) return;
      updateWidget(selectedId, (w) => ({
        ...w,
        shelves: {
          ...w.shelves,
          [shelf]: w.shelves[shelf].some((f) => f.id === field.id)
            ? w.shelves[shelf]
            : [...w.shelves[shelf], field],
        },
      }));
    },
    [selectedId, updateWidget],
  );

  const handleShelfRemove = useCallback(
    (shelf: "columns" | "rows", fieldId: string) => {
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

      if (!groupByField || measureFields.length === 0) {
        return { chartData: [], measureKeys: measureFields, hasConfig: false };
      }

      const isDbSource =
        source?.access === "inline" &&
        source.queryBacked &&
        source.connectionId &&
        source.tableRef;

      // Cursor or database (query-backed) source — use aggregated result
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
          chartData: result.chartData,
          measureKeys: measureFields,
          hasConfig: true,
        };
      }

      // Inline source (non‑query) — use pre-loaded datasetCache
      const ds = widget.datasetId ? datasetCache[widget.datasetId] : null;
      if (!ds) return { chartData: [], measureKeys: [], hasConfig: false };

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

      return { chartData, measureKeys: measureFields, hasConfig: true };
    },
    [datasetCache, aggregateCache, dataRegistry.sources],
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
                shelves: { columns: [], rows: [] },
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
          className="flex-shrink-0 overflow-hidden transition-all duration-200 ease-in-out"
          style={{
            maxHeight: isSelected ? "6rem" : "0px",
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
            <Shelf
              label="Rows"
              fields={selectedWidget?.shelves.rows ?? []}
              onDrop={(f) => handleShelfDrop("rows", f)}
              onRemove={(id) => handleShelfRemove("rows", id)}
            />
          </div>
        </div>

        {/* Canvas */}
        <div
          id={CANVAS_ID}
          className="flex-1 relative overflow-auto bg-studio-bg"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleCanvasDrop}
          onClick={() => setSelectedId(null)}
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
              />
            );
          })}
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
            marks={
              selectedWidget?.marks ?? {
                barSize: 40,
                opacity: 90,
                showLabels: false,
                showTooltip: true,
              }
            }
            customPalette={selectedWidget?.customPalette}
            chartType={selectedWidget?.chartType ?? "line"}
            onMarksChange={updateMarks}
            onPaletteChange={updatePalette}
            filters={filters}
            onFiltersChange={setFilters}
          />
        </div>
      </div>

      {/* Export button */}
      {widgets.length > 0 && (
        <div className="fixed bottom-12 right-6 z-50">
          <Button
            onClick={exportCanvas}
            size="sm"
            className="gap-1.5 shadow-lg"
          >
            <Download className="h-4 w-4" /> Export PNG
          </Button>
        </div>
      )}
    </div>
  );
}
