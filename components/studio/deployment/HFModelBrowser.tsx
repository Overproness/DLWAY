"use client";

import { useCallback, useState } from "react";
import { Loader2, Search, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccountStore } from "@/lib/account-store";
import { HF_TASK_OPTIONS, type HFModelSelection } from "@/lib/ml/huggingFacePipeline";

interface HFModelSummary {
  modelId: string;
  pipelineTag: string | null;
  downloads: number;
  likes: number;
  tags: string[];
  gated: boolean | string;
}

interface HFModelBrowserProps {
  /** Reused unmodified by both Deployment (inference) and the Fine-Tune view (base-model picker). */
  onSelect: (selection: HFModelSelection) => void;
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** Falls back to the current HF_TASK_OPTIONS default when a model's pipeline_tag isn't one we know. */
function resolveTask(pipelineTag: string | null): string {
  return HF_TASK_OPTIONS.some((t) => t.value === pipelineTag) ? (pipelineTag as string) : HF_TASK_OPTIONS[0].value;
}

export function HFModelBrowser({ onSelect }: HFModelBrowserProps) {
  const getValidToken = useAccountStore((state) => state.getValidToken);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<HFModelSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    try {
      const token = await getValidToken();
      if (!token) throw new Error("Sign in is required to search Hugging Face models.");
      const res = await fetch(`/api/studio/huggingface/models/search?q=${encodeURIComponent(trimmed)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `Search failed with ${res.status}`);
      setResults(body.models as HFModelSummary[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setResults([]);
    } finally {
      setSearching(false);
    }
  }, [query, getValidToken]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <input
          placeholder="Search Hugging Face models…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !searching) handleSearch();
          }}
          className="h-8 flex-1 rounded-md border border-studio-border bg-studio-bg px-3 text-xs outline-none focus:ring-1 focus:ring-primary"
        />
        <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={handleSearch} disabled={searching || !query.trim()}>
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
          Search
        </Button>
      </div>
      {error && <p className="text-[11px] text-destructive">{error}</p>}
      {results.length > 0 && (
        <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
          {results.map((model) => (
            <button
              key={model.modelId}
              onClick={() => onSelect({ modelId: model.modelId, task: resolveTask(model.pipelineTag) })}
              className="flex items-center justify-between gap-2 rounded-md border border-studio-border p-2 text-left hover:bg-muted/40"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{model.modelId}</p>
                <p className="truncate text-[10px] text-muted-foreground">
                  {model.pipelineTag ?? "unknown task"} · {formatCount(model.downloads)} downloads · {formatCount(model.likes)} likes
                </p>
              </div>
              {model.gated && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
