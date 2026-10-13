"use client";

import { memo, useState } from "react";
import { Check, ChevronRight, Circle, CircleDot } from "lucide-react";
import type { TodoItem } from "@/lib/copilot/types";
import { cn } from "@/lib/utils";
import { ProgressBar } from "../datahub/ui/hub";
import { MicroLabel } from "../builder/ui";

// Memoized: same rationale as the other per-block transcript components —
// bails out unless this panel's own `todos` array actually changed.
export const TodoPanel = memo(function TodoPanel({ todos }: { todos: TodoItem[] }) {
  const [collapsed, setCollapsed] = useState(false);
  if (todos.length === 0) return null;
  const done = todos.filter((t) => t.status === "done").length;

  return (
    <div className="shrink-0 overflow-hidden rounded-[10px] border border-border bg-card/60">
      <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-foreground/[0.03]">
        <ChevronRight aria-hidden className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", !collapsed && "rotate-90")} />
        <MicroLabel>Tasks</MicroLabel>
        <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
          {done}/{todos.length}
        </span>
        <ProgressBar pct={(done / todos.length) * 100} tone="success" className="ml-1 flex-1" />
      </button>
      {!collapsed && (
        <ul className="max-h-40 space-y-1 overflow-y-auto px-2.5 pb-2">
          {todos.map((todo) => (
            <li key={todo.id} className="flex items-start gap-2">
              {todo.status === "done" ? (
                <Check aria-label="Done" className="mt-[2px] h-3 w-3 shrink-0 text-hub-success" strokeWidth={3} />
              ) : todo.status === "in_progress" ? (
                <CircleDot aria-label="In progress" className="mt-[2px] h-3 w-3 shrink-0 text-primary" />
              ) : (
                <Circle aria-label="To do" className="mt-[2px] h-3 w-3 shrink-0 text-muted-foreground" />
              )}
              <span className={cn("text-[11.5px] leading-snug", todo.status === "done" ? "text-muted-foreground line-through" : todo.status === "in_progress" ? "text-foreground" : "text-foreground/85")}>{todo.content}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
