import { useState } from "react";
import { Link } from "react-router-dom";
import { useTheme } from "@/hooks/use-theme";
import {
  Code, Search, Boxes, Database, BarChart3, Rocket,
  User, Settings, Sun, Moon, Monitor, ChevronLeft
} from "lucide-react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CodeEditorView } from "@/components/studio/CodeEditor";
import { ModelBuilderView } from "@/components/studio/ModelBuilder";
import { DataHubView } from "@/components/studio/DataHub";
import { DashboardView } from "@/components/studio/Dashboard";
import { DeploymentView } from "@/components/studio/Deployment";
import { StatusBar } from "@/components/studio/StatusBar";

type StudioView = "code" | "search" | "model" | "data" | "dashboard" | "deploy" | "user" | "settings";

const sidebarIcons: { id: StudioView; icon: typeof Code; label: string }[] = [
  { id: "code", icon: Code, label: "Explorer" },
  { id: "search", icon: Search, label: "Search" },
  { id: "model", icon: Boxes, label: "Model Builder" },
  { id: "data", icon: Database, label: "Data Hub" },
  { id: "dashboard", icon: BarChart3, label: "Dashboard" },
  { id: "deploy", icon: Rocket, label: "Deployment" },
];

const bottomIcons: { id: StudioView; icon: typeof User; label: string }[] = [
  { id: "user", icon: User, label: "Account" },
  { id: "settings", icon: Settings, label: "Settings" },
];

const Studio = () => {
  const [activeView, setActiveView] = useState<StudioView>("code");
  const { theme, setTheme, resolvedTheme } = useTheme();

  const cycleTheme = () => {
    if (theme === "system") setTheme("dark");
    else if (theme === "dark") setTheme("light");
    else setTheme("system");
  };

  const ThemeIcon = theme === "system" ? Monitor : resolvedTheme === "dark" ? Moon : Sun;

  const renderView = () => {
    switch (activeView) {
      case "code":
      case "search":
        return <CodeEditorView showSearch={activeView === "search"} />;
      case "model":
        return <ModelBuilderView />;
      case "data":
        return <DataHubView />;
      case "dashboard":
        return <DashboardView />;
      case "deploy":
        return <DeploymentView />;
      case "user":
      case "settings":
        return (
          <div className="flex-1 flex items-center justify-center text-muted-foreground">
            <div className="text-center">
              <Settings className="h-12 w-12 mx-auto mb-4 opacity-30" />
              <p className="text-sm">{activeView === "user" ? "Account" : "Settings"} panel</p>
            </div>
          </div>
        );
      default:
        return <CodeEditorView />;
    }
  };

  return (
    <div className="h-screen flex flex-col bg-studio-bg overflow-hidden">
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
          <Input
            placeholder="⌘K  Search commands..."
            className="h-7 text-xs bg-studio-bg border-studio-border text-center"
          />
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
      <StatusBar />
    </div>
  );
};

export default Studio;
