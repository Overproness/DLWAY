"use client";

import { memo, useState } from "react";
import { ChevronRight, Brain } from "lucide-react";

// Memoized: rendered once per transcript block, and a streaming response
// appends many deltas per second to ONE block — without this, every delta
// re-renders every earlier thinking block in the same conversation too.
export const ThinkingBlock = memo(function ThinkingBlock({ text, streaming }: { text: string; streaming: boolean }) {
  const [collapsed, setCollapsed] = useState(true);
  if (!text) return null;

  return (
    <div className="ml-5.5 rounded-md border border-studio-border/60 bg-muted/30">
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center gap-1.5 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={`h-2.5 w-2.5 transition-transform ${collapsed ? "" : "rotate-90"}`} />
        <Brain className="h-2.5 w-2.5" />
        <span>{streaming ? "Thinking…" : `Thought (${text.length} chars)`}</span>
      </button>
      {!collapsed && (
        <div className="px-2 pb-2 text-[11px] italic text-muted-foreground whitespace-pre-wrap">{text}</div>
      )}
    </div>
  );
});
