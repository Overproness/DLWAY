"use client";
import { useMemo } from "react";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { formatCellValue, type ColumnFormatSpec } from "../../../lib/ml/preprocessing/columnFormat";
import type { Column } from "../../../lib/ml/preprocessing/types";
import { resolveDisplayNodeId } from "../../../lib/ml/preprocessing/graph/graphUtils";
import { dataFrameToSchema } from "../../../lib/ml/preprocessing/graph/schemaAtNode";
import { ColumnHeaderDropdown } from "./ColumnHeaderDropdown";
import { TypeBadgeDropdown } from "./TypeBadgeDropdown";

const GRID_ROWS = 100;

/** Per-column quality indicator (PLAN 3.12's "quality bar") — valid vs. null share, computed
 *  directly from the column's values. There's no separate "invalid" concept in the DataFrame
 *  engine (a value is either present or null), so this is a two-way split, not the three-way
 *  valid/null/invalid split the reference spec describes. */
function QualityBar({ column }: { column: Column }) {
  // Full column scan — memoized on the column's own values so it doesn't
  // re-run every time PrepFlowGrid re-renders because some OTHER node's
  // result changed (nodeResults is subscribed as a whole object below).
  const validPct = useMemo(() => {
    const total = column.values.length || 1;
    const nullCount = column.values.filter((v) => v == null).length;
    return Math.round(((total - nullCount) / total) * 100);
  }, [column.values]);
  return (
    <div className="mt-1 h-[3px] w-full overflow-hidden rounded-full bg-muted" title={`${validPct}% valid`}>
      <div className={`h-full ${validPct === 100 ? "bg-success/70" : validPct < 70 ? "bg-warning" : "bg-success/70"}`} style={{ width: `${validPct}%` }} />
    </div>
  );
}

/** The primary, always-visible grid for the PrepFlow tab — one full-width table showing the
 *  currently SELECTED canvas node's resolved output (falling back to the last executed node in
 *  topological order when nothing is selected), with clickable type badges, filter/standardize
 *  dropdowns, and a quality bar on every column. Re-pointed at the node-graph execution model
 *  (was previewBefore/previewAfter off the old linear pipeline) — every header action now
 *  chains/updates a step node immediately downstream of the displayed node instead of appending
 *  to a ledger (PLAN §2: "re-verify it still works against the new node-based execution model"). */
export function PrepFlowGrid() {
  const graph = usePrepFlowStore((s) => s.graph);
  const selectedNodeId = usePrepFlowStore((s) => s.selectedNodeId);
  const nodeResults = usePrepFlowStore((s) => s.nodeResults);

  const displayNodeId = useMemo(
    () => resolveDisplayNodeId(graph, selectedNodeId, nodeResults),
    [selectedNodeId, nodeResults, graph],
  );

  const result = displayNodeId ? nodeResults[displayNodeId] : undefined;
  const df = result?.status === "ok" ? result.df : null;

  // O(rows * cols) schema derivation — memoized on the specific displayed
  // dataframe so it doesn't re-run every time PrepFlowGrid re-renders due to
  // an unrelated node's result changing elsewhere in the graph (nodeResults
  // is subscribed as a whole object above).
  const nodeSchema = useMemo(
    () => (df && displayNodeId ? dataFrameToSchema(df, displayNodeId, "current") : null),
    [df, displayNodeId],
  );

  if (!df || !displayNodeId || !nodeSchema) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {graph?.nodes.length ? "Select a node on the canvas to preview its output…" : "Attach a dataset to get started…"}
      </div>
    );
  }

  const schemaMap = new Map(nodeSchema.columns.map((column) => [column.name, column]));
  const columnFormats = (df.metadata?.columnFormats as Record<string, ColumnFormatSpec> | undefined) ?? {};

  // Added/dropped column highlighting compares against the displayed node's immediate upstream
  // input (if any) — source/output nodes have nothing to compare against, so no highlighting.
  const upstreamNodeId = graph?.edges.find((e) => e.target === displayNodeId)?.source;
  const upstreamResult = upstreamNodeId ? nodeResults[upstreamNodeId] : undefined;
  const upstreamDf = upstreamResult?.status === "ok" ? upstreamResult.df : null;
  const beforeColNames = new Set((upstreamDf ?? df).columns.map((c) => c.name));
  const afterColNames = new Set(df.columns.map((c) => c.name));
  const addedCols = upstreamDf ? new Set([...afterColNames].filter((n) => !beforeColNames.has(n))) : new Set<string>();
  const droppedCols = upstreamDf ? new Set([...beforeColNames].filter((n) => !afterColNames.has(n))) : new Set<string>();

  const rows = Math.min(df.rowCount, GRID_ROWS);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex-1 overflow-auto">
        <table className="min-w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-studio-panel">
            <tr>
              <th className="border-b border-studio-border px-2 py-1.5 text-left font-medium text-muted-foreground">#</th>
              {df.columns.map((col) => {
                const meta = schemaMap.get(col.name);
                const sampleValue = col.values.find((v) => v != null) ?? null;
                return (
                  <th key={col.name} className="border-b border-studio-border px-2 py-1.5 text-left font-medium">
                    <div className="flex items-center gap-1">
                      <TypeBadgeDropdown
                        columnName={col.name}
                        type={meta?.type ?? col.type}
                        semanticType={meta?.semanticType}
                        sampleValue={sampleValue}
                        currentFormat={columnFormats[col.name]}
                        nodeId={displayNodeId}
                      />
                      <span className="truncate" title={col.name}>{col.name}</span>
                      <ColumnHeaderDropdown df={df} columnName={col.name} nodeId={displayNodeId} />
                      {addedCols.has(col.name) && <span className="ml-auto flex-shrink-0 rounded-sm bg-success/15 px-1 text-[9px] font-medium text-success">new</span>}
                    </div>
                    <QualityBar column={col} />
                  </th>
                );
              })}
              {droppedCols.size > 0 && [...droppedCols].map((name) => (
                <th key={`dropped-${name}`} className="border-b border-studio-border bg-red-50 px-2 py-1.5 text-left font-medium text-red-500 line-through dark:bg-red-950/30">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, i) => (
              <tr key={i} className="border-b border-studio-border/60 hover:bg-muted/30">
                <td className="px-2 py-1 text-muted-foreground">{i + 1}</td>
                {df.columns.map((col) => {
                  const val = col.values[i];
                  const format = columnFormats[col.name];
                  return (
                    <td key={col.name} className="whitespace-nowrap px-2 py-1">
                      {val == null
                        ? <span className="italic text-muted-foreground">null</span>
                        : format ? formatCellValue(val, format) : String(val)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {df.rowCount > GRID_ROWS && (
        <p className="flex-shrink-0 border-t border-studio-border py-1 text-center text-[11px] text-muted-foreground">
          Showing {GRID_ROWS} of {df.rowCount.toLocaleString()} rows
        </p>
      )}
    </div>
  );
}
