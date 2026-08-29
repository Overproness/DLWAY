"use client";

import { useState } from "react";
import { Zap, GripVertical, X } from "lucide-react";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import type { PipelineStep } from "@/lib/ml/preprocessing/types";
import type { CompileStepsResult } from "@/lib/dataHub/transform/compileSql";

// Right sidebar from artboard 11a: "⠿ drag to reorder · click to time-travel the preview",
// "⚡ folds down to the source database · later steps run locally". The design's "fit:train"
// badge is omitted — it only ever applies to fitted ML transforms, none of which are on this
// surface (getDataHubRibbon() excludes the ML group entirely), so it can never actually appear.

export function AppliedStepsList({
  steps,
  previewAtStep,
  folding,
  onSelectStep,
  onToggleStep,
  onRemoveStep,
  onReorder,
  selectedStepId,
}: {
  steps: PipelineStep[];
  previewAtStep: number | null;
  folding: CompileStepsResult;
  onSelectStep: (stepId: string, index: number) => void;
  onToggleStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onReorder: (stepId: string, toIndex: number) => void;
  selectedStepId: string | null;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const lastEnabledIndex = (() => {
    for (let i = steps.length - 1; i >= 0; i--) if (steps[i].enabled) return i;
    return -1;
  })();

  return (
    <div className="flex w-64 shrink-0 flex-col gap-2 overflow-y-auto p-3">
      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Applied steps</span>
      {steps.length === 0 && <p className="text-xs text-muted-foreground">No steps yet — add one from the ribbon.</p>}
      {steps.map((step, index) => {
        const transform = getTransform(step.transformId);
        const isFolded = index < folding.foldedCount;
        const isPreviewCursor = (previewAtStep ?? lastEnabledIndex) === index;
        const isSelected = selectedStepId === step.id;
        return (
          <div
            key={step.id}
            draggable
            onDragStart={() => setDragId(step.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== step.id) onReorder(dragId, index);
              setDragId(null);
            }}
            onClick={() => onSelectStep(step.id, index)}
            className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
              isSelected ? "border-primary bg-primary/10" : "border-studio-border"
            } ${isPreviewCursor ? "ring-1 ring-primary/50" : ""} ${!step.enabled ? "opacity-50" : ""}`}
          >
            <GripVertical className="h-3 w-3 shrink-0 cursor-grab text-muted-foreground" />
            <span className="truncate font-medium">{step.label ?? transform?.name ?? step.transformId}</span>
            <div className="flex-1" />
            {isFolded && <Zap className="h-3 w-3 shrink-0 text-amber-500" aria-label="Folds to SQL" />}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStep(step.id);
              }}
              className="text-[10px] text-muted-foreground hover:text-foreground"
              title={step.enabled ? "Disable" : "Enable"}
            >
              {step.enabled ? "on" : "off"}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveStep(step.id);
              }}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
      {steps.length > 0 && (
        <p className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground">
          ⚡ folds down to the source database · later steps run locally
          <br />
          drag to reorder · click to time-travel the preview
        </p>
      )}
    </div>
  );
}
