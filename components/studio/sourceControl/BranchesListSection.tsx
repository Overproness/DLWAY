import { memo } from "react";
import { Check, GitBranch, GitMerge } from "lucide-react";
import type { GitBranchInfo } from "@/lib/git-service";
import { cn } from "@/lib/utils";
import { Section } from "./Section";

interface BranchesListSectionProps {
  branchInfo: GitBranchInfo;
  expanded: boolean;
  onToggleExpanded: () => void;
  onSwitchBranch: (name: string) => void;
}

/** Every branch, local and on the remote; a local one is switched to with a click. */
export const BranchesListSection = memo(function BranchesListSection({ branchInfo, expanded, onToggleExpanded, onSwitchBranch }: BranchesListSectionProps) {
  const branches = [...branchInfo.local, ...branchInfo.remote];
  return (
    <Section title="Branches" count={branches.length} expanded={expanded} onToggle={onToggleExpanded}>
      <ul>
        {branches.map((branch) => {
          const remote = branch.startsWith("origin/");
          const current = branch === branchInfo.current;
          return (
            <li key={branch}>
              <button
                type="button"
                disabled={remote}
                onClick={() => onSwitchBranch(branch)}
                title={remote ? "A branch on the remote" : current ? "The branch you are on" : `Switch to ${branch}`}
                className={cn("flex h-[26px] w-full items-center gap-2 rounded-md pl-6 pr-2 text-left font-mono text-[11.5px] transition-colors", current ? "text-primary" : "text-foreground/80 hover:bg-foreground/[0.05] disabled:text-muted-foreground disabled:hover:bg-transparent")}
              >
                {remote ? <GitMerge aria-hidden className="h-3 w-3 shrink-0 opacity-60" /> : <GitBranch aria-hidden className="h-3 w-3 shrink-0" />}
                <span className="min-w-0 flex-1 truncate">{branch}</span>
                {current && <Check aria-hidden className="h-3 w-3 shrink-0" />}
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
});
