"use client";

import { memo, useState } from "react";
import { ChevronRight, ListTodo, Circle, CircleDot, CheckCircle2 } from "lucide-react";
import type { TodoItem } from "@/lib/copilot/types";

const STATUS_ICON: Record<TodoItem["status"], React.ReactNode> = {
  pending: <Circle className="h-2.5 w-2.5 text-muted-foreground" />,
  in_progress: <CircleDot className="h-2.5 w-2.5 text-primary" />,
  done: <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500" />,
};

// Memoized: same rationale as the other per-block transcript components —
// bails out unless this panel's own `todos` array actually changed.
export const TodoPanel = memo(function TodoPanel({ todos }: { todos: TodoItem[] }) {
  const [collapsed, setCollapsed] = useState(false);
  if (todos.length === 0) return null;
  const done = todos.filter((t) => t.status === "done").length;

  return (
    <div className="rounded-md border border-studio-border bg-studio-bg overflow-hidden shrink-0">
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center gap-1.5 px-2 py-1 hover:bg-muted/40"
      >
        <ChevronRight className={`h-2.5 w-2.5 transition-transform ${collapsed ? "" : "rotate-90"}`} />
        <ListTodo className="h-2.5 w-2.5 text-muted-foreground" />
        <span className="text-[10px] font-medium text-foreground">
          Tasks ({done}/{todos.length})
        </span>
      </button>
      {!collapsed && (
        <div className="px-2 pb-1.5 space-y-0.5">
          {todos.map((t) => (
            <div key={t.id} className="flex items-center gap-1.5">
              {STATUS_ICON[t.status]}
              <span
                className={`text-[10.5px] ${t.status === "done" ? "line-through text-muted-foreground" : "text-foreground"}`}
              >
                {t.content}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
