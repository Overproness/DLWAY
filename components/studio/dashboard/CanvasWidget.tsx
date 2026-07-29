// dashboard/CanvasWidget.tsx
import { memo } from "react";
import { Rnd } from "react-rnd";
import { X, GripVertical, Pencil, Bookmark as BookmarkIcon } from "lucide-react";
import { ChartArea } from "./ChartArea";
import { SlicerWidget } from "./SlicerWidget";
import { Button } from "@/components/ui/button";
import type { DashboardBookmark, DashboardParameter, DashboardWidget } from "./types";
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
  groupByField?: string | null;
  onSlicerSelectionChange?: (id: string, values: (string | number)[]) => void;
  colorField?: string | null;
  sizeField?: string | null;
  shapeField?: string | null;
  detailField?: string | null;
  tooltipFields?: string[];
  playAxisField?: string | null;
  bookmarks?: DashboardBookmark[];
  onApplyBookmark?: (bookmark: DashboardBookmark) => void;
  parameters?: DashboardParameter[];
  /** Pops the widget's drillPath back to `toLevel` entries (0 = fully reset to the top level). */
  onDrillUp?: (widgetId: string, toLevel: number) => void;
}

// Memoized: the canvas can hold many widgets, and editing/dragging/resizing
// ONE of them shouldn't re-render every other widget's chart. Callers must
// keep this component's props reference-stable (see Dashboard.tsx's
// getTooltipFields / stable onSelect) or memo silently does nothing.
export const CanvasWidget = memo(function CanvasWidget({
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
  groupByField,
  onSlicerSelectionChange,
  colorField,
  sizeField,
  shapeField,
  detailField,
  tooltipFields,
  playAxisField,
  bookmarks,
  onApplyBookmark,
  parameters,
  onDrillUp,
}: CanvasWidgetProps) {
  const handleClass = "widget-drag-handle";
  // Columns holding 2+ dimension fields forms a drill-down hierarchy (treemap/matrix) —
  // outer->inner, e.g. [Country, Age]. drillPath tracks which values are already selected at
  // the shallower levels; there's a deeper level to drill into while it's shorter than that.
  const hierarchyDimCount = widget.shelves.columns.filter((f) => f.type === "dimension").length;
  const drillPath = widget.drillPath ?? [];
  const hasDeeperLevel = hierarchyDimCount > 1 && drillPath.length < hierarchyDimCount - 1;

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
      {/* Chart — title bar (only when set) + chart area */}
      <div
        className="relative w-full h-full bg-studio-panel rounded-lg border border-studio-border overflow-hidden flex flex-col"
        onClick={(e) => {
          e.stopPropagation();
          onSelect(widget.id);
        }}
      >
        {widget.customBackground?.url && (
          <div
            className="absolute inset-0 bg-cover bg-center pointer-events-none"
            style={{
              backgroundImage: `url(${widget.customBackground.url})`,
              opacity: widget.customBackground.opacity / 100,
            }}
          />
        )}
        {widget.marks.title && (
          <div className="shrink-0 px-2.5 py-1 text-[11px] font-semibold text-foreground/90 border-b border-studio-border truncate">
            {widget.marks.title}
          </div>
        )}
        {drillPath.length > 0 && (
          <div className="shrink-0 flex items-center gap-1 px-2.5 py-1 text-[10px] border-b border-studio-border bg-primary/5 overflow-x-auto">
            <button
              className="text-primary hover:underline shrink-0"
              onClick={(e) => {
                e.stopPropagation();
                onDrillUp?.(widget.id, 0);
              }}
            >
              All
            </button>
            {drillPath.map((value, i) => (
              <span key={i} className="flex items-center gap-1 shrink-0">
                <span className="text-muted-foreground">/</span>
                <button
                  className={`hover:underline ${i === drillPath.length - 1 ? "text-foreground font-semibold" : "text-primary"}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDrillUp?.(widget.id, i + 1);
                  }}
                >
                  {value}
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex-1 min-h-0">
          {widget.chartType === "slicer" ? (
            <SlicerWidget
              widget={widget}
              records={rawRecords}
              onSelectionChange={(values) => onSlicerSelectionChange?.(widget.id, values)}
            />
          ) : widget.chartType === "button" ? (
            <div className="h-full flex items-center justify-center p-2">
              {(() => {
                const bookmark = bookmarks?.find((b) => b.id === widget.marks.buttonBookmarkId);
                return (
                  <Button
                    size="sm"
                    className="gap-1.5"
                    disabled={!bookmark}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (bookmark) onApplyBookmark?.(bookmark);
                    }}
                  >
                    <BookmarkIcon className="h-3.5 w-3.5" />
                    {widget.marks.title || bookmark?.name || "Pick a bookmark →"}
                  </Button>
                );
              })()}
            </div>
          ) : (
            <ChartArea
              data={chartData}
              measureKeys={measureKeys}
              chartType={widget.chartType}
              marks={widget.marks}
              hasConfig={hasConfig}
              rawRecords={rawRecords}
              customPalette={widget.customPalette}
              width={widget.width}
              height={widget.height}
              isAggregating={isAggregating}   // pass new prop
              groupByField={groupByField}
              widgetId={widget.id}
              colorField={colorField}
              sizeField={sizeField}
              shapeField={shapeField}
              detailField={detailField}
              tooltipFields={tooltipFields}
              parameters={parameters}
              drillDownEnabled={hasDeeperLevel}
              playAxisField={playAxisField}
            />
          )}
        </div>
      </div>
    </Rnd>
  );
});