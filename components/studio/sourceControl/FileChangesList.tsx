import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronRight, Plus, Minus, FileDiff, Undo2 } from "lucide-react";
import type { GitFileStatus, GitStatusCode } from "@/lib/git-service";

const STATUS_COLORS: Record<GitStatusCode, string> = {
  M: "text-warning",
  A: "text-success",
  D: "text-red-400",
  U: "text-blue-400",
};

const STATUS_LABEL: Record<GitStatusCode, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  U: "Untracked",
};

interface FileChangesListProps {
  title: string;
  files: GitFileStatus[];
  isStaged: boolean;
  expanded: boolean;
  onToggleExpanded: () => void;
  emptyLabel: string;
  onOpenDiff: (f: GitFileStatus) => void;
  onStage: (f: GitFileStatus) => void;
  onUnstage: (f: GitFileStatus) => void;
  onDiscard: (f: GitFileStatus) => void;
}

/** One collapsible section (Staged Changes / Changes) — memoized so that unrelated state
 *  elsewhere in the panel (commit-message keystrokes, branch dropdown, diff viewer open/close)
 *  doesn't force this file list to reconcile. */
export const FileChangesList = memo(function FileChangesList({
  title,
  files,
  isStaged,
  expanded,
  onToggleExpanded,
  emptyLabel,
  onOpenDiff,
  onStage,
  onUnstage,
  onDiscard,
}: FileChangesListProps) {
  return (
    <div>
      <button
        className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
        onClick={onToggleExpanded}
      >
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {title}
        <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{files.length}</Badge>
      </button>
      {expanded && files.map((f) => (
        <div
          key={`${isStaged ? "s" : "c"}:${f.path}`}
          className="group flex items-center gap-1 px-2 py-0.5 hover:bg-muted/40 rounded cursor-pointer"
          onClick={() => onOpenDiff(f)}
        >
          <span className={`text-[10px] font-bold w-4 shrink-0 ${STATUS_COLORS[f.status]}`} title={STATUS_LABEL[f.status]}>
            {f.status}
          </span>
          <span className="flex-1 text-xs text-foreground truncate">{f.path}</span>
          <div className="hidden group-hover:flex items-center gap-0.5">
            {!isStaged ? (
              <>
                <button
                  className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                  onClick={(e) => { e.stopPropagation(); onDiscard(f); }}
                  title="Discard changes"
                >
                  <Undo2 className="h-3 w-3 text-muted-foreground" />
                </button>
                <button
                  className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                  onClick={(e) => { e.stopPropagation(); onStage(f); }}
                  title="Stage file"
                >
                  <Plus className="h-3 w-3 text-muted-foreground" />
                </button>
              </>
            ) : (
              <button
                className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                onClick={(e) => { e.stopPropagation(); onUnstage(f); }}
                title="Unstage file"
              >
                <Minus className="h-3 w-3 text-muted-foreground" />
              </button>
            )}
            <button
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
              onClick={(e) => { e.stopPropagation(); onOpenDiff(f); }}
              title="View diff"
            >
              <FileDiff className="h-3 w-3 text-muted-foreground" />
            </button>
          </div>
        </div>
      ))}
      {expanded && files.length === 0 && (
        <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">{emptyLabel}</div>
      )}
    </div>
  );
});
