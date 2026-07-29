"use client";

import { memo, useState } from "react";
import { ChevronRight, Loader2, Check, X, Ban, Wrench } from "lucide-react";
import type { UIToolBlock } from "./transcript-types";
import { DiffView } from "./DiffView";

const STATUS_ICON: Record<UIToolBlock["status"], React.ReactNode> = {
  running: <Loader2 className="h-2.5 w-2.5 animate-spin text-primary" />,
  done: <Check className="h-2.5 w-2.5 text-emerald-500" />,
  error: <X className="h-2.5 w-2.5 text-red-500" />,
  rejected: <Ban className="h-2.5 w-2.5 text-muted-foreground" />,
};

function summarizeInput(name: string, input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const obj = input as Record<string, unknown>;
  if (typeof obj.path === "string") return obj.path;
  if (typeof obj.pattern === "string") return obj.pattern;
  if (typeof obj.query === "string") return obj.query;
  if (typeof obj.url === "string") return obj.url;
  if (typeof obj.code === "string") return `${obj.code.split("\n").length} lines`;
  if (typeof obj.plan === "string") return "reviewing plan";
  return "";
}

// Memoized: one per tool call in the transcript — without this, every
// streamed delta elsewhere in the same turn re-renders every earlier
// finished tool call/diff too.
export const ToolCallCard = memo(function ToolCallCard({ block }: { block: UIToolBlock }) {
  const [expanded, setExpanded] = useState(false);
  const inputSummary = summarizeInput(block.name, block.input);

  return (
    <div className="ml-5.5 rounded-md border border-studio-border bg-studio-bg overflow-hidden">
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center gap-1.5 px-2 py-1 text-left hover:bg-muted/40"
      >
        <ChevronRight className={`h-2.5 w-2.5 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />
        <Wrench className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
        <span className="text-[11px] font-mono text-foreground truncate min-w-0 max-w-[10rem]" title={block.name}>{block.name}</span>
        {inputSummary && <span className="text-[10px] text-muted-foreground truncate min-w-0 flex-1" title={inputSummary}>{inputSummary}</span>}
        <span className="ml-auto flex items-center gap-1 shrink-0">
          {block.durationMs !== undefined && (
            <span className="text-[9px] text-muted-foreground/70">{block.durationMs}ms</span>
          )}
          {STATUS_ICON[block.status]}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-studio-border">
          {block.diff && block.diff.length > 0 && <DiffView hunks={block.diff} />}
          {block.images?.map((data, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={i} src={`data:image/png;base64,${data}`} alt="Python output" className="max-w-full p-2" />
          ))}
          {block.resultText && (
            <pre
              className={`text-[10.5px] font-mono px-2 py-1.5 whitespace-pre-wrap max-h-48 overflow-y-auto overflow-x-auto ${
                block.status === "error" ? "text-red-500" : "text-muted-foreground"
              }`}
            >
              {block.resultText}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});
