"use client";

import { memo, useState } from "react";
import { ChevronRight, Loader2, Check, X, Ban, Users } from "lucide-react";
import type { UISubagentBlock } from "./transcript-types";
import { MarkdownMessage } from "./MarkdownMessage";

const STATUS_ICON: Record<UISubagentBlock["status"], React.ReactNode> = {
  running: <Loader2 className="h-2.5 w-2.5 animate-spin text-primary" />,
  done: <Check className="h-2.5 w-2.5 text-emerald-500" />,
  error: <X className="h-2.5 w-2.5 text-red-500" />,
  aborted: <Ban className="h-2.5 w-2.5 text-muted-foreground" />,
};

// Memoized: same rationale as ToolCallCard — one per transcript block.
export const SubagentCard = memo(function SubagentCard({ block }: { block: UISubagentBlock }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="ml-5.5 rounded-md border border-studio-border bg-studio-bg overflow-hidden">
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center gap-1.5 px-2 py-1 text-left hover:bg-muted/40"
      >
        <ChevronRight className={`h-2.5 w-2.5 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`} />
        <Users className="h-2.5 w-2.5 text-muted-foreground shrink-0" />
        <span className="text-[11px] font-medium text-foreground truncate min-w-0 max-w-[10rem]" title={block.label}>{block.label}</span>
        <span className="text-[10px] text-muted-foreground truncate min-w-0 flex-1" title={block.prompt}>{block.prompt}</span>
        <span className="ml-auto shrink-0">{STATUS_ICON[block.status]}</span>
      </button>
      {expanded && block.result && (
        <div className="border-t border-studio-border px-2 py-1.5 max-h-64 overflow-y-auto">
          <MarkdownMessage content={block.result} />
        </div>
      )}
    </div>
  );
});
