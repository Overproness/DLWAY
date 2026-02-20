import { useState, useCallback } from "react";
import {
  CommandDialog, CommandInput, CommandList, CommandEmpty,
  CommandGroup, CommandItem, CommandSeparator
} from "@/components/ui/command";
import {
  FileCode, Save, X, Columns2, Terminal, Search, GitBranch,
  Puzzle, Play, RotateCcw, FileText, AlignLeft, Eye,
  Settings, User, BarChart3, Database, Rocket, Boxes, Moon,
  Sun, Monitor, Hash, Type, Code, FilePlus, FolderPlus
} from "lucide-react";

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

  const trigger = useCallback((actionId: string, payload?: unknown) => {
    onOpenChange(false);
    onAction?.(actionId, payload);
    setValue("");
  }, [onOpenChange, onAction]);

  const triggerMonaco = useCallback((monacoAction: string) => {
    onOpenChange(false);
    setValue("");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const editor = editorRef?.current as any;
    if (editor && editor.trigger) {
      setTimeout(() => editor.trigger("palette", monacoAction, {}), 100);
    }
  }, [editorRef, onOpenChange]);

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
    { id: "view.extensions", label: "Open Extensions", icon: <Puzzle className="h-4 w-4" />, group: "View", shortcut: "⌘⇧X", action: () => trigger("view.extensions") },
    { id: "view.explorer", label: "Open Explorer", icon: <FileCode className="h-4 w-4" />, group: "View", shortcut: "⌘⇧E", action: () => trigger("view.explorer") },
    { id: "view.minimap", label: "Toggle Minimap", icon: <Eye className="h-4 w-4" />, group: "View", action: () => trigger("view.minimap") },
    { id: "view.wordWrap", label: "Toggle Word Wrap", icon: <AlignLeft className="h-4 w-4" />, group: "View", shortcut: "⌥Z", action: () => trigger("view.wordWrap") },
    { id: "view.lineNumbers", label: "Toggle Line Numbers", icon: <Hash className="h-4 w-4" />, group: "View", action: () => trigger("view.lineNumbers") },
    // Run
    { id: "run.code", label: "Run Code", icon: <Play className="h-4 w-4" />, group: "Run", shortcut: "⌘R", action: () => trigger("run.code") },
    { id: "run.clearTerminal", label: "Clear Terminal", icon: <RotateCcw className="h-4 w-4" />, group: "Run", action: () => trigger("run.clearTerminal") },
    // Navigate
    { id: "nav.modelBuilder", label: "Go to Model Builder", icon: <Boxes className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.modelBuilder") },
    { id: "nav.dataHub", label: "Go to Data Hub", icon: <Database className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.dataHub") },
    { id: "nav.dashboard", label: "Go to Dashboard", icon: <BarChart3 className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.dashboard") },
    { id: "nav.deploy", label: "Go to Deployment", icon: <Rocket className="h-4 w-4" />, group: "Navigate", action: () => trigger("nav.deploy") },
    // Theme
    { id: "theme.dark", label: "Color Theme: Dark", icon: <Moon className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.dark") },
    { id: "theme.light", label: "Color Theme: Light", icon: <Sun className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.light") },
    { id: "theme.system", label: "Color Theme: System", icon: <Monitor className="h-4 w-4" />, group: "Theme", action: () => trigger("theme.system") },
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
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder="Type a command or search..."
        value={value}
        onValueChange={setValue}
      />
      <CommandList className="max-h-[500px]">
        <CommandEmpty>No commands found.</CommandEmpty>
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
