"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import type { PipelineStep } from "@/lib/ml/preprocessing/types";
import type { CompileStepsResult } from "@/lib/dataHub/transform/compileSql";
import { cn } from "@/lib/utils";
import { SectionLabel } from "../ui/hub";

// Right rail of artboard 11a: "⠿ drag to reorder · click to time-travel the preview" and
// "⚡ folds down to the source database · later steps run locally". No "fit:train" badge — that
// only applies to fitted ML transforms, which aren't on the DataHub ribbon.

export function AppliedStepsList({
  steps,
  previewAtStep,
  folding,
  onSelectStep,
  onToggleStep,
  onRemoveStep,
  onReorder,
  selectedStepId,
  failedStepId,
  failedError,
}: {
  steps: PipelineStep[];
  previewAtStep: number | null;
  folding: CompileStepsResult;
  onSelectStep: (stepId: string, index: number) => void;
  onToggleStep: (stepId: string) => void;
  onRemoveStep: (stepId: string) => void;
  onReorder: (stepId: string, toIndex: number) => void;
  selectedStepId: string | null;
  /** The step the strict-mode preview fit failed on — shown red instead of silently passing through. */
  failedStepId?: string | null;
  failedError?: string | null;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const lastEnabledIndex = steps.reduce((last, step, i) => (step.enabled ? i : last), -1);

  return (
    <div className="flex min-h-0 flex-col gap-[7px]">
      <SectionLabel right={steps.length > 0 ? `${steps.length}` : undefined}>Applied steps</SectionLabel>
      {steps.length === 0 && <p className="text-xs leading-relaxed text-muted-foreground">No steps yet, pick a transform from the ribbon, or Suggest cleanup.</p>}
      {steps.map((step, index) => {
        const transform = getTransform(step.transformId);
        const folded = index < folding.foldedCount;
        const cursor = (previewAtStep ?? lastEnabledIndex) === index;
        const selected = selectedStepId === step.id;
        const failed = failedStepId === step.id;
        return (
          <div
            key={step.id}
            draggable
            onDragStart={() => setDragId(step.id)}
            onDragEnd={() => {
              setDragId(null);
              setDropIndex(null);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDropIndex(index);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== step.id) onReorder(dragId, index);
              setDragId(null);
              setDropIndex(null);
            }}
            onClick={() => onSelectStep(step.id, index)}
            title={failed ? (failedError ?? undefined) : undefined}
            className={cn(
              "group flex cursor-pointer items-center gap-2 rounded-lg border px-[11px] py-1.5 transition-colors",
              failed ? "border-hub-danger/60 bg-hub-danger/[0.08]" : selected ? "border-primary/50 bg-primary/[0.08]" : "border-border/55 hover:bg-foreground/[0.03]",
              !step.enabled && "opacity-50",
              dropIndex === index && dragId && dragId !== step.id && "ring-1 ring-primary/50",
            )}
          >
            <span className="cursor-grab text-[11px] text-muted-foreground/50">⠿</span>
            <span className={cn("min-w-0 truncate text-xs", failed ? "font-semibold text-hub-danger" : selected ? "font-semibold text-primary" : "text-foreground/75")}>
              {step.label ?? transform?.name ?? step.transformId}
            </span>
            <span className="flex-1" />
            {cursor && steps.length > 1 && <span className="shrink-0 font-mono text-[9.5px] text-primary/80" title="The preview shows the data as of this step">◉</span>}
            {failed ? (
              <span className="shrink-0 text-[11px] font-semibold text-hub-danger">!</span>
            ) : (
              folded && (
                <span className="shrink-0 font-mono text-[9.5px] text-hub-warn" title="Runs as SQL in the engine">
                  SQL
                </span>
              )
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStep(step.id);
              }}
              title={step.enabled ? "Disable step" : "Enable step"}
              className="hidden shrink-0 font-mono text-[9.5px] text-muted-foreground hover:text-foreground group-hover:block"
            >
              {step.enabled ? "on" : "off"}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveStep(step.id);
              }}
              title="Remove step"
              className="hidden shrink-0 text-muted-foreground hover:text-hub-danger group-hover:block"
            >
              <X className="h-3 w-3" />
            </button>
            <span className={cn("shrink-0 text-[11px] group-hover:hidden", selected ? "text-primary" : "text-muted-foreground/60")}>•</span>
          </div>
        );
      })}
      {steps.length > 0 && (
        <span className="text-[10.5px] leading-normal text-muted-foreground/80">
          SQL steps fold down to the engine · later steps run locally
          <br />
          ⠿ drag to reorder · click to time-travel the preview
        </span>
      )}
    </div>
  );
}
