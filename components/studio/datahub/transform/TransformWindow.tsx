"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import { useTransformSession } from "@/lib/dataHub/transform/useTransformSession";
import { dataFrameSource } from "@/components/studio/grid/adapters/dataFrameSource";
import { DataGrid } from "@/components/studio/grid/DataGrid";
import { TransformRibbon } from "./TransformRibbon";
import { AppliedStepsList } from "./AppliedStepsList";
import { StepInspector } from "./StepInspector";
import { CodeDrawer } from "./CodeDrawer";

// Full-bleed overlay inside DataHubView per the plan (not a 4th ResizablePanel — would wreck the
// 18/62/20 layout — and not a route, since page.tsx has no routing). Follows artboard 11a's
// layout: top bar, ribbon (reduce/combine/column/row/quality — 11a's "ml" group is out of scope
// by the locked decision, and getDataHubRibbon() already excludes it), grid + step editor + code
// drawer in the center, applied steps on the right.
//
// Not reproduced from 11a, disclosed rather than faked: the Queries pane (no multi-query concept
// in TransformSession), Parameters (no parameterization built), the "reuse" box (no
// template/export system), "✨ Suggest cleanup" (no AI integration), and the schedule/output
// settings box (no scheduling system, and "Apply" here runs executeRecipe without yet wiring the
// result into datasetStore — see apply.ts's own disclosed scope).

export interface TransformWindowProps {
  recipeId: string;
  datasetId: string;
  baseVersionId: string;
  /** A LIMIT-10000-ish sample already materialized as a DataFrame — the plan's own preview size. */
  baseSampleDf: DataFrame;
  /** FROM-clause reference for the *full* source (a duckdbReader(...) result), used only to
   *  compute the fold indicator and the SQL shown in the code drawer — never queried by this
   *  component itself. */
  baseTableSql: string;
  onClose: () => void;
}

export function TransformWindow({ recipeId, datasetId, baseVersionId, baseSampleDf, baseTableSql, onClose }: TransformWindowProps) {
  const {
    session,
    previewDf,
    previewError,
    isPreviewLoading,
    folding,
    addStep,
    removeStep,
    moveStep,
    toggleStepEnabled,
    updateStepParams,
    setPreviewAtStep,
  } = useTransformSession({ recipeId, datasetId, baseVersionId }, baseSampleDf, baseTableSql);

  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

  // A fresh source id per distinct previewDf reference — dataFrameSource's cache is keyed on id,
  // and reusing a stale id here is exactly the bug TablePreview.tsx hit and fixed (chunk 4). A
  // useState-tracked counter, not a ref: see TablePreview.tsx's own comment on why.
  const activeDf = previewDf ?? baseSampleDf;
  const [gridTracked, setGridTracked] = useState({ id: 0, df: activeDf });
  let gridId = gridTracked.id;
  if (gridTracked.df !== activeDf) {
    gridId = gridTracked.id + 1;
    setGridTracked({ id: gridId, df: activeDf });
  }
  const gridSource = useMemo(() => dataFrameSource(`transform-preview-${gridId}`, activeDf), [gridId, activeDf]);

  const selectedStep = session.pipeline.steps.find((s) => s.id === selectedStepId) ?? null;

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-background">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-studio-border px-4">
        <span className="text-xs text-muted-foreground">DataHub</span>
        <span className="text-muted-foreground/50">/</span>
        <span className="text-[13px] font-semibold">Transform</span>
        <span className="text-muted-foreground/50">/</span>
        <span className="font-mono text-xs text-primary">{datasetId}</span>
        <div className="flex-1" />
        <span className="text-[11.5px] text-muted-foreground">
          {isPreviewLoading ? "previewing…" : `preview: ${session.previewMode} · ${session.sampleRows.toLocaleString()} rows`}
        </span>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>

      <TransformRibbon onAddStep={(transformId, params) => setSelectedStepId(addStep(transformId, params))} />

      <div className="flex min-h-0 flex-1 items-stretch">
        <div className="flex min-w-0 flex-1 flex-col border-r border-studio-border">
          {previewError && (
            <div className="border-b border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{previewError}</div>
          )}
          <div className="min-h-0 flex-1">
            <DataGrid source={gridSource} />
          </div>
          <div className="shrink-0 p-3">
            <StepInspector
              step={selectedStep}
              previewDf={previewDf ?? baseSampleDf}
              onParamsChange={updateStepParams}
            />
          </div>
          <CodeDrawer folding={folding} sql={folding.sql} />
        </div>
        <AppliedStepsList
          steps={session.pipeline.steps}
          previewAtStep={session.previewAtStep}
          folding={folding}
          selectedStepId={selectedStepId}
          onSelectStep={(stepId, index) => {
            setSelectedStepId(stepId);
            setPreviewAtStep(index);
          }}
          onToggleStep={toggleStepEnabled}
          onRemoveStep={(stepId) => {
            removeStep(stepId);
            if (selectedStepId === stepId) setSelectedStepId(null);
          }}
          onReorder={moveStep}
        />
      </div>
    </div>
  );
}
