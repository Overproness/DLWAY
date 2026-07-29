import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { ChevronDown, ChevronRight, GitBranch, GitMerge, Check } from "lucide-react";
import type { GitBranchInfo } from "@/lib/git-service";

interface BranchesListSectionProps {
  branchInfo: GitBranchInfo;
  expanded: boolean;
  onToggleExpanded: () => void;
  onSwitchBranch: (name: string) => void;
}

export const BranchesListSection = memo(function BranchesListSection({ branchInfo, expanded, onToggleExpanded, onSwitchBranch }: BranchesListSectionProps) {
  return (
    <div>
      <button
        className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
        onClick={onToggleExpanded}
      >
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        BRANCHES
        <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{branchInfo.local.length + branchInfo.remote.length}</Badge>
      </button>
      {expanded && [...branchInfo.local, ...branchInfo.remote].map((b) => {
        const isRemote = b.startsWith("origin/");
        return (
          <button
            key={b}
            className={`flex items-center gap-2 w-full text-left px-2 py-1 text-xs rounded hover:bg-muted/50 ${b === branchInfo.current ? "text-primary" : "text-muted-foreground"}`}
            onClick={() => !isRemote && onSwitchBranch(b)}
          >
            {isRemote
              ? <GitMerge className="h-3 w-3 shrink-0 opacity-50" />
              : <GitBranch className="h-3 w-3 shrink-0" />}
            <span className="truncate">{b}</span>
            {b === branchInfo.current && <Check className="h-3 w-3 ml-auto shrink-0" />}
          </button>
        );
      })}
    </div>
  );
});
