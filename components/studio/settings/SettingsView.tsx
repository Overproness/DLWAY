"use client";

// Settings: the account and every Studio preference on one screen, as a list of sections on the
// left and the open section on the right. The open section is part of the address
// (/studio/settings/<id>), which StudioShell owns and hands down as `section`.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bell,
  Bot,
  CloudCog,
  Code2,
  // CreditCard, // used by the plan section, which is switched off with pricing
  Database,
  Eye,
  GitBranch,
  Keyboard,
  Link2,
  Palette,
  ScanText,
  Server,
  ShieldCheck,
  Sparkles,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { useTheme } from "@/hooks/use-theme";
import type { EditorSettings, EditorShortcut } from "@/components/studio/StudioShell";
import {
  getAISettings,
  getGitHubCredentials,
  saveAISettings,
  saveGitHubCredentials,
  type AISettings,
  type GitHubCredentials,
} from "@/lib/account-store";
import { NOOP_LOOP_CALLBACKS, streamRequest } from "@/lib/copilot/agent-loop";
import { isOfflineAi } from "@/lib/ai/offline";
import { getEnabledHookTemplateIds, setEnabledHookTemplateIds } from "@/lib/copilot/hooks";
import { getStoredServers, saveStoredServers, type StoredMCPServer } from "@/lib/copilot/mcp-client";
import { DEFAULT_MODEL } from "@/lib/copilot/models";
import { getDailyUsage, getMonthlyUsageUsd } from "@/lib/copilot/usage";
import { applyWorkspaceChangesAsync } from "@/lib/copilot/workspace-bridge";
import { getWorkspace } from "@/lib/workspace-store";
import version from "@/public/version.json";
import {
  ConnectedAccountsSection,
  // PlanSection,
  ProfileSection,
  SecuritySection,
  SignedOutNotice,
  useAccount,
} from "./AccountSections";
import { AIAssistantQuickSettingsCard } from "./AIAssistantQuickSettingsCard";
import { AgentModeCard } from "./AgentModeCard";
import { CopilotProviderCard } from "./CopilotProviderCard";
import { AiSwitchesCard } from "./AiSwitchesCard";
import { OfflineAiCard } from "./OfflineAiCard";
import { BatteryCard } from "./BatteryCard";
import { DataSaverCard } from "./DataSaverCard";
import { PacksCard } from "./PacksCard";
import { OfflineStudioCard } from "./OfflineStudioCard";
import { GlobalAgentCard } from "./GlobalAgentCard";
import { IndustryAiCard } from "./IndustryAiCard";
import { useAiPolicy } from "../ai/useAiPolicy";
import { canViewAiSettingsSection } from "@/lib/ai/settings-access";
import { CostControlsCard } from "./CostControlsCard";
import { DataAnalysisCard } from "./DataAnalysisCard";
import { EditorSettingsCard } from "./EditorSettingsCard";
import { HooksCard } from "./HooksCard";
import { KeyboardShortcutsCard } from "./KeyboardShortcutsCard";
import { McpServersCard } from "./McpServersCard";
import { NotificationsCard } from "./NotificationsCard";
import { PipelinesCard } from "./PipelinesCard";
import { PrivacyCard } from "./PrivacyCard";
import { RemoteComputeCard } from "./RemoteComputeCard";
import { ResearchImagesCard } from "./ResearchImagesCard";
import { ResearchOcrCard } from "./ResearchOcrCard";
import { ResearchServerCard } from "./ResearchServerCard";
import { SourceControlSettingsCard } from "./SourceControlSettingsCard";
import { ThemeCard } from "./ThemeCard";
import { ExplorerAppearanceCard } from "./ExplorerAppearanceCard";

interface Section {
  id: string;
  label: string;
  icon: LucideIcon;
  /** One line under the section's heading. */
  summary: string;
  /** Needs a signed-in account to show anything. */
  account?: boolean;
}

const GROUPS: { label: string; sections: Section[] }[] = [
  {
    label: "Account",
    sections: [
      { id: "profile", label: "Profile", icon: UserRound, summary: "Who is signed in to DLWAY in this browser.", account: true },
      { id: "security", label: "Security", icon: ShieldCheck, summary: "Two-factor sign-in and your password.", account: true },
      // { id: "plan", label: "Cost and usage", icon: CreditCard, summary: "What DLWAY costs, and how much you have used.", account: true }, // Pricing is switched off for now.
      { id: "connections", label: "Connected accounts", icon: Link2, summary: "Outside accounts linked to this one.", account: true },
    ],
  },
  {
    label: "Workspace",
    sections: [
      { id: "appearance", label: "Appearance", icon: Palette, summary: "The Studio's light or dark mode, and the Explorer's colour theme and file icons." },
      { id: "editor", label: "Editor", icon: Code2, summary: "How the code editor looks, wraps, formats and completes." },
      { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard, summary: "Rebind any Studio shortcut, or put the defaults back." },
      { id: "data", label: "Data and pipelines", icon: Database, summary: "Automatic analysis in Data Hub, and how pipeline runs are kept and retried." },
      { id: "research", label: "Research", icon: ScanText, summary: "How scanned papers are read, and whether page images may go to your AI provider." },
      { id: "notifications", label: "Notifications", icon: Bell, summary: "Alerts for jobs that finish while you are doing something else." },
      { id: "compute", label: "Compute", icon: CloudCog, summary: "Where Python runs, working on a low battery or a metered connection, and opening without a connection." },
      { id: "git", label: "Source control", icon: GitBranch, summary: "The identity, token and remote that Studio's git client uses." },
      { id: "privacy", label: "Privacy", icon: Eye, summary: "What usage information DLWAY collects, and how to turn it off." },
    ],
  },
  {
    label: "AI",
    sections: [
      { id: "ai", label: "AI controls", icon: Sparkles, summary: "Enable or disable each AI feature globally and for this project." },
      { id: "copilot", label: "Provider and model", icon: Sparkles, summary: "Which model answers, and the key it is called with." },
      { id: "studio-agent", label: "Studio Agent", icon: Bot, summary: "Workflow execution, shared limits, data sharing, history and project memory." },
      { id: "ai-industry", label: "Industry policy", icon: ShieldCheck, summary: "Internal AI services, company gateways and administrator restrictions." },
      { id: "agent", label: "Agent mode", icon: Bot, summary: "How far the agent may act by itself, what it remembers, and the hooks around its tools." },
      { id: "costs", label: "Spending limits", icon: Wallet, summary: "What Copilot has cost so far, and where it should stop." },
      { id: "mcp", label: "MCP servers", icon: Server, summary: "Extra tools the agent can reach over the Model Context Protocol." },
    ],
  },
];

const DEFAULT_SECTION = "profile";

/** Each section's cards are memoized, so editing one field (typing an API key, recording a
 *  shortcut) re-renders that card rather than the whole screen on every keystroke. */
export function SettingsView({
  section,
  anchor,
  onSectionChange,
  settings,
  onSettingsChange,
  shortcuts,
  onShortcutsChange,
  defaultShortcuts,
}: {
  /** The open section's id; null or an unknown id shows the first one. */
  section: string | null;
  /** An element inside the open section to scroll to and flash (what `#provider` in the address names). */
  anchor?: { id: string; nonce: number } | null;
  onSectionChange: (id: string) => void;
  settings: EditorSettings;
  onSettingsChange: (s: EditorSettings) => void;
  shortcuts: EditorShortcut[];
  onShortcutsChange: (s: EditorShortcut[]) => void;
  defaultShortcuts: EditorShortcut[];
}) {
  const { theme, setTheme } = useTheme();
  const { account, loading: accountLoading, signedIn, identity, error: accountError } = useAccount();
  const policy = useAiPolicy();
  const groups = GROUPS.map((group) => ({ ...group, sections: group.sections.filter((item) => canViewAiSettingsSection(item.id, account ? policy : null)) }));
  const sections = groups.flatMap((group) => group.sections.map((item) => ({ ...item, group: group.label })));
  // Read straight from this browser's storage. StudioShell loads this view with `ssr: false`, so
  // these initializers never run on the server; rendering it there would need them moved into an effect.
  const [gitSettings, setGitSettings] = useState<GitHubCredentials>(() => getGitHubCredentials());
  const [aiSettings, setAiSettings] = useState<AISettings>(() => getAISettings());
  const [savedSection, setSavedSection] = useState<"git" | "ai" | null>(null);
  const [mcpServers, setMcpServers] = useState<StoredMCPServer[]>(() => getStoredServers());
  const [enabledHookIds, setEnabledHookIdsState] = useState<string[]>(() => getEnabledHookTemplateIds());
  const [generatingMemory, setGeneratingMemory] = useState(false);
  const [dailyUsage, setDailyUsage] = useState(() => getDailyUsage());
  const [monthlyUsageUsd, setMonthlyUsageUsd] = useState(() => getMonthlyUsageUsd());

  // Resolve direct links against the same visible sections as both navigation menus.
  const active = sections.find((item) => item.id === section) ?? sections.find((item) => item.id === DEFAULT_SECTION)!;

  const openSection = (id: string) => {
    // Copilot spend moves while Settings sits mounted in the background; show it fresh on arrival.
    if (id === "costs") {
      setDailyUsage(getDailyUsage());
      setMonthlyUsageUsd(getMonthlyUsageUsd());
    }
    onSectionChange(id);
  };

  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [active.id]);

  // Brings a named spot in the open section into view, so a link from elsewhere ("Provider settings"
  // in Research) lands on the card it means instead of the top of a long page. The section may still
  // be mounting, and this view sits hidden until Studio switches to it, so look for the element
  // across a few frames until it exists and has a layout.
  const anchorId = anchor?.id;
  const anchorNonce = anchor?.nonce;
  useEffect(() => {
    if (!anchorId) return;
    let frames = 0;
    let frame = 0;
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    const seek = () => {
      if (document.querySelector("[data-studio-search]")) { if (++frames < 60) frame = requestAnimationFrame(seek); return; }
      const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const el = document.getElementById(anchorId) ?? (anchorId.startsWith("search-")
        ? Array.from(contentRef.current?.querySelectorAll<HTMLElement>("span, label, h3, h4, [aria-label]") ?? []).find(element => { const value = slug(element.getAttribute("aria-label") ?? element.textContent?.trim() ?? ""); return value === anchorId.slice(7) || element.tagName === "LABEL" && value.startsWith(`${anchorId.slice(7)}-`); })
        : null);
      if (el && el.offsetParent !== null) {
        el.scrollIntoView({ block: "start", behavior: "smooth" });
        el.setAttribute("data-anchor-flash", "");
        let row: HTMLElement | null = el;
        let control: HTMLElement | null | undefined;
        for (let depth = 0; row && depth < 5 && !control; depth++, row = row.parentElement) control = row.querySelector<HTMLElement>("input, button, [role='switch'], [role='slider'], [role='combobox']");
        control?.focus({ preventScroll: true });
        flashTimer = setTimeout(() => el.removeAttribute("data-anchor-flash"), 1800);
        return;
      }
      if (++frames < 60) frame = requestAnimationFrame(seek);
    };
    frame = requestAnimationFrame(seek);
    return () => {
      cancelAnimationFrame(frame);
      if (flashTimer) clearTimeout(flashTimer);
    };
  }, [anchorId, anchorNonce, active.id]);

  const set = useCallback(<K extends keyof EditorSettings>(key: K, value: EditorSettings[K]) => {
    onSettingsChange({ ...settings, [key]: value });
  }, [settings, onSettingsChange]);

  const updateGitSetting = useCallback(<K extends keyof GitHubCredentials>(key: K, value: GitHubCredentials[K]) => {
    setGitSettings((prev) => ({ ...prev, [key]: value }));
    setSavedSection(null);
  }, []);

  const updateAISetting = useCallback(<K extends keyof AISettings>(key: K, value: AISettings[K]) => {
    setAiSettings((prev) => ({ ...prev, [key]: value }));
    setSavedSection(null);
  }, []);

  const saveGitSettings = useCallback(() => {
    setGitSettings((prev) => {
      saveGitHubCredentials(prev);
      return prev;
    });
    setSavedSection("git");
  }, []);

  // Saved here, not inside a state updater: an updater runs while the screen is being drawn, and saving tells other components to redraw.
  const saveAIProviderSettings = useCallback(() => {
    saveAISettings(aiSettings);
    setSavedSection("ai");
  }, [aiSettings]);

  const updateAgentMode = useCallback(<K extends keyof AISettings["agentMode"]>(key: K, value: AISettings["agentMode"][K]) => {
    setAiSettings((prev) => ({ ...prev, agentMode: { ...prev.agentMode, [key]: value } }));
    setSavedSection(null);
  }, []);

  const updateUserMemory = useCallback((value: string) => updateAISetting("userMemory", value), [updateAISetting]);

  const updateCostTracking = useCallback(<K extends keyof AISettings["costTracking"]>(key: K, value: AISettings["costTracking"][K]) => {
    setAiSettings((prev) => ({ ...prev, costTracking: { ...prev.costTracking, [key]: value } }));
    setSavedSection(null);
  }, []);

  const addMcpServer = useCallback((name: string, url: string) => {
    setMcpServers((prev) => {
      const next = [...prev, { name, url, enabled: true }];
      saveStoredServers(next);
      return next;
    });
  }, []);

  const removeMcpServer = useCallback((name: string) => {
    setMcpServers((prev) => {
      const next = prev.filter((s) => s.name !== name);
      saveStoredServers(next);
      return next;
    });
  }, []);

  const toggleMcpServer = useCallback((name: string, enabled: boolean) => {
    setMcpServers((prev) => {
      const next = prev.map((s) => (s.name === name ? { ...s, enabled } : s));
      saveStoredServers(next);
      return next;
    });
  }, []);

  const toggleHookTemplate = useCallback((id: string, enabled: boolean) => {
    setEnabledHookIdsState((prev) => {
      const next = enabled ? [...new Set([...prev, id])] : prev.filter((h) => h !== id);
      setEnabledHookTemplateIds(next);
      return next;
    });
  }, []);

  const generateDlwayMd = useCallback(async () => {
    // With Offline AI on, the model on this computer writes it (streamRequest sends it there), so no key is needed.
    if (!isOfflineAi() && (!aiSettings.apiKey.trim() || aiSettings.provider !== "anthropic")) {
      toast.error("Add an Anthropic API key under Provider and model first.");
      return;
    }
    setGeneratingMemory(true);
    try {
      const files = getWorkspace().files;
      const tree = Object.keys(files).sort().slice(0, 300).join("\n");
      const response = await streamRequest(
        {
          apiKey: aiSettings.apiKey,
          model: aiSettings.agentMode.defaultModel || DEFAULT_MODEL,
          system: [{ type: "text", text: "You write concise DLWAY.md project-memory files: structure, conventions, build/run notes, key files. Markdown only, no preamble." }],
          messages: [
            {
              role: "user",
              content: `Draft a DLWAY.md for this project (${getWorkspace().projectName}) from its file tree:\n\n${tree}`,
            },
          ],
          tools: [],
          maxTokens: 2048,
        },
        NOOP_LOOP_CALLBACKS,
        new AbortController().signal,
      );
      const text = response.content
        .filter((b: { type: string }) => b.type === "text")
        .map((b: { text: string }) => b.text)
        .join("\n")
        .trim();
      if (!text) {
        toast.error("Model returned no content.");
        return;
      }
      await applyWorkspaceChangesAsync({ "DLWAY.md": text });
      toast.success("Generated DLWAY.md at the project root.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate DLWAY.md");
    } finally {
      setGeneratingMemory(false);
    }
  }, [aiSettings.apiKey, aiSettings.provider, aiSettings.agentMode.defaultModel]);

  const renderSection = (): ReactNode => {
    if (active.account && !account) return <SignedOutNotice loading={accountLoading} signedIn={signedIn} error={accountError} />;
    switch (active.id) {
      case "profile":
        return <ProfileSection account={account!} onOpenSection={openSection} />;
      case "security":
        return <SecuritySection account={account!} />;
      // case "plan": // Pricing is switched off for now.
      //   return <PlanSection account={account!} />;
      case "connections":
        return <ConnectedAccountsSection account={account!} />;
      case "appearance":
        return (
          <>
            <ThemeCard theme={theme} onSetTheme={setTheme} />
            <ExplorerAppearanceCard />
          </>
        );
      case "editor":
        return (
          <>
            <EditorSettingsCard settings={settings} onSet={set} />
            <AIAssistantQuickSettingsCard settings={settings} onSet={set} />
          </>
        );
      case "shortcuts":
        return <KeyboardShortcutsCard shortcuts={shortcuts} onShortcutsChange={onShortcutsChange} defaultShortcuts={defaultShortcuts} />;
      case "data":
        return (
          <>
            <DataAnalysisCard settings={settings} onSet={set} />
            <PipelinesCard />
          </>
        );
      case "research":
        return (
          <>
            <ResearchOcrCard />
            <ResearchImagesCard />
            <ResearchServerCard />
          </>
        );
      case "notifications":
        return <NotificationsCard />;
      case "compute":
        return (
          <>
            <RemoteComputeCard />
            <BatteryCard />
            <DataSaverCard />
            <OfflineStudioCard />
            <PacksCard />
          </>
        );
      case "privacy":
        return <PrivacyCard />;
      case "git":
        return <SourceControlSettingsCard gitSettings={gitSettings} onUpdate={updateGitSetting} onSave={saveGitSettings} saved={savedSection === "git"} />;
      case "ai":
        return (
          <>
            <AiSwitchesCard />
            <OfflineAiCard />
          </>
        );
      case "studio-agent":
        return <GlobalAgentCard />;
      case "ai-industry":
        return <IndustryAiCard />;
      case "copilot":
        return (
          <>
            <CopilotProviderCard aiSettings={aiSettings} onUpdate={updateAISetting} onSave={saveAIProviderSettings} saved={savedSection === "ai"} />
            <AiSwitchesCard />
          </>
        );
      case "agent":
        return (
          <>
            <AgentModeCard
              agentMode={aiSettings.agentMode}
              userMemory={aiSettings.userMemory}
              onUpdateAgentMode={updateAgentMode}
              onUpdateUserMemory={updateUserMemory}
              onGenerateDlwayMd={generateDlwayMd}
              generatingMemory={generatingMemory}
              onSave={saveAIProviderSettings}
              saved={savedSection === "ai"}
            />
            <HooksCard enabledHookIds={enabledHookIds} onToggle={toggleHookTemplate} />
          </>
        );
      case "costs":
        return (
          <CostControlsCard
            costTracking={aiSettings.costTracking}
            onUpdateCostTracking={updateCostTracking}
            dailyUsage={dailyUsage}
            monthlyUsageUsd={monthlyUsageUsd}
            onSave={saveAIProviderSettings}
          />
        );
      case "mcp":
        return <McpServersCard mcpServers={mcpServers} onAdd={addMcpServer} onRemove={removeMcpServer} onToggle={toggleMcpServer} />;
      default:
        return null;
    }
  };

  return (
    <div className="flex min-h-0 flex-1 bg-studio-bg">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-studio-border bg-studio-panel md:flex">
        <button
          type="button"
          onClick={() => openSection("profile")}
          className="m-3 flex items-center gap-3 rounded-xl border border-studio-border bg-studio-bg p-3 text-left transition-colors hover:border-primary/40"
        >
          <span className="gradient-brand flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-primary-foreground">
            {account?.initials ?? identity?.name?.slice(0, 1).toUpperCase() ?? "?"}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{account ? account.name || account.email : identity ? identity.name || identity.email : accountLoading ? "Loading account…" : "Not signed in"}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {account ? `${account.planName} plan` : accountLoading ? "Loading…" : signedIn ? "Account details unavailable" : "Sign in to manage your account"}
            </span>
          </span>
        </button>

        <nav aria-label="Settings sections" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {groups.map((group) => (
            <div key={group.label} className="mt-4 first:mt-1">
              <h2 className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/80">{group.label}</h2>
              <ul className="space-y-0.5">
                {group.sections.map((item) => {
                  const current = item.id === active.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={current ? "page" : undefined}
                        onClick={() => openSection(item.id)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                          current ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                        }`}
                      >
                        <item.icon className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <p className="border-t border-studio-border px-5 py-3 font-mono text-[10.5px] text-muted-foreground/70">
          DLWAY v{version.version} · {version.commit}
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Narrow windows have no room for the list beside the section; it folds into a picker. */}
        <div className="border-b border-studio-border bg-studio-panel p-3 md:hidden">
          <label className="sr-only" htmlFor="settings-section">
            Settings section
          </label>
          <select
            id="settings-section"
            value={active.id}
            onChange={(event) => openSection(event.target.value)}
            className="h-9 w-full rounded-md border border-studio-border bg-studio-bg px-2.5 text-sm"
          >
            {groups.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.sections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-5 py-8 md:px-10 md:py-10">
            <header className="mb-7">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">{active.group}</p>
              <h1 className="font-display text-[26px] font-semibold leading-tight tracking-tight">{active.label}</h1>
              <p className="mt-1.5 max-w-[60ch] text-sm text-muted-foreground">{active.summary}</p>
            </header>
            <div className="space-y-5">{renderSection()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
