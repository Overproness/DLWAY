// Dashboard.tsx
import { useState, useCallback, useMemo } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toPng } from "html-to-image";
import type { SharedDataset } from "@/app/studio/page";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { MarksPanel } from "./dashboard/MarksPanel";
import { ChartTypePalette } from "./dashboard/ChartTypePalette";
import { CanvasWidget } from "./dashboard/CanvasWidget";
import type {
  DashboardWidget,
  Field,
  DashboardFilters,
} from "./dashboard/types";

// Field type detection (same as before)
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
  return "mixed";
}

const CANVAS_ID = "dashboard-canvas";

interface DashboardViewProps {
  sharedDataset?: SharedDataset | null;
}

export function DashboardView({ sharedDataset }: DashboardViewProps) {
  const [widgets, setWidgets] = useState<DashboardWidget[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<DashboardFilters>({
    segments: {},
    regions: {},
    dateRange: [0, 100],
  });

  const selectedWidget = widgets.find((w) => w.id === selectedId);

  // Derive dimensions and measures from dataset
  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!sharedDataset)
      return { activeDimensions: [] as Field[], activeMeasures: [] as Field[] };
    const dims: Field[] = [];
    const meas: Field[] = [];
    sharedDataset.headers.forEach((h) => {
      const t = detectColType(sharedDataset, h);
      if (t === "float64") meas.push({ name: h, type: "measure", id: h });
      else dims.push({ name: h, type: "dimension", id: h });
    });
    return { activeDimensions: dims, activeMeasures: meas };
  }, [sharedDataset]);

  // ── Widget manipulation ──────────────────────────────────────────────────────

  const addWidget = useCallback((chartType: string, x: number, y: number) => {
    const newWidget: DashboardWidget = {
      id: crypto.randomUUID(),
      chartType: chartType as DashboardWidget["chartType"],
      shelves: { columns: [], rows: [] },
      marks: { barSize: 40, opacity: 90, showLabels: false, showTooltip: true },
      customPalette: undefined,
      x,
      y,
      width: 320,
      height: 280,
    };
    setWidgets((prev) => [...prev, newWidget]);
    setSelectedId(newWidget.id);
  }, []);

  const removeWidget = useCallback(
    (id: string) => {
      setWidgets((prev) => prev.filter((w) => w.id !== id));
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

  // Drag‑and‑drop onto canvas
  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const chartKey = e.dataTransfer.getData("application/chart-type");
    if (!chartKey) return;

    const canvas = document.getElementById(CANVAS_ID);
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left - 160; // center the widget on cursor
    const y = e.clientY - rect.top - 30;

    addWidget(chartKey, Math.max(0, x), Math.max(0, y));
  };

  // ── Shelf & Marks handlers (for selected widget) ────────────────────────────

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

  // Update position / size from CanvasWidget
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

  // ── Chart data aggregation per widget ───────────────────────────────────────

  const getWidgetChartData = useCallback(
    (widget: DashboardWidget) => {
      if (!sharedDataset)
        return { chartData: [], measureKeys: [], hasConfig: false };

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

      if (!groupByField || measureFields.length === 0)
        return { chartData: [], measureKeys: measureFields, hasConfig: false };

      const grouped = new Map<string, Record<string, number>>();
      for (const row of sharedDataset.records) {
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
    [sharedDataset],
  );

  // ── Export canvas ───────────────────────────────────────────────────────────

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

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Left: Chart type palette (always visible) */}
      <ChartTypePalette />

      {/* Center: Canvas + optional FieldList & Shelves */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* When a widget is selected, show field list and shelves */}
        {selectedWidget && (
          <>
            <div className="flex h-full">
              {/* Field list (draggable dimensions/measures) */}
              <FieldList
                dimensions={activeDimensions}
                measures={activeMeasures}
                onDragStart={() => {}}
              />
              <div className="flex-1 flex flex-col">
                {/* Shelves */}
                <div className="border-b border-studio-border bg-studio-panel">
                  <div className="border-b border-studio-border">
                    <Shelf
                      label="Columns"
                      fields={selectedWidget.shelves.columns}
                      onDrop={(f) => handleShelfDrop("columns", f)}
                      onRemove={(id) => handleShelfRemove("columns", id)}
                    />
                  </div>
                  <Shelf
                    label="Rows"
                    fields={selectedWidget.shelves.rows}
                    onDrop={(f) => handleShelfDrop("rows", f)}
                    onRemove={(id) => handleShelfRemove("rows", id)}
                  />
                </div>
                {/* Canvas */}
                <div
                  id={CANVAS_ID}
                  className="flex-1 relative overflow-auto bg-studio-bg"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleCanvasDrop}
                  style={{ minHeight: 400 }}
                >
                  {widgets.map((widget) => {
                    const { chartData, measureKeys, hasConfig } =
                      getWidgetChartData(widget);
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
                        rawRecords={sharedDataset?.records}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
        {/* If no widget selected, still show the empty canvas */}
        {!selectedWidget && (
          <div
            id={CANVAS_ID}
            className="flex-1 relative overflow-auto bg-studio-bg"
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleCanvasDrop}
            style={{ minHeight: 400 }}
          >
            {widgets.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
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
              return (
                <CanvasWidget
                  key={widget.id}
                  widget={widget}
                  selected={false}
                  onSelect={setSelectedId}
                  onRemove={removeWidget}
                  onResizeStop={updateWidgetSize}
                  onDragStop={updateWidgetPosition}
                  chartData={chartData}
                  measureKeys={measureKeys}
                  hasConfig={hasConfig}
                  rawRecords={sharedDataset?.records}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Right: MarksPanel (only when a widget is selected) */}
      {selectedWidget && (
        <MarksPanel
          marks={selectedWidget.marks}
          customPalette={selectedWidget.customPalette}
          chartType={selectedWidget.chartType}
          onMarksChange={updateMarks}
          onPaletteChange={updatePalette}
          filters={filters}
          onFiltersChange={setFilters}
        />
      )}

      {/* Export button (always visible when widgets exist) */}
      {widgets.length > 0 && (
        <div className="fixed bottom-6 right-6 z-50">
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
