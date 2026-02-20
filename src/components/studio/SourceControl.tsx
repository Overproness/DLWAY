import { useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  GitBranch, GitCommit, ChevronDown, ChevronRight, Plus, Minus,
  RefreshCw, Upload, Download, MoreHorizontal, X, Check, GitMerge,
  AlertCircle
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/hooks/use-theme";

type ChangeStatus = "M" | "A" | "D" | "U";

interface GitFile {
  name: string;
  status: ChangeStatus;
  originalContent?: string;
  currentContent?: string;
}

interface Commit {
  hash: string;
  message: string;
  author: string;
  time: string;
  branch: string;
}

interface Branch {
  name: string;
  isRemote?: boolean;
}

const STATUS_COLORS: Record<ChangeStatus, string> = {
  M: "text-yellow-400",
  A: "text-green-400",
  D: "text-red-400",
  U: "text-blue-400",
};

const STATUS_LABEL: Record<ChangeStatus, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  U: "Untracked",
};

const INITIAL_CHANGES: GitFile[] = [
  {
    name: "train_model.py", status: "M",
    originalContent: `import torch\nimport torch.nn as nn\n\n# Old training code\ndevice = torch.device('cpu')\nnum_epochs = 5\n`,
    currentContent: `import torch\nimport torch.nn as nn\nfrom torch.utils.data import DataLoader\n\n# Device configuration\ndevice = torch.device('cuda' if torch.cuda.is_available() else 'cpu')\nnum_epochs = 10\n`,
  },
  { name: "layers.py", status: "M", originalContent: "# layers", currentContent: "import torch.nn as nn\n\nclass ConvBlock(nn.Module):\n    pass\n" },
  { name: "generated_model.py", status: "A", originalContent: "", currentContent: "# Auto-generated PyTorch model\nimport torch\n" },
];

const INITIAL_COMMITS: Commit[] = [
  { hash: "f9a2b4c", message: "Add hyperparameter config", author: "Jane Doe", time: "3 hours ago", branch: "main" },
  { hash: "c1d8f3e", message: "Set up device configuration", author: "Jane Doe", time: "1 day ago", branch: "main" },
  { hash: "b7e4a9c", message: "Initial DataLoader setup", author: "John Smith", time: "5 days ago", branch: "main" },
  { hash: "a3f2c1d", message: "Initial commit", author: "Jane Doe", time: "1 week ago", branch: "main" },
];

const INITIAL_BRANCHES: Branch[] = [
  { name: "main" },
  { name: "feature/transformer-model" },
  { name: "feature/data-augmentation" },
  { name: "hotfix/memory-leak" },
  { name: "origin/main", isRemote: true },
];

export function SourceControlView() {
  const { resolvedTheme } = useTheme();
  const [changes, setChanges] = useState<GitFile[]>(INITIAL_CHANGES);
  const [staged, setStaged] = useState<GitFile[]>([]);
  const [commitMessage, setCommitMessage] = useState("");
  const [currentBranch, setCurrentBranch] = useState("main");
  const [branches] = useState<Branch[]>(INITIAL_BRANCHES);
  const [commits, setCommits] = useState<Commit[]>(INITIAL_COMMITS);
  const [diffFile, setDiffFile] = useState<GitFile | null>(null);
  const [showBranches, setShowBranches] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [changesExpanded, setChangesExpanded] = useState(true);
  const [stagedExpanded, setStagedExpanded] = useState(true);

  const monacoTheme = resolvedTheme === "dark" ? "vs-dark" : "light";

  const stageFile = (file: GitFile) => {
    setChanges(prev => prev.filter(f => f.name !== file.name));
    setStaged(prev => [...prev, file]);
  };

  const unstageFile = (file: GitFile) => {
    setStaged(prev => prev.filter(f => f.name !== file.name));
    setChanges(prev => [...prev, file]);
  };

  const stageAll = () => {
    setStaged(prev => [...prev, ...changes]);
    setChanges([]);
  };

  const unstageAll = () => {
    setChanges(prev => [...prev, ...staged]);
    setStaged([]);
  };

  const commit = () => {
    if (!commitMessage.trim()) {
      toast.error("Please enter a commit message");
      return;
    }
    if (staged.length === 0) {
      toast.error("No staged changes to commit");
      return;
    }
    const newCommit: Commit = {
      hash: Math.random().toString(36).substring(2, 9),
      message: commitMessage,
      author: "You",
      time: "just now",
      branch: currentBranch,
    };
    setCommits(prev => [newCommit, ...prev]);
    setStaged([]);
    setCommitMessage("");
    toast.success(`Committed: "${commitMessage}"`);
  };

  const createBranch = () => {
    if (!newBranchName.trim()) return;
    toast.success(`Switched to new branch '${newBranchName}'`);
    setCurrentBranch(newBranchName);
    setNewBranchName("");
    setShowNewBranch(false);
  };

  const switchBranch = (name: string) => {
    if (name.startsWith("origin/")) return;
    setCurrentBranch(name);
    toast.success(`Switched to branch '${name}'`);
  };

  const sync = (action: string) => {
    toast.success(`${action} successful (simulated)`);
  };

  const renderFile = (file: GitFile, isStaged: boolean) => (
    <div
      key={file.name}
      className="group flex items-center gap-1 px-2 py-0.5 hover:bg-muted/40 rounded cursor-pointer"
      onClick={() => setDiffFile(file)}
    >
      <span className={`text-[10px] font-bold w-4 shrink-0 ${STATUS_COLORS[file.status]}`} title={STATUS_LABEL[file.status]}>
        {file.status}
      </span>
      <span className="flex-1 text-xs text-foreground truncate">{file.name}</span>
      <div className="hidden group-hover:flex items-center gap-0.5">
        {!isStaged ? (
          <button
            className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            onClick={(e) => { e.stopPropagation(); stageFile(file); }}
            title="Stage file"
          >
            <Plus className="h-3 w-3 text-muted-foreground" />
          </button>
        ) : (
          <button
            className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
            onClick={(e) => { e.stopPropagation(); unstageFile(file); }}
            title="Unstage file"
          >
            <Minus className="h-3 w-3 text-muted-foreground" />
          </button>
        )}
        <button
          className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
          onClick={(e) => { e.stopPropagation(); setDiffFile(file); }}
          title="View diff"
        >
          <AlertCircle className="h-3 w-3 text-muted-foreground" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-full flex flex-col bg-studio-sidebar border-r border-studio-border overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 border-b border-studio-border shrink-0">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase text-muted-foreground tracking-wider">Source Control</span>
          <div className="flex items-center gap-1">
            <button onClick={() => sync("Sync")} className="h-6 w-6 flex items-center justify-center hover:bg-muted rounded" title="Sync">
              <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="h-6 w-6 flex items-center justify-center hover:bg-muted rounded">
                  <MoreHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="text-xs">
                <DropdownMenuItem onClick={() => sync("Push")}>
                  <Upload className="h-3.5 w-3.5 mr-2" /> Push
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => sync("Pull")}>
                  <Download className="h-3.5 w-3.5 mr-2" /> Pull
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={stageAll}>Stage All Changes</DropdownMenuItem>
                <DropdownMenuItem onClick={unstageAll}>Unstage All</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Branch selector */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="mt-2 flex items-center gap-1.5 w-full text-xs text-foreground hover:bg-muted/50 px-2 py-1 rounded border border-studio-border">
              <GitBranch className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="flex-1 text-left truncate">{currentBranch}</span>
              <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56 text-xs">
            <div className="px-2 py-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Local Branches</div>
            {branches.filter(b => !b.isRemote).map(b => (
              <DropdownMenuItem key={b.name} onClick={() => switchBranch(b.name)}>
                {b.name === currentBranch && <Check className="h-3.5 w-3.5 mr-2 text-primary" />}
                <span className={b.name === currentBranch ? "pl-0" : "pl-5"}>{b.name}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <div className="px-2 py-1.5 text-[10px] text-muted-foreground font-semibold uppercase tracking-wider">Remote</div>
            {branches.filter(b => b.isRemote).map(b => (
              <DropdownMenuItem key={b.name} disabled>
                <GitMerge className="h-3.5 w-3.5 mr-2 opacity-50" />
                {b.name}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setShowNewBranch(true)}>
              <Plus className="h-3.5 w-3.5 mr-2" /> New Branch...
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {showNewBranch && (
          <div className="mt-2 flex gap-1">
            <Input
              className="h-7 text-xs flex-1"
              placeholder="Branch name..."
              value={newBranchName}
              onChange={e => setNewBranchName(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") createBranch(); if (e.key === "Escape") setShowNewBranch(false); }}
              autoFocus
            />
            <Button size="icon" className="h-7 w-7" onClick={createBranch}><Check className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => setShowNewBranch(false)}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}

        {/* Push/Pull buttons */}
        <div className="mt-2 flex gap-1">
          <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={() => sync("Pull")}>
            <Download className="h-3 w-3" /> Pull
          </Button>
          <Button size="sm" variant="outline" className="flex-1 h-7 text-xs gap-1" onClick={() => sync("Push")}>
            <Upload className="h-3 w-3" /> Push
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="p-2 space-y-1">
          {/* Commit message */}
          <div className="space-y-1">
            <textarea
              className="w-full h-16 bg-studio-bg border border-studio-border rounded text-xs p-2 text-foreground resize-none outline-none focus:border-primary placeholder:text-muted-foreground"
              placeholder="Message (Ctrl+Enter to commit)"
              value={commitMessage}
              onChange={e => setCommitMessage(e.target.value)}
              onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") commit(); }}
            />
            <Button
              className="w-full h-7 text-xs gap-1.5"
              onClick={commit}
              disabled={staged.length === 0 || !commitMessage.trim()}
            >
              <GitCommit className="h-3.5 w-3.5" />
              Commit ({staged.length} files)
            </Button>
          </div>

          {/* Staged Changes */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
              onClick={() => setStagedExpanded(p => !p)}
            >
              {stagedExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              STAGED CHANGES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{staged.length}</Badge>
              {staged.length > 0 && (
                <button
                  className="ml-1 h-4 w-4 flex items-center justify-center hover:bg-muted rounded"
                  onClick={(e) => { e.stopPropagation(); unstageAll(); }}
                  title="Unstage all"
                >
                  <Minus className="h-2.5 w-2.5" />
                </button>
              )}
            </button>
            {stagedExpanded && staged.map(f => renderFile(f, true))}
            {stagedExpanded && staged.length === 0 && (
              <div className="px-4 py-1 text-[11px] text-muted-foreground/60 italic">No staged changes</div>
            )}
          </div>

          {/* Changes */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
              onClick={() => setChangesExpanded(p => !p)}
            >
              {changesExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              CHANGES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{changes.length}</Badge>
              {changes.length > 0 && (
                <button
                  className="ml-1 h-4 w-4 flex items-center justify-center hover:bg-muted rounded"
                  onClick={(e) => { e.stopPropagation(); stageAll(); }}
                  title="Stage all"
                >
                  <Plus className="h-2.5 w-2.5" />
                </button>
              )}
            </button>
            {changesExpanded && changes.map(f => renderFile(f, false))}
          </div>

          {/* Git Log */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
              onClick={() => setShowLog(p => !p)}
            >
              {showLog ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              COMMIT HISTORY
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{commits.length}</Badge>
            </button>
            {showLog && commits.map(c => (
              <div key={c.hash} className="px-2 py-1.5 border-l-2 border-studio-border ml-2 mt-0.5 hover:border-primary cursor-pointer">
                <div className="flex items-center gap-2">
                  <GitCommit className="h-3 w-3 text-muted-foreground shrink-0" />
                  <span className="text-xs text-foreground truncate flex-1">{c.message}</span>
                </div>
                <div className="flex items-center gap-2 mt-0.5 pl-5">
                  <span className="text-[10px] text-muted-foreground font-mono">{c.hash}</span>
                  <span className="text-[10px] text-muted-foreground">{c.author}</span>
                  <span className="text-[10px] text-muted-foreground ml-auto">{c.time}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Branches list */}
          <div>
            <button
              className="flex items-center gap-1 w-full py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground border-t border-studio-border mt-2 pt-2"
              onClick={() => setShowBranches(p => !p)}
            >
              {showBranches ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              BRANCHES
              <Badge variant="secondary" className="ml-auto h-4 text-[9px] px-1">{branches.length}</Badge>
            </button>
            {showBranches && branches.map(b => (
              <button
                key={b.name}
                className={`flex items-center gap-2 w-full text-left px-2 py-1 text-xs rounded hover:bg-muted/50 ${b.name === currentBranch ? "text-primary" : "text-muted-foreground"}`}
                onClick={() => !b.isRemote && switchBranch(b.name)}
              >
                {b.isRemote
                  ? <GitMerge className="h-3 w-3 shrink-0 opacity-50" />
                  : <GitBranch className="h-3 w-3 shrink-0" />
                }
                <span className="truncate">{b.name}</span>
                {b.name === currentBranch && <Check className="h-3 w-3 ml-auto shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>

      {/* Diff Viewer */}
      {diffFile && (
        <div className="absolute inset-0 z-50 bg-studio-bg flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-studio-border bg-studio-panel shrink-0">
            <div className="flex items-center gap-2">
              <span className={`text-xs font-bold ${STATUS_COLORS[diffFile.status]}`}>{diffFile.status}</span>
              <span className="text-xs text-foreground font-medium">{diffFile.name}</span>
            </div>
            <Button size="icon" variant="ghost" className="h-6 w-6" onClick={() => setDiffFile(null)}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex-1 overflow-hidden">
            <DiffEditor
              height="100%"
              original={diffFile.originalContent || ""}
              modified={diffFile.currentContent || ""}
              language={diffFile.name.endsWith(".py") ? "python" : diffFile.name.endsWith(".json") ? "json" : "plaintext"}
              theme={monacoTheme}
              options={{
                readOnly: true,
                fontSize: 12,
                minimap: { enabled: false },
                renderSideBySide: true,
                automaticLayout: true,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
