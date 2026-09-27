import { useState, useEffect, useCallback } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useTheme } from "@/hooks/use-theme";
import { toast } from "sonner";
import type { EditorSettings, EditorShortcut } from "@/app/studio/page";
import {
  getAISettings,
  getGitHubCredentials,
  saveAISettings,
  saveGitHubCredentials,
  type AISettings,
  type GitHubCredentials,
} from "@/lib/account-store";
import { DEFAULT_MODEL } from "@/lib/copilot/models";
import { getDailyUsage, getMonthlyUsageUsd } from "@/lib/copilot/usage";
import {
  getStoredServers,
  saveStoredServers,
  type StoredMCPServer,
} from "@/lib/copilot/mcp-client";
import { getEnabledHookTemplateIds, setEnabledHookTemplateIds } from "@/lib/copilot/hooks";
import { streamRequest, NOOP_LOOP_CALLBACKS } from "@/lib/copilot/agent-loop";
import { getWorkspace } from "@/lib/workspace-store";
import { applyWorkspaceChangesAsync } from "@/lib/copilot/workspace-bridge";
import { EditorSettingsCard } from "./settings/EditorSettingsCard";
import { DataAnalysisCard } from "./settings/DataAnalysisCard";
import { NotificationsCard } from "./settings/NotificationsCard";
import { ThemeCard } from "./settings/ThemeCard";
import { AIAssistantQuickSettingsCard } from "./settings/AIAssistantQuickSettingsCard";
import { SourceControlSettingsCard } from "./settings/SourceControlSettingsCard";
import { CopilotProviderCard } from "./settings/CopilotProviderCard";
import { AgentModeCard } from "./settings/AgentModeCard";
import { CostControlsCard } from "./settings/CostControlsCard";
import { HooksCard } from "./settings/HooksCard";
import { McpServersCard } from "./settings/McpServersCard";
import { KeyboardShortcutsCard } from "./settings/KeyboardShortcutsCard";
import { RemoteComputeCard } from "./settings/RemoteComputeCard";

const DEFAULT_GITHUB_SETTINGS: GitHubCredentials = {
  username: "",
  token: "",
  authorName: "",
  authorEmail: "",
  remoteUrl: "",
  corsProxy: "https://cors.isomorphic-git.org",
};

const DEFAULT_AI_SETTINGS: AISettings = {
  provider: "anthropic",
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  model: "",
  maxTokens: 8192,
  temperature: 0.2,
  requestsPerMinute: 12,
  dailyMessageLimit: 200,
  customSystemPrompt: "",
  includeFileContext: true,
  includeConversationHistory: true,
  agentMode: {
    enabled: true,
    permissionMode: "ask",
    maxIterationsPerTurn: 25,
    effort: "high",
    defaultModel: DEFAULT_MODEL,
  },
  userMemory: "",
  costTracking: {
    dailyBudget: null,
    monthlyBudget: null,
    warningThreshold: 80,
  },
};

/** Settings page shell — each section below is its own memoized card so that editing one field
 *  (e.g. typing an API key, or recording a keyboard shortcut) only re-renders that card instead
 *  of reconciling the entire settings surface (~15 Selects, ~30 inputs) on every keystroke. */
export function SettingsPanel({
  settings,
  onSettingsChange,
  shortcuts,
  onShortcutsChange,
  defaultShortcuts,
}: {
  settings: EditorSettings;
  onSettingsChange: (s: EditorSettings) => void;
  shortcuts: EditorShortcut[];
  onShortcutsChange: (s: EditorShortcut[]) => void;
  defaultShortcuts: EditorShortcut[];
}) {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [gitSettings, setGitSettings] = useState<GitHubCredentials>(DEFAULT_GITHUB_SETTINGS);
  const [aiSettings, setAiSettings] = useState<AISettings>(DEFAULT_AI_SETTINGS);
  const [savedSection, setSavedSection] = useState<"git" | "ai" | null>(null);
  const [mcpServers, setMcpServers] = useState<StoredMCPServer[]>([]);
  const [enabledHookIds, setEnabledHookIdsState] = useState<string[]>([]);
  const [generatingMemory, setGeneratingMemory] = useState(false);
  const [dailyUsage, setDailyUsage] = useState(() => getDailyUsage());
  const [monthlyUsageUsd, setMonthlyUsageUsd] = useState(0);

  useEffect(() => {
    setMounted(true);
    setGitSettings(getGitHubCredentials());
    setAiSettings(getAISettings());
    setMcpServers(getStoredServers());
    setEnabledHookIdsState(getEnabledHookTemplateIds());
    setDailyUsage(getDailyUsage());
    setMonthlyUsageUsd(getMonthlyUsageUsd());
  }, []);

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

  const saveAIProviderSettings = useCallback(() => {
    setAiSettings((prev) => {
      saveAISettings(prev);
      return prev;
    });
    setSavedSection("ai");
  }, []);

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
    if (!aiSettings.apiKey.trim() || aiSettings.provider !== "anthropic") {
      toast.error("Add an Anthropic API key above first.");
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

  if (!mounted) {
    return null;
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Settings</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-2xl mx-auto p-8 space-y-6">
          <EditorSettingsCard settings={settings} onSet={set} />
          <DataAnalysisCard settings={settings} onSet={set} />
          <RemoteComputeCard />
          <NotificationsCard />
          <ThemeCard theme={theme} onSetTheme={setTheme} />
          <AIAssistantQuickSettingsCard settings={settings} onSet={set} />
          <SourceControlSettingsCard
            gitSettings={gitSettings}
            onUpdate={updateGitSetting}
            onSave={saveGitSettings}
            saved={savedSection === "git"}
          />
          <CopilotProviderCard
            aiSettings={aiSettings}
            onUpdate={updateAISetting}
            onSave={saveAIProviderSettings}
            saved={savedSection === "ai"}
          />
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
          <CostControlsCard
            costTracking={aiSettings.costTracking}
            onUpdateCostTracking={updateCostTracking}
            dailyUsage={dailyUsage}
            monthlyUsageUsd={monthlyUsageUsd}
            onSave={saveAIProviderSettings}
          />
          <HooksCard enabledHookIds={enabledHookIds} onToggle={toggleHookTemplate} />
          <McpServersCard
            mcpServers={mcpServers}
            onAdd={addMcpServer}
            onRemove={removeMcpServer}
            onToggle={toggleMcpServer}
          />
          <KeyboardShortcutsCard shortcuts={shortcuts} onShortcutsChange={onShortcutsChange} defaultShortcuts={defaultShortcuts} />
        </div>
      </ScrollArea>
    </div>
  );
}
