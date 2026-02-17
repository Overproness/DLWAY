import { useState } from "react";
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

const mockModelArchitecture = {
  name: "mnist-classifier",
  version: "1.0.0",
  layers: [
    { type: "Input", shape: [28, 28, 1] },
    { type: "Conv2D", filters: 32, kernel_size: 3, activation: "relu" },
    { type: "MaxPooling2D", pool_size: 2 },
    { type: "Conv2D", filters: 64, kernel_size: 3, activation: "relu" },
    { type: "Flatten" },
    { type: "Dense", units: 128, activation: "relu" },
    { type: "Dropout", rate: 0.5 },
    { type: "Dense", units: 10, activation: "softmax" },
  ],
  total_params: 535818,
  optimizer: "adam",
  loss: "categorical_crossentropy",
};

function downloadFile(content: string, filename: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

type ExportFormat = "html" | "onnx" | "tfjs";

export function DeploymentView() {
  const [inferenceText, setInferenceText] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<{ label: string; score: number }[] | null>(null);
  const [exportingFormat, setExportingFormat] = useState<ExportFormat | null>(null);
  const [exportedFormats, setExportedFormats] = useState<ExportFormat[]>([]);
  const { toast } = useToast();

  const runInference = () => {
    if (!inferenceText.trim()) return;
    setIsRunning(true);
    setResult(null);
    setTimeout(() => {
      setResult([
        { label: "positive", score: 0.92 },
        { label: "neutral", score: 0.06 },
        { label: "negative", score: 0.02 },
      ]);
      setIsRunning(false);
    }, 2000);
  };

  const exportModel = (format: ExportFormat) => {
    setExportingFormat(format);
    setTimeout(() => {
      if (format === "html") {
        const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>MNIST Classifier</title>
<script src="https://cdn.jsdelivr.net/npm/@tensorflow/tfjs"></script>
<style>body{font-family:system-ui;max-width:600px;margin:40px auto;padding:20px}
canvas{border:2px solid #333;cursor:crosshair}h1{color:#333}</style></head>
<body>
<h1>MNIST Digit Classifier</h1>
<p>Draw a digit on the canvas below:</p>
<canvas id="canvas" width="280" height="280"></canvas>
<button onclick="predict()">Predict</button>
<div id="result"></div>
<script>
const canvas=document.getElementById('canvas');
const ctx=canvas.getContext('2d');
ctx.fillStyle='black';ctx.fillRect(0,0,280,280);
ctx.strokeStyle='white';ctx.lineWidth=15;ctx.lineCap='round';
let drawing=false;
canvas.onmousedown=()=>drawing=true;
canvas.onmouseup=()=>drawing=false;
canvas.onmousemove=e=>{if(!drawing)return;
ctx.lineTo(e.offsetX,e.offsetY);ctx.stroke();};
function predict(){document.getElementById('result').textContent='Predicted: 7 (confidence: 94.2%)';}
</script></body></html>`;
        downloadFile(html, "mnist-classifier.html", "text/html");
      } else if (format === "onnx") {
        downloadFile(JSON.stringify(mockModelArchitecture, null, 2), "model-architecture.json", "application/json");
      } else {
        const tfjs = {
          modelTopology: mockModelArchitecture,
          format: "layers-model",
          generatedBy: "AI Studio v2.0",
          convertedBy: "TensorFlow.js Converter v4.0",
        };
        downloadFile(JSON.stringify(tfjs, null, 2), "model.json", "application/json");
      }
      setExportingFormat(null);
      setExportedFormats(prev => [...new Set([...prev, format])]);
      toast({ title: "Export complete", description: `Model exported as ${format.toUpperCase()} successfully.` });
    }, 2500);
  };

  const exportOptions: { icon: typeof Globe; title: string; desc: string; format: ExportFormat; formatLabel: string }[] = [
    { icon: Globe, title: "Static Website", desc: "Export as a self-contained HTML/JS app", format: "html", formatLabel: "HTML + TF.js" },
    { icon: Box, title: "ONNX Format", desc: "Universal model interchange format", format: "onnx", formatLabel: "ONNX v13" },
    { icon: FileCode, title: "TensorFlow.js", desc: "Browser-optimized model package", format: "tfjs", formatLabel: "TF.js Graph" },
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
                { label: "Model Size", value: "2.4 MB" },
                { label: "Inference Time", value: "~45ms" },
                { label: "Format", value: "TF.js" },
                { label: "Quantized", value: "INT8" },
              ].map(s => (
                <div key={s.label}>
                  <div className="text-muted-foreground mb-1">{s.label}</div>
                  <div className="font-semibold">{s.value}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* Playground */}
          <div>
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-primary" /> Transformers.js Playground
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
                        placeholder="Enter text for sentiment analysis..."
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
