"use client";

// The Explorer — the Studio's code workbench.
//
//   header   the project and where it is kept · the dataset a run gets as hubData · the runtime the
//            open file runs on · Run
//   left     Files, Search or Source Control (the Explorer's tools in the Studio's rail pick which)
//   middle   the editor, split in two when asked, or a file's changes since the last commit
//   bottom   the dock: one line about the run, and Terminal · Output · Metrics · Problems ·
//            Resources · Packages
//   right    Copilot, while it is open
//
// This view owns the project's files (the Monaco buffers, the folder handle) and the Studio's only
// code runner; other views reach both through lib/workspace-store.ts and lib/studio/runConsole.ts.
// The panels it is drawn with live in ./explorer/.

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type SetStateAction } from "react";
import { packRows } from "@/lib/ml/packedRows";
import dynamic from "next/dynamic";
import type { BeforeMount, OnMount } from "@monaco-editor/react";
import { Loader2, PanelLeftOpen } from "lucide-react";
import { toast } from "sonner";
import { track } from "@/lib/analytics/track";
import { usePythonRuntime } from "@/hooks/use-python-runtime";
import { useTFJS, type DiskHandles } from "@/hooks/use-tfjs";
import { useJSSandbox } from "@/hooks/use-js-sandbox";
import { useGPUAdapter } from "@/hooks/use-gpu-adapter";
import { useTheme } from "@/hooks/use-theme";
import { estimateFromCode, type ModelEstimate } from "@/components/studio/builder/resourceEstimator";
import type { EditorSettings } from "@/components/studio/StudioShell";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import type { DataHubCell, DataRegistry, DataSource } from "@/lib/dataHub/types";
import { assertWholeReadable, openCursorForSource } from "@/lib/dataHub/cursor";
import { readCursorFully } from "@/lib/ml/preprocessing/datasetLoader";
import { useJobStore } from "@/lib/jobs/jobStore";
import { CopilotPanel } from "@/components/studio/CopilotPanel";
import {
  getMonacoInstance,
  publishDiskHandles,
  publishModelArtifact,
  publishSavedModels,
  publishWorkspace,
  savedModelsWatched,
  setMonacoInstance,
  takePendingEditorRequests,
} from "@/lib/workspace-store";
import { keepTrainedModel, modelSources, recordClassicalTraining, recordFolderModel } from "@/lib/ml/modelSaving";
import { isValidModelArtifactFile } from "@/lib/ml/modelArtifact";
import { recordClassicalRun, recordNeuralRunEvaluations } from "@/lib/ml/runEvaluation";
import { browserCheckpointDir, browserCheckpointsEnabled } from "@/lib/ml/browserCheckpoints";
import { editorRunContext } from "@/lib/ml/runContext";
import { listSavedModels, readModelArtifact } from "@/lib/ml/modelRegistry";
import { scoreFolderModel } from "@/lib/ml/scoreFolderModel";
import {
  STOP_RUN_EVENT,
  beginRun,
  getRunConsole,
  publishRunConsole,
  readEpochLines,
  reportRunMetrics,
  reportRunInfo,
  subscribeRunConsole,
  type EpochLogState,
  type RunDataset,
  type RunEpoch,
  type RunExtras,
} from "@/lib/studio/runConsole";
import { PROJECT_REQUEST_EVENT, takeProjectRequest } from "@/lib/studio/projectRequests";
import { PROJECT_FOLDER_MISSING_EVENT } from "@/lib/studio/folderWatch";
import { NO_FOLDER_SUPPORT_EXPLANATION, canSaveToFolder } from "@/lib/studio/folderSupport";
import { readFileForEditor, skippedLabel, skippedNotice, type SkippedFile } from "@/lib/studio/folderScan";
import { listFolder, planFolderSync, stampOf, treeFromListing, type DiskListing } from "@/lib/studio/folderSync";
import { filesFromDataTransfer, filesFromInput, placeIncoming, type IncomingFile } from "@/lib/studio/importFiles";
import { useExplorerAppearance } from "@/lib/studio/explorerAppearance";
import { resolveExplorerTheme } from "@/lib/studio/explorerThemes";
import { requestOpenView } from "@/lib/studioNavigation";
import {
  type SavedSession,
  createProjectId,
  ensureProject,
  getActiveProjectId,
  getAsset,
  importProjectManifest,
  loadSavedProjects,
  saveProject,
  saveRecentProject,
  setActiveAsset,
  setActiveProjectId,
  setProjectFolderMissing,
  upsertProject,
} from "@/lib/project-store";
import { confirmLeaveProject } from "@/lib/pipelines/runtime/projectSwitchGuard";
import { deleteDiskHandle, getDiskHandle, putDiskHandle, type PermissionedDirectoryHandle } from "@/lib/idb/diskHandles";
import type { LoadResult } from "@/lib/projectFolder/records";
import { openFolderRecords, saveFolderRecords, scheduleFolderRecords } from "@/lib/projectFolder/web";
import { onProjectWrite } from "@/lib/projectFolder/watch";
import { bumpCounter, logActivity } from "@/lib/account-store";
import { applyExtensionEffects } from "@/lib/extension-engine";
import { ensureGitStoreStarted, getGitState, subscribeGitState } from "@/lib/git-store";
import type { GitStatusCode } from "@/lib/git-service";
import { DatasetMenu } from "./builder/DatasetMenu";
import { readStored, writeStored } from "./builder/ui";
import { RemoteRuntimeDialog } from "./runtime/RemoteRuntimeDialog";
import {
  addPathToTree,
  baseName,
  buildModifiedFileSet,
  cleanTypedPath,
  extensionOf,
  extractNotebookCode,
  extractPipInstallPackages,
  findItem,
  folderPaths,
  setTreeNote,
  flattenFileTree,
  guessLanguage,
  insertIntoFolder,
  monacoLanguage,
  packageJsonDependencies,
  parentPath,
  removePathFromTree,
  renamePathInTree,
  runnerFor,
  sortTreeItems,
  type FileContentsMap,
  type FileItem,
} from "./explorer/files";
import { INITIAL_FILE_TREE, TEMPLATES, defaultFileContents, type TemplateKey } from "./explorer/templates";
import { hubDataSnippet, snippetLanguage } from "./explorer/snippets";
import { bundleForWorker, needsTFJS } from "./explorer/bundle";
import { PROMPT_LINE } from "./explorer/termLines";
import { setCursorPosition, type PaneId } from "./explorer/editorStatus";
import { defineExplorerThemes, quietMonacoCancellations } from "./explorer/monacoThemes";
import { NotebookPane } from "./notebook/NotebookPane";
import type { NotebookHandle } from "@/lib/notebook/NotebookView";
import { ExplorerThemeRoot } from "./explorer/ExplorerLook";
import { dockStatus, outputLines, type LastRun, type OutputEntry, type RunnerId } from "./explorer/run";
import type { SearchMatch } from "./explorer/search";
import { ExplorerHeader, runtimeSummary, type RuntimeInfo } from "./explorer/ExplorerHeader";
import { FilesPanel, type CreateRequest, type StorageState } from "./explorer/FilesPanel";
import { SearchPanel } from "./explorer/SearchPanel";
import { EditorPane, type TabActions } from "./explorer/EditorPane";
import { NothingOpen, OpenProject } from "./explorer/EditorPlaceholders";
import { DiffPane, type DiffState } from "./explorer/DiffPane";
import { DEFAULT_DOCK, Dock, isDockState, type DockState, type DockTab } from "./explorer/Dock";
import { MetricsPane, OutputPane, PackagesPane, ProblemsPane, TerminalPane, type InstallOffer, type NpmPackage, type PipPackage, type Problem } from "./explorer/DockPanes";
import { ResourcesPane } from "./explorer/ResourcesPane";

export type { FileItem } from "./explorer/files";
export { TEMPLATES } from "./explorer/templates";

// Lazy: it pulls in isomorphic-git, which only Source Control needs.
const SourceControlView = dynamic(() => import("@/components/studio/SourceControl").then((m) => m.SourceControlView), {
  ssr: false,
  loading: () => (
    <div className="flex h-full flex-1 items-center justify-center">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  ),
});

// ─── Datasets for a run ─────────────────────────────────────────────────────

/** The rows a run is given as hubData. A paged (cursor) source is read in full, in yielding chunks
 *  (datasetLoader.ts) — a run trains on the whole file, not a preview. Read when a run starts, not
 *  when the dataset is chosen: a large one costs nothing until it is used. */
async function datasetRows(source: DataSource): Promise<{ headers: string[]; records: Record<string, DataHubCell>[] }> {
  if (source.access === "inline") return { headers: source.headers, records: source.records };
  assertWholeReadable(source, "a script's hubData");
  const cursor = await openCursorForSource(source);
  const rows = await readCursorFully(cursor);
  const records = rows.map((row) => {
    const record: Record<string, DataHubCell> = {};
    cursor.headers.forEach((header, index) => {
      record[header] = row[index];
    });
    return record;
  });
  return { headers: cursor.headers, records };
}

// ─── Session persistence (survives a reload for projects kept in the browser) ──

const SESSION_KEY = "studio:lastSession";
const SESSION_MAX_BYTES = 4 * 1024 * 1024;

function persistSession(session: SavedSession) {
  try {
    const activeId = getActiveProjectId();
    const id = session.id || activeId || createProjectId(session.projectName);
    const saved: SavedSession = { ...session, id, updatedAt: Date.now() };
    const json = JSON.stringify(saved);
    if (json.length > SESSION_MAX_BYTES) return; // too large for localStorage
    localStorage.setItem(SESSION_KEY, json);
    upsertProject(saved);
    setActiveProjectId(id);
  } catch {
    /* quota exceeded — skip */
  }
}

interface StoredSession {
  session: SavedSession | null;
  /** The open project's folder was deleted while the page was closed: it stays closed. */
  folderMissing: boolean;
  /** A last-session copy from before projects had ids, to be saved into the project list. */
  migrate: boolean;
}

/**
 * The project to reopen when the editor mounts: the one that was open when the page last unloaded.
 * Closing a project or deleting it clears the active id, and that has to survive a reload. Falling
 * back to "the most recent saved project" or to the last-session copy reopened a project the person
 * had put away — and, with it, every module that is locked while no project is open.
 *
 * Only reads; what follows from it (the active id, the migration) is done after the first render.
 */
function readStoredSession(): StoredSession {
  try {
    const projects = loadSavedProjects();
    const activeId = getActiveProjectId();
    const activeProject = activeId ? projects.find((project) => project.id === activeId) : undefined;
    if (activeProject?.fileContents && Object.keys(activeProject.fileContents).length > 0) {
      if (activeProject.folderMissing) return { session: null, folderMissing: true, migrate: false };
      return { session: activeProject, folderMissing: false, migrate: false };
    }
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return { session: null, folderMissing: false, migrate: false };
    const stored = JSON.parse(raw) as SavedSession;
    if (!stored.fileContents || Object.keys(stored.fileContents).length === 0) return { session: null, folderMissing: false, migrate: false };
    // A last-session copy that has an id and isn't the open project was closed or deleted; only a
    // copy from before projects had ids is still waiting to be migrated into the project list.
    if (stored.id && stored.id !== activeId) return { session: null, folderMissing: false, migrate: false };
    return {
      session: { ...stored, id: stored.id || createProjectId(stored.projectName), updatedAt: stored.updatedAt || Date.now() },
      folderMissing: false,
      migrate: true,
    };
  } catch {
    return { session: null, folderMissing: false, migrate: false };
  }
}

const EMPTY_BOILERPLATE_CONTENTS: Record<string, string> = {
  "index.js": `// Start coding here\nconsole.log('Hello, World!');\n`,
  "package.json": `{\n  "name": "my-project",\n  "version": "1.0.0"\n}\n`,
};
const EMPTY_BOILERPLATE_TREE: FileItem[] = [
  { name: "index.js", type: "file", language: "javascript" },
  { name: "package.json", type: "file", language: "json" },
];

const DOCK_KEY = "dlway:explorer:dock";
const SIDE_KEY = "dlway:explorer:side";
const NO_EPOCHS: RunEpoch[] = [];
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";

/** The File System Access API throws these when its handle no longer reaches a real, permitted
 *  folder: deleted, moved, renamed, unmounted, or the grant revoked. Anything else (a transient I/O
 *  failure, quota) does not mean the connection is gone. */
function isDirectoryGoneError(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "NotFoundError" || error.name === "NotAllowedError" || error.name === "InvalidStateError");
}

interface EditorProps {
  /** One of the Explorer's views is on screen: its keyboard shortcuts apply. */
  active?: boolean;
  showSearch?: boolean;
  /** Source Control fills the side panel instead of Files, as Search does. */
  showSourceControl?: boolean;
  showCopilot?: boolean;
  generatedCode?: { code: string; filename: string } | null;
  editorRefCallback?: (ref: Parameters<OnMount>[0] | null) => void;
  editorSettings?: EditorSettings;
  dataRegistry?: DataRegistry;
  onDataRegistryChange?: React.Dispatch<React.SetStateAction<DataRegistry>>;
  onOpenProjectsView?: () => void;
}

const EMPTY_REGISTRY: DataRegistry = { sources: [], activeId: null };

export function CodeEditorView({
  active = true,
  showSearch = false,
  showSourceControl = false,
  showCopilot = false,
  generatedCode,
  editorRefCallback,
  editorSettings,
  dataRegistry = EMPTY_REGISTRY,
  onDataRegistryChange,
  onOpenProjectsView,
}: EditorProps) {
  const { resolvedTheme } = useTheme();
  const appearance = useExplorerAppearance();

  // ── Project ─────────────────────────────────────────────────────────────────
  const [stored] = useState(readStoredSession);
  const restored = stored.session;
  const [projectOpened, setProjectOpened] = useState(!!restored);
  const [projectName, setProjectName] = useState(restored?.projectName ?? "my-project");
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(restored?.id ?? null);
  const enqueueGcJob = useJobStore((s) => s.enqueue);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The folder the project is written to (File System Access API); null keeps it in the browser.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the DOM lib here lacks the handle's full type
  const rootDirHandleRef = useRef<any>(null);
  const [hasDiskAccess, setHasDiskAccess] = useState(false);
  // The size and time of each file of the folder when it was last read, so a later listing can tell what changed on disk. `handle` is
  // the folder they belong to: a folder attached without being read (reconnecting, keeping a project in a folder) has none yet.
  const diskStampsRef = useRef<{ handle: unknown; stamps: Map<string, string> }>({ handle: null, stamps: new Map() });
  const [diskFolder, setDiskFolder] = useState<string | null>(null);
  /** A folder picked for this project earlier, which this session may not write to until allowed. */
  const [pendingHandle, setPendingHandle] = useState<FileSystemDirectoryHandle | null>(null);
  // A stale or revoked handle fails every later write the same way; the loss is said once.
  const diskAccessLostWarnedRef = useRef(false);

  // What the reading of the stored session implies, done once the editor is on screen.
  useEffect(() => {
    if (stored.folderMissing) setActiveProjectId(null);
    else if (stored.session?.id) {
      if (stored.migrate) persistSession(stored.session);
      else setActiveProjectId(stored.session.id);
    }
  }, [stored]);

  // ── Dataset (what a run is given as hubData) ────────────────────────────────
  // The project's active dataset, as in the Model Builder; "no dataset" is this view's own choice
  // for the project it was made in.
  const [unboundIn, setUnboundIn] = useState<string | null>(null);
  const unbound = unboundIn !== null && unboundIn === currentProjectId;
  const activeSource = unbound ? null : (dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null);
  const datasetCache = useRef<{ key: string; rows: { headers: string[]; records: Record<string, DataHubCell>[] } } | null>(null);

  const chooseDataset = useCallback(
    (id: string | null) => {
      if (id === null) {
        setUnboundIn(getActiveProjectId());
        return;
      }
      setUnboundIn(null);
      onDataRegistryChange?.((prev) => ({ ...prev, activeId: id }));
      // The registry is rebuilt from the project on every project change; a choice made only in the
      // registry would not outlive the next save.
      if (getAsset(id)) setActiveAsset("datasetId", id);
    },
    [onDataRegistryChange],
  );

  // ── Files ───────────────────────────────────────────────────────────────────
  const [fileTree, setFileTree] = useState<FileItem[]>(restored?.fileTree ?? INITIAL_FILE_TREE);
  const [expandedFolders, setExpandedFolders] = useState<string[]>(restored?.expandedFolders ?? ["src"]);
  const [activeFile, setActiveFile] = useState(restored?.activeFile ?? "src/train.js");
  const [openTabs, setOpenTabs] = useState<string[]>(restored?.openTabs ?? ["src/train.js", "src/model.js", "package.json"]);

  const initialContents = restored?.fileContents ?? defaultFileContents;
  const [fileContents, setFileContentsState] = useState<FileContentsMap>(initialContents);
  const [originalContents, setOriginalContentsState] = useState<FileContentsMap>(initialContents);
  const fileContentsRef = useRef<FileContentsMap>(initialContents);
  const originalContentsRef = useRef<FileContentsMap>(initialContents);
  // Files of the open project that were left out of the text map because they are binary or too large (lib/studio/folderScan.ts). They are in
  // the tree, never in the contents, shown read-only, and Save cannot reach them.
  const skippedFilesRef = useRef<Map<string, SkippedFile>>(new Map());
  // The same map as state, because rendering may not read a ref. Set only by showProject, so every project that is opened starts with the right one.
  const [skippedFiles, setSkippedFiles] = useState<Map<string, SkippedFile>>(() => new Map());
  const fileContentsSyncTimerRef = useRef<number | null>(null);
  const [modifiedFiles, setModifiedFiles] = useState<Set<string>>(() => buildModifiedFileSet(initialContents, initialContents));

  const setFileContents = useCallback((value: SetStateAction<FileContentsMap>) => {
    const next = typeof value === "function" ? (value as (prev: FileContentsMap) => FileContentsMap)(fileContentsRef.current) : value;
    fileContentsRef.current = next;
    setFileContentsState(next);
    setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
  }, []);

  const setOriginalContents = useCallback((value: SetStateAction<FileContentsMap>) => {
    const next = typeof value === "function" ? (value as (prev: FileContentsMap) => FileContentsMap)(originalContentsRef.current) : value;
    originalContentsRef.current = next;
    setOriginalContentsState(next);
    setModifiedFiles(buildModifiedFileSet(fileContentsRef.current, next));
  }, []);

  // ── Editor ──────────────────────────────────────────────────────────────────
  const [splitMode, setSplitMode] = useState(false);
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [focusedPane, setFocusedPane] = useState<PaneId>("primary");
  const [savedFlash, setSavedFlash] = useState(false);
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [createRequest, setCreateRequest] = useState<CreateRequest | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const primaryEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const splitEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const markerListenerRef = useRef<{ dispose: () => void } | null>(null);

  // ── Layout ──────────────────────────────────────────────────────────────────
  const [sideOpen, setSideOpen] = useState(() => readStored(SIDE_KEY, true, isBoolean));
  const [dock, setDock] = useState<DockState>(() => readStored(DOCK_KEY, DEFAULT_DOCK, isDockState));
  const [gitVisited, setGitVisited] = useState(showSourceControl);
  if (showSourceControl && !gitVisited) setGitVisited(true);
  const sidePanel: "files" | "search" | "git" = showSearch ? "search" : showSourceControl ? "git" : "files";
  // Opening a tool from the Studio's rail shows the side panel even if it was hidden.
  const sideShown = sideOpen || sidePanel !== "files";
  useEffect(() => writeStored(DOCK_KEY, dock), [dock]);
  useEffect(() => writeStored(SIDE_KEY, sideOpen), [sideOpen]);

  // ── Terminal ────────────────────────────────────────────────────────────────
  const [terminalLines, setTerminalLines] = useState<string[]>([PROMPT_LINE]);
  const [terminalInput, setTerminalInput] = useState("");
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistoryIndex, setTermHistoryIndex] = useState(-1);
  const [isRunning, setIsRunning] = useState(false);
  const termInputRef = useRef<HTMLInputElement>(null);

  // Python REPL
  const [replMode, setReplMode] = useState(false);
  const [replPendingBlock, setReplPendingBlock] = useState<string[]>([]);
  const [replContinuation, setReplContinuation] = useState(false);
  const [replHistory, setReplHistory] = useState<string[]>([]);
  const [replHistoryIndex, setReplHistoryIndex] = useState<number>(-1);

  // Packages
  const [installedNpmPackages, setInstalledNpmPackages] = useState<NpmPackage[]>([]);
  const [npmInstalling, setNpmInstalling] = useState(false);
  const [pipPackages, setPipPackages] = useState<PipPackage[]>([]);

  // The last run: its record, and its output (figures included).
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [outputEntries, setOutputEntries] = useState<OutputEntry[]>([]);
  const runCounter = useRef(0);
  // The epochs the run has printed, read as each line arrives (a long log is read once, not per line).
  const [logEpochs, setLogEpochs] = useState<RunEpoch[]>(NO_EPOCHS);
  const epochLog = useRef<EpochLogState>({ pending: null });

  // ── Runtimes ────────────────────────────────────────────────────────────────
  const {
    status: pyodideStatus,
    runCode: pyodideRunCode,
    installPackages: pyodideInstallPackages,
    checkSyntax: pyodideCheckSyntax,
    stop: stopPyodide,
    runtimeKind: pythonRuntimeKind,
    runtimeLabel: pythonRuntimeLabel,
    notebookRuntime,
  } = usePythonRuntime();
  // A .ipynb opens as cells; these are the ones the person asked to see as JSON.
  const [notebookSources, setNotebookSources] = useState<ReadonlySet<string>>(() => new Set());
  const primaryNotebookRef = useRef<NotebookHandle | null>(null);
  const splitNotebookRef = useRef<NotebookHandle | null>(null);
  // Read by the syntax check that is registered once at mount, whose closure would see a stale value.
  const pyodideStatusRef = useRef(pyodideStatus);
  useEffect(() => {
    pyodideStatusRef.current = pyodideStatus;
  }, [pyodideStatus]);
  const { status: tfjsStatus, runCode: tfjsRunCode, resourceStats, stop: stopTFJS } = useTFJS();
  const { runCode: jsSandboxRunCode, stop: stopJSSandbox } = useJSSandbox();
  // Which runner started the run in flight, so Stop knows what to end.
  const activeRunnerRef = useRef<"tfjs" | "pyodide" | "js" | null>(null);
  // The same, for rendering: Run turns into Stop while a runner has a run.
  const [activeRunner, setActiveRunner] = useState<"tfjs" | "pyodide" | "js" | null>(null);
  const setRunner = useCallback((runner: "tfjs" | "pyodide" | "js" | null) => {
    activeRunnerRef.current = runner;
    setActiveRunner(runner);
  }, []);
  const gpu = useGPUAdapter();
  const { check: checkGPUAdapter } = gpu;
  useEffect(() => {
    if (resourceStats?.backend === "webgpu") void checkGPUAdapter();
  }, [resourceStats?.backend, checkGPUAdapter]);
  const [runtimeDialogOpen, setRuntimeDialogOpen] = useState(false);

  // ── Git (letters in the tree, the branch in the footer) ─────────────────────
  useEffect(() => ensureGitStoreStarted(), []);
  const git = useSyncExternalStore(subscribeGitState, getGitState, getGitState);
  const gitStatuses = useMemo(() => new Map<string, GitStatusCode>(git.hasRepo ? git.statuses.map((status) => [status.path, status.status]) : []), [git]);

  // ── Derived ─────────────────────────────────────────────────────────────────
  const languageOf = useCallback((path: string) => monacoLanguage(path), []);
  const fileCount = useMemo(() => flattenFileTree(fileTree).length, [fileTree]);
  const lines = useMemo(() => outputLines(outputEntries), [outputEntries]);
  // Which runtime Run would use for the open file: JavaScript that reaches TF.js goes to its worker.
  const activeUsesTF = useMemo(() => (activeFile ? needsTFJS(fileContents[activeFile] ?? "", activeFile, fileContents) : false), [activeFile, fileContents]);
  const figures = useMemo(() => outputEntries.filter((entry) => entry.kind === "figure").length, [outputEntries]);

  // Epochs: reported as data by the script (dlway.reportMetrics) when it does, read from what it
  // prints otherwise. Only this run's — the runner's console may hold an earlier one.
  const consoleEpochs = useSyncExternalStore(subscribeRunConsole, () => getRunConsole().epochs, () => NO_EPOCHS);
  const consoleStartedAt = useSyncExternalStore(subscribeRunConsole, () => getRunConsole().startedAt, () => null);
  const epochs = useMemo<RunEpoch[]>(() => {
    if (!lastRun) return NO_EPOCHS;
    const reported = lastRun.runner !== "js" && consoleStartedAt !== null && consoleStartedAt >= lastRun.startedAt ? consoleEpochs : NO_EPOCHS;
    return reported.length > 0 ? reported : logEpochs;
  }, [lastRun, consoleEpochs, consoleStartedAt, logEpochs]);

  // ── Buffers ─────────────────────────────────────────────────────────────────
  const syncEditorBuffers = useCallback((): FileContentsMap => {
    if (fileContentsSyncTimerRef.current) {
      clearTimeout(fileContentsSyncTimerRef.current);
      fileContentsSyncTimerRef.current = null;
    }
    let next = fileContentsRef.current;
    const primaryValue = primaryEditorRef.current?.getValue?.();
    if (activeFile && typeof primaryValue === "string" && next[activeFile] !== primaryValue) next = { ...next, [activeFile]: primaryValue };
    const splitValue = splitEditorRef.current?.getValue?.();
    if (splitMode && splitFile && typeof splitValue === "string" && next[splitFile] !== splitValue) next = { ...next, [splitFile]: splitValue };
    fileContentsRef.current = next;
    setFileContentsState(next);
    setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
    return next;
  }, [activeFile, splitFile, splitMode]);

  const scheduleEditorStateSync = useCallback(() => {
    if (fileContentsSyncTimerRef.current) clearTimeout(fileContentsSyncTimerRef.current);
    fileContentsSyncTimerRef.current = window.setTimeout(() => {
      const next = { ...fileContentsRef.current };
      fileContentsRef.current = next;
      setFileContentsState(next);
      setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
      fileContentsSyncTimerRef.current = null;
    }, 500);
  }, []);

  // Typing reaches the buffer map at once (refs) and React state after a short pause: a render per
  // keystroke would redraw the whole Explorer.
  const updateEditorBuffer = useCallback(
    (fileName: string, value: string) => {
      if (skippedFilesRef.current.has(fileName)) return; // a file the editor never loaded is not edited
      fileContentsRef.current = { ...fileContentsRef.current, [fileName]: value };
      const isNowModified = value !== originalContentsRef.current[fileName];
      setModifiedFiles((prev) => {
        if (prev.has(fileName) === isNowModified) return prev;
        const next = new Set(prev);
        if (isNowModified) next.add(fileName);
        else next.delete(fileName);
        return next;
      });
      scheduleEditorStateSync();
    },
    [scheduleEditorStateSync],
  );

  // ── Model Builder's generated code ──────────────────────────────────────────
  // The Builder publishes the code it generates; it becomes (or replaces) a file here.
  const applyGeneratedCode = useEffectEvent((generated: { code: string; filename: string }) => {
    const { filename, code } = generated;
    setFileContents((prev) => ({ ...prev, [filename]: code }));
    setFileTree((prev) => addPathToTree(prev, filename));
    // Checked against the tabs as they are when this applies: a restored session may already have it open.
    setOpenTabs((prev) => (prev.includes(filename) ? prev : [...prev, filename]));
    setActiveFile(filename);
    setProjectOpened(true);
  });
  useEffect(() => {
    // Another view's output arriving as a prop, merged into this view's files once per publication:
    // there is no event to do it in, and the buffers' refs cannot be written during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (generatedCode) applyGeneratedCode(generatedCode);
  }, [generatedCode]);

  // ── TF.js model size, estimated from the open file's code ───────────────────
  const codeEstimate = useMemo<ModelEstimate | null>(() => {
    const code = fileContents[activeFile] || "";
    const hasTF = code.includes("@tensorflow/tfjs") || code.includes("require('@tensorflow") || code.includes('require("@tensorflow');
    if (!hasTF) return null;
    const estimate = estimateFromCode(code);
    return estimate.totalParams > 0 ? estimate : null;
  }, [fileContents, activeFile]);

  // ── Disk I/O (File System Access API) ───────────────────────────────────────
  // On first finding the folder gone, drops the stale handle (so later writes fail fast) and says
  // so once. The project stays open with what is in memory; only saving to disk stops.
  const handleDiskAccessLost = useCallback((error: unknown): boolean => {
    if (!isDirectoryGoneError(error) || !rootDirHandleRef.current) return false;
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    if (!diskAccessLostWarnedRef.current) {
      diskAccessLostWarnedRef.current = true;
      toast.error("Lost access to this project's folder", {
        description: "It may have been moved, deleted, or unmounted outside the browser. Your work is still here in the editor, but changes won't be saved to disk until you reopen the folder.",
        duration: 10000,
      });
    }
    return true;
  }, []);

  const attachFolder = useCallback((handle: FileSystemDirectoryHandle) => {
    rootDirHandleRef.current = handle;
    setHasDiskAccess(true);
    setDiskFolder(handle.name);
    setPendingHandle(null);
    diskAccessLostWarnedRef.current = false;
  }, []);

  const detachFolder = useCallback(() => {
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    setDiskFolder(null);
    setPendingHandle(null);
  }, []);

  const getParentDirHandle = async (path: string, create = true) => {
    const root = rootDirHandleRef.current;
    if (!root) return null;
    const parts = path.split("/");
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i], { create });
    return dir;
  };

  const writeFileToDisk = useCallback(
    async (path: string, content: string): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        const dir = await getParentDirHandle(path, true);
        const fileHandle = await dir.getFileHandle(path.split("/").pop()!, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      } catch (error) {
        if (!handleDiskAccessLost(error)) console.error(`Failed to write ${path} to disk:`, error);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  const deleteFromDisk = useCallback(
    async (path: string, recursive = false): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        const dir = await getParentDirHandle(path);
        if (!dir) return false;
        await dir.removeEntry(path.split("/").pop()!, { recursive });
        return true;
      } catch (error) {
        handleDiskAccessLost(error);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  const createFolderOnDisk = useCallback(
    async (path: string): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        let dir = rootDirHandleRef.current;
        for (const part of path.split("/")) dir = await dir.getDirectoryHandle(part, { create: true });
        return true;
      } catch (error) {
        handleDiskAccessLost(error);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  /** Writes a file as it is (an image, a dataset), not as text. */
  const writeBlobToDisk = useCallback(
    async (path: string, blob: Blob): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        const dir = await getParentDirHandle(path, true);
        const fileHandle = await dir.getFileHandle(path.split("/").pop()!, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return true;
      } catch (error) {
        if (!handleDiskAccessLost(error)) console.error(`Failed to write ${path} to disk:`, error);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  // The project's models/ and checkpoints/ folders for a run. Null with no folder open: a run must not
  // quietly fall back to browser storage for checkpoints; the disk is their only place.
  const getOrCreateModelDirs = useCallback(async (): Promise<DiskHandles | null> => {
    if (!rootDirHandleRef.current) return null;
    try {
      const modelsDirHandle = await rootDirHandleRef.current.getDirectoryHandle("models", { create: true });
      const checkpointsDirHandle = await rootDirHandleRef.current.getDirectoryHandle("checkpoints", { create: true });
      return { modelsDirHandle, checkpointsDirHandle };
    } catch (error) {
      if (!handleDiskAccessLost(error)) console.error("Failed to resolve models/checkpoints directories:", error);
      return null;
    }
  }, [handleDiskAccessLost]);

  // ── The project's records in its folder (lib/projectFolder) ─────────────────
  // What the folder was last seen to say: its datasets, steps, models, runs and dashboards.
  const sayRecords = useCallback((result: LoadResult, folder: string) => {
    if (result.status === "loaded") {
      toast.success(`Loaded the project kept in "${folder}": its data, steps, models and dashboards.`);
      if (result.notice) toast.warning(result.notice, { duration: 15000 });
      if (result.missingFiles) toast.warning(`${result.missingFiles} dataset file${result.missingFiles === 1 ? " is" : "s are"} not in "${folder}", so that data cannot be read.`, { duration: 15000 });
    } else if (result.status === "local-changes") {
      toast.warning(`"${folder}" was changed elsewhere, and so was this project here.`, { id: "folder-records", description: "Open the folder again to load its version. Until then nothing there is overwritten.", duration: 15000 });
    }
  }, []);

  /** On reconnect: what was changed in the folder elsewhere (DLWAY Desktop, say), unless this copy changed too. */
  const takeFolderChanges = useCallback(
    async (handle: FileSystemDirectoryHandle, projectId: string) => {
      try {
        sayRecords(await openFolderRecords(handle, { keepLocalChanges: true, only: projectId }), handle.name);
      } catch (error) {
        toast.error(`Couldn't read the project kept in "${handle.name}"`, { description: error instanceof Error ? error.message : String(error) });
      }
    },
    [sayRecords],
  );

  /** Writes the records into the folder a moment from now. */
  const queueFolderRecords = useCallback((folder: FileSystemDirectoryHandle, projectId: string) => {
    scheduleFolderRecords(
      folder,
      projectId,
      (result) => {
        if (result.status === "changed-elsewhere") toast.warning(`"${folder.name}" was changed elsewhere`, { id: "folder-records", description: "Open the folder again to load its changes. Nothing there was overwritten.", duration: 15000 });
      },
      (error) => toast.error(`Couldn't save the project's records to "${folder.name}"`, { id: "folder-records", description: error instanceof Error ? error.message : String(error) }),
    );
  }, []);

  // A preparation step or a dataset version is written without the project record changing, so every write counts.
  useEffect(
    () =>
      onProjectWrite(() => {
        const folder = rootDirHandleRef.current;
        const projectId = getActiveProjectId();
        if (folder && projectId) queueFolderRecords(folder, projectId);
      }),
    [queueFolderRecords],
  );

  // ── Reconnect to a folder picked in an earlier session ──────────────────────
  // A handle kept in IndexedDB (lib/idb/diskHandles.ts) outlives a reload, but the browser usually
  // wants a click before it lets the page write again. Still allowed → reconnect at once; else the
  // project says it is not connected and offers Reconnect (a click, so the prompt may show).
  // Reconnecting does NOT re-read the folder's files: the restored copy may hold edits made since. Only the
  // project's records are taken, and only when this copy of them has not changed.
  useEffect(() => {
    if (!currentProjectId || rootDirHandleRef.current) return;
    if (typeof window === "undefined" || !("showDirectoryPicker" in window)) return;
    let cancelled = false;
    void (async () => {
      const handle = await getDiskHandle(currentProjectId).catch(() => null);
      if (cancelled || !handle) return;
      try {
        const permission = await (handle as PermissionedDirectoryHandle).queryPermission?.({ mode: "readwrite" });
        if (permission === "granted") {
          if (cancelled) return;
          await takeFolderChanges(handle, currentProjectId);
          if (cancelled) return;
          attachFolder(handle);
          toast.success(`Reconnected to "${handle.name}", changes will save to disk again.`);
          return;
        }
      } catch {
        // A stale handle can throw here; the person is still offered to reconnect.
      }
      if (!cancelled) setPendingHandle(handle);
    })();
    return () => {
      cancelled = true;
    };
  }, [currentProjectId, attachFolder, takeFolderChanges]);

  const reconnectFolder = useCallback(async () => {
    const handle = pendingHandle;
    if (!handle) return;
    try {
      const granted = await (handle as PermissionedDirectoryHandle).requestPermission?.({ mode: "readwrite" });
      if (granted === "granted") {
        if (currentProjectId) await takeFolderChanges(handle, currentProjectId);
        attachFolder(handle);
        toast.success(`Reconnected to "${handle.name}", changes will save to disk again.`);
      } else {
        toast.info("Permission not granted, this project will stay browser-only for now.");
      }
    } catch (error) {
      toast.error("Couldn't reconnect to this project's folder", { description: error instanceof Error ? error.message : String(error) });
    }
  }, [pendingHandle, attachFolder, currentProjectId, takeFolderChanges]);

  // ── Keeping up with the folder on disk ──────────────────────────────────────
  // Files another program adds, changes or deletes in the project's folder show up here. See lib/studio/folderSync.ts.
  const fileTreeRef = useRef(fileTree);
  useEffect(() => {
    fileTreeRef.current = fileTree;
  }, [fileTree]);
  const syncingRef = useRef(false);

  const syncFromDisk = useCallback(
    async (manual = false) => {
      const root = rootDirHandleRef.current;
      if (!root || syncingRef.current) return;
      syncingRef.current = true;
      try {
        let listing: DiskListing;
        try {
          listing = await listFolder(root);
        } catch (error) {
          handleDiskAccessLost(error);
          if (manual) toast.error("Couldn't read the project's folder", { description: error instanceof Error ? error.message : String(error) });
          return;
        }
        if (rootDirHandleRef.current !== root) return;
        const known = diskStampsRef.current;
        const contents = fileContentsRef.current;
        const originals = originalContentsRef.current;
        const skipped = skippedFilesRef.current;
        const fresh = new Map(listing.files.map((f) => [f.path, f.stamp]));
        // A folder attached without being read: what the editor holds may be newer than the disk (edits made while it was not
        // connected), so this first look only adds files the editor has never seen, and remembers the rest as they are.
        const baseline = known.handle !== root;
        const plan = planFolderSync({ listing, stamps: baseline ? fresh : known.stamps, contents, originals, skipped: new Set(skipped.keys()), folders: folderPaths(fileTreeRef.current) });
        const unseen = listing.files.filter((f) => !(f.path in contents) && !skipped.has(f.path)).map((f) => f.path);
        const read = baseline ? unseen : plan.read;
        const removed = baseline ? [] : plan.removed;
        diskStampsRef.current = { handle: root, stamps: fresh };
        if (read.length === 0 && removed.length === 0 && !plan.foldersChanged) {
          if (manual) toast.success("The files are up to date with the folder");
          return;
        }

        const nextContents = { ...contents };
        const nextOriginals = { ...originals };
        const nextSkipped = new Map(skipped);
        const byPath = new Map(listing.files.map((f) => [f.path, f.file]));
        let added = 0;
        let changed = 0;
        const conflicts: string[] = [];
        for (const path of read) {
          const file = byPath.get(path);
          if (!file) continue;
          const isNew = !(path in contents) && !skipped.has(path);
          const editing = path in contents && contents[path] !== originals[path];
          const result = await readFileForEditor(file);
          if (result.kind === "skipped") {
            if (editing) {
              conflicts.push(path);
              continue;
            }
            delete nextContents[path];
            delete nextOriginals[path];
            nextSkipped.set(path, result.skipped);
          } else if (editing) {
            // Never replace unsaved work: saving will write the editor's version over the one on disk.
            if (result.text !== contents[path]) conflicts.push(path);
            continue;
          } else {
            if (!isNew && nextContents[path] === result.text) continue;
            nextContents[path] = result.text;
            nextOriginals[path] = result.text;
            nextSkipped.delete(path);
          }
          if (isNew) added++;
          else changed++;
        }
        for (const path of removed) {
          delete nextContents[path];
          delete nextOriginals[path];
          nextSkipped.delete(path);
        }
        if (rootDirHandleRef.current !== root) return;

        // The tree is the folder's, plus files that exist only in the editor with unsaved changes.
        const notes = new Map([...nextSkipped].map(([path, info]) => [path, skippedLabel(info)]));
        let tree = treeFromListing(listing, notes);
        for (const path of Object.keys(nextContents)) if (!fresh.has(path)) tree = addPathToTree(tree, path);
        skippedFilesRef.current = nextSkipped;
        setSkippedFiles(nextSkipped);
        setFileTree(tree);
        // Originals first, so the contents that follow are compared with them.
        setOriginalContents(nextOriginals);
        setFileContents(nextContents);
        if (removed.length) {
          const gone = new Set(removed);
          setOpenTabs((prev) => prev.filter((tab) => !gone.has(tab)));
          setActiveFile((prev) => (gone.has(prev) ? (Object.keys(nextContents)[0] ?? "") : prev));
          setSplitFile((prev) => (prev && gone.has(prev) ? null : prev));
        }
        const parts = [added && `${added} new`, changed && `${changed} changed`, removed.length && `${removed.length} removed`].filter(Boolean);
        if (parts.length && (manual || added + removed.length > 0)) toast.info(`Updated from the folder: ${parts.join(", ")}`);
        else if (manual) toast.success("The files are up to date with the folder");
        if (conflicts.length) {
          toast.warning(`${conflicts.length === 1 ? conflicts[0] : `${conflicts.length} files`} changed on disk while you have unsaved changes here`, {
            description: "Your version is kept. Saving writes it over the one on disk.",
            duration: 10000,
          });
        }
      } finally {
        syncingRef.current = false;
      }
    },
    [handleDiskAccessLost, setFileContents, setOriginalContents],
  );

  // When the window comes back (after adding files in another program), and every few seconds while it is in view. A browser with
  // FileSystemObserver says at once.
  useEffect(() => {
    if (!hasDiskAccess || !projectOpened || !active) return;
    const run = () => {
      if (document.visibilityState === "visible") void syncFromDisk();
    };
    run();
    const timer = window.setInterval(run, 4000);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    let observer: { observe: (handle: unknown, options: { recursive: boolean }) => Promise<void>; disconnect: () => void } | null = null;
    const Observer = (window as unknown as { FileSystemObserver?: new (callback: () => void) => NonNullable<typeof observer> }).FileSystemObserver;
    if (Observer && rootDirHandleRef.current) {
      let soon: number | undefined;
      observer = new Observer(() => {
        window.clearTimeout(soon);
        soon = window.setTimeout(run, 250);
      });
      observer.observe(rootDirHandleRef.current, { recursive: true }).catch(() => {});
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
      observer?.disconnect();
    };
  }, [hasDiskAccess, projectOpened, active, syncFromDisk]);

  // ── Bringing files in: drop, paste, Add files ───────────────────────────────
  const addFilesInputRef = useRef<HTMLInputElement>(null);
  const addFolderInputRef = useRef<HTMLInputElement>(null);
  const importTargetRef = useRef<string>("");

  const importIncoming = useCallback(
    async (incoming: IncomingFile[], parent: string) => {
      if (incoming.length === 0) return;
      const toDisk = !!rootDirHandleRef.current;
      const tree0 = fileTreeRef.current;
      const taken = (path: string) => path in fileContentsRef.current || skippedFilesRef.current.has(path) || !!findItem(tree0, path);
      const placed = placeIncoming(incoming, parent, taken);
      const nextContents = { ...fileContentsRef.current };
      const nextOriginals = { ...originalContentsRef.current };
      const nextSkipped = new Map(skippedFilesRef.current);
      let tree = tree0;
      const left: string[] = [];
      const failed: string[] = [];
      let added = 0;
      let bytes = 0;
      const toastId = placed.length > 20 ? toast.loading(`Adding ${placed.length} files…`) : undefined;
      for (const { from, to } of placed) {
        const read = await readFileForEditor(from.file);
        if (toDisk) {
          if (!(await writeBlobToDisk(to, from.file))) {
            failed.push(to);
            continue;
          }
          const stamp = await (async () => {
            try {
              const dir = await getParentDirHandle(to, false);
              return stampOf(await (await dir.getFileHandle(to.split("/").pop()!)).getFile());
            } catch {
              return null;
            }
          })();
          if (stamp && diskStampsRef.current.handle === rootDirHandleRef.current) diskStampsRef.current.stamps.set(to, stamp);
        } else if (read.kind === "skipped") {
          // Kept in the browser, a project holds text only.
          left.push(from.file.name);
          continue;
        }
        if (read.kind === "text") {
          nextContents[to] = read.text;
          nextOriginals[to] = read.text;
          bytes += read.text.length;
        } else {
          nextSkipped.set(to, read.skipped);
        }
        tree = addPathToTree(tree, to);
        if (read.kind === "skipped") tree = setTreeNote(tree, to, skippedLabel(read.skipped));
        added++;
      }
      if (toastId !== undefined) toast.dismiss(toastId);
      if (added > 0) {
        skippedFilesRef.current = nextSkipped;
        setSkippedFiles(nextSkipped);
        setFileTree(tree);
        setOriginalContents(nextOriginals);
        setFileContents(nextContents);
        const folders = new Set<string>();
        if (parent) folders.add(parent);
        for (const { to } of placed) for (let folder = parentPath(to); folder; folder = parentPath(folder)) folders.add(folder);
        setExpandedFolders((prev) => [...new Set([...prev, ...folders])]);
        const firstText = placed.map((p) => p.to).find((path) => path in nextContents);
        if (added === 1 && firstText) {
          setDiff(null);
          setActiveFile(firstText);
          setOpenTabs((prev) => (prev.includes(firstText) ? prev : [...prev, firstText]));
        }
        const where = toDisk ? `to ${diskFolder ?? "the folder"}` : "to the project in this browser";
        toast.success(`Added ${added} file${added === 1 ? "" : "s"} ${where}`);
        logActivity(`Added ${added} file${added === 1 ? "" : "s"}`);
        if (!toDisk && bytes > 3 * 1024 * 1024) {
          toast.warning("That is a lot of text to keep in the browser", { description: "Keep the project in a folder so large files are saved to disk.", duration: 10000 });
        }
      }
      if (left.length) {
        toast.info(`${left.length} file${left.length === 1 ? " was" : "s were"} not added: ${left.slice(0, 3).join(", ")}${left.length > 3 ? "…" : ""}`, {
          description: "A project kept in the browser holds text files. Keep it in a folder to add images and other binary files, or bring datasets in through the Data Hub.",
          duration: 12000,
        });
      }
      if (failed.length) toast.error(`Couldn't write ${failed.length} file${failed.length === 1 ? "" : "s"} to the folder`, { description: failed.slice(0, 3).join(", ") });
    },
    [writeBlobToDisk, setFileContents, setOriginalContents, diskFolder],
  );

  const dropFiles = useCallback(
    (data: DataTransfer, parent: string) => {
      void filesFromDataTransfer(data)
        .then((files) => importIncoming(files, parent))
        .catch((error) => toast.error("Couldn't read the dropped files", { description: error instanceof Error ? error.message : String(error) }));
    },
    [importIncoming],
  );

  const askForFiles = useCallback((parent: string, folder = false) => {
    importTargetRef.current = parent;
    (folder ? addFolderInputRef : addFilesInputRef).current?.click();
  }, []);

  const handleAddInput = (event: React.ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files;
    if (list && list.length) void importIncoming(filesFromInput(list), importTargetRef.current);
    event.target.value = "";
  };

  // Files dragged anywhere over the Explorer: over a folder in the tree they go into it, over a file beside it, elsewhere to the top.
  const [fileDrag, setFileDrag] = useState<string | null>(null);
  const dragDepthRef = useRef(0);
  const carriesFiles = (event: React.DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const folderUnder = (target: EventTarget | null): string => {
    const row = (target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tree-row]");
    if (!row) return "";
    const path = row.dataset.path ?? "";
    return row.dataset.kind === "folder" ? path : parentPath(path);
  };
  const dragHandlers = {
    onDragEnterCapture: (event: React.DragEvent) => {
      if (!carriesFiles(event)) return;
      dragDepthRef.current++;
    },
    onDragOverCapture: (event: React.DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      const folder = folderUnder(event.target);
      setFileDrag((prev) => (prev === folder ? prev : folder));
    },
    onDragLeaveCapture: (event: React.DragEvent) => {
      if (!carriesFiles(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setFileDrag(null);
    },
    onDropCapture: (event: React.DragEvent) => {
      if (!carriesFiles(event)) return;
      // Taken before the editor or the browser can: dropped files are added, never opened in place of the page.
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setFileDrag(null);
      dropFiles(event.dataTransfer, folderUnder(event.target));
    },
  };

  // Files pasted while the Explorer has focus (not while typing in the editor or a field, where paste means text).
  useEffect(() => {
    if (!active || !projectOpened) return;
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || !Array.from(data.types).includes("Files")) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("input, textarea, [contenteditable=''], [contenteditable='true'], .monaco-editor")) return;
      event.preventDefault();
      dropFiles(data, folderUnder(document.activeElement));
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [active, projectOpened, dropFiles]);

  // ── Saving ──────────────────────────────────────────────────────────────────
  const saveFile = useCallback(
    async (fileName?: unknown) => {
      const target = typeof fileName === "string" ? fileName : activeFile;
      if (!target) return;
      let content = fileContentsRef.current[target] ?? "";
      // The active file is formatted (when asked) and read straight from Monaco: state can be a
      // keystroke behind.
      if (target === activeFile && primaryEditorRef.current) {
        const editor = primaryEditorRef.current;
        if (editorSettings?.formatOnSave) {
          try {
            await editor.getAction?.("editor.action.formatDocument")?.run();
          } catch {
            /* no formatter for this language */
          }
        }
        content = editor.getValue?.() ?? content;
        if (content !== fileContentsRef.current[target]) setFileContents((prev) => ({ ...prev, [target]: content }));
      }
      const wroteToDisk = await writeFileToDisk(target, content);
      setOriginalContents((prev) => ({ ...prev, [target]: content }));
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 1500);
      toast.success(wroteToDisk ? `Saved ${target} to disk` : `Saved ${target} (browser session)`);
      logActivity(`Saved ${target}`);
    },
    [activeFile, editorSettings, writeFileToDisk, setFileContents, setOriginalContents],
  );

  const saveAllFiles = useCallback(async () => {
    const contents = syncEditorBuffers();
    const modified = Object.keys(contents).filter((file) => contents[file] !== originalContentsRef.current[file]);
    if (modified.length === 0) {
      toast.info("No unsaved changes");
      return;
    }
    let wroteToDisk = false;
    for (const file of modified) wroteToDisk = (await writeFileToDisk(file, contents[file])) || wroteToDisk;
    setOriginalContents({ ...contents });
    toast.success(`Saved ${modified.length} file(s)${wroteToDisk ? " to disk" : ""}`);
    logActivity(`Saved ${modified.length} files`);
  }, [syncEditorBuffers, writeFileToDisk, setOriginalContents]);

  // ── Opening projects ────────────────────────────────────────────────────────
  const scanDirectory = async (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see rootDirHandleRef
    dirHandle: any,
    basePath: string,
    contents: Record<string, string>,
    skipped: Map<string, SkippedFile>,
  ): Promise<FileItem[]> => {
    const items: FileItem[] = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (name.startsWith(".") || name === "node_modules" || name === "__pycache__") continue;
      const fullPath = basePath ? `${basePath}/${name}` : name;
      if (handle.kind === "file") {
        const file = await handle.getFile();
        diskStampsRef.current.stamps.set(fullPath, stampOf(file));
        const read = await readFileForEditor(file);
        if (read.kind === "text") {
          contents[fullPath] = read.text;
          items.push({ name: fullPath, type: "file", language: guessLanguage(name) });
        } else {
          skipped.set(fullPath, read.skipped);
          items.push({ name: fullPath, type: "file", language: guessLanguage(name), note: skippedLabel(read.skipped) });
        }
      } else {
        items.push({ name: fullPath, type: "folder", children: await scanDirectory(handle, fullPath, contents, skipped) });
      }
    }
    return sortTreeItems(items);
  };

  /** Puts a project into the editor: its files, tabs and folders. */
  const showProject = useCallback(
    (project: { id: string; name: string; tree: FileItem[]; contents: FileContentsMap; originals: FileContentsMap; activeFile: string; openTabs: string[]; expanded: string[]; skipped?: Map<string, SkippedFile> }) => {
      const skipped = project.skipped ?? new Map<string, SkippedFile>();
      skippedFilesRef.current = skipped;
      setSkippedFiles(skipped);
      setCurrentProjectId(project.id);
      setActiveProjectId(project.id);
      setProjectName(project.name);
      setFileTree(project.tree);
      setFileContents(project.contents);
      setOriginalContents(project.originals);
      setActiveFile(project.activeFile);
      setOpenTabs(project.openTabs);
      setExpandedFolders(project.expanded);
      setSplitMode(false);
      setDiff(null);
      setProjectOpened(true);
    },
    [setFileContents, setOriginalContents],
  );

  /** `picked`: a folder already chosen elsewhere (the Projects view), so no picker is shown. */
  const openDirectory = async (picked?: FileSystemDirectoryHandle) => {
    if (!(await confirmLeaveProject(currentProjectId))) return;
    if (!picked && !("showDirectoryPicker" in window)) {
      folderInputRef.current?.click();
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see rootDirHandleRef
      const dir = picked ?? (await (window as any).showDirectoryPicker({ mode: "readwrite" }));
      const contents: Record<string, string> = {};
      let manifestProjectId: string | null = null;
      // The folder's records first (data, steps, models, dashboards); a folder without them may still have the
      // asset list.
      try {
        const records = await openFolderRecords(dir, { keepLocalChanges: false });
        if (records.status !== "none") {
          manifestProjectId = records.projectId;
          sayRecords(records, dir.name);
        }
      } catch (error) {
        toast.error(`Couldn't read the project kept in "${dir.name}"`, { description: error instanceof Error ? error.message : String(error) });
      }
      if (!manifestProjectId) {
        try {
          const metadataDir = await dir.getDirectoryHandle(".dlway");
          const manifestHandle = await metadataDir.getFileHandle("project.json");
          manifestProjectId = importProjectManifest(await (await manifestHandle.getFile()).text())?.id || null;
        } catch {
          // A folder may have no DLWAY metadata yet.
        }
      }
      const skipped = new Map<string, SkippedFile>();
      diskStampsRef.current = { handle: dir, stamps: new Map() };
      const tree = await scanDirectory(dir, "", contents, skipped);
      const projectId = manifestProjectId || createProjectId(dir.name);
      attachFolder(dir);
      // Lets a later session reconnect without picking the folder again (see the reconnect effect).
      void putDiskHandle(projectId, dir).catch(() => {});
      if (Object.keys(contents).length > 0) {
        const firstFile = Object.entries(contents).find(([, text]) => text.trim().length > 0)?.[0] ?? Object.keys(contents)[0] ?? "";
        showProject({ id: projectId, name: dir.name, tree, skipped, contents, originals: { ...contents }, activeFile: firstFile, openTabs: firstFile ? [firstFile] : [], expanded: tree.filter((f) => f.type === "folder").map((f) => f.name) });
        toast.success(`Opened folder: ${dir.name} (${Object.keys(contents).length} files)`);
      } else {
        // An empty folder gets starter files, shown as unsaved.
        showProject({ id: projectId, name: dir.name, tree: EMPTY_BOILERPLATE_TREE, contents: EMPTY_BOILERPLATE_CONTENTS, originals: {}, activeFile: "index.js", openTabs: ["index.js"], expanded: [] });
        toast.info(`Empty folder "${dir.name}", starter files added (unsaved)`);
      }
      // After the project is made active: activating names a new project after its saved session,
      // which does not exist yet, and this gives it the folder's name.
      saveProject(ensureProject(projectId, dir.name));
      saveRecentProject("folder", dir.name, projectId);
      // A folder that already carries DLWAY's project file is an existing project being opened, not a new one.
      if (!manifestProjectId) track("project_created");
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") return;
      if (picked) toast.error(`Couldn't open "${picked.name}"`, { description: error instanceof Error ? error.message : String(error) });
      else folderInputRef.current?.click();
    }
  };
  // Buttons call this one, so a click event is never taken for a folder.
  const openFolder = () => openDirectory();

  const openFiles = () => fileInputRef.current?.click();

  const handleFolderInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    if (!(await confirmLeaveProject(currentProjectId))) return;
    detachFolder();
    const contents: Record<string, string> = {};
    const firstRelativePath = (Array.from(fileList)[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
    const uploadedRootName = firstRelativePath?.split("/")[0] || "uploaded-project";
    const projectId = createProjectId(uploadedRootName);

    // The tree is built from each file's webkitRelativePath, without the picked folder's own name.
    const rootChildren: FileItem[] = [];
    const folderMap = new Map<string, FileItem>();
    const skipped = new Map<string, SkippedFile>();
    for (const file of Array.from(fileList)) {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const parts = relativePath.split("/");
      const pathParts = parts.length > 1 ? parts.slice(1) : parts;
      const filePath = pathParts.join("/");
      if (filePath.startsWith(".") || filePath.includes("node_modules") || filePath.includes("__pycache__")) continue;
      const read = await readFileForEditor(file);
      if (read.kind === "text") contents[filePath] = read.text;
      else skipped.set(filePath, read.skipped);
      let currentChildren = rootChildren;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const folderPath = pathParts.slice(0, i + 1).join("/");
        let folder = folderMap.get(folderPath);
        if (!folder) {
          folder = { name: folderPath, type: "folder", children: [] };
          folderMap.set(folderPath, folder);
          currentChildren.push(folder);
        }
        currentChildren = folder.children!;
      }
      currentChildren.push({ name: filePath, type: "file", language: guessLanguage(file.name), ...(read.kind === "skipped" ? { note: skippedLabel(read.skipped) } : null) });
    }

    if (Object.keys(contents).length > 0) {
      const firstFile = Object.keys(contents)[0] || "";
      showProject({ id: projectId, name: uploadedRootName, tree: rootChildren, skipped, contents, originals: { ...contents }, activeFile: firstFile, openTabs: firstFile ? [firstFile] : [], expanded: rootChildren.filter((f) => f.type === "folder").map((f) => f.name) });
      toast.success(`Opened ${Object.keys(contents).length} file(s)`);
    } else {
      showProject({ id: projectId, name: uploadedRootName, tree: EMPTY_BOILERPLATE_TREE, contents: EMPTY_BOILERPLATE_CONTENTS, originals: {}, activeFile: "index.js", openTabs: ["index.js"], expanded: [] });
      toast.info("No readable files found, starter files added (unsaved)");
    }
    track("project_created");
    event.target.value = "";
  };

  const handleFileInputChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    if (!(await confirmLeaveProject(currentProjectId))) return;
    const projectId = createProjectId("selected-files");
    detachFolder();
    const contents: Record<string, string> = {};
    const items: FileItem[] = [];
    const skipped = new Map<string, SkippedFile>();
    for (const file of Array.from(fileList)) {
      const read = await readFileForEditor(file);
      if (read.kind === "text") contents[file.name] = read.text;
      else skipped.set(file.name, read.skipped);
      items.push({ name: file.name, type: "file", language: guessLanguage(file.name), ...(read.kind === "skipped" ? { note: skippedLabel(read.skipped) } : null) });
    }
    const tabs = Object.keys(contents);
    showProject({ id: projectId, name: "selected-files", tree: items, skipped, contents, originals: { ...contents }, activeFile: tabs[0], openTabs: tabs, expanded: [] });
    saveRecentProject("files", "selected-files", projectId);
    track("project_created");
    toast.success(`Opened ${items.length} file(s)`);
    event.target.value = "";
  };

  const openSavedProject = (projectId: string, filePath?: string) => {
    const saved = loadSavedProjects().find((project) => project.id === projectId);
    if (!saved) {
      toast.error("Project not found");
      return;
    }
    detachFolder();
    if (saved.folderMissing) {
      // The folder is gone from disk. Opening keeps the browser copy and lets go of the stale handle,
      // so the folder watcher doesn't close it again straight away.
      void deleteDiskHandle(projectId).catch(() => {});
      setProjectFolderMissing(projectId, false);
      toast.info(`"${saved.projectName}" was deleted from your computer, opened from its browser copy.`);
    }
    showProject({
      id: saved.id || projectId,
      name: saved.projectName,
      tree: saved.fileTree,
      contents: saved.fileContents,
      originals: { ...saved.fileContents },
      activeFile: filePath && filePath in saved.fileContents ? filePath : saved.activeFile,
      openTabs: filePath && filePath in saved.fileContents ? [...new Set([...saved.openTabs, filePath])] : saved.openTabs,
      expanded: saved.expandedFolders,
    });
    saveRecentProject(saved.sourceKey || "project", saved.projectName, saved.id);
  };

  const showDock = useCallback((tab: DockTab, when: "always" | "keep-run-tabs" = "always") => {
    setDock((current) => {
      if (when === "keep-run-tabs" && current.open && (current.tab === "terminal" || current.tab === "output" || current.tab === "metrics")) return current;
      return current.open && current.tab === tab ? current : { ...current, open: true, tab };
    });
  }, []);

  // The "Choose folder" button of the notice a new browser-only project makes. The notice outlives the
  // render that made it, so it calls the latest keepInFolder through this.
  const keepInFolderRef = useRef<((notice?: { id: string; name: string }) => Promise<void>) | null>(null);

  const loadTemplate = async (key: TemplateKey, preferredName?: string) => {
    const template = TEMPLATES[key];
    detachFolder();
    const fallbackName = key === "tensorflow" ? "tensorflow-starter" : key === "python" ? "python-data-lab" : key === "react" ? "react-ts-app" : key === "node" ? "node-cli" : "my-project";
    const name = (preferredName || fallbackName).trim() || fallbackName;
    const projectId = createProjectId(name);

    // Ask where to keep the project on disk, as Open a folder does. Cancelling is fine: the project
    // is still made, kept in the browser — and the notice says so, with a way to a folder a click away.
    // The prompt needs the click that asked for the project; a request that waited for this editor to
    // load has outlived it, and is made in the browser.
    const browserOnlyNotice = (title: string, description: string) =>
      toast.info(title, { description, duration: 12000, action: { label: "Choose folder", onClick: () => void keepInFolderRef.current?.({ id: projectId, name }) } });
    const mayAskForFolder = navigator.userActivation?.isActive ?? true;
    if (canSaveToFolder() && !mayAskForFolder) browserOnlyNotice(`"${name}" is saved in this browser only`, "The folder prompt could not be shown. You can save the project to a folder at any time.");
    if (canSaveToFolder() && mayAskForFolder) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see rootDirHandleRef
        const parentDir = await (window as any).showDirectoryPicker({ mode: "readwrite" });
        const projectDir = await parentDir.getDirectoryHandle(name, { create: true });
        attachFolder(projectDir);
        void putDiskHandle(projectId, projectDir).catch(() => {});
      } catch (error) {
        if ((error as { name?: string })?.name !== "AbortError") toast.error("Couldn't access the chosen folder, project will only be saved in the browser.");
        else browserOnlyNotice(`"${name}" is saved in this browser only`, "You skipped choosing a folder, so there are no files on your computer yet. You can save the project to a folder at any time.");
      }
    }

    const contents = template.contents as Record<string, string>;
    showProject({ id: projectId, name, tree: template.fileTree, contents, originals: { ...contents }, activeFile: template.defaultFile, openTabs: template.openTabs, expanded: ["src"] });
    saveRecentProject(key, name, projectId);
    saveProject(ensureProject(projectId, name));
    track("project_created");
    if (rootDirHandleRef.current) {
      await Promise.all(Object.entries(contents).map(([path, content]) => writeFileToDisk(path, content)));
      toast.success(`"${name}" saved to disk`);
    }
    if (key === "tensorflow") {
      showDock("terminal");
      window.setTimeout(() => handleNpmCommand("npm install"), 400);
    }
  };

  /** A project kept in the browser gets a folder: everything is written there, and saving goes on to it.
   *  `notice` is set when this is asked for from the notice made as a project was created: that notice
   *  can outlive the project, and then there is nothing of it here to write. */
  const keepInFolder = async (notice?: { id: string; name: string }) => {
    if (!canSaveToFolder()) {
      toast.info("This browser can't save to a folder", { description: NO_FOLDER_SUPPORT_EXPLANATION });
      return;
    }
    if (!currentProjectId) return;
    if (notice && notice.id !== currentProjectId) {
      toast.info(`Open "${notice.name}" to save it to a folder.`);
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see rootDirHandleRef
      const picked = await (window as any).showDirectoryPicker({ mode: "readwrite" });
      // A folder named after the project is used as it is; elsewhere one is made for it.
      const dir = picked.name.toLowerCase() === projectName.toLowerCase() ? picked : await picked.getDirectoryHandle(projectName, { create: true });
      // Never write into a folder that already has things in it: its files could be overwritten.
      if (!(await dir.values().next()).done) {
        toast.error(`"${dir.name}" already has files in it`, {
          description: "Nothing was written. Choose a different location, or open that folder with Open folder instead.",
          duration: 12000,
        });
        return;
      }
      const contents = syncEditorBuffers();
      attachFolder(dir);
      let written = 0;
      for (const [path, content] of Object.entries(contents)) if (await writeFileToDisk(path, content)) written++;
      void putDiskHandle(currentProjectId, dir).catch(() => {});
      setOriginalContents({ ...contents });
      // The data, steps, models and dashboards go with the files, so the folder opens complete elsewhere.
      await saveFolderRecords(dir, currentProjectId).catch((error) => {
        toast.error("The files were written, but the project's data, models and dashboards could not be saved to the folder", { description: error instanceof Error ? error.message : String(error), duration: 15000 });
      });
      toast.success(`Kept in the folder "${dir.name}": ${written} file${written === 1 ? "" : "s"} written. Saving now writes there.`);
      logActivity(`Kept ${projectName} in the folder ${dir.name}`);
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortError") toast.error("Couldn't write to that folder. The project stays in this browser.", { description: error instanceof Error ? error.message : undefined });
    }
  };

  useEffect(() => {
    keepInFolderRef.current = keepInFolder;
    return () => {
      keepInFolderRef.current = null;
    };
  });

  const resetToNoProject = useCallback(() => {
    setProjectOpened(false);
    setCurrentProjectId(null);
    setProjectName("my-project");
    setFileTree(INITIAL_FILE_TREE);
    setFileContents(defaultFileContents);
    setOriginalContents(defaultFileContents);
    setOpenTabs(["src/train.js"]);
    setActiveFile("src/train.js");
    setExpandedFolders(["src"]);
    setSplitMode(false);
    setDiff(null);
    detachFolder();
  }, [setFileContents, setOriginalContents, detachFolder]);

  const performCloseProject = useCallback(() => {
    const latestContents = syncEditorBuffers();
    // Saved before closing so the project list has the latest tabs.
    persistSession({ id: currentProjectId || undefined, projectName, fileTree, fileContents: latestContents, openTabs, activeFile, expandedFolders });
    // Reconciles the project's blob storage in the background. Closing isn't deleting: only blobs
    // that already lost every reference go. Silent: closing shouldn't surface storage cleanup.
    if (currentProjectId) enqueueGcJob({ projectId: currentProjectId, kind: "gc", title: "Reconcile transform storage on close", input: {} });
    setActiveProjectId(null);
    resetToNoProject();
    toast.info("Project closed, recent projects preserved");
  }, [activeFile, currentProjectId, enqueueGcJob, expandedFolders, fileTree, openTabs, projectName, syncEditorBuffers, resetToNoProject]);

  // Closing the project stops a pipeline running in it, so that is asked about first.
  const closeProject = useCallback(() => {
    void confirmLeaveProject(currentProjectId).then((proceed) => {
      if (proceed) performCloseProject();
    });
  }, [currentProjectId, performCloseProject]);

  // ── Tabs and files ──────────────────────────────────────────────────────────
  const openFile = useCallback((name: string) => {
    setDiff(null);
    setActiveFile(name);
    setOpenTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
  }, []);

  const closeTab = useCallback(
    (name: string) => {
      const index = openTabs.indexOf(name);
      const next = openTabs.filter((tab) => tab !== name);
      setOpenTabs(next);
      // The neighbour to the left takes over, as in most editors.
      if (activeFile === name) setActiveFile(next[Math.max(0, index - 1)] ?? next[0] ?? "");
      if (splitFile === name) setSplitFile(next.find((tab) => tab !== activeFile) ?? null);
    },
    [openTabs, activeFile, splitFile],
  );

  const keepTabs = useCallback(
    (keep: (tab: string, index: number) => boolean) => {
      const next = openTabs.filter(keep);
      setOpenTabs(next);
      if (!next.includes(activeFile)) setActiveFile(next[next.length - 1] ?? "");
    },
    [openTabs, activeFile],
  );

  const openToSide = useCallback(
    (path: string) => {
      openFile(path);
      setSplitMode(true);
      setSplitFile(path);
    },
    [openFile],
  );

  const toggleSplit = useCallback(() => {
    setSplitMode((open) => !open);
    setSplitFile((prev) => (prev && openTabs.includes(prev) ? prev : (openTabs.find((tab) => tab !== activeFile) ?? activeFile)));
  }, [openTabs, activeFile]);

  const revealInFiles = useCallback(
    (path: string) => {
      const ancestors: string[] = [];
      for (let folder = parentPath(path); folder; folder = parentPath(folder)) ancestors.push(folder);
      setExpandedFolders((prev) => [...new Set([...prev, ...ancestors])]);
      setSideOpen(true);
      if (showSearch || showSourceControl) requestOpenView({ view: "code" });
      window.setTimeout(() => document.querySelector<HTMLElement>(`[data-tree-row][data-path="${CSS.escape(path)}"]`)?.focus(), 60);
    },
    [showSearch, showSourceControl],
  );

  const copyPath = useCallback((path: string) => {
    void navigator.clipboard
      ?.writeText(path)
      .then(() => toast.success("Path copied"))
      .catch(() => toast.error("Could not copy the path"));
  }, []);

  const tabActions = useMemo<TabActions>(
    () => ({
      select: (path) => setActiveFile(path),
      close: closeTab,
      closeOthers: (path) => keepTabs((tab) => tab === path),
      closeToRight: (path) => keepTabs((_tab, index) => index <= openTabs.indexOf(path)),
      closeSaved: () => keepTabs((tab) => modifiedFiles.has(tab)),
      closeAll: () => keepTabs(() => false),
      openToSide,
      copyPath,
      reveal: revealInFiles,
    }),
    [closeTab, keepTabs, openTabs, modifiedFiles, openToSide, copyPath, revealInFiles],
  );

  const splitTabActions = useMemo<TabActions>(() => ({ ...tabActions, select: (path) => setSplitFile(path) }), [tabActions]);

  /** Opens a file with the cursor at a place in it: a search result, a problem. */
  const revealInEditor = useCallback(
    (path: string, line: number, column: number) => {
      openFile(path);
      window.setTimeout(() => {
        const editor = primaryEditorRef.current;
        if (!editor) return;
        editor.revealLineInCenter?.(line);
        editor.setPosition?.({ lineNumber: line, column });
        editor.focus?.();
      }, 120);
    },
    [openFile],
  );

  const deleteFile = async (name: string) => {
    setFileTree((prev) => removePathFromTree(prev, name));
    setOpenTabs((prev) => prev.filter((tab) => tab !== name));
    if (activeFile === name) setActiveFile(openTabs.filter((tab) => tab !== name)[0] || "");
    setFileContents((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setOriginalContents((prev) => {
      const next = { ...prev };
      delete next[name];
      return next;
    });
    const onDisk = await deleteFromDisk(name);
    toast.success(`Deleted ${name}${onDisk ? " from disk" : ""}`);
    logActivity(`Deleted ${name}`);
  };

  const deleteFolder = async (name: string) => {
    const prefix = `${name}/`;
    setFileTree((prev) => removePathFromTree(prev, name));
    setOpenTabs((prev) => prev.filter((tab) => !tab.startsWith(prefix)));
    if (activeFile.startsWith(prefix)) setActiveFile(openTabs.filter((tab) => !tab.startsWith(prefix))[0] || "");
    setFileContents((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith(prefix))));
    setOriginalContents((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith(prefix))));
    setExpandedFolders((prev) => prev.filter((folder) => folder !== name && !folder.startsWith(prefix)));
    const onDisk = await deleteFromDisk(name, true);
    toast.success(`Deleted folder ${name}${onDisk ? " from disk" : ""}`);
    logActivity(`Deleted folder ${name}`);
  };

  const renameItem = async (oldName: string, newName: string) => {
    const typed = cleanTypedPath(newName);
    const parent = parentPath(oldName);
    // A name with a slash is a path from the project's root: the item moves.
    const resolvedName = typed.includes("/") ? typed : parent ? `${parent}/${typed}` : typed;
    if (!resolvedName || resolvedName === oldName) return;
    if (findItem(fileTree, resolvedName) || fileContentsRef.current[resolvedName] !== undefined) {
      toast.error(`${resolvedName} already exists`);
      return;
    }
    const isFolder = findItem(fileTree, oldName)?.type === "folder";
    setFileTree((prev) => renamePathInTree(prev, oldName, resolvedName));

    if (isFolder) {
      const oldPrefix = `${oldName}/`;
      const newPrefix = `${resolvedName}/`;
      const move = (path: string) => (path.startsWith(oldPrefix) ? `${newPrefix}${path.slice(oldPrefix.length)}` : path);
      const newContents = Object.fromEntries(Object.entries(fileContentsRef.current).map(([path, content]) => [move(path), content]));
      const newOriginals = Object.fromEntries(Object.entries(originalContentsRef.current).map(([path, content]) => [move(path), content]));
      setFileContents(newContents);
      setOriginalContents(newOriginals);
      setOpenTabs((prev) => prev.map(move));
      if (activeFile.startsWith(oldPrefix)) setActiveFile(move(activeFile));
      if (splitFile?.startsWith(oldPrefix)) setSplitFile(move(splitFile));
      setExpandedFolders((prev) => prev.map((folder) => (folder === oldName ? resolvedName : move(folder))));
      for (const [path, content] of Object.entries(newContents)) if (path.startsWith(newPrefix)) await writeFileToDisk(path, content);
      await deleteFromDisk(oldName, true);
    } else if (fileContentsRef.current[oldName] !== undefined) {
      const content = fileContentsRef.current[oldName];
      setFileContents((prev) => {
        const next = { ...prev, [resolvedName]: content };
        delete next[oldName];
        return next;
      });
      setOriginalContents((prev) => {
        const next = { ...prev, [resolvedName]: prev[oldName] ?? content };
        delete next[oldName];
        return next;
      });
      // The File System Access API has no portable rename: write the new file, then delete the old.
      if (await writeFileToDisk(resolvedName, content)) await deleteFromDisk(oldName);
      setOpenTabs((prev) => prev.map((tab) => (tab === oldName ? resolvedName : tab)));
      if (activeFile === oldName) setActiveFile(resolvedName);
      if (splitFile === oldName) setSplitFile(resolvedName);
    }
    toast.success(`Renamed to ${resolvedName}`);
  };

  const createItem = (parent: string | null, name: string, kind: "file" | "folder") => {
    const cleanName = cleanTypedPath(name);
    if (!cleanName) return;
    const fullPath = parent ? `${parent}/${cleanName}` : cleanName;
    if (findItem(fileTree, fullPath) || fileContentsRef.current[fullPath] !== undefined) {
      toast.error(`${fullPath} already exists`);
      return;
    }
    if (kind === "file") {
      // A name with folders in it ("utils/io.py") makes them as well.
      const tree = cleanName.includes("/") ? addPathToTree(fileTree, fullPath) : insertIntoFolder(fileTree, parent, { name: fullPath, type: "file", language: guessLanguage(cleanName) });
      const contents = { ...fileContentsRef.current, [fullPath]: "" };
      setFileTree(tree);
      setFileContents(contents);
      void writeFileToDisk(fullPath, "").then((wrote) => {
        if (wrote) {
          setOriginalContents((prev) => ({ ...prev, [fullPath]: "" }));
          toast.success(`Created ${fullPath}`);
        } else {
          toast.info(`Created ${fullPath} (in this browser, keep the project in a folder to save it to disk)`);
        }
      });
      // Saved at once rather than after the usual pause.
      persistSession({ id: currentProjectId || undefined, projectName, fileTree: tree, fileContents: contents, openTabs: [...openTabs, fullPath], activeFile: fullPath, expandedFolders });
      logActivity(`Created ${fullPath}`);
      openFile(fullPath);
      const folders: string[] = [];
      for (let folder = parentPath(fullPath); folder; folder = parentPath(folder)) folders.push(folder);
      if (folders.length) setExpandedFolders((prev) => [...new Set([...prev, ...folders])]);
      return;
    }
    const tree = insertIntoFolder(fileTree, parent, { name: fullPath, type: "folder", children: [] });
    setFileTree(tree);
    void createFolderOnDisk(fullPath).then((wrote) => {
      toast[wrote ? "success" : "info"](wrote ? `Created folder ${fullPath}` : `Created folder ${fullPath} (in this browser, keep the project in a folder to save it to disk)`);
    });
    persistSession({ id: currentProjectId || undefined, projectName, fileTree: tree, fileContents: fileContentsRef.current, openTabs, activeFile, expandedFolders: [...expandedFolders, fullPath] });
    logActivity(`Created folder ${fullPath}`);
    setExpandedFolders((prev) => [...new Set([...prev, fullPath, ...(parent ? [parent] : [])])]);
  };

  const toggleFolder = useCallback((name: string) => {
    setExpandedFolders((prev) => (prev.includes(name) ? prev.filter((folder) => folder !== name) : [...prev, name]));
  }, []);

  // ── Runs ────────────────────────────────────────────────────────────────────
  const appendTerminal = useCallback((text: string) => {
    setTerminalLines((prev) => {
      const last = prev[prev.length - 1];
      return [...(last === PROMPT_LINE ? prev.slice(0, -1) : prev), text];
    });
  }, []);
  const endTerminalRun = useCallback(() => {
    setTerminalLines((prev) => (prev[prev.length - 1] === PROMPT_LINE ? prev : [...prev, PROMPT_LINE]));
  }, []);
  /** A command and its immediate answer, with the prompt back after it. */
  const answerTerminal = useCallback((command: string, ...answer: string[]) => {
    setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${command}`, ...answer, PROMPT_LINE]);
  }, []);

  const appendOutput = useCallback((entry: OutputEntry) => {
    setOutputEntries((prev) => [...prev, entry]);
    if (entry.kind !== "line") return;
    const found: RunEpoch[] = [];
    readEpochLines([entry.text], epochLog.current, found);
    if (found.length > 0) {
      const at = Date.now();
      setLogEpochs((prev) => [...prev, ...found.map((epoch) => ({ ...epoch, at }))]);
    }
  }, []);

  const startRunRecord = useCallback(
    (runner: RunnerId, command: string, file: string, source: "run" | "terminal") => {
      const run: LastRun = { id: ++runCounter.current, runner, command, file, startedAt: Date.now(), finishedAt: null, stopped: false };
      setLastRun(run);
      setOutputEntries([{ kind: "line", text: `$ ${command}` }]);
      setLogEpochs(NO_EPOCHS);
      epochLog.current = { pending: null };
      if (source === "terminal") showDock("terminal");
      else showDock("output", "keep-run-tabs");
      return run;
    },
    [showDock],
  );

  const finishRunRecord = useCallback((stopped = false) => {
    setLastRun((prev) => (prev && prev.finishedAt === null ? { ...prev, finishedAt: Date.now(), stopped: prev.stopped || stopped } : prev));
  }, []);

  /** The dataset a run reads as hubData: one handed over with the run (Model Builder's Train), or the
   *  one chosen here. */
  const datasetForRun = useCallback(
    async (runDataset: RunDataset | null | undefined): Promise<RunDataset | null> => {
      if (runDataset !== undefined) return runDataset;
      if (!activeSource) return null;
      const key = `${activeSource.id}:${activeSource.access === "cursor" ? activeSource.totalRows : activeSource.records.length}`;
      if (activeSource.access === "cursor" && datasetCache.current?.key !== key) appendTerminal(`[info] reading "${activeSource.name}" from Data Hub…`);
      const rows = datasetCache.current?.key === key ? datasetCache.current.rows : await datasetRows(activeSource);
      datasetCache.current = { key, rows };
      return {
        name: activeSource.name,
        headers: rows.headers,
        records: rows.records,
        queryBacked: activeSource.access === "cursor" || !!activeSource.queryBacked,
        databaseToken: activeSource.databaseToken,
        serverDatasetId: activeSource.serverDatasetId,
      };
    },
    [activeSource, appendTerminal],
  );

  // A small sample for the snippet: its columns and enough rows to tell numbers from text.
  const snippetDataset = useCallback(async () => {
    if (!activeSource) return null;
    if (activeSource.access === "inline") return { name: activeSource.name, headers: activeSource.headers, records: activeSource.records.slice(0, 200) };
    const cursor = await openCursorForSource(activeSource);
    const rows = await cursor.getSampleRows(Math.min(200, cursor.totalRows));
    return { name: activeSource.name, headers: cursor.headers, records: rows.map((row) => Object.fromEntries(cursor.headers.map((header, index) => [header, row[index]]))) };
  }, [activeSource]);

  // The JavaScript sandbox (a worker), for scripts that do not use TF.js.
  const runJavaScript = useCallback(
    async (code: string, cmd: string, filename = "script.js", source: "run" | "terminal" = "run") => {
      const latestFiles = syncEditorBuffers();
      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setIsRunning(true);
      setRunner("js");
      startRunRecord("js", cmd, filename, source);
      // ES module syntax is turned into what the worker's require() understands.
      const processedCode = code.replace(/^import\s+.*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, (m) => `// ${m}`).replace(/^export\s+(default\s+)?/gm, "");
      let data: RunDataset | null = null;
      try {
        data = await datasetForRun(undefined);
      } catch (error) {
        appendTerminal(`[warn] the dataset could not be read: ${error instanceof Error ? error.message : String(error)}`);
      }
      jsSandboxRunCode(
        processedCode,
        {
          onOutput: (text) => {
            appendTerminal(text);
            appendOutput({ kind: "line", text });
          },
          onError: (text) => {
            appendTerminal(`[error] ${text}`);
            appendOutput({ kind: "line", text: `[error] ${text}` });
          },
          onDone: () => {
            setIsRunning(false);
            setRunner(null);
            finishRunRecord();
            appendOutput({ kind: "line", text: "─── Run complete ───" });
            endTerminalRun();
          },
        },
        latestFiles,
        filename,
        data?.records as Record<string, DataHubCell>[] | undefined,
        data?.headers,
        data?.name,
      );
    },
    [syncEditorBuffers, jsSandboxRunCode, startRunRecord, datasetForRun, appendTerminal, appendOutput, finishRunRecord, endTerminalRun, setRunner],
  );

  // A run's TF.js use can be in a module it requires; the bundle is what tells (explorer/bundle.ts).
  const codeNeedsTFJS = useCallback((code: string, filename: string): boolean => needsTFJS(code, filename, fileContentsRef.current), []);

  const runTFJSCode = useCallback(
    async (code: string, cmd: string, options: { isTS?: boolean; filename?: string; runDataset?: RunDataset | null; runExtras?: RunExtras; source?: "run" | "terminal" } = {}) => {
      const { isTS = false, filename = "script.js", runDataset, runExtras, source = "run" } = options;
      if (tfjsStatus === "loading") {
        answerTerminal(cmd, "TF.js worker is loading, please wait…");
        showDock("terminal");
        void Promise.resolve(runDataset?.release?.()).catch(() => undefined);
        return;
      }
      if (tfjsStatus === "error") {
        answerTerminal(cmd, "[error] TF.js worker failed to initialize");
        showDock("terminal");
        void Promise.resolve(runDataset?.release?.()).catch(() => undefined);
        return;
      }
      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setIsRunning(true);
      setRunner("tfjs");
      startRunRecord("tfjs", cmd, filename, source);
      // What the run belongs to is fixed now, not when it ends: it can outlive a switch to another project.
      const runContext = runExtras?.context ?? editorRunContext();
      beginRun("tfjs", cmd, runContext?.projectId ?? getActiveProjectId());

      const bundledCode = bundleForWorker(code, filename, fileContentsRef.current);
      // The dataset is declared before the code as hubData. A database dataset's token is for this
      // session and only rides along with this in-memory run; generated files never hold it.
      let data: RunDataset | null = null;
      try {
        data = await datasetForRun(runDataset);
      } catch (error) {
        appendTerminal(`[warn] the dataset could not be read: ${error instanceof Error ? error.message : String(error)}`);
      }
      const dataSourceToken = data?.databaseToken || "";
      // The worker cannot import project-store.ts; dlwayResolveMediaBlob needs the project's id.
      const activeProjectId = getActiveProjectId() ?? "";
      const preamble = data
        ? [
            `// === hubData preamble: Data Hub: ${data.name} ===`,
            // The rows go with the run message, packed by column (lib/ml/packedRows.ts), not written into the script as JSON on this thread.
            `const hubData = globalThis.__dlwayHubData || [];`,
            `const dataHeaders = ${JSON.stringify(data.headers)};`,
            `const dataName = ${JSON.stringify(data.name)};`,
            `const dataQueryBacked = ${data.queryBacked ? "true" : "false"};`,
            `const dataSourceToken = ${JSON.stringify(dataSourceToken)};`,
            `const dataServerDatasetId = ${JSON.stringify(data.serverDatasetId || "")};`,
            `globalThis.__dlwayDataSourceToken = dataSourceToken;`,
            `globalThis.__dlwayProjectId = ${JSON.stringify(activeProjectId)};`,
            "",
          ].join("\n")
        : `const hubData = [];\nconst dataHeaders = [];\nconst dataName = "";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\nglobalThis.__dlwayDataSourceToken = "";\nglobalThis.__dlwayProjectId = ${JSON.stringify(activeProjectId)};\n\n`;
      // A saved model to start from rides along as a global, the way the rows do.
      const startPreamble = runExtras?.startModel ? `const dlwayStartModel = ${JSON.stringify(runExtras.startModel)};\n` : "";
      if (data?.pull) {
        appendTerminal(`[info] ${data.name}: ${data.headers.length} columns, read from the data engine a page at a time`);
        data.notes?.forEach((note) => appendTerminal(`[info] ${note}`));
      } else if (data) appendTerminal(`[info] hubData loaded: ${data.records.length} rows · ${data.headers.length} columns from "${data.name}"`);

      // The folders go in the worker's first message: the code may save a checkpoint on its first epoch.
      const diskHandles = runExtras?.isolated ? null : await getOrCreateModelDirs();
      const wantsModelPersistence = /dlway\.(saveModel|saveCheckpoint)\(/.test(code);
      // With no folder, a model the code saves is handed back and kept in the browser (lib/ml/modelSaving.ts); only checkpoints need the folder.
      const keepInBrowser = !diskHandles;
      // With no folder open, checkpoints (and Resume) use this browser's own storage, unless the person turned that off in Training (lib/ml/browserCheckpoints.ts).
      const checkpointHandles = !diskHandles && !runExtras?.isolated && /dlway\.(saveCheckpoint|loadCheckpoint)\(/.test(code) && browserCheckpointsEnabled() ? await browserCheckpointDir(runContext?.projectId ?? activeProjectId) : null;
      if (keepInBrowser && wantsModelPersistence) appendTerminal(`[info] This project isn't saved to a folder, so the trained model is stored in this browser (see Fine-Tune and Deployment). ${checkpointHandles ? "Checkpoints are kept in this browser too (Training → Save progress in this browser)." : "Checkpoints are only written to a project folder."}`);
      const datasetName = data?.name ?? null;
      // The project the scores are filed under is the one the run began in, not whichever is open when it ends.
      const runProjectId = runContext?.projectId ?? activeProjectId;

      let hubRows: Awaited<ReturnType<typeof packRows>> | null = null;
      if (data && data.records.length > 0) {
        try {
          hubRows = await packRows(data.records);
        } catch (error) {
          appendTerminal(`[warn] the dataset could not be passed to the run: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      let sawTraining = false;
      tfjsRunCode(
        preamble + startPreamble + bundledCode,
        {
          ...(data?.pull ? { onPull: data.pull } : null),
          hubRows,
          onOutput: (text) => {
            if (/Epoch\s+\d+/i.test(text) && /loss/i.test(text)) sawTraining = true;
            appendOutput({ kind: "line", text });
            appendTerminal(text);
          },
          onError: (text) => {
            appendOutput({ kind: "line", text: `[error] ${text}` });
            appendTerminal(`[error] ${text}`);
          },
          // What the run ran on and the seed it was given: kept with the run (lib/repro/capsule).
          onRunInfo: (info) => reportRunInfo(info),
          // Per-epoch and result metrics, for the views that watch this run (lib/studio/runConsole.ts).
          onMetrics: (metrics) => {
            sawTraining = true;
            reportRunMetrics(metrics);
            // A classical model's report carries the model it fitted. Keep it, and score it on the train, validation and test rows it used, so
            // it can be compared with the others (Compare models).
            const report = metrics as { model?: unknown; algorithm?: unknown; seed?: unknown } | null;
            if (report && typeof report === "object" && report.model && typeof report.algorithm === "string" && data && runProjectId) {
              const sources = modelSources({ filename, datasetName, context: runContext });
              // Taken now: by the time the model is saved and scored, the next run of a group may have started.
              const startedAt = getRunConsole().startedAt;
              const endedAt = Date.now();
              const algorithm = report.algorithm;
              const seed = typeof report.seed === "number" ? report.seed : null;
              void recordClassicalRun({
                projectId: runProjectId,
                payload: report,
                records: data.records,
                name: sources.graph?.name ?? String(report.algorithm).replace(/_/g, " "),
                inputs: [sources.graph?.id, sources.dataset?.id, sources.version?.id].filter((id): id is string => !!id),
                targetColumn: sources.targetColumn ?? undefined,
              }).then((result) => {
                // The run itself, for the Runs tab and Experiments.
                if (result.model) recordClassicalTraining({ model: result.model, algorithm, seed, evaluations: result.evaluations, startedAt, endedAt }, { filename, datasetName, context: runContext });
                if (result.ok) toast.success(`Saved the model and scored it (${result.message.replace(/\.$/, "")})`, { description: "It appears in Compare models, with the other models trained here." });
                else appendTerminal(`[info] ${result.message}`);
              });
            }
          },
          captureModelArtifacts: keepInBrowser,
          onModelArtifact: ({ name, artifact }) => {
            void keepTrainedModel(artifact, { filename, datasetName, context: runContext, module: /^generated_model\./.test(filename) ? "modelBuilder" : "code" }).then((kept) => {
              if (kept) {
                // Score the model on the train, validation and test rows it used, so it can be compared with the others (Compare models).
                if (data && !data.pull && runProjectId && isValidModelArtifactFile(artifact)) {
                  const sources = modelSources({ filename, datasetName, context: runContext });
                  void recordNeuralRunEvaluations({
                    projectId: runProjectId,
                    modelAssetId: kept.id,
                    artifact,
                    records: data.records,
                    headers: data.headers,
                    inputs: [sources.graph?.id, sources.dataset?.id, sources.version?.id].filter((id): id is string => !!id),
                  }).then((result) => {
                    if (result.ok) appendTerminal(`[info] Scored "${name}": ${result.message} See Compare models.`);
                    else appendTerminal(`[info] "${name}" was not scored: ${result.message}`);
                  });
                } else if (data?.pull) {
                  appendTerminal(`[info] "${name}" was not scored on rows: this table is read a page at a time, so its validation numbers above are the data engine's hold-out.`);
                }
                logActivity(`Kept model "${name}" in this browser`);
                toast.success(`Model "${name}" saved in this browser`, {
                  description: canSaveToFolder()
                    ? "Studio keeps it in your browser's storage, and it appears in Fine-Tune and Deployment. It isn't a file on your computer yet, keep the project in a folder (Explorer) to get files."
                    : "Studio keeps it in your browser's storage, and it appears in Fine-Tune and Deployment. This browser can't write files to a folder; export the model from Deployment to download it.",
                  duration: 10000,
                });
              } else {
                toast.error(`Model "${name}" could not be kept. No project is open.`);
              }
            });
          },
          onModelSaved: ({ path, kind, name }) => {
            // A builder run's folder model is linked to the graph it came from, as a browser one is.
            if (kind === "model") {
              const kept = recordFolderModel({ name, path }, { filename, datasetName, context: runContext });
              // Score it on the rows it used, as a model kept in this browser is, so Compare models and the Errors tab have this run's evaluation. The file is read back from the
              // folder and registered in this browser once (the same copy Deployment makes; the same content is never registered twice).
              const folder = rootDirHandleRef.current;
              if (data && !data.pull && runProjectId && folder) {
                const sources = modelSources({ filename, datasetName, context: runContext });
                void scoreFolderModel({
                  folder,
                  path,
                  projectId: runProjectId,
                  name,
                  records: data.records,
                  headers: data.headers,
                  inputs: [sources.graph?.id, sources.dataset?.id, sources.version?.id].filter((id): id is string => !!id),
                  modelInputs: kept ? [kept.id] : [],
                  targetColumn: sources.targetColumn,
                  metadata: { ...(sources.graph ? { modelGraphId: sources.graph.id } : {}), ...(sources.dataset ? { datasetAssetId: sources.dataset.id } : {}) },
                }).then((result) => appendTerminal(`[info] ${result.message}`));
              }
              // A project whose folder holds a portable project keeps the run beside its design too (lib/portable/keepRun.ts). It says nothing when there is no such project.
              if (runProjectId && runContext?.source === "builder") {
                const finished = getRunConsole();
                void import("@/lib/portable/keepRun")
                  .then(({ keepRunInPortableFolder }) => keepRunInPortableFolder({ projectId: runProjectId, context: runContext, artifactPath: path, epochs: finished.epochs, startedAt: finished.startedAt, trainingRunId: kept?.id ?? null }))
                  .then((result) => {
                    if (result.kind === "kept") appendTerminal(`[info] Kept this run in the portable project: ${result.path}`);
                    else if (result.kind === "skipped") appendTerminal(`[info] This run was not added to the portable project: ${result.reason}`);
                  })
                  .catch(() => undefined);
              }
            }
            logActivity(kind === "model" ? `Saved model "${name}" to disk (${path})` : `Saved checkpoint for "${name}" (${path})`);
            toast.success(kind === "model" ? `Model "${name}" saved to disk` : `Checkpoint saved for "${name}"`);
            // Saved models changed: Deployment and the Builder rescan.
            void (async () => {
              if (rootDirHandleRef.current) publishSavedModels(await listSavedModels(rootDirHandleRef.current));
            })();
          },
          onDone: () => {
            setIsRunning(false);
            setRunner(null);
            finishRunRecord();
            void Promise.resolve(data?.release?.()).catch(() => undefined);
            // Training a model is not deploying it: "Models deployed" counts publishes (see Deployment).
            if (sawTraining) logActivity(`Trained a model (${filename})`);
            appendOutput({ kind: "line", text: "─── Run complete ───" });
            endTerminalRun();
          },
        },
        isTS,
        filename,
        diskHandles ?? (checkpointHandles ? { modelsDirHandle: null, checkpointsDirHandle: checkpointHandles } : null),
      );
    },
    [tfjsRunCode, tfjsStatus, getOrCreateModelDirs, startRunRecord, datasetForRun, appendTerminal, appendOutput, answerTerminal, finishRunRecord, endTerminalRun, showDock, setRunner],
  );

  // Python: Pyodide in a worker, or the attached Jupyter kernel.
  const runPythonCode = useCallback(
    async (code: string, cmd: string, filename = "script.py", runDataset?: RunDataset | null, source: "run" | "terminal" = "run") => {
      const refuse = (message: string) => {
        answerTerminal(cmd, message);
        showDock("terminal");
      };
      if (pyodideStatus === "running") return refuse(`${pythonRuntimeLabel} is busy with another run. Wait for it to finish or stop it first.`);
      if (pyodideStatus === "loading") return refuse("Python runtime is loading. Try again in a moment.");
      if (pyodideStatus === "error") return refuse(`[error] ${pythonRuntimeLabel} runtime is unavailable`);

      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setIsRunning(true);
      setRunner("pyodide");
      startRunRecord("python", cmd, filename, source);
      beginRun("python", cmd, getActiveProjectId());

      let data: RunDataset | null = null;
      try {
        data = await datasetForRun(runDataset);
      } catch (error) {
        appendTerminal(`[warn] the dataset could not be read: ${error instanceof Error ? error.message : String(error)}`);
      }
      // Browser database credentials are never copied into code sent to an external kernel. A remote
      // run gets only the in-memory rows; Pyodide can keep using the same-origin batch endpoint.
      const datasetAccessPreamble =
        pythonRuntimeKind === "remote"
          ? [
              'dataSourceToken = ""',
              'dataServerDatasetId = ""',
              "async def dlway_dataset_batch(limit=1000, offset=0):",
              "    records = hubData[int(offset):int(offset) + int(limit)]",
              "    next_offset = int(offset) + len(records)",
              "    return {'headers': dataHeaders, 'records': records, 'rows': [], 'nextOffset': next_offset if next_offset < len(hubData) else None}",
              "async def dlway_load_dataset_rows(limit=1000, offset=0):",
              "    return (await dlway_dataset_batch(limit, offset)).get('records', [])",
            ]
          : [
              `dataSourceToken = ${JSON.stringify(data?.databaseToken || "")}`,
              `dataServerDatasetId = ${JSON.stringify(data?.serverDatasetId || "")}`,
              "async def dlway_dataset_batch(limit=1000, offset=0):",
              "    if not dataSourceToken:",
              "        return {'headers': dataHeaders, 'records': hubData, 'rows': [], 'nextOffset': None}",
              "    from js import fetch, Object",
              "    from pyodide.ffi import to_js",
              "    payload = {'token': dataSourceToken, 'limit': int(limit), 'offset': int(offset), 'format': 'json'}",
              "    response = await fetch('/api/studio/database/datasets/batch', to_js({'method': 'POST', 'headers': {'Content-Type': 'application/json'}, 'body': __dlway_json.dumps(payload)}, dict_converter=Object.fromEntries))",
              "    text = await response.text()",
              "    return __dlway_json.loads(str(text))",
              "async def dlway_load_dataset_rows(limit=1000, offset=0):",
              "    batch = await dlway_dataset_batch(limit, offset)",
              "    return batch.get('records', [])",
            ];
      const dataPreamble = data
        ? [
            "import json as __dlway_json",
            `hubData = __dlway_json.loads(${JSON.stringify(JSON.stringify(data.records))})`,
            `dataHeaders = __dlway_json.loads(${JSON.stringify(JSON.stringify(data.headers))})`,
            `dataName = ${JSON.stringify(data.name)}`,
            `dataQueryBacked = ${data.queryBacked ? "True" : "False"}`,
            ...datasetAccessPreamble,
            "",
          ].join("\n")
        : [
            "hubData = []",
            "dataHeaders = []",
            'dataName = ""',
            "dataQueryBacked = False",
            'dataSourceToken = ""',
            'dataServerDatasetId = ""',
            "async def dlway_dataset_batch(limit=1000, offset=0):",
            "    return {'headers': dataHeaders, 'records': hubData, 'rows': [], 'nextOffset': None}",
            "async def dlway_load_dataset_rows(limit=1000, offset=0):",
            "    return hubData",
            "",
          ].join("\n");
      if (data) appendTerminal(`[info] hubData loaded: ${data.records.length} rows from "${data.name}"`);

      pyodideRunCode(dataPreamble + code, {
        onOutput: (text) => {
          appendOutput({ kind: "line", text });
          appendTerminal(text);
        },
        onError: (text) => {
          appendOutput({ kind: "line", text });
          appendTerminal(text);
        },
        onImage: (base64) => {
          appendOutput({ kind: "figure", data: base64, mime: "image/png" });
          appendTerminal("[image] a figure was drawn. It is in the Output tab");
        },
        onDone: () => {
          setIsRunning(false);
          setRunner(null);
          finishRunRecord();
          logActivity(`Ran ${filename}`);
          appendOutput({ kind: "line", text: "─── Run complete ───" });
          endTerminalRun();
        },
      });
    },
    [pyodideRunCode, pyodideStatus, pythonRuntimeKind, pythonRuntimeLabel, startRunRecord, datasetForRun, appendTerminal, appendOutput, answerTerminal, finishRunRecord, endTerminalRun, showDock, setRunner],
  );

  const installPythonPackages = useCallback(
    (cmd: string, packages: string[], from: "terminal" | "packages" = "terminal") => {
      if (pyodideStatus === "loading") return answerTerminal(cmd, "Python runtime is loading. Try again in a moment.");
      if (pyodideStatus === "error") return answerTerminal(cmd, `[error] ${pythonRuntimeLabel} runtime is unavailable`);
      if (packages.length === 0) return answerTerminal(cmd, "pip: no packages requested");
      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`, `pip: installing ${packages.length} package(s)...`]);
      if (from === "terminal") showDock("terminal");
      setIsRunning(true);
      setPipPackages((prev) => [...prev.filter((pkg) => !packages.includes(pkg.name)), ...packages.map((name) => ({ name, state: "installing" as const }))]);
      void pyodideInstallPackages(packages, { onOutput: appendTerminal, onError: appendTerminal })
        .then((result) => {
          setIsRunning(false);
          setPipPackages((prev) => prev.map((pkg) => (packages.includes(pkg.name) ? { ...pkg, state: result.installed.includes(pkg.name) || result.installed.length === packages.length ? "installed" : "failed" } : pkg)));
          setTerminalLines((prev) => [...prev, result.installed.length > 0 ? `Successfully installed ${result.installed.join(", ")}` : "No packages were installed", PROMPT_LINE]);
          // Asked for outside the terminal, the outcome is said where the person is.
          if (from === "packages") {
            if (result.installed.length > 0) toast.success(`Installed ${result.installed.join(", ")}`, { description: "Run the file again to use them." });
            else toast.error("No packages were installed. The terminal says why.");
          }
        })
        .catch((reason) => {
          setIsRunning(false);
          setPipPackages((prev) => prev.map((pkg) => (packages.includes(pkg.name) ? { ...pkg, state: "failed" } : pkg)));
          const message = reason instanceof Error ? reason.message.split("\n")[0] : String(reason);
          setTerminalLines((prev) => [...prev, `[error] pip install failed: ${message}`, ...(prev[prev.length - 1] === PROMPT_LINE ? [] : [PROMPT_LINE])]);
          if (from === "packages") toast.error("pip install failed", { description: message });
        });
    },
    [pyodideInstallPackages, pyodideStatus, pythonRuntimeLabel, answerTerminal, appendTerminal, showDock],
  );

  // Stop: ends the worker (and starts a fresh one), or interrupts the kernel.
  const stopActiveRun = useCallback(() => {
    const runner = activeRunnerRef.current;
    if (!runner) return;
    if (runner === "tfjs") stopTFJS();
    else if (runner === "pyodide") stopPyodide();
    else stopJSSandbox();
    setRunner(null);
    setIsRunning(false);
    finishRunRecord(true);
    appendOutput({ kind: "line", text: "■ Stopped by user" });
    setTerminalLines((prev) => [...prev.slice(0, -1), "■ Stopped by user", PROMPT_LINE]);
  }, [stopTFJS, stopPyodide, stopJSSandbox, finishRunRecord, appendOutput, setRunner]);

  // ── npm (simulated) ─────────────────────────────────────────────────────────
  const handleNpmCommand = (cmd: string) => {
    const latestFiles = syncEditorBuffers();
    const parts = cmd.trim().split(/\s+/);
    const sub = parts[1];
    if (sub === "install" || sub === "i") {
      let packages = parts.slice(2).filter((p) => !p.startsWith("-") && p);
      if (packages.length === 0) packages = packageJsonDependencies(latestFiles["package.json"]);
      if (packages.length === 0) return answerTerminal(cmd, "up to date, audited 0 packages");
      setNpmInstalling(true);
      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`, `npm: Resolving ${packages.length} package(s)...`]);
      packages.forEach((pkg, i) => {
        window.setTimeout(() => {
          setTerminalLines((prev) => [...prev.filter((line) => line !== PROMPT_LINE), `  + ${pkg}@latest`]);
          setInstalledNpmPackages((prev) => (prev.some((p) => p.name === pkg) ? prev : [...prev, { name: pkg, version: "latest" }]));
        }, i * 300 + 300);
      });
      window.setTimeout(() => {
        setNpmInstalling(false);
        setTerminalLines((prev) => [
          ...prev.filter((line) => line !== PROMPT_LINE),
          `added ${packages.length} package${packages.length > 1 ? "s" : ""}, and audited ${packages.length + 3} packages in 2.3s`,
          `${packages.length} package${packages.length > 1 ? "s" : ""} are looking for funding`,
          "  run `npm fund` for details",
          "found 0 vulnerabilities",
          PROMPT_LINE,
        ]);
      }, packages.length * 300 + 1000);
    } else if (sub === "run") {
      const scriptName = parts[2];
      if (!scriptName) return answerTerminal(cmd, "npm error Missing script name");
      try {
        const pkg = JSON.parse(latestFiles["package.json"] || "{}");
        const script = pkg?.scripts?.[scriptName];
        if (!script) return answerTerminal(cmd, `npm error Missing script: "${scriptName}"`);
        setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`, `> ${pkg.name || "project"}@${pkg.version || "1.0.0"} ${scriptName}`, `> ${script}`]);
        window.setTimeout(() => handleTerminalCommand(script), 100);
      } catch {
        answerTerminal(cmd, "npm error Could not parse package.json");
      }
    } else if (sub === "list" || sub === "ls") {
      answerTerminal(cmd, projectName, ...installedNpmPackages.map((p) => `├── ${p.name}@${p.version}`));
    } else if (sub === "fund") {
      answerTerminal(cmd, "0 packages are looking for funding");
    } else if (sub === "init") {
      const defaultPkg = `{\n  "name": "${projectName}",\n  "version": "1.0.0",\n  "main": "index.js",\n  "scripts": {\n    "start": "node index.js"\n  }\n}`;
      setFileContents((prev) => ({ ...prev, "package.json": defaultPkg }));
      setFileTree((prev) => addPathToTree(prev, "package.json"));
      answerTerminal(cmd, "Wrote to /workspace/package.json");
    } else {
      answerTerminal(cmd, `npm: Unknown command "${sub || ""}"`);
    }
  };

  const handleNpxCommand = (cmd: string) => {
    const latestFiles = syncEditorBuffers();
    const parts = cmd.trim().split(/\s+/);
    const tool = parts[1];
    if (tool === "tsc") return answerTerminal(cmd, "TypeScript compilation simulated (running in worker via ts.transpileModule)");
    if (tool === "ts-node") {
      const filename = parts[2] || activeFile;
      const code = latestFiles[filename] || latestFiles[activeFile] || "";
      if (!code) return answerTerminal(cmd, `ts-node: Cannot find '${filename}'`);
      const isTF = code.includes("@tensorflow/tfjs") || code.includes("require('tf')") || code.includes('require("@tensorflow');
      if (isTF) void runTFJSCode(code, cmd, { isTS: true, filename, source: "terminal" });
      else void runJavaScript(code, cmd, filename, "terminal");
      return;
    }
    answerTerminal(cmd, `npx: Running ${tool}...`);
  };

  // ── Run the open file ───────────────────────────────────────────────────────
  const runActiveFile = () => {
    if (isRunning) {
      // A shortcut while pip installs: the button says so, and so does this.
      if (activeRunnerRef.current === null) toast.info("Packages are installing, run again when they finish.");
      return;
    }
    bumpCounter("runs");
    const latestFiles = syncEditorBuffers();
    const code = latestFiles[activeFile] || "";
    const ext = extensionOf(activeFile);
    const isTS = ext === "ts" || ext === "tsx";
    if (isTS || ext === "js" || ext === "jsx") {
      const isTF = codeNeedsTFJS(code, activeFile);
      const cmd = isTS ? `ts-node ${activeFile}` : `node ${activeFile}`;
      // A model too big for the browser is worth a word before it starts.
      if (isTF && codeEstimate && codeEstimate.warnings.length > 0) {
        toast.warning(`Model needs ~${(codeEstimate.estimatedVRAMBytes / (1024 * 1024)).toFixed(1)} MB VRAM (${codeEstimate.totalParams.toLocaleString()} params). ${codeEstimate.warnings[0]}`, { duration: 6000 });
      }
      if (isTF) void runTFJSCode(code, cmd, { isTS, filename: activeFile });
      else void runJavaScript(code, cmd, activeFile);
    } else if (ext === "py") {
      setReplMode(false);
      void runPythonCode(code, `python ${activeFile}`, activeFile);
    } else if (ext === "ipynb" && primaryNotebookRef.current) {
      void primaryNotebookRef.current.runAll();
    } else if (ext === "ipynb") {
      // Shown as JSON: its code runs in the terminal, top to bottom.
      try {
        const notebook = extractNotebookCode(code);
        if (notebook.cellCount === 0) {
          toast.info("This notebook has no code cells to run.");
          return;
        }
        setReplMode(false);
        const executable =
          pythonRuntimeKind === "remote"
            ? [
                "__dlway_ipython = get_ipython()",
                ...notebook.cells.flatMap((cell, index) => [
                  `print(${JSON.stringify(`── cell ${index + 1} ──`)})`,
                  `__dlway_cell_result = __dlway_ipython.run_cell(${JSON.stringify(cell)}, store_history=True)`,
                  "if not __dlway_cell_result.success:",
                  `    raise RuntimeError(${JSON.stringify(`Notebook stopped in cell ${index + 1}.`)})`,
                ]),
              ].join("\n")
            : notebook.code;
        void runPythonCode(executable, `jupyter run ${activeFile} (${notebook.cellCount} code cells)`, activeFile);
      } catch {
        toast.error("The notebook file is not valid Jupyter JSON.");
      }
    } else {
      toast.info(`No runner for .${ext} files. Try 'node' or 'python' in the terminal.`);
    }
  };

  // ── The terminal ────────────────────────────────────────────────────────────
  const handleTerminalCommand = (cmd: string) => {
    const c = cmd.trim();
    setTerminalInput("");
    if (!c) return;
    const latestFiles = syncEditorBuffers();
    const pipPackagesRequested = extractPipInstallPackages(c, latestFiles);
    setTermHistory((prev) => [c, ...prev.slice(0, 99)]);
    setTermHistoryIndex(-1);

    if (c === "clear" || c === "cls") {
      setTerminalLines([PROMPT_LINE]);
    } else if (pipPackagesRequested) {
      installPythonPackages(c, pipPackagesRequested);
    } else if (c === "python" || c === "python3") {
      if (pyodideStatus === "loading") return answerTerminal(c, "Python runtime is loading. Try again in a moment.");
      if (pyodideStatus === "error") return answerTerminal(c, `[error] ${pythonRuntimeLabel} runtime is unavailable`);
      setReplMode(true);
      setReplPendingBlock([]);
      setReplContinuation(false);
      setReplHistory([]);
      setReplHistoryIndex(-1);
      setTerminalLines((prev) => [
        ...prev.slice(0, -1),
        `$ ${c}`,
        pythonRuntimeKind === "remote" ? `Python (remote Jupyter · ${pythonRuntimeLabel})` : "Python 3.11.3 (Pyodide 0.26.4, WebAssembly)",
        'Type "help", "copyright", "credits" or "license" for more information.',
        ">>>",
      ]);
    } else if (c.startsWith("python ") || c.startsWith("python3 ")) {
      const filename = c.split(" ").slice(1).join(" ").trim();
      const code = latestFiles[filename];
      if (!code && filename) answerTerminal(c, `python: can't open file '${filename}': No such file`);
      else void runPythonCode(code || "", c, filename || "script.py", undefined, "terminal");
    } else if (c === "node" || c === "ts-node") {
      runActiveFile();
    } else if (c.startsWith("node ") || c.startsWith("ts-node ")) {
      const isTS = c.startsWith("ts-node ");
      const filename = c.split(/\s+/)[1];
      // The path as typed, then under src/.
      const resolvedFile = latestFiles[filename] ? filename : `src/${filename}`;
      const code = latestFiles[resolvedFile];
      if (!code) answerTerminal(c, `${isTS ? "ts-node" : "node"}: cannot find '${filename}'`);
      else if (codeNeedsTFJS(code, resolvedFile)) void runTFJSCode(code, c, { isTS, filename: resolvedFile, source: "terminal" });
      else void runJavaScript(code, c, resolvedFile, "terminal");
    } else if (c.startsWith("npm ") || c === "npm") {
      handleNpmCommand(c);
    } else if (c.startsWith("npx ")) {
      handleNpxCommand(c);
    } else if (c === "ls" || c === "dir") {
      const entries: string[] = [];
      const list = (items: FileItem[], prefix = "") =>
        items.forEach((item) => {
          entries.push(prefix + baseName(item.name) + (item.type === "folder" ? "/" : ""));
          if (item.type === "folder" && item.children) list(item.children, `${prefix}  `);
        });
      list(fileTree);
      answerTerminal(c, ...entries);
    } else if (c.startsWith("cat ")) {
      const fileName = c.substring(4).trim();
      const content = latestFiles[fileName];
      answerTerminal(c, content !== undefined ? content : `cat: ${fileName}: No such file`);
    } else if (c === "pwd") {
      answerTerminal(c, `/workspace/${projectName}`);
    } else if (c.startsWith("echo ")) {
      answerTerminal(c, c.slice(5));
    } else if (c === "help") {
      answerTerminal(
        c,
        "Available commands:",
        "  node <file>: Run a JavaScript file",
        "  ts-node <file>: Run a TypeScript file (auto-transpiled)",
        "  npm install: Install packages from package.json",
        "  npm install <pkg>: Install a specific package",
        "  npm run <script>: Run a package.json script",
        `  python: Start Python REPL (${pythonRuntimeKind === "remote" ? pythonRuntimeLabel : "Pyodide"})`,
        "  python <file>: Run a Python file",
        `  pip install <pkg>: Install into ${pythonRuntimeKind === "remote" ? "the remote kernel" : "Pyodide"}`,
        "  pip install -r <file>. Install Python requirements",
        "  ls: List files",
        "  cat <file>: Show file contents",
        "  pwd: Show current directory",
        "  clear: Clear terminal",
      );
    } else if (c === "version" || c === "node --version" || c === "node -v") {
      answerTerminal(c, "v20.11.0 (browser sandbox)");
    } else if (c === "npm --version" || c === "npm -v") {
      answerTerminal(c, "10.2.4");
    } else if (c === "tsc --version") {
      answerTerminal(c, "Version 5.4.5");
    } else {
      answerTerminal(c, `bash: ${c.split(" ")[0]}: command not found. Type 'help' for available commands.`);
    }
  };

  // ── The Python REPL ─────────────────────────────────────────────────────────
  const replCallbacks = {
    onOutput: (text: string) =>
      setTerminalLines((prev) => {
        const last = prev[prev.length - 1];
        return [...(last === ">>>" || last === "..." ? prev.slice(0, -1) : prev), text, ">>>"];
      }),
    onError: (text: string) =>
      setTerminalLines((prev) => {
        const last = prev[prev.length - 1];
        return [...(last === ">>>" || last === "..." ? prev.slice(0, -1) : prev), text, ">>>"];
      }),
    onDone: () => setTerminalLines((prev) => (prev[prev.length - 1] === ">>>" || prev[prev.length - 1] === "..." ? prev : [...prev, ">>>"])),
  };

  const runReplLine = (line: string) => {
    const trimmed = line.trim();
    if (trimmed === "exit()" || trimmed === "quit()") {
      setReplMode(false);
      setReplPendingBlock([]);
      setReplContinuation(false);
      setTerminalLines((prev) => [...prev.slice(0, -1), `>>> ${line}`, PROMPT_LINE]);
      setTerminalInput("");
      return;
    }
    if (trimmed) {
      setReplHistory((prev) => [trimmed, ...prev.slice(0, 99)]);
      setReplHistoryIndex(-1);
    }
    setTerminalLines((prev) => [...prev.slice(0, -1), `${replContinuation ? "..." : ">>>"} ${line}`]);
    setTerminalInput("");

    if (replContinuation) {
      if (trimmed === "") {
        const fullCode = replPendingBlock.join("\n");
        setReplPendingBlock([]);
        setReplContinuation(false);
        if (fullCode.trim()) pyodideRunCode(fullCode, replCallbacks);
        else setTerminalLines((prev) => [...prev, ">>>"]);
      } else {
        setReplPendingBlock((prev) => [...prev, line]);
        setTerminalLines((prev) => [...prev, "..."]);
      }
      return;
    }
    if (!trimmed) {
      setTerminalLines((prev) => [...prev, ">>>"]);
      return;
    }
    const startsBlock = trimmed.endsWith(":") && /^(def |class |if |elif |else|for |while |with |try|except|finally|async )/.test(trimmed);
    if (startsBlock) {
      setReplPendingBlock([line]);
      setReplContinuation(true);
      setTerminalLines((prev) => [...prev, "..."]);
      return;
    }
    // An expression's value is printed, as a real REPL does.
    pyodideRunCode(`try:\n    _repl_result = ${line}\n    if _repl_result is not None:\n        print(repr(_repl_result))\nexcept SyntaxError:\n    exec(compile(${JSON.stringify(line)}, "<stdin>", "exec"))`, replCallbacks);
  };

  const onTerminalKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      if (replMode) runReplLine(terminalInput);
      else handleTerminalCommand(terminalInput);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const history = replMode ? replHistory : termHistory;
      const index = replMode ? replHistoryIndex : termHistoryIndex;
      const next = event.key === "ArrowUp" ? Math.min(index + 1, history.length - 1) : Math.max(index - 1, -1);
      if (replMode) setReplHistoryIndex(next);
      else setTermHistoryIndex(next);
      setTerminalInput(next === -1 ? "" : (history[next] ?? ""));
    } else if (event.key === "d" && event.ctrlKey && replMode) {
      event.preventDefault();
      setReplMode(false);
      setReplContinuation(false);
      setReplPendingBlock([]);
      setTerminalLines((prev) => [...prev.slice(0, -1), PROMPT_LINE]);
    } else if (event.key === "c" && event.ctrlKey && !window.getSelection()?.toString()) {
      setTerminalInput("");
      if (isRunning) stopActiveRun();
    }
  };

  const focusTerminal = () => {
    showDock("terminal");
    window.setTimeout(() => termInputRef.current?.focus(), 30);
  };

  // ── The dataset snippet ─────────────────────────────────────────────────────
  const snippetFor = snippetLanguage(activeFile);
  const insertDataSnippet = async () => {
    const language = snippetLanguage(activeFile);
    if (!language) return;
    const dataset = await snippetDataset().catch(() => null);
    if (!dataset) {
      toast.error("The dataset could not be read for the snippet.");
      return;
    }
    const snippet = hubDataSnippet(dataset, language);
    const editor = primaryEditorRef.current;
    const position = editor?.getPosition?.();
    if (editor && position) {
      editor.executeEdits("insert-data-snippet", [{ range: { startLineNumber: position.lineNumber, startColumn: position.column, endLineNumber: position.lineNumber, endColumn: position.column }, text: snippet }]);
      editor.focus();
      toast.success(`Snippet inserted, every run declares ${dataset.name} as hubData`);
    } else {
      void navigator.clipboard?.writeText(snippet);
      toast.success("Snippet copied to the clipboard");
    }
  };

  // ── Monaco ──────────────────────────────────────────────────────────────────
  // The colour theme the person chose for the Explorer, or the Studio's own for its light or dark mode.
  const monacoTheme = resolveExplorerTheme(appearance.theme, resolvedTheme).theme.id;
  const monacoOptions = useMemo(
    () => ({
      fontSize: editorSettings?.fontSize ?? 16,
      lineHeight: Math.round((editorSettings?.fontSize ?? 16) * 1.55),
      fontFamily: editorSettings?.fontFamily ?? "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Consolas', monospace",
      fontLigatures: true,
      minimap: { enabled: editorSettings?.minimap ?? true, renderCharacters: false, scale: 1 },
      scrollBeyondLastLine: false,
      lineNumbers: (editorSettings?.lineNumbers ?? "on") as "on" | "off",
      tabSize: editorSettings?.tabSize ?? 4,
      wordWrap: (editorSettings?.wordWrap ?? "off") as "on" | "off",
      renderWhitespace: "selection" as const,
      cursorStyle: "line" as const,
      cursorBlinking: (editorSettings?.cursorBlinking ?? "smooth") as "smooth" | "blink" | "solid" | "expand" | "phase",
      renderLineHighlight: (editorSettings?.renderLineHighlight ?? "line") as "none" | "gutter" | "line" | "all",
      smoothScrolling: true,
      cursorSmoothCaretAnimation: "on" as const,
      bracketPairColorization: { enabled: true },
      guides: { indentation: true, bracketPairs: false },
      padding: { top: 10, bottom: 10 },
      formatOnPaste: editorSettings?.formatOnPaste ?? true,
      quickSuggestions: editorSettings?.autoComplete ?? true,
      quickSuggestionsDelay: editorSettings?.suggestionDelay ?? 300,
      suggest: { showKeywords: true, showSnippets: true },
      parameterHints: { enabled: editorSettings?.autoComplete ?? true },
      codeLens: true,
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
      overviewRulerBorder: false,
    }),
    [editorSettings],
  );

  const beforeMount = useCallback<BeforeMount>((monaco) => {
    defineExplorerThemes(monaco);
    quietMonacoCancellations();
  }, []);

  // What Monaco and the Python check report, for every open project file.
  const collectProblems = useCallback(() => {
    const monaco = getMonacoInstance();
    if (!monaco) return;
    const files = fileContentsRef.current;
    const next: Problem[] = [];
    for (const model of monaco.editor.getModels()) {
      const path = String(model.uri.path ?? "").replace(/^\//, "");
      if (files[path] === undefined) continue;
      for (const marker of monaco.editor.getModelMarkers({ resource: model.uri })) {
        const severity = marker.severity === monaco.MarkerSeverity.Error ? "error" : marker.severity === monaco.MarkerSeverity.Warning ? "warning" : null;
        if (!severity) continue;
        next.push({ path, line: marker.startLineNumber, col: marker.startColumn, message: marker.message, severity, source: marker.owner === "pyodide-syntax" ? "python" : marker.source || marker.owner });
      }
    }
    next.sort((a, b) => a.path.localeCompare(b.path) || (a.severity === b.severity ? a.line - b.line : a.severity === "error" ? -1 : 1));
    setProblems((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  const trackPane = (pane: PaneId, editor: Parameters<OnMount>[0]) => {
    editor.onDidChangeCursorSelection((event) => {
      const selection = event.selection;
      const model = editor.getModel();
      setCursorPosition(pane, {
        line: selection.positionLineNumber,
        col: selection.positionColumn,
        selected: model && !selection.isEmpty() ? model.getValueInRange(selection).length : 0,
      });
    });
    editor.onDidFocusEditorText(() => setFocusedPane(pane));
  };

  const handlePrimaryMount: OnMount = (editor, monaco) => {
    primaryEditorRef.current = editor;
    // A notebook takes this editor's place; a disposed editor answers "" to getValue, so it is forgotten.
    editor.onDidDispose(() => {
      if (primaryEditorRef.current === editor) primaryEditorRef.current = null;
    });
    editorRefCallback?.(editor);
    // The extension system registers themes, formatters and tokenizers against this namespace.
    setMonacoInstance(monaco);
    applyExtensionEffects(monaco);
    trackPane("primary", editor);
    // Markers are global to Monaco: one listener for the page, however often the editor remounts.
    markerListenerRef.current?.dispose();
    markerListenerRef.current = monaco.editor.onDidChangeMarkers(() => collectProblems());
    collectProblems();

    // Python has no language server here, so its one real diagnostic is a syntax check by the
    // running Pyodide worker, debounced and turned into Monaco markers. Monaco keeps this listener
    // on whichever model is attached as tabs change.
    let syntaxCheckTimer: ReturnType<typeof setTimeout> | null = null;
    editor.onDidChangeModelContent(() => {
      const model = editor.getModel();
      if (!model || model.getLanguageId() !== "python") return;
      if (syntaxCheckTimer) clearTimeout(syntaxCheckTimer);
      syntaxCheckTimer = setTimeout(() => {
        // Never contend with a run for the single-threaded worker.
        if (pyodideStatusRef.current !== "ready") return;
        const src = model.getValue();
        void pyodideCheckSyntax(src).then((result) => {
          // The model or its text may have moved on during the round trip.
          if (editor.getModel() !== model || model.getValue() !== src) return;
          monaco.editor.setModelMarkers(
            model,
            "pyodide-syntax",
            result ? [{ startLineNumber: result.line, startColumn: result.col, endLineNumber: result.line, endColumn: result.col + 1, message: result.message, severity: monaco.MarkerSeverity.Error }] : [],
          );
        });
      }, 600);
    });
  };

  const handleSplitMount: OnMount = (editor) => {
    splitEditorRef.current = editor;
    editor.onDidDispose(() => {
      if (splitEditorRef.current === editor) splitEditorRef.current = null;
    });
    trackPane("split", editor);
  };

  useEffect(() => () => markerListenerRef.current?.dispose(), []);

  // ── Studio events ───────────────────────────────────────────────────────────
  // Effect events: the listeners are registered once and always reach the latest state.
  const onStudioEvent = useEffectEvent(async (name: string, event: Event) => {
    const detail = (event as CustomEvent).detail;
    switch (name) {
      case "studio:saveFile":
        return void saveFile();
      case "studio:saveAll":
        return void saveAllFiles();
      case "studio:runCode":
        return runActiveFile();
      case "studio:runGeneratedCode": {
        // Model Builder hands over the exact source it just generated, so a switch between
        // generated_model.js and .py cannot race with Train.
        const run = detail as { code?: unknown; filename?: unknown; dataset?: RunDataset | null; extras?: RunExtras } | undefined;
        if (isRunning || activeRunnerRef.current) {
          toast.info("A run is already in progress.");
          void Promise.resolve(run?.dataset?.release?.()).catch(() => undefined);
          return;
        }
        if (typeof run?.code !== "string" || typeof run.filename !== "string") return;
        const extension = extensionOf(run.filename);
        if (extension === "py") {
          setReplMode(false);
          return void runPythonCode(run.code, `python ${run.filename}`, run.filename, run.dataset);
        }
        if (["js", "jsx", "ts", "tsx"].includes(extension)) return void runTFJSCode(run.code, `node ${run.filename}`, { isTS: extension === "ts" || extension === "tsx", filename: run.filename, runDataset: run.dataset, runExtras: run.extras });
        return;
      }
      case "studio:toggleTerminal":
        return setDock((current) => (current.open && current.tab === "terminal" ? { ...current, open: false } : { ...current, open: true, tab: "terminal" }));
      case "studio:clearTerminal":
        return setTerminalLines([PROMPT_LINE]);
      case "studio:toggleSplit":
        return toggleSplit();
      case "studio:newFile":
      case "studio:newFolder":
        setSideOpen(true);
        if (showSearch || showSourceControl) requestOpenView({ view: "code" });
        return setCreateRequest({ kind: name === "studio:newFile" ? "file" : "folder", nonce: Date.now() });
      case "studio:closeTab":
        return closeTab(activeFile);
      case "studio:openFile": {
        // Quick open and Source Control ask for a file.
        const path = detail?.path as string | undefined;
        if (path && fileContentsRef.current[path] !== undefined) openFile(path);
        return;
      }
      case "studio:closeProject":
        return closeProject();
      case "studio:requestSavedModels": {
        // Deployment and the Builder ask for the project's saved models. Only this view holds the folder.
        takePendingEditorRequests();
        publishSavedModels(rootDirHandleRef.current ? await listSavedModels(rootDirHandleRef.current) : []);
        return;
      }
      case "studio:requestModelArtifact": {
        // Deployment asks for one model's full artifact, weights included.
        takePendingEditorRequests();
        const path = detail?.path as string | undefined;
        if (!path) return;
        publishModelArtifact(path, rootDirHandleRef.current ? await readModelArtifact(rootDirHandleRef.current, path) : null);
        return;
      }
      case "studio:requestDiskHandles":
        // Fine-Tune trains in its own TF.js worker but keeps results the way any run does.
        takePendingEditorRequests();
        return publishDiskHandles(await getOrCreateModelDirs());
      case "studio:writeProjectManifest": {
        // The browser's manifest is mirrored to the folder, without handing others the folder handle.
        const project = detail?.project as { id?: string } | undefined;
        if (!project?.id || project.id !== getActiveProjectId() || !rootDirHandleRef.current) return;
        const folder = rootDirHandleRef.current;
        queueFolderRecords(folder, project.id);
        try {
          const metadataDir = await folder.getDirectoryHandle(".dlway", { create: true });
          const writable = await (await metadataDir.getFileHandle("project.json", { create: true })).createWritable();
          await writable.write(JSON.stringify(project, null, 2));
          await writable.close();
        } catch {
          // Permission can be revoked after a folder is opened; the browser manifest stands.
        }
        return;
      }
      case "studio:writeDeployment": {
        // A deployment's files go into the project folder under deploy/<name>/ (lib/deploy/publish/projectFolder.ts), so the person's own source
        // control and CI pick them up. The folder is replaced as a whole: what it holds is exactly the release written. The weights are binary, which
        // the text-only applyFileChanges path cannot carry, so the editor, the one owner of the folder handle, writes them itself.
        const write = detail as { projectId?: string; folder?: string; files?: { path: string; blob: Blob }[]; acknowledge?: (error?: string, wrote?: string) => void } | undefined;
        const folder = write?.folder?.replace(/[^a-zA-Z0-9._-]/g, "_");
        if (!write?.acknowledge) return;
        if (!write.projectId || write.projectId !== getActiveProjectId() || !folder || !write.files) return write.acknowledge("The request was not for the open project.");
        if (!rootDirHandleRef.current) return write.acknowledge("No project folder is open. Open one in the Explorer to write the files into it.");
        try {
          const deployDir = await rootDirHandleRef.current.getDirectoryHandle("deploy", { create: true });
          try {
            await deployDir.removeEntry(folder, { recursive: true });
          } catch {
            // Nothing there yet.
          }
          const target = await deployDir.getDirectoryHandle(folder, { create: true });
          for (const file of write.files) {
            const parts = file.path.split("/");
            if (parts.some((part) => !/^[A-Za-z0-9._-]+$/.test(part) || part === "." || part === "..")) throw new Error(`"${file.path}" is not a path this can write.`);
            let dir = target;
            for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
            const writable = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
            await file.blob.stream().pipeTo(writable);
          }
          write.acknowledge(undefined, `deploy/${folder}`);
        } catch (error) {
          handleDiskAccessLost(error);
          write.acknowledge(error instanceof Error ? error.message : "The files could not be written.");
        }
        return;
      }
      case "studio:writeVisualization": {
        // Dashboard visualizations go to .dlway/visualizations/ the same way (lib/dashboard-store.ts).
        const write = detail as { projectId?: string; fileName?: string; content?: string } | undefined;
        const fileName = write?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
        if (!write?.projectId || write.projectId !== getActiveProjectId() || !fileName || write.content == null || !rootDirHandleRef.current) return;
        try {
          const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(".dlway", { create: true });
          const visualsDir = await metadataDir.getDirectoryHandle("visualizations", { create: true });
          const writable = await (await visualsDir.getFileHandle(fileName, { create: true })).createWritable();
          await writable.write(write.content);
          await writable.close();
        } catch {
          // The project asset in the browser stands.
        }
        return;
      }
      case "studio:writeDataset": {
        // Large PrepFlow materializations are mirrored to .dlway/datasets/<project>/ (lib/dataHub/materialize.ts).
        // OPFS stays the store reads go through; this copy is a backup, so a failure is silent.
        const write = detail as { projectId?: string; fileName?: string; blob?: Blob } | undefined;
        const projectId = write?.projectId?.replace(/[^a-zA-Z0-9._-]/g, "_");
        const fileName = write?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
        if (!projectId || !fileName || !write?.blob || !rootDirHandleRef.current) return;
        try {
          const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(".dlway", { create: true });
          const datasetsDir = await metadataDir.getDirectoryHandle("datasets", { create: true });
          const projectDir = await datasetsDir.getDirectoryHandle(projectId, { create: true });
          const writable = await (await projectDir.getFileHandle(fileName, { create: true })).createWritable();
          // Streamed: materialized datasets can be large (lib/dataHub/storage.ts).
          await write.blob.stream().pipeTo(writable);
        } catch {
          // OPFS remains the authoritative copy.
        }
        return;
      }
      case "studio:deleteDataset": {
        // The mirror's cleanup, when a materialized dataset with a disk copy is deleted (DataHub.tsx).
        const removal = detail as { projectId?: string; fileName?: string } | undefined;
        const projectId = removal?.projectId?.replace(/[^a-zA-Z0-9._-]/g, "_");
        const fileName = removal?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
        if (!projectId || !fileName || !rootDirHandleRef.current) return;
        try {
          const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(".dlway", { create: true });
          const datasetsDir = await metadataDir.getDirectoryHandle("datasets", { create: true });
          await (await datasetsDir.getDirectoryHandle(projectId, { create: true })).removeEntry(fileName);
        } catch {
          // Already gone, or permission revoked.
        }
        return;
      }
      case "studio:applyFileChanges": {
        // Source Control applies a checkout, a discard or a pull; Copilot its edits.
        const { files, deletions, projectId, skipDisk, acknowledge } = detail as { files: Record<string, string>; deletions?: string[]; projectId?: string; skipDisk?: boolean; acknowledge?: (error?: string) => void };
        if (projectId && projectId !== getActiveProjectId()) {
          acknowledge?.("Destination project changed.");
          return;
        }
        try {
          let tree = fileTree;
          const nextContents = { ...fileContentsRef.current };
          const nextOriginals = { ...originalContentsRef.current };
          for (const [path, content] of Object.entries(files || {})) {
            nextContents[path] = content;
            nextOriginals[path] = content;
            tree = addPathToTree(tree, path);
            if (!skipDisk && rootDirHandleRef.current && !(await writeFileToDisk(path, content))) throw new Error(`Failed to save ${path} to disk.`);
          }
          for (const path of deletions || []) {
            delete nextContents[path];
            delete nextOriginals[path];
            tree = removePathFromTree(tree, path);
            if (!skipDisk && rootDirHandleRef.current && !(await deleteFromDisk(path))) throw new Error(`Failed to delete ${path} from disk.`);
          }
          if (projectId && projectId !== getActiveProjectId()) throw new Error("Destination project changed while saving.");
          setFileTree(tree);
          setFileContents(nextContents);
          setOriginalContents(nextOriginals);
          setOpenTabs((prev) => prev.filter((tab) => nextContents[tab] !== undefined));
          if (nextContents[activeFile] === undefined) {
            const remaining = openTabs.filter((tab) => tab !== activeFile && nextContents[tab] !== undefined);
            setActiveFile(remaining[remaining.length - 1] || Object.keys(nextContents)[0] || "");
          }
          acknowledge?.();
        } catch (error) {
          acknowledge?.(error instanceof Error ? error.message : "File application failed.");
        }
        return;
      }
      case "studio:autoSave": {
        // The Auto Save extension: a quiet flush, no toasts.
        const contents = fileContentsRef.current;
        const modified = Object.keys(contents).filter((file) => contents[file] !== originalContentsRef.current[file]);
        if (modified.length === 0) return;
        modified.forEach((file) => void writeFileToDisk(file, contents[file]));
        setOriginalContents({ ...contents });
        return;
      }
    }
  });

  useEffect(() => {
    const names = [
      "studio:saveFile",
      "studio:saveAll",
      "studio:runCode",
      "studio:runGeneratedCode",
      "studio:toggleTerminal",
      "studio:clearTerminal",
      "studio:toggleSplit",
      "studio:newFile",
      "studio:newFolder",
      "studio:closeTab",
      "studio:openFile",
      "studio:applyFileChanges",
      "studio:closeProject",
      "studio:requestSavedModels",
      "studio:requestModelArtifact",
      "studio:requestDiskHandles",
      "studio:writeProjectManifest",
      "studio:writeVisualization",
      "studio:writeDeployment",
      "studio:writeDataset",
      "studio:deleteDataset",
      "studio:autoSave",
    ];
    const listeners = names.map((name) => [name, (event: Event) => void onStudioEvent(name, event)] as const);
    for (const [name, listener] of listeners) window.addEventListener(name, listener);
    // What was asked for while this editor was not listening (it mounts on first need). Answered as
    // the events would have been: after this effect, not inside it.
    const pending = takePendingEditorRequests();
    queueMicrotask(() => {
      if (pending.models) void onStudioEvent("studio:requestSavedModels", new CustomEvent("studio:requestSavedModels"));
      if (pending.handles) void onStudioEvent("studio:requestDiskHandles", new CustomEvent("studio:requestDiskHandles"));
      for (const path of pending.artifacts) void onStudioEvent("studio:requestModelArtifact", new CustomEvent("studio:requestModelArtifact", { detail: { path } }));
    });
    return () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener);
    };
  }, []);

  // A models list asked for before the folder was connected (a reload reconnects a moment after
  // mount, and a folder can be connected any time) is answered again once it is.
  useEffect(() => {
    if (!hasDiskAccess || !savedModelsWatched()) return;
    void (async () => {
      if (rootDirHandleRef.current) publishSavedModels(await listSavedModels(rootDirHandleRef.current));
    })();
  }, [hasDiskAccess]);

  // Projects asked for from the Projects view (lib/studio/projectRequests.ts), deleted, renamed, or
  // whose folder went missing.
  const onProjectEvent = useEffectEvent((name: string, event: Event | null) => {
    if (name === PROJECT_REQUEST_EVENT) {
      const taken = takeProjectRequest();
      if (!taken) return;
      const { request, done } = taken;
      if (request.kind === "open") {
        openSavedProject(request.projectId, request.filePath);
        done();
      } else if (request.kind === "folder") {
        void openDirectory(request.directory).finally(done);
      } else if (request.template in TEMPLATES) {
        void loadTemplate(request.template as TemplateKey, request.projectName).finally(done);
      } else {
        done();
      }
      return;
    }
    const { projectId, name: newName } = ((event as CustomEvent | null)?.detail ?? {}) as { projectId?: string; name?: string };
    if (projectId !== currentProjectId) return;
    // Deleted, or its folder gone: closed without saving it again (the Projects view or the folder
    // watcher already says why).
    if (name === "studio:projectRenamed") {
      if (newName) setProjectName(newName);
      return;
    }
    resetToNoProject();
  });

  useEffect(() => {
    const names = [PROJECT_REQUEST_EVENT, "studio:projectDeleted", PROJECT_FOLDER_MISSING_EVENT, "studio:projectRenamed"];
    const listeners = names.map((name) => [name, (event: Event) => onProjectEvent(name, event)] as const);
    for (const [name, listener] of listeners) window.addEventListener(name, listener);
    // One made before this editor was mounted is waiting for it; it is taken as its event would be.
    queueMicrotask(() => onProjectEvent(PROJECT_REQUEST_EVENT, null));
    return () => {
      for (const [name, listener] of listeners) window.removeEventListener(name, listener);
    };
  }, []);

  // ── Keyboard ────────────────────────────────────────────────────────────────
  // Only while one of the Explorer's views is on screen: the Studio keeps every view mounted.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!active) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "s" && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      void saveFile();
    } else if ((key === "j" || event.key === "`") && !event.shiftKey) {
      event.preventDefault();
      setDock((current) => ({ ...current, open: !current.open }));
    } else if (key === "r" && !event.altKey) {
      // ⌘R on a Mac; Ctrl+Shift+R (Ctrl+R reloads the page) or Ctrl+R elsewhere.
      event.preventDefault();
      runActiveFile();
    } else if (key === "w" && event.shiftKey && !event.altKey) {
      // Ctrl+W belongs to the browser in Chrome; Ctrl+Shift+W closes the tab here.
      event.preventDefault();
      closeTab(activeFile);
    } else if (key === "q" && event.shiftKey && !event.altKey) {
      event.preventDefault();
      closeProject();
    } else if (event.key === "\\" && !event.altKey) {
      event.preventDefault();
      toggleSplit();
    }
  });
  useEffect(() => {
    const handler = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Leaving with unsaved changes, or mid-training, asks first. It can only ask: an unload handler
  // must stay synchronous, and a checkpoint write is an async trip through the worker.
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (modifiedFiles.size > 0 || (isRunning && activeRunnerRef.current === "tfjs")) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [modifiedFiles, isRunning]);

  // ── Shared stores ───────────────────────────────────────────────────────────
  useEffect(() => {
    publishWorkspace({ projectId: getActiveProjectId(), projectName, projectOpened, files: fileContents, originals: originalContents, hasDiskAccess });
  }, [projectName, projectOpened, fileContents, originalContents, hasDiskAccess]);

  useEffect(() => {
    if (!projectOpened) return;
    const timer = window.setTimeout(() => {
      persistSession({ id: currentProjectId || undefined, projectName, fileTree, fileContents, openTabs, activeFile, expandedFolders });
    }, 800);
    return () => window.clearTimeout(timer);
  }, [projectOpened, projectName, fileTree, fileContents, openTabs, activeFile, expandedFolders, currentProjectId]);

  useEffect(
    () => () => {
      if (fileContentsSyncTimerRef.current) clearTimeout(fileContentsSyncTimerRef.current);
    },
    [],
  );

  // The runner's state for the views that watch it: Model Builder starts runs here and shows them in its own dock.
  useEffect(() => {
    publishRunConsole({ mounted: true });
    return () => publishRunConsole({ mounted: false, tfjs: "absent", python: "absent", running: false });
  }, []);
  useEffect(() => publishRunConsole({ tfjs: tfjsStatus, python: pyodideStatus }), [tfjsStatus, pyodideStatus]);
  useEffect(() => publishRunConsole({ lines }), [lines]);
  useEffect(() => publishRunConsole({ running: isRunning }), [isRunning]);
  // The TF.js worker's memory, for the Model Builder's Monitor tab.
  useEffect(() => publishRunConsole({ resources: resourceStats }), [resourceStats]);
  useEffect(() => {
    window.addEventListener(STOP_RUN_EVENT, stopActiveRun);
    return () => window.removeEventListener(STOP_RUN_EVENT, stopActiveRun);
  }, [stopActiveRun]);

  // ── Source Control's diffs ──────────────────────────────────────────────────
  const openDiff = useCallback((next: DiffState) => setDiff(next), []);

  // ── Render ──────────────────────────────────────────────────────────────────
  const hiddenInputs = (
    <>
      <input ref={folderInputRef} type="file" {...{ webkitdirectory: "" }} multiple className="hidden" onChange={handleFolderInputChange} aria-hidden tabIndex={-1} />
      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileInputChange} aria-hidden tabIndex={-1} />
      <input ref={addFilesInputRef} type="file" multiple className="hidden" onChange={handleAddInput} aria-hidden tabIndex={-1} />
      <input ref={addFolderInputRef} type="file" {...{ webkitdirectory: "" }} multiple className="hidden" onChange={handleAddInput} aria-hidden tabIndex={-1} />
    </>
  );

  if (!projectOpened) {
    return (
      <>
        {hiddenInputs}
        <OpenProject onOpenFolder={openFolder} onOpenFiles={openFiles} onTemplate={(key, name) => void loadTemplate(key, name)} onOpenProject={openSavedProject} onOpenProjectsView={onOpenProjectsView} />
      </>
    );
  }

  const storage: StorageState = hasDiskAccess ? { kind: "disk", folder: diskFolder ?? projectName } : pendingHandle ? { kind: "reconnect", folder: pendingHandle.name } : { kind: "browser" };
  const activeSkipped = skippedFiles.get(activeFile);
  const splitSkipped = splitFile ? skippedFiles.get(splitFile) : undefined;
  const activeCode = activeSkipped ? skippedNotice(activeFile, activeSkipped) : (fileContents[activeFile] ?? "");
  const runner = activeFile ? runnerFor(activeFile, activeUsesTF) : null;
  const runtimeInfo: RuntimeInfo = {
    runner,
    tfjs: { status: tfjsStatus, backend: resourceStats?.backend ?? null, gpuKind: gpu.kind, gpuName: gpu.info?.description ?? null },
    python: { status: pyodideStatus, remote: pythonRuntimeKind === "remote", label: pythonRuntimeLabel },
  };
  const runtime = runtimeSummary(runtimeInfo);
  const installing = pipPackages.filter((pkg) => pkg.state === "installing").map((pkg) => pkg.name);
  const runBlocked = !activeFile
    ? "Open a file to run it"
    : !runner
      ? `No runner for .${extensionOf(activeFile) || baseName(activeFile)} files: Run takes .js, .ts, .py and .ipynb`
      : isRunning && activeRunner === null
        ? "Packages are installing: Run is available when they finish"
        : null;
  const problemCounts = { errors: problems.filter((p) => p.severity === "error").length, warnings: problems.filter((p) => p.severity === "warning").length };
  const fileProblems = (path: string) => ({ errors: problems.filter((p) => p.path === path && p.severity === "error").length, warnings: problems.filter((p) => p.path === path && p.severity === "warning").length });
  const status = dockStatus({ run: lastRun, lines, epochs, installing, next: { file: activeFile || null, runtime: runner ? runtime.label : null } });
  const running = isRunning && activeRunner !== null;
  const snippet =
    activeSource && snippetFor
      ? { label: "hubData", title: `Insert a snippet that reads ${activeSource.name}, every run declares it as hubData`, onInsert: () => void insertDataSnippet() }
      : null;
  const requirements = fileContents["requirements.txt"];
  const tabSize = editorSettings?.tabSize ?? 4;
  // Installing Python packages: from the Packages tab, and offered by Output when a run lacks one.
  const pythonInstall: InstallOffer = {
    runtime: pythonRuntimeLabel,
    remote: pythonRuntimeKind === "remote",
    requirements: requirements !== undefined && requirements.trim() !== "",
    busy: pipPackages.some((pkg) => pkg.state === "installing"),
    onInstall: (names) => installPythonPackages(`pip install ${names.join(" ")}`, names, "packages"),
    onInstallRequirements: () => installPythonPackages("pip install -r requirements.txt", extractPipInstallPackages("pip install -r requirements.txt", fileContentsRef.current) ?? [], "packages"),
  };

  const emptyEditor = <NothingOpen fileCount={fileCount} onNewFile={() => setCreateRequest({ kind: "file", nonce: Date.now() })} onSearch={() => requestOpenView({ view: "search" })} />;
  const hidePanel = () => {
    setSideOpen(false);
    if (sidePanel !== "files") requestOpenView({ view: "code" });
  };

  // A .ipynb shows as cells unless the person asked for its JSON.
  const isNotebook = (file: string, skipped: unknown) => file.endsWith(".ipynb") && !skipped;
  const showNotebookSource = (file: string, source: boolean) =>
    setNotebookSources((set) => {
      const next = new Set(set);
      if (source) next.add(file);
      else next.delete(file);
      return next;
    });
  const viewNotebook = (file: string, skipped: unknown) => (isNotebook(file, skipped) && notebookSources.has(file) ? { label: "View notebook", onSelect: () => showNotebookSource(file, false) } : null);
  const primaryFile = activeFile && openTabs.includes(activeFile) ? activeFile : "";
  const secondFile = splitFile && openTabs.includes(splitFile) ? splitFile : "";
  const notebookTheme = { theme: monacoTheme, fontSize: Math.max(11, (editorSettings?.fontSize ?? 16) - 2), python: notebookRuntime, beforeMount };

  const primaryPane = (
    <EditorPane
      alternate={viewNotebook(primaryFile, activeSkipped)}
      body={
        isNotebook(primaryFile, activeSkipped) && !notebookSources.has(primaryFile) ? (
          <NotebookPane
            {...notebookTheme}
            path={primaryFile}
            value={fileContents[primaryFile] ?? ""}
            onChange={(value) => updateEditorBuffer(primaryFile, value)}
            latest={() => fileContentsRef.current[primaryFile]}
            onSave={() => void saveFile(primaryFile)}
            onShowSource={() => showNotebookSource(primaryFile, true)}
            handleRef={primaryNotebookRef}
          />
        ) : undefined
      }
      pane="primary"
      file={activeFile && openTabs.includes(activeFile) ? activeFile : ""}
      tabs={openTabs}
      projectName={projectName}
      modified={modifiedFiles}
      value={activeCode}
      language={activeSkipped ? "plaintext" : languageOf(activeFile)}
      theme={monacoTheme}
      options={activeSkipped ? { ...monacoOptions, readOnly: true } : monacoOptions}
      focused={focusedPane === "primary"}
      split={splitMode}
      tabSize={tabSize}
      savedFlash={savedFlash}
      problems={fileProblems(activeFile)}
      snippet={snippet}
      tabActions={tabActions}
      onToggleSplit={toggleSplit}
      onSave={() => void saveFile()}
      onShowProblems={() => showDock("problems")}
      onChange={(value) => updateEditorBuffer(activeFile, value)}
      beforeMount={beforeMount}
      onMount={handlePrimaryMount}
      empty={emptyEditor}
    />
  );

  const editorArea = diff ? (
    <DiffPane diff={diff} theme={monacoTheme} fontSize={Math.max(11, (editorSettings?.fontSize ?? 16) - 2)} beforeMount={beforeMount} onOpenFile={openFile} onClose={() => setDiff(null)} />
  ) : splitMode && splitFile ? (
    <ResizablePanelGroup direction="horizontal" autoSaveId="dlway-explorer-split">
      <ResizablePanel id="pane-primary" order={1} defaultSize={50} minSize={22}>
        {primaryPane}
      </ResizablePanel>
      <ResizableHandle className="bg-border/70" />
      <ResizablePanel id="pane-split" order={2} defaultSize={50} minSize={22}>
        <EditorPane
          alternate={viewNotebook(secondFile, splitSkipped)}
          body={
            isNotebook(secondFile, splitSkipped) && !notebookSources.has(secondFile) ? (
              <NotebookPane
                {...notebookTheme}
                path={secondFile}
                value={fileContents[secondFile] ?? ""}
                onChange={(value) => updateEditorBuffer(secondFile, value)}
                latest={() => fileContentsRef.current[secondFile]}
                onSave={() => void saveFile(secondFile)}
                onShowSource={() => showNotebookSource(secondFile, true)}
                handleRef={splitNotebookRef}
              />
            ) : undefined
          }
          pane="split"
          file={openTabs.includes(splitFile) ? splitFile : ""}
          tabs={openTabs}
          projectName={projectName}
          modified={modifiedFiles}
          value={splitSkipped ? skippedNotice(splitFile, splitSkipped) : (fileContents[splitFile] ?? "")}
          language={splitSkipped ? "plaintext" : languageOf(splitFile)}
          theme={monacoTheme}
          options={splitSkipped ? { ...monacoOptions, readOnly: true } : monacoOptions}
          focused={focusedPane === "split"}
          split
          tabSize={tabSize}
          savedFlash={false}
          problems={fileProblems(splitFile)}
          snippet={null}
          tabActions={splitTabActions}
          onToggleSplit={toggleSplit}
          onSave={() => void saveFile(splitFile)}
          onShowProblems={() => showDock("problems")}
          onChange={(value) => updateEditorBuffer(splitFile, value)}
          beforeMount={beforeMount}
          onMount={handleSplitMount}
          empty={emptyEditor}
        />
      </ResizablePanel>
    </ResizablePanelGroup>
  ) : (
    primaryPane
  );

  const renderDockTab = (tab: DockTab, height: number) => {
    switch (tab) {
      case "terminal":
        return (
          <TerminalPane
            lines={terminalLines}
            mode={replMode ? { kind: "repl", continuation: replContinuation, runtime: pythonRuntimeKind === "remote" ? pythonRuntimeLabel : "Pyodide" } : { kind: "shell" }}
            input={terminalInput}
            inputRef={termInputRef}
            onInput={setTerminalInput}
            onKeyDown={onTerminalKeyDown}
            onClear={() => setTerminalLines([PROMPT_LINE])}
          />
        );
      case "output":
        return <OutputPane entries={outputEntries} run={lastRun} onClear={() => setOutputEntries([])} install={pythonInstall} />;
      case "metrics":
        return <MetricsPane epochs={epochs} run={lastRun} height={height} />;
      case "problems":
        return <ProblemsPane problems={problems} onOpen={(problem) => revealInEditor(problem.path, problem.line, problem.col)} />;
      case "resources":
        return <ResourcesPane resourceStats={resourceStats} tfjsStatus={tfjsStatus} modelEstimate={codeEstimate} gpu={gpu} />;
      case "packages":
        return (
          <PackagesPane
            python={{
              ...pythonInstall,
              ready: pyodideStatus === "ready",
              unavailable: pyodideStatus === "loading" ? "Python is starting, packages can be installed once it is ready." : pyodideStatus === "error" ? `${pythonRuntimeLabel} is unavailable.` : null,
              packages: pipPackages,
            }}
            npm={{
              packages: installedNpmPackages,
              installing: npmInstalling,
              packageJson: fileContents["package.json"] !== undefined,
              onInstall: (names) => handleNpmCommand(`npm install ${names.join(" ")}`),
              onInstallAll: () => handleNpmCommand("npm install"),
            }}
          />
        );
    }
  };

  return (
    <ExplorerThemeRoot className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden text-foreground">
      <div className="contents" {...dragHandlers}>
      {hiddenInputs}
      {fileDrag !== null && (
        <div aria-live="polite" className="pointer-events-none absolute inset-x-0 bottom-6 z-50 flex justify-center">
          <div className="rounded-full border border-primary/40 bg-card/95 px-4 py-2 text-xs text-foreground shadow-lg backdrop-blur">
            Drop to add to <span className="font-medium">{fileDrag || projectName}</span>
            <span className="text-muted-foreground">{hasDiskAccess ? ` · saved in ${diskFolder ?? "the folder"} on disk` : " · kept in this browser"}</span>
          </div>
        </div>
      )}
      <ExplorerHeader
        projectName={projectName}
        storage={storage}
        unsaved={modifiedFiles.size}
        datasetControl={<DatasetMenu sources={dataRegistry.sources} activeId={activeSource?.id ?? null} onChange={chooseDataset} onOpenDataHub={() => requestOpenView({ view: "data" })} />}
        runtime={runtimeInfo}
        running={running}
        runBlocked={runBlocked}
        runTitle={`Run ${activeFile} on ${runtime.label} (${typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘R" : "Ctrl+Shift+R"})`}
        onRun={runActiveFile}
        onStop={stopActiveRun}
        onKeepInFolder={() => void keepInFolder()}
        onReconnect={() => void reconnectFolder()}
        onOpenFolder={() => void openFolder()}
        onOpenFiles={openFiles}
        onSaveAll={() => void saveAllFiles()}
        onOpenProjects={() => onOpenProjectsView?.()}
        onCloseProject={closeProject}
        onConnectKernel={() => setRuntimeDialogOpen(true)}
        onOpenComputeSettings={() => requestOpenView({ view: "settings", tab: "compute" })}
      />

      <div className="flex min-h-0 flex-1">
        <ResizablePanelGroup direction="horizontal" autoSaveId="dlway-explorer-columns">
          {sideShown && (
            <>
              <ResizablePanel id="explorer-side" order={1} defaultSize={19} minSize={13} maxSize={36}>
                <aside aria-label="Side panel" className="flex h-full min-h-0 flex-col bg-card/40">
                  <div className={sidePanel === "files" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                    <FilesPanel
                      tree={fileTree}
                      expanded={expandedFolders}
                      activeFile={activeFile}
                      modified={modifiedFiles}
                      gitStatuses={gitStatuses}
                      branch={git.hasRepo ? git.branch.current : null}
                      storage={storage}
                      createRequest={createRequest}
                      getContent={(path) => fileContentsRef.current[path]}
                      onToggleFolder={toggleFolder}
                      onExpand={(paths) => setExpandedFolders((prev) => [...new Set([...prev, ...paths])])}
                      onCollapseAll={() => setExpandedFolders([])}
                      onOpen={openFile}
                      onOpenToSide={openToSide}
                      onCreate={createItem}
                      onRename={(path, name) => void renameItem(path, name)}
                      onDelete={(path, kind) => void (kind === "folder" ? deleteFolder(path) : deleteFile(path))}
                      onHidePanel={hidePanel}
                      onOpenSourceControl={() => requestOpenView({ view: "git" })}
                      onStorageAction={() => void (storage.kind === "reconnect" ? reconnectFolder() : keepInFolder())}
                      dropTarget={fileDrag}
                      onAddFiles={askForFiles}
                      onRefresh={hasDiskAccess ? () => void syncFromDisk(true) : undefined}
                    />
                  </div>
                  <div className={sidePanel === "search" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                    <SearchPanel
                      files={fileContents}
                      visible={sidePanel === "search"}
                      onOpenMatch={(match: SearchMatch) => revealInEditor(match.fileName, match.lineNumber, match.matchStart + 1)}
                      onReplace={(changed, count, files) => {
                        setFileContents((prev) => ({ ...prev, ...changed }));
                        toast.success(`Replaced ${count} occurrence${count === 1 ? "" : "s"} in ${files} file${files === 1 ? "" : "s"}, save to keep them`);
                      }}
                      onHidePanel={hidePanel}
                    />
                  </div>
                  {gitVisited && (
                    <div className={sidePanel === "git" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                      <SourceControlView onOpenDiff={openDiff} onHidePanel={hidePanel} openDiffPath={diff?.path ?? null} />
                    </div>
                  )}
                </aside>
              </ResizablePanel>
              <ResizableHandle className="bg-border/70" />
            </>
          )}

          <ResizablePanel id="explorer-main" order={2} minSize={30}>
            <div className="flex h-full min-h-0 flex-col">
              <div className="relative min-h-0 flex-1">
                {editorArea}
                {!sideShown && (
                  <button
                    type="button"
                    onClick={() => setSideOpen(true)}
                    title="Show the side panel"
                    aria-label="Show the side panel"
                    className="absolute bottom-3 left-3 z-10 grid h-8 w-8 place-items-center rounded-[9px] border border-border bg-card/90 text-muted-foreground shadow-[0_8px_30px_hsl(240_20%_4%/0.18)] backdrop-blur-md transition-colors hover:text-foreground"
                  >
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Dock
                state={dock}
                onChange={setDock}
                status={status}
                running={running}
                onStop={stopActiveRun}
                onPrompt={focusTerminal}
                problems={problemCounts}
                metricsLive={running && epochs.length > 0}
                figures={figures}
                renderTab={renderDockTab}
              />
            </div>
          </ResizablePanel>

          {showCopilot && (
            <>
              <ResizableHandle className="bg-border/70" />
              <ResizablePanel id="explorer-copilot" order={3} defaultSize={27} minSize={20} maxSize={48}>
                <CopilotPanel editorRef={primaryEditorRef} activeFile={activeFile} fileContent={fileContents[activeFile]} onClose={() => requestOpenView({ view: "code" })} />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </div>

      <RemoteRuntimeDialog open={runtimeDialogOpen} onOpenChange={setRuntimeDialogOpen} />
      </div>
    </ExplorerThemeRoot>
  );
}

