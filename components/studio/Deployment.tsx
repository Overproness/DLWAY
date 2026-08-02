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

function safeFileName(name: string): string {
  return (name || "dlway-model").replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "");
}

// ── Standalone export: a real, self-contained inference HTML (no build step) ─
// Built from plain string lines (never backtick template literals) so this
// generator never has to worry about escaping nested template syntax.
function buildTrainedStandaloneHtml(artifact: ModelArtifactFile): string {
  const scriptLines = [
    "const ARTIFACT = " + JSON.stringify(artifact) + ";",
    "function base64ToArrayBuffer(base64) {",
    "  var binary = atob(base64);",
    "  var bytes = new Uint8Array(binary.length);",
    "  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);",
    "  return bytes.buffer;",
    "}",
    "function hashToken(token, vocabSize) {",
    "  var hash = 0;",
    "  for (var i = 0; i < token.length; i++) hash = (hash * 31 + token.charCodeAt(i)) >>> 0;",
    "  return (hash % (vocabSize - 1)) + 1;",
    "}",
    "function tokenizeText(text, sequenceLength, vocabSize) {",
    "  var tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];",
    "  var ids = tokens.slice(0, sequenceLength).map(function(t) { return hashToken(t, vocabSize); });",
    "  while (ids.length < sequenceLength) ids.push(0);",
    "  return ids;",
    "}",
    "var model = null;",
    "var inputArea = document.getElementById('inputArea');",
    "var output = document.getElementById('output');",
    "var runBtn = document.getElementById('run');",
    "var MODALITY_INPUT = ARTIFACT.modality.input;",
    "var MODALITY_OUTPUT = ARTIFACT.modality.output;",
    "function buildInputUI() {",
    "  if (MODALITY_INPUT === 'image') {",
    "    inputArea.innerHTML = '<input type=\"file\" id=\"fileInput\" accept=\"image/*\" />';",
    "  } else if (MODALITY_INPUT === 'text') {",
    "    inputArea.innerHTML = '<textarea id=\"textInput\" placeholder=\"Enter text\"></textarea>';",
    "  } else if (MODALITY_INPUT === 'tabular') {",
    "    var names = (ARTIFACT.featureNames && ARTIFACT.featureNames.length) ? ARTIFACT.featureNames : ARTIFACT.inputShape.map(function(_, i) { return 'feature_' + i; });",
    "    inputArea.innerHTML = names.map(function(n) {",
    "      return '<label class=\"field\">' + n + '<input type=\"number\" data-feature=\"' + n + '\" /></label>';",
    "    }).join('');",
    "  } else {",
    "    inputArea.innerHTML = '<p class=\"meta\">This model\\'s input modality (\"' + MODALITY_INPUT + '\") is not supported in the standalone export.</p>';",
    "    runBtn.disabled = true;",
    "  }",
    "}",
    "async function getInputTensor() {",
    "  if (MODALITY_INPUT === 'image') {",
    "    var file = document.getElementById('fileInput').files[0];",
    "    if (!file) throw new Error('Choose an image file first.');",
    "    var el = await new Promise(function(resolve, reject) {",
    "      var url = URL.createObjectURL(file);",
    "      var img = new Image();",
    "      img.onload = function() { URL.revokeObjectURL(url); resolve(img); };",
    "      img.onerror = reject;",
    "      img.src = url;",
    "    });",
    "    var dims = ARTIFACT.inputShape.filter(function(d) { return d > 1; });",
    "    var h = dims[0] || 224, w = dims[1] || 224;",
    "    var lastDim = ARTIFACT.inputShape[ARTIFACT.inputShape.length - 1];",
    "    var channels = (lastDim === 1 || lastDim === 3 || lastDim === 4) ? lastDim : 3;",
    "    return tf.tidy(function() {",
    "      return tf.image.resizeBilinear(tf.browser.fromPixels(el, channels), [h, w]).toFloat().div(255).expandDims(0);",
    "    });",
    "  }",
    "  if (MODALITY_INPUT === 'text') {",
    "    var text = document.getElementById('textInput').value;",
    "    var seqLen = ARTIFACT.inputShape[0] || 128;",
    "    var vocabSize = (ARTIFACT.tokenizer && ARTIFACT.tokenizer.vocabSize) || 10000;",
    "    var ids = tokenizeText(text, seqLen, vocabSize);",
    "    return tf.tensor2d([ids], [1, seqLen], 'int32');",
    "  }",
    "  if (MODALITY_INPUT === 'tabular') {",
    "    var fields = Array.prototype.slice.call(document.querySelectorAll('[data-feature]'));",
    "    var values = fields.map(function(el) { return Number(el.value) || 0; });",
    "    return tf.tensor2d([values], [1, values.length]);",
    "  }",
    "  throw new Error('Unsupported input modality: ' + MODALITY_INPUT);",
    "}",
    "async function formatOutput(t) {",
    "  var data = Array.from(await t.data());",
    "  if (MODALITY_OUTPUT === 'classification') {",
    "    var names = (ARTIFACT.classNames && ARTIFACT.classNames.length === data.length) ? ARTIFACT.classNames : data.map(function(_, i) { return 'class_' + i; });",
    "    var ranked = names.map(function(label, i) { return { label: label, score: data[i] }; }).sort(function(a, b) { return b.score - a.score; });",
    "    return ranked.map(function(r) { return r.label + ': ' + (r.score * 100).toFixed(1) + '%'; }).join('\\n');",
    "  }",
    "  if (MODALITY_OUTPUT === 'regression') return 'Predicted value: ' + data[0];",
    "  if (MODALITY_OUTPUT === 'text') return 'Token IDs (no vocabulary available to decode): ' + data.slice(0, 32).join(', ');",
    "  return JSON.stringify(data);",
    "}",
    "runBtn.onclick = async function() {",
    "  output.textContent = 'Running...';",
    "  try {",
    "    if (!model) throw new Error('Model still loading');",
    "    var xs = await getInputTensor();",
    "    var result = model.predict(xs);",
    "    var t = Array.isArray(result) ? result[0] : result;",
    "    output.textContent = await formatOutput(t);",
    "    xs.dispose();",
    "    (Array.isArray(result) ? result : [result]).forEach(function(r) { r.dispose(); });",
    "  } catch (e) {",
    "    output.textContent = 'Error: ' + (e && e.message ? e.message : e);",
    "  }",
    "};",
    "(async function() {",
    "  buildInputUI();",
    "  var weightData = base64ToArrayBuffer(ARTIFACT.weightDataBase64);",
    "  model = await tf.loadLayersModel(tf.io.fromMemory(ARTIFACT.topology, ARTIFACT.weightSpecs, weightData));",
    "  output.textContent = 'Model ready - ' + model.countParams().toLocaleString() + ' parameters.';",
    "})();",
  ];

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${artifact.modelName} — DLWAY Deployment</title>`,
    '<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js"></' + "script>",
    "<style>",
    "body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1117;color:#f8fafc}",
    "main{max-width:720px;margin:0 auto;padding:32px}",
    "textarea,input[type=file],input[type=number]{width:100%;box-sizing:border-box;border:1px solid #334155;border-radius:8px;background:#111827;color:#e5e7eb;padding:10px}",
    "textarea{min-height:100px}",
    ".field{display:block;margin-top:8px;font-size:12px;color:#94a3b8}",
    "button{border:0;border-radius:6px;background:#6366f1;color:white;padding:10px 16px;font-weight:600;cursor:pointer;margin-top:14px}",
    "button:disabled{opacity:.5;cursor:not-allowed}",
    "pre{white-space:pre-wrap;background:#111827;border:1px solid #334155;border-radius:8px;padding:14px;margin-top:14px}",
    ".meta{color:#94a3b8;font-size:13px}",
    "</style>",
    "</head>",
    "<body>",
    "<main>",
    `<h1>${artifact.modelName}</h1>`,
    `<p class="meta">Input: ${artifact.modality.input} · Output: ${artifact.modality.output} · Exported from DLWAY</p>`,
    '<div id="inputArea"></div>',
    '<button id="run">Run Inference</button>',
    '<pre id="output">Loading model…</pre>',
    "<script>",
    scriptLines.join("\n"),
    "</" + "script>",
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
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
    `<title>${selection.modelId} — DLWAY Deployment</title>`,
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

  const [selectedEntry, setSelectedEntry] = useState<ModelRegistryEntry | null>(null);
  const [artifact, setArtifact] = useState<ModelArtifactFile | null>(null);
  const [loadingArtifact, setLoadingArtifact] = useState(false);

  useEffect(() => {
    if (!selectedEntry) return;
    setLoadingArtifact(true);
    setArtifact(null);
    requestModelArtifact(selectedEntry.path);
    const unsub = subscribeModelArtifact((snap) => {
      if (snap?.path !== selectedEntry.path) return;
      setLoadingArtifact(false);
      if (!snap.file) {
        toast.error(`Couldn't read ${selectedEntry.path} from disk`);
        return;
      }
      setArtifact(snap.file);
    });
    return unsub;
  }, [selectedEntry]);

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
        logActivity(`Deployed "${name}" — validated and live`);
        toast.success("Deployment is live — try it in the playground below.");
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
          <Tabs defaultValue="trained">
            <TabsList className="bg-studio-panel border border-studio-border">
              <TabsTrigger value="trained" className="text-xs gap-1.5">
                <Boxes className="h-3.5 w-3.5" /> Models You Trained
              </TabsTrigger>
              <TabsTrigger value="huggingface" className="text-xs gap-1.5">
                <Globe className="h-3.5 w-3.5" /> Pretrained Hugging Face Model
              </TabsTrigger>
            </TabsList>

            {/* ── Trained-in-DLWAY path ──────────────────────────────────── */}
            <TabsContent value="trained" className="mt-4 space-y-4">
              {!workspace.hasDiskAccess ? (
                <Card className="p-6 text-center space-y-2">
                  <FolderOpen className="h-8 w-8 text-muted-foreground/40 mx-auto" />
                  <h3 className="text-sm font-semibold">Open a project folder to deploy a trained model</h3>
                  <p className="text-xs text-muted-foreground">
                    Trained models and checkpoints are saved to the project&apos;s <code className="bg-muted px-1 rounded">models/</code> folder
                    on disk. Open a folder from the Explorer to deploy one.
                  </p>
                </Card>
              ) : savedModels.length === 0 && !scanningModels ? (
                <Card className="p-6 text-center space-y-2">
                  <Boxes className="h-8 w-8 text-muted-foreground/40 mx-auto" />
                  <h3 className="text-sm font-semibold">No trained models found in this project</h3>
                  <p className="text-xs text-muted-foreground">
                    Train and save a model first — in the Model Builder, click Train, or run a TF.js script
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
                        </div>
                        <ModalityBadge input={entry.modality.input} output={entry.modality.output} />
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
                    {hfProgress.status}{hfProgress.file ? ` — ${hfProgress.file}` : ""}
                    {typeof hfProgress.progress === "number" ? ` (${Math.round(hfProgress.progress)}%)` : ""}
                  </p>
                )}
                <p className="text-[10px] text-muted-foreground">
                  Runs entirely in your browser via transformers.js — the model is downloaded once and cached.
                  Larger models can take a while on first load.
                </p>
              </Card>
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
                {deployed.kind === "dlway-tfjs" && (
                  <p className="text-[10px] text-muted-foreground">
                    Detected automatically from the model&apos;s layer graph — this is a best-effort guess, not a
                    guarantee. Change it above if it&apos;s wrong.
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
                        Audio input isn&apos;t supported for models trained in DLWAY yet — deploy a pretrained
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
                        Unknown input modality — this shouldn&apos;t be reachable once validated.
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
                    Downloads a self-contained HTML file that runs this exact deployment in any modern browser —
                    {deployed.kind === "dlway-tfjs"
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
                      <p>Note: text output shows raw token IDs — no learned vocabulary is available to decode them into words.</p>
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
