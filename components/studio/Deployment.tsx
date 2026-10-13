"use client";

import { memo, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Download,
  Upload,
  Play,
  Loader2,
  CheckCircle,
  XCircle,
  FolderOpen,
  Sparkles,
  Globe,
  Rocket,
  RefreshCw,
  Image as ImageIcon,
  Type,
  Hash,
  FileJson,
  Mic,
  Boxes,
  PackageCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  getWorkspace,
  subscribeWorkspace,
  getSavedModels,
  subscribeSavedModels,
  requestSavedModels,
  subscribeModelArtifact,
  requestModelArtifact,
  type WorkspaceSnapshot,
} from "@/lib/workspace-store";
import type { ModelRegistryEntry } from "@/lib/ml/modelRegistry";
import {
  deserializeModelArtifact,
  type ModelArtifactFile,
  type ModalityInput,
  type ModalityOutput,
} from "@/lib/ml/modelArtifact";
import {
  HF_TASK_OPTIONS,
  loadHFPipeline,
  inferModalityFromTask,
  type HFModelSelection,
  type HFPipeline,
  type HFProgressInfo,
} from "@/lib/ml/huggingFacePipeline";
import { HFModelBrowser } from "@/components/studio/deployment/HFModelBrowser";
import {
  runInference,
  type DeployedModelKind,
  type InferenceResult,
} from "@/lib/ml/inferencePipeline";
import { validateDeployment, type ValidationResult } from "@/lib/ml/deploymentValidation";
import { buildTrainedStandaloneHtml, safeFileName } from "@/lib/ml/standaloneExport";
import { ClassicalModelsNote } from "@/components/studio/deployment/ClassicalModelsNote";
import { PipelinePackages } from "@/components/studio/deployment/PipelinePackages";
import { browserModelAssetId, browserModelPath, isBrowserModelPath } from "@/lib/ml/browserModels";
import { designOfModel, openModelDesign } from "@/lib/ml/modelSaving";
import { getActiveProjectId } from "@/lib/project-store";
import { AddToPipelineMenu } from "@/components/studio/pipelines/AddToPipelineMenu";
import { stepForAsset, suggestedPipelineName } from "@/lib/pipelines/operations/addToPipeline";
import { OPEN_VIEW_EVENT, consumeOpenViewRequest, peekOpenViewRequest } from "@/lib/studioNavigation";
import { bumpCounter, logActivity } from "@/lib/account-store";

// ── Modality display metadata ────────────────────────────────────────────────
const INPUT_LABEL: Record<ModalityInput, string> = {
  image: "Image",
  text: "Text",
  tabular: "Tabular",
  audio: "Audio",
  unknown: "Unknown",
};
const OUTPUT_LABEL: Record<ModalityOutput, string> = {
  classification: "Classification",
  regression: "Regression",
  text: "Text",
  image: "Image",
  unknown: "Unknown",
};
const INPUT_ICON: Record<ModalityInput, typeof ImageIcon> = {
  image: ImageIcon,
  text: Type,
  tabular: Hash,
  audio: Mic,
  unknown: FileJson,
};
const INPUT_MODALITIES: ModalityInput[] = ["image", "text", "tabular", "audio", "unknown"];
const OUTPUT_MODALITIES: ModalityOutput[] = ["classification", "regression", "text", "image", "unknown"];

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildHFStandaloneHtml(selection: HFModelSelection): string {
  const modality = inferModalityFromTask(selection.task);
  const scriptLines = [
    'import { pipeline } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers";',
    "var MODALITY_INPUT = " + JSON.stringify(modality.input) + ";",
    "var inputArea = document.getElementById('inputArea');",
    "var output = document.getElementById('output');",
    "var runBtn = document.getElementById('run');",
    "function buildInputUI() {",
    "  if (MODALITY_INPUT === 'image') inputArea.innerHTML = '<input type=\"file\" id=\"fileInput\" accept=\"image/*\" />';",
    "  else if (MODALITY_INPUT === 'audio') inputArea.innerHTML = '<input type=\"file\" id=\"fileInput\" accept=\"audio/*\" />';",
    "  else inputArea.innerHTML = '<textarea id=\"textInput\" placeholder=\"Enter text\"></textarea>';",
    "}",
    "var pipe = null;",
    "buildInputUI();",
    "runBtn.disabled = true;",
    "pipeline(" + JSON.stringify(selection.task) + ", " + JSON.stringify(selection.modelId) + ", {",
    "  progress_callback: function(p) { output.textContent = 'Loading: ' + (p.status || '') + ' ' + (p.file || ''); },",
    "}).then(function(p) { pipe = p; runBtn.disabled = false; output.textContent = 'Model ready.'; });",
    "runBtn.onclick = async function() {",
    "  output.textContent = 'Running...';",
    "  try {",
    "    var input;",
    "    if (MODALITY_INPUT === 'image' || MODALITY_INPUT === 'audio') {",
    "      var file = document.getElementById('fileInput').files[0];",
    "      if (!file) throw new Error('Choose a file first.');",
    "      input = URL.createObjectURL(file);",
    "    } else {",
    "      input = document.getElementById('textInput').value;",
    "    }",
    "    var result = await pipe(input);",
    "    output.textContent = JSON.stringify(result, null, 2);",
    "  } catch (e) {",
    "    output.textContent = 'Error: ' + (e && e.message ? e.message : e);",
    "  }",
    "};",
  ];

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${selection.modelId}: DLWAY Deployment</title>`,
    "<style>",
    "body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1117;color:#f8fafc}",
    "main{max-width:720px;margin:0 auto;padding:32px}",
    "textarea,input[type=file]{width:100%;box-sizing:border-box;border:1px solid #334155;border-radius:8px;background:#111827;color:#e5e7eb;padding:10px}",
    "textarea{min-height:100px}",
    "button{border:0;border-radius:6px;background:#6366f1;color:white;padding:10px 16px;font-weight:600;cursor:pointer;margin-top:14px}",
    "button:disabled{opacity:.5;cursor:not-allowed}",
    "pre{white-space:pre-wrap;background:#111827;border:1px solid #334155;border-radius:8px;padding:14px;margin-top:14px}",
    ".meta{color:#94a3b8;font-size:13px}",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${selection.modelId}</h1>`,
    `<p class="meta">Task: ${selection.task} · Input: ${modality.input} · Output: ${modality.output} · Exported from DLWAY</p>`,
    '<div id="inputArea">Loading model…</div>',
    '<button id="run">Run Inference</button>',
    '<pre id="output"></pre>',
    '<script type="module">',
    scriptLines.join("\n"),
    "</" + "script>",
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
}

// ── Small presentational helpers ─────────────────────────────────────────────
function ModalityBadge({ input, output }: { input: ModalityInput; output: ModalityOutput }) {
  const InIcon = INPUT_ICON[input];
  return (
    <div className="flex items-center gap-1.5">
      <Badge variant="outline" className="text-[10px] gap-1">
        <InIcon className="h-3 w-3" /> {INPUT_LABEL[input]} in
      </Badge>
      <span className="text-muted-foreground text-xs">→</span>
      <Badge variant="outline" className="text-[10px] gap-1">
        {OUTPUT_LABEL[output]} out
      </Badge>
    </div>
  );
}

function ValidationChecklist({ validating, result }: { validating: boolean; result: ValidationResult | null }) {
  if (validating) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Validating model on a sample input…
      </div>
    );
  }
  if (!result) return null;
  return (
    <div className={`flex items-start gap-2 text-xs ${result.ok ? "text-success" : "text-destructive"}`}>
      {result.ok ? <CheckCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />}
      <span>{result.message}</span>
    </div>
  );
}

interface ResultViewProps {
  result: InferenceResult;
}

function ResultView({ result }: ResultViewProps) {
  const display = result.display;
  if ("kind" in display && display.kind === "huggingface") {
    return (
      <pre className="text-xs bg-studio-bg border border-studio-border rounded p-3 overflow-auto max-h-64 whitespace-pre-wrap">
        {JSON.stringify(display.value, null, 2)}
      </pre>
    );
  }
  const formatted = display as Exclude<InferenceResult["display"], { kind: "huggingface" }>;
  if (formatted.classification) {
    return (
      <div className="space-y-2.5">
        {formatted.classification.slice(0, 8).map((r) => (
          <div key={r.label} className="flex items-center gap-3">
            <span className="text-sm w-28 truncate capitalize">{r.label}</span>
            <div className="flex-1 h-6 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-500"
                style={{ width: `${Math.max(0, Math.min(1, r.score)) * 100}%` }}
              />
            </div>
            <span className="text-xs font-mono w-14 text-right">{(r.score * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    );
  }
  if (formatted.regression !== undefined) {
    return <div className="text-3xl font-semibold">{formatted.regression.toFixed(4)}</div>;
  }
  if (formatted.text) {
    return <p className="text-sm text-muted-foreground whitespace-pre-wrap">{formatted.text}</p>;
  }
  if (formatted.imageDataUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={formatted.imageDataUrl} alt="Model output" className="rounded border border-studio-border max-w-full" />;
  }
  return (
    <pre className="text-xs bg-studio-bg border border-studio-border rounded p-3 overflow-auto max-h-64 whitespace-pre-wrap">
      {JSON.stringify(formatted.raw, null, 2)}
    </pre>
  );
}

// Memoized: takes zero props, so this fully eliminates re-renders caused by
// unrelated state changes in the always-mounted Studio shell (page.tsx).
export const DeploymentView = memo(function DeploymentView() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() => getWorkspace());
  useEffect(() => subscribeWorkspace(setWorkspace), []);

  // ── Trained-model path ─────────────────────────────────────────────────────
  const [savedModels, setSavedModels] = useState<ModelRegistryEntry[]>(() => getSavedModels());
  const [scanningModels, setScanningModels] = useState(false);
  useEffect(() => subscribeSavedModels(setSavedModels), []);
  useEffect(() => {
    setScanningModels(true);
    requestSavedModels();
  }, [workspace.hasDiskAccess]);
  useEffect(() => {
    if (scanningModels) {
      const t = setTimeout(() => setScanningModels(false), 400);
      return () => clearTimeout(t);
    }
  }, [savedModels, scanningModels]);

  // The models that were trained from a graph in this project can be opened as that design.
  const designs = useMemo(() => new Map(savedModels.map((entry) => [entry.path, designOfModel(entry.path)] as const)), [savedModels]);
  const [pickedEntry, setSelectedEntry] = useState<ModelRegistryEntry | null>(null);
  // Which tab is showing, and which model to open. A pipeline's "Open in Deployment" asks for "packages"
  // and a finished run's "Deploy" names a model (see lib/studioNavigation.ts) — either before this view has
  // mounted (read once here) or while it is mounted (the event below).
  const [initialRequest] = useState(() => (typeof window === "undefined" ? null : peekOpenViewRequest("deploy")));
  const [tab, setTab] = useState<string>(initialRequest?.tab ?? "trained");
  // A model asked for by path is chosen as soon as the list has it; picking another one takes over.
  const [wantedPath, setWantedPath] = useState<string | null>(initialRequest?.target?.modelPath ?? null);
  const selectedEntry = pickedEntry ?? (wantedPath ? (savedModels.find((entry) => entry.path === wantedPath) ?? null) : null);
  useEffect(() => {
    consumeOpenViewRequest("deploy");
    const onOpenView = () => {
      const request = consumeOpenViewRequest("deploy");
      if (request?.tab) setTab(request.tab);
      if (request?.target?.modelPath) {
        setSelectedEntry(null);
        setWantedPath(request.target.modelPath);
      }
    };
    window.addEventListener(OPEN_VIEW_EVENT, onOpenView);
    return () => window.removeEventListener(OPEN_VIEW_EVENT, onOpenView);
  }, []);
  const [artifact, setArtifact] = useState<ModelArtifactFile | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);

  // Keyed on what identifies the model, not the entry object: the list is rebuilt whenever any model
  // is added, and the same model must not be read again for that.
  const selectedPath = selectedEntry?.path ?? null;
  const selectedName = selectedEntry?.name ?? "";
  const selectedInBrowser = selectedEntry?.storage === "browser";
  useEffect(() => {
    if (!selectedPath) return;
    setLoadingArtifact(true);
    setArtifact(null);
    requestModelArtifact(selectedPath);
    const unsub = subscribeModelArtifact((snap) => {
      if (snap?.path !== selectedPath) return;
      setLoadingArtifact(false);
      if (!snap.file) {
        toast.error(selectedInBrowser ? `Couldn't read "${selectedName}" from browser storage` : `Couldn't read ${selectedPath} from disk`);
        return;
      }
      setArtifact(snap.file);
    });
    return unsub;
  }, [selectedPath, selectedName, selectedInBrowser]);

  // ── Hugging Face pretrained path ───────────────────────────────────────────
  const [hfModelId, setHfModelId] = useState("");
  const [hfTask, setHfTask] = useState(HF_TASK_OPTIONS[0].value);
  const [hfPipeline, setHfPipeline] = useState<HFPipeline | null>(null);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfProgress, setHfProgress] = useState<HFProgressInfo | null>(null);

  const loadHF = async () => {
    if (!hfModelId.trim()) {
      toast.error("Enter a Hugging Face model ID first (e.g. \"Xenova/distilbert-base-uncased-finetuned-sst-2-english\")");
      return;
    }
    setHfLoading(true);
    setHfPipeline(null);
    setHfProgress(null);
    try {
      const pipe = await loadHFPipeline({ modelId: hfModelId.trim(), task: hfTask }, setHfProgress);
      setHfPipeline(pipe);
      toast.success(`Loaded ${hfModelId.trim()}`);
    } catch (e) {
      toast.error(`Failed to load model: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setHfLoading(false);
    }
  };

  // ── Unified "deployed" model (either kind) ─────────────────────────────────
  const [deployed, setDeployed] = useState<DeployedModelKind | null>(null);
  const [loadingModel, setLoadingModel] = useState(false);
  const [modalityOverride, setModalityOverride] = useState<{ input?: ModalityInput; output?: ModalityOutput }>({});

  // Load the actual tf.LayersModel once the trained-path artifact arrives.
  useEffect(() => {
    if (!artifact) return;
    let cancelled = false;
    setLoadingModel(true);
    setDeployed(null);
    setModalityOverride({});
    deserializeModelArtifact(artifact)
      .then((model) => {
        if (cancelled) {
          model.dispose();
          return;
        }
        setDeployed({ kind: "dlway-tfjs", artifact, model });
      })
      .catch((e) => {
        if (!cancelled) toast.error(`Failed to load model: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        if (!cancelled) setLoadingModel(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifact]);

  // Wire up the HF pipeline once loaded.
  useEffect(() => {
    if (!hfPipeline) return;
    setModalityOverride({});
    setDeployed({ kind: "huggingface", selection: { modelId: hfModelId.trim(), task: hfTask }, pipeline: hfPipeline });
  }, [hfPipeline, hfModelId, hfTask]);

  // Dispose the previous tf.js model whenever it's replaced/unmounted.
  useEffect(() => {
    return () => {
      if (deployed?.kind === "dlway-tfjs") deployed.model.dispose();
    };
  }, [deployed]);

  const effectiveModality = useMemo((): { input: ModalityInput; output: ModalityOutput } => {
    if (!deployed) return { input: "unknown", output: "unknown" };
    const base = deployed.kind === "dlway-tfjs" ? deployed.artifact.modality : inferModalityFromTask(deployed.selection.task);
    return {
      input: modalityOverride.input ?? base.input,
      output: modalityOverride.output ?? base.output,
    };
  }, [deployed, modalityOverride]);

  const modalityResolved = effectiveModality.input !== "unknown" && effectiveModality.output !== "unknown";

  // ── Validation / "go live" ─────────────────────────────────────────────────
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [deploymentStatus, setDeploymentStatus] = useState<"idle" | "live" | "failed">("idle");

  useEffect(() => {
    setValidation(null);
    setDeploymentStatus("idle");
  }, [deployed]);

  const runValidation = async () => {
    if (!deployed || !modalityResolved) return;
    setValidating(true);
    setValidation(null);
    try {
      // Apply any manual modality override before validating (only matters for the dlway-tfjs path).
      const target: DeployedModelKind =
        deployed.kind === "dlway-tfjs"
          ? { ...deployed, artifact: { ...deployed.artifact, modality: effectiveModality } }
          : deployed;
      const result = await validateDeployment(target);
      setValidation(result);
      setDeploymentStatus(result.ok ? "live" : "failed");
      if (result.ok) {
        bumpCounter("modelsDeployed");
        const name = deployed.kind === "dlway-tfjs" ? deployed.artifact.modelName : deployed.selection.modelId;
        logActivity(`Deployed "${name}", validated and live`);
        toast.success("Deployment is live, try it in the playground below.");
      } else {
        toast.error(result.message);
      }
    } finally {
      setValidating(false);
    }
  };

  // ── Inference playground ───────────────────────────────────────────────────
  const [playgroundText, setPlaygroundText] = useState("");
  const [playgroundFile, setPlaygroundFile] = useState<File | null>(null);
  const [playgroundTabularValues, setPlaygroundTabularValues] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<InferenceResult | null>(null);

  const featureNames = (deployed?.kind === "dlway-tfjs" && deployed.artifact.featureNames) || [];

  const runPlayground = async () => {
    if (!deployed) return;
    setRunning(true);
    setResult(null);
    try {
      let inputValue;
      if (effectiveModality.input === "image" || effectiveModality.input === "audio") {
        if (!playgroundFile) throw new Error("Choose a file first.");
        inputValue = { type: effectiveModality.input, file: playgroundFile } as const;
      } else if (effectiveModality.input === "tabular") {
        const values: Record<string, number> = {};
        for (const [k, v] of Object.entries(playgroundTabularValues)) values[k] = Number(v) || 0;
        inputValue = { type: "tabular", values } as const;
      } else {
        if (!playgroundText.trim()) throw new Error("Enter some text first.");
        inputValue = { type: "text", text: playgroundText } as const;
      }
      const target: DeployedModelKind =
        deployed.kind === "dlway-tfjs"
          ? { ...deployed, artifact: { ...deployed.artifact, modality: effectiveModality } }
          : deployed;
      const inferenceResult = await runInference(target, inputValue);
      setResult(inferenceResult);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  // Clear stale playground state whenever the active deployment changes.
  useEffect(() => {
    setResult(null);
    setPlaygroundText("");
    setPlaygroundFile(null);
    setPlaygroundTabularValues({});
  }, [deployed]);

  const exportPlayground = () => {
    if (!deployed) return;
    try {
      if (deployed.kind === "dlway-tfjs") {
        const html = buildTrainedStandaloneHtml({ ...deployed.artifact, modality: effectiveModality });
        downloadBlob(new Blob([html], { type: "text/html" }), `${safeFileName(deployed.artifact.modelName)}-playground.html`);
      } else {
        const html = buildHFStandaloneHtml(deployed.selection);
        downloadBlob(new Blob([html], { type: "text/html" }), `${safeFileName(deployed.selection.modelId)}-playground.html`);
      }
      const name = deployed.kind === "dlway-tfjs" ? deployed.artifact.modelName : deployed.selection.modelId;
      logActivity(`Exported standalone playground for "${name}"`);
      toast.success("Standalone playground exported");
    } catch (e) {
      toast.error(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Deployment & Playground</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-4xl mx-auto p-8 space-y-8">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="bg-studio-panel border border-studio-border">
              <TabsTrigger value="trained" className="text-xs gap-1.5">
                <Boxes className="h-3.5 w-3.5" /> Models You Trained
              </TabsTrigger>
              <TabsTrigger value="huggingface" className="text-xs gap-1.5">
                <Globe className="h-3.5 w-3.5" /> Pretrained Hugging Face Model
              </TabsTrigger>
              <TabsTrigger value="packages" className="text-xs gap-1.5">
                <PackageCheck className="h-3.5 w-3.5" /> Pipeline packages
              </TabsTrigger>
            </TabsList>

            {/* ── Trained-in-DLWAY path ──────────────────────────────────── */}
            <TabsContent value="trained" className="mt-4 space-y-4">
              <ClassicalModelsNote projectId={getActiveProjectId()} />
              {!workspace.hasDiskAccess && savedModels.length === 0 ? (
                <Card className="p-6 text-center space-y-2">
                  <FolderOpen className="h-8 w-8 text-muted-foreground/40 mx-auto" />
                  <h3 className="text-sm font-semibold">Open a project folder to deploy a trained model</h3>
                  <p className="text-xs text-muted-foreground">
                    Trained models and checkpoints are saved to the project&apos;s <code className="bg-muted px-1 rounded">models/</code> folder
                    on disk. Open a folder from the Explorer to deploy one, or train a model in a pipeline, which keeps it in this browser.
                  </p>
                </Card>
              ) : savedModels.length === 0 && !scanningModels ? (
                <Card className="p-6 text-center space-y-2">
                  <Boxes className="h-8 w-8 text-muted-foreground/40 mx-auto" />
                  <h3 className="text-sm font-semibold">No trained models found in this project</h3>
                  <p className="text-xs text-muted-foreground">
                    Train and save a model first, in the Model Builder, click Train, or run a TF.js script
                    that calls <code className="bg-muted px-1 rounded">dlway.saveModel(...)</code>.
                  </p>
                  <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5" onClick={() => requestSavedModels()}>
                    <RefreshCw className="h-3 w-3" /> Rescan
                  </Button>
                </Card>
              ) : (
                <div className="grid md:grid-cols-2 gap-3">
                  {scanningModels && savedModels.length === 0 ? (
                    <>
                      <Skeleton className="h-20 w-full" />
                      <Skeleton className="h-20 w-full" />
                    </>
                  ) : (
                    savedModels.map((entry) => (
                      <Card
                        key={entry.path}
                        className={`p-4 cursor-pointer transition-colors hover:border-primary/40 ${
                          selectedEntry?.path === entry.path ? "border-primary" : ""
                        }`}
                        onClick={() => setSelectedEntry(entry)}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-sm font-semibold truncate">{entry.name}</span>
                          {selectedEntry?.path === entry.path && deployed?.kind === "dlway-tfjs" && (
                            <CheckCircle className="h-3.5 w-3.5 text-success shrink-0" />
                          )}
                          {/* A model kept in the browser is a step a pipeline can read; one saved only on disk has to be imported first. */}
                          {isBrowserModelPath(entry.path) && getActiveProjectId() && (
                            <span className="shrink-0" onClick={(e) => e.stopPropagation()}>
                              <AddToPipelineMenu
                                projectId={getActiveProjectId()!}
                                what={`the model ${entry.name}`}
                                suggestedName={suggestedPipelineName(entry.name)}
                                step={() => stepForAsset(getActiveProjectId()!, "modelArtifact", browserModelAssetId(entry.path))}
                              />
                            </span>
                          )}
                        </div>
                        <ModalityBadge input={entry.modality.input} output={entry.modality.output} />
                        {designs.get(entry.path) && (
                          <button
                            type="button"
                            className="mt-2 block text-[10.5px] text-primary hover:underline"
                            title={designs.get(entry.path)!.changedSince ? "The design has been edited since this model was trained" : "Open the model graph this model was trained from"}
                            onClick={(event) => {
                              event.stopPropagation();
                              openModelDesign(entry.path);
                            }}
                          >
                            Open its design{designs.get(entry.path)!.changedSince ? " (edited since)" : ""}
                          </button>
                        )}
                        <div className="text-[10px] text-muted-foreground mt-2">
                          {formatBytes(entry.sizeBytes)} · saved {new Date(entry.savedAt).toLocaleString()}
                        </div>
                      </Card>
                    ))
                  )}
                </div>
              )}
            </TabsContent>

            {/* ── Pretrained Hugging Face path ───────────────────────────── */}
            <TabsContent value="huggingface" className="mt-4 space-y-4">
              <Card className="p-5 space-y-3">
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Browse Hugging Face Hub</label>
                  <HFModelBrowser
                    onSelect={(selection) => {
                      setHfModelId(selection.modelId);
                      setHfTask(selection.task);
                    }}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Hugging Face model ID</label>
                  <Input
                    value={hfModelId}
                    onChange={(e) => setHfModelId(e.target.value)}
                    placeholder="e.g. Xenova/distilbert-base-uncased-finetuned-sst-2-english"
                    className="h-8 text-sm bg-studio-bg border-studio-border"
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Task</label>
                  <Select value={hfTask} onValueChange={setHfTask}>
                    <SelectTrigger className="h-8 text-sm bg-studio-bg border-studio-border">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {HF_TASK_OPTIONS.map((t) => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button size="sm" className="h-8 text-xs gap-1.5" onClick={loadHF} disabled={hfLoading}>
                  {hfLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  {hfLoading ? "Loading…" : "Load Model"}
                </Button>
                {hfProgress && (
                  <p className="text-[10px] text-muted-foreground">
                    {hfProgress.status}{hfProgress.file ? `: ${hfProgress.file}` : ""}
                    {typeof hfProgress.progress === "number" ? ` (${Math.round(hfProgress.progress)}%)` : ""}
                  </p>
                )}
                <p className="text-[10px] text-muted-foreground">
                  Runs entirely in your browser via transformers.js. The model is downloaded once and cached.
                  Larger models can take a while on first load.
                </p>
              </Card>
            </TabsContent>

            {/* ── Packages built by pipelines ────────────────────────────── */}
            <TabsContent value="packages" className="mt-4 space-y-4">
              <PipelinePackages
                onUseModel={(assetId) => {
                  const entry = savedModels.find((m) => m.path === browserModelPath(assetId));
                  if (!entry) {
                    toast.error("That model isn't in this browser's model list any more.");
                    return;
                  }
                  setSelectedEntry(entry);
                  setTab("trained");
                }}
              />
            </TabsContent>
          </Tabs>

          {/* ── Loading state for the selected/loaded model ─────────────────── */}
          {(loadingArtifact || loadingModel) && (
            <Card className="p-5 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading model…
            </Card>
          )}

          {/* ── Modality + validation + playground for the active deployment ── */}
          {deployed && !loadingModel && (
            <>
              <Card className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Modality</h3>
                  {deploymentStatus === "live" && (
                    <Badge className="bg-success/10 text-success border-success/20 text-[10px]">
                      <Rocket className="h-3 w-3 mr-1" /> Live
                    </Badge>
                  )}
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] text-muted-foreground mb-1 block">Input</label>
                    <Select
                      value={effectiveModality.input}
                      onValueChange={(v) => setModalityOverride((p) => ({ ...p, input: v as ModalityInput }))}
                      disabled={deployed.kind === "huggingface"}
                    >
                      <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {INPUT_MODALITIES.map((m) => (
                          <SelectItem key={m} value={m}>{INPUT_LABEL[m]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-[10px] text-muted-foreground mb-1 block">Output</label>
                    <Select
                      value={effectiveModality.output}
                      onValueChange={(v) => setModalityOverride((p) => ({ ...p, output: v as ModalityOutput }))}
                      disabled={deployed.kind === "huggingface"}
                    >
                      <SelectTrigger className="h-8 text-xs bg-studio-bg border-studio-border">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {OUTPUT_MODALITIES.map((m) => (
                          <SelectItem key={m} value={m}>{OUTPUT_LABEL[m]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {deployed.kind === "dlway-tfjs" && !deployed.artifact.encoder && (
                  <p className="text-[10px] text-muted-foreground">
                    Detected automatically from the model&apos;s layer graph. This is a best-effort guess, not a
                    guarantee. Change it above if it&apos;s wrong.
                  </p>
                )}
                {deployed.kind === "dlway-tfjs" && deployed.artifact.encoder && (
                  <p className="text-[11px] leading-snug text-muted-foreground" data-testid="encoder-note">
                    This model is a head on <span className="font-mono">{deployed.artifact.encoder.modelId}</span>. It reads {deployed.artifact.encoder.kind === "text" ? "text" : "a picture"} through that encoder, here in your browser, and the head answers from the {deployed.artifact.encoder.dimension} numbers the encoder makes of it. The first time, the encoder is downloaded; the browser keeps it.
                  </p>
                )}
                {!modalityResolved && (
                  <p className="text-[10px] text-warning">
                    Select a concrete input and output modality above to validate and deploy this model.
                  </p>
                )}

                <div className="flex items-center gap-3">
                  <Button size="sm" className="h-8 text-xs gap-1.5" onClick={runValidation} disabled={validating || !modalityResolved}>
                    {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                    Validate
                  </Button>
                  <ValidationChecklist validating={validating} result={validation} />
                </div>
              </Card>

              {deploymentStatus === "live" && (
                <div>
                  <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                    <Sparkles className="h-5 w-5 text-primary" /> Inference Playground
                  </h2>
                  <Card className="p-5 space-y-4">
                    {effectiveModality.input === "image" && (
                      <div>
                        <label className="text-xs text-muted-foreground mb-2 block">Image input</label>
                        <div className="border-2 border-dashed border-border rounded-lg p-6 text-center">
                          <Upload className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => setPlaygroundFile(e.target.files?.[0] ?? null)}
                            className="text-xs"
                          />
                          {playgroundFile && (
                            <p className="text-[10px] text-muted-foreground mt-2">{playgroundFile.name}</p>
                          )}
                        </div>
                      </div>
                    )}
                    {effectiveModality.input === "audio" && deployed.kind === "dlway-tfjs" && (
                      <p className="text-xs text-muted-foreground">
                        Audio input isn&apos;t supported for models trained in DLWAY yet, deploy a pretrained
                        Hugging Face audio model instead.
                      </p>
                    )}
                    {effectiveModality.input === "audio" && deployed.kind === "huggingface" && (
                      <div>
                        <label className="text-xs text-muted-foreground mb-2 block">Audio input</label>
                        <input
                          type="file"
                          accept="audio/*"
                          onChange={(e) => setPlaygroundFile(e.target.files?.[0] ?? null)}
                          className="text-xs"
                        />
                      </div>
                    )}
                    {effectiveModality.input === "text" && (
                      <div>
                        <label className="text-xs text-muted-foreground mb-2 block">Text input</label>
                        <textarea
                          className="w-full h-24 rounded-lg border border-input bg-studio-bg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
                          placeholder="Enter text to run through the model…"
                          value={playgroundText}
                          onChange={(e) => setPlaygroundText(e.target.value)}
                        />
                      </div>
                    )}
                    {effectiveModality.input === "tabular" && (
                      <div className="space-y-2">
                        <label className="text-xs text-muted-foreground block">Feature values</label>
                        {(featureNames.length > 0 ? featureNames : ["value"]).map((name) => (
                          <div key={name} className="flex items-center gap-2">
                            <span className="text-xs w-32 truncate">{name}</span>
                            <Input
                              type="number"
                              className="h-8 text-sm bg-studio-bg border-studio-border"
                              value={playgroundTabularValues[name] ?? ""}
                              onChange={(e) =>
                                setPlaygroundTabularValues((p) => ({ ...p, [name]: e.target.value }))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}
                    {effectiveModality.input === "unknown" && (
                      <p className="text-xs text-destructive">
                        Unknown input modality, this shouldn&apos;t be reachable once validated.
                      </p>
                    )}

                    <Button
                      onClick={runPlayground}
                      disabled={running || (effectiveModality.input === "audio" && deployed.kind === "dlway-tfjs")}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 gap-2"
                    >
                      {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                      {running ? "Running…" : "Run Inference"}
                    </Button>

                    {running && (
                      <div className="space-y-2">
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-8 w-3/4" />
                      </div>
                    )}

                    {result && (
                      <div className="space-y-2 pt-2 border-t border-studio-border">
                        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Result</div>
                        <ResultView result={result} />
                      </div>
                    )}
                  </Card>
                </div>
              )}

              {deploymentStatus === "live" && (
                <Card className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">Export & Documentation</h3>
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1.5" onClick={exportPlayground}>
                      <Download className="h-3 w-3" /> Export Standalone Playground
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Downloads a self-contained HTML file that runs this exact deployment in any modern browser: {deployed.kind === "dlway-tfjs"
                      ? " the model artifact is embedded directly, loaded via TensorFlow.js from a CDN."
                      : ` it fetches "${deployed.selection.modelId}" from the Hugging Face Hub via transformers.js the first time it's opened.`}
                  </p>
                  <div className="bg-studio-bg rounded p-3 text-[11px] font-mono text-muted-foreground space-y-1">
                    <p>Input modality: {INPUT_LABEL[effectiveModality.input]}</p>
                    <p>Output modality: {OUTPUT_LABEL[effectiveModality.output]}</p>
                    {deployed.kind === "dlway-tfjs" && (
                      <p>
                        Programmatic use:{" "}
                        <code>{`runInference(deployed, { type: "${effectiveModality.input}", ... })`}</code> from{" "}
                        <code>lib/ml/inferencePipeline.ts</code>
                      </p>
                    )}
                    {deployed.kind === "dlway-tfjs" && effectiveModality.output === "text" && (
                      <p>Note: text output shows raw token IDs. No learned vocabulary is available to decode them into words.</p>
                    )}
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
});
