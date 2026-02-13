import { useState } from "react";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ChevronRight, ChevronDown, FileText, Folder, FolderOpen,
  Play, Save, X, Search, Terminal, Bug, AlertCircle, GitBranch,
  Clock
} from "lucide-react";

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

const fileContents: Record<string, string> = {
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
};

const terminalOutput = `$ python train_model.py
Using device: cuda
[INFO] Loading MNIST dataset...
[INFO] Dataset loaded: 60,000 training samples
[INFO] Model parameters: 669,706

Epoch [1/10]   Loss: 0.4231   Accuracy: 87.42%
Epoch [2/10]   Loss: 0.1847   Accuracy: 94.51%
Epoch [3/10]   Loss: 0.1329   Accuracy: 96.02%
Epoch [4/10]   Loss: 0.1052   Accuracy: 96.81%
Epoch [5/10]   Loss: 0.0891   Accuracy: 97.23%
Epoch [6/10]   Loss: 0.0756   Accuracy: 97.62%  ▓▓▓▓▓▓▓▓▓▓▓▓░░░░ 60%
█ Training in progress...`;

const langColors: Record<string, string> = {
  python: "text-yellow-400",
  json: "text-yellow-600",
  csv: "text-green-500",
  text: "text-muted-foreground",
  markdown: "text-blue-400",
};

export function CodeEditorView({ showSearch = false }: { showSearch?: boolean }) {
  const [expandedFolders, setExpandedFolders] = useState<string[]>(["src", "data"]);
  const [activeFile, setActiveFile] = useState("train_model.py");
  const [openTabs, setOpenTabs] = useState(["train_model.py", "layers.py", "config.json"]);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [activeTermTab, setActiveTermTab] = useState("Terminal");
  const [activeLine, setActiveLine] = useState(24);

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

  const code = fileContents[activeFile] || "// No content";
  const lines = code.split("\n");

  const colorize = (line: string) => {
    if (activeFile.endsWith(".json")) return "text-foreground";
    if (line.trimStart().startsWith("#")) return "text-muted-foreground";
    if (line.trimStart().startsWith("import") || line.trimStart().startsWith("from")) return "text-accent";
    if (/\b(class|def|return|for|if|else|in|print|super)\b/.test(line)) return "text-primary";
    if (/\b(self|True|False|None)\b/.test(line)) return "text-orange-400";
    if (/"[^"]*"|'[^']*'/.test(line)) return "text-primary/80";
    return "text-foreground";
  };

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
            <FileText className={`h-3.5 w-3.5 shrink-0 ml-3 ${langColors[item.language || "text"]}`} />
          )}
          <span className="truncate">{item.name}</span>
        </button>
        {item.type === "folder" && expandedFolders.includes(item.name) && item.children && (
          renderTree(item.children, depth + 1)
        )}
      </div>
    ));

  const termTabs = ["Terminal", "Output", "Debug Console", "Problems", "GitLens"];

  return (
    <ResizablePanelGroup direction="horizontal" className="flex-1">
      {/* File Explorer */}
      <ResizablePanel defaultSize={20} minSize={15} maxSize={35}>
        <div className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">
          <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
            {showSearch ? "Search" : "Explorer"}
          </div>

          {showSearch ? (
            <div className="p-2">
              <Input placeholder="Search files..." className="h-7 text-xs bg-studio-bg border-studio-border" />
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
                    <FileText className="h-3 w-3 shrink-0" />
                    <span className="truncate">{tab}</span>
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
                <button className="flex items-center gap-1.5 w-full px-3 py-2 text-[10px] font-semibold uppercase text-muted-foreground/60 tracking-wider border-t border-studio-border">
                  <ChevronRight className="h-3 w-3" /> Timeline
                </button>
              </div>
            </>
          )}
        </div>
      </ResizablePanel>

      <ResizableHandle />

      {/* Editor + Terminal */}
      <ResizablePanel defaultSize={80}>
        <ResizablePanelGroup direction="vertical">
          {/* Editor */}
          <ResizablePanel defaultSize={terminalOpen ? 65 : 100}>
            <div className="h-full flex flex-col bg-studio-panel">
              {/* Tabs */}
              <div className="flex items-center border-b border-studio-border bg-studio-tab-inactive">
                <div className="flex-1 flex overflow-x-auto">
                  {openTabs.map((tab) => (
                    <button
                      key={tab}
                      onClick={() => setActiveFile(tab)}
                      className={`flex items-center gap-2 px-4 py-2 text-xs border-r border-studio-border whitespace-nowrap transition-colors ${
                        activeFile === tab
                          ? "bg-studio-tab-active text-foreground border-t-2 border-t-primary"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      <FileText className={`h-3 w-3 ${langColors[activeFile.split(".").pop() || "text"]}`} />
                      {tab}
                      <X
                        className="h-3 w-3 opacity-0 hover:opacity-100 group-hover:opacity-50"
                        onClick={(e) => closeTab(tab, e)}
                      />
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1 px-2">
                  <Button variant="ghost" size="icon" className="h-7 w-7">
                    <Save className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" className="h-7 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs px-3">
                    <Play className="h-3 w-3" /> RUN
                  </Button>
                </div>
              </div>

              {/* Breadcrumb */}
              <div className="flex items-center gap-1.5 px-4 py-1.5 text-[11px] text-muted-foreground border-b border-studio-border bg-studio-panel">
                <span>my-project</span>
                <ChevronRight className="h-3 w-3" />
                <span>src</span>
                <ChevronRight className="h-3 w-3" />
                <span className="text-foreground">{activeFile}</span>
                {activeFile === "train_model.py" && (
                  <>
                    <ChevronRight className="h-3 w-3" />
                    <span className="text-primary">NeuralNet</span>
                    <ChevronRight className="h-3 w-3" />
                    <span>forward</span>
                  </>
                )}
              </div>

              {/* Code */}
              <ScrollArea className="flex-1">
                <div className="font-mono text-sm leading-6 p-0">
                  {lines.map((line, i) => (
                    <div
                      key={i}
                      className={`flex hover:bg-studio-line-highlight/50 ${
                        i === activeLine ? "bg-studio-line-highlight" : ""
                      }`}
                      onClick={() => setActiveLine(i)}
                    >
                      <span className="w-12 text-right pr-4 text-studio-line-number text-xs select-none shrink-0 leading-6">
                        {i + 1}
                      </span>
                      <span className={`flex-1 pr-4 ${colorize(line)}`}>
                        {line || "\u00A0"}
                      </span>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          </ResizablePanel>

          {terminalOpen && (
            <>
              <ResizableHandle withHandle />
              {/* Terminal */}
              <ResizablePanel defaultSize={35} minSize={10}>
                <div className="h-full bg-studio-terminal flex flex-col border-t border-studio-border">
                  <div className="flex items-center justify-between border-b border-studio-border">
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
                      {terminalOutput.split("\n").map((line, i) => (
                        <div key={i} className={
                          line.includes("Accuracy") ? "text-primary" :
                          line.includes("Loss") ? "text-foreground" :
                          line.includes("[INFO]") ? "text-accent" :
                          line.includes("█") ? "text-primary animate-pulse-glow" :
                          ""
                        }>
                          {line}
                        </div>
                      ))}
                    </pre>
                  </ScrollArea>
                </div>
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
