// dashboard/CanvasWidget.tsx
import { Rnd } from "react-rnd";
import { X, GripVertical } from "lucide-react";
import { ChartArea } from "./ChartArea";
import type { DashboardWidget } from "./types";
import { CHART_REGISTRY } from "@/components/studio/chart-registry";

interface CanvasWidgetProps {
  widget: DashboardWidget;
  selected: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onResizeStop: (id: string, size: { width: number; height: number }) => void;
  onDragStop: (id: string, pos: { x: number; y: number }) => void;
  chartData: Record<string, unknown>[];
  measureKeys: string[];
  hasConfig: boolean;
  rawRecords?: Record<string, unknown>[];
}

export function CanvasWidget({
  widget,
  selected,
  onSelect,
  onRemove,
  onResizeStop,
  onDragStop,
  chartData,
  measureKeys,
  hasConfig,
  rawRecords,
}: CanvasWidgetProps) {
  const handleClass = "widget-drag-handle"; // used to restrict dragging to the bar

  return (
    <Rnd
      bounds="parent"
      size={{ width: widget.width, height: widget.height }}
      position={{ x: widget.x, y: widget.y }}
      onDragStop={(e, d) => onDragStop(widget.id, { x: d.x, y: d.y })}
      onResizeStop={(e, dir, ref, delta, position) => {
        onResizeStop(widget.id, {
          width: ref.offsetWidth,
          height: ref.offsetHeight,
        });
        onDragStop(widget.id, { x: position.x, y: position.y });
      }}
      dragHandleClassName={handleClass}
      className={`${selected ? "ring-2 ring-primary" : ""}`}
      style={{ zIndex: selected ? 10 : 1 }}
    >
      <div
        className="w-full h-full bg-studio-panel rounded-lg border border-studio-border relative overflow-hidden flex flex-col"
        onClick={() => onSelect(widget.id)}
      >
        {/* Drag handle / title bar */}
        <div
          className={`${handleClass} flex items-center justify-between px-2 py-1 bg-studio-panel border-b border-studio-border shrink-0 cursor-grab active:cursor-grabbing`}
        >
          <div className="flex items-center gap-1">
            <GripVertical className="h-3 w-3 text-muted-foreground" />
            <span className="text-[10px] text-muted-foreground">
              {CHART_REGISTRY.find(c => c.key === widget.chartType)?.label ?? widget.chartType}
            </span>
          </div>
          <button
            className="p-0.5 rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(widget.id);
            }}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
        {/* Chart area – fills remaining space */}
        <div className="flex-1 min-h-0">
          <ChartArea
            data={chartData}
            measureKeys={measureKeys}
            chartType={widget.chartType}
            barSize={widget.marks.barSize}
            opacity={widget.marks.opacity}
            showLabels={widget.marks.showLabels}
            showTooltip={widget.marks.showTooltip}
            hasConfig={hasConfig}
            rawRecords={rawRecords}
            customPalette={widget.customPalette}
            width={widget.width}
            height={widget.height}
          />
        </div>
      </div>
    </Rnd>
  );
}