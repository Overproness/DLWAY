import { useState, useEffect, useCallback } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  GitBranch, GitCommit, ChevronDown, ChevronRight, Plus, Minus,
  RefreshCw, Upload, Download, MoreHorizontal, X, Check, GitMerge,
  FileDiff, Undo2, Loader2, FolderGit2, CloudDownload
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/hooks/use-theme";
import {
  initRepo, cloneRepo, stagePath, unstagePath,
  commitStaged, getLog, createAndCheckoutBranch, checkoutBranch,
  discardChanges, getHeadContent, pushToRemote, pullFromRemote,
  type GitFileStatus, type GitCommitInfo, type GitStatusCode,
} from "@/lib/git-service";
import {
  getGitState, subscribeGitState, refreshGitState, ensureGitStoreStarted,
} from "@/lib/git-store";
import { getWorkspace, applyFileChanges } from "@/lib/workspace-store";
import { getGitHubCredentials, logActivity, bumpCounter, timeAgo } from "@/lib/account-store";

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

interface DiffState {
  path: string;
  status: GitStatusCode;
  original: string;
  modified: string;
}

export function SourceControlView() {
  const { resolvedTheme } = useTheme();
  const monacoTheme = resolvedTheme === "dark" ? "vs-dark" : "light";

  const [gitState, setGitState] = useState(getGitState());
  const { hasRepo, statuses, branch: branchInfo } = gitState;
  const [commitMessage, setCommitMessage] = useState("");
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [showBranches, setShowBranches] = useState(false);
  const [showLog, setShowLog] = useState(true);
  const [newBranchName, setNewBranchName] = useState("");
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [changesExpanded, setChangesExpanded] = useState(true);
  const [stagedExpanded, setStagedExpanded] = useState(true);
  const [busy, setBusy] = useState<string | null>(null); // current long-running op
  const [cloneUrl, setCloneUrl] = useState("");
  const [, setGitSettingsVersion] = useState(0);

  const staged = statuses.filter(s => s.staged);
  const unstaged = statuses.filter(s => !s.staged || s.partiallyStaged);

  // ── Refresh ────────────────────────────────────────────────────────────────
  // Branch/status data lives in the shared git store (lib/git-store.ts) so
  // StatusBar can read the same data without a second, independent poller
  // running getStatuses() (which re-syncs the whole workspace into the repo
  // on every call) against the same repo. Commit history isn't shared, so it
  // stays local, refreshed alongside every store update.
  const refreshCommits = useCallback(async () => {
    try {
      setCommits(await getLog());
    } catch (e) {
      console.error("git log refresh failed:", e);
    }
  }, []);

  // Manual "refresh everything now" — used by the Refresh button and after
  // every user-initiated git operation (stage/commit/checkout/push/pull),
  // where we want immediate feedback rather than the store's debounced tick.
  const refresh = useCallback(async () => {
    await refreshGitState();
    if (getGitState().hasRepo) await refreshCommits();
  }, [refreshCommits]);

  useEffect(() => {
    ensureGitStoreStarted();
    // Re-request a publish even if another consumer already started the store,
    // so this component's subscription callback (below) always gets fired at
    // least once with fresh data instead of waiting for the next debounced tick.
    void refreshGitState();
    const unsub = subscribeGitState((snap) => {
      setGitState(snap);
      if (snap.hasRepo) void refreshCommits();
    });
    return unsub;
  }, [refreshCommits]);

  useEffect(() => {
    const onGitSettingsChanged = () => setGitSettingsVersion((v) => v + 1);
    window.addEventListener("studio:githubChanged", onGitSettingsChanged);
    return () =>
      window.removeEventListener("studio:githubChanged", onGitSettingsChanged);
  }, []);

  const runOp = useCallback(async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast.error(`${label} failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }, [refresh]);

  // ── Repo lifecycle ─────────────────────────────────────────────────────────
  const handleInit = () => runOp("Initialize repository", async () => {
    await initRepo();
    logActivity("Initialized git repository");
    toast.success("Repository initialized");
  });

  const handleClone = () => {
    if (!cloneUrl.trim()) { toast.error("Enter a repository URL"); return; }
    runOp("Clone", async () => {
      const files = await cloneRepo(cloneUrl.trim(), phase => setBusy(`Clone: ${phase}`));
      applyFileChanges(files);
      logActivity(`Cloned ${cloneUrl.trim()}`);
      toast.success(`Cloned ${Object.keys(files).length} file(s) into the workspace`);
    });
  };

  // ── Stage / unstage / commit ───────────────────────────────────────────────
  const handleStage = (f: GitFileStatus) => runOp("Stage", () => stagePath(f.path));
  const handleUnstage = (f: GitFileStatus) => runOp("Unstage", () => unstagePath(f.path));
  const handleStageAll = () => runOp("Stage all", async () => {
    for (const f of unstaged) await stagePath(f.path);
  });
  const handleUnstageAll = () => runOp("Unstage all", async () => {
    for (const f of staged) await unstagePath(f.path);
  });

  const handleCommit = () => {
    if (!commitMessage.trim()) { toast.error("Please enter a commit message"); return; }
    if (staged.length === 0) { toast.error("No staged changes to commit"); return; }
    runOp("Commit", async () => {
      const oid = await commitStaged(commitMessage.trim());
      bumpCounter("commits");
      logActivity(`Committed: ${commitMessage.trim()}`);
      toast.success(`Committed ${oid.slice(0, 7)}: "${commitMessage.trim()}"`);
      setCommitMessage("");
    });
  };

  // ── Diff / discard ─────────────────────────────────────────────────────────
  const openDiff = async (f: GitFileStatus) => {
    const original = (await getHeadContent(f.path)) ?? "";
    const modified = f.status === "D" ? "" : (getWorkspace().files[f.path] ?? "");
    setDiff({ path: f.path, status: f.status, original, modified });
  };

  const handleDiscard = (f: GitFileStatus) => runOp("Discard changes", async () => {
    if (f.status === "U" || f.status === "A") {
      // File doesn't exist at HEAD — discarding means deleting it
      applyFileChanges({}, [f.path]);
    } else {
      const restored = await discardChanges(f.path);
      if (restored !== null) applyFileChanges({ [f.path]: restored });
    }
    toast.success(`Discarded changes in ${f.path}`);
  });

  // ── Branches ───────────────────────────────────────────────────────────────
  const handleCreateBranch = () => {
    if (!newBranchName.trim()) return;
    const name = newBranchName.trim();
    runOp("Create branch", async () => {
      await createAndCheckoutBranch(name);
      logActivity(`Created branch ${name}`);
      toast.success(`Switched to new branch '${name}'`);
      setNewBranchName("");
      setShowNewBranch(false);
    });
  };

  const handleSwitchBranch = (name: string) => {
    if (name.startsWith("origin/") || name === branchInfo.current) return;
    runOp("Checkout", async () => {
      const files = await checkoutBranch(name);
      applyFileChanges(files);
      logActivity(`Checked out ${name}`);
      toast.success(`Switched to branch '${name}'`);
    });
  };

  // ── Push / pull ────────────────────────────────────────────────────────────
  const handlePush = () => runOp("Push", async () => {
    const branch = await pushToRemote();
    logActivity(`Pushed ${branch} to origin`);
    toast.success(`Pushed '${branch}' to origin`);
  });

  const handlePull = () => runOp("Pull", async () => {
    const files = await pullFromRemote();
    applyFileChanges(files);
    logActivity("Pulled from origin");
    toast.success("Pulled latest changes from origin");
  });

  const creds = getGitHubCredentials();

  // ── File row ───────────────────────────────────────────────────────────────
  const renderFile = (f: GitFileStatus, isStaged: boolean) => (
    <div
      key={`${isStaged ? "s" : "c"}:${f.path}`}
      className="group flex items-center gap-1 px-2 py-0.5 hover:bg-muted/40 rounded cursor-pointer"
      onClick={() => openDiff(f)}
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
              onClick={(e) => { e.stopPropagation(); handleDiscard(f); }}
              title="Discard changes"
            >
              <Undo2 className="h-3 w-3 text-muted-foreground" />
            </button>
            <button
              className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
              onClick={(e) => { e.stopPropagation(); handleStage(f); }}
              title="Stage file"
            >
              <Plus className="h-3 w-3 text-muted-foreground" />
            </button>
          </>
        ) : (
          <button
            className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            onClick={(e) => { e.stopPropagation(); handleUnstage(f); }}
            title="Unstage file"
          >
            <Minus className="h-3 w-3 text-muted-foreground" />
          </button>
        )}
        <button
          className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
          onClick={(e) => { e.stopPropagation(); openDiff(f); }}
          title="View diff"
        >
          <FileDiff className="h-3 w-3 text-muted-foreground" />
        </button>
      </div>
    </div>
  );

  // ── No-repo welcome ────────────────────────────────────────────────────────
  if (hasRepo === false) {
    return (
      <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border overflow-hidden">
        <div className="px-3 py-2 border-b border-studio-border shrink-0">
          <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">Source Control</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-4 gap-4 text-center">
          <FolderGit2 className="h-10 w-10 text-muted-foreground/40" />
          <p className="text-xs text-muted-foreground max-w-[220px]">
            This workspace is not a git repository yet. All git data is stored locally in your browser.
          </p>
          <Button size="sm" className="h-8 text-xs gap-1.5 w-48" onClick={handleInit} disabled={!!busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitBranch className="h-3.5 w-3.5" />}
            Initialize Repository
          </Button>
          <div className="w-48 space-y-1.5">
            <Input
              className="h-8 text-xs"
              placeholder="https://github.com/user/repo"
              value={cloneUrl}
              onChange={e => setCloneUrl(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") handleClone(); }}
            />
            <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5 w-full" onClick={handleClone} disabled={!!busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudDownload className="h-3.5 w-3.5" />}
              Clone Repository
            </Button>
            {busy && <p className="text-[10px] text-muted-foreground truncate">{busy}…</p>}
            <p className="text-[10px] text-muted-foreground/60">
              Private repos need a token — add it in the Account view.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border overflow-hidden relative">
      {/* Header */}
      <div className="px-3 py-2 border-b border-studio-border shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">Source Control</span>
          <div className="flex items-center gap-1">
            {busy && <Loader2 className="h-3 w-3 animate-spin text-primary" />}
            <button onClick={refresh} className="h-6 w-6 flex items-center justify-center hover:bg-muted rounded" title="Refresh">
              <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="h-6 w-6 flex items-center justify-center hover:bg-muted rounded" title="More options">
                  <MoreHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="text-xs">
                <DropdownMenuItem onClick={handlePush}>
                  <Upload className="h-3.5 w-3.5 mr-2" /> Push
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handlePull}>
                  <Download className="h-3.5 w-3.5 mr-2" /> Pull
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleStageAll}>Stage All Changes</DropdownMenuItem>
                <DropdownMenuItem onClick={handleUnstageAll}>Unstage All</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Branch selector */}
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
            {branchInfo.local.map(b => (
              <DropdownMenuItem key={b} onClick={() => handleSwitchBranch(b)}>
                {b === branchInfo.current && <Check className="h-3.5 w-3.5 mr-2 text-primary" />}
                <span className={b === branchInfo.current ? "pl-0" : "pl-5"}>{b}</span>
              </DropdownMenuItem>
            ))}
            {branchInfo.remote.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <div className="px-2 py-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Remote</div>
                {branchInfo.remote.map(b => (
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
              onChange={e => setNewBranchName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") handleCreateBranch(); if (e.key === "Escape") setShowNewBranch(false); }}
              autoFocus
            />
            <Button size="icon" className="h-7 w-7" onClick={handleCreateBranch}><Check className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setShowNewBranch(false)}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}

        {/* Push/Pull buttons */}
        <div className="mt-2 flex gap-1">
          <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={handlePull} disabled={!!busy}>
            <Download className="h-3 w-3" /> Pull
          </Button>
          <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={handlePush} disabled={!!busy}>
            <Upload className="h-3 w-3" /> Push
          </Button>
        </div>
        {!creds.remoteUrl && (
          <p className="mt-1.5 text-[10px] text-muted-foreground/60">
            Push/Pull need a remote URL + token — configure them in the Account view.
          </p>
        )}
      </div>

      <ScrollArea className="flex-1">
        <div className="p-2 space-y-1">
          {/* Commit message */}
          <div className="space-y-1">
            <textarea
              className="w-full h-16 bg-studio-bg border border-studio-border rounded text-xs p-2 text-foreground resize-none outline-none focus:border-primary placeholder:text-muted-foreground"
              placeholder="Message (Ctrl+Enter to commit)"
              value={commitMessage}
              onChange={e => setCommitMessage(e.target.value)}
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") handleCommit(); }}
            />
            <Button
              className="w-full h-7 text-xs gap-1.5"
              onClick={handleCommit}
              disabled={staged.length === 0 || !commitMessage.trim() || !!busy}
            >
              <GitCommit className="h-3.5 w-3.5" />
              Commit ({staged.length} file{staged.length !== 1 ? "s" : ""})
            </Button>
          </div>

          {/* Staged Changes */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
              onClick={() => setStagedExpanded(p => !p)}
            >
              {stagedExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              STAGED CHANGES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{staged.length}</Badge>
            </button>
            {stagedExpanded && staged.map(f => renderFile(f, true))}
            {stagedExpanded && staged.length === 0 && (
              <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">No staged changes</div>
            )}
          </div>

          {/* Changes */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
              onClick={() => setChangesExpanded(p => !p)}
            >
              {changesExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              CHANGES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{unstaged.length}</Badge>
            </button>
            {changesExpanded && unstaged.map(f => renderFile(f, false))}
            {changesExpanded && unstaged.length === 0 && (
              <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">Working tree clean</div>
            )}
          </div>

          {/* Commit history */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
              onClick={() => setShowLog(p => !p)}
            >
              {showLog ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              COMMIT HISTORY
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{commits.length}</Badge>
            </button>
            {showLog && commits.length === 0 && (
              <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">No commits yet</div>
            )}
            {showLog && commits.map(c => (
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

          {/* Branches list */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
              onClick={() => setShowBranches(p => !p)}
            >
              {showBranches ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              BRANCHES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{branchInfo.local.length + branchInfo.remote.length}</Badge>
            </button>
            {showBranches && [...branchInfo.local, ...branchInfo.remote].map(b => {
              const isRemote = b.startsWith("origin/");
              return (
                <button
                  key={b}
                  className={`flex items-center gap-2 w-full text-left px-2 py-1 text-xs rounded hover:bg-muted/50 ${b === branchInfo.current ? "text-primary" : "text-muted-foreground"}`}
                  onClick={() => !isRemote && handleSwitchBranch(b)}
                >
                  {isRemote
                    ? <GitMerge className="h-3 w-3 shrink-0 opacity-50" />
                    : <GitBranch className="h-3 w-3 shrink-0" />
                  }
                  <span className="truncate">{b}</span>
                  {b === branchInfo.current && <Check className="h-3 w-3 ml-auto shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      </ScrollArea>

      {/* Diff Viewer */}
      {diff && (
        <div className="absolute inset-0 z-50 bg-studio-bg flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-studio-border bg-studio-panel shrink-0">
            <div className="flex items-center gap-2">
              <span className={`text-xs font-bold ${STATUS_COLORS[diff.status]}`}>{diff.status}</span>
              <span className="text-xs text-foreground font-medium">{diff.path}</span>
              <span className="text-[10px] text-muted-foreground">HEAD ↔ working tree</span>
            </div>
            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setDiff(null)}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex-1 overflow-hidden">
            <DiffEditor
              height="100%"
              original={diff.original}
              modified={diff.modified}
              language={
                diff.path.endsWith(".py") ? "python"
                : diff.path.endsWith(".json") ? "json"
                : diff.path.endsWith(".ts") || diff.path.endsWith(".tsx") ? "typescript"
                : diff.path.endsWith(".js") || diff.path.endsWith(".jsx") ? "javascript"
                : diff.path.endsWith(".md") ? "markdown"
                : diff.path.endsWith(".css") ? "css"
                : "plaintext"
              }
              theme={monacoTheme}
              options={{
                readOnly: true,
                fontSize: 12,
                minimap: { enabled: false },
                renderSideBySide: true,
                automaticLayout: true,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
