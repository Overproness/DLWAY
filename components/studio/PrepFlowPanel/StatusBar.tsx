"use client";
import { Loader2 } from "lucide-react";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { LARGE_DATASET_THRESHOLD } from "../../../lib/ml/preprocessing/constants";
import { resolveDisplayNodeId } from "../../../lib/ml/preprocessing/graph/graphUtils";

const STATUS_LABEL: Record<string, string> = {
  idle: "Ready",
  running: "Running…",
  done: "Ready",
  error: "Error",
};

/** Bottom status bar: row/column counts, preview-vs-full execution mode, and a large-dataset
 *  warning for the currently displayed graph node's output (mirrors PrepFlowGrid.tsx's own
 *  selected-node-or-last-executed resolution, kept in sync independently since these are two
 *  separate always-mounted components). */
export function StatusBar() {
  const graph = usePrepFlowStore((s) => s.graph);
  const selectedNodeId = usePrepFlowStore((s) => s.selectedNodeId);
  const nodeResults = usePrepFlowStore((s) => s.nodeResults);
  const runStatus = usePrepFlowStore((s) => s.runStatus);

  const displayNodeId = resolveDisplayNodeId(graph, selectedNodeId, nodeResults);
  const result = displayNodeId ? nodeResults[displayNodeId] : undefined;
  const shown = result?.status === "ok" ? result.df : null;
  const realRowCount = shown?.rowCount ?? 0;
  const isSampled = realRowCount > LARGE_DATASET_THRESHOLD;

  return (
    <div className="flex h-7 flex-shrink-0 items-center gap-4 border-t border-studio-border bg-studio-panel px-3 text-[11px] text-muted-foreground">
      <span>{realRowCount.toLocaleString()} row{realRowCount === 1 ? "" : "s"}</span>
      <span>{shown?.columns.length ?? 0} column{(shown?.columns.length ?? 0) === 1 ? "" : "s"}</span>
      <span className={isSampled ? "text-warning" : ""}>
        {isSampled ? `Preview (sampled: ${LARGE_DATASET_THRESHOLD.toLocaleString()}-row cap)` : "Full dataset"}
      </span>
      <span className="ml-auto flex items-center gap-1.5">
        {runStatus === "running" && <Loader2 className="h-3 w-3 animate-spin" />}
        {STATUS_LABEL[runStatus] ?? runStatus}
      </span>
    </div>
  );
}
