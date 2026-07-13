"use client";
import { Badge } from "../../ui/badge";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { Database } from "lucide-react";

export function PipelineSummaryBadge() {
  const { pipeline, previewBefore, previewAfter, runStatus, inputSchema } = usePrepFlowStore();
  if (!pipeline) return null;

  const stepCount = pipeline.steps.filter(s => s.enabled).length;
  const totalSteps = pipeline.steps.length;
  const fittedCount = Object.keys(pipeline.fittedStates).length;
  const isFitted = fittedCount === stepCount && stepCount > 0;

  const inCols = previewBefore?.columns.length ?? "?";
  const outCols = previewAfter?.columns.length ?? "?";

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <Badge variant="outline" className="text-xs">
        {stepCount}/{totalSteps} steps
      </Badge>
      <Badge variant="outline" className="text-xs">
        {inCols} → {outCols} cols
      </Badge>
      {inputSchema && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Database className="h-3 w-3" />
          {inputSchema.datasetName}
          {" · "}
          {inputSchema.rowCount.toLocaleString()} rows
          {" · "}
          {inputSchema.columns.length} cols
        </span>
      )}
      {isFitted ? (
        <Badge variant="default" className="text-xs bg-success text-success-foreground">Fitted</Badge>
      ) : (
        <Badge variant="secondary" className="text-xs">Not fitted</Badge>
      )}
      {runStatus === "running" && (
        <Badge variant="secondary" className="text-xs animate-pulse">Running…</Badge>
      )}
      {runStatus === "error" && (
        <Badge variant="destructive" className="text-xs">Error</Badge>
      )}
    </div>
  );
}
