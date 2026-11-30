"use client";

// Source Control: git for the project, in the browser (isomorphic-git over IndexedDB, one repository
// per project). The panel sits where Files does; a file's changes open in the editor area, where
// there is room to read them.

import { useCallback, useEffect, useMemo, useState } from "react";
import { CloudDownload, FolderGit2, Loader2, Minus, MoreHorizontal, PanelLeftClose, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { buttonVariants } from "@/components/ui/button";
import {
  checkoutBranch,
  cloneRepo,
  commitStaged,
  createAndCheckoutBranch,
  discardChanges,
  getHeadContent,
  getLog,
  initRepo,
  pullFromRemote,
  pushToRemote,
  stagePath,
  unstagePath,
  type GitCommitInfo,
  type GitFileStatus,
} from "@/lib/git-service";
import { ensureGitStoreStarted, getGitState, refreshGitState, subscribeGitState } from "@/lib/git-store";
import { applyFileChanges, getWorkspace } from "@/lib/workspace-store";
import { bumpCounter, getGitHubCredentials, logActivity, saveGitHubCredentials } from "@/lib/account-store";
import { acknowledgeRelay, GitRelayNeedsChoice, PUBLIC_TEST_RELAY } from "@/lib/git-relay";
import { GitRelayDialog, type RelayQuestion } from "./sourceControl/GitRelayDialog";
import { requestOpenView } from "@/lib/studioNavigation";
import { HubButton, hubInputClass } from "./datahub/ui/hub";
import { MicroLabel } from "./builder/ui";
import { QuietIconButton } from "./explorer/ui";
import type { DiffState } from "./explorer/DiffPane";
import { BranchSelector } from "./sourceControl/BranchSelector";
import { BranchesListSection } from "./sourceControl/BranchesListSection";
import { CommitHistoryList } from "./sourceControl/CommitHistoryList";
import { CommitMessageBox } from "./sourceControl/CommitMessageBox";
import { FileChangesList } from "./sourceControl/FileChangesList";
import { RowIconButton } from "./sourceControl/Section";

const openGitSettings = () => requestOpenView({ view: "settings", tab: "git" });

export function SourceControlView({ onOpenDiff, onHidePanel, openDiffPath = null }: { onOpenDiff: (diff: DiffState) => void; onHidePanel?: () => void; openDiffPath?: string | null }) {
  const [gitState, setGitState] = useState(getGitState());
  const { hasRepo, statuses, branch: branchInfo } = gitState;
  const [commits, setCommits] = useState<GitCommitInfo[]>([]);
  const [expanded, setExpanded] = useState({ staged: true, changes: true, history: true, branches: false });
  const [busy, setBusy] = useState<string | null>(null);
  const [cloneUrl, setCloneUrl] = useState("");
  const [gitSettingsVersion, setGitSettingsVersion] = useState(0);
  const [discarding, setDiscarding] = useState<GitFileStatus | null>(null);
  // A clone, pull or push waiting for the person to agree to a git relay (lib/git-relay.ts), to run again once they do.
  const [relayQuestion, setRelayQuestion] = useState<{ question: RelayQuestion; label: string; operation: () => Promise<void> } | null>(null);

  const staged = useMemo(() => statuses.filter((s) => s.staged), [statuses]);
  const unstaged = useMemo(() => statuses.filter((s) => !s.staged || s.partiallyStaged), [statuses]);

  // Branches and statuses live in the shared git store (lib/git-store.ts), which the Files panel
  // reads too, so one refresh cycle serves both. The history is this panel's own.
  const refreshCommits = useCallback(async () => {
    try {
      setCommits(await getLog());
    } catch (error) {
      console.error("git log refresh failed:", error);
    }
  }, []);

  const refresh = useCallback(async () => {
    await refreshGitState();
    if (getGitState().hasRepo) await refreshCommits();
  }, [refreshCommits]);

  useEffect(() => {
    ensureGitStoreStarted();
    // Asked for again even if the store is running, so this panel hears it at least once now.
    void refreshGitState();
    return subscribeGitState((snapshot) => {
      setGitState(snapshot);
      if (snapshot.hasRepo) void refreshCommits();
    });
  }, [refreshCommits]);

  useEffect(() => {
    const onGitSettingsChanged = () => setGitSettingsVersion((version) => version + 1);
    window.addEventListener("studio:githubChanged", onGitSettingsChanged);
    return () => window.removeEventListener("studio:githubChanged", onGitSettingsChanged);
  }, []);

  const runOp = useCallback(
    async (label: string, operation: () => Promise<void>) => {
      setBusy(label);
      try {
        await operation();
        await refresh();
      } catch (error) {
        if (error instanceof GitRelayNeedsChoice) setRelayQuestion({ question: error.check, label, operation });
        else toast.error(`${label} failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const handleInit = useCallback(
    () =>
      runOp("Initialize repository", async () => {
        await initRepo();
        logActivity("Initialized git repository");
        toast.success("Repository initialized");
      }),
    [runOp],
  );

  const handleClone = useCallback(() => {
    const url = cloneUrl.trim();
    if (!url) {
      toast.error("Enter a repository URL");
      return;
    }
    void runOp("Clone", async () => {
      const files = await cloneRepo(url, (phase) => setBusy(`Clone: ${phase}`));
      applyFileChanges(files);
      logActivity(`Cloned ${url}`);
      toast.success(`Cloned ${Object.keys(files).length} file(s) into the workspace`);
    });
  }, [cloneUrl, runOp]);

  const handleStage = useCallback((file: GitFileStatus) => void runOp("Stage", () => stagePath(file.path)), [runOp]);
  const handleUnstage = useCallback((file: GitFileStatus) => void runOp("Unstage", () => unstagePath(file.path)), [runOp]);
  const handleStageAll = useCallback(
    () =>
      void runOp("Stage all", async () => {
        for (const file of unstaged) await stagePath(file.path);
      }),
    [runOp, unstaged],
  );
  const handleUnstageAll = useCallback(
    () =>
      void runOp("Unstage all", async () => {
        for (const file of staged) await unstagePath(file.path);
      }),
    [runOp, staged],
  );

  const handleCommit = useCallback(
    (message: string) =>
      void runOp("Commit", async () => {
        const oid = await commitStaged(message);
        bumpCounter("commits");
        logActivity(`Committed: ${message}`);
        toast.success(`Committed ${oid.slice(0, 7)}: "${message}"`);
      }),
    [runOp],
  );

  const openDiff = useCallback(
    async (file: GitFileStatus) => {
      const original = (await getHeadContent(file.path)) ?? "";
      const modified = file.status === "D" ? "" : (getWorkspace().files[file.path] ?? "");
      onOpenDiff({ path: file.path, status: file.status, original, modified });
    },
    [onOpenDiff],
  );

  const discard = useCallback(
    (file: GitFileStatus) =>
      void runOp("Discard changes", async () => {
        if (file.status === "U" || file.status === "A") {
          // Not at HEAD: discarding it deletes it.
          applyFileChanges({}, [file.path]);
        } else {
          const restored = await discardChanges(file.path);
          if (restored !== null) applyFileChanges({ [file.path]: restored });
        }
        toast.success(`Discarded changes in ${file.path}`);
      }),
    [runOp],
  );

  const handleCreateBranch = useCallback(
    (name: string) =>
      void runOp("Create branch", async () => {
        await createAndCheckoutBranch(name);
        logActivity(`Created branch ${name}`);
        toast.success(`Switched to new branch '${name}'`);
      }),
    [runOp],
  );

  const handleSwitchBranch = useCallback(
    (name: string) => {
      if (name.startsWith("origin/") || name === branchInfo.current) return;
      void runOp("Checkout", async () => {
        const files = await checkoutBranch(name);
        applyFileChanges(files);
        logActivity(`Checked out ${name}`);
        toast.success(`Switched to branch '${name}'`);
      });
    },
    [runOp, branchInfo],
  );

  const handlePush = useCallback(
    () =>
      void runOp("Push", async () => {
        const branch = await pushToRemote();
        logActivity(`Pushed ${branch} to origin`);
        toast.success(`Pushed '${branch}' to origin`);
      }),
    [runOp],
  );

  const handlePull = useCallback(
    () =>
      void runOp("Pull", async () => {
        const files = await pullFromRemote();
        applyFileChanges(files);
        logActivity("Pulled from origin");
        toast.success("Pulled latest changes from origin");
      }),
    [runOp],
  );

  // A synchronous localStorage read, redone only when Settings says the git settings changed.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the version is the signal to read again
  const creds = useMemo(() => getGitHubCredentials(), [gitSettingsVersion]);

  const toggle = (key: keyof typeof expanded) => setExpanded((current) => ({ ...current, [key]: !current[key] }));

  const header = (
    <div className="flex h-10 shrink-0 items-center gap-1 pl-3.5 pr-1.5">
      <MicroLabel>Source control</MicroLabel>
      {busy && (
        <span className="flex min-w-0 items-center gap-1 font-mono text-[10px] text-primary" aria-live="polite">
          <Loader2 aria-hidden className="h-3 w-3 shrink-0 animate-spin" />
          <span className="truncate">{busy}…</span>
        </span>
      )}
      <span className="flex-1" />
      {hasRepo && (
        <>
          <QuietIconButton label="Refresh" onClick={() => void refresh()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </QuietIconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" title="More" aria-label="More source control actions" className="grid h-7 w-7 place-items-center rounded-[7px] text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52 text-xs">
              <DropdownMenuItem onSelect={handleStageAll} disabled={unstaged.length === 0} className="text-xs">
                Stage all changes
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handleUnstageAll} disabled={staged.length === 0} className="text-xs">
                Unstage all
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={handlePull} disabled={!creds.remoteUrl} className="text-xs">
                Pull
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={handlePush} disabled={!creds.remoteUrl} className="text-xs">
                Push
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={openGitSettings} className="text-xs">
                Source control settings…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {onHidePanel && (
        <QuietIconButton label="Hide the side panel" onClick={onHidePanel}>
          <PanelLeftClose className="h-3.5 w-3.5" />
        </QuietIconButton>
      )}
    </div>
  );

  if (hasRepo === null) {
    return (
      <section aria-label="Source control" className="flex h-full min-h-0 flex-col">
        {header}
        <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading the repository…
        </div>
      </section>
    );
  }

  if (hasRepo === false) {
    return (
      <section aria-label="Source control" className="flex h-full min-h-0 flex-col">
        {header}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4 pt-6 text-center">
          <span className="mx-auto grid h-10 w-10 place-items-center rounded-[11px] bg-primary/10 text-primary">
            <FolderGit2 aria-hidden className="h-5 w-5" />
          </span>
          <p className="mt-3 font-display text-[14px] font-semibold text-foreground">Not a git repository yet</p>
          <p className="mx-auto mt-1 max-w-[30ch] text-[12px] leading-relaxed text-muted-foreground">Its history would be kept in this browser, for this project, and pushed where you choose.</p>
          <HubButton variant="gradient" className="mx-auto mt-4" busy={busy === "Initialize repository"} disabled={!!busy} onClick={() => void handleInit()}>
            Initialize repository
          </HubButton>
          <div className="my-5 flex items-center gap-2 text-[10.5px] uppercase tracking-[0.12em] text-muted-foreground/70">
            <span className="h-px flex-1 bg-border" /> or clone one <span className="h-px flex-1 bg-border" />
          </div>
          <div className="space-y-1.5 text-left">
            <input
              value={cloneUrl}
              onChange={(event) => setCloneUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleClone();
              }}
              placeholder="https://github.com/user/repo"
              aria-label="Repository URL"
              spellCheck={false}
              className={hubInputClass}
            />
            <HubButton variant="outline" className="w-full" disabled={!!busy || !cloneUrl.trim()} busy={!!busy && busy.startsWith("Clone")} onClick={handleClone}>
              {!busy?.startsWith("Clone") && <CloudDownload aria-hidden className="h-3.5 w-3.5" />}
              Clone into this project
            </HubButton>
            <p className="pt-1 text-[11px] leading-snug text-muted-foreground">
              Cloning replaces the project&apos;s files with the repository&apos;s. Private repositories need a token:{" "}
              <button type="button" onClick={openGitSettings} className="font-medium text-primary hover:underline">
                Settings › Source control
              </button>
              .
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Source control" className="flex h-full min-h-0 flex-col">
      {header}
      <div className="shrink-0 space-y-2.5 border-b border-border/60 px-3 pb-3">
        <BranchSelector
          branchInfo={branchInfo}
          busy={!!busy}
          hasRemoteUrl={!!creds.remoteUrl}
          onSwitchBranch={handleSwitchBranch}
          onCreateBranch={handleCreateBranch}
          onPush={handlePush}
          onPull={handlePull}
          onOpenSettings={openGitSettings}
        />
        <CommitMessageBox stagedCount={staged.length} busy={!!busy} onCommit={handleCommit} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        <FileChangesList
          title="Staged"
          files={staged}
          isStaged
          expanded={expanded.staged}
          onToggleExpanded={() => toggle("staged")}
          emptyLabel="Nothing staged yet"
          openPath={openDiffPath}
          onOpenDiff={(file) => void openDiff(file)}
          onStage={handleStage}
          onUnstage={handleUnstage}
          onDiscard={setDiscarding}
          sectionAction={
            staged.length > 0 ? (
              <RowIconButton label="Unstage all" onClick={handleUnstageAll}>
                <Minus className="h-3 w-3" />
              </RowIconButton>
            ) : undefined
          }
        />
        <FileChangesList
          title="Changes"
          files={unstaged}
          isStaged={false}
          expanded={expanded.changes}
          onToggleExpanded={() => toggle("changes")}
          emptyLabel="The working tree is clean"
          openPath={openDiffPath}
          onOpenDiff={(file) => void openDiff(file)}
          onStage={handleStage}
          onUnstage={handleUnstage}
          onDiscard={setDiscarding}
          sectionAction={
            unstaged.length > 0 ? (
              <RowIconButton label="Stage all" onClick={handleStageAll}>
                <Plus className="h-3 w-3" />
              </RowIconButton>
            ) : undefined
          }
        />
        <CommitHistoryList commits={commits} expanded={expanded.history} onToggleExpanded={() => toggle("history")} />
        <BranchesListSection branchInfo={branchInfo} expanded={expanded.branches} onToggleExpanded={() => toggle("branches")} onSwitchBranch={handleSwitchBranch} />
      </div>

      <GitRelayDialog
        question={relayQuestion?.question ?? null}
        onClose={() => setRelayQuestion(null)}
        onOpenSettings={() => {
          setRelayQuestion(null);
          openGitSettings();
        }}
        onUseRelay={(relay) => {
          const pending = relayQuestion;
          setRelayQuestion(null);
          acknowledgeRelay(relay);
          if (pending) void runOp(pending.label, pending.operation);
        }}
        onUsePublicTestRelay={() => {
          const pending = relayQuestion;
          setRelayQuestion(null);
          saveGitHubCredentials({ ...getGitHubCredentials(), corsProxy: PUBLIC_TEST_RELAY });
          acknowledgeRelay(PUBLIC_TEST_RELAY);
          if (pending) void runOp(pending.label, pending.operation);
        }}
      />

      <AlertDialog open={!!discarding} onOpenChange={(open) => !open && setDiscarding(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard the changes in {discarding?.path.split("/").pop()}?</AlertDialogTitle>
            <AlertDialogDescription>
              {discarding?.status === "U" || discarding?.status === "A"
                ? `${discarding.path} is not in the last commit, so discarding it deletes the file from the project.`
                : `${discarding?.path ?? "The file"} goes back to how it was in the last commit. The changes since are lost.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                if (discarding) discard(discarding);
                setDiscarding(null);
              }}
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
