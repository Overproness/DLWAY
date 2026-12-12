import { useState, useCallback, useEffect, useRef } from "react";
import {
  CommandDialog, CommandInput, CommandList, CommandEmpty,
  CommandGroup, CommandItem, CommandSeparator
} from "@/components/ui/command";
import {
  FileCode, Save, X, Columns2, Terminal, Search, GitBranch,
  /* Puzzle, */ Play, RotateCcw, FileText, AlignLeft, Eye,
  Settings, User, BarChart3, Database, Rocket, Boxes, Moon,
  Sun, Monitor, Hash, Type, Code, FilePlus, FolderPlus, FolderKanban, Palette, Shapes, Cpu, FlaskConical
} from "lucide-react";
import { getWorkspace, subscribeWorkspace } from "@/lib/workspace-store";
import { getActiveProjectId } from "@/lib/project-store";
import { listDeployments } from "@/lib/deploy/records";

interface CommandAction {
  id: string;
  label: string;
  description?: string;
  shortcut?: string;
  icon: React.ReactNode;
  group: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editorRef?: React.MutableRefObject<unknown>;
  onAction?: (actionId: string, payload?: unknown) => void;
}

export function CommandPalette({ open, onOpenChange, editorRef, onAction }: CommandPaletteProps) {
  const [value, setValue] = useState("");
  const [workspaceFiles, setWorkspaceFiles] = useState<string[]>(() => Object.keys(getWorkspace().files));

  // Keep the quick-open file list in sync with the editor's workspace
  useEffect(() => subscribeWorkspace(snap => setWorkspaceFiles(Object.keys(snap.files))), []);

  const trigger = useCallback((actionId: string, payload?: unknown) => {
    onOpenChange(false);
    onAction?.(actionId, payload);
    setValue("");
  }, [onOpenChange, onAction]);

  // Quick-open: match project files by name/path
  const fileMatches = value.trim()
    ? workspaceFiles
        .filter(f => f.toLowerCase().includes(value.trim().toLowerCase()))
        .slice(0, 8)
    : workspaceFiles.slice(0, 5);

  // Deployments of the open project whose name matches what is typed, to open one by name.
  const deploymentMatches = (() => {
    const wanted = value.trim().toLowerCase();
    if (!open || !wanted) return [];
    try {
      const projectId = getActiveProjectId();
      return (projectId ? listDeployments(projectId) : []).filter((d) => d.name.toLowerCase().includes(wanted)).slice(0, 5);
    } catch {
      return [];
    }
  })();

  // An editor action waiting for the palette to finish closing. Run any sooner, one that opens its
  // own input (Go to Line, Go to Symbol) is dismissed the moment this dialog hands focus back, which
  // is why "Go to Line…" appeared to do nothing.
  const pendingEditorAction = useRef<string | null>(null);

  const triggerMonaco = useCallback((monacoAction: string) => {
    pendingEditorAction.current = monacoAction;
    onOpenChange(false);
    setValue("");
  }, [onOpenChange]);

  const runPendingEditorAction = useCallback((event: Event) => {
    const monacoAction = pendingEditorAction.current;
    pendingEditorAction.current = null;
    if (!monacoAction) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const editor = editorRef?.current as any;
    if (!editor?.trigger) return;
    // Focus goes to the editor rather than back to whatever opened the palette; the action then
    // finds the editor focused, as it does from Monaco's own shortcut.
    event.preventDefault();
    editor.focus?.();
    requestAnimationFrame(() => editor.trigger("palette", monacoAction, {}));
  }, [editorRef]);

  const commands: CommandAction[] = [
    // File
    { id: "file.new", label: "New File", icon: <FilePlus className="h-4 w-4" />, group: "File", shortcut: "⌘N", action: () => trigger("file.new") },
    { id: "file.newFolder", label: "New Folder", icon: <FolderPlus className="h-4 w-4" />, group: "File", action: () => trigger("file.newFolder") },
    { id: "file.save", label: "Save", icon: <Save className="h-4 w-4" />, group: "File", shortcut: "⌘S", action: () => trigger("file.save") },
    { id: "file.saveAll", label: "Save All", icon: <Save className="h-4 w-4" />, group: "File", shortcut: "⌘⇧S", action: () => trigger("file.saveAll") },
    { id: "file.closeTab", label: "Close Tab", icon: <X className="h-4 w-4" />, group: "File", shortcut: "⌘W", action: () => trigger("file.closeTab") },
    // Edit
    { id: "edit.format", label: "Format Document", icon: <AlignLeft className="h-4 w-4" />, group: "Edit", shortcut: "⇧⌥F", action: () => triggerMonaco("editor.action.formatDocument") },
    { id: "edit.comment", label: "Toggle Line Comment", icon: <Hash className="h-4 w-4" />, group: "Edit", shortcut: "⌘/", action: () => triggerMonaco("editor.action.commentLine") },
    { id: "edit.find", label: "Find in File", icon: <Search className="h-4 w-4" />, group: "Edit", shortcut: "⌘F", action: () => triggerMonaco("actions.find") },
    { id: "edit.replace", label: "Find & Replace", icon: <Search className="h-4 w-4" />, group: "Edit", shortcut: "⌘H", action: () => triggerMonaco("editor.action.startFindReplaceAction") },
    { id: "edit.rename", label: "Rename Symbol", icon: <Type className="h-4 w-4" />, group: "Edit", shortcut: "F2", action: () => triggerMonaco("editor.action.rename") },
    { id: "edit.goToDefinition", label: "Go to Definition", icon: <Code className="h-4 w-4" />, group: "Edit", shortcut: "F12", action: () => triggerMonaco("editor.action.revealDefinition") },
    { id: "edit.goToLine", label: "Go to Line...", icon: <Hash className="h-4 w-4" />, group: "Edit", shortcut: "⌘G", action: () => triggerMonaco("editor.action.gotoLine") },
    { id: "edit.goToSymbol", label: "Go to Symbol...", icon: <Code className="h-4 w-4" />, group: "Edit", shortcut: "⌘⇧O", action: () => triggerMonaco("editor.action.gotoSymbol") },
    { id: "edit.foldAll", label: "Fold All", icon: <Code className="h-4 w-4" />, group: "Edit", action: () => triggerMonaco("editor.foldAll") },
    { id: "edit.unfoldAll", label: "Unfold All", icon: <Code className="h-4 w-4" />, group: "Edit", action: () => triggerMonaco("editor.unfoldAll") },
    // View
    { id: "view.terminal", label: "Toggle Terminal", icon: <Terminal className="h-4 w-4" />, group: "View", shortcut: "⌘J", action: () => trigger("view.terminal") },
    { id: "view.split", label: "Split Editor Right", icon: <Columns2 className="h-4 w-4" />, group: "View", action: () => trigger("view.split") },
    { id: "view.search", label: "Open Search", icon: <Search className="h-4 w-4" />, group: "View", shortcut: "⌘⇧F", action: () => trigger("view.search") },
    { id: "view.git", label: "Open Source Control", icon: <GitBranch className="h-4 w-4" />, group: "View", shortcut: "⌘⇧G", action: () => trigger("view.git") },
    // Extensions module disabled: { id: "view.extensions", label: "Open Extensions", icon: <Puzzle className="h-4 w-4" />, group: "View", shortcut: "⌘⇧X", action: () => trigger("view.extensions") },
    { id: "view.explorer", label: "Open Explorer", icon: <FileCode className="h-4 w-4" />, group: "View", shortcut: "⌘⇧E", action: () => trigger("view.explorer") },
    { id: "view.minimap", label: "Toggle Minimap", icon: <Eye className="h-4 w-4" />, group: "View", action: () => trigger("view.minimap") },
    { id: "view.wordWrap", label: "Toggle Word Wrap", icon: <AlignLeft className="h-4 w-4" />, group: "View", shortcut: "⌥Z", action: () => trigger("view.wordWrap") },
    { id: "view.lineNumbers", label: "Toggle Line Numbers", icon: <Hash className="h-4 w-4" />, group: "View", action: () => trigger("view.lineNumbers") },
    // Run
    { id: "run.code", label: "Run Code", icon: <Play className="h-4 w-4" />, group: "Run", shortcut: "⌘R", action: () => trigger("run.code") },
    { id: "run.clearTerminal", label: "Clear Terminal", icon: <RotateCcw className="h-4 w-4" />, group: "Run", action: () => trigger("run.clearTerminal") },
    // Navigate
    { id: "help.tour", label: "Take the tour", description: "A guided walk through every module", icon: <FolderKanban className="h-4 w-4" />, group: "Help", action: () => window.dispatchEvent(new CustomEvent("studio:tour")) },
    { id: "help.guide", label: "Getting started guide", description: "The checklist for this project", icon: <FolderKanban className="h-4 w-4" />, group: "Help", action: () => window.dispatchEvent(new CustomEvent("studio:guide")) },
    { id: "nav.projects", label: "Go to Projects", icon: <FolderKanban className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.projects") },
    { id: "nav.modelBuilder", label: "Go to Model Builder", icon: <Boxes className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.modelBuilder") },
    { id: "nav.dataHub", label: "Go to Data Hub", icon: <Database className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.dataHub") },
    { id: "nav.dashboard", label: "Go to Dashboard", icon: <BarChart3 className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.dashboard") },
    { id: "nav.deploy", label: "Go to Deployment", icon: <Rocket className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.deploy") },
    { id: "nav.experiments", label: "Go to Experiments", description: "Every run of the project in one table", icon: <FlaskConical className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.experiments") },
    { id: "experiments.compare", label: "Experiments: is one run better than another?", icon: <FlaskConical className="h-4 w-4" />, group: "Navigate", action: () => trigger("experiments.compare") },

    { id: "portable.export", label: "Export portable project", description: "Write the open model, its dataset and a Python runner to the project folder, to train with PyTorch outside the browser", icon: <Boxes className="h-4 w-4" />, group: "Model", action: () => trigger("portable.export") },
    { id: "portable.desktop", label: "Open in Desktop (Scale to GPU)", description: "Write the open model, its dataset and a run to the project folder, then open DLWAY Desktop to train it on this computer's GPU", icon: <Cpu className="h-4 w-4" />, group: "Model", action: () => trigger("portable.desktop") },
    // Deployment
    { id: "deploy.import", label: "Deployment: bring in a model file", description: "An ONNX file, a TensorFlow.js model or a Teachable Machine download", icon: <Rocket className="h-4 w-4" />, group: "Deployment", action: () => trigger("deploy.import") },
    { id: "deploy.targets", label: "Deployment: how the model runs and what to build", description: "TensorFlow.js or ONNX Runtime, the weights' precision, the targets", icon: <Rocket className="h-4 w-4" />, group: "Deployment", action: () => trigger("deploy.targets") },
    { id: "deploy.checks", label: "Deployment: the checks of the open deployment", icon: <Rocket className="h-4 w-4" />, group: "Deployment", action: () => trigger("deploy.checks") },
    { id: "deploy.publish", label: "Deployment: publish the open deployment", description: "Hugging Face, GitHub or the project folder", icon: <Rocket className="h-4 w-4" />, group: "Deployment", action: () => trigger("deploy.publish") },
    // Theme
    { id: "theme.dark", label: "Color Theme: Dark", icon: <Moon className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.dark") },
    { id: "theme.light", label: "Color Theme: Light", icon: <Sun className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.light") },
    { id: "theme.system", label: "Color Theme: System", icon: <Monitor className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.system") },
    { id: "theme.explorer", label: "Explorer: Color Theme…", description: "Dracula, Nord, GitHub and others, for the editor and the Explorer", icon: <Palette className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.explorer") },
    { id: "theme.fileIcons", label: "Explorer: File Icon Theme…", description: "Material, Catppuccin, Symbols and the Studio's own", icon: <Shapes className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.fileIcons") },
    // Settings
    { id: "settings.open", label: "Open Settings", icon: <Settings className="h-4 w-4" />, group: "Settings", shortcut: "⌘,", action: () => trigger("settings.open") },
    { id: "account.open", label: "Open Account", icon: <User className="h-4 w-4" />, group: "Settings", action: () => trigger("account.open") },
    { id: "edit.monacoCommand", label: "Open Monaco Command Palette", icon: <FileText className="h-4 w-4" />, group: "Settings", shortcut: "F1", action: () => triggerMonaco("editor.action.quickCommand") },
  ];

  const groups = Array.from(new Set(commands.map(c => c.group)));
  const filtered = value.trim()
    ? commands.filter(c =>
        c.label.toLowerCase().includes(value.toLowerCase()) ||
        c.group.toLowerCase().includes(value.toLowerCase()) ||
        (c.description || "").toLowerCase().includes(value.toLowerCase())
      )
    : commands;

  // Group filtered results
  const groupedFiltered = groups.reduce<Record<string, CommandAction[]>>((acc, group) => {
    const items = filtered.filter(c => c.group === group);
    if (items.length > 0) acc[group] = items;
    return acc;
  }, {});

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} onCloseAutoFocus={runPendingEditorAction}>
      <CommandInput
        placeholder="Type a command or search..."
        value={value}
        onValueChange={setValue}
      />
      <CommandList className="max-h-[500px]">
        <CommandEmpty>No commands or files found.</CommandEmpty>
        {fileMatches.length > 0 && (
          <CommandGroup heading="Go to File">
            {fileMatches.map(path => (
              <CommandItem
                key={`file:${path}`}
                value={`file ${path}`}
                onSelect={() => trigger("file.open", path)}
                className="flex items-center gap-2 cursor-pointer"
              >
                <FileCode className="h-4 w-4 text-muted-foreground shrink-0" />
                <span className="flex-1 truncate">{path}</span>
                <span className="text-[10px] text-muted-foreground">open</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {fileMatches.length > 0 && <CommandSeparator />}
        {deploymentMatches.length > 0 && (
          <>
            <CommandGroup heading="Open Deployment">
              {deploymentMatches.map((d) => (
                <CommandItem key={`deployment:${d.asset.id}`} value={`deployment ${d.name} ${d.asset.id}`} onSelect={() => trigger("deploy.open", d.asset.id)} className="flex items-center gap-2 cursor-pointer">
                  <Rocket className="h-4 w-4 text-muted-foreground shrink-0" />
                  <span className="flex-1 truncate">{d.name}</span>
                  <span className="text-[10px] text-muted-foreground">open</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}
        {Object.entries(groupedFiltered).map(([group, items], idx) => (
          <div key={group}>
            {idx > 0 && <CommandSeparator />}
            <CommandGroup heading={group}>
              {items.map((cmd) => (
                <CommandItem
                  key={cmd.id}
                  value={cmd.id + " " + cmd.label + " " + cmd.group}
                  onSelect={cmd.action}
                  className="flex items-center gap-2 cursor-pointer"
                >
                  <span className="text-muted-foreground shrink-0">{cmd.icon}</span>
                  <span className="flex-1">{cmd.label}</span>
                  {cmd.shortcut && (
                    <kbd className="ml-auto text-[10px] bg-muted px-1.5 py-0.5 rounded text-muted-foreground font-mono">
                      {cmd.shortcut}
                    </kbd>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
