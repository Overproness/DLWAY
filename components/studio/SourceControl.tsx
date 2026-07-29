import { useState, useEffect, useCallback, useMemo } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  GitBranch, RefreshCw, Upload, Download, MoreHorizontal,
  Loader2, FolderGit2, CloudDownload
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
  type GitFileStatus, type GitCommitInfo,
} from "@/lib/git-service";
import {
  getGitState, subscribeGitState, refreshGitState, ensureGitStoreStarted,
} from "@/lib/git-store";
import { getWorkspace, applyFileChanges } from "@/lib/workspace-store";
import { getGitHubCredentials, logActivity, bumpCounter } from "@/lib/account-store";
import { FileChangesList } from "./sourceControl/FileChangesList";
import { CommitHistoryList } from "./sourceControl/CommitHistoryList";
import { CommitMessageBox } from "./sourceControl/CommitMessageBox";
import { BranchSelector } from "./sourceControl/BranchSelector";
import { BranchesListSection } from "./sourceControl/BranchesListSection";
import { DiffViewerOverlay, type DiffState } from "./sourceControl/DiffViewerOverlay";

export function SourceControlView() {
  const { resolvedTheme } = useTheme();
  const monacoTheme = resolvedTheme === "dark" ? "vs-dark" : "light";

  const [gitState, setGitState] = useState(getGitState());
  const { hasRepo, statuses, branch: branchInfo } = gitState;
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [showBranches, setShowBranches] = useState(false);
  const [showLog, setShowLog] = useState(true);
  const [changesExpanded, setChangesExpanded] = useState(true);
  const [stagedExpanded, setStagedExpanded] = useState(true);
  const [busy, setBusy] = useState<string | null>(null); // current long-running op
  const [cloneUrl, setCloneUrl] = useState("");
  const [gitSettingsVersion, setGitSettingsVersion] = useState(0);

  const staged = useMemo(() => statuses.filter((s) => s.staged), [statuses]);
  const unstaged = useMemo(() => statuses.filter((s) => !s.staged || s.partiallyStaged), [statuses]);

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
  const handleInit = useCallback(() => runOp("Initialize repository", async () => {
    await initRepo();
    logActivity("Initialized git repository");
    toast.success("Repository initialized");
  }), [runOp]);

  const handleClone = useCallback(() => {
    if (!cloneUrl.trim()) { toast.error("Enter a repository URL"); return; }
    runOp("Clone", async () => {
      const files = await cloneRepo(cloneUrl.trim(), phase => setBusy(`Clone: ${phase}`));
      applyFileChanges(files);
      logActivity(`Cloned ${cloneUrl.trim()}`);
      toast.success(`Cloned ${Object.keys(files).length} file(s) into the workspace`);
    });
  }, [cloneUrl, runOp]);

  // ── Stage / unstage / commit ───────────────────────────────────────────────
  const handleStage = useCallback((f: GitFileStatus) => runOp("Stage", () => stagePath(f.path)), [runOp]);
  const handleUnstage = useCallback((f: GitFileStatus) => runOp("Unstage", () => unstagePath(f.path)), [runOp]);
  const handleStageAll = useCallback(() => runOp("Stage all", async () => {
    for (const f of unstaged) await stagePath(f.path);
  }), [runOp, unstaged]);
  const handleUnstageAll = useCallback(() => runOp("Unstage all", async () => {
    for (const f of staged) await unstagePath(f.path);
  }), [runOp, staged]);

  const handleCommit = useCallback((message: string) => {
    runOp("Commit", async () => {
      const oid = await commitStaged(message);
      bumpCounter("commits");
      logActivity(`Committed: ${message}`);
      toast.success(`Committed ${oid.slice(0, 7)}: "${message}"`);
    });
  }, [runOp]);

  // ── Diff / discard ─────────────────────────────────────────────────────────
  const openDiff = useCallback(async (f: GitFileStatus) => {
    const original = (await getHeadContent(f.path)) ?? "";
    const modified = f.status === "D" ? "" : (getWorkspace().files[f.path] ?? "");
    setDiff({ path: f.path, status: f.status, original, modified });
  }, []);

  const handleDiscard = useCallback((f: GitFileStatus) => runOp("Discard changes", async () => {
    if (f.status === "U" || f.status === "A") {
      // File doesn't exist at HEAD — discarding means deleting it
      applyFileChanges({}, [f.path]);
    } else {
      const restored = await discardChanges(f.path);
      if (restored !== null) applyFileChanges({ [f.path]: restored });
    }
    toast.success(`Discarded changes in ${f.path}`);
  }), [runOp]);

  // ── Branches ───────────────────────────────────────────────────────────────
  const handleCreateBranch = useCallback((name: string) => {
    runOp("Create branch", async () => {
      await createAndCheckoutBranch(name);
      logActivity(`Created branch ${name}`);
      toast.success(`Switched to new branch '${name}'`);
    });
  }, [runOp]);

  const handleSwitchBranch = useCallback((name: string) => {
    if (name.startsWith("origin/") || name === branchInfo.current) return;
    runOp("Checkout", async () => {
      const files = await checkoutBranch(name);
      applyFileChanges(files);
      logActivity(`Checked out ${name}`);
      toast.success(`Switched to branch '${name}'`);
    });
  }, [runOp, branchInfo]);

  // ── Push / pull ────────────────────────────────────────────────────────────
  const handlePush = useCallback(() => runOp("Push", async () => {
    const branch = await pushToRemote();
    logActivity(`Pushed ${branch} to origin`);
    toast.success(`Pushed '${branch}' to origin`);
  }), [runOp]);

  const handlePull = useCallback(() => runOp("Pull", async () => {
    const files = await pullFromRemote();
    applyFileChanges(files);
    logActivity("Pulled from origin");
    toast.success("Pulled latest changes from origin");
  }), [runOp]);

  // getGitHubCredentials does a synchronous localStorage read + JSON.parse —
  // memoized against gitSettingsVersion (bumped only by the
  // studio:githubChanged event) so it doesn't re-run on every keystroke in
  // the commit-message/branch-name inputs below.
  const creds = useMemo(() => getGitHubCredentials(), [gitSettingsVersion]);

  const closeDiff = useCallback(() => setDiff(null), []);
  const toggleStagedExpanded = useCallback(() => setStagedExpanded((p) => !p), []);
  const toggleChangesExpanded = useCallback(() => setChangesExpanded((p) => !p), []);
  const toggleShowLog = useCallback(() => setShowLog((p) => !p), []);
  const toggleShowBranches = useCallback(() => setShowBranches((p) => !p), []);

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
    <div className="h-full flex flex-col bg-studio-sidebar overflow-hidden relative">
      {/* This panel is styled like a narrow VS Code-style SCM sidebar, but (unlike VS Code) it's
          mounted as the entire "git" tab with nothing docked beside it — capping its width keeps
          buttons/inputs at a sane size instead of stretching edge-to-edge on a wide viewport,
          matching the max-w pattern AccountPanel.tsx/SettingsPanel.tsx already use. The diff
          viewer below intentionally ignores this cap and covers the full tab via absolute inset-0. */}
      <div className="flex h-full min-w-0 max-w-md flex-col border-r border-studio-border">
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

        <BranchSelector
          branchInfo={branchInfo}
          busy={!!busy}
          hasRemoteUrl={!!creds.remoteUrl}
          onSwitchBranch={handleSwitchBranch}
          onCreateBranch={handleCreateBranch}
          onPush={handlePush}
          onPull={handlePull}
        />
      </div>

      <ScrollArea className="flex-1">
        <div className="p-2 space-y-1">
          <CommitMessageBox stagedCount={staged.length} busy={!!busy} onCommit={handleCommit} />

          <FileChangesList
            title="STAGED CHANGES"
            files={staged}
            isStaged
            expanded={stagedExpanded}
            onToggleExpanded={toggleStagedExpanded}
            emptyLabel="No staged changes"
            onOpenDiff={openDiff}
            onStage={handleStage}
            onUnstage={handleUnstage}
            onDiscard={handleDiscard}
          />

          <FileChangesList
            title="CHANGES"
            files={unstaged}
            isStaged={false}
            expanded={changesExpanded}
            onToggleExpanded={toggleChangesExpanded}
            emptyLabel="Working tree clean"
            onOpenDiff={openDiff}
            onStage={handleStage}
            onUnstage={handleUnstage}
            onDiscard={handleDiscard}
          />

          <CommitHistoryList commits={commits} expanded={showLog} onToggleExpanded={toggleShowLog} />

          <BranchesListSection
            branchInfo={branchInfo}
            expanded={showBranches}
            onToggleExpanded={toggleShowBranches}
            onSwitchBranch={handleSwitchBranch}
          />
        </div>
      </ScrollArea>
      </div>

      {diff && <DiffViewerOverlay diff={diff} monacoTheme={monacoTheme} onClose={closeDiff} />}
    </div>
  );
}
