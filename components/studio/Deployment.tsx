import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import {
  Download, Globe, FileCode, Box, Upload, Play, Loader2,
  CheckCircle, Image, Type, Sparkles
} from "lucide-react";
import { strToU8, zipSync } from "fflate";
import {
  getWorkspace,
  subscribeWorkspace,
  type WorkspaceSnapshot,
} from "@/lib/workspace-store";
import { bumpCounter, logActivity } from "@/lib/account-store";

function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  downloadBlob(blob, filename);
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

type ExportFormat = "html" | "bundle" | "tfjs";

function safeProjectName(name: string): string {
  return (name || "dlway-project").replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "");
}

function createManifest(workspace: WorkspaceSnapshot) {
  const files = Object.keys(workspace.files);
  const modelFiles = files.filter((file) =>
    /(^|\/)(model|train|pipeline|predict|inference)\.(js|ts|py|json)$/i.test(file) ||
    file.endsWith("model.json"),
  );
  const dataFiles = files.filter((file) => /\.(csv|tsv|json|parquet|npz)$/i.test(file));
  const framework =
    Object.values(workspace.files).some((content) => content.includes("@tensorflow/tfjs"))
      ? "tensorflow.js"
      : Object.values(workspace.files).some((content) => /torch|tensorflow|keras/i.test(content))
        ? "python-ml"
        : "custom";

  return {
    name: workspace.projectName,
    generatedAt: new Date().toISOString(),
    framework,
    projectOpened: workspace.projectOpened,
    hasDiskAccess: workspace.hasDiskAccess,
    files,
    modelFiles,
    dataFiles,
    entrypoint:
      files.find((file) => /(^|\/)(predict|inference)\.(js|ts)$/i.test(file)) ||
      files.find((file) => /(^|\/)(index|main)\.(js|ts)$/i.test(file)) ||
      files[0] ||
      null,
  };
}

function zipWorkspace(workspace: WorkspaceSnapshot, includeManifest = true): Blob {
  const entries: Record<string, Uint8Array> = {};
  for (const [path, content] of Object.entries(workspace.files)) {
    entries[path] = strToU8(content);
  }
  if (includeManifest) {
    entries["dlway-deployment.json"] = strToU8(
      JSON.stringify(createManifest(workspace), null, 2),
    );
  }
  return new Blob([zipSync(entries)], { type: "application/zip" });
}

function buildStandaloneHtml(workspace: WorkspaceSnapshot): string {
  const manifest = createManifest(workspace);
  const filesJson = JSON.stringify(workspace.files);
  const manifestJson = JSON.stringify(manifest, null, 2);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${workspace.projectName} - DLWAY Playground</title>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js"></script>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:0;background:#0f1117;color:#f8fafc}
main{max-width:920px;margin:0 auto;padding:32px}
textarea,pre{width:100%;box-sizing:border-box;border:1px solid #334155;border-radius:8px;background:#111827;color:#e5e7eb}
textarea{min-height:120px;padding:12px}pre{min-height:180px;padding:16px;overflow:auto}
button{border:0;border-radius:6px;background:#6366f1;color:white;padding:10px 14px;font-weight:600;cursor:pointer}
.meta{color:#94a3b8;font-size:13px}
</style>
</head>
<body>
<main>
<h1>${workspace.projectName}</h1>
<p class="meta">Exported from DLWAY. Files and deployment manifest are embedded below.</p>
<textarea id="input" placeholder="Enter sample input for your pipeline"></textarea>
<p><button id="run">Run Playground</button></p>
<pre id="output">${manifestJson}</pre>
<script>
const workspaceFiles = ${filesJson};
const manifest = ${JSON.stringify(manifest)};
document.getElementById("run").onclick = async () => {
  const input = document.getElementById("input").value;
  const output = document.getElementById("output");
  output.textContent = [
    "Entrypoint: " + (manifest.entrypoint || "none"),
    "Framework: " + manifest.framework,
    "Input length: " + input.length,
    "",
    "This standalone export includes your workspace files in window.workspaceFiles.",
    "Implement a predict(input) function in your entrypoint to turn this into a production inference app."
  ].join("\\n");
};
window.workspaceFiles = workspaceFiles;
window.dlwayManifest = manifest;
</script>
</main>
</body>
</html>`;
}

function runLexiconInference(text: string): { label: string; score: number }[] {
  const positiveWords = ["good", "great", "excellent", "fast", "accurate", "love", "strong", "success", "useful", "stable"];
  const negativeWords = ["bad", "slow", "error", "fail", "broken", "poor", "bug", "unstable", "wrong", "hate"];
  const tokens = text.toLowerCase().match(/[a-z]+/g) || [];
  const positives = tokens.filter((token) => positiveWords.includes(token)).length;
  const negatives = tokens.filter((token) => negativeWords.includes(token)).length;
  const total = Math.max(tokens.length, 1);
  const polarity = (positives - negatives) / Math.max(positives + negatives, 1);
  const positive = Math.max(0.05, Math.min(0.9, 0.45 + polarity * 0.4 + positives / total));
  const negative = Math.max(0.05, Math.min(0.9, 0.45 - polarity * 0.4 + negatives / total));
  const neutral = Math.max(0.05, 1 - positive - negative);
  const sum = positive + neutral + negative;
  return [
    { label: "positive", score: positive / sum },
    { label: "neutral", score: neutral / sum },
    { label: "negative", score: negative / sum },
  ].sort((a, b) => b.score - a.score);
}

export function DeploymentView() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>(() =>
    getWorkspace(),
  );
  const [inferenceText, setInferenceText] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<{ label: string; score: number }[] | null>(null);
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [exportedFormats, setExportedFormats] = useState<ExportFormat[]>([]);
  const { toast } = useToast();
  const manifest = useMemo(() => createManifest(workspace), [workspace]);

  useEffect(() => subscribeWorkspace(setWorkspace), []);

  const runInference = () => {
    if (!inferenceText.trim()) return;
    setIsRunning(true);
    setResult(null);
    setTimeout(() => {
      setResult(runLexiconInference(inferenceText));
      setIsRunning(false);
    }, 350);
  };

  const exportModel = (format: ExportFormat) => {
    setExportingFormat(format);
    try {
      const name = safeProjectName(workspace.projectName);
      if (format === "html") {
        downloadFile(
          buildStandaloneHtml(workspace),
          `${name}-playground.html`,
          "text/html",
        );
      } else if (format === "bundle") {
        downloadBlob(zipWorkspace(workspace), `${name}-deployment.zip`);
      } else {
        const packageFiles = zipWorkspace({
          ...workspace,
          files: {
            ...workspace.files,
            "dlway-tfjs-manifest.json": JSON.stringify(manifest, null, 2),
          },
        });
        downloadBlob(packageFiles, `${name}-tfjs.zip`);
      }
      setExportedFormats(prev => [...new Set([...prev, format])]);
      bumpCounter("modelsDeployed");
      logActivity(`Exported ${workspace.projectName} as ${format}`);
      toast({ title: "Export complete", description: `${workspace.projectName} exported successfully.` });
    } catch (error) {
      toast({
        title: "Export failed",
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const exportOptions: { icon: typeof Globe; title: string; desc: string; format: ExportFormat; formatLabel: string }[] = [
    { icon: Globe, title: "Static Website", desc: "Self-contained HTML playground with embedded workspace files", format: "html", formatLabel: "HTML + TF.js" },
    { icon: Box, title: "Deployment Bundle", desc: "ZIP package with files and deployment manifest", format: "bundle", formatLabel: "ZIP" },
    { icon: FileCode, title: "TensorFlow.js", desc: "Browser-oriented TF.js package with manifest", format: "tfjs", formatLabel: "TF.js ZIP" },
  ];

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Deployment & Playground</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-4xl mx-auto p-8 space-y-8">
          {/* Export Section */}
          <div>
            <h2 className="text-lg font-semibold mb-4">Export Model</h2>
            <div className="grid md:grid-cols-3 gap-4">
              {exportOptions.map(opt => {
                const isExporting = exportingFormat === opt.format;
                const isExported = exportedFormats.includes(opt.format);
                return (
                  <Card key={opt.title} className="p-5 hover:border-primary/30 transition-colors group">
                    <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center mb-3 group-hover:bg-primary/20">
                      <opt.icon className="h-5 w-5 text-primary" />
                    </div>
                    <h3 className="text-sm font-semibold mb-1">{opt.title}</h3>
                    <p className="text-xs text-muted-foreground mb-3">{opt.desc}</p>
                    <div className="flex items-center justify-between">
                      <Badge variant="outline" className="text-[10px]">{opt.formatLabel}</Badge>
                      <Button
                        variant={isExported ? "outline" : "ghost"}
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => exportModel(opt.format)}
                        disabled={isExporting}
                      >
                        {isExporting ? (
                          <><Loader2 className="h-3 w-3 animate-spin" /> Exporting...</>
                        ) : isExported ? (
                          <><CheckCircle className="h-3 w-3 text-green-400" /> Re-export</>
                        ) : (
                          <><Download className="h-3 w-3" /> Export</>
                        )}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>

          {/* Deployment Status */}
          <Card className="p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-sm font-semibold">Deployment Status</h3>
              <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px]">
                <CheckCircle className="h-3 w-3 mr-1" /> Ready
              </Badge>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              {[
                { label: "Workspace Files", value: manifest.files.length.toLocaleString() },
                { label: "Model Files", value: manifest.modelFiles.length.toLocaleString() },
                { label: "Framework", value: manifest.framework },
                { label: "Entrypoint", value: manifest.entrypoint ?? "Not set" },
              ].map(s => (
                <div key={s.label}>
                  <div className="text-muted-foreground mb-1">{s.label}</div>
                  <div className="font-semibold truncate" title={s.value}>{s.value}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* Playground */}
          <div>
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" /> Inference Playground
            </h2>
            <Tabs defaultValue="text">
              <TabsList className="bg-studio-panel border border-studio-border">
                <TabsTrigger value="text" className="text-xs gap-1.5">
                  <Type className="h-3.5 w-3.5" /> Text
                </TabsTrigger>
                <TabsTrigger value="image" className="text-xs gap-1.5">
                  <Image className="h-3.5 w-3.5" /> Image
                </TabsTrigger>
              </TabsList>

              <TabsContent value="text">
                <Card className="p-5 mt-3">
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-muted-foreground mb-2 block">Input Text</label>
                      <textarea
                        className="w-full h-24 rounded-lg border border-input bg-studio-bg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
                        placeholder="Enter text to test the local text scorer..."
                        value={inferenceText}
                        onChange={(e) => setInferenceText(e.target.value)}
                      />
                    </div>
                    <Button
                      onClick={runInference}
                      disabled={isRunning || !inferenceText.trim()}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 gap-2"
                    >
                      {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                      {isRunning ? "Running..." : "Run Inference"}
                    </Button>

                    {isRunning && (
                      <div className="space-y-2">
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-8 w-3/4" />
                        <Skeleton className="h-8 w-1/2" />
                      </div>
                    )}

                    {result && (
                      <div className="space-y-3">
                        <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Results</div>
                        {result.map((r) => (
                          <div key={r.label} className="flex items-center gap-3">
                            <span className="text-sm w-20 capitalize">{r.label}</span>
                            <div className="flex-1 h-6 bg-muted rounded-full overflow-hidden">
                              <div
                                className="h-full bg-primary rounded-full transition-all duration-500"
                                style={{ width: `${r.score * 100}%` }}
                              />
                            </div>
                            <span className="text-xs font-mono w-14 text-right">{(r.score * 100).toFixed(1)}%</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </Card>
              </TabsContent>

              <TabsContent value="image">
                <Card className="p-5 mt-3">
                  <div className="border-2 border-dashed border-border rounded-lg p-12 text-center">
                    <Upload className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
                    <p className="text-sm text-muted-foreground mb-1">Drop an image here or click to upload</p>
                    <p className="text-xs text-muted-foreground/50">Supports PNG, JPG, WebP up to 10MB</p>
                  </div>
                </Card>
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
