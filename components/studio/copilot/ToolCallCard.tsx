"use client";

import { Fragment, memo, useState, type ReactNode } from "react";
import { Ban, Check, ChevronRight, Loader2, Wrench, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { UIToolBlock } from "./transcript-types";
import { DiffView } from "./DiffView";

/** The mark a tool call or a sub-agent shows for its state. */
export function StatusMark({ status }: { status: "running" | "done" | "error" | "rejected" | "aborted" }) {
  const base = "grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border";
  if (status === "running")
    return (
      <span aria-label="Running" className={cn(base, "border-primary/40 text-primary")}>
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
      </span>
    );
  if (status === "done")
    return (
      <span aria-label="Done" className={cn(base, "border-hub-success/45 bg-hub-success/[0.1] text-hub-success")}>
        <Check className="h-2.5 w-2.5" strokeWidth={3} />
      </span>
    );
  if (status === "error")
    return (
      <span aria-label="Failed" className={cn(base, "border-hub-danger/45 bg-hub-danger/[0.1] text-hub-danger")}>
        <X className="h-2.5 w-2.5" strokeWidth={3} />
      </span>
    );
  return (
    <span aria-label={status === "rejected" ? "Rejected" : "Stopped"} className={cn(base, "border-border text-muted-foreground")}>
      <Ban className="h-2.5 w-2.5" />
    </span>
  );
}

/** A row of the agent's activity that opens to show what it did. */
export function ActivityRow({ icon, title, detail, trailing, status, children }: { icon: ReactNode; title: string; detail?: string; trailing?: ReactNode; status: Parameters<typeof StatusMark>[0]["status"]; children?: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const canExpand = !!children;
  return (
    <div className="overflow-hidden rounded-[10px] border border-border/80 bg-card/50">
      <button
        type="button"
        aria-expanded={canExpand ? expanded : undefined}
        disabled={!canExpand}
        onClick={() => setExpanded((open) => !open)}
        className="flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors enabled:hover:bg-foreground/[0.03]"
      >
        <StatusMark status={status} />
        <span aria-hidden className="shrink-0 text-muted-foreground">
          {icon}
        </span>
        <span className="max-w-[11rem] shrink-0 truncate font-mono text-[11.5px] text-foreground" title={title}>
          {title}
        </span>
        {detail && (
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground" title={detail}>
            {detail}
          </span>
        )}
        {!detail && <span className="flex-1" />}
        {trailing}
        {canExpand && <ChevronRight aria-hidden className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")} />}
      </button>
      {expanded && children && <div className="border-t border-border/70">{children}</div>}
    </div>
  );
}

/** A line the file tools number as `     12\tcode`. */
const NUMBERED_LINE = /^\s*(\d+)\t(.*)$/;

/** A tool's text result. Numbered file lines get a gutter, so a long line wraps under its own code. */
function ResultText({ text, failed }: { text: string; failed: boolean }) {
  const lines = text.split("\n");
  if (failed || !lines.some((line) => NUMBERED_LINE.test(line))) {
    return <pre className={cn("max-h-56 overflow-auto whitespace-pre-wrap px-2.5 py-2 font-mono text-[11px] leading-[1.5]", failed ? "text-hub-danger" : "text-muted-foreground")}>{text}</pre>;
  }
  return (
    <div className="grid max-h-56 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 overflow-auto px-2.5 py-2 font-mono text-[11px] leading-[1.5] text-muted-foreground">
      {lines.map((line, i) => {
        const numbered = NUMBERED_LINE.exec(line);
        return numbered ? (
          <Fragment key={i}>
            <span className="select-none text-right tabular-nums text-muted-foreground/45">{numbered[1]}</span>
            <span className="whitespace-pre-wrap break-words text-foreground/80">{numbered[2] || " "}</span>
          </Fragment>
        ) : (
          <span key={i} className="col-span-2 whitespace-pre-wrap break-words">
            {line || " "}
          </span>
        );
      })}
    </div>
  );
}

function summarizeInput(input: unknown): string {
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
  const hasDetails = (block.diff && block.diff.length > 0) || !!block.images?.length || !!block.resultText;
  return (
    <ActivityRow
      icon={<Wrench className="h-3 w-3" />}
      title={block.name}
      detail={summarizeInput(block.input)}
      status={block.status}
      trailing={block.durationMs !== undefined ? <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground/80">{block.durationMs} ms</span> : undefined}
    >
      {hasDetails ? (
        <>
          {block.diff && block.diff.length > 0 && <DiffView hunks={block.diff} />}
          {block.images?.map((data, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- an image the tool returned
            <img key={i} src={`data:image/png;base64,${data}`} alt="Python output" className="max-w-full bg-white p-2" />
          ))}
          {block.resultText && <ResultText text={block.resultText} failed={block.status === "error"} />}
        </>
      ) : undefined}
    </ActivityRow>
  );
});
