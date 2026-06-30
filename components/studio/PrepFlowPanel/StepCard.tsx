"use client";
import { useState } from "react";
import { ChevronDown, ChevronRight, Trash2, GripVertical } from "lucide-react";
import { Switch } from "../../ui/switch";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { getTransform } from "../../../lib/ml/preprocessing/registry";
import type { PipelineStep, FittedStepState } from "../../../lib/ml/preprocessing/types";
import { ParamsForm } from "./ParamsForm";
import { ColumnTypeIcon } from "./ColumnTypeIcon";
import { StepValidationErrors } from "./StepValidationErrors";

const CATEGORY_COLORS: Record<string, string> = {
  structural: "bg-blue-100 text-blue-800",
  cleaning: "bg-green-100 text-green-800",
  encoding: "bg-purple-100 text-purple-800",
  scaling: "bg-orange-100 text-orange-800",
  text: "bg-yellow-100 text-yellow-800",
  datetime: "bg-cyan-100 text-cyan-800",
  timeseries: "bg-teal-100 text-teal-800",
  imbalance: "bg-red-100 text-red-800",
  validation: "bg-gray-100 text-gray-800",
  mlprep: "bg-indigo-100 text-indigo-800",
  featureEngineering: "bg-pink-100 text-pink-800",
  imaging: "bg-violet-100 text-violet-800",
  audio: "bg-lime-100 text-lime-800",
  specialized: "bg-amber-100 text-amber-800",
};

interface StepCardProps {
  step: PipelineStep;
  fittedState?: FittedStepState;
  index: number;
}

export function StepCard({ step, fittedState, index }: StepCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { toggleStep, removeStep, stepValidation, staleStepIds, inputSchema } = usePrepFlowStore();
  const transform = getTransform(step.transformId);
  if (!transform) return null;

  const colorClass = CATEGORY_COLORS[transform.category] ?? "bg-gray-100 text-gray-800";
  const fitSummary = fittedState && transform.describeFit
    ? transform.describeFit(fittedState.state as never)
    : fittedState ? "Fitted" : "Not yet fitted";

  const paramSummary = Object.entries(step.params)
    .filter(([, v]) => v != null && v !== "" && !Array.isArray(v))
    .slice(0, 2)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(", ");
  const validation = stepValidation[step.id];
  const issues = validation?.errors ?? [];
  const hasErrors = issues.some((issue) => issue.severity === "error");
  const isStale = staleStepIds.includes(step.id);
  const schemaMap = new Map(inputSchema?.columns.map((column) => [column.name, column]) ?? []);
  const boundColumns = [
    ...(validation?.binding.inputColumns ?? step.columnBinding?.inputColumns ?? []),
    ...(validation?.binding.targetColumns ?? step.columnBinding?.targetColumns ?? []),
  ];

  return (
    <div className={`border rounded-lg mb-2 ${!step.enabled ? "opacity-50" : ""} ${hasErrors ? "border-red-300" : isStale ? "border-yellow-300" : ""}`}>
      <div className="flex items-center gap-2 px-3 py-2">
        <GripVertical className="w-4 h-4 text-muted-foreground cursor-grab flex-shrink-0" />
        <span className="text-xs text-muted-foreground w-5 flex-shrink-0">{index + 1}</span>
        <Badge className={`text-xs flex-shrink-0 ${colorClass}`}>{transform.category}</Badge>
        <span className="font-medium text-sm flex-1 truncate">{step.label ?? transform.name}</span>
        {isStale && <Badge variant="outline" className="border-yellow-300 text-xs text-yellow-700">Stale</Badge>}
        {hasErrors && <Badge variant="destructive" className="text-xs">Invalid</Badge>}
        {boundColumns.slice(0, 3).map((column) => (
          <Badge key={column} variant="secondary" className="max-w-[120px] truncate text-xs">
            <ColumnTypeIcon type={schemaMap.get(column)?.type} />
            {column}
          </Badge>
        ))}
        {boundColumns.length > 3 && (
          <Badge variant="secondary" className="text-xs">+{boundColumns.length - 3}</Badge>
        )}
        {paramSummary && (
          <span className="text-xs text-muted-foreground truncate max-w-[200px]">{paramSummary}</span>
        )}
        <Switch
          checked={step.enabled}
          onCheckedChange={() => toggleStep(step.id)}
          className="flex-shrink-0"
        />
        <button
          onClick={() => setExpanded(x => !x)}
          className="flex-shrink-0 text-muted-foreground hover:text-foreground"
        >
          {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <Button
          variant="ghost"
          size="icon"
          className="w-7 h-7 flex-shrink-0"
          onClick={() => removeStep(step.id)}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </Button>
      </div>
      {expanded && (
        <div className="border-t px-3 py-3">
          {isStale && (
            <p className="mb-2 text-xs text-yellow-700">
              Re-run required because this fitted state was invalidated by a schema change.
            </p>
          )}
          <StepValidationErrors issues={issues} />
          {fittedState && (
            <p className="text-xs text-muted-foreground mb-2">
              {fitSummary}
              {fittedState.diagnostics.length > 0 && (
                <span className="ml-2 text-yellow-600">{fittedState.diagnostics[0]}</span>
              )}
            </p>
          )}
          <ParamsForm step={step} transform={transform} />
        </div>
      )}
    </div>
  );
}
