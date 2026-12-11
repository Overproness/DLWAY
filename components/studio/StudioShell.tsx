"use client";

import { watchForModelsToCompare } from "@/lib/ml/compareModelsAuto";
import { LogoMark, Wordmark } from "@/components/brand/Logo";
import { StudioLoading } from "./StudioLoading";
import { GpuPerformanceHelp } from "./GpuPerformanceHelp";
import { ProjectDetailsPopover } from "./projects/ProjectDetailsPopover";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useTheme } from "@/hooks/use-theme";
import { Compass,
  BarChart3,
  BookOpen,
  Boxes,
  BrainCircuit,
  ChevronDown,
  ChevronLeft,
  Code,
  Database,
  FolderKanban,
  GitBranch,
  MessageSquareWarning,
  Monitor,
  Moon,
  Plug,
  Rocket,
  Search,
  Settings,
  // Puzzle, // Extensions module disabled — see ExtensionsView import below
  Sparkles,
  Sun,
  Waypoints,
  Workflow,
  FlaskConical,
} from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
// Extensions module temporarily disabled — import { ExtensionsView } from "@/components/studio/Extensions";
import { CommandPalette } from "@/components/studio/editor/CommandPalette";
import { ProjectLockOverlay } from "@/components/studio/ProjectLockOverlay";
import { useAccountStore } from "@/lib/account-store";
import { AiRuntime } from "./ai/AiRuntime";
import { AiFeatureGate } from "./ai/AiFeatureGate";
import { OPEN_STUDIO_AGENT, type OpenStudioAgentRequest } from "./ai/events";
const StudioAgentPanel = dynamic(() => import("./ai/StudioAgentPanel").then(module => module.StudioAgentPanel), { ssr: false });
import { setFormulaUser } from "@/lib/formula/library/misc";
import { storeBlob } from "@/lib/dataHub/storage";
import { warmEngineInBackground } from "@/lib/dataHub/engine";
import { legacyDataRegistryFromProject } from "@/lib/dataHub/model/legacyDataRegistry";
import { mergeDataRegistry } from "@/lib/dataHub/model/mergeDataRegistry";
import { JobToasts } from "@/components/studio/jobs/JobToasts";
import { useFolderWatch } from "@/components/studio/useFolderWatch";
import { useJobLeaveGuard } from "@/components/studio/useJobLeaveGuard";
// Asks before the open project is switched or closed while a pipeline is running in it. Loaded on its own, like the other pipeline services.
const RunGuardDialog = dynamic(() => import("@/components/studio/pipelines/RunGuardDialog").then((m) => m.RunGuardDialog), { ssr: false });
// Asks before a pipeline writes to a database (what it will do, and — by the connection's write mode — a click, the table's name, or the dry run's rows).
const WriteApprovalDialog = dynamic(() => import("@/components/studio/pipelines/WriteApprovalDialog").then((m) => m.WriteApprovalDialog), { ssr: false });
const PublishSignInDialog = dynamic(() => import("@/components/studio/pipelines/PublishSignInDialog").then((m) => m.PublishSignInDialog), { ssr: false });
import { RemoteComputeButton } from "@/components/studio/runtime/RemoteComputeButton";
import { NotificationCenter } from "@/components/studio/governance/NotificationCenter";
import { registerGcJobHandler } from "@/lib/jobs/handlers/gc";
import { registerProfileJobHandler } from "@/lib/jobs/handlers/profile";
import { registerBundleExportJobHandler } from "@/lib/jobs/handlers/bundleExport";
import { registerArchiveJobHandler } from "@/lib/jobs/handlers/archive";
import { registerPipelineStepJobHandler } from "@/lib/jobs/handlers/pipelineStep";
import { registerLiveJobHandlers } from "@/lib/jobs/liveWork";
import { startScheduler } from "@/lib/jobs/runner";
import { registerJobHandler } from "@/lib/jobs/runner";
import { OPEN_JOBS_EVENT, startJobNotifier } from "@/lib/jobs/notify";
import { OPEN_VIEW_EVENT, requestOpenView, type OpenViewRequest } from "@/lib/studioNavigation";
import { getActiveProjectId } from "@/lib/project-store";
const LabsHost = dynamic(() => import("@/components/studio/labs/LabsHost").then((m) => m.LabsHost), { ssr: false });
const StudioOnboarding = dynamic(() => import("./onboarding/StudioOnboarding").then((m) => m.StudioOnboarding), { ssr: false });
// Spelled out here so the top bar does not load the tour to name its event.
const GUIDE_EVENT = "studio:guide";
const GlobalSearch = dynamic(() => import("./search/GlobalSearch").then(module => module.GlobalSearch), { ssr: false });
import { REQUEST_RUNNER_EVENT } from "@/lib/studio/runConsole";
import { OPEN_APPEARANCE_EVENT, type AppearanceTab } from "@/lib/studio/explorerAppearance";
import { feedbackModuleForView } from "@/lib/feedback";
import { PROJECT_REQUEST_EVENT, useProjectRequestActive } from "@/lib/studio/projectRequests";
import {
  VIEW_TITLES,
  isStudioView,
  moduleOf,
  parseStudioPath,
  studioDocumentTitle,
  studioPath,
  type StudioView,
} from "@/lib/studio/views";
import type {
  DataHubCell,
  DataRegistry,
  DataSource,
  ParsedDataset,
} from "@/lib/dataHub/types";
import {
  getActiveProject,
  subscribeProject,
  upsertAsset,
  initProjectStore,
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
  return <StudioLoading compact title="Loading workspace tools" description="Preparing this view for its first use." />;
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
const ExperimentsView = memo(dynamic(
  () => import("@/components/studio/experiments/ExperimentsView").then((m) => m.ExperimentsView),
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
const PipelinesView = memo(dynamic(
  () => import("@/components/studio/Pipelines").then((m) => m.PipelinesView),
  { ssr: false, loading: ViewLoadingFallback },
));
const ResearchView = memo(dynamic(
  () => import("@/components/studio/Research").then(m => m.ResearchView),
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
const SettingsView = memo(dynamic(
  () => import("@/components/studio/settings/SettingsView").then((m) => m.SettingsView),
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
    id: "search.global",
    action: "Search Studio",
    keys: `${cmdKey}+K`,
    keysRaw: "meta+k",
    defaultKeys: `${cmdKey}+K`,
    defaultKeysRaw: "meta+k",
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
interface SidebarItem {
  id: StudioView;
  icon: typeof Code;
  label: string;
  /** Shown beside the label while the sidebar is open, and read out with it. */
  shortcut?: string;
}

interface SidebarModule extends SidebarItem {
  /** The module's own tools. They take up sidebar room only while the module is open. */
  tools?: SidebarItem[];
}

const sidebarModules: SidebarModule[] = [
  { id: "projects", icon: FolderKanban, label: "Projects" },
  {
    id: "code",
    icon: Code,
    label: "Explorer",
    shortcut: `${cmdKey}⇧E`,
    tools: [
      { id: "search", icon: Search, label: "Search", shortcut: `${cmdKey}⇧F` },
      { id: "git", icon: GitBranch, label: "Source Control", shortcut: `${cmdKey}⇧G` },
      // { id: "extensions", icon: Puzzle, label: "Extensions", shortcut: `${cmdKey}⇧X` }, // Extensions module disabled
      { id: "copilot", icon: Sparkles, label: "AI Copilot", shortcut: `${cmdKey}⇧A` },
    ],
  },
  { id: "model", icon: Boxes, label: "Model Builder" },
  { id: "experiments", icon: FlaskConical, label: "Experiments" },
  {
    id: "data",
    icon: Database,
    label: "Data Hub",
    tools: [
      { id: "connections", icon: Plug, label: "Database connections" },
      { id: "prepflow", icon: Workflow, label: "PrepFlow (Preprocessing)" },
    ],
  },
  { id: "pipelines", icon: Waypoints, label: "Pipelines" },
  { id: "research", icon: BookOpen, label: "Research" },
  { id: "dashboard", icon: BarChart3, label: "Dashboard" },
  { id: "deploy", icon: Rocket, label: "Deployment" },
  { id: "finetune", icon: BrainCircuit, label: "Fine-Tune" },
];

const settingsItem: SidebarItem = { id: "settings", icon: Settings, label: "Settings", shortcut: `${cmdKey},` };

// Every view is project-scoped except these two — Projects (how you open/create one) and
// Settings (which holds the account) are usable with no project open. Everything else needs
// *some* project active (browser-only or disk-backed; see projectOpen in the Studio component)
// before it's clickable, so there's no way to end up editing/wrangling data with nowhere for it
// to land.
const UNGATED_VIEWS = new Set<StudioView>(["projects", "settings"]);

// dataSourceFromAsset/dataRegistryFromProject used to live here — replaced by
// lib/dataHub/model/legacyDataRegistry.ts's legacyDataRegistryFromProject, which reads the
// versioned Dataset/DatasetVersion/DatasetAsset model (lib/dataHub/model/) instead of
// hand-reconstructing DataSource fields from ProjectAsset.metadata. See that file's header
// comment for why this is a "minimal, behavior-preserving swap" rather than a bigger rewrite.

/**
 * One row of the sidebar. The sidebar is a narrow strip of icons that opens into a full list when the
 * pointer is over it (or keyboard focus is in it); this row's label is what the open list shows, so
 * there are no per-icon tooltips. Opening is done in CSS by the `group/rail` on the <aside>, so
 * nothing here re-renders on hover.
 */
function SidebarButton({
  item,
  active,
  within = false,
  compact = false,
  disabledReason,
  onSelect,
}: {
  item: SidebarItem;
  active: boolean;
  /** One of this module's tools is the open view. */
  within?: boolean;
  compact?: boolean;
  disabledReason: string | null;
  onSelect: (id: StudioView) => void;
}) {
  const disabled = disabledReason !== null;
  const spoken = item.shortcut ? `${item.label} (${item.shortcut})` : item.label;
  return (
    // aria-disabled, not disabled: a disabled button can't be focused, and the reason it is
    // unavailable is part of what the open sidebar shows.
    <button
      type="button"
      onClick={() => {
        if (!disabled) onSelect(item.id);
      }}
      aria-disabled={disabled}
      data-tour={`nav-${item.id}`}
      aria-current={active ? "page" : undefined}
      aria-label={disabledReason ?? spoken}
      className={`relative flex w-full shrink-0 items-center overflow-hidden rounded-lg text-left transition-colors ${
        compact
          ? "h-9 [@media(max-height:800px)]:h-8"
          : "h-11 [@media(max-height:800px)]:h-9"
      } ${
        active
          ? "text-studio-icon-active"
          : disabled
            ? "text-studio-icon/40 cursor-not-allowed"
            : `${within ? "text-foreground" : "text-studio-icon hover:text-foreground"} hover:bg-muted active:scale-[0.98]`
      }`}
    >
      {active && (
        <motion.div
          layoutId="studio-sidebar-active"
          className="absolute inset-0 rounded-lg bg-primary/10 border-l-2 border-primary"
          transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
        />
      )}
      <span className={`relative z-10 grid shrink-0 place-items-center ${compact ? "w-[38px]" : "w-11"}`}>
        <item.icon className={compact ? "h-[18px] w-[18px]" : "h-[22px] w-[22px]"} />
      </span>
      <span
        className="relative z-10 flex min-w-0 flex-1 items-center gap-2 pr-3 text-sm opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-has-[:focus-visible]/rail:opacity-100 motion-reduce:transition-none"
        aria-hidden="true"
      >
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate">{item.label}</span>
          {disabled && <span className="truncate text-[11px] font-normal text-muted-foreground">{disabledReason}</span>}
        </span>
        {item.shortcut && !disabled && (
          <kbd className="ml-auto shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{item.shortcut}</kbd>
        )}
      </span>
    </button>
  );
}

/** A sidebar row that goes to a page instead of a view (the bug report form). Same look as SidebarButton. */
function SidebarLink({ label, icon: Icon, href }: { label: string; icon: typeof Code; href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      aria-label={`${label} (opens in a new tab)`}
      className="relative flex h-11 w-full shrink-0 items-center overflow-hidden rounded-lg text-left text-studio-icon transition-colors hover:bg-muted hover:text-foreground active:scale-[0.98] [@media(max-height:800px)]:h-9"
    >
      <span className="relative z-10 grid w-11 shrink-0 place-items-center">
        <Icon className="h-[22px] w-[22px]" />
      </span>
      <span
        className="relative z-10 min-w-0 flex-1 truncate pr-3 text-sm opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-has-[:focus-visible]/rail:opacity-100 motion-reduce:transition-none"
        aria-hidden="true"
      >
        {label}
      </span>
    </a>
  );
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

export function Studio() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // Gates `mounted` (and therefore project-gating below) on the IndexedDB-backed
    // project store finishing hydration, not just on the client mounting — reading
    // getActiveProject()/readManifest before this resolves would otherwise see a
    // still-empty cache. initProjectStore() is idempotent and safe even if it's ever
    // called more than once (e.g. React StrictMode's double-invoke in dev).
    let cancelled = false;
    void initProjectStore().finally(() => {
      if (!cancelled) setMounted(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // One-time job-system bootstrap: register the handlers that exist ("gc" — enqueued by the code editor when a project closes;
  // "profile" — DatasetLibrary.tsx's per-row "Profile" action) and start the scheduler so
  // enqueued jobs actually run. Both register functions are themselves idempotent, so this being
  // safe under React StrictMode's dev double-invoke doesn't depend on the empty deps array alone.
  useEffect(() => {
    registerGcJobHandler();
    registerProfileJobHandler();
    registerBundleExportJobHandler();
    registerArchiveJobHandler();
    registerPipelineStepJobHandler();
    registerLiveJobHandlers();
    // Register a lightweight delegate synchronously so a recovered job can never start
    // before its lazily loaded implementation is ready.
    registerJobHandler('extract', async context => {
      const { researchExtractionJob } = await import('@/lib/research/workflow');
      return researchExtractionJob(context);
    });
    registerJobHandler('researchStage', async context => {
      const { researchFigureJob } = await import('@/lib/research/workflow');
      return researchFigureJob(context);
    });
    registerJobHandler('ocr', async context => {
      const { researchOcrJob } = await import('@/lib/research/workflow');
      return researchOcrJob(context);
    });
    registerJobHandler('integrity', async context => {
      const { integrityJob } = await import('@/lib/dataHub/integrity/background');
      return integrityJob(context);
    });
    let recoveryCleanup: (() => void) | undefined, stopped = false;
    void import('@/lib/research/workflow').then(module => { if (!stopped) recoveryCleanup = module.installResearchRecovery(); });
    // Dynamic, not a static top-level import: lib/pipelines/adapters's registration chain pulls
    // in the full PrepFlow transform registry (prepFlowGraphAdapter.ts's own self-registration
    // import) — a static import here would bloat this page's own eager bundle with everything
    // PrepFlowPanel currently only loads lazily. This still runs at Studio boot (so a pipeline run
    // never depends on which panel happens to be open first), just as a separately-fetched chunk.
    void import("@/lib/pipelines/adapters");
    const stopScheduler = startScheduler();
    return () => { stopped = true; recoveryCleanup?.(); stopScheduler(); };
  }, []);

  // Pipelines with a schedule or a dataset trigger run from here, so they don't depend on which panel
  // is open. Dynamic for the same bundle reason as the adapter import above; best effort, only while
  // Studio is open in this tab (lib/pipelines/runtime/scheduler.ts).
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/pipelines/runtime/scheduler").then((m) => {
      if (!cancelled) stop = m.startPipelineScheduler();
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // Pipelines are also copied into the project's folder on disk (when it is open), as they are saved, published and run.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/pipelines/portability/folderMirror").then((m) => {
      if (!cancelled) stop = m.startPipelineMirror();
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // Start downloading the data engine as soon as the studio is up, in the background, so profiling, Transform and dashboards find it ready instead of
  // downloading it at the moment someone clicks (the "Preparing dataset…" wait).
  useEffect(() => warmEngineInBackground(), []);

  // Desktop alerts / webhook when jobs finish (lib/jobs/notify.ts). Also starts once for the app.
  useEffect(() => startJobNotifier(), []);
  // One alert when a pipeline RUN ends (a failure, a gate, a warning, or a finish) — dynamic like the scheduler, for the bundle.
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/pipelines/runtime/runNotify").then((m) => {
      if (!cancelled) stop = m.startRunNotifier();
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  // The open view is part of the address (/studio/datahub, /studio/explorer/search, …), so a
  // reload, a bookmark or Back lands on it. Views stay mounted across switches, which is why the
  // address is written with the History API here instead of being navigated to.
  const pathname = usePathname();
  const [activeView, setActiveViewState] = useState<StudioView>(() => parseStudioPath(pathname)?.view ?? "code");
  const [visitedViews, setVisitedViews] = useState<Set<StudioView>>(() => new Set([activeView]));
  /** The open section of Settings; the last part of its address. */
  const [settingsSection, setSettingsSection] = useState<string | null>(() => {
    const at = parseStudioPath(pathname);
    return at?.view === "settings" ? at.rest : null;
  });
  const activeViewRef = useRef(activeView);
  const settingsSectionRef = useRef(settingsSection);
  /** A spot inside the open Settings section to bring into view (`#provider`); `nonce` makes asking for the same spot twice count. */
  const [settingsAnchor, setSettingsAnchor] = useState<{ id: string; nonce: number } | null>(null);

  // State and address change together, in the caller's own tick: with the two always in step, a
  // late pathname update from an earlier switch can never pull the view back (see the effect below).
  // `replace` is for moves the user did not ask for, so Back never walks into one.
  const setActiveView = useCallback(
    (
      next: StudioView | ((previous: StudioView) => StudioView),
      options: { replace?: boolean; section?: string | null; hash?: string } = {},
    ) => {
      const view = typeof next === "function" ? next(activeViewRef.current) : next;
      const section = view === "settings" ? (options.section !== undefined ? options.section : settingsSectionRef.current) : null;
      activeViewRef.current = view;
      setActiveViewState(view);
      setVisitedViews(previous => previous.has(view) ? previous : new Set(previous).add(view));
      if (view === "settings") {
        settingsSectionRef.current = section;
        setSettingsSection(section);
      }
      const path = studioPath(view, section);
      if (options.hash && view === "settings") setSettingsAnchor({ id: options.hash, nonce: Date.now() });
      const hash = options.hash ? `#${options.hash}` : "";
      if (window.location.pathname === path && (!options.hash || window.location.hash === hash)) return;
      // A switch the user made starts from a clean address; a correction keeps what was on it.
      if (options.replace) window.history.replaceState(null, "", path + window.location.search + (options.hash ? hash : window.location.hash));
      else window.history.pushState(null, "", path + hash);
    },
    [],
  );

  // Back/Forward and links into Studio. Read from the real address, not from `pathname`, which
  // can lag a switch or two behind it.
  useEffect(() => {
    const at = parseStudioPath(window.location.pathname);
    // The bare /studio (or a path naming no view) gets the address of the view on screen; an old
    // address such as /studio/account is rewritten to the one it stands for.
    // A link such as /studio/settings/copilot#provider also names a spot inside the section.
    if (at) setActiveView(at.view, { replace: true, section: at.rest, hash: at.view === "settings" ? window.location.hash.slice(1) || undefined : undefined });
    else setActiveView(activeViewRef.current, { replace: true });
  }, [pathname, setActiveView]);

  const railRef = useRef<HTMLElement>(null);
  const lastWorkViewRef = useRef<StudioView>("code");
  useEffect(() => {
    document.title = studioDocumentTitle(activeView);
    if (activeView !== "settings") lastWorkViewRef.current = activeView;
    // A view opened by shortcut or from another view may sit outside a scrolled sidebar.
    railRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [activeView]);

  const handleSettingsSectionChange = useCallback(
    (section: string) => setActiveView("settings", { section, replace: true }),
    [setActiveView],
  );

  // A clicked job alert asks for the job centre, which lives in the Data Hub view.
  useEffect(() => {
    const onOpenJobs = () => setActiveView("data");
    window.addEventListener(OPEN_JOBS_EVENT, onOpenJobs);
    return () => window.removeEventListener(OPEN_JOBS_EVENT, onOpenJobs);
  }, [setActiveView]);
  // A view can ask for another one (a finished pipeline package opening Deployment).
  useEffect(() => {
    const onOpenView = (event: Event) => {
      const { view, tab, target, projectId } = (event as CustomEvent<OpenViewRequest>).detail ?? {};
      if (projectId && projectId !== getActiveProjectId()) return;
      if (!isStudioView(view)) return;
      // For Settings, `tab` names the section to land on and `target.anchor` the spot inside it.
      setActiveView(view, view === "settings" && tab ? { section: tab, hash: target?.anchor } : undefined);
    };
    window.addEventListener(OPEN_VIEW_EVENT, onOpenView);
    return () => window.removeEventListener(OPEN_VIEW_EVENT, onOpenView);
  }, [setActiveView]);
  // Starts false to match SSR (no localStorage there); the subscribeProject effect below
  // corrects it immediately post-mount from the real, persisted active-project id. Every tab but
  // Projects and Settings is gated behind this — see UNGATED_VIEWS and the sidebar render below.
  const [projectOpen, setProjectOpen] = useState(false);
  // Views mount lazily on first visit and then stay mounted (matching the
  // pre-existing "hidden via CSS for state persistence" behavior) — see the
  // dynamic() definitions above.
  // The Code editor owns the only code runner, and it is what creates and opens projects. A view
  // that needs either before the editor was ever opened (Model Builder's Train, the Projects view)
  // asks for it here; it then mounts hidden, like any other visited view.
  const [runnerRequested, setRunnerRequested] = useState(false);
  useEffect(() => {
    const onRequestRunner = () => setRunnerRequested(true);
    window.addEventListener(REQUEST_RUNNER_EVENT, onRequestRunner);
    window.addEventListener(PROJECT_REQUEST_EVENT, onRequestRunner);
    return () => {
      window.removeEventListener(REQUEST_RUNNER_EVENT, onRequestRunner);
      window.removeEventListener(PROJECT_REQUEST_EVENT, onRequestRunner);
    };
  }, []);
  // A project that was asked for and is not open yet (lib/studio/projectRequests.ts).
  const projectRequestActive = useProjectRequestActive();
  // Bounces off a gated view the moment there's no open project to back it — covers closing the
  // active project (CodeEditor's closeProject) or deleting it (Projects.tsx) while sitting on,
  // say, Data Hub. Waits for `mounted` so this doesn't fire on projectOpen's default-false SSR
  // value and yank a returning user (who does have a project) into Projects for one frame.
  // A project on its way — being created, or waiting on the folder prompt — is not "no project".
  useEffect(() => {
    if (!mounted || projectOpen || projectRequestActive) return;
    if (!UNGATED_VIEWS.has(activeView)) setActiveView("projects", { replace: true });
  }, [mounted, projectOpen, projectRequestActive, activeView, setActiveView]);
  // The name the Code editor says, once it is mounted. Until then (a reload on any other view) the header shows the stored project's name.
  const [editorProjectName, setEditorProjectName] = useState(() => {
    const workspace = getWorkspace();
    return workspace.projectOpened ? workspace.projectName : null;
  });
  const [storedProjectName, setStoredProjectName] = useState<string | null>(null);
  const workspaceName = editorProjectName ?? storedProjectName ?? "No project";
  const [dataRegistry, setDataRegistry] = useState<DataRegistry>({
    sources: [],
    activeId: null,
  });
  // Reactive mirror of getActiveProject()?.id — JobToasts needs an actual prop (it's a generic
  // component, not one that reads project-store directly), and unlike DataHub.tsx's occasional
  // point-of-use getActiveProject() calls, this one has to stay correct for as long as it's
  // mounted while the user switches projects.
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  useEffect(() => {
    // `cancelled` used to be declared but never reassigned — the cleanup function returned
    // subscribeProject()'s unsubscribe directly, so the "don't setState after unmount" guard
    // below was dead code. Now the cleanup also flips it, so an in-flight
    // legacyDataRegistryFromProject() call from just before unmount can't call setDataRegistry
    // on a gone component.
    let cancelled = false;
    let generation = 0;
    let currentProjectId: string | null = null;
    const syncProjectData = async (project: StudioProject | null) => {
      const request = ++generation;
      if (currentProjectId !== (project?.id ?? null)) {
        currentProjectId = project?.id ?? null;
        setDataRegistry({ sources: [], activeId: null });
      }
      setProjectOpen(!!project);
      setActiveProjectId(project?.id ?? null);
      setStoredProjectName(project?.name ?? null);
      const nextRegistry = await legacyDataRegistryFromProject(project);
      if (!cancelled && request === generation && getActiveProjectId() === (project?.id ?? null)) {
        // Merge, not replace: a live query-backed source (a DB table import's ephemeral token)
        // must survive this model-catch-up, which can only reconstruct it as a preview.
        setDataRegistry((prev) => mergeDataRegistry(prev, nextRegistry));
      }
    };
    void syncProjectData(getActiveProject());
    const unsubscribe = subscribeProject((project) => {
      void syncProjectData(project);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);
  // The Compare models page is added to the dashboard the first time scoring leaves two models to compare.
  useEffect(() => watchForModelsToCompare(), []);
  // Closes the project if its folder is deleted from disk, and trashes datasets whose files are —
  // pushed by the browser where it can (Chromium), otherwise found by a check on every module switch.
  useFolderWatch({ projectId: activeProjectId, activeView, enabled: mounted && projectOpen });

  // A dataset with a target gets its integrity checked when it gets a new version or its roles change (M8), as a background job. Loaded lazily, like the pipelines.
  useEffect(() => {
    if (!activeProjectId) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/dataHub/integrity/background").then((m) => {
      if (!cancelled) stop = m.watchIntegrity(activeProjectId);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [activeProjectId]);
  // The project's jobs are kept across a reload (lib/jobs/persist.ts): one that was running comes back failed with a Retry, a download comes back held with a Resume,
  // and the Studio Agent finds the jobs its steps started. Only jobs whose input is plain data are kept.
  useEffect(() => {
    if (!activeProjectId) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@/lib/jobs/persist")
      .then((m) => m.initJobPersistence(activeProjectId))
      .then((unsubscribe) => {
        if (cancelled) unsubscribe();
        else stop = unsubscribe;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [activeProjectId]);
  // Imports run in this tab, so leaving it while one is running asks first.
  useJobLeaveGuard();
  const activeDataset = useMemo<DataSource | null>(
    () =>
      dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null,
    [dataRegistry],
  );

  const handlePrepFlowSampleLoaded = useCallback(
    (datasetId: string, parsed: ParsedDataset) => {
      const records = parsed.rows.map((row) => {
        const record: Record<string, DataHubCell> = {};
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
        setEditorProjectName(
          workspace.projectOpened ? workspace.projectName : null,
        );
      }),
    [],
  );
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [generatedCode, setGeneratedCode] = useState<{ code: string; filename: string } | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [studioAgentOpen, setStudioAgentOpen] = useState(false);
  const askAiButton = useRef<HTMLButtonElement>(null);
  const [studioAgentRequest, setStudioAgentRequest] = useState<OpenStudioAgentRequest & { nonce: number }>();
  useEffect(() => {
    const open = (event: Event) => { setStudioAgentRequest({ ...((event as CustomEvent<OpenStudioAgentRequest>).detail ?? {}), nonce: Date.now() }); setStudioAgentOpen(true); };
    window.addEventListener(OPEN_STUDIO_AGENT, open);
    return () => window.removeEventListener(OPEN_STUDIO_AGENT, open);
  }, []);
  // Kept for explicit Data Hub quick actions; global and command shortcuts have one meaning everywhere.
  const [dataHubCommandPaletteOpen, setDataHubCommandPaletteOpen] = useState(false);
  const [editorSettings, setEditorSettings] = useState(DEFAULT_SETTINGS);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore browser preferences after hydration
    setEditorSettings(loadPersisted(SETTINGS_KEY, DEFAULT_SETTINGS));
  }, []);

  const [shortcuts, setShortcuts] = useState(DEFAULT_SHORTCUTS);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore customized shortcuts after hydration
    setShortcuts(loadPersistedShortcuts());
  }, []);

  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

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
  // The formulas USERNAME() and FULLNAME() answer with whoever is signed in.
  useEffect(() => {
    setFormulaUser(user ? { name: user.email ?? user.name ?? "", fullName: user.name ?? user.email ?? "" } : null);
  }, [user]);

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

  const handleGenerateCode = useCallback((code: string, filename = "generated_model.js") => {
    setGeneratedCode({ code, filename });
  }, []);

  const handleEditorRef = useCallback((ref: Parameters<OnMount>[0] | null) => {
    editorRef.current = ref;
  }, []);

  // Stable callbacks for the always-mounted view components below — every
  // tab is a sibling under this one component's state, so an inline arrow
  // here (a fresh function every render) would defeat that view's own
  // React.memo the moment ANY of this component's ~15 state variables
  // changes (e.g. a cursor move while on a completely different tab).
  const handleNavigateToCode = useCallback(() => setActiveView("code"), [setActiveView]);
  const handleOpenProjectsView = useCallback(() => setActiveView("projects"), [setActiveView]);
  const handleOpenDataHubView = useCallback(() => setActiveView("data"), [setActiveView]);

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
        case "nav.experiments":
          setActiveView("experiments");
          break;
        case "experiments.compare":
          setActiveView("experiments");
          requestOpenView({ view: "experiments", tab: "compare" });
          break;
        case "portable.export":
          // The Model Builder owns the export: it has the open design as it is on the canvas and the dataset it is bound to.
          setActiveView("model");
          requestOpenView({ view: "model", tab: "portable-export" });
          break;
        case "portable.desktop":
          setActiveView("model");
          requestOpenView({ view: "model", tab: "portable-desktop" });
          break;
        case "deploy.import":
        case "deploy.targets":
        case "deploy.checks":
        case "deploy.publish":
          // The Deployment view reads the request when it is mounted, or from the event when it already is.
          setActiveView("deploy");
          requestOpenView({ view: "deploy", tab: actionId.slice("deploy.".length) });
          break;
        case "deploy.open":
          if (typeof payload === "string") {
            setActiveView("deploy");
            requestOpenView({ view: "deploy", target: { deploymentId: payload } });
          }
          break;
        case "settings.open":
          setActiveView("settings", settingsSectionRef.current ? undefined : { section: "editor" });
          break;
        case "account.open":
          setActiveView("settings", { section: "profile" });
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
        case "theme.explorer":
        case "theme.fileIcons": {
          // The Explorer's own picker, where the choice shows on the real thing. The ask waits for the
          // palette to close and the Explorer to be on screen.
          const tab: AppearanceTab = actionId === "theme.explorer" ? "theme" : "icons";
          setActiveView("code");
          window.setTimeout(() => window.dispatchEvent(new CustomEvent(OPEN_APPEARANCE_EVENT, { detail: { tab } })), 200);
          break;
        }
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
    [setTheme, setActiveView],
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
        e.stopPropagation();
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
              e.stopPropagation();
              setCommandPaletteOpen(true);
              break;
            case "search.global":
              e.stopPropagation();
              if (!e.isComposing) setGlobalSearchOpen(true);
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
              setActiveView("settings", settingsSectionRef.current ? undefined : { section: "editor" });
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

    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [shortcuts, matchShortcut, activeView, setActiveView]);

  // "git" (Source Control) is rendered inside CodeEditorView's own sidebar
  // slot — same mechanism as "search" — rather than as its own full-width
  // tab, so it needs to share this group too.
  const isCodeView =
    activeView === "code" ||
    activeView === "search" ||
    activeView === "copilot" ||
    activeView === "git";

  const activeModule = moduleOf(activeView);
  const disabledReason = (view: StudioView): string | null => {
    if (mounted && !projectOpen && !UNGATED_VIEWS.has(view)) return "Open a project first";
    return null;
  };

  return (
    <div className="h-screen flex flex-col bg-studio-bg overflow-hidden">
      <AiRuntime />
      {globalSearchOpen && <GlobalSearch open onOpenChange={setGlobalSearchOpen} />}
      {mounted && <StudioOnboarding onNavigate={setActiveView} projectOpen={projectOpen} userName={user?.name} />}
      {/* Command Palette */}
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        editorRef={editorRef}
        onAction={handlePaletteAction}
      />

      {/* Blocks all gated views when the active project is already open (leader) in another tab */}
      <ProjectLockOverlay />

      {/* Top Bar */}
      <header className="min-h-16 bg-studio-panel border-b border-studio-border flex items-center justify-between px-3 sm:px-4 shrink-0">
        <div className="flex min-w-0 shrink-0 items-center gap-3.5">
          <Link
            href="/"
            className="flex items-center gap-2"
            aria-label="DLWAY home"
          >
            <LogoMark className="h-8 w-8" />
          </Link>
          <Wordmark className="text-sm font-display font-semibold tracking-[0.08em] text-muted-foreground hidden sm:inline whitespace-nowrap" />
          <ChevronLeft className="h-4 w-4 text-muted-foreground/40 hidden sm:inline" />
          {activeProjectId ? <ProjectDetailsPopover projectId={activeProjectId} onOpenProject={() => setActiveView("code")}>
            <button type="button" aria-label={`Project details for ${workspaceName}`} className="hidden max-w-[200px] min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring lg:flex">
              <span className="truncate">{workspaceName}</span><ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            </button>
          </ProjectDetailsPopover> : <span className="hidden max-w-[180px] truncate text-sm text-muted-foreground lg:inline">{workspaceName}</span>}
        </div>

        <div className="@container mx-2 w-10 min-w-0 flex-none sm:mx-5 sm:w-auto sm:flex-1 sm:max-w-xl">
          <button
            className="w-full h-10 overflow-hidden text-sm bg-studio-bg border border-studio-border rounded-md text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors flex items-center justify-center px-0 sm:px-3.5 gap-2.5"
            onClick={() => setGlobalSearchOpen(true)}
            data-tour="search"
            aria-label="Search Studio"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="hidden min-w-0 flex-1 truncate text-left sm:block">
              Find a feature…
            </span>
            <kbd className="hidden shrink-0 text-[9px] font-mono bg-muted px-1 py-0.5 rounded @[11rem]:inline">
              {`${cmdKey}K`}
            </kbd>
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button ref={askAiButton} data-tour="ask-ai" variant="outline" size="sm" aria-expanded={studioAgentOpen} aria-controls="studio-agent-panel" onClick={() => {
            const project = getActiveProject();
            const selected: Record<string, string | undefined> = { data: project?.active.datasetId, prepflow: project?.active.prepFlowId, model: project?.active.modelGraphId, dashboard: project?.active.visualReportId, finetune: project?.active.modelArtifactId, deploy: project?.active.deploymentId };
            if (!studioAgentOpen && selected[activeView]) setStudioAgentRequest({ assetId: selected[activeView], nonce: Date.now() });
            setStudioAgentOpen(previous => !previous);
          }}><Sparkles className="mr-1.5 h-4 w-4" />Ask AI</Button>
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
                  className="hidden xl:flex items-center gap-2 h-8 px-2.5 rounded-md border border-success/30 bg-success/10 text-success hover:bg-success/20 transition-colors text-xs font-medium"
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
                Active dataset, click to open Data Hub
              </TooltipContent>
            </Tooltip>
          )}
          <div className="hidden sm:block"><NotificationCenter /></div>
          <div className="hidden md:block"><RemoteComputeButton /></div>
          <GpuPerformanceHelp />
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10"
            data-tour="guide"
            onClick={() => window.dispatchEvent(new CustomEvent(GUIDE_EVENT))}
            aria-label="Getting started and tour"
            title="Getting started and tour"
          >
            <Compass className="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-10 w-10"
            onClick={cycleTheme}
            aria-label="Change theme"
            suppressHydrationWarning
          >
            {mounted && <ThemeIcon className="h-5 w-5" />}
          </Button>
          <button
            onClick={() => setActiveView("settings", { section: "profile" })}
            className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center hover:bg-primary/20 transition-colors"
            title={mounted ? user?.name || "Account" : "Account"}
            aria-label="Account"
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
        {/* Icon Sidebar. Nine modules; Explorer's and Data Hub's own tools sit under their module
            and only while it is open. The list scrolls when the window is too short for it (a small
            screen, or a high display scale), with Settings pinned below. */}
        <aside className="group/rail relative z-40 w-16 shrink-0 min-h-0">
          {/* The strip keeps its 64px of layout; the panel inside grows over the view beside it, so
              opening the sidebar never moves or re-lays-out what is on screen. */}
          <div className="absolute inset-y-0 left-0 flex w-16 flex-col overflow-hidden border-r border-studio-border bg-studio-sidebar transition-[width,box-shadow] duration-200 motion-reduce:transition-none hover:w-64 hover:shadow-[8px_0_24px_-12px_rgb(0_0_0/0.45)] group-has-[:focus-visible]/rail:w-64 [@media(hover:hover)]:hover:delay-100">
          <nav
            ref={railRef}
            aria-label="Studio modules"
            className="studio-rail flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden px-[10px] py-3 flex flex-col items-stretch gap-1.5 [@media(max-height:800px)]:gap-1 [@media(max-height:800px)]:py-2"
          >
            {sidebarModules.map((module) => {
              const open = activeModule === module.id;
              return (
                <div key={module.id} className="flex shrink-0 flex-col items-stretch">
                  <SidebarButton
                    item={module}
                    active={activeView === module.id}
                    within={open}
                    disabledReason={disabledReason(module.id)}
                    onSelect={setActiveView}
                  />
                  {open && module.tools && (
                    <div
                      role="group"
                      aria-label={`${VIEW_TITLES[module.id]} tools`}
                      className="studio-rail-tools mt-1 flex flex-col items-stretch gap-0.5 rounded-[10px] bg-studio-bg p-[3px] ring-1 ring-inset ring-studio-border"
                    >
                      {module.tools.map((tool) => (
                        <SidebarButton
                          key={tool.id}
                          item={tool}
                          compact
                          active={activeView === tool.id}
                          disabledReason={disabledReason(tool.id)}
                          // A second click on an open tool goes back to its module.
                          onSelect={(id) => setActiveView((previous) => (previous === id ? module.id : id))}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
          <div className="flex w-full shrink-0 flex-col gap-1 border-t border-studio-border px-[10px] py-2">
            <SidebarLink
              label="Report a bug or idea"
              icon={MessageSquareWarning}
              href={`/feedback?module=${feedbackModuleForView(activeView)}&from=${encodeURIComponent(studioPath(activeView, activeView === "settings" ? settingsSection : null))}`}
            />
            <SidebarButton
              item={settingsItem}
              active={activeView === "settings"}
              disabledReason={null}
              // A second click returns to whatever was open before Settings.
              onSelect={() => setActiveView((previous) => (previous === "settings" ? lastWorkViewRef.current : "settings"))}
            />
          </div>
          </div>
        </aside>

        {/* View Content — each view lazy-mounts on first visit (dynamic
            import), then stays mounted and is hidden via CSS afterward so
            its state persists across tab switches. */}
        <div id="studio-workspace" tabIndex={-1} aria-label="Studio workspace" className="flex-1 min-w-0 flex flex-col overflow-hidden relative outline-none">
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
              visitedViews.has("git") ||
              runnerRequested) && (
              <CodeEditorView
                active={isCodeView}
                showSearch={activeView === "search"}
                showSourceControl={activeView === "git"}
                generatedCode={generatedCode}
                editorRefCallback={handleEditorRef}
                editorSettings={editorSettings}
                showCopilot={activeView === "copilot"}
                dataRegistry={dataRegistry}
                onDataRegistryChange={setDataRegistry}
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
            style={{ display: activeView === "data" || activeView === "connections" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {(visitedViews.has("data") || visitedViews.has("connections")) && (
              <DataHubView
                dataRegistry={dataRegistry}
                onDataRegistryChange={setDataRegistry}
                edaMode={editorSettings.edaMode}
                commandPaletteOpen={dataHubCommandPaletteOpen}
                onCommandPaletteOpenChange={setDataHubCommandPaletteOpen}
                connectionsView={activeView === "connections"}
                onExitConnections={handleOpenDataHubView}
                onNavigateToView={setActiveView}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "prepflow" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {projectOpen && visitedViews.has("prepflow") && (
              <PrepFlowPanel
                key={activeProjectId}
                projectId={activeProjectId}
                activeDataset={activeDataset}
                availableDatasets={dataRegistry.sources}
                onOpenDataHub={handleOpenDataHubView}
                onSampleLoaded={handlePrepFlowSampleLoaded}
              />
            )}
          </div>
          <div
            style={{ display: activeView === "pipelines" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("pipelines") && <PipelinesView projectId={activeProjectId} />}
          </div>
          <div style={{ display: activeView === "experiments" ? "flex" : "none" }} className="flex-1 flex-col overflow-hidden h-full">
            {visitedViews.has("experiments") && <ExperimentsView key={activeProjectId} />}
          </div>
          <div style={{ display: activeView === "research" ? "flex" : "none" }} className="flex-1 flex-col overflow-hidden h-full">
            {visitedViews.has("research") && <AiFeatureGate feature="research" projectId={activeProjectId}><ResearchView key={activeProjectId} projectId={activeProjectId} /></AiFeatureGate>}
          </div>
          <div
            style={{ display: activeView === "dashboard" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("dashboard") && <DashboardView key={activeProjectId} active={activeView === "dashboard"} dataRegistry={dataRegistry} />}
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
            style={{ display: activeView === "settings" ? "flex" : "none" }}
            className="flex-1 flex-col overflow-hidden h-full"
          >
            {visitedViews.has("settings") && (
              <SettingsView
                section={settingsSection}
                anchor={settingsAnchor}
                onSectionChange={handleSettingsSectionChange}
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
          {activeProjectId && <JobToasts projectId={activeProjectId} />}
          {activeProjectId && <LabsHost projectId={activeProjectId} />}
          <RunGuardDialog />
          <WriteApprovalDialog />
          <PublishSignInDialog />
        </div>
        {studioAgentOpen && <StudioAgentPanel key={activeProjectId ?? "no-project"} projectId={activeProjectId} onClose={() => { setStudioAgentOpen(false); askAiButton.current?.focus(); }} request={studioAgentRequest} />}
      </div>
    </div>
  );
}
