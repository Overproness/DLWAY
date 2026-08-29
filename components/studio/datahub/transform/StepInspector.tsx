"use client";

import { useMemo } from "react";
import { getTransform } from "@/lib/ml/preprocessing/registry";
import { inferSchema } from "@/lib/ml/preprocessing/schemaInference";
import type { DataFrame, PipelineStep } from "@/lib/ml/preprocessing/types";
import { SchemaProvider, type SchemaContextValue } from "@/components/studio/schema/SchemaContext";
import { ParamsForm } from "@/components/studio/PrepFlowPanel/ParamsForm";

function dataFrameToSchema(df: DataFrame | null): ReturnType<typeof inferSchema> | null {
  if (!df) return null;
  const headers = df.columns.map((c) => c.name);
  const rows: (string | number | null)[][] = [];
  for (let i = 0; i < df.rowCount; i++) {
    rows.push(df.columns.map((c) => c.values[i] as string | number | null));
  }
  return inferSchema("transform-preview", "preview", headers, rows);
}

/** Wraps the shared ParamsForm (chunk 8's cross-surface step inspector) in a SchemaContext built
 *  from the live preview DataFrame. Deliberately uses the *current* preview's schema for every
 *  step being edited rather than each step's precise pre-step input schema (which would need
 *  re-running the pipeline prefix up to index-1) — the column picker's suggestions may lag by a
 *  step in an edge case, but nothing about applying a step depends on this being exact; a column
 *  name can always be typed manually. */
export function StepInspector({
  step,
  previewDf,
  onParamsChange,
}: {
  step: PipelineStep | null;
  previewDf: DataFrame | null;
  onParamsChange: (stepId: string, params: Record<string, unknown>) => void;
}) {
  const schema = useMemo(() => dataFrameToSchema(previewDf), [previewDf]);
  const value = useMemo<SchemaContextValue>(() => ({ inputSchema: schema, inputSchemaRight: null }), [schema]);

  if (!step) {
    return <p className="p-3 text-xs text-muted-foreground">Select a step to edit its parameters.</p>;
  }
  const transform = getTransform(step.transformId);
  if (!transform) {
    return <p className="p-3 text-xs text-destructive">Unknown transform &quot;{step.transformId}&quot;.</p>;
  }

  return (
    <div className="flex flex-col gap-2 border border-studio-border rounded-lg bg-muted/20 p-3">
      <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
        Step editor · {step.label ?? transform.name}
      </span>
      <SchemaProvider value={value}>
        <ParamsForm step={step} transform={transform} onParamsChange={(params) => onParamsChange(step.id, params)} />
      </SchemaProvider>
    </div>
  );
}
