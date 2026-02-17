import { useState, useRef, useCallback, useEffect } from "react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ChevronRight, ChevronDown, Folder, FolderOpen,
  Play, Save, X, Loader2, Columns2, FileCode, FileJson, FileText,
  FileSpreadsheet, FileType
} from "lucide-react";
import { SyntaxHighlighter } from "./editor/SyntaxHighlighter";
import { Minimap } from "./editor/Minimap";
import { CommandPalette, type Command } from "./editor/CommandPalette";
import { toast } from "sonner";

interface FileItem {
  name: string;
  type: "file" | "folder";
  children?: FileItem[];
  language?: string;
}

const fileTree: FileItem[] = [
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

// File icon component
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

const fileLanguageMap: Record<string, string> = {};
function flatFiles(items: FileItem[]) {
  for (const item of items) {
    if (item.type === "file") fileLanguageMap[item.name] = item.language || "text";
    if (item.children) flatFiles(item.children);
  }
}
flatFiles(fileTree);

interface CodeEditorExports {
  line: number;
  col: number;
  language: string;
}

export function CodeEditorView({
  showSearch = false,
  onCursorChange,
  generatedCode,
}: {
  showSearch?: boolean;
  onCursorChange?: (info: CodeEditorExports) => void;
  generatedCode?: string | null;
}) {
  const [expandedFolders, setExpandedFolders] = useState<string[]>(["src", "data"]);
  const [activeFile, setActiveFile] = useState("train_model.py");
  const [openTabs, setOpenTabs] = useState(["train_model.py", "layers.py", "config.json"]);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [activeTermTab, setActiveTermTab] = useState("Terminal");
  const [fileContents, setFileContents] = useState<Record<string, string>>(defaultFileContents);
  const [originalContents] = useState<Record<string, string>>(defaultFileContents);
  const [cursorLine, setCursorLine] = useState(1);
  const [cursorCol, setCursorCol] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [terminalLines, setTerminalLines] = useState<string[]>(["$ _"]);
  const [terminalInput, setTerminalInput] = useState("");
  const [cmdPaletteOpen, setCmdPaletteOpen] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [scrollState, setScrollState] = useState({ top: 0, viewH: 0, totalH: 0 });
  const [savedFlash, setSavedFlash] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const runIntervalRef = useRef<number | null>(null);

  // Handle generated code from Model Builder
  useEffect(() => {
    if (generatedCode) {
      const filename = "generated_model.py";
      setFileContents(prev => ({ ...prev, [filename]: generatedCode }));
      if (!openTabs.includes(filename)) setOpenTabs(prev => [...prev, filename]);
      setActiveFile(filename);
    }
  }, [generatedCode]);

  const code = fileContents[activeFile] || "// No content";
  const _lines = code.split("\n");
  const currentLang = extToLang[activeFile.split(".").pop() || ""] || "Plain Text";
  const isModified = (name: string) => fileContents[name] !== originalContents[name];

  useEffect(() => {
    onCursorChange?.({ line: cursorLine, col: cursorCol, language: currentLang });
  }, [cursorLine, cursorCol, currentLang, onCursorChange]);

  const updateCursorPos = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    const pos = ta.selectionStart;
    const textBefore = ta.value.substring(0, pos);
    const ln = textBefore.split("\n").length;
    const lastNewline = textBefore.lastIndexOf("\n");
    setCursorLine(ln);
    setCursorCol(pos - lastNewline);
  }, []);

  const toggleFolder = (name: string) => {
    setExpandedFolders(prev =>
      prev.includes(name) ? prev.filter(f => f !== name) : [...prev, name]
    );
  };

  const openFile = (name: string) => {
    setActiveFile(name);
    if (!openTabs.includes(name)) setOpenTabs(prev => [...prev, name]);
  };

  const closeTab = (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newTabs = openTabs.filter(t => t !== name);
    setOpenTabs(newTabs);
    if (activeFile === name) setActiveFile(newTabs[newTabs.length - 1] || "");
  };

  const handleCodeChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setFileContents(prev => ({ ...prev, [activeFile]: e.target.value }));
  };

  // Sync scroll between textarea and syntax overlay
  const handleEditorScroll = useCallback(() => {
    const el = editorScrollRef.current;
    if (!el) return;
    setScrollState({ top: el.scrollTop, viewH: el.clientHeight, totalH: el.scrollHeight });
  }, []);

  const handleMinimapJump = useCallback((fraction: number) => {
    const el = editorScrollRef.current;
    if (!el) return;
    el.scrollTop = fraction * el.scrollHeight - el.clientHeight / 2;
  }, []);

  // Save
  const saveFile = useCallback(() => {
    setSavedFlash(true);
    toast.success(`Saved ${activeFile}`);
    setTimeout(() => setSavedFlash(false), 1500);
  }, [activeFile]);

  // RUN simulation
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

  // Terminal input
  const handleTerminalCommand = useCallback((cmd: string) => {
    const c = cmd.trim();
    if (!c) return;
    if (c === "clear") {
      setTerminalLines(["$ _"]);
    } else if (c.startsWith("python ")) {
      runCode();
    } else if (c === "ls") {
      const names = Object.keys(defaultFileContents);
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

  // Command palette commands
  const commands: Command[] = [
    { id: "save", label: "Save File", icon: Save, shortcut: "⌘S", action: saveFile },
    { id: "run", label: "Run Code", icon: Play, shortcut: "⌘R", action: runCode },
    { id: "toggleTerm", label: "Toggle Terminal", icon: FileText, shortcut: "⌘J", action: () => setTerminalOpen(p => !p) },
    { id: "split", label: "Split Editor Right", icon: Columns2, action: () => { setSplitMode(p => !p); if (!splitFile) setSplitFile(openTabs.find(t => t !== activeFile) || activeFile); } },
  ];

  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setCmdPaletteOpen(true); }
      if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); saveFile(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "j") { e.preventDefault(); setTerminalOpen(p => !p); }
      if ((e.metaKey || e.ctrlKey) && e.key === "r") { e.preventDefault(); runCode(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [saveFile, runCode]);

  // Search
  const flattenFiles = (items: FileItem[]): { name: string; language?: string }[] => {
    const result: { name: string; language?: string }[] = [];
    for (const item of items) {
      if (item.type === "file") result.push({ name: item.name, language: item.language });
      if (item.children) result.push(...flattenFiles(item.children));
    }
    return result;
  };
  const allFiles = flattenFiles(fileTree);
  const filteredFiles = searchQuery.trim()
    ? allFiles.filter(f => f.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : [];

  const renderTree = (items: FileItem[], depth = 0) =>
    items.map((item) => (
      <div key={item.name}>
        <button
          onClick={() => item.type === "folder" ? toggleFolder(item.name) : openFile(item.name)}
          className={`flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs hover:bg-muted/50 transition-colors rounded-sm ${
            activeFile === item.name ? "bg-primary/10 text-primary" : "text-muted-foreground"
          }`}
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
        >
          {item.type === "folder" ? (
            <>
              {expandedFolders.includes(item.name) ? (
                <><ChevronDown className="h-3 w-3 shrink-0" /><FolderOpen className="h-3.5 w-3.5 text-accent shrink-0" /></>
              ) : (
                <><ChevronRight className="h-3 w-3 shrink-0" /><Folder className="h-3.5 w-3.5 text-accent shrink-0" /></>
              )}
            </>
          ) : (
            <span className="ml-3"><FileIcon language={item.language} /></span>
          )}
          <span className="truncate">{item.name}</span>
        </button>
        {item.type === "folder" && expandedFolders.includes(item.name) && item.children && (
          renderTree(item.children, depth + 1)
        )}
      </div>
    ));

  const termTabs = ["Terminal", "Output", "Debug Console", "Problems", "GitLens"];

  const getTerminalContent = () => {
    if (activeTermTab === "Terminal") return terminalLines.join("\n");
    return staticTerminalContent[activeTermTab] || "";
  };

  const termColorize = (line: string) => {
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

  // Render a single editor pane
  const renderEditorPane = (file: string, isPrimary: boolean) => {
    const paneCode = fileContents[file] || "// No content";
    const paneLines = paneCode.split("\n");
    const paneLang = extToLang[file.split(".").pop() || ""] || "Plain Text";

    return (
      <div className="h-full flex flex-col bg-studio-panel">
        {/* Tabs */}
        <div className="flex items-center border-b border-studio-border bg-studio-tab-inactive shrink-0">
          <div className="flex-1 flex overflow-x-auto">
            {(isPrimary ? openTabs : openTabs).map((tab) => (
              <button
                key={tab}
                onClick={() => isPrimary ? setActiveFile(tab) : setSplitFile(tab)}
                className={`group flex items-center gap-2 px-3 py-1.5 text-xs border-r border-studio-border whitespace-nowrap transition-colors ${
                  (isPrimary ? activeFile : splitFile) === tab
                    ? "bg-studio-tab-active text-foreground border-t-2 border-t-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileIcon language={fileLanguageMap[tab]} />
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
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { setSplitMode(p => !p); if (!splitFile) setSplitFile(openTabs.find(t => t !== activeFile) || activeFile); }} title="Split Editor">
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

        {/* Code area with syntax highlighting overlay + minimap */}
        <div className="flex-1 flex overflow-hidden">
          {file ? (
            <>
              <div
                ref={isPrimary ? editorScrollRef : undefined}
                className="flex-1 flex overflow-auto relative"
                onScroll={isPrimary ? handleEditorScroll : undefined}
              >
                {/* Line numbers */}
                <div className="shrink-0 bg-studio-panel select-none py-2 sticky left-0 z-10">
                  {paneLines.map((_, i) => (
                    <div
                      key={i}
                      className={`px-3 text-right text-xs leading-6 font-mono ${
                        isPrimary && i + 1 === cursorLine ? "text-foreground" : "text-studio-line-number"
                      }`}
                      style={{ minWidth: "3rem" }}
                    >
                      {i + 1}
                    </div>
                  ))}
                </div>
                {/* Syntax highlight underlay + textarea overlay */}
                <div className="relative flex-1 min-w-0">
                  {/* Syntax highlighted code (behind) */}
                  <div className="absolute inset-0 p-2 pointer-events-none overflow-hidden">
                    <SyntaxHighlighter code={paneCode} language={paneLang} />
                  </div>
                  {/* Transparent textarea (on top for editing) */}
                  <textarea
                    ref={isPrimary ? textareaRef : undefined}
                    value={paneCode}
                    onChange={isPrimary ? handleCodeChange : () => {}}
                    onKeyUp={isPrimary ? updateCursorPos : undefined}
                    onClick={isPrimary ? updateCursorPos : undefined}
                    onSelect={isPrimary ? updateCursorPos : undefined}
                    className="absolute inset-0 w-full h-full bg-transparent text-transparent caret-foreground resize-none outline-none p-2 font-mono text-sm leading-6 whitespace-pre z-10"
                    spellCheck={false}
                    style={{ tabSize: 4, caretColor: "hsl(var(--foreground))" }}
                  />
                </div>
              </div>
              {/* Minimap */}
              {isPrimary && (
                <Minimap
                  code={paneCode}
                  scrollTop={scrollState.top}
                  viewportHeight={scrollState.viewH}
                  totalHeight={scrollState.totalH}
                  onJump={handleMinimapJump}
                />
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
              No file open
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <ResizablePanelGroup direction="horizontal" className="flex-1">
        {/* File Explorer */}
        <ResizablePanel defaultSize={18} minSize={12} maxSize={30}>
          <div className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">
            <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
              {showSearch ? "Search" : "Explorer"}
            </div>

            {showSearch ? (
              <div className="flex flex-col h-full">
                <div className="p-2">
                  <Input
                    placeholder="Search files..."
                    className="h-7 text-xs bg-studio-bg border-studio-border"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    autoFocus
                  />
                </div>
                <ScrollArea className="flex-1 px-1">
                  {searchQuery.trim() ? (
                    filteredFiles.length > 0 ? (
                      filteredFiles.map(f => (
                        <button
                          key={f.name}
                          onClick={() => openFile(f.name)}
                          className="flex items-center gap-1.5 w-full text-left py-1.5 px-3 text-xs text-muted-foreground hover:bg-muted/50 rounded-sm"
                        >
                          <FileIcon language={f.language} />
                          <span className="truncate">
                            {f.name.split("").map((char, i) => {
                              const qi = f.name.toLowerCase().indexOf(searchQuery.toLowerCase());
                              if (i >= qi && i < qi + searchQuery.length) {
                                return <span key={i} className="text-primary font-bold">{char}</span>;
                              }
                              return char;
                            })}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="p-4 text-xs text-muted-foreground text-center">No results found</div>
                    )
                  ) : (
                    <div className="p-4 text-xs text-muted-foreground text-center">Type to search files...</div>
                  )}
                </ScrollArea>
              </div>
            ) : (
              <>
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider">
                  Open Editors
                </div>
                <div className="px-1 mb-2">
                  {openTabs.map(tab => (
                    <button
                      key={tab}
                      onClick={() => setActiveFile(tab)}
                      className={`flex items-center gap-1.5 w-full text-left py-1 px-2 text-xs rounded-sm ${
                        activeFile === tab ? "text-primary" : "text-muted-foreground"
                      }`}
                    >
                      <FileIcon language={fileLanguageMap[tab]} />
                      <span className="truncate">{tab}</span>
                      {isModified(tab) && <span className="w-1.5 h-1.5 rounded-full bg-primary/60 ml-auto" />}
                    </button>
                  ))}
                </div>
                <div className="px-3 py-1.5 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider border-t border-studio-border">
                  my-project
                </div>
                <ScrollArea className="flex-1 px-1">
                  {renderTree(fileTree)}
                </ScrollArea>
                <div className="border-t border-studio-border">
                  <button className="flex items-center gap-1.5 w-full px-3 py-2 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider">
                    <ChevronRight className="h-3 w-3" /> Outline
                  </button>
                </div>
              </>
            )}
          </div>
        </ResizablePanel>

        <ResizableHandle />

        {/* Editor + Terminal */}
        <ResizablePanel defaultSize={82}>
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
                    <ScrollArea className="flex-1 p-3">
                      <pre className="font-mono text-xs leading-5 text-muted-foreground whitespace-pre-wrap">
                        {getTerminalContent().split("\n").map((line, i) => (
                          <div key={i} className={termColorize(line)}>{line}</div>
                        ))}
                      </pre>
                    </ScrollArea>
                    {/* Terminal input */}
                    {activeTermTab === "Terminal" && (
                      <div className="flex items-center border-t border-studio-border px-3 py-1.5 gap-2 shrink-0">
                        <span className="text-primary text-xs font-mono">$</span>
                        <input
                          value={terminalInput}
                          onChange={e => setTerminalInput(e.target.value)}
                          onKeyDown={e => { if (e.key === "Enter") handleTerminalCommand(terminalInput); }}
                          className="flex-1 bg-transparent text-xs font-mono text-foreground outline-none placeholder:text-muted-foreground/40"
                          placeholder="Type a command..."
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
      </ResizablePanelGroup>

      <CommandPalette
        open={cmdPaletteOpen}
        onOpenChange={setCmdPaletteOpen}
        commands={commands}
      />
    </>
  );
}
