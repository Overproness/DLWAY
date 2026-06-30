"use client";
import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "../../ui/dialog";
import { Button } from "../../ui/button";
import { Textarea } from "../../ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Badge } from "../../ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../ui/tabs";
import { Sparkles, Plus } from "lucide-react";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { requestLLMWrangling } from "../../../lib/ml/preprocessing/emerging/llmWrangling";
import { discoverRelationalFeatures } from "../../../lib/ml/preprocessing/emerging/multiTableFeatures";
import type { PipelineStep } from "../../../lib/ml/preprocessing/types";
import type { FeatureCandidate } from "../../../lib/ml/preprocessing/emerging/multiTableFeatures";

export function LLMWranglingDialog() {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [selectedColumn, setSelectedColumn] = useState("");
  const [loading, setLoading] = useState(false);
  const [proposedSteps, setProposedSteps] = useState<PipelineStep[]>([]);
  const [reasoning, setReasoning] = useState("");
  const [relationalCandidates, setRelationalCandidates] = useState<FeatureCandidate[]>([]);
  const [selectedCandidates, setSelectedCandidates] = useState<Set<string>>(new Set());

  const { previewBefore, addStep, pipeline } = usePrepFlowStore();
  const columns = previewBefore?.columns ?? [];

  const handleAsk = async () => {
    if (!instruction.trim()) return;
    setLoading(true);
    setProposedSteps([]);
    setReasoning("");
    try {
      const col = columns.find(c => c.name === selectedColumn);
      const sample = col ? {
        name: col.name,
        type: col.type,
        values: col.values.filter(v => v != null).slice(0, 10),
      } : null;

      const result = await requestLLMWrangling({
        columnSample: sample ? [sample] : columns.slice(0, 3).map(c => ({
          name: c.name,
          type: c.type,
          values: c.values.filter(v => v != null).slice(0, 5),
        })),
        instruction,
      });
      setProposedSteps(result.proposedSteps);
      setReasoning(result.reasoning);
    } catch (e) {
      setReasoning(`Error: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDiscoverRelational = () => {
    if (!previewBefore) return;
    // For demo: no secondary datasets to compare against in this dialog
    // Real usage: user would select secondary datasets from project assets
    const candidates = discoverRelationalFeatures(previewBefore, [], 20);
    setRelationalCandidates(candidates);
  };

  const addProposedSteps = () => {
    for (const step of proposedSteps) {
      addStep({ ...step, id: crypto.randomUUID() });
    }
    setProposedSteps([]);
    setOpen(false);
  };

  const addSelectedCandidates = () => {
    for (const candidate of relationalCandidates) {
      if (selectedCandidates.has(candidate.step.id)) {
        addStep({ ...candidate.step, id: crypto.randomUUID() });
      }
    }
    setSelectedCandidates(new Set());
    setOpen(false);
  };

  const currentPipelineStepCount = pipeline?.steps.length ?? 0;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Sparkles className="w-4 h-4" />
          AI Wrangle
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>AI-Assisted Preprocessing</DialogTitle>
        </DialogHeader>
        <Tabs defaultValue="llm">
          <TabsList>
            <TabsTrigger value="llm">LLM Wrangling</TabsTrigger>
            <TabsTrigger value="relational">Feature Discovery</TabsTrigger>
          </TabsList>

          <TabsContent value="llm" className="space-y-3 mt-3">
            <div className="flex gap-2">
              <Select value={selectedColumn} onValueChange={setSelectedColumn}>
                <SelectTrigger className="h-8 text-xs flex-1">
                  <SelectValue placeholder="Select column (optional)…" />
                </SelectTrigger>
                <SelectContent>
                  {columns.map(c => (
                    <SelectItem key={c.name} value={c.name} className="text-xs">{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {selectedColumn && (
              <div className="bg-muted rounded p-2">
                <p className="text-xs font-medium mb-1">Sample values:</p>
                <p className="text-xs text-muted-foreground truncate">
                  {columns.find(c => c.name === selectedColumn)?.values.filter(v => v != null).slice(0, 8).join(", ")}
                </p>
              </div>
            )}
            <Textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="e.g. 'Extract the domain name from the email column' or 'Normalize all numeric features'"
              className="text-sm min-h-[80px]"
            />
            <Button onClick={handleAsk} disabled={loading || !instruction.trim()} className="w-full">
              {loading ? "Thinking…" : "Ask Copilot"}
            </Button>
            {reasoning && (
              <div className="bg-muted rounded p-2">
                <p className="text-xs font-medium mb-1">Reasoning:</p>
                <p className="text-xs">{reasoning}</p>
              </div>
            )}
            {proposedSteps.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium">Proposed steps ({proposedSteps.length}):</p>
                {proposedSteps.map((s, i) => (
                  <div key={s.id} className="flex items-center gap-2 text-xs border rounded px-2 py-1">
                    <span className="text-muted-foreground">{i + 1}.</span>
                    <span className="font-medium">{s.transformId}</span>
                    <span className="text-muted-foreground truncate">{JSON.stringify(s.params).slice(0, 60)}…</span>
                  </div>
                ))}
                <Button size="sm" onClick={addProposedSteps} className="w-full gap-1.5 mt-2">
                  <Plus className="w-3.5 h-3.5" />
                  Add {proposedSteps.length} step(s) to pipeline (currently {currentPipelineStepCount} steps)
                </Button>
              </div>
            )}
          </TabsContent>

          <TabsContent value="relational" className="space-y-3 mt-3">
            <p className="text-xs text-muted-foreground">
              Automatically discover aggregation features from secondary datasets in your project.
            </p>
            <Button onClick={handleDiscoverRelational} variant="outline" size="sm">
              Discover Features
            </Button>
            {relationalCandidates.length > 0 && (
              <div className="space-y-1 max-h-[300px] overflow-auto">
                {relationalCandidates.map(c => (
                  <div
                    key={c.step.id}
                    onClick={() => setSelectedCandidates(prev => {
                      const next = new Set(prev);
                      next.has(c.step.id) ? next.delete(c.step.id) : next.add(c.step.id);
                      return next;
                    })}
                    className={`flex items-center gap-2 text-xs border rounded px-2 py-1 cursor-pointer ${selectedCandidates.has(c.step.id) ? "bg-primary/10 border-primary" : ""}`}
                  >
                    <span className="flex-1">{c.description}</span>
                    <Badge variant="outline" className="text-xs py-0">var={c.estimatedVariance.toFixed(4)}</Badge>
                  </div>
                ))}
              </div>
            )}
            {selectedCandidates.size > 0 && (
              <Button size="sm" onClick={addSelectedCandidates} className="w-full gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                Add {selectedCandidates.size} selected feature(s)
              </Button>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
