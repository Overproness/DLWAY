"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Button } from "../../ui/button";
import { ScrollArea } from "../../ui/scroll-area";
import { Progress } from "../../ui/progress";
import { Database, Loader2, Play, Save } from "lucide-react";
import type { DataSource, ParsedDataset } from "../../../lib/dataHub/types";
import type { DatasetSchema, ColumnMeta } from "../../../lib/ml/preprocessing/columnSchema";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { usePreprocessingWorker } from "../../../hooks/use-preprocessing-worker";
import { useDatasetBridge } from "../../../hooks/use-dataset-bridge";
import { serializePrepFlow } from "../../../lib/ml/preprocessing/serialization";
import { deserializeDataFrame } from "../../../lib/ml/preprocessing/types";
import type { DataFrame, PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import { markDependentsStale, setActiveAsset, upsertAsset } from "../../../lib/project-store";
import { StepCard } from "./StepCard";
import { AddStepMenu } from "./AddStepMenu";
import { DataPreview } from "./DataPreview";
import { PipelineSummaryBadge } from "./PipelineSummaryBadge";
import { LLMWranglingDialog } from "./LLMWranglingDialog";
import { PrepFlowEmptyState } from "./PrepFlowEmptyState";
import { SchemaDriftBanner } from "./SchemaDriftBanner";

interface PrepFlowPanelProps {
  activeDataset: DataSource | null;
  /** Initial pipeline to load (e.g. from project asset) */
  initialPipeline?: PreprocessingPipeline;
  /** Called with serialized PrepFlowArtifact on save */
  onSave?: (artifact: unknown) => void;
  onOpenDataHub?: () => void;
  onSampleLoaded?: (datasetId: string, parsed: ParsedDataset) => void;
}

function schemaFromDataFrame(base: DatasetSchema, df: DataFrame, datasetName: string): DatasetSchema {
  const columns: ColumnMeta[] = df.columns.map((column) => {
    const nonNull = column.values.filter((value) => value !== null && value !== "");
    const numeric = nonNull
      .map((value) => (typeof value === "number" ? value : Number(value)))
      .filter((value) => !Number.isNaN(value));
    const sampleValues: ColumnMeta["sampleValues"] = [];
    const seen = new Set<string>();
    for (const value of nonNull) {
      const key = String(value);
      if (seen.has(key)) continue;
      seen.add(key);
      sampleValues.push(typeof value === "number" ? value : String(value));
      if (sampleValues.length >= 5) break;
    }
    const stringLengths = column.type === "string" ? nonNull.map((value) => String(value).length) : [];
    return {
      name: column.name,
      type: column.type,
      nullable: nonNull.length < column.values.length,
      uniqueCount: new Set(nonNull.map((value) => String(value))).size,
      sampleValues,
      min: numeric.length ? Math.min(...numeric) : undefined,
      max: numeric.length ? Math.max(...numeric) : undefined,
      meanLength: stringLengths.length
        ? stringLengths.reduce((sum, value) => sum + value, 0) / stringLengths.length
        : undefined,
    };
  });

  return {
    ...base,
    datasetName,
    rowCount: df.rowCount,
    columns,
    inferredAt: Date.now(),
  };
}

export function PrepFlowPanel({ activeDataset, initialPipeline, onSave, onOpenDataHub, onSampleLoaded }: PrepFlowPanelProps) {
  const {
    pipeline, setPipeline, previewBefore, previewAfter,
    runStatus, runProgress, runLog, setRunStatus, setPreview, appendLog, clearLog,
    inputSchema, bridgeStatus, schemaDrift, staleStepIds, stepValidation,
    autoPreviewPending, clearAutoPreviewPending, clearSchemaDrift, clearStaleSteps,
  } = usePrepFlowStore();

  const { ready, fitTransform } = usePreprocessingWorker();
  useDatasetBridge(activeDataset, { onSampleLoaded });

  useEffect(() => {
    if (initialPipeline && !pipeline) setPipeline(initialPipeline);
  }, [initialPipeline, pipeline, setPipeline]);

  const paramSignature = useMemo(
    () => pipeline?.steps.map((step) => JSON.stringify({
      id: step.id,
      enabled: step.enabled,
      transformId: step.transformId,
      params: step.params,
    })).join("|") ?? "",
    [pipeline?.steps],
  );
  const lastParamSignatureRef = useRef<string | null>(null);
  const paramDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasValidationErrors = useMemo(
    () => pipeline?.steps.some((step) =>
      stepValidation[step.id]?.errors.some((issue) => issue.severity === "error"),
    ) ?? false,
    [pipeline?.steps, stepValidation],
  );

  const handleRun = useCallback(async () => {
    if (!pipeline || !previewBefore) return;
    setRunStatus("running");
    clearLog();
    try {
      const result = await fitTransform(pipeline, previewBefore);
      const outDf = deserializeDataFrame(result.dataFrame);
      setPreview(previewBefore, outDf);
      // Update fitted states in store
      setPipeline(result.pipeline);
      result.diagnostics.forEach(d => appendLog(d));
      clearStaleSteps();
      clearSchemaDrift();
      setRunStatus("done");
    } catch (e) {
      appendLog(`Error: ${String(e)}`);
      setRunStatus("error");
    }
  }, [appendLog, clearLog, clearSchemaDrift, clearStaleSteps, fitTransform, pipeline, previewBefore, setPipeline, setPreview, setRunStatus]);

  useEffect(() => {
    if (!autoPreviewPending || runStatus === "running") return;
    clearAutoPreviewPending();
    void handleRun();
  }, [autoPreviewPending, clearAutoPreviewPending, handleRun, runStatus]);

  useEffect(() => {
    if (lastParamSignatureRef.current === null) {
      lastParamSignatureRef.current = paramSignature;
      return;
    }
    if (lastParamSignatureRef.current === paramSignature) return;
    lastParamSignatureRef.current = paramSignature;
    if (!pipeline || !previewBefore || runStatus === "running" || hasValidationErrors) return;
    if (paramDebounceRef.current) clearTimeout(paramDebounceRef.current);
    paramDebounceRef.current = setTimeout(() => {
      usePrepFlowStore.getState().triggerAutoPreview();
    }, 1000);
    return () => {
      if (paramDebounceRef.current) clearTimeout(paramDebounceRef.current);
    };
  }, [hasValidationErrors, paramSignature, pipeline, previewBefore, runStatus]);

  const handleSave = () => {
    if (!pipeline || !previewBefore || !previewAfter || !inputSchema) return;
    const outputSchema = schemaFromDataFrame(inputSchema, previewAfter, `${inputSchema.datasetName} output`);
    const artifact = serializePrepFlow(
      pipeline,
      inputSchema,
      outputSchema,
      previewBefore.rowCount,
      inputSchema.datasetId,
      inputSchema.datasetName,
    );
    const asset = upsertAsset({
      id: pipeline.id,
      type: "prepFlow",
      name: pipeline.name,
      status: "ready",
      module: "prepFlow",
      inputs: [inputSchema.datasetId],
      metadata: { artifact },
    });
    if (asset) {
      setActiveAsset("prepFlowId", asset.id);
      markDependentsStale(asset.id);
    }
    onSave?.(artifact);
  };

  const progressPct = runProgress
    ? Math.round((runProgress.stepIndex / Math.max(runProgress.totalSteps, 1)) * 100)
    : 0;

  if (!activeDataset) {
    return <PrepFlowEmptyState onOpenDataHub={onOpenDataHub} />;
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 p-3 border-b flex-wrap">
        <span className="font-semibold text-sm">PrepFlow</span>
        <PipelineSummaryBadge />
        {bridgeStatus === "inferring" && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" />
            Preparing dataset
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <LLMWranglingDialog />
          <AddStepMenu />
          <Button
            size="sm"
            onClick={handleRun}
            disabled={!ready || !pipeline || runStatus === "running" || !previewBefore || hasValidationErrors}
            className={`gap-1.5 ${staleStepIds.length > 0 ? "bg-warning text-warning-foreground hover:bg-warning/90" : ""}`}
          >
            <Play className="w-3.5 h-3.5" />
            {staleStepIds.length > 0 ? "Re-fit & Run" : "Run"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={handleSave}
            disabled={runStatus !== "done"}
            className="gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </Button>
        </div>
      </div>

      {activeDataset.queryBacked && (
        <div className="mx-3 mt-2 flex items-center gap-1.5 rounded border border-dashed px-2 py-1 text-xs text-muted-foreground">
          <Database className="h-3 w-3" />
          Using a preview sample from the database for PrepFlow previews.
        </div>
      )}

      {schemaDrift?.hasDrift && (
        <SchemaDriftBanner
          report={schemaDrift}
          staleCount={staleStepIds.length}
          onDismiss={clearSchemaDrift}
          onRun={handleRun}
        />
      )}

      {runStatus === "running" && runProgress && (
        <div className="px-3 py-2 border-b">
          <div className="flex justify-between text-xs text-muted-foreground mb-1">
            <span>{runProgress.stepName}</span>
            <span>{runProgress.stepIndex}/{runProgress.totalSteps}</span>
          </div>
          <Progress value={progressPct} className="h-1.5" />
        </div>
      )}

      <Tabs defaultValue="pipeline" className="flex-1 flex flex-col min-h-0">
        <TabsList className="mx-3 mt-2 w-fit">
          <TabsTrigger value="pipeline" className="text-xs">Pipeline</TabsTrigger>
          <TabsTrigger value="preview" className="text-xs">Preview</TabsTrigger>
          <TabsTrigger value="log" className="text-xs">Log</TabsTrigger>
        </TabsList>

        <TabsContent value="pipeline" className="flex-1 min-h-0 mt-0">
          <ScrollArea className="h-full p-3">
            {!pipeline || pipeline.steps.length === 0 ? (
              <div className="text-center text-sm text-muted-foreground py-12">
                <p>No steps yet.</p>
                <p className="text-xs mt-1">Click Add Step to build your pipeline.</p>
              </div>
            ) : (
              pipeline.steps.map((step, i) => (
                <StepCard
                  key={step.id}
                  step={step}
                  index={i}
                  fittedState={pipeline.fittedStates[step.id]}
                />
              ))
            )}
          </ScrollArea>
        </TabsContent>

        <TabsContent value="preview" className="flex-1 min-h-0 mt-0 p-3 overflow-auto">
          <DataPreview />
        </TabsContent>

        <TabsContent value="log" className="flex-1 min-h-0 mt-0">
          <ScrollArea className="h-full p-3">
            {runLog.length === 0 ? (
              <p className="text-xs text-muted-foreground">No log entries yet. Run the pipeline first.</p>
            ) : (
              <div className="space-y-0.5 font-mono text-xs">
                {runLog.map((line, i) => (
                  <p key={i} className={line.startsWith("Error") || line.includes("FAIL") || line.includes("DRIFT") ? "text-red-600" : ""}>{line}</p>
                ))}
              </div>
            )}
          </ScrollArea>
        </TabsContent>
      </Tabs>
    </div>
  );
}
