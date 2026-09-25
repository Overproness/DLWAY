"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Loader2, Play, Square, Boxes, Sparkles, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import {
  getSavedModels,
  subscribeSavedModels,
  requestSavedModels,
  subscribeModelArtifact,
  requestModelArtifact,
  subscribeDiskHandles,
  requestDiskHandles,
  type WorkspaceDiskHandles,
} from "@/lib/workspace-store";
import type { ModelRegistryEntry } from "@/lib/ml/modelRegistry";
import { isValidModelArtifactFile, type ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { registerBrowserModel } from "@/lib/ml/browserModels";
import { HF_TASK_OPTIONS, type HFModelSelection } from "@/lib/ml/huggingFacePipeline";
import { HFModelBrowser } from "@/components/studio/deployment/HFModelBrowser";
import { resolveFineTunePath, type FineTuneBaseModel } from "@/lib/ml/fineTuneEligibility";
import { generateTFJSFineTuneCode } from "@/components/studio/builder/tfFineTuneCodeGenerator";
import { generateHFFineTuneScript, generateHFRequirementsTxt } from "@/components/studio/builder/hfFineTuneCodeGenerator";
import { InBrowserTrainDashboard, type FineTuneMetricPoint } from "@/components/studio/finetune/InBrowserTrainDashboard";
import { ScriptGenPanel } from "@/components/studio/finetune/ScriptGenPanel";
import { useTFJS } from "@/hooks/use-tfjs";
import type { DataHubCell, DataRegistry, DataSource } from "@/lib/dataHub/types";
import { getActiveProject, upsertAsset, createAssetId } from "@/lib/project-store";

interface FineTuneViewProps {
  dataRegistry: DataRegistry;
}

function csvEscape(value: DataHubCell): string {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers: string[], rows: DataHubCell[][]): string {
  const lines = [headers.map(csvEscape).join(",")];
  for (const row of rows) lines.push(row.map(csvEscape).join(","));
  return lines.join("\n");
}

function FineTuneViewImpl({ dataRegistry }: FineTuneViewProps) {
  // ── Base model selection ──────────────────────────────────────────────────
  const [modelSource, setModelSource] = useState<"project" | "huggingface">("project");
  const [savedModels, setSavedModels] = useState<ModelRegistryEntry[]>(getSavedModels());
  const [selectedEntry, setSelectedEntry] = useState<ModelRegistryEntry | null>(null);
  const [selectedArtifact, setSelectedArtifact] = useState<ModelArtifactFile | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);
  const [hfSelection, setHfSelection] = useState<HFModelSelection | null>(null);

  useEffect(() => {
    requestSavedModels();
    return subscribeSavedModels(setSavedModels);
  }, []);

  useEffect(() => {
    if (!selectedEntry) return;
    setLoadingArtifact(true);
    setSelectedArtifact(null);
    requestModelArtifact(selectedEntry.path);
    const unsub = subscribeModelArtifact((snap) => {
      if (snap?.path !== selectedEntry.path) return;
      setLoadingArtifact(false);
      setSelectedArtifact(snap.file);
    });
    return unsub;
  }, [selectedEntry]);

  const baseModel: FineTuneBaseModel | null = useMemo(() => {
    if (modelSource === "project" && selectedEntry) return { source: "project", entry: selectedEntry };
    if (modelSource === "huggingface" && hfSelection) return { source: "huggingface", selection: hfSelection };
    return null;
  }, [modelSource, selectedEntry, hfSelection]);

  const eligibility = useMemo(() => (baseModel ? resolveFineTunePath(baseModel) : null), [baseModel]);

  // ── Dataset selection (inline sources only — cursor-backed datasets aren't loaded into memory) ──
  const inlineSources = useMemo(
    () => dataRegistry.sources.filter((s): s is Extract<DataSource, { access: "inline" }> => s.access === "inline"),
    [dataRegistry.sources],
  );
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const selectedDataset = useMemo(
    () => inlineSources.find((s) => s.id === selectedDatasetId) ?? null,
    [inlineSources, selectedDatasetId],
  );

  // ── Hyperparameters ────────────────────────────────────────────────────────
  const [epochs, setEpochs] = useState(10);
  const [batchSize, setBatchSize] = useState(32);
  const [learningRate, setLearningRate] = useState(0.0001);
  const [trainableLayers, setTrainableLayers] = useState(2);
  const [validationSplit, setValidationSplit] = useState(0.2);
  const [targetColumn, setTargetColumn] = useState<string>("");
  const [outputModelName, setOutputModelName] = useState("");
  // Hugging Face script-gen specific
  const [textColumn, setTextColumn] = useState<string>("");
  const [loraR, setLoraR] = useState(8);
  const [loraAlpha, setLoraAlpha] = useState(16);
  const [loraDropout, setLoraDropout] = useState(0.05);

  useEffect(() => {
    if (selectedArtifact && !outputModelName) setOutputModelName(`${selectedArtifact.modelName}-finetuned`);
  }, [selectedArtifact, outputModelName]);
  useEffect(() => {
    if (hfSelection && !outputModelName) setOutputModelName(`${hfSelection.modelId.split("/").pop()}-finetuned`);
  }, [hfSelection, outputModelName]);
  useEffect(() => {
    if (selectedDataset?.headers.length && !targetColumn) setTargetColumn(selectedDataset.headers[selectedDataset.headers.length - 1]);
    if (selectedDataset?.headers.length && !textColumn) setTextColumn(selectedDataset.headers[0]);
  }, [selectedDataset, targetColumn, textColumn]);

  // ── In-browser TF.js run ───────────────────────────────────────────────────
  const { runCode, stop: stopRun } = useTFJS();
  const [diskHandles, setDiskHandles] = useState<WorkspaceDiskHandles | null>(null);
  const [runStatus, setRunStatus] = useState<"idle" | "running" | "done" | "error">("idle");
  const [points, setPoints] = useState<FineTuneMetricPoint[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    requestDiskHandles();
    return subscribeDiskHandles(setDiskHandles);
  }, []);

  const handleStartInBrowser = () => {
    if (!selectedArtifact || !selectedDataset || !targetColumn) return;
    if (!selectedArtifact.featureNames?.length) {
      toast.error("This model was saved without its input column names — can't reconstruct its feature schema.");
      return;
    }
    const missing = selectedArtifact.featureNames.filter((f) => !selectedDataset.headers.includes(f));
    if (missing.length > 0) {
      toast.error(`Dataset is missing columns this model expects: ${missing.join(", ")}`);
      return;
    }
    // No project folder: the trained model is handed back by the worker and kept in browser storage.
    const keepInBrowser = !diskHandles;
    if (keepInBrowser) {
      toast("No project folder open — the fine-tuned model will be kept in this browser.");
    }

    const code = generateTFJSFineTuneCode(
      selectedArtifact,
      { headers: selectedDataset.headers, rows: selectedDataset.rows },
      {
        featureNames: selectedArtifact.featureNames,
        targetColumn,
        classNames: selectedArtifact.classNames,
        epochs,
        batchSize,
        learningRate,
        trainableLayers,
        validationSplit,
        outputModelName,
      },
    );

    setPoints([]);
    setErrorMessage(null);
    setRunStatus("running");

    runCode(
      code,
      {
        onOutput: () => {},
        onError: (text) => {
          setRunStatus("error");
          setErrorMessage(text);
        },
        captureModelArtifacts: keepInBrowser,
        onModelArtifact: ({ name, artifact }) => {
          const projectId = getActiveProject()?.id;
          if (!projectId || !isValidModelArtifactFile(artifact)) {
            setRunStatus("error");
            setErrorMessage("The fine-tuned model couldn't be stored in this browser.");
            return;
          }
          const datasetAssetId = getActiveProject()?.assets[selectedDataset.id] ? selectedDataset.id : undefined;
          const trainingRunId = createAssetId("trainingRun");
          upsertAsset({
            id: trainingRunId,
            type: "trainingRun",
            name: `Fine-tune: ${name}`,
            status: "ready",
            module: "fineTune",
            inputs: datasetAssetId ? [datasetAssetId] : [],
            metadata: {
              engine: "tfjs",
              baseModel: selectedArtifact.modelName,
              hyperparams: { epochs, batchSize, learningRate, trainableLayers, validationSplit },
            },
          });
          void registerBrowserModel(projectId, artifact, {
            module: "fineTune",
            inputs: [trainingRunId],
            metadata: {
              targetColumn,
              taskType: artifact.modality.output === "regression" ? "regression" : "classification",
              baseModel: selectedArtifact.modelName,
            },
          }).then((registered) => {
            if (registered) toast.success(`Fine-tuned model "${name}" saved in this browser`);
            else toast.error("The fine-tuned model couldn't be registered in the project.");
          });
        },
        onModelSaved: ({ path, name }) => {
          toast.success(`Fine-tuned model "${name}" saved to disk`);
          const datasetAssetId = getActiveProject()?.assets[selectedDataset.id] ? selectedDataset.id : undefined;
          const trainingRunId = createAssetId("trainingRun");
          upsertAsset({
            id: trainingRunId,
            type: "trainingRun",
            name: `Fine-tune: ${name}`,
            status: "ready",
            module: "fineTune",
            inputs: datasetAssetId ? [datasetAssetId] : [],
            metadata: {
              engine: "tfjs",
              baseModel: selectedArtifact.modelName,
              hyperparams: { epochs, batchSize, learningRate, trainableLayers, validationSplit },
            },
          });
          upsertAsset({
            type: "modelArtifact",
            name,
            status: "ready",
            module: "fineTune",
            inputs: [trainingRunId],
            metadata: { path, framework: "tfjs" },
          });
        },
        onMetrics: (metrics) => {
          const m = metrics as Partial<FineTuneMetricPoint> & { kind?: string };
          if (m.kind !== "fineTune" || typeof m.epoch !== "number") return;
          setPoints((prev) => [
            ...prev,
            {
              epoch: m.epoch!,
              totalEpochs: m.totalEpochs ?? epochs,
              loss: m.loss ?? 0,
              accuracy: m.accuracy,
              valLoss: m.valLoss,
              valAccuracy: m.valAccuracy,
            },
          ]);
        },
        onDone: () => {
          setRunStatus((prev) => (prev === "error" ? prev : "done"));
        },
      },
      false,
      "finetune.js",
      diskHandles,
    );
  };

  const handleStop = () => {
    stopRun();
    setRunStatus("idle");
  };

  // ── Script-gen (Hugging Face) output ──────────────────────────────────────
  const scriptGenBundle = useMemo(() => {
    if (!hfSelection || !selectedDataset || !textColumn) return null;
    const datasetFileName = "dataset.csv";
    const script = generateHFFineTuneScript(hfSelection, {
      epochs,
      batchSize,
      learningRate,
      loraR,
      loraAlpha,
      loraDropout,
      datasetFileName,
      textColumn,
      labelColumn: eligibility?.path === "script-gen" ? targetColumn || undefined : undefined,
      outputDir: outputModelName || "finetuned-model",
    });
    const requirementsTxt = generateHFRequirementsTxt();
    const datasetCsv = toCsv(selectedDataset.headers, selectedDataset.rows);
    return { script, requirementsTxt, datasetCsv, datasetFileName };
  }, [hfSelection, selectedDataset, textColumn, targetColumn, epochs, batchSize, learningRate, loraR, loraAlpha, loraDropout, outputModelName, eligibility]);

  useEffect(() => {
    if (scriptGenBundle && eligibility?.path === "script-gen" && baseModel?.source === "huggingface") {
      const trainingRunId = createAssetId("trainingRun");
      upsertAsset({
        id: trainingRunId,
        type: "trainingRun",
        name: `Fine-tune script: ${baseModel.selection.modelId}`,
        status: "draft",
        module: "fineTune",
        metadata: {
          engine: "huggingface-script",
          baseModel: baseModel.selection.modelId,
          hyperparams: { epochs, batchSize, learningRate, loraR, loraAlpha, loraDropout },
          downloadedAt: Date.now(),
        },
      });
    }
    // Only record once per generated bundle, not on every keystroke re-render of unrelated state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scriptGenBundle !== null]);

  return (
    <div className="flex-1 overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Fine-Tune</span>
      </div>
      <ScrollArea className="h-[calc(100%-2.5rem)]">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
          <Card className="p-5 space-y-3">
            <p className="text-xs font-semibold">1. Base model</p>
            <Tabs value={modelSource} onValueChange={(v) => setModelSource(v as "project" | "huggingface")}>
              <TabsList>
                <TabsTrigger value="project" className="gap-1.5 text-xs"><Boxes className="h-3.5 w-3.5" /> My Trained Models</TabsTrigger>
                <TabsTrigger value="huggingface" className="gap-1.5 text-xs"><Sparkles className="h-3.5 w-3.5" /> Hugging Face Hub</TabsTrigger>
              </TabsList>
              <TabsContent value="project" className="mt-3">
                {savedModels.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No saved models yet — train one in Model Builder first.</p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {savedModels.map((entry) => (
                      <button
                        key={entry.path}
                        onClick={() => setSelectedEntry(entry)}
                        className={`flex items-center justify-between rounded-md border p-2.5 text-left text-xs ${selectedEntry?.path === entry.path ? "border-primary bg-primary/5" : "border-studio-border hover:bg-muted/40"}`}
                      >
                        <span className="font-medium">{entry.name}</span>
                        <span className="text-muted-foreground">{entry.modality.input} → {entry.modality.output}</span>
                      </button>
                    ))}
                  </div>
                )}
                {loadingArtifact && <Loader2 className="mt-2 h-4 w-4 animate-spin text-muted-foreground" />}
              </TabsContent>
              <TabsContent value="huggingface" className="mt-3">
                <HFModelBrowser onSelect={setHfSelection} />
                {hfSelection && (
                  <p className="mt-2 text-xs">
                    Selected: <span className="font-medium">{hfSelection.modelId}</span> ({HF_TASK_OPTIONS.find((t) => t.value === hfSelection.task)?.label ?? hfSelection.task})
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </Card>

          <Card className="p-5 space-y-3">
            <p className="text-xs font-semibold">2. Dataset</p>
            {inlineSources.length === 0 ? (
              <p className="text-xs text-muted-foreground">No datasets loaded — import one in the Data Hub first.</p>
            ) : (
              <Select value={selectedDatasetId ?? ""} onValueChange={setSelectedDatasetId}>
                <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border">
                  <SelectValue placeholder="Choose a dataset" />
                </SelectTrigger>
                <SelectContent>
                  {inlineSources.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Card>

          {baseModel && selectedDataset && eligibility && (
            <>
              <Card className={`p-4 flex items-start gap-2 ${eligibility.path === "in-browser-tfjs" ? "border-success/40" : "border-warning/40"}`}>
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-muted-foreground" />
                <p className="text-xs text-muted-foreground">{eligibility.reason}</p>
              </Card>

              <Card className="p-5 space-y-3">
                <p className="text-xs font-semibold">3. Hyperparameters</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-muted-foreground mb-1 block">Epochs</label>
                    <Input type="number" min={1} value={epochs} onChange={(e) => setEpochs(Number(e.target.value) || 1)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                  </div>
                  <div>
                    <label className="text-[11px] text-muted-foreground mb-1 block">Batch size</label>
                    <Input type="number" min={1} value={batchSize} onChange={(e) => setBatchSize(Number(e.target.value) || 1)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                  </div>
                  <div>
                    <label className="text-[11px] text-muted-foreground mb-1 block">Learning rate</label>
                    <Input type="number" step="0.0001" min={0} value={learningRate} onChange={(e) => setLearningRate(Number(e.target.value) || 0.0001)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                  </div>
                  <div>
                    <label className="text-[11px] text-muted-foreground mb-1 block">Output name</label>
                    <Input value={outputModelName} onChange={(e) => setOutputModelName(e.target.value)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                  </div>
                  {eligibility.path === "in-browser-tfjs" ? (
                    <>
                      <div>
                        <label className="text-[11px] text-muted-foreground mb-1 block">Trainable layers (from the end)</label>
                        <Input type="number" min={0} value={trainableLayers} onChange={(e) => setTrainableLayers(Number(e.target.value) || 0)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                      </div>
                      <div>
                        <label className="text-[11px] text-muted-foreground mb-1 block">Target column</label>
                        <Select value={targetColumn} onValueChange={setTargetColumn}>
                          <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {selectedDataset.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <label className="text-[11px] text-muted-foreground mb-1 block">Text column</label>
                        <Select value={textColumn} onValueChange={setTextColumn}>
                          <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {selectedDataset.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label className="text-[11px] text-muted-foreground mb-1 block">Label column (classification only)</label>
                        <Select value={targetColumn} onValueChange={setTargetColumn}>
                          <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border"><SelectValue placeholder="None (causal LM)" /></SelectTrigger>
                          <SelectContent>
                            {selectedDataset.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <label className="text-[11px] text-muted-foreground mb-1 block">LoRA r / alpha / dropout</label>
                        <div className="flex gap-1.5">
                          <Input type="number" min={1} value={loraR} onChange={(e) => setLoraR(Number(e.target.value) || 1)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                          <Input type="number" min={1} value={loraAlpha} onChange={(e) => setLoraAlpha(Number(e.target.value) || 1)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                          <Input type="number" step="0.01" min={0} max={1} value={loraDropout} onChange={(e) => setLoraDropout(Number(e.target.value) || 0)} className="h-8 text-xs bg-studio-bg border-studio-border" />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </Card>

              {eligibility.path === "in-browser-tfjs" ? (
                <Card className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold">4. Train</p>
                    {runStatus === "running" ? (
                      <Button size="sm" variant="outline" className="gap-1.5 text-xs" onClick={handleStop}>
                        <Square className="h-3.5 w-3.5" /> Stop
                      </Button>
                    ) : (
                      <Button size="sm" className="gap-1.5 text-xs" onClick={handleStartInBrowser} disabled={!selectedArtifact}>
                        <Play className="h-3.5 w-3.5" /> Start
                      </Button>
                    )}
                  </div>
                  {(points.length > 0 || runStatus !== "idle") && (
                    <InBrowserTrainDashboard points={points} status={runStatus} errorMessage={errorMessage} />
                  )}
                </Card>
              ) : (
                baseModel.source === "huggingface" && scriptGenBundle && (
                  <Card className="p-5 space-y-3">
                    <p className="text-xs font-semibold">4. Generated script</p>
                    <ScriptGenPanel
                      script={scriptGenBundle.script}
                      requirementsTxt={scriptGenBundle.requirementsTxt}
                      datasetCsv={scriptGenBundle.datasetCsv}
                      datasetFileName={scriptGenBundle.datasetFileName}
                      outputBaseName={outputModelName || "finetune"}
                    />
                  </Card>
                )
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

export const FineTuneView = memo(FineTuneViewImpl);
