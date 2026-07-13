import { useState, useEffect, useRef } from "react";
import { Card } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTheme } from "@/hooks/use-theme";
import { toast } from "sonner";
import { Sun, Moon, Monitor, Pencil, X, RotateCcw, Wand2, Plug, Trash2 } from "lucide-react";
import type { EditorSettings, EditorShortcut } from "@/app/studio/page";
import {
  getAISettings,
  getGitHubCredentials,
  saveAISettings,
  saveGitHubCredentials,
  type AISettings,
  type GitHubCredentials,
} from "@/lib/account-store";
import { ANTHROPIC_MODELS, DEFAULT_MODEL } from "@/lib/copilot/models";
import { getDailyUsage, getMonthlyUsageUsd } from "@/lib/copilot/usage";
import {
  getStoredServers,
  saveStoredServers,
  getServerAuth,
  saveServerAuth,
  connectServer,
  type StoredMCPServer,
} from "@/lib/copilot/mcp-client";
import { BUILTIN_HOOK_TEMPLATES, getEnabledHookTemplateIds, setEnabledHookTemplateIds } from "@/lib/copilot/hooks";
import { streamRequest, NOOP_LOOP_CALLBACKS } from "@/lib/copilot/agent-loop";
import { getWorkspace } from "@/lib/workspace-store";
import { applyWorkspaceChangesAsync } from "@/lib/copilot/workspace-bridge";

const FONT_FAMILIES = [
  { label: "Fira Code", value: "'Fira Code', monospace" },
  { label: "Cascadia Code", value: "'Cascadia Code', monospace" },
  { label: "JetBrains Mono", value: "'JetBrains Mono', monospace" },
  { label: "Consolas", value: "Consolas, monospace" },
  { label: "Monospace", value: "monospace" },
];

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

// Platform-aware modifier symbols (same logic as in page.tsx)
function getModifierSymbols() {
  if (typeof window !== "undefined") {
    const isMac = /Mac|iPod|iPhone|iPad/.test(navigator.platform);
    return {
      cmd: isMac ? "⌘" : "Ctrl",
      alt: isMac ? "⌥" : "Alt",
      shift: "⇧",
    };
  }
  return { cmd: "⌘", alt: "⌥", shift: "⇧" }; // fallback
}

function buildShortcutDisplay(e: React.KeyboardEvent<HTMLDivElement>): {
  keys: string;
  keysRaw: string;
} {
  const { cmd, alt, shift } = getModifierSymbols();
  const parts: string[] = [];
  const rawParts: string[] = [];
  if (e.metaKey || e.ctrlKey) {
    parts.push(cmd);
    rawParts.push("meta");
  }
  if (e.shiftKey) {
    parts.push(shift);
    rawParts.push("shift");
  }
  if (e.altKey) {
    parts.push(alt);
    rawParts.push("alt");
  }
  const key = e.key;
  if (key !== "Meta" && key !== "Shift" && key !== "Alt" && key !== "Control") {
    const displayKey =
      key === " "
        ? "Space"
        : key === ","
          ? ","
          : key.length === 1
            ? key.toUpperCase()
            : key;
    const rawKey =
      key === ","
        ? "comma"
        : key === "\\"
          ? "backslash"
          : key === "/"
            ? "slash"
            : key.toLowerCase();
    parts.push(displayKey);
    rawParts.push(rawKey);
  }
  return { keys: parts.join(" + "), keysRaw: rawParts.join("+") };
}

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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingKeys, setPendingKeys] = useState<string>("");
  const [pendingRaw, setPendingRaw] = useState<string>("");
  const captureRef = useRef<HTMLDivElement>(null);
  const [gitSettings, setGitSettings] = useState<GitHubCredentials>(
    DEFAULT_GITHUB_SETTINGS,
  );
  const [aiSettings, setAiSettings] =
    useState<AISettings>(DEFAULT_AI_SETTINGS);
  const [savedSection, setSavedSection] = useState<"git" | "ai" | null>(null);
  const [mcpServers, setMcpServers] = useState<StoredMCPServer[]>([]);
  const [newMcpName, setNewMcpName] = useState("");
  const [newMcpUrl, setNewMcpUrl] = useState("");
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

  if (!mounted) {
    return null;
  }
  const set = <K extends keyof EditorSettings>(
    key: K,
    value: EditorSettings[K],
  ) => {
    onSettingsChange({ ...settings, [key]: value });
  };

  const updateGitSetting = <K extends keyof GitHubCredentials>(
    key: K,
    value: GitHubCredentials[K],
  ) => {
    setGitSettings((prev) => ({ ...prev, [key]: value }));
    setSavedSection(null);
  };

  const updateAISetting = <K extends keyof AISettings>(
    key: K,
    value: AISettings[K],
  ) => {
    setAiSettings((prev) => ({ ...prev, [key]: value }));
    setSavedSection(null);
  };

  const saveGitSettings = () => {
    saveGitHubCredentials(gitSettings);
    setSavedSection("git");
  };

  const saveAIProviderSettings = () => {
    saveAISettings(aiSettings);
    setSavedSection("ai");
  };

  const updateAgentMode = <K extends keyof AISettings["agentMode"]>(key: K, value: AISettings["agentMode"][K]) => {
    setAiSettings((prev) => ({ ...prev, agentMode: { ...prev.agentMode, [key]: value } }));
    setSavedSection(null);
  };

  const updateCostTracking = <K extends keyof AISettings["costTracking"]>(key: K, value: AISettings["costTracking"][K]) => {
    setAiSettings((prev) => ({ ...prev, costTracking: { ...prev.costTracking, [key]: value } }));
    setSavedSection(null);
  };

  const addMcpServer = () => {
    if (!newMcpName.trim() || !newMcpUrl.trim()) return;
    const next = [...mcpServers, { name: newMcpName.trim(), url: newMcpUrl.trim(), enabled: true }];
    setMcpServers(next);
    saveStoredServers(next);
    setNewMcpName("");
    setNewMcpUrl("");
  };

  const removeMcpServer = (name: string) => {
    const next = mcpServers.filter((s) => s.name !== name);
    setMcpServers(next);
    saveStoredServers(next);
  };

  const toggleMcpServer = (name: string, enabled: boolean) => {
    const next = mcpServers.map((s) => (s.name === name ? { ...s, enabled } : s));
    setMcpServers(next);
    saveStoredServers(next);
  };

  const updateMcpAuthToken = (name: string, token: string) => {
    saveServerAuth(name, { ...getServerAuth(name), token });
  };

  const testMcpConnection = async (server: StoredMCPServer) => {
    const auth = getServerAuth(server.name);
    const info = await connectServer({
      name: server.name,
      transport: "sse",
      url: server.url,
      enabled: server.enabled,
      ...(auth.token ? { headers: { [auth.headerName || "Authorization"]: auth.token } } : {}),
    });
    if (info.status === "connected") toast.success(`Connected to "${server.name}" — ${info.tools.length} tool(s) found.`);
    else if (info.status === "needs-auth") toast.error(`"${server.name}" needs authorization — add a token below.`);
    else toast.error(`Could not connect to "${server.name}": ${info.error ?? "unknown error"}`);
  };

  const toggleHookTemplate = (id: string, enabled: boolean) => {
    const next = enabled ? [...new Set([...enabledHookIds, id])] : enabledHookIds.filter((h) => h !== id);
    setEnabledHookIdsState(next);
    setEnabledHookTemplateIds(next);
  };

  const generateDlwayMd = async () => {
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
  };

  const themeOptions: { value: string; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
  ];

  const startEditing = (id: string) => {
    setEditingId(id);
    setPendingKeys("Press key combo...");
    setPendingRaw("");
    setTimeout(() => captureRef.current?.focus(), 50);
  };

  const confirmEdit = (id: string) => {
    if (pendingRaw && pendingKeys !== "Press key combo...") {
      onShortcutsChange(
        shortcuts.map((sc) =>
          sc.id === id ? { ...sc, keys: pendingKeys, keysRaw: pendingRaw } : sc,
        ),
      );
    }
    setEditingId(null);
    setPendingKeys("");
    setPendingRaw("");
  };

  const resetShortcut = (id: string) => {
    const def = defaultShortcuts.find((d) => d.id === id);
    if (def) {
      onShortcutsChange(
        shortcuts.map((sc) =>
          sc.id === id
            ? { ...sc, keys: def.defaultKeys, keysRaw: def.defaultKeysRaw }
            : sc,
        ),
      );
    }
  };

  const resetAllShortcuts = () => {
    onShortcutsChange(
      shortcuts.map((sc) => {
        const def = defaultShortcuts.find((d) => d.id === sc.id);
        return def
          ? { ...sc, keys: def.defaultKeys, keysRaw: def.defaultKeysRaw }
          : sc;
      }),
    );
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
        <span className="text-xs font-semibold">Settings</span>
      </div>

      <ScrollArea className="flex-1 bg-studio-bg">
        <div className="max-w-2xl mx-auto p-8 space-y-6">
          {/* Editor Settings */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">Editor</h3>
            <div className="space-y-5">
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span>Font Size</span>
                  <span className="font-mono text-muted-foreground">
                    {settings.fontSize}px
                  </span>
                </div>
                <Slider
                  value={[settings.fontSize]}
                  min={10}
                  max={28}
                  step={1}
                  onValueChange={([v]) => set("fontSize", v)}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Font Family</span>
                <Select
                  value={settings.fontFamily}
                  onValueChange={(value) => set("fontFamily", value)}
                >
                  <SelectTrigger className="text-xs bg-muted h-8 w-auto min-w-[10rem]">
                    <SelectValue placeholder="Custom" />
                  </SelectTrigger>
                  <SelectContent>
                    {FONT_FAMILIES.map((f) => (
                      <SelectItem key={f.value} value={f.value}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Tab Size</span>
                <div className="flex gap-1">
                  {[2, 4, 8].map((s) => (
                    <Button
                      key={s}
                      variant={settings.tabSize === s ? "default" : "outline"}
                      size="sm"
                      className="h-7 w-10 text-xs"
                      onClick={() => set("tabSize", s)}
                    >
                      {s}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Word Wrap</span>
                <Switch
                  checked={settings.wordWrap === "on"}
                  onCheckedChange={(v) => set("wordWrap", v ? "on" : "off")}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Minimap</span>
                <Switch
                  checked={settings.minimap}
                  onCheckedChange={(v) => set("minimap", v)}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Line Numbers</span>
                <Switch
                  checked={settings.lineNumbers === "on"}
                  onCheckedChange={(v) => set("lineNumbers", v ? "on" : "off")}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Cursor Style</span>
                <div className="flex gap-1">
                  {(["smooth", "blink", "solid"] as const).map((s) => (
                    <Button
                      key={s}
                      variant={
                        settings.cursorBlinking === s ? "default" : "outline"
                      }
                      size="sm"
                      className="h-7 px-2 text-xs capitalize"
                      onClick={() => set("cursorBlinking", s)}
                    >
                      {s}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Line Highlight</span>
                <div className="flex gap-1">
                  {(["none", "gutter", "line", "all"] as const).map((s) => (
                    <Button
                      key={s}
                      variant={
                        settings.renderLineHighlight === s
                          ? "default"
                          : "outline"
                      }
                      size="sm"
                      className="h-7 px-2 text-xs capitalize"
                      onClick={() => set("renderLineHighlight", s)}
                    >
                      {s}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Format on Paste</span>
                <Switch
                  checked={settings.formatOnPaste}
                  onCheckedChange={(v) => set("formatOnPaste", v)}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs">Format on Save</span>
                <Switch
                  checked={settings.formatOnSave}
                  onCheckedChange={(v) => set("formatOnSave", v)}
                />
              </div>
            </div>
          </Card>

          {/* Theme */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">Theme</h3>
            <div className="flex gap-2">
              {themeOptions.map((opt) => (
                <Button
                  key={opt.value}
                  variant={
                    mounted && theme === opt.value ? "default" : "outline"
                  }
                  className="flex-1 gap-2 text-xs"
                  onClick={() =>
                    setTheme(opt.value as "light" | "dark" | "system")
                  }
                >
                  <opt.icon className="h-4 w-4" /> {opt.label}
                </Button>
              ))}
            </div>
          </Card>

          {/* AI Assistant Settings */}
          <Card className="p-6">
            <h3 className="text-sm font-semibold mb-5">AI Assistant</h3>
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-xs">Auto-complete</span>
                <Switch
                  checked={settings.autoComplete}
                  onCheckedChange={(v) => set("autoComplete", v)}
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <span>Suggestion Delay</span>
                  <span className="font-mono text-muted-foreground">
                    {settings.suggestionDelay}ms
                  </span>
                </div>
                <Slider
                  value={[settings.suggestionDelay]}
                  min={100}
                  max={1000}
                  step={50}
                  onValueChange={([v]) => set("suggestionDelay", v)}
                />
              </div>
            </div>
          </Card>

          {/* Integrations */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Source Control</h3>
              {savedSection === "git" && (
                <span className="text-[10px] text-primary">Saved</span>
              )}
            </div>
            <div className="grid gap-3">
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  Remote URL
                </label>
                <input
                  value={gitSettings.remoteUrl}
                  onChange={(e) => updateGitSetting("remoteUrl", e.target.value)}
                  placeholder="https://github.com/user/repo.git"
                  className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    GitHub Username
                  </label>
                  <input
                    value={gitSettings.username}
                    onChange={(e) =>
                      updateGitSetting("username", e.target.value)
                    }
                    placeholder="octocat"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Personal Access Token
                  </label>
                  <input
                    type="password"
                    value={gitSettings.token}
                    onChange={(e) => updateGitSetting("token", e.target.value)}
                    placeholder="ghp_..."
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Commit Author
                  </label>
                  <input
                    value={gitSettings.authorName}
                    onChange={(e) =>
                      updateGitSetting("authorName", e.target.value)
                    }
                    placeholder="Your Name"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Author Email
                  </label>
                  <input
                    type="email"
                    value={gitSettings.authorEmail}
                    onChange={(e) =>
                      updateGitSetting("authorEmail", e.target.value)
                    }
                    placeholder="you@example.com"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  Git CORS Proxy
                </label>
                <input
                  value={gitSettings.corsProxy}
                  onChange={(e) => updateGitSetting("corsProxy", e.target.value)}
                  placeholder="https://cors.isomorphic-git.org"
                  className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                />
              </div>
              <Button
                size="sm"
                className="h-8 text-xs justify-self-start"
                onClick={saveGitSettings}
              >
                Save Source Control Settings
              </Button>
            </div>
          </Card>

          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Copilot Provider</h3>
              {savedSection === "ai" && (
                <span className="text-[10px] text-primary">Saved</span>
              )}
            </div>
            <div className="grid gap-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Provider
                  </label>
                  <Select
                    value={aiSettings.provider}
                    onValueChange={(value) =>
                      updateAISetting(
                        "provider",
                        value as AISettings["provider"],
                      )
                    }
                  >
                    <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="anthropic">Anthropic</SelectItem>
                      <SelectItem value="openai-compatible">OpenAI-compatible</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Model
                  </label>
                  <input
                    value={aiSettings.model}
                    onChange={(e) => updateAISetting("model", e.target.value)}
                    placeholder={
                      aiSettings.provider === "anthropic"
                        ? "claude-3-5-sonnet-latest"
                        : "gpt-4.1-mini"
                    }
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  API Key
                </label>
                <input
                  type="password"
                  value={aiSettings.apiKey}
                  onChange={(e) => updateAISetting("apiKey", e.target.value)}
                  placeholder="Stored locally in this browser"
                  className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                />
              </div>
              {aiSettings.provider === "openai-compatible" && (
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Base URL
                  </label>
                  <input
                    value={aiSettings.baseUrl}
                    onChange={(e) => updateAISetting("baseUrl", e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Max Output Tokens
                  </label>
                  <input
                    type="number"
                    min={256}
                    max={32000}
                    value={aiSettings.maxTokens}
                    onChange={(e) =>
                      updateAISetting(
                        "maxTokens",
                        Math.max(256, Number(e.target.value) || 2048),
                      )
                    }
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Temperature
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.1}
                    value={aiSettings.temperature}
                    onChange={(e) =>
                      updateAISetting(
                        "temperature",
                        Math.min(2, Math.max(0, Number(e.target.value) || 0)),
                      )
                    }
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Requests Per Minute
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={aiSettings.requestsPerMinute}
                    onChange={(e) =>
                      updateAISetting(
                        "requestsPerMinute",
                        Math.max(1, Number(e.target.value) || 12),
                      )
                    }
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                    Daily Message Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={aiSettings.dailyMessageLimit}
                    onChange={(e) =>
                      updateAISetting(
                        "dailyMessageLimit",
                        Math.max(1, Number(e.target.value) || 200),
                      )
                    }
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
                  <span className="text-xs text-muted-foreground">
                    Include active file context
                  </span>
                  <Switch
                    checked={aiSettings.includeFileContext}
                    onCheckedChange={(value) =>
                      updateAISetting("includeFileContext", value)
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
                  <span className="text-xs text-muted-foreground">
                    Include chat history
                  </span>
                  <Switch
                    checked={aiSettings.includeConversationHistory}
                    onCheckedChange={(value) =>
                      updateAISetting("includeConversationHistory", value)
                    }
                  />
                </label>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  Custom System Prompt
                </label>
                <Textarea
                  value={aiSettings.customSystemPrompt}
                  onChange={(e) =>
                    updateAISetting("customSystemPrompt", e.target.value)
                  }
                  placeholder="Add tone, coding style, constraints, or project-specific rules for Copilot."
                  className="mt-1 min-h-[112px] bg-muted border-studio-border text-xs"
                />
              </div>
              <Button
                size="sm"
                className="h-8 text-xs justify-self-start"
                onClick={saveAIProviderSettings}
              >
                Save Copilot Settings
              </Button>
            </div>
          </Card>

          {/* Agent Mode */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Agent Mode</h3>
              {savedSection === "ai" && <span className="text-[10px] text-primary">Saved</span>}
            </div>
            <div className="grid gap-3">
              <label className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
                <span className="text-xs text-muted-foreground">Enable agent mode (tool-use loop)</span>
                <Switch
                  checked={aiSettings.agentMode.enabled}
                  onCheckedChange={(value) => updateAgentMode("enabled", value)}
                />
              </label>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Permission mode</label>
                  <Select
                    value={aiSettings.agentMode.permissionMode}
                    onValueChange={(value) => updateAgentMode("permissionMode", value as AISettings["agentMode"]["permissionMode"])}
                  >
                    <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ask">Ask before every mutation</SelectItem>
                      <SelectItem value="auto-edits">Auto-approve edits, ask for execution</SelectItem>
                      <SelectItem value="auto-all">Auto-approve everything</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Default model</label>
                  <Select
                    value={aiSettings.agentMode.defaultModel}
                    onValueChange={(value) => updateAgentMode("defaultModel", value)}
                  >
                    <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ANTHROPIC_MODELS.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Max iterations per turn</label>
                  <input
                    type="number"
                    min={5}
                    max={50}
                    value={aiSettings.agentMode.maxIterationsPerTurn}
                    onChange={(e) => updateAgentMode("maxIterationsPerTurn", Math.min(50, Math.max(5, Number(e.target.value) || 25)))}
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Effort</label>
                  <Select
                    value={aiSettings.agentMode.effort}
                    onValueChange={(value) => updateAgentMode("effort", value as AISettings["agentMode"]["effort"])}
                  >
                    <SelectTrigger className="mt-1 w-full h-8 bg-muted text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="low">Low — cheapest, fastest</SelectItem>
                      <SelectItem value="medium">Medium — balanced</SelectItem>
                      <SelectItem value="high">High — most capable, priciest</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  User memory (applied across every project)
                </label>
                <Textarea
                  value={aiSettings.userMemory}
                  onChange={(e) => updateAISetting("userMemory", e.target.value)}
                  placeholder="Personal preferences the agent should always follow, in any project."
                  className="mt-1 min-h-[72px] bg-muted border-studio-border text-xs"
                />
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" className="h-8 text-xs gap-1.5" onClick={generateDlwayMd} disabled={generatingMemory}>
                  <Wand2 className="h-3 w-3" /> {generatingMemory ? "Generating…" : "Generate DLWAY.md"}
                </Button>
                <Button size="sm" className="h-8 text-xs" onClick={saveAIProviderSettings}>
                  Save Copilot Settings
                </Button>
              </div>
            </div>
          </Card>

          {/* Cost Controls */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Cost Controls</h3>
            </div>
            <div className="grid gap-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Daily budget (USD)</label>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={aiSettings.costTracking.dailyBudget ?? ""}
                    onChange={(e) => updateCostTracking("dailyBudget", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
                    placeholder="Unlimited"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground uppercase tracking-wider">Monthly budget (USD)</label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={aiSettings.costTracking.monthlyBudget ?? ""}
                    onChange={(e) => updateCostTracking("monthlyBudget", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
                    placeholder="Unlimited"
                    className="mt-1 w-full h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground uppercase tracking-wider">
                  Warning threshold ({aiSettings.costTracking.warningThreshold}%)
                </label>
                <Slider
                  value={[aiSettings.costTracking.warningThreshold]}
                  min={50}
                  max={100}
                  step={5}
                  onValueChange={([v]) => updateCostTracking("warningThreshold", v)}
                  className="mt-2"
                />
              </div>
              <div className="rounded border border-studio-border bg-muted px-3 py-2 text-xs text-muted-foreground space-y-0.5">
                <p>Today: {dailyUsage.turns} turns, ${dailyUsage.estimatedCostUsd.toFixed(4)}</p>
                <p>This month: ${monthlyUsageUsd.toFixed(2)}</p>
              </div>
              <Button size="sm" className="h-8 text-xs justify-self-start" onClick={saveAIProviderSettings}>
                Save Copilot Settings
              </Button>
            </div>
          </Card>

          {/* Hooks */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Hooks</h3>
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              Built-in templates that run automatically around tool calls. For custom hooks, add a{" "}
              <code className="bg-muted px-1 rounded">## Hooks</code> section to your project&apos;s DLWAY.md.
            </p>
            <div className="grid gap-2">
              {BUILTIN_HOOK_TEMPLATES.map((tmpl) => (
                <label key={tmpl.id} className="flex items-center justify-between gap-3 rounded border border-studio-border bg-muted px-3 py-2">
                  <span className="text-xs text-muted-foreground">{tmpl.label}</span>
                  <Switch
                    checked={enabledHookIds.includes(tmpl.id)}
                    onCheckedChange={(value) => toggleHookTemplate(tmpl.id, value)}
                  />
                </label>
              ))}
            </div>
          </Card>

          {/* MCP Servers */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold flex items-center gap-1.5">
                <Plug className="h-3.5 w-3.5" /> MCP Servers
              </h3>
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              Connect external tool servers over SSE. Auth tokens are stored only in this browser, never in project files.
            </p>
            <div className="grid gap-2 mb-3">
              {mcpServers.length === 0 && <p className="text-xs text-muted-foreground italic">No servers configured.</p>}
              {mcpServers.map((server) => (
                <div key={server.name} className="rounded border border-studio-border bg-muted px-3 py-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{server.name}</p>
                      <p className="text-[10px] text-muted-foreground truncate">{server.url}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Switch checked={server.enabled} onCheckedChange={(value) => toggleMcpServer(server.name, value)} />
                      <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => testMcpConnection(server)}>
                        <Plug className="h-3 w-3" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => removeMcpServer(server.name)}>
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                  <input
                    type="password"
                    placeholder="Auth token (optional)"
                    defaultValue={getServerAuth(server.name).token ?? ""}
                    onBlur={(e) => updateMcpAuthToken(server.name, e.target.value)}
                    className="w-full h-7 rounded border border-studio-border bg-background px-2 text-[11px] outline-none focus:border-primary"
                  />
                </div>
              ))}
            </div>
            <div className="grid sm:grid-cols-[1fr_2fr_auto] gap-2">
              <input
                value={newMcpName}
                onChange={(e) => setNewMcpName(e.target.value)}
                placeholder="Name"
                className="h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
              />
              <input
                value={newMcpUrl}
                onChange={(e) => setNewMcpUrl(e.target.value)}
                placeholder="https://server/sse"
                className="h-8 rounded border border-studio-border bg-muted px-2 text-xs outline-none focus:border-primary"
              />
              <Button size="sm" className="h-8 text-xs" onClick={addMcpServer}>
                Add
              </Button>
            </div>
          </Card>

          {/* Keyboard Shortcuts */}
          <Card className="p-6">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-sm font-semibold">Keyboard Shortcuts</h3>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs gap-1.5"
                onClick={resetAllShortcuts}
              >
                <RotateCcw className="h-3 w-3" /> Reset All
              </Button>
            </div>

            {/* Hidden capture div for key recording */}
            <div
              ref={captureRef}
              tabIndex={-1}
              className="outline-none"
              onKeyDown={(e) => {
                if (!editingId) return;
                e.preventDefault();
                if (e.key === "Escape") {
                  setEditingId(null);
                  return;
                }
                if (e.key === "Enter") {
                  confirmEdit(editingId);
                  return;
                }
                const { keys, keysRaw } = buildShortcutDisplay(e);
                if (keysRaw) {
                  setPendingKeys(keys);
                  setPendingRaw(keysRaw);
                }
              }}
              onBlur={() => {
                if (editingId) confirmEdit(editingId);
              }}
            />

            <div className="space-y-1">
              {shortcuts.map((sc) => {
                const isEditing = editingId === sc.id;
                const isChanged = sc.keys !== sc.defaultKeys;
                return (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between text-xs py-1.5 border-b border-studio-border last:border-0 gap-2"
                  >
                    <span className="text-muted-foreground flex-1 truncate">
                      {sc.action}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <span className="px-2 py-0.5 rounded bg-primary/20 border border-primary text-[10px] font-mono text-primary min-w-[120px] text-center">
                            {pendingKeys}
                          </span>
                          <button
                            className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                            onClick={() => {
                              setEditingId(null);
                            }}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <kbd
                            className={`px-2 py-0.5 rounded text-[10px] font-mono ${isChanged ? "bg-primary/20 text-primary border border-primary/30" : "bg-muted"}`}
                          >
                            {sc.keys}
                          </kbd>
                          <button
                            className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground opacity-0 group-hover:opacity-100"
                            onClick={() => startEditing(sc.id)}
                            title="Edit shortcut"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          {isChanged && (
                            <button
                              className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                              onClick={() => resetShortcut(sc.id)}
                              title="Reset to default"
                            >
                              <RotateCcw className="h-3 w-3" />
                            </button>
                          )}
                        </>
                      )}
                      {!isEditing && (
                        <button
                          className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
                          onClick={() => startEditing(sc.id)}
                          title="Edit shortcut"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </ScrollArea>
    </div>
  );
}
