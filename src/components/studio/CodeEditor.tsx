import { useState, useRef, useCallback, useEffect } from "react";
import { usePyodide } from "@/hooks/use-pyodide";
import type { EditorSettings } from "@/pages/Studio";
import Editor, { type OnMount } from "@monaco-editor/react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  ChevronRight, ChevronDown, Folder, FolderOpen,
  Play, Save, X, Loader2, Columns2, FileCode, FileJson, FileText,
  FileSpreadsheet, FileType, Plus, FolderPlus, CaseSensitive, WholeWord, Regex,
  ChevronUp, Search, RefreshCw
} from "lucide-react";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger
} from "@/components/ui/context-menu";
import { toast } from "sonner";
import { useTheme } from "@/hooks/use-theme";
import { CopilotPanel } from "@/components/studio/CopilotPanel";

interface FileItem {
  name: string;
  type: "file" | "folder";
  children?: FileItem[];
  language?: string;
}

const INITIAL_FILE_TREE: FileItem[] = [
  {
    name: "src", type: "folder", children: [
      { name: "train_model.py", type: "file", language: "python" },
      { name: "layers.py", type: "file", language: "python" },
      { name: "utils.py", type: "file", language: "python" },
      { name: "config.json", type: "file", language: "json" },
    ]
  },
  {
    name: "data", type: "folder", children: [
      { name: "mnist_train.csv", type: "file", language: "csv" },
      { name: "mnist_test.csv", type: "file", language: "csv" },
    ]
  },
  { name: "requirements.txt", type: "file", language: "text" },
  { name: "README.md", type: "file", language: "markdown" },
];

const defaultFileContents: Record<string, string> = {
  "train_model.py": `import torch
import torch.nn as nn
from torch.utils.data import DataLoader
from torchvision import datasets, transforms

# Device configuration
device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
print(f"Using device: {device}")

# Hyperparameters
num_epochs = 10
batch_size = 64
learning_rate = 0.001

# MNIST dataset
transform = transforms.Compose([
    transforms.ToTensor(),
    transforms.Normalize((0.1307,), (0.3081,))
])

train_dataset = datasets.MNIST(
    root='./data', train=True,
    transform=transform, download=True
)

train_loader = DataLoader(
    dataset=train_dataset,
    batch_size=batch_size, shuffle=True
)

# Neural Network Model
class NeuralNet(nn.Module):
    def __init__(self):
        super(NeuralNet, self).__init__()
        self.flatten = nn.Flatten()
        self.layers = nn.Sequential(
            nn.Linear(784, 512),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(512, 256),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(256, 10)
        )

    def forward(self, x):
        x = self.flatten(x)
        return self.layers(x)

model = NeuralNet().to(device)
criterion = nn.CrossEntropyLoss()
optimizer = torch.optim.Adam(
    model.parameters(), lr=learning_rate
)

# Training loop
for epoch in range(num_epochs):
    model.train()
    running_loss = 0.0
    correct = 0
    total = 0

    for i, (images, labels) in enumerate(train_loader):
        images = images.to(device)
        labels = labels.to(device)

        outputs = model(images)
        loss = criterion(outputs, labels)

        optimizer.zero_grad()
        loss.backward()
        optimizer.step()

        running_loss += loss.item()
        _, predicted = torch.max(outputs.data, 1)
        total += labels.size(0)
        correct += (predicted == labels).sum().item()

    accuracy = 100 * correct / total
    avg_loss = running_loss / len(train_loader)
    print(f"Epoch [{epoch+1}/{num_epochs}]  "
          f"Loss: {avg_loss:.4f}  "
          f"Accuracy: {accuracy:.2f}%")

print("Training complete!")
torch.save(model.state_dict(), 'model.pth')`,
  "layers.py": `import torch.nn as nn

class ConvBlock(nn.Module):
    def __init__(self, in_ch, out_ch, kernel=3):
        super().__init__()
        self.conv = nn.Conv2d(in_ch, out_ch, kernel, padding=1)
        self.bn = nn.BatchNorm2d(out_ch)
        self.relu = nn.ReLU(inplace=True)

    def forward(self, x):
        return self.relu(self.bn(self.conv(x)))`,
  "utils.py": `import numpy as np
import matplotlib.pyplot as plt

def plot_training_history(losses, accuracies):
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4))
    ax1.plot(losses, label='Loss')
    ax1.set_xlabel('Epoch')
    ax1.set_ylabel('Loss')
    ax1.legend()
    ax2.plot(accuracies, label='Accuracy')
    ax2.set_xlabel('Epoch')
    ax2.set_ylabel('Accuracy (%)')
    ax2.legend()
    plt.tight_layout()
    plt.savefig('training_history.png')
    print("Saved training_history.png")`,
  "config.json": `{
  "model_name": "mnist-classifier",
  "version": "1.0.0",
  "hyperparameters": {
    "learning_rate": 0.001,
    "batch_size": 64,
    "epochs": 10,
    "optimizer": "adam"
  },
  "architecture": {
    "input_size": 784,
    "hidden_layers": [512, 256],
    "output_size": 10,
    "dropout": 0.2,
    "activation": "relu"
  }
}`,
  "mnist_train.csv": `pixel_0,pixel_1,pixel_2,...,pixel_783,label
0,0,0,...,0,5
0,0,0,...,0,0
0,0,0,...,0,4`,
  "mnist_test.csv": `pixel_0,pixel_1,pixel_2,...,pixel_783,label
0,0,0,...,0,7
0,0,0,...,0,2`,
  "requirements.txt": `torch>=2.0.0
torchvision>=0.15.0
numpy>=1.24.0
matplotlib>=3.7.0
tqdm>=4.65.0`,
  "README.md": `# MNIST Classifier

A PyTorch neural network for handwritten digit classification.

## Setup
\`\`\`bash
pip install -r requirements.txt
python src/train_model.py
\`\`\`

## Architecture
- Input: 28x28 grayscale images
- Dense layers: 784 → 512 → 256 → 10
- Dropout: 0.2
- Optimizer: Adam (lr=0.001)`,
};

function FileIcon({ language }: { language?: string }) {
  switch (language) {
    case "python": return <FileCode className="h-3.5 w-3.5 text-yellow-400 shrink-0" />;
    case "json": return <FileJson className="h-3.5 w-3.5 text-amber-500 shrink-0" />;
    case "csv": return <FileSpreadsheet className="h-3.5 w-3.5 text-green-500 shrink-0" />;
    case "markdown": return <FileType className="h-3.5 w-3.5 text-blue-400 shrink-0" />;
    default: return <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />;
  }
}

const staticTerminalContent: Record<string, string> = {
  Output: `Model Summary:
─────────────────────────────────
Layer (type)        Output Shape   Params
═════════════════════════════════
Flatten             [64, 784]      0
Linear-1            [64, 512]      401,920
ReLU-1              [64, 512]      0
Dropout-1           [64, 512]      0
Linear-2            [64, 256]      131,328
ReLU-2              [64, 256]      0
Dropout-2           [64, 256]      0
Linear-3            [64, 10]       2,570
─────────────────────────────────
Total params: 535,818
Trainable params: 535,818`,
  "Debug Console": `[DEBUG] torch.cuda.is_available() = True
[DEBUG] CUDA device: NVIDIA RTX 4090
[DEBUG] CUDA memory: 24,564 MB total, 22,104 MB free
[DEBUG] Model loaded to cuda:0
[DEBUG] DataLoader workers: 4
[DEBUG] Pin memory: True`,
  Problems: `⚠ Line 3: 'DataLoader' imported but unused (F401)
⚠ Line 4: 'datasets' imported but unused (F401)
ℹ Line 47: Consider using torch.inference_mode() instead of torch.no_grad()
✓ No errors found`,
  GitLens: `blame train_model.py:
a3f2c1d  Jane Doe  2 days ago  — import torch
a3f2c1d  Jane Doe  2 days ago  — import torch.nn as nn
b7e4a9c  John Smith  5 days ago — from torch.utils.data import DataLoader
c1d8f3e  Jane Doe  1 day ago   — # Device configuration
c1d8f3e  Jane Doe  1 day ago   — device = torch.device(...)
f9a2b4c  Jane Doe  3 hours ago — # Hyperparameters
f9a2b4c  Jane Doe  3 hours ago — num_epochs = 10`,
};

const extToLang: Record<string, string> = {
  py: "Python", json: "JSON", csv: "CSV", txt: "Plain Text", md: "Markdown",
};

const extToMonacoLang: Record<string, string> = {
  py: "python", json: "json", csv: "plaintext", txt: "plaintext",
  md: "markdown", js: "javascript", ts: "typescript", html: "html", css: "css",
};

interface SearchMatch {
  fileName: string;
  lineNumber: number;
  lineContent: string;
  matchStart: number;
  matchEnd: number;
}

interface SearchResults {
  matches: SearchMatch[];
  fileCount: number;
}

// Flatten file tree to get all file names + languages
function flattenFileTree(items: FileItem[]): FileItem[] {
  const result: FileItem[] = [];
  for (const item of items) {
    if (item.type === "file") result.push(item);
    if (item.children) result.push(...flattenFileTree(item.children));
  }
  return result;
}

// Build a language map from the tree
function buildLanguageMap(items: FileItem[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of flattenFileTree(items)) {
    map[item.name] = item.language || "text";
  }
  return map;
}

// ─── Packages Panel ───────────────────────────────────────────────────────────
interface PackageItem { name: string; version: string; }
const BUNDLED_PACKAGES = [
  { name: "numpy", version: "1.26.4" },
  { name: "pandas", version: "2.1.0" },
  { name: "matplotlib", version: "3.8.0" },
  { name: "scipy", version: "1.11.0" },
];

function PackagesPanel({ pyodideStatus, installPackages, packageInput, setPackageInput, installingPackage, setInstallingPackage, installedPackages, setInstalledPackages }: {
  pyodideStatus: import("@/hooks/use-pyodide").PyodideStatus;
  installPackages: (pkgs: string[]) => Promise<void>;
  packageInput: string;
  setPackageInput: (v: string) => void;
  installingPackage: string | null;
  setInstallingPackage: (v: string | null) => void;
  installedPackages: PackageItem[];
  setInstalledPackages: (fn: (prev: PackageItem[]) => PackageItem[]) => void;
}) {
  const handleInstall = async () => {
    const pkg = packageInput.trim();
    if (!pkg || installingPackage) return;
    setInstallingPackage(pkg);
    try {
      await installPackages([pkg]);
      setInstalledPackages(prev => prev.find(p => p.name === pkg) ? prev : [...prev, { name: pkg, version: "latest" }]);
    } catch {/* ignore */}
    setInstallingPackage(null);
    setPackageInput("");
  };

  const allInstalled = [...installedPackages];
  BUNDLED_PACKAGES.forEach(bp => { if (!allInstalled.find(p => p.name === bp.name)) allInstalled.push({ ...bp }); });

  return (
    <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 flex-1">
          <span className={`h-2 w-2 rounded-full ${pyodideStatus === "ready" ? "bg-green-400" : pyodideStatus === "loading" ? "bg-yellow-400 animate-pulse" : "bg-destructive"}`} />
          <span className="text-[10px] text-muted-foreground font-mono">
            {pyodideStatus === "loading" ? "Loading Python runtime…" : pyodideStatus === "ready" ? "Python 3.11 (Pyodide) — Ready" : "Python runtime error"}
          </span>
        </div>
      </div>
      <div className="flex gap-2">
        <input
          value={packageInput}
          onChange={e => setPackageInput(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") handleInstall(); }}
          placeholder="Package name (e.g. scikit-learn)"
          className="flex-1 bg-studio-bg border border-studio-border rounded px-3 py-1.5 text-xs font-mono text-foreground outline-none focus:border-primary placeholder:text-muted-foreground/40"
          disabled={pyodideStatus !== "ready" || !!installingPackage}
        />
        <button
          onClick={handleInstall}
          disabled={pyodideStatus !== "ready" || !!installingPackage || !packageInput.trim()}
          className="px-3 py-1.5 text-xs bg-primary text-primary-foreground rounded hover:bg-primary/90 disabled:opacity-50 flex items-center gap-1.5"
        >
          {installingPackage ? <><Loader2 className="h-3 w-3 animate-spin" /> Installing…</> : "Install"}
        </button>
      </div>
      {installingPackage && (
        <div className="text-xs text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-3 w-3 animate-spin text-primary" />
          Installing <span className="font-mono text-primary">{installingPackage}</span>…
        </div>
      )}
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider">Installed Packages</div>
        {allInstalled.map(pkg => (
          <div key={pkg.name} className="flex items-center justify-between text-xs py-1 border-b border-studio-border last:border-0">
            <span className="font-mono text-foreground">{pkg.name}</span>
            <span className="text-muted-foreground">{pkg.version}</span>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground mt-auto">Powered by micropip (Pyodide). Only pure-Python packages are supported.</p>
    </div>
  );
}

interface CodeEditorExports {
  line: number;
  col: number;
  language: string;
}


export function CodeEditorView({
  showSearch = false,
  onCursorChange,
  generatedCode,
  editorRefCallback,
  editorSettings,
  onEditorSettingsChange,
  showCopilot = false,
}: {
  showSearch?: boolean;
  onCursorChange?: (info: CodeEditorExports) => void;
  generatedCode?: string | null;
  editorRefCallback?: (ref: Parameters<OnMount>[0] | null) => void;
  editorSettings?: EditorSettings;
  onEditorSettingsChange?: (s: EditorSettings) => void;
  showCopilot?: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const [fileTree, setFileTree] = useState<FileItem[]>(INITIAL_FILE_TREE);
  const [expandedFolders, setExpandedFolders] = useState<string[]>(["src", "data"]);
  const [activeFile, setActiveFile] = useState("train_model.py");
  const [openTabs, setOpenTabs] = useState(["train_model.py", "layers.py", "config.json"]);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [activeTermTab, setActiveTermTab] = useState("Terminal");
  const [fileContents, setFileContents] = useState<Record<string, string>>(defaultFileContents);
  const [originalContents] = useState<Record<string, string>>(defaultFileContents);
  const [cursorLine, setCursorLine] = useState(1);
  const [cursorCol, setCursorCol] = useState(1);
  const [isRunning, setIsRunning] = useState(false);
  const [terminalLines, setTerminalLines] = useState<string[]>(["$ _"]);
  const [terminalInput, setTerminalInput] = useState("");
  const [splitMode, setSplitMode] = useState(false);
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  // Package manager state
  const [packageInput, setPackageInput] = useState("");
  const [installingPackage, setInstallingPackage] = useState<string | null>(null);
  const [installedPackages, setInstalledPackages] = useState<{ name: string; version: string }[]>([]);
  const { status: pyodideStatus, installPackages, runCode: pyodideRunCode } = usePyodide();

  // Python REPL state
  const [replMode, setReplMode] = useState(false);
  const [replPendingBlock, setReplPendingBlock] = useState<string[]>([]);
  const [replContinuation, setReplContinuation] = useState(false);
  const [replHistory, setReplHistory] = useState<string[]>([]);
  const [replHistoryIndex, setReplHistoryIndex] = useState<number>(-1);
  const termInputRef = useRef<HTMLInputElement>(null);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchReplace, setSearchReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [matchWholeWord, setMatchWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [collapsedSearchFiles, setCollapsedSearchFiles] = useState<Set<string>>(new Set());
  const [searchReplaceMode, setSearchReplaceMode] = useState(false);

  // Inline rename / new item state
  const [renamingItem, setRenamingItem] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [newItemParent, setNewItemParent] = useState<string | null>(null);
  const [newItemType, setNewItemType] = useState<"file" | "folder">("file");
  const [newItemName, setNewItemName] = useState("");

  // Monaco refs
  const primaryEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const splitEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const runIntervalRef = useRef<number | null>(null);

  const languageMap = buildLanguageMap(fileTree);

  // Handle generated code from Model Builder
  useEffect(() => {
    if (generatedCode) {
      const filename = "generated_model.py";
      setFileContents(prev => ({ ...prev, [filename]: generatedCode }));
      if (!openTabs.includes(filename)) setOpenTabs(prev => [...prev, filename]);
      setActiveFile(filename);
    }
  }, [generatedCode]);

  // Listen for studio custom events from command palette / keyboard shortcuts
  useEffect(() => {
    const onSave = () => saveFile();
    const onRun = () => runCode();
    const onToggleTerm = () => setTerminalOpen(p => !p);
    const onClear = () => setTerminalLines(["$ _"]);
    const onSplit = () => { setSplitMode(p => !p); setSplitFile(prev => prev || openTabs.find(t => t !== activeFile) || activeFile); };
    const onNewFile = () => { setNewItemParent(null); setNewItemType("file"); setNewItemName("__root__"); };
    const onNewFolder = () => { setNewItemParent(null); setNewItemType("folder"); setNewItemName("__root__folder__"); };
    const onCloseTab = () => {
      const newTabs = openTabs.filter(t => t !== activeFile);
      setOpenTabs(newTabs);
      setActiveFile(newTabs[newTabs.length - 1] || "");
    };

    window.addEventListener("studio:saveFile", onSave);
    window.addEventListener("studio:runCode", onRun);
    window.addEventListener("studio:toggleTerminal", onToggleTerm);
    window.addEventListener("studio:clearTerminal", onClear);
    window.addEventListener("studio:toggleSplit", onSplit);
    window.addEventListener("studio:newFile", onNewFile);
    window.addEventListener("studio:newFolder", onNewFolder);
    window.addEventListener("studio:closeTab", onCloseTab);
    return () => {
      window.removeEventListener("studio:saveFile", onSave);
      window.removeEventListener("studio:runCode", onRun);
      window.removeEventListener("studio:toggleTerminal", onToggleTerm);
      window.removeEventListener("studio:clearTerminal", onClear);
      window.removeEventListener("studio:toggleSplit", onSplit);
      window.removeEventListener("studio:newFile", onNewFile);
      window.removeEventListener("studio:newFolder", onNewFolder);
      window.removeEventListener("studio:closeTab", onCloseTab);
    };
  }, [openTabs, activeFile]);



  const currentLang = extToLang[activeFile.split(".").pop() || ""] || "Plain Text";
  const isModified = (name: string) => fileContents[name] !== originalContents[name];

  useEffect(() => {
    onCursorChange?.({ line: cursorLine, col: cursorCol, language: currentLang });
  }, [cursorLine, cursorCol, currentLang, onCursorChange]);

  const toggleFolder = (name: string) => {
    setExpandedFolders(prev =>
      prev.includes(name) ? prev.filter(f => f !== name) : [...prev, name]
    );
  };

  const openFile = useCallback((name: string) => {
    setActiveFile(name);
    if (!openTabs.includes(name)) setOpenTabs(prev => [...prev, name]);
  }, [openTabs]);

  const closeTab = (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newTabs = openTabs.filter(t => t !== name);
    setOpenTabs(newTabs);
    if (activeFile === name) setActiveFile(newTabs[newTabs.length - 1] || "");
  };

  const saveFile = useCallback(() => {
    setSavedFlash(true);
    toast.success(`Saved ${activeFile}`);
    setTimeout(() => setSavedFlash(false), 1500);
  }, [activeFile]);

  const runCode = useCallback(() => {
    if (isRunning) return;
    setIsRunning(true);
    setActiveTermTab("Terminal");
    setTerminalOpen(true);
    setTerminalLines(["$ python train_model.py", "Using device: cuda", "[INFO] Loading MNIST dataset...", "[INFO] Dataset loaded: 60,000 training samples", "[INFO] Model parameters: 669,706", ""]);
    let epoch = 0;
    const totalEpochs = 10;
    const losses = [0.4231, 0.1847, 0.1329, 0.1052, 0.0891, 0.0756, 0.0648, 0.0562, 0.0491, 0.0423];
    const accs = [87.42, 94.51, 96.02, 96.81, 97.23, 97.62, 97.89, 98.12, 98.31, 98.47];
    runIntervalRef.current = window.setInterval(() => {
      if (epoch < totalEpochs) {
        setTerminalLines(prev => [...prev, `Epoch [${epoch + 1}/${totalEpochs}]   Loss: ${losses[epoch].toFixed(4)}   Accuracy: ${accs[epoch].toFixed(2)}%`]);
        epoch++;
      } else {
        setTerminalLines(prev => [...prev, "", "Training complete!", "Model saved to model.pth", "$ _"]);
        setIsRunning(false);
        if (runIntervalRef.current) clearInterval(runIntervalRef.current);
      }
    }, 600);
  }, [isRunning]);

  useEffect(() => {
    return () => { if (runIntervalRef.current) clearInterval(runIntervalRef.current); };
  }, []);

  // Python REPL line runner
  const runReplLine = useCallback((line: string) => {
    const trimmed = line.trim();

    // Exit REPL
    if (trimmed === "exit()" || trimmed === "quit()") {
      setReplMode(false);
      setReplPendingBlock([]);
      setReplContinuation(false);
      setTerminalLines(prev => [...prev.slice(0, -1), `>>> ${line}`, "$ _"]);
      setTerminalInput("");
      return;
    }

    // Update history
    if (trimmed) {
      setReplHistory(prev => [trimmed, ...prev.slice(0, 99)]);
      setReplHistoryIndex(-1);
    }

    // Continuation mode (multi-line blocks ending with :)
    const prompt = replContinuation ? "..." : ">>>";
    setTerminalLines(prev => [...prev.slice(0, -1), `${prompt} ${line}`]);
    setTerminalInput("");

    if (replContinuation) {
      if (trimmed === "") {
        // Empty line ends the block — run accumulated code
        const fullCode = replPendingBlock.join("\n");
        setReplPendingBlock([]);
        setReplContinuation(false);
        if (fullCode.trim()) {
          pyodideRunCode(fullCode, {
            onOutput: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
            onError: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
            onDone: () => {},
          });
        } else {
          setTerminalLines(prev => [...prev, ">>>"]);
        }
      } else {
        setReplPendingBlock(prev => [...prev, line]);
        setTerminalLines(prev => [...prev, "..."]);
      }
      return;
    }

    // Empty line in normal REPL
    if (!trimmed) {
      setTerminalLines(prev => [...prev, ">>>"]);
      return;
    }

    // Start multi-line block if line ends with :
    const startsBlock = trimmed.endsWith(":") || trimmed.startsWith("def ") || trimmed.startsWith("class ") || trimmed.startsWith("if ") || trimmed.startsWith("for ") || trimmed.startsWith("while ") || trimmed.startsWith("with ") || trimmed.startsWith("try");
    if (startsBlock && trimmed.endsWith(":")) {
      setReplPendingBlock([line]);
      setReplContinuation(true);
      setTerminalLines(prev => [...prev, "..."]);
      return;
    }

    // Single-line execution via Pyodide
    pyodideRunCode(line, {
      onOutput: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
      onError: (text) => setTerminalLines(prev => [...prev.slice(0, -1), text, ">>>"]),
      onDone: () => {},
    });
  }, [pyodideRunCode, replContinuation, replPendingBlock]);

  const handleTerminalCommand = useCallback((cmd: string) => {
    const c = cmd.trim();
    if (!c) { setTerminalInput(""); return; }
    if (c === "clear") {
      setTerminalLines(["$ _"]);
    } else if (c === "python" || c === "python3") {
      // Enter interactive REPL
      setReplMode(true);
      setReplPendingBlock([]);
      setReplContinuation(false);
      setReplHistory([]);
      setReplHistoryIndex(-1);
      setTerminalLines(prev => [
        ...prev.slice(0, -1),
        `$ ${c}`,
        "Python 3.11.3 (Pyodide 0.26.4, WebAssembly)",
        'Type "help", "copyright", "credits" or "license" for more information.',
        '>>> ',
      ]);
    } else if (c.startsWith("python ") || c.startsWith("python3 ")) {
      runCode();
    } else if (c === "ls") {
      const names = Object.keys(fileContents);
      setTerminalLines(prev => [...prev.slice(0, -1), `$ ${c}`, ...names, "$ _"]);
    } else if (c.startsWith("cat ")) {
      const fn = c.substring(4).trim();
      const content = fileContents[fn];
      if (content) {
        setTerminalLines(prev => [...prev.slice(0, -1), `$ ${c}`, content, "$ _"]);
      } else {
        setTerminalLines(prev => [...prev.slice(0, -1), `$ ${c}`, `cat: ${fn}: No such file`, "$ _"]);
      }
    } else {
      setTerminalLines(prev => [...prev.slice(0, -1), `$ ${c}`, `bash: ${c.split(" ")[0]}: command not found`, "$ _"]);
    }
    setTerminalInput("");
  }, [fileContents, runCode]);

  // ─── Codebase-wide search ────────────────────────────────────────────────────
  const runSearch = useCallback(() => {
    if (!searchQuery.trim()) {
      setSearchResults(null);
      return;
    }
    const matches: SearchMatch[] = [];
    const fileSet = new Set<string>();

    for (const [fileName, content] of Object.entries(fileContents)) {
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let regex: RegExp;
        try {
          const flags = matchCase ? "g" : "gi";
          let pattern = useRegex ? searchQuery : searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          if (matchWholeWord) pattern = `\\b${pattern}\\b`;
          regex = new RegExp(pattern, flags);
        } catch {
          continue;
        }
        let match: RegExpExecArray | null;
        while ((match = regex.exec(line)) !== null) {
          matches.push({
            fileName,
            lineNumber: i + 1,
            lineContent: line,
            matchStart: match.index,
            matchEnd: match.index + match[0].length,
          });
          fileSet.add(fileName);
          if (!useRegex) break; // avoid infinite loop on non-global static patterns
        }
      }
    }
    setSearchResults({ matches, fileCount: fileSet.size });
  }, [searchQuery, fileContents, matchCase, matchWholeWord, useRegex]);

  useEffect(() => {
    if (showSearch) runSearch();
  }, [searchQuery, matchCase, matchWholeWord, useRegex, showSearch, runSearch]);

  const handleReplaceAll = () => {
    if (!searchQuery.trim()) return;
    let count = 0;
    const newContents = { ...fileContents };
    for (const [fileName, content] of Object.entries(newContents)) {
      const flags = matchCase ? "g" : "gi";
      let pattern = useRegex ? searchQuery : searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (matchWholeWord) pattern = `\\b${pattern}\\b`;
      try {
        const regex = new RegExp(pattern, flags);
        const newContent = content.replace(regex, (_m) => { count++; return searchReplace; });
        newContents[fileName] = newContent;
      } catch { /* invalid regex */ }
    }
    setFileContents(newContents);
    toast.success(`Replaced ${count} occurrence(s) across ${searchResults?.fileCount ?? 0} file(s)`);
    runSearch();
  };

  const jumpToMatch = (match: SearchMatch) => {
    openFile(match.fileName);
    setTimeout(() => {
      const editor = primaryEditorRef.current as Parameters<OnMount>[0] & {
        revealLineInCenter?: (line: number) => void;
        setPosition?: (pos: { lineNumber: number; column: number }) => void;
      } | null;
      if (editor) {
        editor.revealLineInCenter?.(match.lineNumber);
        editor.setPosition?.({ lineNumber: match.lineNumber, column: match.matchStart + 1 });
      }
    }, 200);
  };

  // Group search results by file
  const groupedResults = searchResults
    ? searchResults.matches.reduce<Record<string, SearchMatch[]>>((acc, m) => {
        if (!acc[m.fileName]) acc[m.fileName] = [];
        acc[m.fileName].push(m);
        return acc;
      }, {})
    : {};

  // ─── Explorer file operations ──────────────────────────────────────────────
  const deleteFile = (name: string, _parentName?: string) => {
    const removeFromTree = (items: FileItem[]): FileItem[] =>
      items.flatMap(item => {
        if (item.name === name && item.type === "file") return [];
        if (item.children) return [{ ...item, children: removeFromTree(item.children) }];
        return [item];
      });
    setFileTree(removeFromTree(fileTree));
    setOpenTabs(prev => prev.filter(t => t !== name));
    if (activeFile === name) setActiveFile(openTabs.filter(t => t !== name)[0] || "");
    const newContents = { ...fileContents };
    delete newContents[name];
    setFileContents(newContents);
    toast.success(`Deleted ${name}`);
  };

  const deleteFolder = (name: string) => {
    const removeFromTree = (items: FileItem[]): FileItem[] =>
      items.flatMap(item => {
        if (item.name === name && item.type === "folder") return [];
        if (item.children) return [{ ...item, children: removeFromTree(item.children) }];
        return [item];
      });
    setFileTree(removeFromTree(fileTree));
    toast.success(`Deleted folder ${name}`);
  };

  const renameItem = (oldName: string, newName: string) => {
    if (!newName.trim() || newName === oldName) { setRenamingItem(null); return; }
    const updateInTree = (items: FileItem[]): FileItem[] =>
      items.map(item => {
        if (item.name === oldName) return { ...item, name: newName };
        if (item.children) return { ...item, children: updateInTree(item.children) };
        return item;
      });
    setFileTree(updateInTree(fileTree));
    // Update tabs + file contents
    if (fileContents[oldName]) {
      const newContents = { ...fileContents, [newName]: fileContents[oldName] };
      delete newContents[oldName];
      setFileContents(newContents);
    }
    setOpenTabs(prev => prev.map(t => t === oldName ? newName : t));
    if (activeFile === oldName) setActiveFile(newName);
    setRenamingItem(null);
    toast.success(`Renamed to ${newName}`);
  };

  const createNewFile = (parentFolder: string | null, name: string) => {
    if (!name.trim()) { setNewItemParent(null); return; }
    const ext = name.split(".").pop() || "txt";
    const lang = ext === "py" ? "python" : ext === "json" ? "json" : ext === "md" ? "markdown" : ext === "csv" ? "csv" : "text";
    const newFile: FileItem = { name, type: "file", language: lang };
    if (!parentFolder) {
      setFileTree(prev => [...prev, newFile]);
    } else {
      const addToTree = (items: FileItem[]): FileItem[] =>
        items.map(item => {
          if (item.name === parentFolder && item.type === "folder") {
            return { ...item, children: [...(item.children || []), newFile] };
          }
          if (item.children) return { ...item, children: addToTree(item.children) };
          return item;
        });
      setFileTree(addToTree(fileTree));
    }
    setFileContents(prev => ({ ...prev, [name]: "" }));
    openFile(name);
    setNewItemParent(null);
    setNewItemName("");
    if (parentFolder) setExpandedFolders(prev => prev.includes(parentFolder) ? prev : [...prev, parentFolder]);
  };

  const createNewFolder = (parentFolder: string | null, name: string) => {
    if (!name.trim()) { setNewItemParent(null); return; }
    const newFolder: FileItem = { name, type: "folder", children: [] };
    if (!parentFolder) {
      setFileTree(prev => [...prev, newFolder]);
    } else {
      const addToTree = (items: FileItem[]): FileItem[] =>
        items.map(item => {
          if (item.name === parentFolder && item.type === "folder") {
            return { ...item, children: [...(item.children || []), newFolder] };
          }
          if (item.children) return { ...item, children: addToTree(item.children) };
          return item;
        });
      setFileTree(addToTree(fileTree));
    }
    setNewItemParent(null);
    setNewItemName("");
    setExpandedFolders(prev => [...prev, name]);
  };

  // ─── Global keyboard shortcuts ──────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); saveFile(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "j") { e.preventDefault(); setTerminalOpen(p => !p); }
      if ((e.metaKey || e.ctrlKey) && e.key === "r") { e.preventDefault(); runCode(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [saveFile, runCode]);

  const termTabs = ["Terminal", "Packages", "Output", "Debug Console", "Problems", "GitLens"];

  const getTerminalContent = () => {
    if (activeTermTab === "Terminal") return terminalLines.join("\n");
    return staticTerminalContent[activeTermTab] || "";
  };

  const termColorize = (line: string) => {
    if (line.startsWith(">>> ") || line === ">>>") return "text-green-400";
    if (line.startsWith("... ") || line === "...") return "text-yellow-400/80";
    if (line.includes("Traceback") || line.includes("Error:") || line.includes("SyntaxError")) return "text-destructive";
    if (line.includes("Python 3.") || line.startsWith('Type "help"')) return "text-muted-foreground/60 italic";
    if (line.includes("Accuracy")) return "text-primary";
    if (line.includes("Loss")) return "text-foreground";
    if (line.includes("[INFO]")) return "text-accent";
    if (line.includes("[DEBUG]")) return "text-blue-400";
    if (line.includes("⚠")) return "text-yellow-400";
    if (line.includes("✓")) return "text-green-400";
    if (line.includes("ℹ")) return "text-blue-400";
    if (line.includes("Training complete")) return "text-green-400 font-semibold";
    if (line.includes("$ _")) return "text-primary animate-blink";
    return "";
  };

  const monacoTheme = resolvedTheme === "dark" ? "vs-dark" : "light";

  const monacoOptions = {
    fontSize: editorSettings?.fontSize ?? 13,
    fontFamily: editorSettings?.fontFamily ?? "'Fira Code', 'Cascadia Code', 'Consolas', monospace",
    fontLigatures: true,
    minimap: { enabled: editorSettings?.minimap ?? true },
    scrollBeyondLastLine: false,
    lineNumbers: (editorSettings?.lineNumbers ?? "on") as "on" | "off",
    renderLineHighlight: (editorSettings?.renderLineHighlight ?? "line") as "none" | "gutter" | "line" | "all",
    tabSize: editorSettings?.tabSize ?? 4,
    insertSpaces: true,
    wordWrap: (editorSettings?.wordWrap ?? "off") as "on" | "off",
    automaticLayout: true,
    padding: { top: 8 },
    cursorBlinking: (editorSettings?.cursorBlinking ?? "smooth") as "smooth" | "blink" | "solid",
    cursorSmoothCaretAnimation: "on" as const,
    bracketPairColorization: { enabled: true },
    formatOnPaste: editorSettings?.formatOnPaste ?? true,
    quickSuggestions: editorSettings?.autoComplete ?? true,
    suggest: { showKeywords: true, showSnippets: true },
    parameterHints: { enabled: editorSettings?.autoComplete ?? true },
    codeLens: true,
  };


  const getMonacoLanguage = (filename: string) => {
    const ext = filename.split(".").pop() || "";
    return extToMonacoLang[ext] || "plaintext";
  };

  const handlePrimaryMount: OnMount = (editor) => {
    primaryEditorRef.current = editor;
    editorRefCallback?.(editor);
    editor.onDidChangeCursorPosition((e) => {
      setCursorLine(e.position.lineNumber);
      setCursorCol(e.position.column);
    });
  };

  // ─── Render file tree with context menus ──────────────────────────────────
  const renderTree = (items: FileItem[], depth = 0): React.ReactNode =>
    items.map((item) => (
      <div key={item.name + depth}>
        {item.type === "folder" ? (
          <ContextMenu>
            <ContextMenuTrigger>
              <button
                onClick={() => toggleFolder(item.name)}
                className={`flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs hover:bg-muted/50 transition-colors rounded-sm text-muted-foreground`}
                style={{ paddingLeft: `${depth * 12 + 8}px` }}
              >
                {expandedFolders.includes(item.name) ? (
                  <><ChevronDown className="h-3 w-3 shrink-0" /><FolderOpen className="h-3.5 w-3.5 text-accent shrink-0" /></>
                ) : (
                  <><ChevronRight className="h-3 w-3 shrink-0" /><Folder className="h-3.5 w-3.5 text-accent shrink-0" /></>
                )}
                {renamingItem === item.name ? (
                  <input
                    className="bg-studio-bg border border-primary rounded px-1 text-xs text-foreground outline-none flex-1"
                    value={renameValue}
                    onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => renameItem(item.name, renameValue)}
                    onKeyDown={e => {
                      if (e.key === "Enter") renameItem(item.name, renameValue);
                      if (e.key === "Escape") setRenamingItem(null);
                    }}
                    autoFocus
                    onClick={e => e.stopPropagation()}
                  />
                ) : (
                  <span className="truncate">{item.name}</span>
                )}
              </button>
            </ContextMenuTrigger>
            <ContextMenuContent className="text-xs w-48">
              <ContextMenuItem onClick={() => { setNewItemParent(item.name); setNewItemType("file"); setNewItemName(""); setExpandedFolders(p => p.includes(item.name) ? p : [...p, item.name]); }}>
                <Plus className="h-3.5 w-3.5 mr-2" /> New File
              </ContextMenuItem>
              <ContextMenuItem onClick={() => { setNewItemParent(item.name); setNewItemType("folder"); setNewItemName(""); }}>
                <FolderPlus className="h-3.5 w-3.5 mr-2" /> New Folder
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => { setRenamingItem(item.name); setRenameValue(item.name); }}>
                Rename
              </ContextMenuItem>
              <ContextMenuItem className="text-destructive focus:text-destructive" onClick={() => deleteFolder(item.name)}>
                Delete Folder
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => { navigator.clipboard.writeText(item.name); toast.success("Path copied"); }}>
                Copy Path
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ) : (
          <ContextMenu>
            <ContextMenuTrigger>
              <button
                onClick={() => openFile(item.name)}
                className={`flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs hover:bg-muted/50 transition-colors rounded-sm ${
                  activeFile === item.name ? "bg-primary/10 text-primary" : "text-muted-foreground"
                }`}
                style={{ paddingLeft: `${depth * 12 + 8 + 14}px` }}
              >
                <FileIcon language={item.language} />
                {renamingItem === item.name ? (
                  <input
                    className="bg-studio-bg border border-primary rounded px-1 text-xs text-foreground outline-none flex-1"
                    value={renameValue}
                    onChange={e => setRenameValue(e.target.value)}
                    onBlur={() => renameItem(item.name, renameValue)}
                    onKeyDown={e => {
                      if (e.key === "Enter") renameItem(item.name, renameValue);
                      if (e.key === "Escape") setRenamingItem(null);
                    }}
                    autoFocus
                    onClick={e => e.stopPropagation()}
                  />
                ) : (
                  <span className="truncate">{item.name}</span>
                )}
              </button>
            </ContextMenuTrigger>
            <ContextMenuContent className="text-xs w-48">
              <ContextMenuItem onClick={() => openFile(item.name)}>Open</ContextMenuItem>
              <ContextMenuItem onClick={() => { setSplitMode(true); setSplitFile(item.name); }}>Open to the Side</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => { setRenamingItem(item.name); setRenameValue(item.name); }}>
                Rename
              </ContextMenuItem>
              <ContextMenuItem className="text-destructive focus:text-destructive" onClick={() => deleteFile(item.name)}>
                Delete
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => { navigator.clipboard.writeText(item.name); toast.success("Path copied"); }}>
                Copy Path
              </ContextMenuItem>
              <ContextMenuItem onClick={() => { navigator.clipboard.writeText(fileContents[item.name] || ""); toast.success("Content copied"); }}>
                Copy Content
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        )}

        {/* Inline new item input */}
        {newItemParent === item.name && item.type === "folder" && (
          <div style={{ paddingLeft: `${(depth + 1) * 12 + 8}px` }} className="pr-2 py-0.5">
            <input
              className="w-full bg-studio-bg border border-primary rounded px-2 py-0.5 text-xs text-foreground outline-none"
              placeholder={newItemType === "file" ? "filename.py" : "folder name"}
              value={newItemName}
              onChange={e => setNewItemName(e.target.value)}
              onBlur={() => {
                if (newItemName.trim()) {
                  if (newItemType === "file") createNewFile(item.name, newItemName);
                  else createNewFolder(item.name, newItemName);
                } else {
                  setNewItemParent(null);
                }
              }}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  if (newItemType === "file") createNewFile(item.name, newItemName);
                  else createNewFolder(item.name, newItemName);
                }
                if (e.key === "Escape") { setNewItemParent(null); setNewItemName(""); }
              }}
              autoFocus
            />
          </div>
        )}

        {item.type === "folder" && expandedFolders.includes(item.name) && item.children && (
          renderTree(item.children, depth + 1)
        )}
      </div>
    ));

  // ─── Monaco editor pane ────────────────────────────────────────────────────
  const renderEditorPane = (file: string, isPrimary: boolean) => {
    const paneCode = fileContents[file] || "";
    const monacoLang = getMonacoLanguage(file);

    return (
      <div className="h-full flex flex-col bg-studio-panel">
        {/* Tabs */}
        <div className="flex items-center border-b border-studio-border bg-studio-tab-inactive shrink-0">
          <div className="flex-1 flex overflow-x-auto">
            {openTabs.map((tab) => (
              <button
                key={tab}
                onClick={() => isPrimary ? setActiveFile(tab) : setSplitFile(tab)}
                className={`group flex items-center gap-2 px-3 py-1.5 text-xs border-r border-studio-border whitespace-nowrap transition-colors ${
                  (isPrimary ? activeFile : splitFile) === tab
                    ? "bg-studio-tab-active text-foreground border-t-2 border-t-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileIcon language={languageMap[tab]} />
                {tab}
                {isModified(tab) && <span className="w-2 h-2 rounded-full bg-primary/60" />}
                <X
                  className="h-3 w-3 opacity-0 group-hover:opacity-50 hover:!opacity-100 hover:text-destructive transition-opacity"
                  onClick={(e) => closeTab(tab, e)}
                />
              </button>
            ))}
          </div>
          {isPrimary && (
            <div className="flex items-center gap-1 px-2 shrink-0">
              {savedFlash && <span className="text-[10px] text-primary animate-fade-in">Saved ✓</span>}
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={saveFile} title="Save (⌘S)">
                <Save className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => { setSplitMode(p => !p); if (!splitFile) setSplitFile(openTabs.find(t => t !== activeFile) || activeFile); }}
                title="Split Editor"
              >
                <Columns2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="sm"
                className="h-7 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs px-3"
                onClick={runCode}
                disabled={isRunning}
              >
                {isRunning ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                {isRunning ? "Running..." : "RUN"}
              </Button>
            </div>
          )}
        </div>

        {/* Breadcrumb */}
        <div className="flex items-center gap-1.5 px-4 py-1 text-[11px] text-muted-foreground border-b border-studio-border bg-studio-panel shrink-0">
          <span>my-project</span>
          <ChevronRight className="h-3 w-3" />
          <span>src</span>
          <ChevronRight className="h-3 w-3" />
          <span className="text-foreground">{file}</span>
        </div>

        {/* Monaco Editor */}
        <div className="flex-1 overflow-hidden">
          {file ? (
            <Editor
              height="100%"
              language={monacoLang}
              value={paneCode}
              theme={monacoTheme}
              options={monacoOptions}
              onChange={(value) => {
                if (isPrimary) {
                  setFileContents(prev => ({ ...prev, [activeFile]: value ?? "" }));
                } else {
                  if (splitFile) setFileContents(prev => ({ ...prev, [splitFile]: value ?? "" }));
                }
              }}
              onMount={isPrimary ? handlePrimaryMount : (editor) => { splitEditorRef.current = editor; }}
              loading={
                <div className="h-full flex items-center justify-center text-muted-foreground text-sm bg-studio-panel">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />Loading editor...
                </div>
              }
            />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">No file open</div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <ResizablePanelGroup direction="horizontal" className="flex-1">
        {/* File Explorer / Search sidebar */}
        <ResizablePanel defaultSize={18} minSize={12} maxSize={30}>
          <div className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">

            {showSearch ? (
              // ── Codebase-Wide Search Panel ──────────────────────────────
              <>
                <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0 flex items-center justify-between">
                  Search
                  <div className="flex gap-1">
                    <button
                      className={`h-5 w-5 flex items-center justify-center rounded text-[10px] font-bold ${searchReplaceMode ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                      onClick={() => setSearchReplaceMode(p => !p)}
                      title="Toggle Replace"
                    >
                      ↕
                    </button>
                    <button className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted" onClick={runSearch} title="Refresh">
                      <RefreshCw className="h-3 w-3 text-muted-foreground" />
                    </button>
                  </div>
                </div>
                <div className="p-2 space-y-1 shrink-0">
                  {/* Search input */}
                  <div className="relative">
                    <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
                    <Input
                      placeholder="Search..."
                      className="h-7 text-xs pl-7 pr-16 bg-studio-bg border-studio-border"
                      value={searchQuery}
                      onChange={e => { setSearchQuery(e.target.value); }}
                      onKeyDown={e => { if (e.key === "Enter") runSearch(); }}
                      autoFocus
                    />
                    <div className="absolute right-1 top-1/2 -translate-y-1/2 flex gap-0.5">
                      <button
                        className={`h-5 w-5 flex items-center justify-center rounded text-[9px] font-bold ${matchCase ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                        onClick={() => setMatchCase(p => !p)}
                        title="Match Case"
                      >
                        <CaseSensitive className="h-3 w-3" />
                      </button>
                      <button
                        className={`h-5 w-5 flex items-center justify-center rounded text-[9px] font-bold ${matchWholeWord ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                        onClick={() => setMatchWholeWord(p => !p)}
                        title="Match Whole Word"
                      >
                        <WholeWord className="h-3 w-3" />
                      </button>
                      <button
                        className={`h-5 w-5 flex items-center justify-center rounded text-[9px] font-bold ${useRegex ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                        onClick={() => setUseRegex(p => !p)}
                        title="Use Regex"
                      >
                        <Regex className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  {/* Replace input */}
                  {searchReplaceMode && (
                    <div className="flex gap-1">
                      <Input
                        placeholder="Replace..."
                        className="h-7 text-xs flex-1 bg-studio-bg border-studio-border"
                        value={searchReplace}
                        onChange={e => setSearchReplace(e.target.value)}
                      />
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs shrink-0" onClick={handleReplaceAll}>
                        Replace All
                      </Button>
                    </div>
                  )}
                  {/* Result count */}
                  {searchResults && (
                    <div className="text-[10px] text-muted-foreground">
                      {searchResults.matches.length} result{searchResults.matches.length !== 1 ? "s" : ""} in {searchResults.fileCount} file{searchResults.fileCount !== 1 ? "s" : ""}
                    </div>
                  )}
                </div>

                <ScrollArea className="flex-1 px-1">
                  {searchQuery && !searchResults && (
                    <div className="p-4 text-xs text-muted-foreground text-center">Press Enter to search</div>
                  )}
                  {searchResults && searchResults.matches.length === 0 && (
                    <div className="p-4 text-xs text-muted-foreground text-center">No results for "{searchQuery}"</div>
                  )}
                  {Object.entries(groupedResults).map(([fileName, matches]) => (
                    <div key={fileName}>
                      <button
                        className="flex items-center gap-1.5 w-full text-left py-1 px-2 hover:bg-muted/50 rounded-sm"
                        onClick={() => setCollapsedSearchFiles(prev => {
                          const s = new Set(prev);
                          if (s.has(fileName)) s.delete(fileName); else s.add(fileName);
                          return s;
                        })}
                      >
                        {collapsedSearchFiles.has(fileName)
                          ? <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
                          : <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                        }
                        <FileIcon language={languageMap[fileName]} />
                        <span className="text-xs text-foreground truncate flex-1">{fileName}</span>
                        <Badge variant="secondary" className="text-[9px] h-4 px-1 ml-auto shrink-0">{matches.length}</Badge>
                      </button>
                      {!collapsedSearchFiles.has(fileName) && matches.map((match, idx) => (
                        <button
                          key={idx}
                          className="w-full text-left py-0.5 pl-8 pr-2 hover:bg-muted/30 rounded-sm"
                          onClick={() => jumpToMatch(match)}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-muted-foreground font-mono w-6 shrink-0 text-right">{match.lineNumber}</span>
                            <span className="text-[10px] text-muted-foreground font-mono truncate">
                              {match.lineContent.substring(0, match.matchStart)}
                              <mark className="bg-primary/30 text-foreground rounded-sm">{match.lineContent.substring(match.matchStart, match.matchEnd)}</mark>
                              {match.lineContent.substring(match.matchEnd)}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  ))}
                  {!searchQuery && (
                    <div className="p-4 text-xs text-muted-foreground text-center">
                      Search across all files in the project. Supports regex, case-sensitive, and whole word matching.
                    </div>
                  )}
                </ScrollArea>
              </>
            ) : (
              // ── Explorer Panel ─────────────────────────────────────────
              <>
                <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0 flex items-center justify-between">
                  Explorer
                  <div className="flex gap-0.5">
                    <button
                      className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                      onClick={() => { setNewItemParent(null); setNewItemType("file"); setNewItemName("__root__"); }}
                      title="New File"
                    >
                      <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                    <button
                      className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded"
                      onClick={() => { setNewItemParent(null); setNewItemType("folder"); setNewItemName("__root__folder__"); }}
                      title="New Folder"
                    >
                      <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  </div>
                </div>

                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider">
                  Open Editors
                </div>
                <div className="px-1 mb-2">
                  {openTabs.map(tab => (
                    <button
                      key={tab}
                      onClick={() => setActiveFile(tab)}
                      className={`flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs rounded-sm ${activeFile === tab ? "text-primary" : "text-muted-foreground"}`}
                    >
                      <FileIcon language={languageMap[tab]} />
                      <span className="truncate">{tab}</span>
                      {isModified(tab) && <span className="w-1.5 h-1.5 rounded-full bg-primary/60 ml-auto" />}
                    </button>
                  ))}
                </div>

                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider border-t border-studio-border flex items-center justify-between">
                  <span>my-project</span>
                </div>
                <ScrollArea className="flex-1 px-1">
                  {/* Root-level new item */}
                  {newItemName === "__root__" && (
                    <div className="px-2 py-0.5">
                      <input
                        className="w-full bg-studio-bg border border-primary rounded px-2 py-0.5 text-xs text-foreground outline-none"
                        placeholder="filename.py"
                        value={newItemName === "__root__" ? "" : newItemName}
                        onChange={e => setNewItemName(e.target.value)}
                        onBlur={() => { if (newItemName && newItemName !== "__root__") createNewFile(null, newItemName); else setNewItemParent(null); setNewItemName(""); }}
                        onKeyDown={e => {
                          if (e.key === "Enter") createNewFile(null, (e.target as HTMLInputElement).value);
                          if (e.key === "Escape") { setNewItemParent(null); setNewItemName(""); }
                        }}
                        autoFocus
                      />
                    </div>
                  )}
                  {newItemName === "__root__folder__" && (
                    <div className="px-2 py-0.5">
                      <input
                        className="w-full bg-studio-bg border border-primary rounded px-2 py-0.5 text-xs text-foreground outline-none"
                        placeholder="folder name"
                        onBlur={() => { setNewItemParent(null); setNewItemName(""); }}
                        onKeyDown={e => {
                          if (e.key === "Enter") createNewFolder(null, (e.target as HTMLInputElement).value);
                          if (e.key === "Escape") { setNewItemParent(null); setNewItemName(""); }
                        }}
                        autoFocus
                      />
                    </div>
                  )}
                  {renderTree(fileTree)}
                </ScrollArea>
                <div className="border-t border-studio-border">
                  <button className="flex items-center gap-1.5 w-full px-3 py-2 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider">
                    <ChevronUp className="h-3 w-3" /> Outline
                  </button>
                </div>
              </>
            )}
          </div>
        </ResizablePanel>

        <ResizableHandle />

        {/* Editor + Terminal (+ optional Copilot panel) */}
        <ResizablePanel defaultSize={82}>
          {showCopilot ? (
            <ResizablePanelGroup direction="horizontal" className="h-full">
              <ResizablePanel defaultSize={65} minSize={40}>
                <ResizablePanelGroup direction="vertical">
                  <ResizablePanel defaultSize={terminalOpen ? 65 : 100}>
                    {splitMode && splitFile ? (
                      <ResizablePanelGroup direction="horizontal">
                        <ResizablePanel defaultSize={50}>{renderEditorPane(activeFile, true)}</ResizablePanel>
                        <ResizableHandle />
                        <ResizablePanel defaultSize={50}>{renderEditorPane(splitFile, false)}</ResizablePanel>
                      </ResizablePanelGroup>
                    ) : renderEditorPane(activeFile, true)}
                  </ResizablePanel>
                  {terminalOpen && (
                    <>
                      <ResizableHandle withHandle />
                      <ResizablePanel defaultSize={35} minSize={10}>
                        <div className="h-full bg-studio-terminal flex flex-col border-t border-studio-border">
                          <div className="flex items-center justify-between border-b border-studio-border shrink-0">
                            <div className="flex">
                              {termTabs.map((tab) => (
                                <button key={tab} onClick={() => setActiveTermTab(tab)} className={`px-3 py-1.5 text-[11px] border-b-2 transition-colors ${activeTermTab === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{tab}</button>
                              ))}
                            </div>
                            <Button variant="ghost" size="icon" className="h-6 w-6 mr-1" onClick={() => setTerminalOpen(false)}><X className="h-3 w-3" /></Button>
                          </div>
                          {activeTermTab === "Packages" ? (
                            <PackagesPanel pyodideStatus={pyodideStatus} installPackages={installPackages} packageInput={packageInput} setPackageInput={setPackageInput} installingPackage={installingPackage} setInstallingPackage={setInstallingPackage} installedPackages={installedPackages} setInstalledPackages={setInstalledPackages} />
                          ) : (
                            <ScrollArea className="flex-1 p-3">
                              <pre className="font-mono text-xs leading-5 text-muted-foreground whitespace-pre-wrap">
                                {getTerminalContent().split("\n").map((line, i) => <div key={i} className={termColorize(line)}>{line}</div>)}
                              </pre>
                            </ScrollArea>
                          )}
                          {activeTermTab === "Terminal" && (
                            <div className="flex items-center border-t border-studio-border px-3 py-1.5 gap-2 shrink-0">
                              <span className={`text-xs font-mono ${replMode ? "text-green-400" : "text-primary"}`}>
                                {replMode ? (replContinuation ? "..." : ">>>") : "$"}
                              </span>
                              <input
                                ref={termInputRef}
                                value={terminalInput}
                                onChange={e => setTerminalInput(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === "Enter") {
                                    if (replMode) runReplLine(terminalInput);
                                    else handleTerminalCommand(terminalInput);
                                  } else if (e.key === "ArrowUp" && replMode) {
                                    e.preventDefault();
                                    const idx = Math.min(replHistoryIndex + 1, replHistory.length - 1);
                                    setReplHistoryIndex(idx);
                                    setTerminalInput(replHistory[idx] ?? "");
                                  } else if (e.key === "ArrowDown" && replMode) {
                                    e.preventDefault();
                                    const idx = Math.max(replHistoryIndex - 1, -1);
                                    setReplHistoryIndex(idx);
                                    setTerminalInput(idx === -1 ? "" : replHistory[idx] ?? "");
                                  } else if (e.key === "d" && e.ctrlKey && replMode) {
                                    setReplMode(false);
                                    setReplContinuation(false);
                                    setReplPendingBlock([]);
                                    setTerminalLines(prev => [...prev.slice(0, -1), "$ _"]);
                                  }
                                }}
                                className="flex-1 bg-transparent text-xs font-mono text-foreground outline-none placeholder:text-muted-foreground/40"
                                placeholder={replMode ? "" : "Type a command..."}
                                spellCheck={false}
                              />
                            </div>
                          )}

                        </div>
                      </ResizablePanel>
                    </>
                  )}
                </ResizablePanelGroup>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize={35} minSize={24} maxSize={50}>
                <CopilotPanel
                  editorRef={primaryEditorRef}
                  activeFile={activeFile}
                  fileContent={fileContents[activeFile]}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
          <ResizablePanelGroup direction="vertical">
            <ResizablePanel defaultSize={terminalOpen ? 65 : 100}>
              {splitMode && splitFile ? (
                <ResizablePanelGroup direction="horizontal">
                  <ResizablePanel defaultSize={50}>
                    {renderEditorPane(activeFile, true)}
                  </ResizablePanel>
                  <ResizableHandle />
                  <ResizablePanel defaultSize={50}>
                    {renderEditorPane(splitFile, false)}
                  </ResizablePanel>
                </ResizablePanelGroup>
              ) : (
                renderEditorPane(activeFile, true)
              )}
            </ResizablePanel>

            {terminalOpen && (
              <>
                <ResizableHandle withHandle />
                <ResizablePanel defaultSize={35} minSize={10}>
                  <div className="h-full bg-studio-terminal flex flex-col border-t border-studio-border">
                    <div className="flex items-center justify-between border-b border-studio-border shrink-0">
                      <div className="flex">
                        {termTabs.map((tab) => (
                          <button
                            key={tab}
                            onClick={() => setActiveTermTab(tab)}
                            className={`px-3 py-1.5 text-[11px] border-b-2 transition-colors ${
                              activeTermTab === tab
                                ? "border-primary text-foreground"
                                : "border-transparent text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {tab}
                          </button>
                        ))}
                      </div>
                      <Button variant="ghost" size="icon" className="h-6 w-6 mr-1" onClick={() => setTerminalOpen(false)}>
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                    {activeTermTab === "Packages" ? (
                      <PackagesPanel pyodideStatus={pyodideStatus} installPackages={installPackages} packageInput={packageInput} setPackageInput={setPackageInput} installingPackage={installingPackage} setInstallingPackage={setInstallingPackage} installedPackages={installedPackages} setInstalledPackages={setInstalledPackages} />
                    ) : (
                      <ScrollArea className="flex-1 p-3">
                        <pre className="font-mono text-xs leading-5 text-muted-foreground whitespace-pre-wrap">
                          {getTerminalContent().split("\n").map((line, i) => (
                            <div key={i} className={termColorize(line)}>{line}</div>
                          ))}
                        </pre>
                      </ScrollArea>
                    )}
                    {activeTermTab === "Terminal" && (
                      <div className="flex items-center border-t border-studio-border px-3 py-1.5 gap-2 shrink-0">
                        <span className={`text-xs font-mono ${replMode ? "text-green-400" : "text-primary"}`}>
                          {replMode ? (replContinuation ? "..." : ">>>") : "$"}
                        </span>
                        <input
                          ref={termInputRef}
                          value={terminalInput}
                          onChange={e => setTerminalInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") {
                              if (replMode) runReplLine(terminalInput);
                              else handleTerminalCommand(terminalInput);
                            } else if (e.key === "ArrowUp" && replMode) {
                              e.preventDefault();
                              const idx = Math.min(replHistoryIndex + 1, replHistory.length - 1);
                              setReplHistoryIndex(idx);
                              setTerminalInput(replHistory[idx] ?? "");
                            } else if (e.key === "ArrowDown" && replMode) {
                              e.preventDefault();
                              const idx = Math.max(replHistoryIndex - 1, -1);
                              setReplHistoryIndex(idx);
                              setTerminalInput(idx === -1 ? "" : replHistory[idx] ?? "");
                            } else if (e.key === "d" && e.ctrlKey && replMode) {
                              setReplMode(false);
                              setReplContinuation(false);
                              setReplPendingBlock([]);
                              setTerminalLines(prev => [...prev.slice(0, -1), "$ _"]);
                            }
                          }}
                          className="flex-1 bg-transparent text-xs font-mono text-foreground outline-none placeholder:text-muted-foreground/40"
                          placeholder={replMode ? "" : "Type a command..."}
                          spellCheck={false}
                        />
                      </div>
                    )}

                  </div>
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
          )}
        </ResizablePanel>
      </ResizablePanelGroup>
    </>
  );
}

// Export helper for parent to set wordWrap / minimap etc. from command palette
export type { CodeEditorExports };
