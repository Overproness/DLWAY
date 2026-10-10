import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { MicroLabel } from "../builder/ui";

/** A collapsible group in the Source Control panel — staged changes, changes, history, branches. */
export function Section({
  title,
  count,
  expanded,
  onToggle,
  actions,
  children,
}: {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="mt-2.5 first:mt-0">
      <div className="group/section flex h-7 items-center gap-1 rounded-md pr-1 transition-colors hover:bg-foreground/[0.03]">
        <button type="button" aria-expanded={expanded} onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5 text-left">
          <ChevronRight aria-hidden className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")} />
          <MicroLabel>{title}</MicroLabel>
          <span className="font-mono text-[10px] text-muted-foreground/70">{count}</span>
        </button>
        {actions && <span className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/section:opacity-100">{actions}</span>}
      </div>
      {expanded && <div className="mt-0.5">{children}</div>}
    </section>
  );
}

export function RowIconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="grid h-5 w-5 place-items-center rounded-[5px] text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
    >
      {children}
    </button>
  );
}
