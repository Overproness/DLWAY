import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Download, Globe, FileCode, Box, Upload, Play, Loader2,
  CheckCircle, Image, Type, Sparkles
} from "lucide-react";

export function DeploymentView() {
  const [inferenceText, setInferenceText] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<{ label: string; score: number }[] | null>(null);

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
              {[
                { icon: Globe, title: "Static Website", desc: "Export as a self-contained HTML/JS app", format: "HTML + TF.js" },
                { icon: Box, title: "ONNX Format", desc: "Universal model interchange format", format: "ONNX v13" },
                { icon: FileCode, title: "TensorFlow.js", desc: "Browser-optimized model package", format: "TF.js Graph" },
              ].map(opt => (
                <Card key={opt.title} className="p-5 hover:border-primary/30 transition-colors cursor-pointer group">
                  <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center mb-3 group-hover:bg-primary/20">
                    <opt.icon className="h-5 w-5 text-primary" />
                  </div>
                  <h3 className="text-sm font-semibold mb-1">{opt.title}</h3>
                  <p className="text-xs text-muted-foreground mb-3">{opt.desc}</p>
                  <div className="flex items-center justify-between">
                    <Badge variant="outline" className="text-[10px]">{opt.format}</Badge>
                    <Button variant="ghost" size="sm" className="h-7 text-xs gap-1">
                      <Download className="h-3 w-3" /> Export
                    </Button>
                  </div>
                </Card>
              ))}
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

                    {/* Results */}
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
