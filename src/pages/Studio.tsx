import { useState, useCallback, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useTheme } from "@/hooks/use-theme";
import {
  Code, Search, Boxes, Database, BarChart3, Rocket,
  User, Settings, Sun, Moon, Monitor, ChevronLeft, GitBranch, Puzzle,
  BookOpen, Sparkles
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CodeEditorView } from "@/components/studio/CodeEditor";
import { ModelBuilderView } from "@/components/studio/ModelBuilder";
import { DataHubView } from "@/components/studio/DataHub";
import { DashboardView } from "@/components/studio/Dashboard";
import { DeploymentView } from "@/components/studio/Deployment";
import { AccountPanel } from "@/components/studio/AccountPanel";
import { SettingsPanel } from "@/components/studio/SettingsPanel";
import { StatusBar } from "@/components/studio/StatusBar";
import { SourceControlView } from "@/components/studio/SourceControl";
import { ExtensionsView } from "@/components/studio/Extensions";
import { NotebookView } from "@/components/studio/Notebook";
import { CommandPalette } from "@/components/studio/editor/CommandPalette";
import type { OnMount } from "@monaco-editor/react";

type StudioView = "code" | "search" | "model" | "data" | "dashboard" | "deploy" | "user" | "settings" | "git" | "extensions" | "notebook" | "copilot";

const sidebarIcons: { id: StudioView; icon: typeof Code; label: string }[] = [
  { id: "code", icon: Code, label: "Explorer (⌘⇧E)" },
  { id: "search", icon: Search, label: "Search (⌘⇧F)" },
  { id: "git", icon: GitBranch, label: "Source Control (⌘⇧G)" },
  { id: "extensions", icon: Puzzle, label: "Extensions (⌘⇧X)" },
  { id: "notebook", icon: BookOpen, label: "Notebook (Python + JS)" },
  { id: "model", icon: Boxes, label: "Model Builder" },
  { id: "data", icon: Database, label: "Data Hub" },
  { id: "dashboard", icon: BarChart3, label: "Dashboard" },
  { id: "deploy", icon: Rocket, label: "Deployment" },
];

const bottomIcons: { id: StudioView; icon: typeof User; label: string }[] = [
  { id: "copilot", icon: Sparkles, label: "AI Copilot (⌘⇧A)" },
  { id: "user", icon: User, label: "Account" },
  { id: "settings", icon: Settings, label: "Settings (⌘,)" },
];

const Studio = () => {
  const [activeView, setActiveView] = useState<StudioView>("code");
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [editorInfo, setEditorInfo] = useState({ line: 1, col: 1, language: "Python" });
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [editorSettingsCommand, setEditorSettingsCommand] = useState<string | null>(null);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  const cycleTheme = () => {
    if (theme === "system") setTheme("dark");
    else if (theme === "dark") setTheme("light");
    else setTheme("system");
  };

  const ThemeIcon = theme === "system" ? Monitor : resolvedTheme === "dark" ? Moon : Sun;

  const handleCursorChange = useCallback((info: { line: number; col: number; language: string }) => {
    setEditorInfo(info);
  }, []);

  const handleGenerateCode = useCallback((code: string) => {
    setGeneratedCode(code);
    setActiveView("code");
  }, []);

  const handleEditorRef = useCallback((ref: Parameters<OnMount>[0] | null) => {
    editorRef.current = ref;
  }, []);

  // Command palette action handler
  const handlePaletteAction = useCallback((actionId: string) => {
    switch (actionId) {
      case "file.save":
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true, ctrlKey: true, bubbles: true }));
        break;
      case "view.terminal":
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", metaKey: true, ctrlKey: true, bubbles: true }));
        break;
      case "view.search": setActiveView("search"); break;
      case "view.git": setActiveView("git"); break;
      case "view.extensions": setActiveView("extensions"); break;
      case "view.explorer": setActiveView("code"); break;
      case "run.code":
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", metaKey: true, ctrlKey: true, bubbles: true }));
        break;
      case "run.clearTerminal":
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", metaKey: true, ctrlKey: true, bubbles: true }));
        break;
      case "nav.modelBuilder": setActiveView("model"); break;
      case "nav.dataHub": setActiveView("data"); break;
      case "nav.dashboard": setActiveView("dashboard"); break;
      case "nav.deploy": setActiveView("deploy"); break;
      case "settings.open": setActiveView("settings"); break;
      case "account.open": setActiveView("user"); break;
      case "theme.dark": setTheme("dark"); break;
      case "theme.light": setTheme("light"); break;
      case "theme.system": setTheme("system"); break;
      // Wire Monaco toggle commands to actually update editor options
      case "view.minimap":
      case "view.wordWrap":
      case "view.lineNumbers":
        setEditorSettingsCommand(actionId);
        break;
      default: break;
    }
  }, [setTheme]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "p") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
      if (e.key === "F1") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "f") {
        e.preventDefault();
        setActiveView("search");
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "g") {
        e.preventDefault();
        setActiveView("git");
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "x") {
        e.preventDefault();
        setActiveView("extensions");
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "e") {
        e.preventDefault();
        setActiveView("code");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setActiveView("settings");
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "a") {
        e.preventDefault();
        setActiveView(prev => prev === "copilot" ? "code" : "copilot");
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const isCodeView = activeView === "code" || activeView === "search" || activeView === "copilot";
  const showCopilot = activeView === "copilot";

  const renderView = () => {
    switch (activeView) {
      case "code":
      case "search":
      case "copilot":
        return (
          <CodeEditorView
            showSearch={activeView === "search"}
            onCursorChange={handleCursorChange}
            generatedCode={generatedCode}
            editorRefCallback={handleEditorRef}
            editorSettingsCommand={editorSettingsCommand}
            onEditorSettingsHandled={() => setEditorSettingsCommand(null)}
            showCopilot={showCopilot}
          />
        );
      case "model": return <ModelBuilderView onGenerateCode={handleGenerateCode} />;
      case "data": return <DataHubView />;
      case "dashboard": return <DashboardView />;
      case "deploy": return <DeploymentView />;
      case "user": return <AccountPanel />;
      case "settings": return <SettingsPanel />;
      case "git": return <SourceControlView />;
      case "extensions": return <ExtensionsView />;
      case "notebook": return <NotebookView />;
      default: return <CodeEditorView onCursorChange={handleCursorChange} generatedCode={generatedCode} editorRefCallback={handleEditorRef} />;
    }
  };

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
      <header className="h-12 bg-studio-panel border-b border-studio-border flex items-center justify-between px-3 shrink-0">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-1.5">
            <div className="h-6 w-6 rounded bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-[10px] font-mono">AI</span>
            </div>
          </Link>
          <span className="text-xs text-muted-foreground hidden sm:inline">AI Studio</span>
          <ChevronLeft className="h-3 w-3 text-muted-foreground/40 hidden sm:inline" />
          <span className="text-xs text-muted-foreground hidden sm:inline">my-project</span>
        </div>

        <div className="flex-1 max-w-md mx-4">
          <button
            className="w-full h-7 text-xs bg-studio-bg border border-studio-border rounded-md text-muted-foreground hover:border-primary/50 hover:text-foreground transition-colors flex items-center px-3 gap-2"
            onClick={() => setCommandPaletteOpen(true)}
          >
            <Search className="h-3 w-3 shrink-0" />
            <span className="flex-1 text-left">Search commands...</span>
            <kbd className="text-[9px] font-mono bg-muted px-1 py-0.5 rounded">⌘⇧P</kbd>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-[10px] h-5 border-primary/30 text-primary hidden sm:inline-flex">
            v2.0
          </Badge>
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={cycleTheme}>
            <ThemeIcon className="h-3.5 w-3.5" />
          </Button>
          <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center">
            <span className="text-primary text-xs font-bold">JD</span>
          </div>
        </div>
      </header>

      {/* Main Area */}
      <div className="flex-1 flex overflow-hidden">
        {/* Icon Sidebar */}
        <aside className="w-12 bg-studio-sidebar border-r border-studio-border flex flex-col items-center py-2 justify-between shrink-0">
          <div className="space-y-1">
            {sidebarIcons.map((item) => (
              <Tooltip key={item.id} delayDuration={300}>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => setActiveView(item.id)}
                    className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors relative ${
                      activeView === item.id
                        ? "text-studio-icon-active bg-primary/10 border-l-2 border-primary"
                        : "text-studio-icon hover:text-foreground hover:bg-muted"
                    }`}
                  >
                    <item.icon className="h-5 w-5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
          <div className="space-y-1">
            {bottomIcons.map((item) => (
              <Tooltip key={item.id} delayDuration={300}>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => setActiveView(item.id)}
                    className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors ${
                      activeView === item.id
                        ? "text-studio-icon-active bg-primary/10"
                        : "text-studio-icon hover:text-foreground hover:bg-muted"
                    }`}
                  >
                    <item.icon className="h-5 w-5" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="text-xs">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        </aside>

        {/* View Content */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {renderView()}
        </div>
      </div>

      {/* Status Bar */}
      <StatusBar
        line={isCodeView ? editorInfo.line : 1}
        col={isCodeView ? editorInfo.col : 1}
        language={isCodeView ? editorInfo.language : "Python"}
      />
    </div>
  );
};

export default Studio;
