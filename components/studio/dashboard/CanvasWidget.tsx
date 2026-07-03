// dashboard/CanvasWidget.tsx
import { Rnd } from "react-rnd";
import { X, GripVertical, Pencil } from "lucide-react";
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
  isAggregating?: boolean;   // new prop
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
  isAggregating = false,    // default false
}: CanvasWidgetProps) {
  const handleClass = "widget-drag-handle";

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
      className={`group ${selected ? "ring-2 ring-primary" : ""}`}
      style={{ zIndex: selected ? 10 : 1 }}
    >
      {/* Floating controls — sit above the Rnd box, outside chart flow */}
      <div
        className="absolute -top-3 -right-3 z-20 flex items-center gap-1
                opacity-0 group-hover:opacity-100 transition-opacity duration-150"
      >
        {/* Drag pill */}
        <div
          className={`${handleClass} flex items-center gap-1 px-2 py-0.5
                bg-studio-panel border border-studio-border rounded-full
                shadow-lg cursor-grab active:cursor-grabbing select-none`}
        >
          <GripVertical className="h-3 w-3 text-muted-foreground" />
          <span className="text-[9px] text-muted-foreground leading-none">
            {CHART_REGISTRY.find((c) => c.key === widget.chartType)?.label ??
              widget.chartType}
          </span>
        </div>

        {/* Edit/select button */}
        <button
          className="flex items-center justify-center w-5 h-5 rounded-full
               bg-studio-panel border border-studio-border shadow-lg
               text-muted-foreground hover:text-primary
               hover:bg-primary/10 transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            onSelect(widget.id);
          }}
        >
          <Pencil className="h-3 w-3" />
        </button>

        {/* Delete button */}
        <button
          className="flex items-center justify-center w-5 h-5 rounded-full
               bg-studio-panel border border-studio-border shadow-lg
               text-muted-foreground hover:text-destructive
               hover:bg-destructive/10 transition-colors"
          onClick={(e) => {
            e.stopPropagation();
            onRemove(widget.id);
          }}
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      {/* Chart — full area, no title bar stealing space */}
      <div
        className="w-full h-full bg-studio-panel rounded-lg border border-studio-border overflow-hidden"
        onClick={(e) => {
          e.stopPropagation();
          onSelect(widget.id);
        }}
      >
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
          isAggregating={isAggregating}   // pass new prop
        />
      </div>
    </Rnd>
  );
}