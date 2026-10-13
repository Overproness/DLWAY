import { memo } from "react";
import type { GitCommitInfo } from "@/lib/git-service";
import { timeAgo } from "@/lib/account-store";
import { Section } from "./Section";

interface CommitHistoryListProps {
  commits: GitCommitInfo[];
  expanded: boolean;
  onToggleExpanded: () => void;
}

/** The last commits on the branch, newest first, drawn as a line of dots. */
export const CommitHistoryList = memo(function CommitHistoryList({ commits, expanded, onToggleExpanded }: CommitHistoryListProps) {
  return (
    <Section title="History" count={commits.length} expanded={expanded} onToggle={onToggleExpanded}>
      {commits.length === 0 ? (
        <p className="py-1 pl-7 text-[11.5px] text-muted-foreground/80">No commits yet</p>
      ) : (
        <ol className="relative ml-[13px] border-l border-border/80 pl-3">
          {commits.map((commit, index) => (
            <li key={commit.oid} className="relative py-1.5">
              <span aria-hidden className={index === 0 ? "absolute -left-[17px] top-[11px] h-[9px] w-[9px] rounded-full border-2 border-background bg-primary" : "absolute -left-[16px] top-[12px] h-[7px] w-[7px] rounded-full border border-background bg-muted-foreground/50"} />
              <p className="truncate text-[12px] text-foreground/90" title={commit.message}>
                {commit.message.split("\n")[0]}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                <span>{commit.oid.slice(0, 7)}</span>
                <span aria-hidden>·</span>
                <span className="truncate">{commit.author}</span>
                <span aria-hidden>·</span>
                <span className="shrink-0">{timeAgo(commit.timestamp)}</span>
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
});
