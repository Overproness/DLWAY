"use client";

// Small building blocks shared by the Explorer's panels. They sit on the Studio's shared kit
// (../datahub/ui/hub.tsx) and the Model Builder's (../builder/ui.tsx) and add what a code
// workbench needs: the mark, the badge that names a file's language wherever the file appears,
// and the letter git gives a changed file.

import type { CSSProperties, ReactNode } from "react";
import { Code2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { GitStatusCode } from "@/lib/git-service";
import { extensionOf } from "./files";

export function ExplorerMark({ size = 24 }: { size?: number }) {
  return (
    <span aria-hidden style={{ width: size, height: size, borderRadius: size * 0.3 }} className="hub-gradient grid shrink-0 place-items-center text-primary-foreground">
      <Code2 style={{ width: size * 0.56, height: size * 0.56 }} strokeWidth={2.4} />
    </span>
  );
}

interface BadgeStyle {
  label: string;
  /** The hue the badge is tinted with; null for a neutral badge. */
  hue: number | null;
}

const BADGES: Record<string, BadgeStyle> = {
  py: { label: "PY", hue: 205 },
  ipynb: { label: "NB", hue: 24 },
  js: { label: "JS", hue: 48 },
  jsx: { label: "JS", hue: 48 },
  mjs: { label: "JS", hue: 48 },
  cjs: { label: "JS", hue: 48 },
  ts: { label: "TS", hue: 214 },
  tsx: { label: "TS", hue: 214 },
  json: { label: "{}", hue: 36 },
  md: { label: "MD", hue: 188 },
  csv: { label: "CSV", hue: 152 },
  tsv: { label: "TSV", hue: 152 },
  html: { label: "<>", hue: 14 },
  css: { label: "#", hue: 282 },
  scss: { label: "#", hue: 316 },
  sh: { label: "$", hue: 160 },
  bash: { label: "$", hue: 160 },
  yaml: { label: "YML", hue: 330 },
  yml: { label: "YML", hue: 330 },
  txt: { label: "TXT", hue: null },
};

/** The square code that names a file's language — "PY", "JS", "{}" — tinted by language. The same
 *  badge marks the file in the tree, on its tab, in search results and in the problems list. */
export function FileBadge({ path, size = 18, className }: { path: string; size?: number; className?: string }) {
  const badge = BADGES[extensionOf(path)] ?? { label: "·", hue: null };
  const style = {
    width: size,
    height: size,
    borderRadius: Math.round(size * 0.28),
    fontSize: Math.max(7.5, Math.round(size * (badge.label.length > 2 ? 0.34 : 0.42) * 10) / 10),
    ...(badge.hue === null ? null : { "--mb-hue": badge.hue }),
  } as CSSProperties;
  return (
    <span aria-hidden style={style} className={cn("grid shrink-0 place-items-center font-mono font-semibold leading-none", badge.hue === null ? "bg-foreground/[0.07] text-muted-foreground" : "mb-badge", className)}>
      {badge.label}
    </span>
  );
}

const GIT_TONE: Record<GitStatusCode, string> = {
  M: "text-hub-warn",
  A: "text-hub-success",
  D: "text-hub-danger",
  U: "text-primary",
};

export const GIT_LABEL: Record<GitStatusCode, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  U: "Untracked",
};

export function GitLetter({ status, className }: { status: GitStatusCode; className?: string }) {
  return (
    <span title={`${GIT_LABEL[status]} since the last commit`} className={cn("w-3 shrink-0 text-center font-mono text-[10.5px] font-semibold", GIT_TONE[status], className)}>
      {status}
    </span>
  );
}

/** A centered note filling a pane: an empty list, a tab with nothing to show yet. */
export function PaneMessage({ title, children, action, className }: { title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex h-full min-h-0 flex-col items-center justify-center gap-2 px-6 py-6 text-center", className)}>
      {title && <p className="text-[12.5px] font-medium text-foreground">{title}</p>}
      {children && <div className="max-w-[62ch] text-[12px] leading-relaxed text-muted-foreground">{children}</div>}
      {action && <div className="mt-1 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
}

/** A small square button with only an icon — the panel headers' and tab strip's actions. */
export function QuietIconButton({
  label,
  onClick,
  disabled,
  active,
  children,
  className,
}: {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "grid h-7 w-7 shrink-0 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40",
        active && "bg-primary/[0.12] text-primary hover:bg-primary/[0.16] hover:text-primary",
        className,
      )}
    >
      {children}
    </button>
  );
}
