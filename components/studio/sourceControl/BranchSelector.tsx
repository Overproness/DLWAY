import { memo, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Check, ChevronDown, GitBranch, GitMerge, Plus, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { GitBranchInfo } from "@/lib/git-service";
import { HubButton } from "../datahub/ui/hub";

interface BranchSelectorProps {
  branchInfo: GitBranchInfo;
  busy: boolean;
  hasRemoteUrl: boolean;
  onSwitchBranch: (name: string) => void;
  onCreateBranch: (name: string) => void;
  onPush: () => void;
  onPull: () => void;
  onOpenSettings: () => void;
}

/** The branch and the remote: switch or start a branch, pull, push. The new branch's name is kept
 *  here, so typing it renders only this. */
export const BranchSelector = memo(function BranchSelector({ branchInfo, busy, hasRemoteUrl, onSwitchBranch, onCreateBranch, onPush, onPull, onOpenSettings }: BranchSelectorProps) {
  const [newBranchName, setNewBranchName] = useState("");
  const [creating, setCreating] = useState(false);

  const createBranch = () => {
    const name = newBranchName.trim();
    if (!name) return;
    onCreateBranch(name);
    setNewBranchName("");
    setCreating(false);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={busy}
              aria-label={`Branch: ${branchInfo.current}`}
              className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[9px] border border-border bg-foreground/[0.03] px-2.5 text-left transition-colors hover:bg-foreground/[0.07] disabled:opacity-60"
            >
              <GitBranch aria-hidden className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground">{branchInfo.current}</span>
              <ChevronDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Switch to</DropdownMenuLabel>
            {branchInfo.local.map((branch) => (
              <DropdownMenuItem key={branch} onSelect={() => onSwitchBranch(branch)} className="gap-2 font-mono text-[11.5px]">
                <Check aria-hidden className={branch === branchInfo.current ? "h-3.5 w-3.5 text-primary" : "invisible h-3.5 w-3.5"} />
                {branch}
              </DropdownMenuItem>
            ))}
            {branchInfo.remote.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">On the remote</DropdownMenuLabel>
                {branchInfo.remote.map((branch) => (
                  <DropdownMenuItem key={branch} disabled className="gap-2 font-mono text-[11.5px]">
                    <GitMerge aria-hidden className="h-3.5 w-3.5 opacity-60" />
                    {branch}
                  </DropdownMenuItem>
                ))}
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setCreating(true)} className="gap-2 text-[12.5px]">
              <Plus aria-hidden className="h-3.5 w-3.5 text-muted-foreground" /> New branch…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <HubButton size="sm" variant="outline" onClick={onPull} disabled={busy || !hasRemoteUrl} title={hasRemoteUrl ? "Pull from the remote" : "Set a remote in Settings › Source control first"}>
          <ArrowDownToLine aria-hidden className="h-3 w-3" /> Pull
        </HubButton>
        <HubButton size="sm" variant="outline" onClick={onPush} disabled={busy || !hasRemoteUrl} title={hasRemoteUrl ? "Push to the remote" : "Set a remote in Settings › Source control first"}>
          <ArrowUpFromLine aria-hidden className="h-3 w-3" /> Push
        </HubButton>
      </div>

      {creating && (
        <div className="flex items-center gap-1">
          <input
            autoFocus
            value={newBranchName}
            onChange={(event) => setNewBranchName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") createBranch();
              if (event.key === "Escape") setCreating(false);
            }}
            placeholder="New branch name"
            aria-label="New branch name"
            spellCheck={false}
            className="h-8 min-w-0 flex-1 rounded-lg border border-primary/60 bg-background px-2.5 font-mono text-[11.5px] text-foreground outline-none ring-2 ring-primary/15"
          />
          <HubButton size="sm" variant="solid" onClick={createBranch} disabled={!newBranchName.trim()} aria-label="Create the branch">
            <Check aria-hidden className="h-3 w-3" />
          </HubButton>
          <HubButton size="sm" variant="outline" onClick={() => setCreating(false)} aria-label="Cancel">
            <X aria-hidden className="h-3 w-3" />
          </HubButton>
        </div>
      )}

      {!hasRemoteUrl && (
        <p className="text-[11px] leading-snug text-muted-foreground">
          Pull and push need a remote and a token:{" "}
          <button type="button" onClick={onOpenSettings} className="font-medium text-primary hover:underline">
            Settings › Source control
          </button>
          .
        </p>
      )}
    </div>
  );
});
