"use client";

// The dock under the editor. Closed, it is one line: what the runner is doing, and the tabs. Open,
// a tab shows what the editor has no room for —
//   Terminal   the Studio's shell: node, python, pip, npm, ls, cat…
//   Output     the last run's output, figures included
//   Metrics    loss and accuracy by epoch, while a model trains and after
//   Problems   what Monaco and the Python check find in the open files
//   Resources  memory, tensors and the GPU the browser runs on
//   Packages   Python packages to install, and the npm ones the sandbox records
// It is the same line the Model Builder's dock shows: both read the one Studio runner.

import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Loader2, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { HubButton } from "../datahub/ui/hub";

export type DockTab = "terminal" | "output" | "metrics" | "problems" | "resources" | "packages";

export interface DockState {
  open: boolean;
  tab: DockTab;
  height: number;
}

export const DOCK_MIN_HEIGHT = 140;
export const DOCK_MAX_HEIGHT = 680;
export const DEFAULT_DOCK: DockState = { open: true, tab: "terminal", height: 248 };

export const DOCK_TABS: { id: DockTab; label: string }[] = [
  { id: "terminal", label: "Terminal" },
  { id: "output", label: "Output" },
  { id: "metrics", label: "Metrics" },
  { id: "problems", label: "Problems" },
  { id: "resources", label: "Resources" },
  { id: "packages", label: "Packages" },
];

export function isDockState(value: unknown): value is DockState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<DockState>;
  return typeof state.open === "boolean" && typeof state.height === "number" && DOCK_TABS.some((tab) => tab.id === state.tab);
}

export interface DockStatus {
  text: string;
  tone: "idle" | "busy" | "bad";
}

interface DockProps {
  state: DockState;
  onChange: (next: DockState) => void;
  status: DockStatus;
  running: boolean;
  onStop: () => void;
  /** The `$` was clicked: open the terminal and put the cursor in it. */
  onPrompt: () => void;
  problems: { errors: number; warnings: number };
  /** A run is reporting epochs right now. */
  metricsLive: boolean;
  /** The run left figures to look at. */
  figures: number;
  /** What a tab shows; only the open tab is asked for. */
  renderTab: (tab: DockTab, height: number) => ReactNode;
}

export function Dock({ state, onChange, status, running, onStop, onPrompt, problems, metricsLive, figures, renderTab }: DockProps) {
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const drag = useRef<{ startY: number; startHeight: number; max: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const height = dragHeight ?? state.height;

  const pick = (tab: DockTab) => onChange(state.open && state.tab === tab ? { ...state, open: false } : { ...state, open: true, tab });

  // Drag the top edge to resize; the editor above always keeps some room.
  const onResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const column = root.current?.parentElement?.getBoundingClientRect().height ?? 900;
    drag.current = { startY: event.clientY, startHeight: state.height, max: Math.max(DOCK_MIN_HEIGHT, Math.min(DOCK_MAX_HEIGHT, column - 180)) };
  };
  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setDragHeight(Math.max(DOCK_MIN_HEIGHT, Math.min(drag.current.max, drag.current.startHeight + drag.current.startY - event.clientY)));
  };
  const onResizeEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    if (dragHeight !== null) onChange({ ...state, height: dragHeight });
    setDragHeight(null);
  };

  const badge = (tab: DockTab): ReactNode => {
    if (tab === "problems") {
      const total = problems.errors + problems.warnings;
      return <span className={cn("font-mono text-[10.5px] tabular-nums", problems.errors > 0 ? "text-hub-danger" : problems.warnings > 0 ? "text-hub-warn" : "text-muted-foreground/60")}>{total}</span>;
    }
    if (tab === "metrics" && metricsLive) return <span aria-label="live" className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />;
    if (tab === "output" && figures > 0) return <span className="font-mono text-[10px] text-muted-foreground/80" title={`${figures} figure${figures === 1 ? "" : "s"}`}>◩{figures}</span>;
    return null;
  };

  return (
    <div ref={root} className="shrink-0 border-t border-border/70 bg-card/30">
      {state.open && (
        <div className="relative" style={{ height }}>
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the dock"
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onPointerCancel={onResizeEnd}
            onDoubleClick={() => onChange({ ...state, height: DEFAULT_DOCK.height })}
            className="absolute inset-x-0 -top-[3px] z-20 h-[6px] cursor-row-resize transition-colors hover:bg-primary/30"
          />
          <div role="tabpanel" aria-label={DOCK_TABS.find((tab) => tab.id === state.tab)?.label} className="h-full min-h-0 overflow-hidden border-b border-border/60 bg-background/70">
            {renderTab(state.tab, height)}
          </div>
        </div>
      )}

      {/* A container: when the column is narrow the status line gives way first (a spinner or a red
          dot stays), then the tabs tighten and scroll; the open/close button always shows. */}
      <div className="@container flex h-[38px] items-center gap-3 pl-3 pr-2">
        <button type="button" onClick={onPrompt} title="Open the terminal" aria-label="Open the terminal" className="font-mono text-[12px] font-semibold text-primary transition-opacity hover:opacity-75">
          $
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...state, open: true, tab: "output" })}
          title={`${status.text}, show the output`}
          className="flex min-w-0 flex-1 items-center gap-2 self-stretch text-left font-mono text-[11.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {status.tone === "busy" && <Loader2 aria-hidden className="h-3 w-3 shrink-0 animate-spin text-primary" />}
          {status.tone === "bad" && <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-hub-danger @2xl:hidden" />}
          <span className={cn("truncate @max-2xl:sr-only", status.tone === "bad" && "text-hub-danger")} aria-live="polite">
            {status.text}
          </span>
        </button>
        {running && (
          <HubButton size="xs" variant="danger" onClick={onStop}>
            <Square aria-hidden className="h-2.5 w-2.5 fill-current" />
            Stop
          </HubButton>
        )}
        <div role="tablist" aria-label="Dock" className="-mr-2 flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {DOCK_TABS.map((tab) => {
            const active = state.open && state.tab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => pick(tab.id)}
                className={cn(
                  "flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] px-1.5 font-mono text-[11.5px] transition-colors @lg:px-2.5",
                  active ? "bg-foreground/[0.07] font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
                {badge(tab.id)}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => onChange({ ...state, open: !state.open })}
          title={state.open ? "Close the dock (Ctrl+J)" : "Open the dock (Ctrl+J)"}
          aria-label={state.open ? "Close the dock" : "Open the dock"}
          aria-expanded={state.open}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
        >
          {state.open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>
      </div>
    </div>
  );
}
