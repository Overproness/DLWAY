"use client";

import { memo, useState } from "react";
import { Brain, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

// Memoized: rendered once per transcript block, and a streaming response
// appends many deltas per second to ONE block — without this, every delta
// re-renders every earlier thinking block in the same conversation too.
export const ThinkingBlock = memo(function ThinkingBlock({ text, streaming }: { text: string; streaming: boolean }) {
  const [collapsed, setCollapsed] = useState(true);
  if (!text) return null;

  return (
    <div>
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((c) => !c)}
        className="flex items-center gap-1.5 rounded-md py-0.5 pr-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronRight aria-hidden className={cn("h-3 w-3 transition-transform", !collapsed && "rotate-90")} />
        <Brain aria-hidden className={cn("h-3 w-3", streaming && "animate-pulse text-primary")} />
        {streaming ? "Thinking…" : `Thought · ${text.length.toLocaleString()} characters`}
      </button>
      {!collapsed && <div className="ml-[7px] mt-1 whitespace-pre-wrap border-l border-border pl-3 text-[11.5px] italic leading-relaxed text-muted-foreground">{text}</div>}
    </div>
  );
});
