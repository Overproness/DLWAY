"use client";

import { LogoMark } from "@/components/brand/Logo";
import { StatusBar } from "@/components/studio/StatusBar";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTheme } from "@/hooks/use-theme";
import {
  BarChart3,
  Boxes,
  ChevronLeft,
  Code,
  Database,
  FolderKanban,
  GitBranch,
  Loader2,
  Monitor,
  Moon,
  Rocket,
  Search,
  Settings,
  SlidersHorizontal,
  // Puzzle, // Extensions module disabled — see ExtensionsView import below
  Sparkles,
  Sun,
  User,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
// Extensions module temporarily disabled — import { ExtensionsView } from "@/components/studio/Extensions";
import { CommandPalette } from "@/components/studio/editor/CommandPalette";
import { useAccountStore } from "@/lib/account-store";
import { getBlob, storeBlob } from "@/lib/dataHub/storage";
import {
  getGitState,
  subscribeGitState,
  ensureGitStoreStarted,
} from "@/lib/git-store";
import type {
  DataRegistry,
  DataSource,
  ParsedDataset,
  RowIndex,
} from "@/lib/dataHub/types";
import {
  getActiveProject,
  subscribeProject,
  upsertAsset,
  type ProjectAsset,
  type StudioProject,
} from "@/lib/project-store";
import {
  getWorkspace,
  openWorkspaceFile,
  subscribeWorkspace,
} from "@/lib/workspace-store";
import type { OnMount } from "@monaco-editor/react";

// Every Studio view used to be a static import, so opening /studio pulled
// in all nine panels — TensorFlow.js (via Deployment/ModelBuilder's
// lib/ml/* imports), Monaco (CodeEditor + SourceControl's DiffEditor),
// isomorphic-git, recharts, d3 templates — into one bundle and mounted them
// all at once, regardless of which single view the user actually opens
// first. next/dynamic + ssr:false code-splits each into its own chunk that
// only loads when its view is actually visited; see the visitedViews gating
// below for the "only mount once visited, stay mounted after" half of this.
function ViewLoadingFallback() {
  return (
    <div className="flex-1 flex items-center justify-center h-full">
      <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
    </div>
  );
}

// Every view below is memoized: all ~11 Studio tabs are always-mounted
// siblings under this one page component's ~15 useState hooks, so without
// memo, any of that state changing (e.g. a cursor move in the Code tab)
// re-renders every OTHER tab's full tree too, not just the active one. The
// props each view receives are either stable setState functions or the
// useCallback-wrapped handlers above, so memo's shallow comparison actually
// bails out in practice.
const ProjectsView = memo(dynamic(
  () => import("@/components/studio/Projects").then((m) => m.ProjectsView),
  { ssr: false, loading: ViewLoadingFallback },
));
const CodeEditorView = memo(dynamic(
  () => import("@/components/studio/CodeEditor").then((m) => m.CodeEditorView),
  { ssr: false, loading: ViewLoadingFallback },
));
const ModelBuilderView = memo(dynamic(
  () => import("@/components/studio/ModelBuilder").then((m) => m.ModelBuilderView),
  { ssr: false, loading: ViewLoadingFallback },
));
const DataHubView = memo(dynamic(
  () => import("@/components/studio/DataHub").then((m) => m.DataHubView),
  { ssr: false, loading: ViewLoadingFallback },
));
const PrepFlowPanel = memo(dynamic(
  () => import("@/components/studio/PrepFlowPanel").then((m) => m.PrepFlowPanel),
  { ssr: false, loading: ViewLoadingFallback },
));
const DashboardView = memo(dynamic(
  () => import("@/components/studio/Dashboard").then((m) => m.DashboardView),
  { ssr: false, loading: ViewLoadingFallback },
));
const DeploymentView = memo(dynamic(
  () => import("@/components/studio/Deployment").then((m) => m.DeploymentView),
  { ssr: false, loading: ViewLoadingFallback },
));
const FineTuneView = memo(dynamic(
  () => import("@/components/studio/FineTune").then((m) => m.FineTuneView),
  { ssr: false, loading: ViewLoadingFallback },
));
const AccountPanel = memo(dynamic(
  () => import("@/components/studio/AccountPanel").then((m) => m.AccountPanel),
  { ssr: false, loading: ViewLoadingFallback },
));
const SettingsPanel = memo(dynamic(
  () => import("@/components/studio/SettingsPanel").then((m) => m.SettingsPanel),
  { ssr: false, loading: ViewLoadingFallback },
));
const isMac =
  typeof window !== "undefined"
    ? /Mac|iPod|iPhone|iPad/.test(navigator.platform)
    : false;
const isLinux =
  typeof window !== "undefined" ? /Linux/.test(navigator.platform) : false;

// Icon labels per platform
const cmdKey = isMac ? "⌘" : "Ctrl";
const shiftKey = "⇧";
const altKey = isMac ? "⌥" : "Alt";

function buildRecordsFromRows(
  headers: string[],
  rows: (string | number)[][],
): Record<string, string | number>[] {
  return rows.map((row) => {
    const record: Record<string, string | number> = {};
    headers.forEach((header, index) => {
      record[header] = row[index];
    });
    return record;
  });
}

async function readJsonBlob<T>(blobKey: string): Promise<T | null> {
  const blob = await getBlob(blobKey);
  if (!blob) return null;
  try {
    return JSON.parse(await blob.text()) as T;
  } catch {
    return null;
  }
}

type StudioView =
  | "projects"
  | "code"
  | "search"
  | "model"
  | "data"
  | "prepflow"
  | "dashboard"
  | "deploy"
  | "finetune"
  | "user"
  | "settings"
  | "git"
  // | "extensions" // Extensions module disabled
  | "copilot";

export interface EditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: "on" | "off";
  minimap: boolean;
  lineNumbers: "on" | "off";
  autoComplete: boolean;
  suggestionDelay: number;
  fontFamily: string;
  cursorBlinking: "smooth" | "blink" | "solid";
  renderLineHighlight: "none" | "gutter" | "line" | "all";
  formatOnPaste: boolean;
  formatOnSave: boolean;
  /** Data Hub: how much automatic exploratory analysis to show when a dataset loads. */
  edaMode: "off" | "quick" | "complete";
}

export interface EditorShortcut {
  id: string;
  action: string;
  keys: string;
  keysRaw: string;
  defaultKeys: string;
  defaultKeysRaw: string;
}

const DEFAULT_SETTINGS: EditorSettings = {
  fontSize: 16,
  tabSize: 4,
  wordWrap: "off",
  minimap: true,
  lineNumbers: "on",
  autoComplete: true,
  suggestionDelay: 300,
  fontFamily: "'Fira Code', monospace",
  cursorBlinking: "smooth",
  renderLineHighlight: "line",
  formatOnPaste: true,
  formatOnSave: false,
  edaMode: "quick",
};

const DEFAULT_SHORTCUTS: EditorShortcut[] = [
  {
    id: "file.save",
    action: "Save File",
    keys: `${cmdKey}+S`,
    keysRaw: "meta+s",
    defaultKeys: `${cmdKey}+S`,
    defaultKeysRaw: "meta+s",
  },
  {
    id: "file.closeTab",
    action: "Close Editor Tab",
    keys: `${cmdKey} + W`,
    keysRaw: "meta+w",
    defaultKeys: `${cmdKey} + W`,
    defaultKeysRaw: "meta+w",
  },
  {
    id: "run.code",
    action: "Run Code",
    // Ctrl+R conflicts with browser refresh on Win/Linux — use Ctrl+Shift+R instead
    keys: isMac ? `⌘+R` : `Ctrl+⇧+R`,
    keysRaw: isMac ? "meta+r" : "ctrl+shift+r",
    defaultKeys: isMac ? `⌘+R` : `Ctrl+⇧+R`,
    defaultKeysRaw: isMac ? "meta+r" : "ctrl+shift+r",
  },
  {
    id: "view.terminal",
    // Ctrl+J opens Downloads in Chrome — use Ctrl+` (backtick) like VS Code
    action: "Toggle Terminal",
    keys: `${cmdKey}+\``,
    keysRaw: "meta+backtick",
    defaultKeys: `${cmdKey}+\``,
    defaultKeysRaw: "meta+backtick",
  },
  {
    id: "palette.open",
    action: "Open Command Palette",
    keys: `${cmdKey}+${shiftKey}+P`,
    keysRaw: "meta+shift+p",
    defaultKeys: `${cmdKey}+${shiftKey}+P`,
    defaultKeysRaw: "meta+shift+p",
  },
  {
    id: "view.search",
    action: "Search in Files",
    keys: `${cmdKey}+${shiftKey}+F`,
    keysRaw: "meta+shift+f",
    defaultKeys: `${cmdKey}+${shiftKey}+F`,
    defaultKeysRaw: "meta+shift+f",
  },
  {
    id: "view.git",
    action: "Source Control",
    keys: `${cmdKey}+${shiftKey}+G`,
    keysRaw: "meta+shift+g",
    defaultKeys: `${cmdKey}+${shiftKey}+G`,
    defaultKeysRaw: "meta+shift+g",
  },
  // Extensions module disabled
  // {
  //   id: "view.extensions",
  //   action: "Extensions",
  //   keys: `${cmdKey}+${shiftKey}+X`,
  //   keysRaw: "meta+shift+x",
  //   defaultKeys: `${cmdKey}+${shiftKey}+X`,
  //   defaultKeysRaw: "meta+shift+x",
  // },
  {
    id: "view.explorer",
    action: "Explorer",
    keys: `${cmdKey}+${shiftKey}+E`,
    keysRaw: "meta+shift+e",
    defaultKeys: `${cmdKey}+${shiftKey}+E`,
    defaultKeysRaw: "meta+shift+e",
  },
  {
    id: "settings.open",
    action: "Open Settings",
    keys: `${cmdKey}+,`,
    keysRaw: "meta+comma",
    defaultKeys: `${cmdKey}+,`,
    defaultKeysRaw: "meta+comma",
  },
  {
    id: "copilot.toggle",
    action: "Toggle AI Copilot",
    keys: `${cmdKey}+${shiftKey}+A`,
    keysRaw: "meta+shift+a",
    defaultKeys: `${cmdKey}+${shiftKey}+A`,
    defaultKeysRaw: "meta+shift+a",
  },
  {
    id: "view.split",
    action: "Split Editor",
    keys: `${cmdKey}+\\`,
    keysRaw: "meta+backslash",
    defaultKeys: `${cmdKey}+\\`,
    defaultKeysRaw: "meta+backslash",
  },
  {
    id: "editor.formatDocument",
    action: "Format Document",
    keys: `${shiftKey}+${altKey}+F`,
    keysRaw: "shift+alt+f",
    defaultKeys: `${shiftKey}+${altKey}+F`,
    defaultKeysRaw: "shift+alt+f",
  },
  {
    id: "editor.toggleComment",
    action: "Toggle Comment",
    keys: `${cmdKey}+/`,
    keysRaw: "meta+slash",
    defaultKeys: `${cmdKey}+/`,
    defaultKeysRaw: "meta+slash",
  },
  {
    id: "editor.find",
    action: "Find in File",
    keys: `${cmdKey}+F`,
    keysRaw: "meta+f",
    defaultKeys: `${cmdKey}+F`,
    defaultKeysRaw: "meta+f",
  },
  {
    id: "editor.goToLine",
    action: "Go to Line",
    // Ctrl+G is browser default "go to line" in some, safe to reuse
    keys: `${cmdKey}+G`,
    keysRaw: "meta+g",
    defaultKeys: `${cmdKey}+G`,
    defaultKeysRaw: "meta+g",
  },
  {
    id: "view.wordWrap",
    action: "Toggle Word Wrap",
    keys: `${altKey}+Z`,
    keysRaw: "alt+z",
    defaultKeys: `${altKey}+Z`,
    defaultKeysRaw: "alt+z",
  },
  {
    id: "view.minimap",
    action: "Toggle Minimap",
    keys: `${cmdKey}+${shiftKey}+M`,
    keysRaw: "meta+shift+m",
    defaultKeys: `${cmdKey}+${shiftKey}+M`,
    defaultKeysRaw: "meta+shift+m",
  },
  {
    id: "view.lineNumbers",
    action: "Toggle Line Numbers",
    keys: `${cmdKey}+${shiftKey}+L`,
    keysRaw: "meta+shift+l",
    defaultKeys: `${cmdKey}+${shiftKey}+L`,
    defaultKeysRaw: "meta+shift+l",
  },
];
const sidebarIcons: { id: StudioView; icon: typeof Code; label: string }[] = [
  { id: "projects", icon: FolderKanban, label: "Projects" },
  { id: "code", icon: Code, label: `Explorer (${cmdKey}⇧E)` },
  { id: "search", icon: Search, label: `Search (${cmdKey}⇧F)` },
  { id: "git", icon: GitBranch, label: `Source Control (${cmdKey}⇧G)` },
  // { id: "extensions", icon: Puzzle, label: `Extensions (${cmdKey}⇧X)` }, // Extensions module disabled
  { id: "model", icon: Boxes, label: "Model Builder" },
  { id: "data", icon: Database, label: "Data Hub" },
  { id: "prepflow", icon: Workflow, label: "PrepFlow (Preprocessing)" },
  { id: "dashboard", icon: BarChart3, label: "Dashboard" },
  { id: "deploy", icon: Rocket, label: "Deployment" },
  { id: "finetune", icon: SlidersHorizontal, label: "Fine-Tune" },
];

// Every view is project-scoped except these three — Projects (how you open/create one),
// Account, and Settings are usable with no project open. Everything else needs *some* project
// active (browser-only or disk-backed; see projectOpen in the Studio component) before it's
// clickable, so there's no way to end up editing/wrangling data with nowhere for it to land.
const UNGATED_VIEWS = new Set<StudioView>(["projects", "user", "settings"]);

const bottomIcons: { id: StudioView; icon: typeof User; label: string }[] = [
  { id: "copilot", icon: Sparkles, label: `AI Copilot (${cmdKey}⇧A)` },
  { id: "user", icon: User, label: "Account" },
  { id: "settings", icon: Settings, label: `Settings (${cmdKey},)` },
];

async function dataSourceFromAsset(
  asset: ProjectAsset,
): Promise<DataSource | null> {
  if (
    asset.type !== "dataSource" &&
    asset.type !== "dataset" &&
    asset.type !== "predictionDataset"
  ) {
    return null;
  }
  const legacyDataset = asset.metadata.dataset as
    | Partial<DataSource>
    | undefined;
  if (legacyDataset) {
    if (
      legacyDataset.access === "cursor" ||
      !Array.isArray(legacyDataset.headers) ||
      !Array.isArray((legacyDataset as { rows?: unknown }).rows) ||
      !Array.isArray((legacyDataset as { records?: unknown }).records)
    ) {
      if (legacyDataset?.access === "cursor") {
        return legacyDataset as DataSource;
      }
      return null;
    }
    return {
      access: "inline",
      id: asset.id,
      name: asset.name,
      folderPath: legacyDataset.folderPath,
      format: legacyDataset.format,
      size: legacyDataset.size,
      headers: legacyDataset.headers as string[],
      rows: (legacyDataset as { rows: (string | number)[][] }).rows,
      records: (legacyDataset as { records: Record<string, string | number>[] })
        .records,
      sourceKind: legacyDataset.sourceKind,
      connectionId: legacyDataset.connectionId,
      serverDatasetId: legacyDataset.serverDatasetId,
      tableRef: legacyDataset.tableRef,
      queryBacked: legacyDataset.queryBacked,
      rowCountEstimate: legacyDataset.rowCountEstimate,
      databaseToken: legacyDataset.databaseToken,
      parsed: (legacyDataset as { parsed?: ParsedDataset }).parsed,
      inferredSchema: legacyDataset.inferredSchema,
      addedAt: legacyDataset.addedAt || asset.createdAt,
      // blobKey/rowIndexKey/inlineSpillKey were being dropped here — DataHub.tsx's removeFile
      // cleanup reads them off the reconstructed DataSource to know which OPFS blobs to delete,
      // so a dataset reconstructed through this legacy branch (every normal DataHub-ingested
      // file — see the nested `dataset` field addFile writes into asset.metadata) could never
      // have its blobs cleaned up once dataRegistry.sources was rebuilt from the project
      // manifest (which happens moments after ingest, via the studio:projectChanged listener
      // below, not just after a reload) — the underlying OPFS blob leaked forever on delete.
      blobKey: legacyDataset.blobKey,
      rowIndexKey: legacyDataset.rowIndexKey,
      inlineSpillKey: (legacyDataset as { inlineSpillKey?: string }).inlineSpillKey,
      modelMeta: legacyDataset.modelMeta,
    };
  }

  const metadata = asset.metadata as Record<string, unknown>;
  const blobKey =
    typeof metadata.blobKey === "string" ? metadata.blobKey : null;
  if (!blobKey) return null;

  const format =
    typeof metadata.format === "string" ? metadata.format : undefined;
  const folderPath =
    typeof metadata.folderPath === "string" ? metadata.folderPath : undefined;
  const size = typeof metadata.size === "number" ? metadata.size : undefined;
  const rowCountEstimate =
    typeof metadata.rowCount === "number" ? metadata.rowCount : undefined;
  const schema = metadata.schema as { headers?: unknown } | undefined;
  const headers = Array.isArray(schema?.headers)
    ? schema.headers.filter(
        (header): header is string => typeof header === "string",
      )
    : [];
  const rowIndexKey =
    typeof metadata.rowIndexKey === "string" ? metadata.rowIndexKey : null;
  const inlineSpillKey =
    typeof metadata.inlineSpillKey === "string" ? metadata.inlineSpillKey : undefined;
  // Target column(s) + image shape threaded through from PrepFlow's materialize step (see
  // lib/dataHub/materialize.ts) — reconstructed here the same way blobKey/inlineSpillKey are, so
  // Model Builder still sees them after a page reload / project re-open.
  const modelMeta = metadata.modelMeta as DataSource["modelMeta"] | undefined;

  if (rowIndexKey) {
    const rowIndex = await readJsonBlob<RowIndex>(rowIndexKey);
    if (!rowIndex || !Array.isArray(rowIndex.offsets) || !headers.length) {
      return null;
    }
    return {
      access: "cursor",
      id: asset.id,
      name: asset.name,
      folderPath,
      format,
      size,
      headers,
      blobKey,
      rowIndexKey,
      rowIndex,
      totalRows:
        typeof rowCountEstimate === "number"
          ? rowCountEstimate
          : rowIndex.totalRows,
      addedAt: asset.createdAt,
      modelMeta,
    };
  }

  const payload = await readJsonBlob<{ headers?: unknown; rows?: unknown }>(
    blobKey,
  );
  if (!payload) return null;
  const restoredHeaders = Array.isArray(payload.headers)
    ? payload.headers.filter(
        (header): header is string => typeof header === "string",
      )
    : headers;
  const rows = Array.isArray(payload.rows)
    ? (payload.rows as (string | number)[][])
    : [];
  if (!restoredHeaders.length) return null;

  const records: Record<string, string | number>[] = restoredHeaders.length
    ? rows.map((row) => {
        const record: Record<string, string | number> = {};
        restoredHeaders.forEach((header, index) => {
          record[header] = row[index];
        });
        return record;
      })
    : [];

  return {
    access: "inline",
    id: asset.id,
    name: asset.name,
    folderPath,
    format,
    size,
    headers: restoredHeaders,
    rows,
    records,
    rowCountEstimate,
    blobKey,
    inlineSpillKey,
    addedAt: asset.createdAt,
    modelMeta,
  };
}

async function dataRegistryFromProject(
  project: StudioProject | null,
): Promise<DataRegistry> {
  if (!project) return { sources: [], activeId: null };
  const sources = (
    await Promise.all(Object.values(project.assets).map(dataSourceFromAsset))
  )
    .filter((source): source is DataSource => source !== null)
    .filter((source) => project.assets[source.id].status !== "archived")
    .sort((a, b) => b.addedAt - a.addedAt);
  const requested = project.active.datasetId;
  return {
    sources,
    activeId:
      requested && sources.some((source) => source.id === requested)
        ? requested
        : (sources[0]?.id ?? null),
  };
}

const SETTINGS_KEY = "studio:editorSettings";
const SHORTCUTS_KEY = "studio:shortcuts";

function loadPersisted<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function loadPersistedShortcuts(): EditorShortcut[] {
  try {
    const raw = localStorage.getItem(SHORTCUTS_KEY);
    if (!raw) return DEFAULT_SHORTCUTS;
    const saved = JSON.parse(raw) as Partial<EditorShortcut>[];
    // Merge over defaults so new shortcuts added in code still appear
    return DEFAULT_SHORTCUTS.map((def) => {
      const s = saved.find((x) => x.id === def.id);
      return s?.keys && s?.keysRaw
        ? { ...def, keys: s.keys, keysRaw: s.keysRaw }
        : def;
    });
  } catch {
    return DEFAULT_SHORTCUTS;
  }
}

const Studio = () => {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const [activeView, setActiveView] = useState<StudioView>("code");
  // Starts false to match SSR (no localStorage there); the subscribeProject effect below
  // corrects it immediately post-mount from the real, persisted active-project id. Every tab but
  // Projects/Account/Settings is gated behind this — see GATED_VIEWS and the sidebar render below.
  const [projectOpen, setProjectOpen] = useState(false);
  // Views mount lazily on first visit and then stay mounted (matching the
  // pre-existing "hidden via CSS for state persistence" behavior) — see the
  // dynamic() definitions above.
  const [visitedViews, setVisitedViews] = useState<Set<StudioView>>(
    () => new Set([activeView]),
  );
  useEffect(() => {
    setVisitedViews((prev) => (prev.has(activeView) ? prev : new Set(prev).add(activeView)));
  }, [activeView]);
  // Bounces off a gated view the moment there's no open project to back it — covers closing the
  // active project (CodeEditor's closeProject) or deleting it (Projects.tsx) while sitting on,
  // say, Data Hub. Waits for `mounted` so this doesn't fire on projectOpen's default-false SSR
  // value and yank a returning user (who does have a project) into Projects for one frame.
  useEffect(() => {
    if (!mounted || projectOpen) return;
    if (!UNGATED_VIEWS.has(activeView)) setActiveView("projects");
  }, [mounted, projectOpen, activeView]);
  const [workspaceName, setWorkspaceName] = useState(() => {
    const workspace = getWorkspace();
    return workspace.projectOpened ? workspace.projectName : "No project";
  });
  const [dataRegistry, setDataRegistry] = useState<DataRegistry>({
    sources: [],
    activeId: null,
  });
  useEffect(() => {
    let cancelled = false;
    const syncProjectData = async (project: StudioProject | null) => {
      setProjectOpen(!!project);
      const nextRegistry = await dataRegistryFromProject(project);
      if (!cancelled) {
        setDataRegistry(nextRegistry);
      }
    };
    void syncProjectData(getActiveProject());
    return subscribeProject((project) => {
      void syncProjectData(project);
    });
  }, []);
  const activeDataset = useMemo<DataSource | null>(
    () =>
      dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null,
    [dataRegistry],
  );

  const handlePrepFlowSampleLoaded = useCallback(
    (datasetId: string, parsed: ParsedDataset) => {
      const records = parsed.rows.map((row) => {
        const record: Record<string, string | number> = {};
        parsed.headers.forEach((header, index) => {
          record[header] = row[index];
        });
        return record;
      });

      setDataRegistry((previous) => {
        const source = previous.sources.find((item) => item.id === datasetId);
        if (!source || source.access !== "inline") return previous;
        const blobKey = source.blobKey || `dataset-${datasetId}`;
        if (!source.blobKey) {
          void storeBlob(
            blobKey,
            new Blob(
              [JSON.stringify({ headers: parsed.headers, rows: parsed.rows })],
              {
                type: "application/json",
              },
            ),
          );
        }
        const updated: DataSource = {
          ...source,
          headers: parsed.headers,
          rows: parsed.rows,
          records,
          parsed,
          blobKey,
        };
        upsertAsset({
          id: updated.id,
          type: "dataSource",
          name: updated.name,
          status: "ready",
          module: "dataHub",
          metadata: {
            format: updated.format,
            rowCount: updated.rows.length,
            columnCount: updated.headers.length,
            blobKey,
            schema: { headers: updated.headers },
          },
        });
        return {
          ...previous,
          sources: previous.sources.map((item) =>
            item.id === datasetId ? updated : item,
          ),
          activeId: datasetId,
        };
      });
    },
    [],
  );
  useEffect(
    () =>
      subscribeWorkspace((workspace) => {
        setWorkspaceName(
          workspace.projectOpened ? workspace.projectName : "No project",
        );
      }),
    [],
  );
  const [gitState, setGitState] = useState(getGitState());
  useEffect(() => {
    ensureGitStoreStarted();
    return subscribeGitState(setGitState);
  }, []);
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [editorInfo, setEditorInfo] = useState({
    line: 1,
    col: 1,
    language: "Python",
  });
  const [editorDiagnostics, setEditorDiagnostics] = useState({
    errors: 0,
    warnings: 0,
    formatterAvailable: false,
  });
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [editorSettings, setEditorSettings] = useState(DEFAULT_SETTINGS);
  useEffect(() => {
    setEditorSettings(loadPersisted(SETTINGS_KEY, DEFAULT_SETTINGS));
  }, []);

  const [shortcuts, setShortcuts] = useState(DEFAULT_SHORTCUTS);

  useEffect(() => {
    setShortcuts(loadPersistedShortcuts());
  }, []);

  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const [_codeModelEstimate, setCodeModelEstimate] = useState<
    import("@/components/studio/builder/resourceEstimator").ModelEstimate | null
  >(null);

  // Persist settings + shortcuts so they survive reloads
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(editorSettings));
    } catch {
      /* quota */
    }
  }, [editorSettings]);
  useEffect(() => {
    try {
      localStorage.setItem(
        SHORTCUTS_KEY,
        JSON.stringify(
          shortcuts.map((s) => ({
            id: s.id,
            keys: s.keys,
            keysRaw: s.keysRaw,
          })),
        ),
      );
    } catch {
      /* quota */
    }
  }, [shortcuts]);

  // Profile-driven header avatar
  const user = useAccountStore((s) => s.user);
  const profile = useAccountStore((s) => s.profile);

  const initials = mounted
    ? (user?.name || "User")
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase() || "U"
    : "U";

  const cycleTheme = () => {
    if (theme === "system") setTheme("dark");
    else if (theme === "dark") setTheme("light");
    else setTheme("system");
  };

  const ThemeIcon = useMemo(() => {
    if (!mounted) return Monitor;
    if (theme === "system") return Monitor;
    return resolvedTheme === "dark" ? Moon : Sun;
  }, [theme, resolvedTheme, mounted]);

  const handleCursorChange = useCallback(
    (info: { line: number; col: number; language: string }) => {
      setEditorInfo(info);
    },
    [],
  );

  const handleEditorStatusChange = useCallback(
    (status: { errors: number; warnings: number; formatterAvailable: boolean }) => {
      setEditorDiagnostics(status);
    },
    [],
  );

  const handleGenerateCode = useCallback((code: string) => {
    setGeneratedCode(code);
  }, []);

  const handleEditorRef = useCallback((ref: Parameters<OnMount>[0] | null) => {
    editorRef.current = ref;
  }, []);

  // Stable callbacks for the always-mounted view components below — every
  // tab is a sibling under this one component's state, so an inline arrow
  // here (a fresh function every render) would defeat that view's own
  // React.memo the moment ANY of this component's ~15 state variables
  // changes (e.g. a cursor move while on a completely different tab).
  const handleNavigateToCode = useCallback(() => setActiveView("code"), []);
  const handleOpenProjectsView = useCallback(() => setActiveView("projects"), []);
  const handleOpenDataHubView = useCallback(() => setActiveView("data"), []);
  const handlePrepFlowMaterialize = useCallback((source: DataSource) => {
    setDataRegistry((prev) => ({ sources: [...prev.sources, source], activeId: prev.activeId }));
  }, []);

  // Command palette action handler
  const handlePaletteAction = useCallback(
    (actionId: string, payload?: unknown) => {
      switch (actionId) {
        case "file.open":
          if (typeof payload === "string") {
            setActiveView("code");
            openWorkspaceFile(payload);
          }
          break;
        case "file.save":
          window.dispatchEvent(new CustomEvent("studio:saveFile"));
          break;
        case "view.terminal":
          window.dispatchEvent(new CustomEvent("studio:toggleTerminal"));
          break;
        case "view.search":
          setActiveView("search");
          break;
        case "view.git":
          setActiveView("git");
          break;
        // case "view.extensions": // Extensions module disabled
        //   setActiveView("extensions");
        //   break;
        case "view.explorer":
          setActiveView("code");
          break;
        case "run.code":
          window.dispatchEvent(new CustomEvent("studio:runCode"));
          break;
        case "run.clearTerminal":
          window.dispatchEvent(new CustomEvent("studio:clearTerminal"));
          break;
        case "nav.projects":
          setActiveView("projects");
          break;
        case "nav.modelBuilder":
          setActiveView("model");
          break;
        case "nav.dataHub":
          setActiveView("data");
          break;
        case "nav.dashboard":
          setActiveView("dashboard");
          break;
        case "nav.deploy":
          setActiveView("deploy");
          break;
        case "settings.open":
          setActiveView("settings");
          break;
        case "account.open":
          setActiveView("user");
          break;
        case "theme.dark":
          setTheme("dark");
          break;
        case "theme.light":
          setTheme("light");
          break;
        case "theme.system":
          setTheme("system");
          break;
        case "view.minimap":
          setEditorSettings((prev) => ({ ...prev, minimap: !prev.minimap }));
          break;
        case "view.wordWrap":
          setEditorSettings((prev) => ({
            ...prev,
            wordWrap: prev.wordWrap === "off" ? "on" : "off",
          }));
          break;
        case "view.lineNumbers":
          setEditorSettings((prev) => ({
            ...prev,
            lineNumbers: prev.lineNumbers === "on" ? "off" : "on",
          }));
          break;
        case "view.split":
          window.dispatchEvent(new CustomEvent("studio:toggleSplit"));
          break;
        case "file.new":
          window.dispatchEvent(new CustomEvent("studio:newFile"));
          break;
        case "file.newFolder":
          window.dispatchEvent(new CustomEvent("studio:newFolder"));
          break;
        case "file.closeTab":
          window.dispatchEvent(new CustomEvent("studio:closeTab"));
          break;
        case "file.saveAll":
          window.dispatchEvent(new CustomEvent("studio:saveAll"));
          break;
        case "project.close":
          window.dispatchEvent(new CustomEvent("studio:closeProject"));
          break;
        default:
          break;
      }
    },
    [setTheme],
  );

  // Matches a KeyboardEvent against a shortcut's keysRaw string
  const matchShortcut = useCallback(
    (e: KeyboardEvent, keysRaw: string): boolean => {
      const parts = keysRaw.split("+");
      const needsMeta = parts.includes("meta"); // means Cmd on Mac, Ctrl on Win/Linux
      const needsShift = parts.includes("shift");
      const needsAlt = parts.includes("alt");
      const needsCtrl = parts.includes("ctrl"); // explicit Ctrl (used in non-Mac combos)
      const key = parts[parts.length - 1];

      const eKey =
        e.key === ","
          ? "comma"
          : e.key === "\\"
            ? "backslash"
            : e.key === "/"
              ? "slash"
              : e.key === "`"
                ? "backtick"
                : (e.key ?? "").toLowerCase();

      // "meta" in keysRaw means Cmd on Mac, Ctrl on Win/Linux
      const metaPressed = isMac ? e.metaKey : e.ctrlKey;

      return (
        (needsMeta ? metaPressed : !e.metaKey && (isMac || !e.ctrlKey)) &&
        (needsShift ? e.shiftKey : !e.shiftKey) &&
        (needsAlt ? e.altKey : !e.altKey) &&
        (needsCtrl ? e.ctrlKey : true) &&
        eKey === key
      );
    },
    [],
  );

  // Set of shortcut IDs that are handled natively by Monaco or the CodeEditor
  // The page handler must NOT intercept these – they are passed through.
  const EDITOR_NATIVE_IDS = new Set([
    "file.save",
    "run.code",
    "view.terminal",
    "view.split",
    "editor.find",
    "editor.toggleComment",
    "editor.formatDocument",
    "editor.goToLine",
    // "file.new", "file.newFolder", "file.closeTab" – not in DEFAULT_SHORTCUTS
  ]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Always open command palette on F1
      if (e.key === "F1") {
        e.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }

      for (const sc of shortcuts) {
        if (matchShortcut(e, sc.keysRaw)) {
          // ⚡ Editor‑native shortcuts: let Monaco/CodeEditor handle them
          if (EDITOR_NATIVE_IDS.has(sc.id)) {
            return; // do NOT preventDefault, event bubbles to Monaco
          }

          e.preventDefault(); // Studio‑handled shortcuts

          switch (sc.id) {
            case "palette.open":
              setCommandPaletteOpen(true);
              break;
            case "view.search":
              setActiveView("search");
              break;
            case "view.git":
              setActiveView("git");
              break;
            // case "view.extensions": // Extensions module disabled
            //   setActiveView("extensions");
            //   break;
            case "view.explorer":
              setActiveView("code");
              break;
            case "file.closeTab":
              window.dispatchEvent(new CustomEvent("studio:closeTab"));
              break;
            case "settings.open":
              setActiveView("settings");
              break;
            case "copilot.toggle":
              setActiveView((prev) =>
                prev === "copilot" ? "code" : "copilot",
              );
              break;
            case "view.minimap":
              setEditorSettings((p) => ({ ...p, minimap: !p.minimap }));
              break;
            case "view.wordWrap":
              setEditorSettings((p) => ({
                ...p,
                wordWrap: p.wordWrap === "off" ? "on" : "off",
              }));
              break;
            case "view.lineNumbers":
              setEditorSettings((p) => ({
                ...p,
                lineNumbers: p.lineNumbers === "on" ? "off" : "on",
              }));
              break;
            default:
              // For any other future Studio‑handled shortcut, dispatch custom event
              window.dispatchEvent(new CustomEvent(`studio:shortcut:${sc.id}`));
          }
          return; // only one shortcut match per keydown
        }
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [shortcuts, matchShortcut]);

  // "git" (Source Control) is rendered inside CodeEditorView's own sidebar
  // slot — same mechanism as "search" — rather than as its own full-width
  // tab, so it needs to share this group too.
  const isCodeView =
    activeView === "code" ||
    activeView === "search" ||
    activeView === "copilot" ||
    activeView === "git";

  return (
    <div className="h-screen flex flex-col bg-studio-bg overflow-hidden">
      {/* Command Palette */}
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        editorRef={editorRef}
        onAction={handlePaletteAction}
      />

      {/* Top Bar */}
      <header className="h-16 bg-studio-panel border-b border-studio-border flex items-center justify-between px-4 shrink-0">
        <div className="flex items-center gap-3.5">
          <Link
            href="/"
            className="flex items-center gap-2"
            aria-label="DLWΛY home"
          >
            <LogoMark className="h-8 w-8" />
          </Link>
          <span className="text-sm font-display font-semibold tracking-[0.08em] text-muted-foreground hidden sm:inline">
            DLWΛY
          </span>
          <ChevronLeft className="h-4 w-4 text-muted-foreground/40 hidden sm:inline" />
          <span className="text-sm text-muted-foreground hidden sm:inline max-w-[180px] truncate">
            {workspaceName}
          </span>
        </div>

        <div className="flex-1 max-w-xl mx-5">
          <button
            className="w-full h-10 text-sm bg-studio-bg border border-studio-border rounded-md text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors flex items-center px-3.5 gap-2.5"
            onClick={() => setCommandPaletteOpen(true)}
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="flex-1 text-left">
              Search files and commands...
            </span>
            <kbd className="text-[9px] font-mono bg-muted px-1 py-0.5 rounded">
              {`${cmdKey}⇧P`}
            </kbd>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {/* <Badge
              variant="outline"
              className="text-xs h-6 border-primary/30 text-primary hidden sm:inline-flex"
            >
              v2.0
            </Badge> */}
          {activeDataset && (
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <button
                  onClick={() => setActiveView("data")}
                  className="hidden sm:flex items-center gap-2 h-8 px-2.5 rounded-md border border-success/30 bg-success/10 text-success hover:bg-success/20 transition-colors text-xs font-medium"
                >
                  <span className="h-2 w-2 rounded-full bg-success shrink-0 animate-pulse" />
                  <Database className="h-3.5 w-3.5 shrink-0" />
                  <span className="max-w-[140px] truncate">
                    {activeDataset.name}
                  </span>
                  <span className="text-success/60 shrink-0">
                    ·{" "}
                    {(activeDataset.access === "inline"
                      ? activeDataset.records.length
                      : activeDataset.totalRows
                    ).toLocaleString()}{" "}
                    rows
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="text-xs">
                Active dataset — click to open Data Hub
              </TooltipContent>
            </Tooltip>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10"
            onClick={cycleTheme}
            suppressHydrationWarning
          >
            {mounted && <ThemeIcon className="h-5 w-5" />}
          </Button>
          <button
            onClick={() => setActiveView("user")}
            className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center hover:bg-primary/20 transition-colors"
            title={mounted ? user?.name || "Account" : "Account"}
            suppressHydrationWarning
          >
            <span
              className="text-primary text-sm font-bold"
              suppressHydrationWarning
            >
              {initials}
            </span>
          </button>
        </div>
      </header>

      {/* Main Area */}
      <div className="flex-1 flex overflow-hidden">
        {/* Icon Sidebar */}
        <aside className="w-16 bg-studio-sidebar border-r border-studio-border flex flex-col items-center py-3 justify-between shrink-0">
          <div className="space-y-2">
            {sidebarIcons.map((item) => (
              <Tooltip key={item.id} delayDuration={300}>
                <TooltipTrigger asChild>
                  {(() => {
                    const projectGated = mounted && !projectOpen && !UNGATED_VIEWS.has(item.id);
                    const disabled = projectGated || (item.id === "prepflow" && !activeDataset);
                    const disabledReason = projectGated
                      ? "Open a project first"
                      : item.id === "prepflow" && !activeDataset
                        ? "PrepFlow (Preprocessing) — load data in Data Hub first"
                        : null;
                    return (
                      <button
                        onClick={() => {
                          if (!disabled) setActiveView(item.id);
                        }}
                        disabled={disabled}
                        aria-label={disabledReason ?? item.label}
                        className={`h-12 w-12 flex items-center justify-center rounded-lg transition-colors relative active:scale-95 ${
                          activeView === item.id
                            ? "text-studio-icon-active"
                            : disabled
                              ? "text-studio-icon/40 cursor-not-allowed"
                              : "text-studio-icon hover:text-foreground hover:bg-muted"
                        }`}
                      >
                        {activeView === item.id && (
                          <motion.div
                            layoutId="studio-sidebar-active"
                            className="absolute inset-0 rounded-lg bg-primary/10 border-l-2 border-primary"
                            transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
                          />
                        )}
                        <item.icon className="h-6 w-6 relative z-10" />
                      </button>
                    );
                  })()}
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {mounted && !projectOpen && !UNGATED_VIEWS.has(item.id)
                    ? "Open a project first"
                    : item.id === "prepflow" && !activeDataset
                      ? "Load data in Data Hub first"
                      : item.label}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div className="space-y-2">
            {bottomIcons.map((item) => {
              const projectGated = mounted && !projectOpen && !UNGATED_VIEWS.has(item.id);
              return (
                <Tooltip key={item.id} delayDuration={300}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => {
                        if (projectGated) return;
                        setActiveView((prev) =>
                          prev === item.id ? "code" : item.id,
                        );
                      }}
                      disabled={projectGated}
                      aria-label={projectGated ? "Open a project first" : item.label}
                      className={`h-12 w-12 flex items-center justify-center rounded-lg transition-colors relative active:scale-95 ${
                        activeView === item.id
                          ? "text-studio-icon-active"
                          : projectGated
                            ? "text-studio-icon/40 cursor-not-allowed"
                            : "text-studio-icon hover:text-foreground hover:bg-muted"
                      }`}
                    >
                      {activeView === item.id && (
                        <motion.div
                          layoutId="studio-sidebar-active"
                          className="absolute inset-0 rounded-lg bg-primary/10 border-l-2 border-primary"
                          transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
                        />
                      )}
                      <item.icon className="h-6 w-6 relative z-10" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="text-xs">
                    {projectGated ? "Open a project first" : item.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </aside>

        {/* View Content — each view lazy-mounts on first visit (dynamic
            import), then stays mounted and is hidden via CSS afterward so
            its state persists across tab switches. */}
        <div className="flex-1 flex flex-col overflow-hidden relative">
          <div
            style={{ display: activeView === "projects" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("projects") && (
              <ProjectsView onNavigateToCode={handleNavigateToCode} />
            )}
          </div>
          {/* Code / Search / Copilot / Source Control views share the same
              CodeEditorView — Source Control renders in its sidebar slot,
              exactly like Search does, instead of taking the whole tab. */}
          <div
            style={{ display: isCodeView ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {(visitedViews.has("code") ||
              visitedViews.has("search") ||
              visitedViews.has("copilot") ||
              visitedViews.has("git")) && (
              <CodeEditorView
                showSearch={activeView === "search"}
                showSourceControl={activeView === "git"}
                onCursorChange={handleCursorChange}
                onEditorStatusChange={handleEditorStatusChange}
                generatedCode={generatedCode}
                editorRefCallback={handleEditorRef}
                editorSettings={editorSettings}
                onEditorSettingsChange={setEditorSettings}
                showCopilot={activeView === "copilot"}
                dataRegistry={dataRegistry}
                onModelEstimate={setCodeModelEstimate}
                onOpenProjectsView={handleOpenProjectsView}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "model" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("model") && (
              <ModelBuilderView
                onGenerateCode={handleGenerateCode}
                dataRegistry={dataRegistry}
                onDataRegistryChange={setDataRegistry}
                sharedDataset={activeDataset}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "data" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("data") && (
              <DataHubView
                dataRegistry={dataRegistry}
                onDataRegistryChange={setDataRegistry}
                edaMode={editorSettings.edaMode}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "prepflow" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("prepflow") && (
              <PrepFlowPanel
                activeDataset={activeDataset}
                availableDatasets={dataRegistry.sources}
                onOpenDataHub={handleOpenDataHubView}
                onSampleLoaded={handlePrepFlowSampleLoaded}
                onMaterialize={handlePrepFlowMaterialize}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "dashboard" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("dashboard") && <DashboardView dataRegistry={dataRegistry} />}
          </div>
          <div
            style={{ display: activeView === "deploy" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("deploy") && <DeploymentView />}
          </div>
          <div
            style={{ display: activeView === "finetune" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("finetune") && <FineTuneView dataRegistry={dataRegistry} />}
          </div>
          <div
            style={{ display: activeView === "user" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("user") && <AccountPanel />}
          </div>
          <div
            style={{ display: activeView === "settings" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("settings") && (
              <SettingsPanel
                settings={editorSettings}
                onSettingsChange={setEditorSettings}
                shortcuts={shortcuts}
                onShortcutsChange={setShortcuts}
                defaultShortcuts={DEFAULT_SHORTCUTS}
              />
            )}
          </div>
          {/* Extensions module disabled
            <div
              style={{ display: activeView === "extensions" ? "flex" : "none" }}
              className="flex-1 flex-col overflow-hidden h-full"
            >
              <ExtensionsView />
            </div>
            */}
        </div>
      </div>

      {/* Status Bar — Explorer only; every other module hides it entirely
          rather than showing stale/placeholder values. */}
      {activeView === "code" && (
        <StatusBar
          line={editorInfo.line}
          col={editorInfo.col}
          language={editorInfo.language}
          spaces={editorSettings.tabSize}
          branch={gitState.hasRepo ? gitState.branch.current : undefined}
          errors={editorDiagnostics.errors}
          warnings={editorDiagnostics.warnings}
          formatterAvailable={editorDiagnostics.formatterAvailable}
        />
      )}
    </div>
  );
};

export default Studio;
