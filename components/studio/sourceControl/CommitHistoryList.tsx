import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronRight, GitCommit } from "lucide-react";
import type { GitCommitInfo } from "@/lib/git-service";
import { timeAgo } from "@/lib/account-store";

interface CommitHistoryListProps {
  commits: GitCommitInfo[];
  expanded: boolean;
  onToggleExpanded: () => void;
}

export const CommitHistoryList = memo(function CommitHistoryList({ commits, expanded, onToggleExpanded }: CommitHistoryListProps) {
  return (
    <div>
      <button
        className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
        onClick={onToggleExpanded}
      >
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        COMMIT HISTORY
        <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{commits.length}</Badge>
      </button>
      {expanded && commits.length === 0 && (
        <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">No commits yet</div>
      )}
      {expanded && commits.map((c) => (
        <div key={c.oid} className="px-2 py-1.5 border-l-2 border-studio-border ml-2 mt-0.5 hover:border-primary">
          <div className="flex items-center gap-2">
            <GitCommit className="h-3 w-3 text-muted-foreground shrink-0" />
            <span className="text-xs text-foreground truncate flex-1" title={c.message}>{c.message.split("\n")[0]}</span>
          </div>
          <div className="flex items-center gap-2 mt-0.5 pl-5">
            <span className="text-[10px] text-muted-foreground font-mono">{c.oid.slice(0, 7)}</span>
            <span className="text-[10px] text-muted-foreground">{c.author}</span>
            <span className="text-[10px] text-muted-foreground ml-auto">{timeAgo(c.timestamp)}</span>
          </div>
        </div>
      ))}
    </div>
  );
});
