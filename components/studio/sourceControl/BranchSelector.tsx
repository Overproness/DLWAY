import { memo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GitBranch, ChevronDown, Plus, Check, GitMerge, X, Download, Upload } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type { GitBranchInfo } from "@/lib/git-service";

interface BranchSelectorProps {
  branchInfo: GitBranchInfo;
  busy: boolean;
  hasRemoteUrl: boolean;
  onSwitchBranch: (name: string) => void;
  onCreateBranch: (name: string) => void;
  onPush: () => void;
  onPull: () => void;
}

/** Top branch dropdown + push/pull + inline "new branch" input. The new-branch draft text is
 *  kept local (not lifted to the parent) so typing a branch name doesn't re-render the file
 *  lists/commit history below it. */
export const BranchSelector = memo(function BranchSelector({ branchInfo, busy, hasRemoteUrl, onSwitchBranch, onCreateBranch, onPush, onPull }: BranchSelectorProps) {
  const [newBranchName, setNewBranchName] = useState("");
  const [showNewBranch, setShowNewBranch] = useState(false);

  const createBranch = () => {
    if (!newBranchName.trim()) return;
    onCreateBranch(newBranchName.trim());
    setNewBranchName("");
    setShowNewBranch(false);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="mt-2 flex items-center gap-1.5 w-full text-xs text-foreground hover:bg-muted/50 px-2 py-1 rounded border border-studio-border">
            <GitBranch className="h-3.5 w-3.5 text-primary shrink-0" />
            <span className="flex-1 text-left truncate">{branchInfo.current}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56 text-xs">
          <div className="px-2 py-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Local Branches</div>
          {branchInfo.local.map((b) => (
            <DropdownMenuItem key={b} onClick={() => onSwitchBranch(b)}>
              {b === branchInfo.current && <Check className="h-3.5 w-3.5 mr-2 text-primary" />}
              <span className={b === branchInfo.current ? "pl-0" : "pl-5"}>{b}</span>
            </DropdownMenuItem>
          ))}
          {branchInfo.remote.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Remote</div>
              {branchInfo.remote.map((b) => (
                <DropdownMenuItem key={b} disabled>
                  <GitMerge className="h-3.5 w-3.5 mr-2 opacity-50" />
                  {b}
                </DropdownMenuItem>
              ))}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setShowNewBranch(true)}>
            <Plus className="h-3.5 w-3.5 mr-2" /> New Branch...
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {showNewBranch && (
        <div className="mt-2 flex gap-1">
          <Input
            className="h-7 text-xs flex-1"
            placeholder="Branch name..."
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") createBranch(); if (e.key === "Escape") setShowNewBranch(false); }}
            autoFocus
          />
          <Button size="icon" className="h-7 w-7" onClick={createBranch}><Check className="h-3.5 w-3.5" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setShowNewBranch(false)}><X className="h-3.5 w-3.5" /></Button>
        </div>
      )}

      <div className="mt-2 flex gap-1">
        <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={onPull} disabled={busy}>
          <Download className="h-3 w-3" /> Pull
        </Button>
        <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={onPush} disabled={busy}>
          <Upload className="h-3 w-3" /> Push
        </Button>
      </div>
      {!hasRemoteUrl && (
        <p className="mt-1.5 text-[10px] text-muted-foreground/60">
          Push/Pull need a remote URL + token — configure them in the Account view.
        </p>
      )}
    </>
  );
});
