"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { TableIcon } from "lucide-react";
import { useDataWindow } from "./useDataWindow";
import { computeScrollScale } from "./scrollMapping";
import type { CellValue, GridColumn, GridDataSource } from "./types";

const ROW_HEIGHT = 28;
const DEFAULT_COLUMN_WIDTH = 140;
const INDEX_COLUMN_WIDTH = 44;
const SCROLL_HEIGHT_CAP_PX = 15_000_000;

export interface DataGridProps {
  source: GridDataSource;
  /** Rendered inline in each column header, next to the label — e.g. TypeBadgeDropdown /
   *  ColumnHeaderDropdown when this grid is adopted by a store-aware surface. The grid itself
   *  never imports a store, keeping it usable from Data Hub, PrepFlow, and the Transform window. */
  columnMenu?: (column: GridColumn) => ReactNode;
  rowHeight?: number;
  className?: string;
  emptyMessage?: string;
}

function formatCell(value: CellValue): { text: string; invalid: boolean } {
  if (value === null || value === undefined) return { text: "", invalid: false };
  if (typeof value === "number" && Number.isNaN(value)) return { text: "NaN", invalid: true };
  if (value === "NaN") return { text: "NaN", invalid: true };
  if (typeof value === "boolean") return { text: value ? "true" : "false", invalid: false };
  return { text: String(value), invalid: false };
}

export function DataGrid({
  source,
  columnMenu,
  rowHeight = ROW_HEIGHT,
  className,
  emptyMessage = "No data to preview",
}: DataGridProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const { rows, totalRows, ensureRange } = useDataWindow(source);
  const [jumpValue, setJumpValue] = useState("");

  const knownTotal = totalRows < 0 ? rows.size : totalRows;
  const { scale, effectiveRowHeight } = useMemo(
    () => computeScrollScale(knownTotal, rowHeight, SCROLL_HEIGHT_CAP_PX),
    [knownTotal, rowHeight],
  );

  const columnIndexByKey = useMemo(() => {
    const map = new Map<string, number>();
    source.columns.forEach((c, i) => map.set(c.key, i));
    return map;
  }, [source.columns]);

  const pinnedColumns = useMemo(() => source.columns.filter((c) => c.pinned === "left"), [source.columns]);
  const scrollColumns = useMemo(() => source.columns.filter((c) => c.pinned !== "left"), [source.columns]);
  const pinnedOffsets = useMemo(() => {
    const offsets: number[] = [];
    let acc = INDEX_COLUMN_WIDTH;
    for (const col of pinnedColumns) {
      offsets.push(acc);
      acc += col.width ?? DEFAULT_COLUMN_WIDTH;
    }
    return offsets;
  }, [pinnedColumns]);
  const pinnedWidth = pinnedOffsets.length > 0 ? pinnedOffsets[pinnedOffsets.length - 1] - INDEX_COLUMN_WIDTH + (pinnedColumns[pinnedColumns.length - 1]?.width ?? DEFAULT_COLUMN_WIDTH) : 0;

  const rowVirtualizer = useVirtualizer({
    count: knownTotal,
    getScrollElement: () => parentRef.current,
    estimateSize: () => effectiveRowHeight,
    overscan: 12,
  });

  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    count: scrollColumns.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => scrollColumns[index]?.width ?? DEFAULT_COLUMN_WIDTH,
    overscan: 4,
  });

  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualColumns = columnVirtualizer.getVirtualItems();
  const firstRow = virtualRows[0]?.index ?? 0;
  const lastRow = virtualRows.length > 0 ? virtualRows[virtualRows.length - 1].index : -1;

  useEffect(() => {
    if (lastRow >= firstRow) ensureRange(firstRow, lastRow + 1);
  }, [firstRow, lastRow, ensureRange]);

  const jumpToRow = useCallback(() => {
    const target = Number.parseInt(jumpValue, 10);
    if (Number.isFinite(target) && target >= 0 && target < knownTotal) {
      rowVirtualizer.scrollToIndex(target, { align: "start" });
    }
  }, [jumpValue, knownTotal, rowVirtualizer]);

  const bodyWidth = INDEX_COLUMN_WIDTH + pinnedWidth + columnVirtualizer.getTotalSize();

  if (source.columns.length === 0 && knownTotal === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 gap-3">
        <TableIcon className="h-12 w-12 text-muted-foreground/30" />
        <p className="text-sm font-medium">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className={`flex flex-col h-full min-h-0 ${className ?? ""}`}>
      {scale < 1 && (
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground border-b border-studio-border bg-muted/20 shrink-0">
          <span>{knownTotal.toLocaleString()} rows — scrollbar is compressed at this size.</span>
          <input
            className="w-24 px-1.5 py-0.5 rounded border border-studio-border bg-background text-xs"
            placeholder="Jump to row"
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && jumpToRow()}
          />
          <button
            type="button"
            className="px-2 py-0.5 rounded border border-studio-border hover:bg-studio-line-highlight/50"
            onClick={jumpToRow}
          >
            Go
          </button>
        </div>
      )}
      <div ref={parentRef} className="flex-1 min-h-0 overflow-auto relative" role="table">
        <div
          className="sticky top-0 z-10 flex bg-muted border-b border-studio-border text-xs font-mono"
          role="row"
          style={{ width: bodyWidth, minWidth: "100%" }}
        >
          <div
            className="shrink-0 px-3 py-2 text-left text-muted-foreground font-medium sticky left-0 bg-muted z-20"
            style={{ width: INDEX_COLUMN_WIDTH }}
            role="columnheader"
          >
            #
          </div>
          {pinnedColumns.map((col, i) => (
            <div
              key={col.key}
              className="shrink-0 px-3 py-2 text-left text-muted-foreground font-medium sticky bg-muted z-20 flex items-center justify-between gap-1"
              style={{ width: col.width ?? DEFAULT_COLUMN_WIDTH, left: pinnedOffsets[i] }}
              role="columnheader"
            >
              <span className="truncate">{col.label}</span>
              {columnMenu?.(col)}
            </div>
          ))}
          <div className="relative shrink-0" style={{ width: columnVirtualizer.getTotalSize(), height: "100%" }}>
            {virtualColumns.map((vc) => {
              const col = scrollColumns[vc.index];
              if (!col) return null;
              return (
                <div
                  key={col.key}
                  className="absolute top-0 px-3 py-2 text-left text-muted-foreground font-medium flex items-center justify-between gap-1"
                  style={{ width: vc.size, transform: `translateX(${vc.start}px)` }}
                  role="columnheader"
                >
                  <span className="truncate">{col.label}</span>
                  {columnMenu?.(col)}
                </div>
              );
            })}
          </div>
        </div>

        {knownTotal === 0 ? (
          <div className="flex items-center justify-center text-xs text-muted-foreground py-10">No rows</div>
        ) : (
          <div style={{ height: rowVirtualizer.getTotalSize(), width: bodyWidth, minWidth: "100%", position: "relative" }}>
            {virtualRows.map((vr) => {
              const rowData = rows.get(vr.index);
              return (
                <div
                  key={vr.key}
                  role="row"
                  className="absolute left-0 flex border-b border-studio-border hover:bg-studio-line-highlight/50 text-xs font-mono"
                  style={{ top: 0, transform: `translateY(${vr.start}px)`, height: vr.size, width: bodyWidth, minWidth: "100%" }}
                >
                  <div
                    className="shrink-0 px-3 py-2 text-muted-foreground/50 sticky left-0 bg-background"
                    style={{ width: INDEX_COLUMN_WIDTH }}
                    role="cell"
                  >
                    {rowData ? vr.index : ""}
                  </div>
                  {pinnedColumns.map((col, i) => {
                    const idx = columnIndexByKey.get(col.key) ?? -1;
                    const { text, invalid } = formatCell(rowData?.[idx] ?? null);
                    return (
                      <div
                        key={col.key}
                        role="cell"
                        className={`shrink-0 px-3 py-2 sticky bg-background truncate ${invalid ? "text-destructive font-semibold" : ""}`}
                        style={{ width: col.width ?? DEFAULT_COLUMN_WIDTH, left: pinnedOffsets[i] }}
                      >
                        {rowData ? text : <span className="inline-block h-3 w-3/4 rounded bg-muted animate-pulse" />}
                      </div>
                    );
                  })}
                  <div className="relative shrink-0" style={{ width: columnVirtualizer.getTotalSize(), height: "100%" }}>
                    {virtualColumns.map((vc) => {
                      const col = scrollColumns[vc.index];
                      if (!col) return null;
                      const idx = columnIndexByKey.get(col.key) ?? -1;
                      const { text, invalid } = formatCell(rowData?.[idx] ?? null);
                      return (
                        <div
                          key={col.key}
                          role="cell"
                          className={`absolute top-0 px-3 py-2 truncate ${invalid ? "text-destructive font-semibold" : ""}`}
                          style={{ width: vc.size, transform: `translateX(${vc.start}px)` }}
                        >
                          {rowData ? text : <span className="inline-block h-3 w-3/4 rounded bg-muted animate-pulse" />}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
