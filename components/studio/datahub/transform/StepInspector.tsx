"use client";

import { useEffect, useMemo, useState } from "react";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import { inferSchema } from "@/lib/ml/preprocessing/schemaInference";
import type { DataFrame, PipelineStep, RecipeParameter } from "@/lib/ml/preprocessing/types";
import { SchemaProvider, type SchemaContextValue } from "@/components/studio/schema/SchemaContext";
import { ParamsForm } from "@/components/studio/PrepFlowPanel/ParamsForm";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { loadDatasetSource } from "@/lib/dataHub/transform/loadDatasetSource";
import { getSecondaryDatasetId } from "@/lib/dataHub/transform/useTransformSession";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { FieldLabel, Panel, hubSelectClass } from "../ui/hub";

function dataFrameToSchema(df: DataFrame | null): ReturnType<typeof inferSchema> | null {
  if (!df) return null;
  const headers = df.columns.map((c) => c.name);
  const rows: (string | number | null)[][] = [];
  for (let i = 0; i < df.rowCount; i++) rows.push(df.columns.map((c) => c.values[i] as string | number | null));
  return inferSchema("transform-preview", "preview", headers, rows);
}

/** The shared cross-surface ParamsForm in a SchemaContext. `previewDf` must be the data as of just
 *  *before* the edited step (TransformWindow re-runs that prefix) — a freshly added column-select
 *  would otherwise empty the very column list its own picker needs. */
export function StepInspector({
  step,
  previewDf,
  onParamsChange,
  projectId,
  engine,
  excludeDatasetId,
  sampleRows,
  parameters,
  parameterValues,
  parameterIssues,
}: {
  step: PipelineStep | null;
  parameters?: RecipeParameter[];
  parameterValues?: Record<string, unknown>;
  /** Parameter problems for this step (unknown name, missing value). */
  parameterIssues?: string[];
  previewDf: DataFrame | null;
  onParamsChange: (stepId: string, params: Record<string, unknown>) => void;
  /** Only needed for multiInput steps (join/union), to load the secondary dataset's schema. */
  projectId?: string;
  engine?: EngineHandle;
  /** The dataset being transformed — excluded from the secondary-dataset picker. */
  excludeDatasetId?: string;
  sampleRows?: number;
}) {
  const schema = useMemo(() => dataFrameToSchema(previewDf), [previewDf]);
  const transform = step ? getTransform(step.transformId) : null;
  const isMultiInput = !!transform?.multiInput;
  const secondaryDatasetId = step ? getSecondaryDatasetId(step) : undefined;

  const datasetOrder = useDatasetStore((s) => s.datasetOrder);
  const datasets = useDatasetStore((s) => s.datasets);

  const [loadedRightSchema, setLoadedRightSchema] = useState<{ datasetId: string; df: DataFrame } | null>(null);
  useEffect(() => {
    if (!isMultiInput || !secondaryDatasetId || !engine || !projectId) return;
    let cancelled = false;
    loadDatasetSource(projectId, secondaryDatasetId, engine, sampleRows ?? 200)
      .then((source) => {
        if (!cancelled && source) setLoadedRightSchema({ datasetId: secondaryDatasetId, df: source.sampleDf });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isMultiInput, secondaryDatasetId, engine, projectId, sampleRows]);

  const rightSchema = useMemo(
    () => (loadedRightSchema && loadedRightSchema.datasetId === secondaryDatasetId ? dataFrameToSchema(loadedRightSchema.df) : null),
    [loadedRightSchema, secondaryDatasetId],
  );
  const previewRows = useMemo(() => {
    if (!previewDf) return undefined;
    return Array.from({ length: Math.min(3, previewDf.rowCount) }, (_, i) => Object.fromEntries(previewDf.columns.map((c) => [c.name, c.values[i] ?? null])));
  }, [previewDf]);
  const value = useMemo<SchemaContextValue>(() => ({ inputSchema: schema, inputSchemaRight: rightSchema, previewRows }), [schema, rightSchema, previewRows]);

  if (!step) {
    return <Panel className="px-3.5 py-3 text-xs text-muted-foreground">Select a step on the right to edit it, or add one from the ribbon above.</Panel>;
  }
  if (!transform) {
    return <Panel tone="danger" className="px-3.5 py-3 text-xs text-hub-danger">Unknown transform “{step.transformId}”.</Panel>;
  }

  return (
    <Panel className="flex flex-col gap-2.5 px-[13px] py-[11px]">
      {transform.description && <span className="text-[11.5px] text-muted-foreground">{transform.description}</span>}
      {isMultiInput && (
        <label className="flex items-center gap-2">
          <FieldLabel>secondary dataset</FieldLabel>
          <select
            className={`${hubSelectClass} min-w-0 flex-1 py-1 text-xs`}
            value={secondaryDatasetId ?? ""}
            onChange={(e) => onParamsChange(step.id, { secondaryDatasetId: e.target.value || undefined })}
          >
            <option value="">Choose a dataset…</option>
            {datasetOrder
              .filter((id) => id !== excludeDatasetId && !datasets[id]?.deletedAt)
              .map((id) => (
                <option key={id} value={id}>
                  {datasets[id]?.name ?? id}
                </option>
              ))}
          </select>
        </label>
      )}
      {parameterIssues && parameterIssues.length > 0 && (
        <div className="flex flex-col gap-0.5 text-[11.5px] text-hub-danger">
          {parameterIssues.map((message) => (
            <span key={message}>{message}</span>
          ))}
        </div>
      )}
      <SchemaProvider value={value}>
        <ParamsForm
          step={step}
          transform={transform}
          onParamsChange={(params) => onParamsChange(step.id, params)}
          parameters={parameters ?? []}
          parameterValues={parameterValues}
        />
      </SchemaProvider>
    </Panel>
  );
}
