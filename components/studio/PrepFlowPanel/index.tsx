"use client";
import { useEffect } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Button } from "../../ui/button";
import { ScrollArea } from "../../ui/scroll-area";
import { Progress } from "../../ui/progress";
import { Play, Save, Link2 } from "lucide-react";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { usePreprocessingWorker } from "../../../hooks/use-preprocessing-worker";
import { serializePrepFlow } from "../../../lib/ml/preprocessing/serialization";
import { dfToColumnMeta } from "../../../lib/ml/preprocessing/types";
import { deserializeDataFrame } from "../../../lib/ml/preprocessing/types";
import type { PreprocessingPipeline } from "../../../lib/ml/preprocessing/types";
import { StepCard } from "./StepCard";
import { AddStepMenu } from "./AddStepMenu";
import { DataPreview } from "./DataPreview";
import { PipelineSummaryBadge } from "./PipelineSummaryBadge";
import { LLMWranglingDialog } from "./LLMWranglingDialog";

interface PrepFlowPanelProps {
  /** Initial pipeline to load (e.g. from project asset) */
  initialPipeline?: PreprocessingPipeline;
  /** Called with serialized PrepFlowArtifact on save */
  onSave?: (artifact: unknown) => void;
}

export function PrepFlowPanel({ initialPipeline, onSave }: PrepFlowPanelProps) {
  const {
    pipeline, setPipeline, previewBefore, previewAfter,
    runStatus, runProgress, runLog, setRunStatus, setPreview, appendLog, clearLog,
  } = usePrepFlowStore();

  const { ready, fitTransform } = usePreprocessingWorker();

  useEffect(() => {
    if (initialPipeline && !pipeline) setPipeline(initialPipeline);
  }, [initialPipeline, pipeline, setPipeline]);

  const handleRun = async () => {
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
      setRunStatus("done");
    } catch (e) {
      appendLog(`Error: ${String(e)}`);
      setRunStatus("error");
    }
  };

  const handleSave = () => {
    if (!pipeline || !previewBefore || !previewAfter) return;
    const artifact = serializePrepFlow(
      pipeline,
      dfToColumnMeta(previewBefore),
      dfToColumnMeta(previewAfter),
      previewBefore.rowCount,
    );
    onSave?.(artifact);
  };

  const progressPct = runProgress
    ? Math.round((runProgress.stepIndex / Math.max(runProgress.totalSteps, 1)) * 100)
    : 0;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 p-3 border-b flex-wrap">
        <span className="font-semibold text-sm">PrepFlow</span>
        <PipelineSummaryBadge />
        <div className="ml-auto flex items-center gap-2">
          <LLMWranglingDialog />
          <AddStepMenu />
          <Button
            size="sm"
            onClick={handleRun}
            disabled={!ready || !pipeline || runStatus === "running" || !previewBefore}
            className="gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            Run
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
                <p className="text-xs mt-1">Click "Add Step" to build your pipeline.</p>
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
