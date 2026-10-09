import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  type SetStateAction,
} from "react";
import dynamic from "next/dynamic";
import { usePythonRuntime } from "@/hooks/use-python-runtime";
import { useTFJS, type DiskHandles } from "@/hooks/use-tfjs";
import { useJSSandbox } from "@/hooks/use-js-sandbox";
import { useGPUAdapter } from "@/hooks/use-gpu-adapter";
import { ResourceMonitor } from "@/components/studio/ResourceMonitor";
import {
  estimateFromCode,
  type ModelEstimate,
} from "@/components/studio/builder/resourceEstimator";
import type { EditorSettings } from "@/components/studio/StudioShell";
import Editor, { type OnMount } from "@monaco-editor/react";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import type {
  DataRegistry,
  DataSource,
  SharedDataset,
  DataHubCell,
} from "@/lib/dataHub/types";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import { readCursorFully } from "@/lib/ml/preprocessing/datasetLoader";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  Play,
  Save,
  X,
  Loader2,
  Columns2,
  FileCode,
  FileJson,
  FileText,
  FileSpreadsheet,
  FileType,
  Plus,
  FolderPlus,
  CaseSensitive,
  WholeWord,
  Regex,
  ChevronUp,
  Search,
  RefreshCw,
  FolderOpen as FolderOpenIcon,
  FileUp,
  Terminal,
  PackageOpen,
  Database,
  Activity,
  Square,
  BarChart3,
  Zap,
  Atom,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { toast } from "sonner";
import { useJobStore } from "@/lib/jobs/jobStore";
import { useTheme } from "@/hooks/use-theme";
import { LogoMark } from "@/components/brand/Logo";
import { CopilotPanel } from "@/components/studio/CopilotPanel";
import {
  publishWorkspace,
  setMonacoInstance,
  getMonacoInstance,
  publishSavedModels,
  publishModelArtifact,
  publishDiskHandles,
  savedModelsWatched,
  takePendingEditorRequests,
} from "@/lib/workspace-store";
import { keepTrainedModel, recordFolderModel } from "@/lib/ml/modelSaving";
import { listSavedModels, readModelArtifact } from "@/lib/ml/modelRegistry";
import { STOP_RUN_EVENT, beginRun, publishRunConsole, reportRunMetrics, type RunDataset, type RunExtras } from "@/lib/studio/runConsole";
import { PROJECT_REQUEST_EVENT, takeProjectRequest } from "@/lib/studio/projectRequests";
import { PROJECT_FOLDER_MISSING_EVENT } from "@/lib/studio/folderWatch";
import { BROWSER_ONLY_EXPLANATION, NO_FOLDER_SUPPORT_EXPLANATION, canSaveToFolder } from "@/lib/studio/folderSupport";
import {
  type SavedSession,
  type RecentProject,
  createProjectId,
  getActiveProjectId,
  setActiveProjectId,
  loadSavedProjects,
  upsertProject,
  setProjectFolderMissing,
  saveRecentProject,
  loadRecentProjects,
  formatTimeAgo,
  ensureProject,
  importProjectManifest,
  saveProject,
} from "@/lib/project-store";
import { confirmLeaveProject } from "@/lib/pipelines/runtime/projectSwitchGuard";
import { putDiskHandle, getDiskHandle, deleteDiskHandle, type PermissionedDirectoryHandle } from "@/lib/idb/diskHandles";
import { logActivity, bumpCounter } from "@/lib/account-store";
import {
  getActiveEditorTheme,
  applyExtensionEffects,
  areMaterialIconsEnabled,
  isFormatterAvailable,
} from "@/lib/extension-engine";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

// Lazy — pulls in isomorphic-git and the rest of the git stack, which
// shouldn't be part of this already-heavy chunk unless the Source Control
// sidebar is actually opened. Mirrors the code-splitting page.tsx does for
// every top-level Studio view.
const SourceControlView = dynamic(
  () => import("@/components/studio/SourceControl").then((m) => m.SourceControlView),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 flex items-center justify-center h-full">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    ),
  },
);

export interface FileItem {
  name: string;
  type: "file" | "folder";
  children?: FileItem[];
  language?: string;
}

type FileContentsMap = Record<string, string>;

function buildModifiedFileSet(
  contents: FileContentsMap,
  originals: FileContentsMap,
): Set<string> {
  const modified = new Set<string>();
  for (const [fileName, content] of Object.entries(contents)) {
    if (content !== originals[fileName]) modified.add(fileName);
  }
  return modified;
}

function inlineToShared(
  source: Extract<DataSource, { access: "inline" }>,
): SharedDataset {
  return {
    name: source.name,
    headers: source.headers,
    rows: source.rows,
    records: source.records,
  };
}

async function cursorToShared(
  source: Extract<DataSource, { access: "cursor" }>,
): Promise<SharedDataset> {
  const cursor = await openCursorForSource(source);
  // Full read in yielding chunks (see datasetLoader.ts's readCursorFully) rather than a 5,000-row
  // sample — Model Builder's "Run" should train on the whole file, not a preview of it.
  const rows = await readCursorFully(cursor);
  const records = rows.map((row) => {
    const rec: Record<string, DataHubCell> = {};
    cursor.headers.forEach((h, i) => {
      rec[h] = row[i];
    });
    return rec;
  });
  return { name: source.name, headers: cursor.headers, rows, records };
}

// ─── Guess language from filename ────────────────────────────────────────────
function guessLanguage(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    js: "javascript",
    ts: "typescript",
    jsx: "javascript",
    tsx: "typescript",
    json: "json",
    md: "markdown",
    html: "html",
    css: "css",
    scss: "css",
    txt: "text",
    csv: "csv",
    py: "python",
    ipynb: "json",
    yaml: "yaml",
    yml: "yaml",
    sh: "shell",
    bash: "shell",
    env: "text",
    gitignore: "text",
  };
  return map[ext] || "text";
}

function extractNotebookCode(content: string): { cells: string[]; code: string; cellCount: number } {
  const notebook = JSON.parse(content) as {
    cells?: Array<{ cell_type?: string; source?: string | string[] }>;
  };
  const codeCells = (notebook.cells ?? []).filter((cell) => cell.cell_type === "code");
  const cells = codeCells.map((cell) =>
    Array.isArray(cell.source) ? cell.source.join("") : cell.source ?? "",
  );
  const chunks = cells.map((source, index) => {
    return `# %% [cell ${index + 1}]\n${source}`;
  });
  return { cells, code: chunks.join("\n\n"), cellCount: codeCells.length };
}

// ─── JS/TS TensorFlow.js Default Project ─────────────────────────────────────
const INITIAL_FILE_TREE: FileItem[] = [
  {
    name: "src",
    type: "folder",
    children: [
      { name: "src/model.js", type: "file", language: "javascript" },
      { name: "src/train.js", type: "file", language: "javascript" },
      { name: "src/data.js", type: "file", language: "javascript" },
    ],
  },
  { name: "index.js", type: "file", language: "javascript" },
  { name: "package.json", type: "file", language: "json" },
  { name: "README.md", type: "file", language: "markdown" },
];

const defaultFileContents: Record<string, string> = {
  "index.js": `// Entry point — run this with: node index.js
// Make sure to run 'npm install' first

const { train } = require('./src/train');
await train();
`,

  "src/model.js": `const tf = require('@tensorflow/tfjs');

/**
 * Build a simple dense neural network for MNIST-like classification.
 * Input: 784 features (28x28 pixels flattened)
 * Output: 10 classes (digits 0–9)
 */
function createModel() {
  const model = tf.sequential({
    layers: [
      tf.layers.dense({ inputShape: [784], units: 128, activation: 'relu', name: 'hidden1' }),
      tf.layers.dropout({ rate: 0.2 }),
      tf.layers.dense({ units: 64, activation: 'relu', name: 'hidden2' }),
      tf.layers.dropout({ rate: 0.1 }),
      tf.layers.dense({ units: 10, activation: 'softmax', name: 'output' }),
    ]
  });

  model.compile({
    optimizer: tf.train.adam(0.001),
    loss: 'categoricalCrossentropy',
    metrics: ['accuracy'],
  });

  return model;
}

module.exports = { createModel };
`,

  "src/data.js": `const tf = require('@tensorflow/tfjs');

/**
 * Generate synthetic training data that mimics MNIST.
 * In a real project, you'd load actual MNIST data here.
 */
function generateData(numSamples = 1000) {
  // Random pixel values [0, 1] for each of 784 pixels
  const xs = tf.randomUniform([numSamples, 784]);

  // Random one-hot labels for 10 classes
  const labelIndices = tf.floor(tf.mul(tf.randomUniform([numSamples]), 10)).toInt();
  const ys = tf.oneHot(labelIndices, 10).toFloat();

  return { xs, ys };
}

module.exports = { generateData };
`,

  "src/train.js": `const tf = require('@tensorflow/tfjs');
const { createModel } = require('./model');
const { generateData } = require('./data');

async function setupBackend() {
  // Try WebGPU first (Chrome 113+), then WebGL, then CPU
  const backends = ['webgpu', 'webgl', 'cpu'];
  for (const backend of backends) {
    try {
      await tf.setBackend(backend);
      await tf.ready();
      console.log(\`✓ Backend: \${tf.getBackend()}\`);
      return;
    } catch (e) {
      console.warn(\`Backend \${backend} unavailable, trying next...\`);
    }
  }
}

async function train() {
  await setupBackend();
  console.log(\`TensorFlow.js v\${tf.version.tfjs}\`);

  const model = createModel();
  console.log('\\nModel architecture:');
  model.summary();

  const SAMPLES = 2000;
  const EPOCHS = 20;
  const BATCH_SIZE = 64;

  console.log(\`\\nGenerating \${SAMPLES} synthetic training samples...\`);
  const { xs, ys } = generateData(SAMPLES);

  console.log('Starting training...\\n');
  await model.fit(xs, ys, {
    epochs: EPOCHS,
    batchSize: BATCH_SIZE,
    validationSplit: 0.1,
    shuffle: true,
    callbacks: {
      onEpochEnd: async (epoch, logs) => {
        const loss = logs.loss.toFixed(4);
        const acc = (logs.acc * 100).toFixed(2);
        const valLoss = logs.val_loss?.toFixed(4) ?? 'N/A';
        const valAcc = logs.val_acc ? (logs.val_acc * 100).toFixed(2) + '%' : 'N/A';
        console.log(
          \`Epoch \${epoch + 1}/\${EPOCHS}  \` +
          \`loss: \${loss}  acc: \${acc}%  \` +
          \`val_loss: \${valLoss}  val_acc: \${valAcc}\`
        );

        // Keep the latest completed epoch on disk so this run can be resumed
        // if it is interrupted. DLWAY writes this to checkpoints/mnist-classifier/.
        await dlway.saveCheckpoint(model, 'mnist-classifier', epoch + 1, EPOCHS, {
          loss: logs.loss,
          accuracy: logs.acc,
          valLoss: logs.val_loss,
          valAccuracy: logs.val_acc,
        });
      },
    },
  });

  console.log('\\n✓ Training complete!');

  // Save the completed model as a self-contained artifact in models/. The
  // Deployment module discovers these artifacts automatically.
  await dlway.saveModel(model, 'mnist-classifier');

  // Quick inference test
  const testInput = tf.randomUniform([1, 784]);
  const prediction = model.predict(testInput);
  const classIndex = (await prediction.argMax(-1).data())[0];
  console.log(\`Test prediction: class \${classIndex}\`);

  // Clean up tensors
  xs.dispose();
  ys.dispose();
  testInput.dispose();
  prediction.dispose();

  console.log(\`\\nMemory: \${JSON.stringify(tf.memory())}\`);
}

module.exports = { train };

// Train when this file is the one being run (node src/train.js), but not when another file
// requires it — index.js requires it and starts training itself. A file that is only required
// can't use top-level await, which is why this returns the promise instead of awaiting it.
if (require.main === module) {
  return train();
}
`,

  "package.json": `{
  "name": "tensorflow-js-starter",
  "version": "1.0.0",
  "description": "TensorFlow.js neural network with WebGPU acceleration",
  "main": "index.js",
  "scripts": {
    "start": "node index.js",
    "train": "node src/train.js",
    "dev": "node --watch index.js"
  },
  "dependencies": {
    "@tensorflow/tfjs": "^4.22.0"
  },
  "engines": {
    "node": ">=18.0.0"
  }
}
`,

  "README.md": `# TensorFlow.js Starter

A neural network trained in your browser using TensorFlow.js with **WebGPU acceleration**.

## Quick Start

\`\`\`bash
# Install dependencies (simulated — TF.js is loaded from CDN at runtime)
npm install

# Run the training script
node src/train.js

# Or run via entry point
node index.js
\`\`\`

## Architecture

- **Input**: 784 features (28×28 flattened pixels)
- **Hidden layers**: 128 → 64 units (ReLU + Dropout)
- **Output**: 10 classes (Softmax)
- **Optimizer**: Adam (lr=0.001)
- **Backend**: WebGPU > WebGL > CPU (auto-detected)

## GPU Acceleration

This project uses the **WebGPU** backend when available (Chrome 113+).
WebGPU provides near-native GPU performance directly in the browser,
with the same GPU used for gaming and professional workloads.

## Files

| File | Purpose |
|---|---|
| \`src/model.js\` | Model architecture definition |
| \`src/train.js\` | Training loop with backend setup |
| \`src/data.js\` | Data generation / loading |
| \`index.js\` | Entry point |

## Saved artifacts

When run from DLWAY with a project folder open, the training script saves the
completed model to \`models/mnist-classifier.json\` and a rolling recovery
checkpoint to \`checkpoints/mnist-classifier/latest.json\`. The completed model
will then appear in the Deployment module.
`,
};

// ─── File icons ───────────────────────────────────────────────────────────────
// Material badge style provided by the "Material File Icons" extension
// ─── File icons ───────────────────────────────────────────────────────────────
// Material badge style provided by the "Material File Icons" extension
const MATERIAL_ICON_STYLES: Record<
  string,
  { label: string; bg: string; fg: string }
> = {
  python: { label: "PY", bg: "#3572A5", fg: "#ffffff" },
  javascript: { label: "JS", bg: "#f1e05a", fg: "#323330" },
  typescript: { label: "TS", bg: "#3178c6", fg: "#ffffff" },
  json: { label: "{}", bg: "#cbb01a", fg: "#1e1e1e" },
  csv: { label: "≡", bg: "#1d9655", fg: "#ffffff" },
  markdown: { label: "M↓", bg: "#519aba", fg: "#ffffff" },
  html: { label: "<>", bg: "#e34c26", fg: "#ffffff" },
  css: { label: "#", bg: "#563d7c", fg: "#ffffff" },
};
function FileIcon({ language }: { language?: string }) {
  if (areMaterialIconsEnabled()) {
    const style = MATERIAL_ICON_STYLES[language || ""] || {
      label: "·",
      bg: "#6b7280",
      fg: "#ffffff",
    };
    return (
      <span
        className="h-4 w-4 shrink-0 rounded-[3px] flex items-center justify-center font-bold"
        style={{
          backgroundColor: style.bg,
          color: style.fg,
          fontSize: 8,
          lineHeight: 1,
        }}
      >
        {style.label}
      </span>
    );
  }
  switch (language) {
    case "python":
      return <FileCode className="h-4 w-4 text-yellow-400 shrink-0" />;
    case "javascript":
      return <FileCode className="h-4 w-4 text-yellow-300 shrink-0" />;
    case "typescript":
      return <FileCode className="h-4 w-4 text-blue-400 shrink-0" />;
    case "json":
      return <FileJson className="h-4 w-4 text-amber-500 shrink-0" />;
    case "csv":
      return <FileSpreadsheet className="h-4 w-4 text-green-500 shrink-0" />;
    case "markdown":
      return <FileType className="h-4 w-4 text-blue-400 shrink-0" />;
    default:
      return <FileText className="h-4 w-4 text-muted-foreground shrink-0" />;
  }
}

const extToLang: Record<string, string> = {
  py: "Python",
  json: "JSON",
  csv: "CSV",
  txt: "Plain Text",
  md: "Markdown",
  js: "JavaScript",
  ts: "TypeScript",
  jsx: "JavaScript",
  tsx: "TypeScript",
  html: "HTML",
  css: "CSS",
  sh: "Shell",
};

const extToMonacoLang: Record<string, string> = {
  py: "python",
  json: "json",
  csv: "plaintext",
  txt: "plaintext",
  md: "markdown",
  js: "javascript",
  ts: "typescript",
  jsx: "javascript",
  tsx: "typescript",
  html: "html",
  css: "css",
  sh: "shell",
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

function flattenFileTree(items: FileItem[]): FileItem[] {
  const result: FileItem[] = [];
  for (const item of items) {
    if (item.type === "file") result.push(item);
    if (item.children) result.push(...flattenFileTree(item.children));
  }
  return result;
}

function buildLanguageMap(items: FileItem[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of flattenFileTree(items)) {
    map[item.name] = item.language || "text";
  }
  return map;
}

// ─── Tree path helpers ────────────────────────────────────────────────────────
// Insert a file path (e.g. "src/utils/io.js") into the tree, creating folder
// nodes along the way. No-op if the file already exists.
function addPathToTree(items: FileItem[], path: string): FileItem[] {
  const exists = flattenFileTree(items).some((f) => f.name === path);
  if (exists) return items;
  const parts = path.split("/");

  function insert(nodes: FileItem[], depth: number): FileItem[] {
    const prefix = parts.slice(0, depth + 1).join("/");
    if (depth === parts.length - 1) {
      return [
        ...nodes,
        { name: path, type: "file", language: guessLanguage(parts[depth]) },
      ];
    }
    const idx = nodes.findIndex(
      (n) => n.type === "folder" && n.name === prefix,
    );
    if (idx >= 0) {
      const folder = nodes[idx];
      const updated = {
        ...folder,
        children: insert(folder.children || [], depth + 1),
      };
      return nodes.map((n, i) => (i === idx ? updated : n));
    }
    return [
      ...nodes,
      { name: prefix, type: "folder", children: insert([], depth + 1) },
    ];
  }

  return insert(items, 0);
}

function removePathFromTree(items: FileItem[], path: string): FileItem[] {
  return items.flatMap((item) => {
    if (item.name === path) return [];
    if (item.children)
      return [{ ...item, children: removePathFromTree(item.children, path) }];
    return [item];
  });
}

function renamePathInTree(
  items: FileItem[],
  oldPath: string,
  newPath: string,
): FileItem[] {
  const prefix = `${oldPath}/`;
  return items.map((item) => {
    const renamedName =
      item.name === oldPath
        ? newPath
        : item.name.startsWith(prefix)
          ? `${newPath}/${item.name.slice(prefix.length)}`
          : item.name;

    return {
      ...item,
      name: renamedName,
      language:
        item.type === "file"
          ? guessLanguage(renamedName.split("/").pop() || renamedName)
          : item.language,
      children: item.children
        ? renamePathInTree(item.children, oldPath, newPath)
        : undefined,
    };
  });
}

// ─── Session persistence (survives refresh for in-memory projects) ───────────
const SESSION_KEY = "studio:lastSession";
const SESSION_MAX_BYTES = 4 * 1024 * 1024;

function persistSession(session: SavedSession) {
  try {
    const activeId = getActiveProjectId();
    const id = session.id || activeId || createProjectId(session.projectName);
    const saved: SavedSession = {
      ...session,
      id,
      updatedAt: Date.now(),
    };
    const json = JSON.stringify(saved);
    if (json.length > SESSION_MAX_BYTES) return; // too large for localStorage
    localStorage.setItem(SESSION_KEY, json);
    upsertProject(saved);
    setActiveProjectId(id);
  } catch {
    /* quota exceeded — skip */
  }
}

/**
 * The project to reopen when the editor mounts: the one that was open when the page last unloaded.
 * Closing a project or deleting it clears the active id, and that has to survive a reload. Falling
 * back to "the most recent saved project" or to the last-session copy reopened a project the person
 * had put away — and, with it, every module that is locked while no project is open.
 */
function loadSession(): SavedSession | null {
  try {
    const projects = loadSavedProjects();
    const activeId = getActiveProjectId();
    const activeProject = activeId ? projects.find((project) => project.id === activeId) : undefined;
    if (
      activeProject?.fileContents &&
      Object.keys(activeProject.fileContents).length > 0
    ) {
      // Its folder was deleted while the page was closed or in another tab: it stays closed.
      if (activeProject.folderMissing) {
        setActiveProjectId(null);
        return null;
      }
      setActiveProjectId(activeProject.id!);
      return activeProject;
    }

    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as SavedSession;
    if (!s.fileContents || Object.keys(s.fileContents).length === 0)
      return null;
    // A last-session copy that has an id and isn't the open project was closed or deleted; only a
    // copy from before projects had ids is still waiting to be migrated into the project list.
    if (s.id && s.id !== activeId) return null;
    const migrated = {
      ...s,
      id: s.id || createProjectId(s.projectName),
      updatedAt: s.updatedAt || Date.now(),
    };
    persistSession(migrated);
    return migrated;
  } catch {
    return null;
  }
}

// ─── Templates ────────────────────────────────────────────────────────────────
export const TEMPLATES = {
  tensorflow: {
    name: "TensorFlow.js + WebGPU",
    icon: Zap,
    fileTree: INITIAL_FILE_TREE,
    contents: defaultFileContents,
    defaultFile: "src/train.js",
    openTabs: ["src/train.js", "src/model.js", "package.json"],
  },
  python: {
    name: "Python Data Science",
    icon: "PY",
    fileTree: [
      { name: "main.py", type: "file" as const, language: "python" },
      { name: "requirements.txt", type: "file" as const, language: "text" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "main.py": `import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

values = np.array([12, 18, 25, 32, 46, 58], dtype=float)
growth = pd.Series(values).pct_change().fillna(0)

df = pd.DataFrame({
    "week": np.arange(1, len(values) + 1),
    "users": values,
    "growth": growth,
})

print(df)
print("\\nMean users:", round(df["users"].mean(), 2))
print("Best growth week:", int(df.loc[df["growth"].idxmax(), "week"]))

plt.plot(df["week"], df["users"], marker="o")
plt.title("Weekly users")
plt.xlabel("Week")
plt.ylabel("Users")
plt.show()
`,
      "requirements.txt": `numpy
pandas
matplotlib
scipy
scikit-learn
`,
      "README.md": `# Python Data Science

Run \`python main.py\` or press Run. Packages are loaded in the browser with Pyodide.

You can install pure-Python or Pyodide-supported packages with:

\`\`\`bash
pip install numpy pandas matplotlib scikit-learn
pip install -r requirements.txt
\`\`\`
`,
    },
    defaultFile: "main.py",
    openTabs: ["main.py", "requirements.txt"],
  },
  react: {
    name: "React + TypeScript",
    icon: Atom,
    fileTree: [
      {
        name: "src",
        type: "folder" as const,
        children: [
          {
            name: "src/App.tsx",
            type: "file" as const,
            language: "typescript",
          },
          {
            name: "src/main.tsx",
            type: "file" as const,
            language: "typescript",
          },
          { name: "src/index.css", type: "file" as const, language: "css" },
        ],
      },
      { name: "package.json", type: "file" as const, language: "json" },
      { name: "tsconfig.json", type: "file" as const, language: "json" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "src/App.tsx": `import React, { useState } from 'react';

export default function App() {
  const [count, setCount] = useState(0);

  return (
    <div className="app">
      <h1>React + TypeScript App</h1>
      <button onClick={() => setCount(c => c + 1)}>
        Count: {count}
      </button>
    </div>
  );
}
`,
      "src/main.tsx": `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`,
      "src/index.css": `body { margin: 0; font-family: sans-serif; }
.app { padding: 2rem; text-align: center; }
`,
      "package.json": `{
  "name": "react-typescript-app",
  "version": "1.0.0",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build"
  },
  "dependencies": {
    "react": "^18.3.0",
    "react-dom": "^18.3.0"
  },
  "devDependencies": {
    "@types/react": "^18.3.0",
    "typescript": "^5.4.5",
    "vite": "^5.0.0"
  }
}
`,
      "tsconfig.json": `{
  "compilerOptions": {
    "target": "ES2020",
    "lib": ["ES2020", "DOM"],
    "jsx": "react-jsx",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true
  }
}
`,
      "README.md": `# React + TypeScript App\n\n\`\`\`bash\nnpm install\nnpm run dev\n\`\`\`\n`,
    },
    defaultFile: "src/App.tsx",
    openTabs: ["src/App.tsx", "src/main.tsx", "package.json"],
  },
  node: {
    name: "Node.js CLI Tool",
    icon: Terminal,
    fileTree: [
      { name: "index.js", type: "file" as const, language: "javascript" },
      { name: "package.json", type: "file" as const, language: "json" },
      { name: "README.md", type: "file" as const, language: "markdown" },
    ],
    contents: {
      "index.js": `#!/usr/bin/env node
// Node.js CLI Tool

const args = process.argv.slice(2);

function main() {
  console.log('Hello from Node.js CLI!');
  console.log('Arguments:', args);

  if (args[0] === 'greet') {
    const name = args[1] || 'World';
    console.log(\`Hello, \${name}!\`);
  } else {
    console.log('Usage: node index.js greet [name]');
  }
}

main();
`,
      "package.json": `{
  "name": "node-cli-tool",
  "version": "1.0.0",
  "description": "A Node.js CLI tool",
  "main": "index.js",
  "bin": { "cli": "./index.js" },
  "scripts": {
    "start": "node index.js"
  }
}
`,
      "README.md": `# Node.js CLI Tool\n\n\`\`\`bash\nnode index.js greet World\n\`\`\`\n`,
    },
    defaultFile: "index.js",
    openTabs: ["index.js", "package.json"],
  },
  empty: {
    name: "Empty Project",
    icon: FileText,
    fileTree: [
      { name: "index.js", type: "file" as const, language: "javascript" },
      { name: "package.json", type: "file" as const, language: "json" },
    ],
    contents: {
      "index.js": `// Start coding here\nconsole.log('Hello, World!');\n`,
      "package.json": `{\n  "name": "my-project",\n  "version": "1.0.0"\n}\n`,
    },
    defaultFile: "index.js",
    openTabs: ["index.js"],
  },
};

// ─── Npm Packages Panel ───────────────────────────────────────────────────────
interface PackageItem {
  name: string;
  version: string;
}

function NpmPanel({
  installedPackages,
  packageInput,
  setPackageInput,
  onInstall,
  installing,
}: {
  installedPackages: PackageItem[];
  packageInput: string;
  setPackageInput: (v: string) => void;
  onInstall: (pkg: string) => void;
  installing: boolean;
}) {
  return (
    <div className="flex-1 flex flex-col overflow-hidden p-4 gap-4">
      <div className="text-[10px] text-muted-foreground">
        Simulated npm registry — packages are loaded from CDN at runtime.
      </div>
      <div className="flex gap-2">
        <input
          value={packageInput}
          onChange={(e) => setPackageInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && packageInput.trim())
              onInstall(packageInput.trim());
          }}
          placeholder="Package name (e.g. lodash)"
          className="flex-1 bg-studio-bg border border-studio-border rounded px-3 py-1.5 text-xs font-mono text-foreground outline-none focus:border-primary placeholder:text-muted-foreground/40"
          disabled={installing}
        />
        <button
          onClick={() => {
            if (packageInput.trim()) onInstall(packageInput.trim());
          }}
          disabled={installing || !packageInput.trim()}
          className="px-3 py-1.5 text-xs bg-primary text-primary-foreground rounded hover:bg-primary/90 disabled:opacity-50 flex items-center gap-1.5"
        >
          {installing ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" /> Installing…
            </>
          ) : (
            "Install"
          )}
        </button>
      </div>
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold uppercase text-muted-foreground tracking-wider">
          Installed
        </div>
        {installedPackages.length === 0 && (
          <div className="text-xs text-muted-foreground/50 italic">
            No packages installed yet
          </div>
        )}
        {installedPackages.map((pkg) => (
          <div
            key={pkg.name}
            className="flex items-center justify-between gap-2 text-xs py-1 border-b border-studio-border last:border-0"
          >
            <span className="font-mono text-foreground truncate min-w-0" title={pkg.name}>{pkg.name}</span>
            <span className="text-muted-foreground shrink-0">{pkg.version}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function extractPipInstallPackages(
  command: string,
  files: FileContentsMap,
): string[] | null {
  const parts = command.trim().split(/\s+/);
  let packageStart = -1;

  if ((parts[0] === "pip" || parts[0] === "pip3") && parts[1] === "install") {
    packageStart = 2;
  }

  if (
    (parts[0] === "python" || parts[0] === "python3") &&
    parts[1] === "-m" &&
    parts[2] === "pip" &&
    parts[3] === "install"
  ) {
    packageStart = 4;
  }

  if (packageStart < 0) return null;

  const packages: string[] = [];
  for (let i = packageStart; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (part === "-r" || part === "--requirement") {
      const requirementsPath = parts[i + 1];
      i++;
      const requirements = requirementsPath ? files[requirementsPath] : "";
      requirements
        ?.split(/\r?\n/)
        .map((line) => line.split("#")[0].trim())
        .filter(Boolean)
        .forEach((line) => packages.push(line));
      continue;
    }
    if (part.startsWith("-")) continue;
    packages.push(part);
  }

  return packages;
}

// ─── Welcome / Project Open Screen ───────────────────────────────────────────
function ProjectOpenScreen({
  onOpenFolder,
  onOpenFiles,
  onTemplate,
  onOpenProject,
  onOpenProjectsView,
}: {
  onOpenFolder: () => void;
  onOpenFiles: () => void;
  onTemplate: (key: keyof typeof TEMPLATES, projectName: string) => void;
  onOpenProject: (projectId: string) => void;
  onOpenProjectsView?: () => void;
}) {
  const [recents, setRecents] = useState<RecentProject[]>([]);
  const [projects, setProjects] = useState<SavedSession[]>([]);
  const [projectName, setProjectName] = useState("my-project");

  useEffect(() => {
    setRecents(loadRecentProjects());
    setProjects(loadSavedProjects());
  }, []);

  return (
    <div className="h-full flex items-center justify-center bg-studio-bg overflow-y-auto">
      <div className="w-full max-w-lg px-6 py-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2.5 mb-4">
            <LogoMark className="h-8 w-8" />
            <h1 className="font-display text-2xl font-bold text-foreground tracking-[0.08em]">
              DLWΛY
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Open a project from your local machine or start with a template
          </p>
        </div>

        {/* Saved projects */}
        {projects.length > 0 && (
          <div className="mb-7">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Projects
                </span>
              </div>
              {onOpenProjectsView && (
                <button
                  onClick={onOpenProjectsView}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Manage all projects →
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {projects.slice(0, 6).map((project) => {
                return (
                  <button
                    key={project.id}
                    onClick={() => project.id && onOpenProject(project.id)}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/40 hover:bg-primary/5 transition-all text-left group"
                  >
                    <span className="text-base shrink-0">📁</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-medium text-foreground truncate">
                        {project.projectName}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {formatTimeAgo(project.updatedAt || Date.now())}
                      </div>
                    </div>
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-primary transition-colors shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Recent shortcuts from older sessions */}
        {recents.some((recent) => !recent.projectId) && (
          <div className="mb-7">
            <div className="flex items-center gap-2 mb-3">
              <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Recent Shortcuts
              </span>
            </div>
            <div className="space-y-1.5">
              {recents
                .filter((recent) => !recent.projectId)
                .map((r) => {
                  const icon =
                    r.key === "folder"
                      ? "📁"
                      : r.key === "tensorflow"
                        ? "⚡"
                        : r.key === "react"
                          ? "⚛️"
                          : r.key === "node"
                            ? "🟢"
                            : "📄";
                  return (
                    <button
                      key={r.key + r.timestamp}
                      onClick={() => {
                        if (r.key === "folder") onOpenFolder();
                        else
                          onTemplate(r.key as keyof typeof TEMPLATES, r.name);
                      }}
                      className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/40 hover:bg-primary/5 transition-all text-left group"
                    >
                      <span className="text-base shrink-0">{icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium text-foreground truncate">
                          {r.name}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {formatTimeAgo(r.timestamp)}
                        </div>
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/40 group-hover:text-primary transition-colors shrink-0" />
                    </button>
                  );
                })}
            </div>
          </div>
        )}

        {/* Open buttons */}
        <div className="grid grid-cols-2 gap-3 mb-7">
          <button
            onClick={onOpenFolder}
            className="flex flex-col items-center gap-2.5 p-5 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/50 hover:bg-primary/5 transition-all group"
          >
            <FolderOpenIcon className="h-8 w-8 text-muted-foreground group-hover:text-primary transition-colors" />
            <div>
              <div className="text-sm font-medium text-foreground">
                Open Folder
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                Load a project directory
              </div>
            </div>
          </button>
          <button
            onClick={onOpenFiles}
            className="flex flex-col items-center gap-2.5 p-5 rounded-lg border border-studio-border bg-studio-panel hover:border-primary/50 hover:bg-primary/5 transition-all group"
          >
            <FileUp className="h-8 w-8 text-muted-foreground group-hover:text-primary transition-colors" />
            <div>
              <div className="text-sm font-medium text-foreground">
                Open File(s)
              </div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                Pick individual files
              </div>
            </div>
          </button>
        </div>

        {/* Divider */}
        <div className="flex items-center gap-3 mb-5">
          <div className="flex-1 h-px bg-studio-border" />
          <span className="text-[11px] text-muted-foreground uppercase tracking-wider">
            Or start with a template
          </span>
          <div className="flex-1 h-px bg-studio-border" />
        </div>

        <div className="mb-4">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Project name
          </label>
          <input
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
            className="mt-2 h-10 w-full rounded-md border border-studio-border bg-studio-panel px-3 text-sm text-foreground outline-none focus:border-primary"
            placeholder="my-project"
          />
        </div>

        {/* Template grid */}
        <div className="grid grid-cols-2 gap-2.5">
          {(
            Object.entries(TEMPLATES) as [
              keyof typeof TEMPLATES,
              (typeof TEMPLATES)[keyof typeof TEMPLATES],
            ][]
          ).map(([key, tpl]) => (
            <button
              key={key}
              onClick={() => onTemplate(key, projectName.trim() || tpl.name)}
              className={`flex items-center gap-3 px-4 py-3 rounded-lg border transition-all text-left
                ${
                  key === "tensorflow"
                    ? "border-primary/40 bg-primary/5 hover:bg-primary/10 hover:border-primary/70"
                    : "border-studio-border bg-studio-panel hover:border-primary/30 hover:bg-muted/30"
                }`}
            >
              {typeof tpl.icon === "string" ? (
                <span className="text-xl">{tpl.icon}</span>
              ) : (
                <tpl.icon className="h-5 w-5 text-primary shrink-0" />
              )}
              <div>
                <div className="text-xs font-medium text-foreground">
                  {tpl.name}
                </div>
                {key === "tensorflow" && (
                  <div className="text-[10px] text-primary mt-0.5">
                    Recommended · Auto-installs
                  </div>
                )}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface EpochDataPoint {
  epoch: number;
  loss: number;
  accuracy: number;
  valLoss?: number;
  valAccuracy?: number;
}

interface CodeEditorExports {
  line: number;
  col: number;
  language: string;
}

interface CodeEditorStatus {
  errors: number;
  warnings: number;
  formatterAvailable: boolean;
}

// ─── Live Training Chart ──────────────────────────────────────────────────────
const LINE_DEFS = [
  {
    key: "loss",
    label: "Loss",
    color: "#f87171",
    yAxis: "loss",
    dashed: false,
  },
  {
    key: "accuracy",
    label: "Acc",
    color: "#4ade80",
    yAxis: "acc",
    dashed: false,
  },
  {
    key: "valLoss",
    label: "Val Loss",
    color: "#fca5a5",
    yAxis: "loss",
    dashed: true,
  },
  {
    key: "valAccuracy",
    label: "Val Acc",
    color: "#86efac",
    yAxis: "acc",
    dashed: true,
  },
] as const;

function TrainingChart({
  data,
  onClose,
  fillContainer = false,
}: {
  data: EpochDataPoint[];
  onClose?: () => void;
  fillContainer?: boolean;
}) {
  const [lineToggles, setLineToggles] = useState<Record<string, boolean>>({
    loss: true,
    accuracy: true,
    valLoss: true,
    valAccuracy: true,
  });
  const toggleLine = (key: string) =>
    setLineToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  const hasValData = data.some(
    (d) => d.valLoss !== undefined || d.valAccuracy !== undefined,
  );

  return (
    <div
      className={
        fillContainer
          ? "h-full flex flex-col bg-studio-panel"
          : "border-t border-studio-border bg-studio-panel shrink-0"
      }
      style={fillContainer ? undefined : { height: 212 }}
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-studio-border shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-semibold text-foreground mr-1">
            Live Training
          </span>
          {LINE_DEFS.filter(
            (l) => l.key === "loss" || l.key === "accuracy" || hasValData,
          ).map((def) => (
            <button
              key={def.key}
              onClick={() => toggleLine(def.key)}
              title={
                lineToggles[def.key] ? `Hide ${def.label}` : `Show ${def.label}`
              }
              className={`flex items-center gap-1 text-[10px] rounded px-1.5 py-0.5 border transition-all ${
                lineToggles[def.key]
                  ? "border-transparent bg-muted/50"
                  : "border-transparent opacity-40"
              }`}
            >
              <svg width="16" height="8" viewBox="0 0 16 8">
                {def.dashed ? (
                  <line
                    x1="0"
                    y1="4"
                    x2="16"
                    y2="4"
                    stroke={def.color}
                    strokeWidth="2"
                    strokeDasharray="4 2"
                  />
                ) : (
                  <line
                    x1="0"
                    y1="4"
                    x2="16"
                    y2="4"
                    stroke={def.color}
                    strokeWidth="2"
                  />
                )}
              </svg>
              <span className="text-muted-foreground">{def.label}</span>
            </button>
          ))}
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted transition-colors ml-2"
          >
            <X className="h-3 w-3 text-muted-foreground" />
          </button>
        )}
      </div>
      <div style={fillContainer ? { flex: 1, minHeight: 0 } : { height: 164 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            margin={{ top: 6, right: 24, left: -20, bottom: 4 }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="hsl(var(--border))"
              opacity={0.3}
            />
            <XAxis
              dataKey="epoch"
              tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
              tickLine={false}
            />
            <YAxis
              yAxisId="loss"
              orientation="left"
              tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              yAxisId="acc"
              orientation="right"
              tickFormatter={(v) => `${v.toFixed(0)}%`}
              tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              contentStyle={{
                background: "hsl(var(--card))",
                border: "1px solid hsl(var(--border))",
                borderRadius: 6,
                fontSize: 11,
              }}
              labelFormatter={(v) => `Epoch ${v}`}
              formatter={(value, name) => {
                const num =
                  typeof value === "number" ? value : Number(value ?? 0);
                const label =
                  name === "loss"
                    ? "Loss"
                    : name === "accuracy"
                      ? "Accuracy"
                      : name === "valLoss"
                        ? "Val Loss"
                        : "Val Accuracy";
                const display =
                  name === "accuracy" || name === "valAccuracy"
                    ? `${num.toFixed(2)}%`
                    : num.toFixed(4);
                return [display, label];
              }}
            />
            {lineToggles.loss && (
              <Line
                yAxisId="loss"
                type="monotone"
                dataKey="loss"
                name="loss"
                stroke="#f87171"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            )}
            {lineToggles.accuracy && (
              <Line
                yAxisId="acc"
                type="monotone"
                dataKey="accuracy"
                name="accuracy"
                stroke="#4ade80"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            )}
            {hasValData && lineToggles.valLoss && (
              <Line
                yAxisId="loss"
                type="monotone"
                dataKey="valLoss"
                name="valLoss"
                stroke="#fca5a5"
                strokeWidth={1.5}
                strokeDasharray="4 2"
                dot={false}
                isAnimationActive={false}
              />
            )}
            {hasValData && lineToggles.valAccuracy && (
              <Line
                yAxisId="acc"
                type="monotone"
                dataKey="valAccuracy"
                name="valAccuracy"
                stroke="#86efac"
                strokeWidth={1.5}
                strokeDasharray="4 2"
                dot={false}
                isAnimationActive={false}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function CodeEditorView({
  showSearch = false,
  showSourceControl = false,
  onCursorChange,
  onEditorStatusChange,
  generatedCode,
  editorRefCallback,
  editorSettings,
  onEditorSettingsChange,
  showCopilot = false,
  dataRegistry = { sources: [], activeId: null },
  onModelEstimate,
  onOpenProjectsView,
}: {
  showSearch?: boolean;
  /** Renders the Source Control panel in the sidebar slot instead of the
   * file Explorer — mirrors how `showSearch` swaps in the Search panel,
   * so Source Control behaves like a normal docked VS Code sidebar instead
   * of taking over the whole tab. */
  showSourceControl?: boolean;
  onCursorChange?: (info: CodeEditorExports) => void;
  onEditorStatusChange?: (status: CodeEditorStatus) => void;
  generatedCode?: { code: string; filename: string } | null;
  editorRefCallback?: (ref: Parameters<OnMount>[0] | null) => void;
  editorSettings?: EditorSettings;
  onEditorSettingsChange?: (s: EditorSettings) => void;
  showCopilot?: boolean;
  dataRegistry?: DataRegistry;
  onModelEstimate?: (estimate: ModelEstimate | null) => void;
  onOpenProjectsView?: () => void;
}) {
  const { resolvedTheme } = useTheme();

  // ── Project open state ────────────────────────────────────────────────────
  const [projectOpened, setProjectOpened] = useState(false);
  const [projectName, setProjectName] = useState("my-project");
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const enqueueGcJob = useJobStore((s) => s.enqueue);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Real directory handle from the File System Access API (null = in-memory project)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rootDirHandleRef = useRef<any>(null);
  /** "Save to a folder…" for a project that was made without one. A ref so a toast made while the
   *  project was being created still reaches the current function. */
  const connectFolderRef = useRef<((projectId: string, name: string) => Promise<void>) | null>(null);
  const [hasDiskAccess, setHasDiskAccess] = useState(false);
  // Guards the "lost disk access" toast to fire once per loss instead of once per failed
  // autosave — a stale/revoked handle fails every subsequent write identically, and without this
  // the debounced save-on-type effect would re-toast on every keystroke.
  const diskAccessLostWarnedRef = useRef(false);

  // ── Dataset selection (which DataRegistry source powers hubData) ──────────
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(
    dataRegistry.activeId,
  );

  useEffect(() => {
    if (
      selectedSourceId &&
      !dataRegistry.sources.some((s) => s.id === selectedSourceId)
    ) {
      setSelectedSourceId(dataRegistry.activeId);
    }
  }, [dataRegistry.sources, dataRegistry.activeId, selectedSourceId]);

  const activeSource =
    dataRegistry.sources.find((s) => s.id === selectedSourceId) ?? null;
  const [sharedDataset, setSharedDataset] = useState<SharedDataset | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    if (!activeSource) {
      setSharedDataset(null);
      return;
    }
    const resolve =
      activeSource.access === "inline"
        ? Promise.resolve(inlineToShared(activeSource))
        : cursorToShared(activeSource);
    resolve
      .then((ds) => {
        if (!cancelled) setSharedDataset(ds);
      })
      .catch(() => {
        if (!cancelled) setSharedDataset(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSource]);

  // ── File system state ─────────────────────────────────────────────────────
  const [fileTree, setFileTree] = useState<FileItem[]>(INITIAL_FILE_TREE);
  const [expandedFolders, setExpandedFolders] = useState<string[]>(["src"]);
  const [activeFile, setActiveFile] = useState("src/train.js");
  const [openTabs, setOpenTabs] = useState([
    "src/train.js",
    "src/model.js",
    "package.json",
  ]);

  const [fileContents, setFileContentsState] =
    useState<FileContentsMap>(defaultFileContents);
  const [originalContents, setOriginalContentsState] =
    useState<FileContentsMap>(defaultFileContents);
  const fileContentsRef = useRef<FileContentsMap>(defaultFileContents);
  const originalContentsRef = useRef<FileContentsMap>(defaultFileContents);
  const fileContentsSyncTimerRef = useRef<number | null>(null);
  const [modifiedFiles, setModifiedFiles] = useState<Set<string>>(() =>
    buildModifiedFileSet(defaultFileContents, defaultFileContents),
  );

  const setFileContents = useCallback(
    (value: SetStateAction<FileContentsMap>) => {
      const next =
        typeof value === "function"
          ? (value as (prevState: FileContentsMap) => FileContentsMap)(
              fileContentsRef.current,
            )
          : value;
      fileContentsRef.current = next;
      setFileContentsState(next);
      setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
    },
    [],
  );

  const setOriginalContents = useCallback(
    (value: SetStateAction<FileContentsMap>) => {
      const next =
        typeof value === "function"
          ? (value as (prevState: FileContentsMap) => FileContentsMap)(
              originalContentsRef.current,
            )
          : value;
      originalContentsRef.current = next;
      setOriginalContentsState(next);
      setModifiedFiles(buildModifiedFileSet(fileContentsRef.current, next));
    },
    [],
  );

  // ── Editor state ──────────────────────────────────────────────────────────
  // Cursor position is reported to the parent (status bar) on every move, which happens at
  // typing/navigation frequency — tracking it as component state would re-render this entire
  // ~4000-line view (file tree, terminal, tabs, everything) on every keystroke, the same
  // drag-lag bug class fixed elsewhere in the Studio. A ref + direct callback avoids the
  // render entirely; only `currentLang` changing (switching files) needs an actual effect.
  const cursorPosRef = useRef({ line: 1, col: 1 });
  const [diagnosticCounts, setDiagnosticCounts] = useState({ errors: 0, warnings: 0 });
  const [formatterAvailable, setFormatterAvailable] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);

  // ── Terminal state ────────────────────────────────────────────────────────
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [activeTermTab, setActiveTermTab] = useState("Terminal");
  const [terminalLines, setTerminalLines] = useState<string[]>(["$ _"]);
  const [terminalInput, setTerminalInput] = useState("");
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistoryIndex, setTermHistoryIndex] = useState(-1);
  const [isRunning, setIsRunning] = useState(false);
  const termInputRef = useRef<HTMLInputElement>(null);

  // ── Python REPL state ─────────────────────────────────────────────────────
  const [replMode, setReplMode] = useState(false);
  const [replPendingBlock, setReplPendingBlock] = useState<string[]>([]);
  const [replContinuation, setReplContinuation] = useState(false);
  const [replHistory, setReplHistory] = useState<string[]>([]);
  const [replHistoryIndex, setReplHistoryIndex] = useState<number>(-1);

  // ── npm state ─────────────────────────────────────────────────────────────
  const [installedNpmPackages, setInstalledNpmPackages] = useState<PackageItem[]>([]);
  const [npmInstalling, setNpmInstalling] = useState(false);
  const [npmPackageInput, setNpmPackageInput] = useState("");

  // ── Training chart state ───────────────────────────────────────────────────
  const [trainingData, setTrainingData] = useState<EpochDataPoint[]>([]);
  const [showTrainingChart, setShowTrainingChart] = useState(false);

  // ── Output tab state (pure stdout/stderr, no prompts) ──────────────────────
  const [outputLines, setOutputLines] = useState<string[]>([]);

  // ── Runtimes ──────────────────────────────────────────────────────────────
  const {
    status: pyodideStatus,
    runCode: pyodideRunCode,
    installPackages: pyodideInstallPackages,
    checkSyntax: pyodideCheckSyntax,
    stop: stopPyodide,
    runtimeKind: pythonRuntimeKind,
    runtimeLabel: pythonRuntimeLabel,
  } = usePythonRuntime();
  // Mirrors pyodideStatus for the syntax-check listener registered once in
  // handlePrimaryMount, whose closure would otherwise see a stale value.
  const pyodideStatusRef = useRef(pyodideStatus);
  useEffect(() => {
    pyodideStatusRef.current = pyodideStatus;
  }, [pyodideStatus]);
  const {
    status: tfjsStatus,
    runCode: tfjsRunCode,
    resourceStats,
    stop: stopTFJS,
  } = useTFJS();
  const { runCode: jsSandboxRunCode, stop: stopJSSandbox } = useJSSandbox();
  // Tracks which runner started the in-flight run so the Stop button knows what to kill.
  const activeRunnerRef = useRef<"tfjs" | "pyodide" | "js" | null>(null);
  const {
    kind: gpuKind,
    info: gpuAdapterInfo,
    check: checkGPUAdapter,
  } = useGPUAdapter();

  useEffect(() => {
    if (resourceStats?.backend === "webgpu") {
      checkGPUAdapter();
    }
  }, [resourceStats?.backend, checkGPUAdapter]);

  // ── Search state ──────────────────────────────────────────────────────────
  const [searchQuery, setSearchQuery] = useState("");
  const [searchReplace, setSearchReplace] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [matchWholeWord, setMatchWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResults | null>(
    null,
  );
  const [collapsedSearchFiles, setCollapsedSearchFiles] = useState<Set<string>>(
    new Set(),
  );
  const [searchReplaceMode, setSearchReplaceMode] = useState(false);

  // ── Explorer rename / new ─────────────────────────────────────────────────
  const [renamingItem, setRenamingItem] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [newItemParent, setNewItemParent] = useState<string | null>(null);
  const [newItemType, setNewItemType] = useState<"file" | "folder">("file");
  const [newRootItemType, setNewRootItemType] = useState<"file" | "folder" | null>(null);
  const [newItemName, setNewItemName] = useState("");

  // ── Monaco refs ───────────────────────────────────────────────────────────
  const primaryEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const splitEditorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const runIntervalRef = useRef<number | null>(null);

  const syncEditorBuffers = useCallback((): FileContentsMap => {
    if (fileContentsSyncTimerRef.current) {
      clearTimeout(fileContentsSyncTimerRef.current);
      fileContentsSyncTimerRef.current = null;
    }

    let next = fileContentsRef.current;
    const primaryValue = primaryEditorRef.current?.getValue?.();
    if (
      activeFile &&
      typeof primaryValue === "string" &&
      next[activeFile] !== primaryValue
    ) {
      next = { ...next, [activeFile]: primaryValue };
    }

    const splitValue = splitEditorRef.current?.getValue?.();
    if (
      splitFile &&
      typeof splitValue === "string" &&
      next[splitFile] !== splitValue
    ) {
      next = { ...next, [splitFile]: splitValue };
    }

    fileContentsRef.current = next;
    setFileContentsState(next);
    setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
    return next;
  }, [activeFile, splitFile]);

  const scheduleEditorStateSync = useCallback(() => {
    if (fileContentsSyncTimerRef.current) {
      clearTimeout(fileContentsSyncTimerRef.current);
    }
    fileContentsSyncTimerRef.current = window.setTimeout(() => {
      const next = { ...fileContentsRef.current };
      fileContentsRef.current = next;
      setFileContentsState(next);
      setModifiedFiles(buildModifiedFileSet(next, originalContentsRef.current));
      fileContentsSyncTimerRef.current = null;
    }, 500);
  }, []);

  const updateEditorBuffer = useCallback(
    (fileName: string, value: string) => {
      fileContentsRef.current = {
        ...fileContentsRef.current,
        [fileName]: value,
      };
      const isNowModified = value !== originalContentsRef.current[fileName];
      setModifiedFiles((prev) => {
        if (prev.has(fileName) === isNowModified) return prev;
        const next = new Set(prev);
        if (isNowModified) next.add(fileName);
        else next.delete(fileName);
        return next;
      });
      scheduleEditorStateSync();
    },
    [scheduleEditorStateSync],
  );

  const languageMap = useMemo(() => buildLanguageMap(fileTree), [fileTree]);
  const currentLang =
    extToLang[activeFile.split(".").pop() || ""] || "Plain Text";
  // Read from the cursor-move handler below (registered once at Monaco mount) instead of
  // closing over `currentLang` directly, which would go stale after the first file switch.
  const currentLangRef = useRef(currentLang);
  useEffect(() => {
    currentLangRef.current = currentLang;
  }, [currentLang]);
  const isModified = useCallback(
    (name: string) => modifiedFiles.has(name),
    [modifiedFiles],
  );
  useEffect(() => {
    const s = loadSession();
    if (!s) return;
    setProjectOpened(true);
    setCurrentProjectId(s.id || null);
    setProjectName(s.projectName);
    setFileTree(s.fileTree);
    setExpandedFolders(s.expandedFolders);
    setActiveFile(s.activeFile);
    setOpenTabs(s.openTabs);
    setFileContents(s.fileContents);
    setOriginalContents(s.fileContents);
  }, []);

  // ── Reconnect to a previously-picked disk folder ───────────────────────────
  // A directory handle persisted by openFolder()/loadTemplate() (lib/idb/diskHandles.ts) can
  // outlive a reload, but the File System Access API generally still requires a user gesture
  // to re-grant permission — queryPermission() alone never prompts. If it's still granted (the
  // common case within one browser session/profile), reconnect silently; otherwise show a
  // one-click "Reconnect" toast whose action handler is a real click, so requestPermission()
  // there is allowed to prompt. Deliberately does NOT re-scan the folder and replace
  // fileTree/fileContents in either case — the session-restore effect above already has
  // *some* copy of the content in memory (possibly with unsaved edits made since reload), and
  // overwriting it here risks silently discarding that work. Reconnecting only re-attaches the
  // handle so the existing save/autosave path (writeFileToDisk) starts writing to disk again;
  // it does not pull disk state back into memory.
  useEffect(() => {
    if (!currentProjectId) return;
    if (rootDirHandleRef.current) return; // already connected this session (e.g. openFolder())
    if (typeof window === "undefined" || !("showDirectoryPicker" in window)) return;

    let cancelled = false;

    const attach = (handle: FileSystemDirectoryHandle) => {
      if (cancelled) return;
      rootDirHandleRef.current = handle;
      setHasDiskAccess(true);
      diskAccessLostWarnedRef.current = false;
      toast.success(`Reconnected to "${handle.name}" — changes will save to disk again.`);
    };

    void (async () => {
      const handle = await getDiskHandle(currentProjectId).catch(() => null);
      if (cancelled || !handle) return;

      try {
        const permission = await (handle as PermissionedDirectoryHandle).queryPermission?.({ mode: "readwrite" });
        if (permission === "granted") {
          attach(handle);
          return;
        }
      } catch {
        // A stale/unresolvable handle can throw here — fall through to the manual prompt
        // rather than silently giving up on reconnecting at all.
      }
      if (cancelled) return;

      toast(`Reconnect to "${handle.name}"?`, {
        description:
          "This project was opened from a folder on your computer. Reconnect to resume saving changes there.",
        duration: Infinity,
        action: {
          label: "Reconnect",
          onClick: () => {
            void (async () => {
              try {
                const granted = await (handle as PermissionedDirectoryHandle).requestPermission?.({ mode: "readwrite" });
                if (granted === "granted") {
                  attach(handle);
                } else {
                  toast.info("Permission not granted — this project will stay browser-only for now.");
                }
              } catch (e) {
                toast.error("Couldn't reconnect to this project's folder", {
                  description: e instanceof Error ? e.message : String(e),
                });
              }
            })();
          },
        },
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [currentProjectId]);

  // ── Generated code from Model Builder ────────────────────────────────────
  useEffect(() => {
    if (generatedCode) {
      const { filename, code } = generatedCode;
      setFileContents((prev) => ({ ...prev, [filename]: code }));
      // Checked against the tabs as they are when this applies: a session restored in the
      // meantime may already have the file open.
      setOpenTabs((prev) => (prev.includes(filename) ? prev : [...prev, filename]));
      setActiveFile(filename);
      setProjectOpened(true);
    }
  }, [generatedCode]);

  // ── Code-based TF.js resource estimation ──────────────────────────────────
  const codeEstimate = useMemo<ModelEstimate | null>(() => {
    const code = fileContents[activeFile] || "";
    const hasTF =
      code.includes("@tensorflow/tfjs") ||
      code.includes("require('@tensorflow") ||
      code.includes('require("@tensorflow');
    if (!hasTF) return null;
    const est = estimateFromCode(code);
    return est.totalParams > 0 ? est : null;
  }, [fileContents, activeFile]);

  useEffect(() => {
    onModelEstimate?.(codeEstimate);
  }, [codeEstimate, onModelEstimate]);

  // Fires on mount and whenever the active file's language changes (switching tabs) — the
  // per-keystroke cursor-move case is reported directly from the Monaco callback below instead,
  // without going through component state/a render.
  useEffect(() => {
    onCursorChange?.({
      line: cursorPosRef.current.line,
      col: cursorPosRef.current.col,
      language: currentLang,
    });
  }, [currentLang, onCursorChange]);

  // Real Monaco diagnostics for the active model — reads whatever markers
  // Monaco's own language services (or the pyodide-syntax check below)
  // actually produced, instead of a hardcoded count.
  const computeEditorStatus = useCallback(() => {
    const editor = primaryEditorRef.current;
    const monaco = getMonacoInstance();
    const model = editor?.getModel?.();
    if (!editor || !monaco || !model) return;
    const markers = monaco.editor.getModelMarkers({ resource: model.uri });
    let errors = 0;
    let warnings = 0;
    for (const m of markers) {
      if (m.severity === monaco.MarkerSeverity.Error) errors++;
      else if (m.severity === monaco.MarkerSeverity.Warning) warnings++;
    }
    setDiagnosticCounts({ errors, warnings });
    setFormatterAvailable(isFormatterAvailable(model.getLanguageId()));
  }, []);

  // Switching tabs attaches a different model whose existing markers (if any)
  // won't otherwise trigger onDidChangeMarkers, so recompute on every switch too.
  useEffect(() => {
    computeEditorStatus();
  }, [activeFile, computeEditorStatus]);

  useEffect(() => {
    onEditorStatusChange?.({ ...diagnosticCounts, formatterAvailable });
  }, [diagnosticCounts, formatterAvailable, onEditorStatusChange]);

  const performCloseProject = useCallback(() => {
    const latestContents = syncEditorBuffers();
    // Save current session before closing so recent tab is up-to-date
    persistSession({
      id: currentProjectId || undefined,
      projectName,
      fileTree,
      fileContents: latestContents,
      openTabs,
      activeFile,
      expandedFolders,
    });
    // Reconciles chunk 3's per-project blobs/ directory (the one applyRecipe's transform outputs
    // and any other putBlob-backed writes land in) in the background — closing isn't deleting, so
    // this only removes blobs that already lost every reference, never anything still in use.
    // Best-effort and silent: closeProject shouldn't surface storage-cleanup errors to the user.
    if (currentProjectId) {
      enqueueGcJob({ projectId: currentProjectId, kind: "gc", title: "Reconcile transform storage on close", input: {} });
    }
    // Reset all project state
    setProjectOpened(false);
    setCurrentProjectId(null);
    setActiveProjectId(null);
    setProjectName("my-project");
    setFileTree(INITIAL_FILE_TREE);
    setFileContents(defaultFileContents);
    setOriginalContents(defaultFileContents);
    setOpenTabs(["src/train.js"]);
    setActiveFile("src/train.js");
    setExpandedFolders(["src"]);
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    toast.info("Project closed — recent projects preserved");
  }, [
    activeFile,
    currentProjectId,
    enqueueGcJob,
    expandedFolders,
    fileTree,
    openTabs,
    projectName,
    setFileContents,
    setOriginalContents,
    syncEditorBuffers,
  ]);
  // Closing the project stops a pipeline running in it, so that is asked about first.
  const closeProject = useCallback(() => {
    void confirmLeaveProject(currentProjectId).then((proceed) => {
      if (proceed) performCloseProject();
    });
  }, [currentProjectId, performCloseProject]);

  // ── Studio custom events ──────────────────────────────────────────────────
  useEffect(() => {
    const onSave = () => saveFile();
    const onSaveAll = () => saveAllFiles();
    const onRun = () => runActiveFile();
    // Model Builder supplies the exact freshly generated source here, avoiding a render/effect
    // race between changing generated_model.js ↔ generated_model.py and pressing Train.
    const onRunGeneratedCode = (event: Event) => {
      if (isRunning || activeRunnerRef.current) {
        toast.info("A run is already in progress.");
        return;
      }
      const detail = (event as CustomEvent).detail as { code?: unknown; filename?: unknown; dataset?: RunDataset | null; extras?: RunExtras } | undefined;
      if (typeof detail?.code !== "string" || typeof detail.filename !== "string") return;
      const extension = detail.filename.split(".").pop()?.toLowerCase();
      if (extension === "py") {
        setReplMode(false);
        runPythonCode(detail.code, `python ${detail.filename}`, detail.filename, detail.dataset);
        return;
      }
      if (extension === "js" || extension === "jsx" || extension === "ts" || extension === "tsx") {
        runTFJSCode(detail.code, `node ${detail.filename}`, extension === "ts" || extension === "tsx", detail.filename, detail.dataset, detail.extras);
      }
    };
    const onToggleTerm = () => setTerminalOpen((p) => !p);
    const onClear = () => setTerminalLines(["$ _"]);
    const onSplit = () => {
      setSplitMode((p) => !p);
      setSplitFile(
        (prev) => prev || openTabs.find((t) => t !== activeFile) || activeFile,
      );
    };
    const onNewFile = () => {
      setNewItemParent(null);
      setNewItemType("file");
      setNewRootItemType("file");
      setNewItemName("");
    };
    const onNewFolder = () => {
      setNewItemParent(null);
      setNewItemType("folder");
      setNewRootItemType("folder");
      setNewItemName("");
    };
    const onCloseTab = () => {
      const newTabs = openTabs.filter((t) => t !== activeFile);
      setOpenTabs(newTabs);
      setActiveFile(newTabs[newTabs.length - 1] || "");
    };
    // External modules (quick-open, source control) ask to open a file
    const onOpenFileEvt = (e: Event) => {
      const path = (e as CustomEvent).detail?.path;
      if (path && fileContents[path] !== undefined) openFile(path);
    };
    // Deployment / BuilderCanvas ask for the project's saved models +
    // checkpoints — this editor is the sole owner of rootDirHandleRef, so it
    // answers by rescanning disk and publishing the result into the shared store.
    const onRequestSavedModels = async () => {
      takePendingEditorRequests();
      if (!rootDirHandleRef.current) {
        publishSavedModels([]);
        return;
      }
      const models = await listSavedModels(rootDirHandleRef.current);
      publishSavedModels(models);
    };
    // Deployment asks for one specific model's full artifact (incl. weights) to load it
    const onRequestModelArtifact = async (e: Event) => {
      takePendingEditorRequests();
      const path = (e as CustomEvent).detail?.path as string | undefined;
      if (!path) return;
      const file = rootDirHandleRef.current
        ? await readModelArtifact(rootDirHandleRef.current, path)
        : null;
      publishModelArtifact(path, file);
    };
    // Fine-Tune runs training in its own TF.js worker instance (independent
    // onMetrics/chart), but still needs the real models/checkpoints dir
    // handles from here to persist a result the same way any other run does.
    const onRequestDiskHandles = async () => {
      takePendingEditorRequests();
      publishDiskHandles(await getOrCreateModelDirs());
    };
    // Project assets are serializable; mirror the browser manifest to the
    // project folder without giving other modules access to the directory handle.
    const onWriteProjectManifest = async (e: Event) => {
      const project = (e as CustomEvent).detail?.project as
        | { id?: string }
        | undefined;
      if (!project?.id || project.id !== getActiveProjectId() || !rootDirHandleRef.current) {
        return;
      }
      try {
        const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(
          ".dlway",
          { create: true },
        );
        const manifestHandle = await metadataDir.getFileHandle("project.json", {
          create: true,
        });
        const writable = await manifestHandle.createWritable();
        await writable.write(JSON.stringify(project, null, 2));
        await writable.close();
      } catch {
        // Browser permissions can be revoked after a folder is opened. The
        // browser-backed manifest remains the fallback in that case.
      }
    };
    // Dashboard visualizations are serializable too; mirror them to their own
    // file under .dlway/visualizations/ the same way the project manifest is
    // mirrored to .dlway/project.json above — see lib/dashboard-store.ts.
    const onWriteVisualization = async (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { projectId?: string; fileName?: string; content?: string }
        | undefined;
      const fileName = detail?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
      if (!detail?.projectId || detail.projectId !== getActiveProjectId() || !fileName || detail.content == null || !rootDirHandleRef.current) {
        return;
      }
      try {
        const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(
          ".dlway",
          { create: true },
        );
        const visualsDir = await metadataDir.getDirectoryHandle("visualizations", {
          create: true,
        });
        const fileHandle = await visualsDir.getFileHandle(fileName, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        await writable.write(detail.content);
        await writable.close();
      } catch {
        // Browser permissions can be revoked after a folder is opened. The
        // browser-backed project asset remains the fallback in that case.
      }
    };
    // PrepFlow materializations at/above DATASET_DISK_PERSIST_THRESHOLD_BYTES are mirrored to
    // .dlway/datasets/<projectId>/ on disk, same idiom as onWriteVisualization above — see
    // lib/dataHub/materialize.ts. OPFS (blobKey) remains the store reads go through; this is a
    // best-effort backup copy, so failures here are silent.
    const onWriteDataset = async (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { projectId?: string; fileName?: string; blob?: Blob }
        | undefined;
      const projectId = detail?.projectId?.replace(/[^a-zA-Z0-9._-]/g, "_");
      const fileName = detail?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
      if (!projectId || !fileName || !detail?.blob || !rootDirHandleRef.current) {
        return;
      }
      try {
        const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(
          ".dlway",
          { create: true },
        );
        const datasetsDir = await metadataDir.getDirectoryHandle("datasets", {
          create: true,
        });
        const projectDir = await datasetsDir.getDirectoryHandle(projectId, {
          create: true,
        });
        const fileHandle = await projectDir.getFileHandle(fileName, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        // Stream rather than buffer — materialized datasets can be large (see storeBlob in
        // lib/dataHub/storage.ts, which this mirrors).
        await detail.blob.stream().pipeTo(writable);
      } catch {
        // Browser permissions can be revoked after a folder is opened. OPFS remains the
        // authoritative copy either way.
      }
    };
    // Symmetric cleanup for the mirror above — fired when a materialized dataset with a
    // diskPath is deleted (DataHub.tsx::removeFile). Without this, deleting a large
    // materialized dataset would leave its disk file behind forever even though its OPFS blob
    // and project asset are gone.
    const onDeleteDataset = async (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { projectId?: string; fileName?: string }
        | undefined;
      const projectId = detail?.projectId?.replace(/[^a-zA-Z0-9._-]/g, "_");
      const fileName = detail?.fileName?.replace(/[^a-zA-Z0-9._-]/g, "_");
      if (!projectId || !fileName || !rootDirHandleRef.current) return;
      try {
        const metadataDir = await rootDirHandleRef.current.getDirectoryHandle(
          ".dlway",
          { create: true },
        );
        const datasetsDir = await metadataDir.getDirectoryHandle("datasets", {
          create: true,
        });
        const projectDir = await datasetsDir.getDirectoryHandle(projectId, {
          create: true,
        });
        await projectDir.removeEntry(fileName);
      } catch {
        // Already gone, or permissions revoked — nothing else to do.
      }
    };
    // Source control applies file changes (checkout / discard / pull)
    const onApplyChanges = async (e: Event) => {
      const { files, deletions, projectId, skipDisk, acknowledge } = (e as CustomEvent).detail as {
        files: Record<string, string>;
        deletions?: string[];
        projectId?: string; skipDisk?: boolean; acknowledge?: (error?: string) => void;
      };
      if (projectId && projectId !== getActiveProjectId()) { acknowledge?.("Destination project changed."); return; }
      try {
      let tree = fileTree;
      const nextContents = { ...fileContents };
      const nextOriginals = { ...originalContents };
      for (const [path, content] of Object.entries(files || {})) {
        nextContents[path] = content;
        nextOriginals[path] = content;
        tree = addPathToTree(tree, path);
        if (!skipDisk && rootDirHandleRef.current && !await writeFileToDisk(path, content)) throw new Error(`Failed to save ${path} to disk.`);
      }
      for (const path of deletions || []) {
        delete nextContents[path];
        delete nextOriginals[path];
        tree = removePathFromTree(tree, path);
        if (!skipDisk && rootDirHandleRef.current && !await deleteFromDisk(path)) throw new Error(`Failed to delete ${path} from disk.`);
      }
      if (projectId && projectId !== getActiveProjectId()) throw new Error("Destination project changed while saving.");
      setFileTree(tree);
      setFileContents(nextContents);
      setOriginalContents(nextOriginals);
      setOpenTabs((prev) => prev.filter((t) => nextContents[t] !== undefined));
      if (nextContents[activeFile] === undefined) {
        const remaining = openTabs.filter(
          (t) => t !== activeFile && nextContents[t] !== undefined,
        );
        setActiveFile(
          remaining[remaining.length - 1] || Object.keys(nextContents)[0] || "",
        );
      }
      acknowledge?.();
      } catch (error) { acknowledge?.(error instanceof Error ? error.message : "File application failed."); }
    };

    window.addEventListener("studio:saveFile", onSave);
    window.addEventListener("studio:saveAll", onSaveAll);
    window.addEventListener("studio:runCode", onRun);
    window.addEventListener("studio:runGeneratedCode", onRunGeneratedCode);
    window.addEventListener("studio:toggleTerminal", onToggleTerm);
    window.addEventListener("studio:clearTerminal", onClear);
    window.addEventListener("studio:toggleSplit", onSplit);
    window.addEventListener("studio:newFile", onNewFile);
    window.addEventListener("studio:newFolder", onNewFolder);
    window.addEventListener("studio:closeTab", onCloseTab);
    window.addEventListener("studio:openFile", onOpenFileEvt);
    window.addEventListener("studio:applyFileChanges", onApplyChanges);
    window.addEventListener("studio:closeProject", closeProject);
    window.addEventListener("studio:requestSavedModels", onRequestSavedModels);
    window.addEventListener(
      "studio:requestModelArtifact",
      onRequestModelArtifact,
    );
    window.addEventListener("studio:requestDiskHandles", onRequestDiskHandles);
    window.addEventListener(
      "studio:writeProjectManifest",
      onWriteProjectManifest,
    );
    window.addEventListener("studio:writeVisualization", onWriteVisualization);
    window.addEventListener("studio:writeDataset", onWriteDataset);
    window.addEventListener("studio:deleteDataset", onDeleteDataset);
    // What was asked for while this editor was not listening (it mounts on first need).
    const pending = takePendingEditorRequests();
    if (pending.models) void onRequestSavedModels();
    if (pending.handles) void onRequestDiskHandles();
    for (const path of pending.artifacts) void onRequestModelArtifact(new CustomEvent("studio:requestModelArtifact", { detail: { path } }));
    return () => {
      window.removeEventListener("studio:saveFile", onSave);
      window.removeEventListener("studio:saveAll", onSaveAll);
      window.removeEventListener("studio:runCode", onRun);
      window.removeEventListener("studio:runGeneratedCode", onRunGeneratedCode);
      window.removeEventListener("studio:toggleTerminal", onToggleTerm);
      window.removeEventListener("studio:clearTerminal", onClear);
      window.removeEventListener("studio:toggleSplit", onSplit);
      window.removeEventListener("studio:newFile", onNewFile);
      window.removeEventListener("studio:newFolder", onNewFolder);
      window.removeEventListener("studio:closeTab", onCloseTab);
      window.removeEventListener("studio:openFile", onOpenFileEvt);
      window.removeEventListener("studio:applyFileChanges", onApplyChanges);
      window.removeEventListener("studio:closeProject", closeProject);
      window.removeEventListener(
        "studio:requestSavedModels",
        onRequestSavedModels,
      );
      window.removeEventListener(
        "studio:requestModelArtifact",
        onRequestModelArtifact,
      );
      window.removeEventListener("studio:requestDiskHandles", onRequestDiskHandles);
      window.removeEventListener(
        "studio:writeProjectManifest",
        onWriteProjectManifest,
      );
      window.removeEventListener("studio:writeVisualization", onWriteVisualization);
      window.removeEventListener("studio:writeDataset", onWriteDataset);
      window.removeEventListener("studio:deleteDataset", onDeleteDataset);
    };
  }, [
    openTabs,
    activeFile,
    fileContents,
    originalContents,
    fileTree,
    currentProjectId,
    pythonRuntimeKind,
    pyodideStatus,
    tfjsStatus,
    sharedDataset,
    activeSource,
    isRunning,
  ]);

  // A list of the project's models that was asked for before the folder was connected (a reload
  // reconnects it a moment after the editor mounts, and a folder can be opened at any time) is
  // answered again once it is.
  useEffect(() => {
    if (!hasDiskAccess || !savedModelsWatched()) return;
    void (async () => {
      if (rootDirHandleRef.current) publishSavedModels(await listSavedModels(rootDirHandleRef.current));
    })();
  }, [hasDiskAccess]);

  // ─── Global keyboard shortcuts ────────────────────────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        saveFile();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "j") {
        e.preventDefault();
        setTerminalOpen((p) => !p);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "r") {
        e.preventDefault();
        runActiveFile();
      }
      // Ctrl+W closes the active editor tab instead of the browser tab.
      // (Chrome reserves Ctrl+W at the browser level; this works in Firefox,
      // installed PWAs, and Electron. The beforeunload guard below protects
      // unsaved work in browsers where Ctrl+W cannot be intercepted.)
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "w"
      ) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("studio:closeTab"));
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "q"
      ) {
        e.preventDefault();
        closeProject();
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key === "\\"
      ) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("studio:toggleSplit"));
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key === "Q"
      ) {
        e.preventDefault();
        closeProject();
      }

      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key === "\\"
      ) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("studio:toggleSplit"));
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeFile, fileContents, closeProject]);

  // ─── Warn before leaving with unsaved changes (or mid-training) ──────────
  // This can only warn, not save — beforeunload handlers must stay
  // synchronous, and a checkpoint write is an async round trip through the
  // TF.js worker (createWritable/write/close) that isn't guaranteed to finish
  // before the page actually unloads. Checkpoint cadence bounds the loss, not
  // a guaranteed last write.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (
        modifiedFiles.size > 0 ||
        (isRunning && activeRunnerRef.current === "tfjs")
      ) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [modifiedFiles, isRunning]);

  // ─── Mirror file state into the shared workspace store ───────────────────
  useEffect(() => {
    publishWorkspace({
      projectId: getActiveProjectId(),
      projectName,
      projectOpened,
      files: fileContents,
      originals: originalContents,
      hasDiskAccess,
    });
  }, [
    projectName,
    projectOpened,
    fileContents,
    originalContents,
    hasDiskAccess,
  ]);

  // ─── Persist session to localStorage (debounced) ──────────────────────────
  useEffect(() => {
    if (!projectOpened) return;
    const t = setTimeout(() => {
      persistSession({
        id: currentProjectId || undefined,
        projectName,
        fileTree,
        fileContents,
        openTabs,
        activeFile,
        expandedFolders,
      });
    }, 800);
    return () => clearTimeout(t);
  }, [
    projectOpened,
    projectName,
    fileTree,
    fileContents,
    openTabs,
    activeFile,
    expandedFolders,
    currentProjectId,
  ]);

  useEffect(() => {
    return () => {
      if (runIntervalRef.current) clearInterval(runIntervalRef.current);
      if (fileContentsSyncTimerRef.current) {
        clearTimeout(fileContentsSyncTimerRef.current);
      }
    };
  }, []);

  // ─── Project open via File System Access API ──────────────────────────────
  // ─── Recursive directory scanner ─────────────────────────────────────────
  const scanDirectory = async (
    dirHandle: any,
    basePath: string,
    contents: Record<string, string>,
  ): Promise<FileItem[]> => {
    const items: FileItem[] = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (
        name.startsWith(".") ||
        name === "node_modules" ||
        name === "__pycache__"
      )
        continue;
      const fullPath = basePath ? `${basePath}/${name}` : name;
      if ((handle as any).kind === "file") {
        const file = await (handle as any).getFile();
        const text = await file.text().catch(() => "");
        items.push({
          name: fullPath,
          type: "file",
          language: guessLanguage(name),
        });
        contents[fullPath] = text;
      } else {
        const children = await scanDirectory(handle, fullPath, contents);
        items.push({ name: fullPath, type: "folder", children });
      }
    }
    // Sort: folders first, then files, alphabetically
    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return items;
  };

  const EMPTY_BOILERPLATE_CONTENTS: Record<string, string> = {
    "index.js": `// Start coding here\nconsole.log('Hello, World!');\n`,
    "package.json": `{\n  "name": "my-project",\n  "version": "1.0.0"\n}\n`,
  };
  const EMPTY_BOILERPLATE_TREE: FileItem[] = [
    { name: "index.js", type: "file", language: "javascript" },
    { name: "package.json", type: "file", language: "json" },
  ];

  // ─── Disk I/O via File System Access API ──────────────────────────────────
  // The File System Access API throws these when the handle it was given no longer resolves to
  // a real, permitted directory — the folder was deleted/moved/renamed outside the browser, its
  // drive was unmounted, or the permission grant was revoked. Any other error (a transient I/O
  // failure, quota, etc.) doesn't mean the connection itself is gone, so it's left to the
  // caller's own handling.
  const isDirectoryGoneError = (e: unknown): boolean =>
    e instanceof DOMException &&
    (e.name === "NotFoundError" || e.name === "NotAllowedError" || e.name === "InvalidStateError");

  // Shared by every disk op below: on first detecting the folder is gone, drops the stale handle
  // (so later ops fail fast via the `!rootDirHandleRef.current` guards instead of re-triggering
  // this same failure) and warns once — not once per failed autosave keystroke. The project stays
  // open with whatever's in memory; only disk persistence stops.
  const handleDiskAccessLost = useCallback((e: unknown): boolean => {
    if (!isDirectoryGoneError(e) || !rootDirHandleRef.current) return false;
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    if (!diskAccessLostWarnedRef.current) {
      diskAccessLostWarnedRef.current = true;
      toast.error("Lost access to this project's folder", {
        description:
          "It may have been moved, deleted, or unmounted outside the browser. Your work is still here in the editor, but changes won't be saved to disk until you reopen the folder.",
        duration: 10000,
      });
    }
    return true;
  }, []);

  const getParentDirHandle = async (path: string, create = true) => {
    // ← default true
    const root = rootDirHandleRef.current;
    if (!root) return null;
    const parts = path.split("/");
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir = await dir.getDirectoryHandle(parts[i], { create }); // always create
    }
    return dir;
  };

  const writeFileToDisk = useCallback(
    async (path: string, content: string): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        const dir = await getParentDirHandle(path, true);
        const fileHandle = await dir.getFileHandle(path.split("/").pop()!, {
          create: true,
        });
        const writable = await fileHandle.createWritable();
        await writable.write(content);
        await writable.close();
        return true;
      } catch (e) {
        if (!handleDiskAccessLost(e)) console.error(`Failed to write ${path} to disk:`, e);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  const deleteFromDisk = useCallback(
    async (path: string, recursive = false): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        const dir = await getParentDirHandle(path);
        if (!dir) return false;
        await dir.removeEntry(path.split("/").pop()!, { recursive });
        return true;
      } catch (e) {
        handleDiskAccessLost(e);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  const createFolderOnDisk = useCallback(
    async (path: string): Promise<boolean> => {
      try {
        if (!rootDirHandleRef.current) return false;
        let dir = rootDirHandleRef.current;
        for (const part of path.split("/")) {
          dir = await dir.getDirectoryHandle(part, { create: true });
        }
        return true;
      } catch (e) {
        handleDiskAccessLost(e);
        return false;
      }
    },
    [handleDiskAccessLost],
  );

  // Resolves (creating if needed) the project's models/ and checkpoints/
  // directory handles for a training run. Returns null when no project
  // folder is open — callers must not silently fall back to browser storage
  // (IndexedDB) for these; the only persistence target is the real disk.
  const getOrCreateModelDirs =
    useCallback(async (): Promise<DiskHandles | null> => {
      if (!rootDirHandleRef.current) return null;
      try {
        const modelsDirHandle =
          await rootDirHandleRef.current.getDirectoryHandle("models", {
            create: true,
          });
        const checkpointsDirHandle =
          await rootDirHandleRef.current.getDirectoryHandle("checkpoints", {
            create: true,
          });
        return { modelsDirHandle, checkpointsDirHandle };
      } catch (e) {
        if (!handleDiskAccessLost(e)) {
          console.error("Failed to resolve models/checkpoints directories:", e);
        }
        return null;
      }
    }, [handleDiskAccessLost]);

  // ─── Save a browser-only project to a folder ───────────────────────────────
  // A project made without a folder (the prompt was skipped, or this browser has none) lives in the
  // browser's storage. This gives it a folder afterwards: the person picks where, a project folder is
  // made there, every file is written into it, and from then on saves go to disk as well.
  const connectFolder = useCallback(
    async (projectId: string, name: string) => {
      if (!canSaveToFolder()) {
        toast.info("This browser can't save to a folder", { description: NO_FOLDER_SUPPORT_EXPLANATION });
        return;
      }
      try {
        const parentDir = await (window as unknown as { showDirectoryPicker(options: { mode: "readwrite" }): Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: "readwrite" });
        let projectDir: FileSystemDirectoryHandle | null = null;
        try {
          projectDir = await parentDir.getDirectoryHandle(name);
        } catch {
          /* not there yet — made below */
        }
        if (projectDir) {
          // Never write into a folder that already has things in it: its files could be overwritten.
          const first = await (projectDir as unknown as { values(): AsyncIterableIterator<unknown> }).values().next();
          if (!first.done) {
            toast.error(`"${name}" already exists in that location`, {
              description: "It already has files in it, so nothing was written. Choose a different location, or open that folder with the Open Folder button instead.",
              duration: 12000,
            });
            return;
          }
        } else {
          projectDir = await parentDir.getDirectoryHandle(name, { create: true });
        }
        rootDirHandleRef.current = projectDir;
        setHasDiskAccess(true);
        diskAccessLostWarnedRef.current = false;
        void putDiskHandle(projectId, projectDir).catch(() => {});
        const files = syncEditorBuffers();
        let failed = 0;
        for (const [path, content] of Object.entries(files)) {
          if (!(await writeFileToDisk(path, content))) failed++;
        }
        setOriginalContents({ ...files });
        if (failed > 0) {
          toast.error(`${failed} file${failed === 1 ? "" : "s"} couldn't be written`, { description: "The folder is connected; save the files again to retry." });
        } else {
          toast.success(`Saved "${name}" to a folder`, { description: `The project is now in "${projectDir.name}" on your computer, and changes you save are written there.` });
        }
      } catch (e: unknown) {
        if (e instanceof DOMException && e.name === "AbortError") return;
        toast.error("Couldn't use that folder", { description: e instanceof Error ? e.message : String(e) });
      }
    },
    [syncEditorBuffers, writeFileToDisk, setOriginalContents],
  );
  useEffect(() => {
    connectFolderRef.current = connectFolder;
    return () => {
      connectFolderRef.current = null;
    };
  }, [connectFolder]);

  const openFolder = async () => {
    if (!(await confirmLeaveProject(currentProjectId))) return;
    if ("showDirectoryPicker" in window) {
      try {
        const dir = await (window as any).showDirectoryPicker({
          mode: "readwrite",
        });
        const contents: Record<string, string> = {};
        let manifestProjectId: string | null = null;
        try {
          const metadataDir = await dir.getDirectoryHandle(".dlway");
          const manifestHandle =
            await metadataDir.getFileHandle("project.json");
          const manifestFile = await manifestHandle.getFile();
          manifestProjectId =
            importProjectManifest(await manifestFile.text())?.id || null;
        } catch {
          // Existing folders are allowed to have no DLWAY metadata yet.
        }
        const tree = await scanDirectory(dir, "", contents);
        const projectId = manifestProjectId || createProjectId(dir.name);
        rootDirHandleRef.current = dir;
        setHasDiskAccess(true);
        diskAccessLostWarnedRef.current = false;
        setCurrentProjectId(projectId);
        setActiveProjectId(projectId);
        // Best-effort — lets a later session silently reconnect (if permission is still
        // granted) or offer a one-click "Reconnect" prompt instead of forcing a re-pick.
        // See the reconnect effect below and lib/idb/diskHandles.ts.
        void putDiskHandle(projectId, dir).catch(() => {});
        saveProject(ensureProject(projectId, dir.name));
        if (Object.keys(contents).length > 0) {
          setFileTree(tree);
          setFileContents(contents); // REPLACE, not merge
          setOriginalContents({ ...contents }); // Track as saved
          setProjectName(dir.name);
          const firstFile =
            Object.entries(contents).find(
              ([, v]) => v.trim().length > 0,
            )?.[0] ??
            Object.keys(contents)[0] ??
            "";
          if (firstFile) {
            setActiveFile(firstFile);
            setOpenTabs([firstFile]);
          }
          // Expand top-level folders
          const topFolders = tree
            .filter((f) => f.type === "folder")
            .map((f) => f.name);
          setExpandedFolders(topFolders);
          setProjectOpened(true);
          saveRecentProject("folder", dir.name, projectId);
          toast.success(
            `Opened folder: ${dir.name} (${Object.keys(contents).length} files)`,
          );
        } else {
          // Empty folder → show boilerplate as unsaved
          setFileTree(EMPTY_BOILERPLATE_TREE);
          setFileContents(EMPTY_BOILERPLATE_CONTENTS);
          setOriginalContents({}); // Leave empty so boilerplate shows as unsaved
          setProjectName(dir.name);
          setActiveFile("index.js");
          setOpenTabs(["index.js"]);
          setProjectOpened(true);
          saveRecentProject("folder", dir.name, projectId);
          toast.info(
            `Empty folder "${dir.name}" — starter files added (unsaved)`,
          );
        }
      } catch (e: any) {
        if (e.name !== "AbortError") {
          folderInputRef.current?.click();
        }
      }
    } else {
      folderInputRef.current?.click();
    }
  };

  const openFiles = () => {
    fileInputRef.current?.click();
  };

  const handleFolderInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    if (!(await confirmLeaveProject(currentProjectId))) return;
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    const contents: Record<string, string> = {};
    const firstRelativePath = (Array.from(fileList)[0] as any)
      .webkitRelativePath as string | undefined;
    const uploadedRootName =
      firstRelativePath?.split("/")[0] || "uploaded-project";
    const projectId = createProjectId(uploadedRootName);
    setCurrentProjectId(projectId);
    setActiveProjectId(projectId);

    // Build a proper nested tree from webkitRelativePath
    const rootChildren: FileItem[] = [];
    const folderMap = new Map<string, FileItem>();

    for (const file of Array.from(fileList)) {
      const relativePath = (file as any).webkitRelativePath || file.name;
      const parts = relativePath.split("/");
      // Skip the root folder name (first part from webkitRelativePath)
      const pathParts = parts.length > 1 ? parts.slice(1) : parts;
      const filePath = pathParts.join("/");

      if (
        filePath.startsWith(".") ||
        filePath.includes("node_modules") ||
        filePath.includes("__pycache__")
      )
        continue;

      const text = await file.text().catch(() => "");
      contents[filePath] = text;

      let currentChildren = rootChildren;
      for (let i = 0; i < pathParts.length - 1; i++) {
        const folderPath = pathParts.slice(0, i + 1).join("/");
        let folder = folderMap.get(folderPath);
        if (!folder) {
          folder = { name: folderPath, type: "folder", children: [] };
          folderMap.set(folderPath, folder);
          currentChildren.push(folder);
        }
        currentChildren = folder.children!;
      }
      currentChildren.push({
        name: filePath,
        type: "file",
        language: guessLanguage(file.name),
      });
    }

    if (Object.keys(contents).length > 0) {
      setFileTree(rootChildren);
      setFileContents(contents);
      setOriginalContents({ ...contents });
      setProjectName(uploadedRootName);
      const firstFile = Object.keys(contents)[0] || "";
      if (firstFile) {
        setActiveFile(firstFile);
        setOpenTabs([firstFile]);
      }
      const topFolders = rootChildren
        .filter((f) => f.type === "folder")
        .map((f) => f.name);
      setExpandedFolders(topFolders);
      setProjectOpened(true);
      toast.success(`Opened ${Object.keys(contents).length} file(s)`);
    } else {
      setFileTree(EMPTY_BOILERPLATE_TREE);
      setFileContents(EMPTY_BOILERPLATE_CONTENTS);
      setOriginalContents({});
      setActiveFile("index.js");
      setOpenTabs(["index.js"]);
      setProjectName(uploadedRootName);
      setProjectOpened(true);
      toast.info("No readable files found — starter files added (unsaved)");
    }
    e.target.value = "";
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    if (!(await confirmLeaveProject(currentProjectId))) return;
    const projectId = createProjectId("selected-files");
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    setCurrentProjectId(projectId);
    setActiveProjectId(projectId);
    setProjectName("selected-files");
    const contents: Record<string, string> = {};
    const fileItems: FileItem[] = [];
    for (const file of Array.from(fileList)) {
      const text = await file.text().catch(() => "");
      contents[file.name] = text;
      fileItems.push({
        name: file.name,
        type: "file",
        language: guessLanguage(file.name),
      });
    }
    setFileContents(contents);
    setOriginalContents({ ...contents });
    setFileTree(fileItems);
    const tabs = Object.keys(contents);
    setOpenTabs(tabs);
    setActiveFile(tabs[0]);
    setProjectOpened(true);
    saveRecentProject("files", "selected-files", projectId);
    toast.success(`Opened ${fileItems.length} file(s)`);
    e.target.value = "";
  };

  const openSavedProject = (projectId: string) => {
    const saved = loadSavedProjects().find(
      (project) => project.id === projectId,
    );
    if (!saved) {
      toast.error("Project not found");
      return;
    }
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    if (saved.folderMissing) {
      // The folder is gone from disk. Opening the project keeps its browser copy and lets go of the
      // stale handle, so the folder watcher doesn't close it again straight away.
      void deleteDiskHandle(projectId).catch(() => {});
      setProjectFolderMissing(projectId, false);
      toast.info(`"${saved.projectName}" was deleted from your computer — opened from its browser copy.`);
    }
    setCurrentProjectId(saved.id || projectId);
    setActiveProjectId(saved.id || projectId);
    setProjectName(saved.projectName);
    setFileTree(saved.fileTree);
    setFileContents(saved.fileContents);
    setOriginalContents({ ...saved.fileContents });
    setActiveFile(saved.activeFile);
    setOpenTabs(saved.openTabs);
    setExpandedFolders(saved.expandedFolders);
    setProjectOpened(true);
    saveRecentProject(
      saved.sourceKey || "project",
      saved.projectName,
      saved.id,
    );
  };

  const loadTemplate = async (
    key: keyof typeof TEMPLATES,
    preferredName?: string,
  ) => {
    const tpl = TEMPLATES[key];
    rootDirHandleRef.current = null;
    setHasDiskAccess(false);
    const fallbackName =
      key === "tensorflow"
        ? "tensorflow-starter"
        : key === "python"
          ? "python-data-lab"
          : key === "react"
            ? "react-ts-app"
            : key === "node"
              ? "node-cli"
              : "my-project";
    const pName = (preferredName || fallbackName).trim() || fallbackName;
    const projectId = createProjectId(pName);

    // Ask where to save the project on disk, mirroring openFolder()'s use of
    // the File System Access API. Cancelling (AbortError) is fine — the
    // project still gets created, just browser-storage-only like before.
    // The prompt needs the click that asked for the project. A request that
    // waited for this editor to load has outlived it; the project is then
    // made in the browser without asking.
    const mayAskForFolder = navigator.userActivation?.isActive ?? true;
    if ("showDirectoryPicker" in window && !mayAskForFolder) {
      toast.info(`"${pName}" is kept in this browser — the folder prompt could not be shown.`);
    }
    if ("showDirectoryPicker" in window && mayAskForFolder) {
      try {
        const parentDir = await (window as any).showDirectoryPicker({
          mode: "readwrite",
        });
        const projectDir = await parentDir.getDirectoryHandle(pName, {
          create: true,
        });
        rootDirHandleRef.current = projectDir;
        setHasDiskAccess(true);
        diskAccessLostWarnedRef.current = false;
        void putDiskHandle(projectId, projectDir).catch(() => {});
      } catch (e: any) {
        if (e.name !== "AbortError") {
          toast.error(
            "Couldn't access the chosen folder — project will only be saved in the browser.",
          );
        } else {
          // Skipping the folder prompt is allowed: the project is made, and kept in this browser.
          // Say so, and leave the way to a folder one click away.
          toast.info(`"${pName}" is saved in this browser only`, {
            description: "You skipped choosing a folder, so there are no files on your computer yet. You can save the project to a folder at any time.",
            duration: 12000,
            action: { label: "Choose folder", onClick: () => void connectFolderRef.current?.(projectId, pName) },
          });
        }
      }
    }

    setCurrentProjectId(projectId);
    setActiveProjectId(projectId);
    const contents = tpl.contents as Record<string, string>;
    setFileTree(tpl.fileTree);
    setFileContents(contents);
    setOriginalContents({ ...contents }); // Track template contents as "saved"
    setActiveFile(tpl.defaultFile);
    setOpenTabs(tpl.openTabs);
    setExpandedFolders(["src"]);
    setProjectName(pName);
    setProjectOpened(true);
    saveRecentProject(key, pName, projectId);
    saveProject(ensureProject(projectId, pName));

    if (rootDirHandleRef.current) {
      await Promise.all(
        Object.entries(contents).map(([path, content]) =>
          writeFileToDisk(path, content),
        ),
      );
      toast.success(`"${pName}" saved to disk`);
    }

    if (key === "tensorflow") {
      setTerminalOpen(true);
      setActiveTermTab("Terminal");
      setTimeout(() => handleNpmCommand("npm install"), 400);
    }
  };

  // ─── Commands from the Projects panel (separate activity-bar view) ────────
  useEffect(() => {
    // A project asked for in the Projects panel (lib/studio/projectRequests.ts).
    const onProjectRequest = () => {
      const taken = takeProjectRequest();
      if (!taken) return;
      const { request, done } = taken;
      if (request.kind === "open") {
        openSavedProject(request.projectId);
        done();
      } else if (request.template in TEMPLATES) {
        void loadTemplate(request.template as keyof typeof TEMPLATES, request.projectName).finally(done);
      } else {
        done();
      }
    };
    const onProjectDeleted = (e: Event) => {
      const { projectId } = (e as CustomEvent).detail || {};
      if (projectId !== currentProjectId) return;
      // Same reset as closeProject, but skip persisting (it's gone, or its folder is) and its toast
      // (the Projects panel or the folder watcher already says why).
      setProjectOpened(false);
      setCurrentProjectId(null);
      setProjectName("my-project");
      setFileTree(INITIAL_FILE_TREE);
      setFileContents(defaultFileContents);
      setOriginalContents(defaultFileContents);
      setOpenTabs(["src/train.js"]);
      setActiveFile("src/train.js");
      setExpandedFolders(["src"]);
      rootDirHandleRef.current = null;
      setHasDiskAccess(false);
    };
    const onProjectRenamed = (e: Event) => {
      const { projectId, name } = (e as CustomEvent).detail || {};
      if (projectId === currentProjectId && name) setProjectName(name);
    };

    window.addEventListener(PROJECT_REQUEST_EVENT, onProjectRequest);
    window.addEventListener("studio:projectDeleted", onProjectDeleted);
    // The folder watcher closes a project whose folder was deleted from disk: same reset.
    window.addEventListener(PROJECT_FOLDER_MISSING_EVENT, onProjectDeleted);
    window.addEventListener("studio:projectRenamed", onProjectRenamed);
    // One made before this editor was mounted is waiting for it.
    onProjectRequest();
    return () => {
      window.removeEventListener(PROJECT_REQUEST_EVENT, onProjectRequest);
      window.removeEventListener("studio:projectDeleted", onProjectDeleted);
      window.removeEventListener(PROJECT_FOLDER_MISSING_EVENT, onProjectDeleted);
      window.removeEventListener("studio:projectRenamed", onProjectRenamed);
    };
  }, [currentProjectId, setFileContents, setOriginalContents]);

  // ─── JavaScript sandbox runner (offloaded to Web Worker) ──────────────────
  const runJavaScript = useCallback(
    (code: string, cmd: string, filename = "script.js") => {
      const latestFiles = syncEditorBuffers();
      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setTerminalOpen(true);
      setActiveTermTab("Terminal");
      setIsRunning(true);
      activeRunnerRef.current = "js";

      // Strip ES module import/export syntax before sending to worker
      const processedCode = code
        .replace(
          /^import\s+.*?from\s+['"][^'"]+['"]\s*;?\s*$/gm,
          (m) => `// ${m}`,
        )
        .replace(/^export\s+(default\s+)?/gm, "");

      jsSandboxRunCode(
        processedCode,
        {
          onOutput: (text) => {
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
              return [...withoutPrompt, text];
            });
          },
          onError: (text) => {
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
              return [...withoutPrompt, `[error] ${text}`];
            });
          },
          onDone: () => {
            setIsRunning(false);
            activeRunnerRef.current = null;
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              if (last === "$ _") return prev;
              return [...prev, "$ _"];
            });
          },
        },
        latestFiles,
        filename,
        sharedDataset?.records,
        sharedDataset?.headers,
        sharedDataset?.name,
      );
    },
    [sharedDataset, jsSandboxRunCode, syncEditorBuffers],
  );

  // ─── npm command handler ──────────────────────────────────────────────────
  const handleNpmCommand = useCallback(
    (cmd: string) => {
      const latestFiles = syncEditorBuffers();
      const parts = cmd.trim().split(/\s+/);
      const sub = parts[1];

      if (sub === "install" || sub === "i") {
        let packages = parts.slice(2).filter((p) => !p.startsWith("-") && p);
        if (packages.length === 0) {
          try {
            const pkg = JSON.parse(latestFiles["package.json"] || "{}");
            packages = [
              ...Object.keys(pkg.dependencies || {}),
              ...Object.keys(pkg.devDependencies || {}),
            ];
          } catch {
            /* ignore */
          }
        }

        if (packages.length === 0) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${cmd}`,
            "up to date, audited 0 packages",
            "$ _",
          ]);
          return;
        }

        setNpmInstalling(true);
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `npm: Resolving ${packages.length} package(s)...`,
        ]);

        const TOTAL_TIME = packages.length * 300 + 1000;
        packages.forEach((pkg, i) => {
          setTimeout(
            () => {
              setTerminalLines((prev) => {
                const filtered = prev.filter((l) => l !== "$ _");
                return [...filtered, `  + ${pkg}@latest`];
              });
              setInstalledNpmPackages((prev) => {
                const exists = prev.find((p) => p.name === pkg);
                if (exists) return prev;
                return [...prev, { name: pkg, version: "latest" }];
              });
            },
            i * 300 + 300,
          );
        });

        setTimeout(() => {
          setNpmInstalling(false);
          setTerminalLines((prev) => {
            const filtered = prev.filter((l) => l !== "$ _");
            return [
              ...filtered,
              `added ${packages.length} package${packages.length > 1 ? "s" : ""}, and audited ${packages.length + 3} packages in 2.3s`,
              `${packages.length} package${packages.length > 1 ? "s" : ""} are looking for funding`,
              "  run `npm fund` for details",
              "found 0 vulnerabilities",
              "$ _",
            ];
          });
        }, TOTAL_TIME);
      } else if (sub === "run") {
        const scriptName = parts[2];
        if (!scriptName) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${cmd}`,
            `npm error Missing script name`,
            "$ _",
          ]);
          return;
        }
        try {
          const pkg = JSON.parse(latestFiles["package.json"] || "{}");
          const script = pkg?.scripts?.[scriptName];
          if (script) {
            setTerminalLines((prev) => [
              ...prev.slice(0, -1),
              `$ ${cmd}`,
              `> ${pkg.name || "project"}@${pkg.version || "1.0.0"} ${scriptName}`,
              `> ${script}`,
            ]);
            setTimeout(() => handleTerminalCommand(script), 100);
          } else {
            setTerminalLines((prev) => [
              ...prev.slice(0, -1),
              `$ ${cmd}`,
              `npm error Missing script: "${scriptName}"`,
              "$ _",
            ]);
          }
        } catch {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${cmd}`,
            `npm error Could not parse package.json`,
            "$ _",
          ]);
        }
      } else if (sub === "list" || sub === "ls") {
        const pkgLines = installedNpmPackages.map(
          (p) => `├── ${p.name}@${p.version}`,
        );
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          projectName,
          ...pkgLines,
          "$ _",
        ]);
      } else if (sub === "fund") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "0 packages are looking for funding",
          "$ _",
        ]);
      } else if (sub === "init") {
        const defaultPkg = `{\n  "name": "${projectName}",\n  "version": "1.0.0",\n  "main": "index.js",\n  "scripts": {\n    "start": "node index.js"\n  }\n}`;
        setFileContents((prev) => ({ ...prev, "package.json": defaultPkg }));
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `Wrote to /workspace/package.json`,
          "$ _",
        ]);
      } else {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `npm: Unknown command "${sub || ""}"`,
          "$ _",
        ]);
      }
    },
    [installedNpmPackages, projectName, syncEditorBuffers],
  );

  // ─── npx command handler ──────────────────────────────────────────────────
  const handleNpxCommand = useCallback(
    (cmd: string) => {
      const latestFiles = syncEditorBuffers();
      const parts = cmd.trim().split(/\s+/);
      const tool = parts[1];

      if (tool === "tsc") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "TypeScript compilation simulated (running in worker via ts.transpileModule)",
          "$ _",
        ]);
      } else if (tool === "ts-node") {
        const filename = parts[2] || activeFile;
        const code = latestFiles[filename] || latestFiles[activeFile] || "";
        if (!code) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${cmd}`,
            `ts-node: Cannot find '${filename}'`,
            "$ _",
          ]);
          return;
        }
        const isTF =
          code.includes("@tensorflow/tfjs") ||
          code.includes("require('tf')") ||
          code.includes('require("@tensorflow');
        if (isTF) {
          runTFJSCode(code, cmd, true, filename);
        } else {
          runJavaScript(code, cmd, filename);
        }
      } else {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `npx: Running ${tool}...`,
          "$ _",
        ]);
      }
    },
    [activeFile, syncEditorBuffers],
  );

  // ─── Mini-bundler: inline local requires before sending to worker ────────
  const bundleForWorker = useCallback(
    (entryCode: string, entryFile: string): string => {
      const files = fileContentsRef.current;
      const resolved = new Map<string, string>();

      function resolveModule(
        moduleId: string,
        fromFile: string,
      ): string | null {
        const dir = fromFile.includes("/")
          ? fromFile.substring(0, fromFile.lastIndexOf("/"))
          : "";
        const rawPath = moduleId.replace(/^\.\//, "").replace(/^\.\.\//, "../");
        const base = dir ? `${dir}/${rawPath}` : rawPath;
        const candidates = [
          base,
          `${base}.js`,
          `${base}.ts`,
          `${base}/index.js`,
        ];
        for (const c of candidates) {
          if (files[c]) return c;
        }
        return null;
      }

      function collect(code: string, currentFile: string) {
        const requireRegex = /require\(['"](\.[^'"]+)['"]\)/g;
        let match;
        while ((match = requireRegex.exec(code)) !== null) {
          const modId = match[1];
          if (resolved.has(modId)) continue;
          const resolvedPath = resolveModule(modId, currentFile);
          if (resolvedPath && files[resolvedPath]) {
            resolved.set(modId, files[resolvedPath]);
            collect(files[resolvedPath], resolvedPath);
          }
        }
      }

      collect(entryCode, entryFile);
      if (resolved.size === 0) return entryCode;

      const lines: string[] = [];
      lines.push("// === Auto-bundled modules ===");
      lines.push("const __modules = {};");
      lines.push("const __moduleCache = {};");
      lines.push("function require(id) {");
      lines.push(
        "  if (id === '@tensorflow/tfjs' || id === '@tensorflow/tfjs-core') return globalThis.tf;",
      );
      lines.push("  if (__moduleCache[id]) return __moduleCache[id].exports;");
      lines.push(
        "  if (!__modules[id]) throw new Error('Module not found: ' + id);",
      );
      lines.push("  const mod = { exports: {} };");
      lines.push("  __moduleCache[id] = mod;");
      lines.push("  __modules[id](mod, mod.exports, require);");
      lines.push("  return mod.exports;");
      lines.push("}");
      // The file being run is `require.main`, so `if (require.main === module)` is true there and
      // false in every module it requires — the usual way to say "only when run directly".
      lines.push("require.main = typeof module !== 'undefined' ? module : undefined;");
      lines.push("");

      for (const [modId, modCode] of resolved) {
        lines.push(
          `__modules['${modId}'] = function(module, exports, require) {`,
        );
        lines.push(modCode);
        lines.push("};");
        lines.push("");
      }

      lines.push("// === Entry point ===");
      lines.push(entryCode);
      return lines.join("\n");
    },
    [],
  );

  // Detects TF.js usage in a file even when the import only happens in a
  // locally-required module (e.g. index.js requiring src/train.js) — checking
  // the entry file's raw text alone misses that case and misroutes the run to
  // the plain JS sandbox, where `tf`/`dlway` aren't defined.
  const codeNeedsTFJS = useCallback(
    (code: string, filename: string): boolean => {
      const bundled = bundleForWorker(code, filename);
      return /@tensorflow\/tfjs/.test(bundled);
    },
    [bundleForWorker],
  );

  // ─── TF.js code runner ────────────────────────────────────────────────────
  const runTFJSCode = useCallback(
    async (code: string, cmd: string, isTS = false, filename = "script.js", runDataset?: RunDataset | null, runExtras?: RunExtras) => {
      if (tfjsStatus === "loading") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "⏳ TF.js worker is loading, please wait…",
          "$ _",
        ]);
        return;
      }
      if (tfjsStatus === "error") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "[error] TF.js worker failed to initialize",
          "$ _",
        ]);
        return;
      }

      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setTerminalOpen(true);
      setActiveTermTab("Terminal");
      setIsRunning(true);
      activeRunnerRef.current = "tfjs";
      // Reset training chart for new run
      setTrainingData([]);
      setShowTrainingChart(false);
      // Reset output tab
      setOutputLines([`$ ${cmd}`]);
      beginRun("tfjs", cmd);

      // Bundle local requires before sending to worker
      const bundledCode = bundleForWorker(code, filename);

      // Inject hubData preamble so user code can reference it globally. For
      // query-backed database datasets, the token is session-scoped and only
      // rides along with this in-memory run request; generated files never store it.
      // A run started for a particular dataset (Model Builder's Train) brings it along; any other
      // run reads the dataset selected in this editor.
      const data: RunDataset | null =
        runDataset !== undefined
          ? runDataset
          : sharedDataset
            ? {
                name: sharedDataset.name,
                headers: sharedDataset.headers,
                records: sharedDataset.records,
                queryBacked: activeSource?.access === "cursor" || !!activeSource?.queryBacked,
                databaseToken: activeSource?.databaseToken,
                serverDatasetId: activeSource?.serverDatasetId,
              }
            : null;
      const dataSourceToken = data?.databaseToken || "";

      // globalThis.__dlwayProjectId rides along the same way __dlwayDataSourceToken already
      // does — tfjs-worker.js's dlwayResolveMediaBlob (Stage 4 of the ingest rewire) needs the
      // active project id to resolve a real per-project content hash, and the worker has no
      // other way to learn it (it can't import project-store.ts).
      const activeProjectId = getActiveProjectId() ?? "";
      const preamble = data
        ? [
            `// === hubData preamble — Data Hub: ${data.name} ===`,
            `const hubData = ${JSON.stringify(data.records)};`,
            `const dataHeaders = ${JSON.stringify(data.headers)};`,
            `const dataName = ${JSON.stringify(data.name)};`,
            `const dataQueryBacked = ${data.queryBacked ? "true" : "false"};`,
            `const dataSourceToken = ${JSON.stringify(dataSourceToken)};`,
            `const dataServerDatasetId = ${JSON.stringify(data.serverDatasetId || "")};`,
            `globalThis.__dlwayDataSourceToken = dataSourceToken;`,
            `globalThis.__dlwayProjectId = ${JSON.stringify(activeProjectId)};`,
            "",
          ].join("\n")
        : `const hubData = [];\nconst dataHeaders = [];\nconst dataName = "";\nconst dataQueryBacked = false;\nconst dataSourceToken = "";\nconst dataServerDatasetId = "";\nglobalThis.__dlwayDataSourceToken = "";\nglobalThis.__dlwayProjectId = ${JSON.stringify(activeProjectId)};\n\n`;
      // A saved model to start from rides along as a global, the way the rows do.
      const startPreamble = runExtras?.startModel ? `const dlwayStartModel = ${JSON.stringify(runExtras.startModel)};\n` : "";
      const fullCode = preamble + startPreamble + bundledCode;

      if (data) {
        setTerminalLines((prev) => {
          const last = prev[prev.length - 1];
          const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
          return [
            ...withoutPrompt,
            `[info] hubData loaded: ${data.records.length} rows · ${data.headers.length} columns from "${data.name}"`,
          ];
        });
      }

      // Resolve models/checkpoints disk handles before the worker starts —
      // they must ride in the same initial postMessage the worker receives,
      // since eval'd code can call dlway.saveCheckpoint on its very first
      // epoch. No IndexedDB fallback: if no project folder is open, the
      // calls simply no-op with a warning (surfaced below up front too).
      const diskHandles = await getOrCreateModelDirs();
      const wantsModelPersistence = /dlway\.(saveModel|saveCheckpoint)\(/.test(
        code,
      );
      // With no folder, a model the code saves is handed back and kept in browser storage instead
      // (lib/ml/modelSaving.ts); only checkpoints need the folder.
      const keepInBrowser = !diskHandles;
      if (keepInBrowser && wantsModelPersistence) {
        setTerminalLines((prev) => {
          const last = prev[prev.length - 1];
          const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
          return [
            ...withoutPrompt,
            "[info] This project isn't saved to a folder, so the trained model is stored in this browser (see Fine-Tune and Deployment). Checkpoints are only written to a project folder.",
          ];
        });
      }
      const datasetName = data?.name ?? null;

      let sawTraining = false;
      tfjsRunCode(
        fullCode,
        {
          onOutput: (text, _level) => {
            // Parse epoch training lines using individual matches so val_ fields are captured independently
            const epochMatch = text.match(/Epoch\s+(\d+)\/\d+/i);
            const lossMatch = text.match(/(?<![_\w])loss:\s*([\d.]+)/i);
            const accMatch = text.match(/(?<![_\w])acc(?:uracy)?:\s*([\d.]+)/i);
            const valLossMatch = text.match(/val_loss:\s*([\d.]+)/i);
            const valAccMatch = text.match(/val_acc(?:uracy)?:\s*([\d.]+)/i);
            if (epochMatch && lossMatch) {
              const point: EpochDataPoint = {
                epoch: parseInt(epochMatch[1]),
                loss: parseFloat(lossMatch[1]),
                accuracy: accMatch ? parseFloat(accMatch[1]) : 0,
                valLoss: valLossMatch ? parseFloat(valLossMatch[1]) : undefined,
                valAccuracy: valAccMatch
                  ? parseFloat(valAccMatch[1])
                  : undefined,
              };
              sawTraining = true;
              setTrainingData((prev) => [...prev, point]);
              setShowTrainingChart(true);
            }
            setOutputLines((prev) => [...prev, text]);
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
              return [...withoutPrompt, text];
            });
          },
          onError: (text) => {
            setOutputLines((prev) => [...prev, `[error] ${text}`]);
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
              return [...withoutPrompt, `[error] ${text}`];
            });
          },
          // Structured per-epoch and result metrics, for views that watch this run (lib/studio/runConsole.ts).
          onMetrics: reportRunMetrics,
          captureModelArtifacts: keepInBrowser,
          onModelArtifact: ({ name, artifact }) => {
            void keepTrainedModel(artifact, { filename, datasetName, module: /^generated_model\./.test(filename) ? "modelBuilder" : "code" }).then((kept) => {
              if (kept) {
                logActivity(`Kept model "${name}" in this browser`);
                toast.success(`Model "${name}" saved in this browser`, {
                  description: canSaveToFolder()
                    ? "Studio keeps it in your browser's storage, and it appears in Fine-Tune and Deployment. It isn't a file on your computer yet — save the project to a folder (Explorer) to get files."
                    : "Studio keeps it in your browser's storage, and it appears in Fine-Tune and Deployment. This browser can't write files to a folder; export the model from Deployment to download it.",
                  duration: 10000,
                });
              } else {
                toast.error(`Model "${name}" could not be kept — no project is open.`);
              }
            });
          },
          onModelSaved: ({ path, kind, name }) => {
            // A builder run's folder model is linked to the graph it came from, as a browser one is.
            if (kind === "model") recordFolderModel({ name, path }, { filename, datasetName });
            logActivity(
              kind === "model"
                ? `Saved model "${name}" to disk (${path})`
                : `Saved checkpoint for "${name}" (${path})`,
            );
            toast.success(
              kind === "model"
                ? `Model "${name}" saved to disk`
                : `Checkpoint saved for "${name}"`,
            );
            // Saved models changed — let Deployment/BuilderCanvas know to rescan.
            void (async () => {
              if (rootDirHandleRef.current) {
                publishSavedModels(
                  await listSavedModels(rootDirHandleRef.current),
                );
              }
            })();
          },
          onDone: () => {
            setIsRunning(false);
            activeRunnerRef.current = null;
            if (sawTraining) {
              bumpCounter("modelsDeployed");
              logActivity(`Trained a model (${filename})`);
            }
            setOutputLines((prev) => [...prev, "─── Run complete ───"]);
            setTerminalLines((prev) => {
              const last = prev[prev.length - 1];
              if (last === "$ _") return prev;
              return [...prev, "$ _"];
            });
          },
        },
        isTS,
        filename,
        diskHandles,
      );
    },
    [
      tfjsRunCode,
      tfjsStatus,
      sharedDataset,
      activeSource,
      bundleForWorker,
      getOrCreateModelDirs,
    ],
  );

  // ─── Python runner (Pyodide in a Web Worker) ──────────────────────────────
  const runPythonCode = useCallback(
    (code: string, cmd: string, filename = "script.py", runDataset?: RunDataset | null) => {
      if (pyodideStatus === "running") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `${pythonRuntimeLabel} is busy with another run. Wait for it to finish or stop it first.`,
          "$ _",
        ]);
        setTerminalOpen(true);
        return;
      }
      if (pyodideStatus === "loading") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "Python runtime is loading. Try again in a moment.",
          "$ _",
        ]);
        setTerminalOpen(true);
        return;
      }

      if (pyodideStatus === "error") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `[error] ${pythonRuntimeLabel} runtime is unavailable`,
          "$ _",
        ]);
        setTerminalOpen(true);
        return;
      }

      setTerminalLines((prev) => [...prev.slice(0, -1), `$ ${cmd}`]);
      setTerminalOpen(true);
      setActiveTermTab("Terminal");
      setIsRunning(true);
      activeRunnerRef.current = "pyodide";
      setOutputLines([`$ ${cmd}`]);
      beginRun("python", cmd);

      // As for a TF.js run: a run started for a particular dataset brings it along.
      const data: RunDataset | null =
        runDataset !== undefined
          ? runDataset
          : sharedDataset
            ? {
                name: sharedDataset.name,
                headers: sharedDataset.headers,
                records: sharedDataset.records,
                queryBacked: activeSource?.access === "cursor" || !!activeSource?.queryBacked,
                databaseToken: activeSource?.databaseToken,
                serverDatasetId: activeSource?.serverDatasetId,
              }
            : null;

      // Browser database credentials must never be copied into source sent to an external
      // kernel. Remote runs receive only the in-memory dataset snapshot; Pyodide can keep using
      // the same-origin batch endpoint for query-backed data.
      const datasetAccessPreamble = pythonRuntimeKind === "remote"
        ? [
            'dataSourceToken = ""',
            'dataServerDatasetId = ""',
            "async def dlway_dataset_batch(limit=1000, offset=0):",
            "    records = hubData[int(offset):int(offset) + int(limit)]",
            "    next_offset = int(offset) + len(records)",
            "    return {'headers': dataHeaders, 'records': records, 'rows': [], 'nextOffset': next_offset if next_offset < len(hubData) else None}",
            "async def dlway_load_dataset_rows(limit=1000, offset=0):",
            "    return (await dlway_dataset_batch(limit, offset)).get('records', [])",
          ]
        : [
            `dataSourceToken = ${JSON.stringify(data?.databaseToken || "")}`,
            `dataServerDatasetId = ${JSON.stringify(data?.serverDatasetId || "")}`,
            "async def dlway_dataset_batch(limit=1000, offset=0):",
            "    if not dataSourceToken:",
            "        return {'headers': dataHeaders, 'records': hubData, 'rows': [], 'nextOffset': None}",
            "    from js import fetch, Object",
            "    from pyodide.ffi import to_js",
            "    payload = {'token': dataSourceToken, 'limit': int(limit), 'offset': int(offset), 'format': 'json'}",
            "    response = await fetch('/api/studio/database/datasets/batch', to_js({'method': 'POST', 'headers': {'Content-Type': 'application/json'}, 'body': __dlway_json.dumps(payload)}, dict_converter=Object.fromEntries))",
            "    text = await response.text()",
            "    return __dlway_json.loads(str(text))",
            "async def dlway_load_dataset_rows(limit=1000, offset=0):",
            "    batch = await dlway_dataset_batch(limit, offset)",
            "    return batch.get('records', [])",
          ];
      const dataPreamble = data
        ? [
            "import json as __dlway_json",
            `hubData = __dlway_json.loads(${JSON.stringify(
              JSON.stringify(data.records),
            )})`,
            `dataHeaders = __dlway_json.loads(${JSON.stringify(
              JSON.stringify(data.headers),
            )})`,
            `dataName = ${JSON.stringify(data.name)}`,
            `dataQueryBacked = ${data.queryBacked ? "True" : "False"}`,
            ...datasetAccessPreamble,
            "",
          ].join("\n")
        : [
            "hubData = []",
            "dataHeaders = []",
            'dataName = ""',
            "dataQueryBacked = False",
            'dataSourceToken = ""',
            'dataServerDatasetId = ""',
            "async def dlway_dataset_batch(limit=1000, offset=0):",
            "    return {'headers': dataHeaders, 'records': hubData, 'rows': [], 'nextOffset': None}",
            "async def dlway_load_dataset_rows(limit=1000, offset=0):",
            "    return hubData",
            "",
          ].join("\n");

      if (data) {
        setTerminalLines((prev) => [
          ...prev,
          `[info] hubData loaded: ${data.records.length} rows from "${data.name}"`,
        ]);
      }

      pyodideRunCode(dataPreamble + code, {
        onOutput: (text) => {
          setOutputLines((prev) => [...prev, text]);
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
            return [...withoutPrompt, text];
          });
        },
        onError: (text) => {
          setOutputLines((prev) => [...prev, text]);
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
            return [...withoutPrompt, text];
          });
        },
        onImage: () => {
          const line = "[image] matplotlib figure rendered";
          setOutputLines((prev) => [...prev, line]);
          setTerminalLines((prev) => [...prev, line]);
        },
        onDone: () => {
          setIsRunning(false);
          activeRunnerRef.current = null;
          logActivity(`Ran ${filename}`);
          setOutputLines((prev) => [...prev, "--- Run complete ---"]);
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            if (last === "$ _") return prev;
            return [...prev, "$ _"];
          });
        },
      });
    },
    [pyodideRunCode, pyodideStatus, sharedDataset, activeSource, pythonRuntimeKind, pythonRuntimeLabel],
  );

  const installPythonPackages = useCallback(
    (cmd: string, packages: string[]) => {
      if (pyodideStatus === "loading") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "Python runtime is loading. Try again in a moment.",
          "$ _",
        ]);
        return;
      }

      if (pyodideStatus === "error") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          `[error] ${pythonRuntimeLabel} runtime is unavailable`,
          "$ _",
        ]);
        return;
      }

      if (packages.length === 0) {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${cmd}`,
          "pip: no packages requested",
          "$ _",
        ]);
        return;
      }

      setTerminalLines((prev) => [
        ...prev.slice(0, -1),
        `$ ${cmd}`,
        `pip: installing ${packages.length} package(s)...`,
      ]);
      setTerminalOpen(true);
      setActiveTermTab("Terminal");
      setIsRunning(true);

      void pyodideInstallPackages(packages, {
        onOutput: (text) =>
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
            return [...withoutPrompt, text];
          }),
        onError: (text) =>
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const withoutPrompt = last === "$ _" ? prev.slice(0, -1) : prev;
            return [...withoutPrompt, text];
          }),
      }).then((result) => {
        setIsRunning(false);
        setTerminalLines((prev) => [
          ...prev,
          result.installed.length > 0
            ? `Successfully installed ${result.installed.join(", ")}`
            : "No packages were installed",
          "$ _",
        ]);
      }).catch((reason) => {
        setIsRunning(false);
        setTerminalLines((prev) => {
          const last = prev[prev.length - 1];
          const prompt = last === "$ _" ? [] : ["$ _"];
          return [
            ...prev,
            `[error] pip install failed: ${reason instanceof Error ? reason.message.split("\n")[0] : String(reason)}`,
            ...prompt,
          ];
        });
      });
    },
    [pyodideInstallPackages, pyodideStatus, pythonRuntimeLabel],
  );

  // ─── Stop the in-flight run (hard-kills and respawns the relevant worker) ──
  const stopActiveRun = useCallback(() => {
    const runner = activeRunnerRef.current;
    if (!runner) return;
    if (runner === "tfjs") stopTFJS();
    else if (runner === "pyodide") stopPyodide();
    else if (runner === "js") stopJSSandbox();
    activeRunnerRef.current = null;
    setIsRunning(false);
    setTerminalLines((prev) => [
      ...prev.slice(0, -1),
      "■ Stopped by user",
      "$ _",
    ]);
  }, [stopTFJS, stopPyodide, stopJSSandbox]);

  // ─── Run console mirror ───────────────────────────────────────────────────
  // This editor owns the runtimes; Model Builder starts runs on them and shows the output in its
  // own dock. It watches through lib/studio/runConsole.ts, which is kept in step from here.
  useEffect(() => {
    publishRunConsole({ mounted: true });
    return () => publishRunConsole({ mounted: false, tfjs: "absent", python: "absent", running: false });
  }, []);
  useEffect(() => {
    publishRunConsole({ tfjs: tfjsStatus, python: pyodideStatus });
  }, [tfjsStatus, pyodideStatus]);
  useEffect(() => {
    publishRunConsole({ lines: outputLines });
  }, [outputLines]);
  useEffect(() => {
    publishRunConsole({ running: isRunning });
  }, [isRunning]);
  useEffect(() => {
    window.addEventListener(STOP_RUN_EVENT, stopActiveRun);
    return () => window.removeEventListener(STOP_RUN_EVENT, stopActiveRun);
  }, [stopActiveRun]);

  // ─── Run active file ──────────────────────────────────────────────────────
  const runActiveFile = useCallback(() => {
    if (isRunning) return;
    bumpCounter("runs");
    const latestFiles = syncEditorBuffers();
    const code = latestFiles[activeFile] || "";
    const ext = activeFile.split(".").pop() || "";
    const isTS = ext === "ts" || ext === "tsx";
    const isJS = ext === "js" || ext === "jsx";

    if (isJS || isTS) {
      const isTF = codeNeedsTFJS(code, activeFile);
      const cmd = isTS ? `ts-node ${activeFile}` : `node ${activeFile}`;

      // Pre-run resource check for TF.js code
      if (isTF && codeEstimate && codeEstimate.warnings.length > 0) {
        const vramMB = (
          codeEstimate.estimatedVRAMBytes /
          (1024 * 1024)
        ).toFixed(1);
        toast.warning(
          `Model needs ~${vramMB} MB VRAM (${codeEstimate.totalParams.toLocaleString()} params). ${codeEstimate.warnings[0]}`,
          { duration: 6000 },
        );
      }

      if (isTF) {
        runTFJSCode(code, cmd, isTS, activeFile);
      } else {
        runJavaScript(code, cmd, activeFile);
      }
    } else if (ext === "py") {
      setReplMode(false);
      runPythonCode(code, `python ${activeFile}`, activeFile);
    } else if (ext === "ipynb") {
      try {
        const notebook = extractNotebookCode(code);
        if (notebook.cellCount === 0) {
          toast.info("This notebook has no code cells to run.");
          return;
        }
        setReplMode(false);
        const executable = pythonRuntimeKind === "remote"
          ? [
              "__dlway_ipython = get_ipython()",
              ...notebook.cells.flatMap((cell, index) => [
                `print(${JSON.stringify(`── cell ${index + 1} ──`)})`,
                `__dlway_cell_result = __dlway_ipython.run_cell(${JSON.stringify(cell)}, store_history=True)`,
                "if not __dlway_cell_result.success:",
                `    raise RuntimeError(${JSON.stringify(`Notebook stopped in cell ${index + 1}.`)})`,
              ]),
            ].join("\n")
          : notebook.code;
        runPythonCode(
          executable,
          `jupyter run ${activeFile} (${notebook.cellCount} code cells)`,
          activeFile,
        );
      } catch {
        toast.error("The notebook file is not valid Jupyter JSON.");
      }
    } else {
      toast.info(
        `No runner for .${ext} files. Try 'node' or 'python' in the terminal.`,
      );
    }
  }, [
    activeFile,
    isRunning,
    runJavaScript,
    runPythonCode,
    runTFJSCode,
    codeEstimate,
    syncEditorBuffers,
    codeNeedsTFJS,
    pythonRuntimeKind,
  ]);

  // ─── Terminal command dispatcher ──────────────────────────────────────────
  const handleTerminalCommand = useCallback(
    (cmd: string) => {
      const c = cmd.trim();
      if (!c) {
        setTerminalInput("");
        return;
      }
      const latestFiles = syncEditorBuffers();
      const pipPackages = extractPipInstallPackages(c, latestFiles);

      // Push to terminal history
      setTermHistory((prev) => [c, ...prev.slice(0, 99)]);
      setTermHistoryIndex(-1);

      if (c === "clear" || c === "cls") {
        setTerminalLines(["$ _"]);
      } else if (pipPackages) {
        installPythonPackages(c, pipPackages);
      } else if (c === "python" || c === "python3") {
        if (pyodideStatus === "loading") {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            "Python runtime is loading. Try again in a moment.",
            "$ _",
          ]);
          setTerminalInput("");
          return;
        }
        if (pyodideStatus === "error") {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            `[error] ${pythonRuntimeLabel} runtime is unavailable`,
            "$ _",
          ]);
          setTerminalInput("");
          return;
        }
        setReplMode(true);
        setReplPendingBlock([]);
        setReplContinuation(false);
        setReplHistory([]);
        setReplHistoryIndex(-1);
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          pythonRuntimeKind === "remote"
            ? `Python (remote Jupyter · ${pythonRuntimeLabel})`
            : "Python 3.11.3 (Pyodide 0.26.4, WebAssembly)",
          'Type "help", "copyright", "credits" or "license" for more information.',
          ">>> ",
        ]);
      } else if (c.startsWith("python ") || c.startsWith("python3 ")) {
        const filename = c.split(" ").slice(1).join(" ").trim();
        const code = latestFiles[filename];
        if (!code && filename) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            `python: can't open file '${filename}': No such file`,
            "$ _",
          ]);
        } else {
          runPythonCode(code || "", c, filename || "script.py");
        }
      } else if (c === "node" || c === "ts-node") {
        // Run active file
        runActiveFile();
      } else if (c.startsWith("node ")) {
        const parts = c.split(/\s+/);
        const filename = parts[1];
        // Support path resolution: try exact match, then src/ prefix
        const code = latestFiles[filename] || latestFiles[`src/${filename}`];
        if (!code) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            `node: cannot find '${filename}'`,
            "$ _",
          ]);
        } else {
          const resolvedFile = latestFiles[filename]
            ? filename
            : `src/${filename}`;
          const isTF = codeNeedsTFJS(code, resolvedFile);
          if (isTF) {
            runTFJSCode(code, c, false, resolvedFile);
          } else {
            runJavaScript(code, c, resolvedFile);
          }
        }
      } else if (c.startsWith("ts-node ")) {
        const filename = c.split(/\s+/)[1];
        const code = latestFiles[filename] || latestFiles[`src/${filename}`];
        if (!code) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            `ts-node: cannot find '${filename}'`,
            "$ _",
          ]);
        } else {
          const resolvedFile = latestFiles[filename]
            ? filename
            : `src/${filename}`;
          const isTF = codeNeedsTFJS(code, resolvedFile);
          if (isTF) {
            runTFJSCode(code, c, true, resolvedFile);
          } else {
            runJavaScript(code, c, resolvedFile);
          }
        }
      } else if (c.startsWith("npm ") || c === "npm") {
        handleNpmCommand(c);
      } else if (c.startsWith("npx ")) {
        handleNpxCommand(c);
      } else if (c === "ls" || c === "dir") {
        const entries: string[] = [];
        const renderItems = (items: FileItem[], prefix = "") => {
          items.forEach((item) => {
            entries.push(
              prefix + item.name + (item.type === "folder" ? "/" : ""),
            );
            if (item.type === "folder" && item.children)
              renderItems(item.children, prefix + "  ");
          });
        };
        renderItems(fileTree);
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          ...entries,
          "$ _",
        ]);
      } else if (c.startsWith("cat ")) {
        const fn = c.substring(4).trim();
        const content = latestFiles[fn];
        if (content !== undefined) {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            content,
            "$ _",
          ]);
        } else {
          setTerminalLines((prev) => [
            ...prev.slice(0, -1),
            `$ ${c}`,
            `cat: ${fn}: No such file`,
            "$ _",
          ]);
        }
      } else if (c === "pwd") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          `/workspace/${projectName}`,
          "$ _",
        ]);
      } else if (c.startsWith("echo ")) {
        const text = c.slice(5);
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          text,
          "$ _",
        ]);
      } else if (c === "help") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          "Available commands:",
          "  node <file>     — Run a JavaScript file",
          "  ts-node <file>  — Run a TypeScript file (auto-transpiled)",
          "  npm install     — Install packages from package.json",
          "  npm install <pkg> — Install a specific package",
          "  npm run <script> — Run a package.json script",
          `  python          — Start Python REPL (${pythonRuntimeKind === "remote" ? pythonRuntimeLabel : "Pyodide"})`,
          "  python <file>   — Run a Python file",
          `  pip install <pkg> — Install into ${pythonRuntimeKind === "remote" ? "the remote kernel" : "Pyodide"}`,
          "  pip install -r <file> — Install Python requirements",
          "  ls              — List files",
          "  cat <file>      — Show file contents",
          "  pwd             — Show current directory",
          "  clear           — Clear terminal",
          "$ _",
        ]);
      } else if (c === "version" || c === "node --version" || c === "node -v") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          "v20.11.0 (browser sandbox)",
          "$ _",
        ]);
      } else if (c === "npm --version" || c === "npm -v") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          "10.2.4",
          "$ _",
        ]);
      } else if (c === "tsc --version") {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          "Version 5.4.5",
          "$ _",
        ]);
      } else {
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `$ ${c}`,
          `bash: ${c.split(" ")[0]}: command not found. Type 'help' for available commands.`,
          "$ _",
        ]);
      }

      setTerminalInput("");
    },
    [
      fileTree,
      handleNpmCommand,
      handleNpxCommand,
      installPythonPackages,
      projectName,
      pyodideStatus,
      pythonRuntimeKind,
      pythonRuntimeLabel,
      runActiveFile,
      runJavaScript,
      runPythonCode,
      runTFJSCode,
      syncEditorBuffers,
      codeNeedsTFJS,
    ],
  );

  // ─── Python REPL line runner ──────────────────────────────────────────────
  const runReplLine = useCallback(
    (line: string) => {
      const trimmed = line.trim();

      if (trimmed === "exit()" || trimmed === "quit()") {
        setReplMode(false);
        setReplPendingBlock([]);
        setReplContinuation(false);
        setTerminalLines((prev) => [
          ...prev.slice(0, -1),
          `>>> ${line}`,
          "$ _",
        ]);
        setTerminalInput("");
        return;
      }

      if (trimmed) {
        setReplHistory((prev) => [trimmed, ...prev.slice(0, 99)]);
        setReplHistoryIndex(-1);
      }

      const prompt = replContinuation ? "..." : ">>>";
      setTerminalLines((prev) => [...prev.slice(0, -1), `${prompt} ${line}`]);
      setTerminalInput("");

      if (replContinuation) {
        if (trimmed === "") {
          const fullCode = replPendingBlock.join("\n");
          setReplPendingBlock([]);
          setReplContinuation(false);
          if (fullCode.trim()) {
            pyodideRunCode(fullCode, {
              onOutput: (text) =>
                setTerminalLines((prev) => {
                  const last = prev[prev.length - 1];
                  const base =
                    last === ">>>" || last === "..." ? prev.slice(0, -1) : prev;
                  return [...base, text, ">>>"];
                }),
              onError: (text) =>
                setTerminalLines((prev) => {
                  const last = prev[prev.length - 1];
                  const base =
                    last === ">>>" || last === "..." ? prev.slice(0, -1) : prev;
                  return [...base, text, ">>>"];
                }),
              onDone: () => {
                setTerminalLines((prev) => {
                  const last = prev[prev.length - 1];
                  if (last === ">>>" || last === "...") return prev;
                  return [...prev, ">>>"];
                });
              },
            });
          } else {
            setTerminalLines((prev) => [...prev, ">>>"]);
          }
        } else {
          setReplPendingBlock((prev) => [...prev, line]);
          setTerminalLines((prev) => [...prev, "..."]);
        }
        return;
      }

      if (!trimmed) {
        setTerminalLines((prev) => [...prev, ">>>"]);
        return;
      }

      const startsBlock =
        trimmed.endsWith(":") &&
        (trimmed.startsWith("def ") ||
          trimmed.startsWith("class ") ||
          trimmed.startsWith("if ") ||
          trimmed.startsWith("elif ") ||
          trimmed.startsWith("else") ||
          trimmed.startsWith("for ") ||
          trimmed.startsWith("while ") ||
          trimmed.startsWith("with ") ||
          trimmed.startsWith("try") ||
          trimmed.startsWith("except") ||
          trimmed.startsWith("finally") ||
          trimmed.startsWith("async "));
      if (startsBlock) {
        setReplPendingBlock([line]);
        setReplContinuation(true);
        setTerminalLines((prev) => [...prev, "..."]);
        return;
      }

      // Wrap expression in try/except to auto-repr the result (like a real Python REPL)
      const wrappedLine = `
try:
    _repl_result = ${line}
    if _repl_result is not None:
        print(repr(_repl_result))
except SyntaxError:
    exec(compile(${JSON.stringify(line)}, "<stdin>", "exec"))
`.trim();

      pyodideRunCode(wrappedLine, {
        onOutput: (text) =>
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const base =
              last === ">>>" || last === "..." ? prev.slice(0, -1) : prev;
            return [...base, text, ">>>"];
          }),
        onError: (text) =>
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            const base =
              last === ">>>" || last === "..." ? prev.slice(0, -1) : prev;
            return [...base, text, ">>>"];
          }),
        onDone: () => {
          setTerminalLines((prev) => {
            const last = prev[prev.length - 1];
            if (last === ">>>" || last === "...") return prev;
            return [...prev, ">>>"];
          });
        },
      });
    },
    [pyodideRunCode, replContinuation, replPendingBlock],
  );

  // ─── Codebase search ──────────────────────────────────────────────────────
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
          let pattern = useRegex
            ? searchQuery
            : searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
          if (!useRegex) break;
        }
      }
    }
    setSearchResults({ matches, fileCount: fileSet.size });
  }, [searchQuery, fileContents, matchCase, matchWholeWord, useRegex]);

  useEffect(() => {
    if (!showSearch) return;
    // Debounced: runSearch scans every open file's content line-by-line with
    // a regex — re-running it on every single keystroke of the query is real
    // work repeated needlessly while the user is still typing.
    const timer = window.setTimeout(() => runSearch(), 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery, matchCase, matchWholeWord, useRegex, showSearch, runSearch]);

  const handleReplaceAll = () => {
    if (!searchQuery.trim()) return;
    let count = 0;
    const newContents = { ...fileContents };
    for (const [fileName, content] of Object.entries(newContents)) {
      const flags = matchCase ? "g" : "gi";
      let pattern = useRegex
        ? searchQuery
        : searchQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (matchWholeWord) pattern = `\\b${pattern}\\b`;
      try {
        const regex = new RegExp(pattern, flags);
        const newContent = content.replace(regex, () => {
          count++;
          return searchReplace;
        });
        newContents[fileName] = newContent;
      } catch {
        /* invalid regex */
      }
    }
    setFileContents(newContents);
    toast.success(
      `Replaced ${count} occurrence(s) across ${searchResults?.fileCount ?? 0} file(s)`,
    );
    runSearch();
  };

  const jumpToMatch = (match: SearchMatch) => {
    openFile(match.fileName);
    setTimeout(() => {
      const editor = primaryEditorRef.current as any;
      if (editor) {
        editor.revealLineInCenter?.(match.lineNumber);
        editor.setPosition?.({
          lineNumber: match.lineNumber,
          column: match.matchStart + 1,
        });
      }
    }, 200);
  };

  const groupedResults = useMemo(
    () =>
      searchResults
        ? searchResults.matches.reduce<Record<string, SearchMatch[]>>((acc, m) => {
            if (!acc[m.fileName]) acc[m.fileName] = [];
            acc[m.fileName].push(m);
            return acc;
          }, {})
        : {},
    [searchResults],
  );

  // ─── Explorer file operations ─────────────────────────────────────────────
  const toggleFolder = (name: string) => {
    setExpandedFolders((prev) =>
      prev.includes(name) ? prev.filter((f) => f !== name) : [...prev, name],
    );
  };

  const openFile = useCallback(
    (name: string) => {
      setActiveFile(name);
      if (!openTabs.includes(name)) setOpenTabs((prev) => [...prev, name]);
    },
    [openTabs],
  );

  const closeTab = (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const newTabs = openTabs.filter((t) => t !== name);
    setOpenTabs(newTabs);
    if (activeFile === name) setActiveFile(newTabs[newTabs.length - 1] || "");
  };

  const saveFile = useCallback(
    async (fileName?: unknown) => {
      const target = typeof fileName === "string" ? fileName : activeFile;
      if (!target) return;
      let content = fileContents[target] ?? "";

      // For the active file, format (if enabled) and read directly from the
      // editor model — React state may lag behind by one keystroke.
      if (target === activeFile && primaryEditorRef.current) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const ed = primaryEditorRef.current as any;
        if (editorSettings?.formatOnSave) {
          try {
            await ed.getAction?.("editor.action.formatDocument")?.run();
          } catch {
            /* no formatter for language */
          }
        }
        content = ed.getValue?.() ?? content;
        if (content !== fileContents[target]) {
          setFileContents((prev) => ({ ...prev, [target]: content }));
        }
      }

      const wroteToDisk = await writeFileToDisk(target, content);
      setOriginalContents((prev) => ({ ...prev, [target]: content }));
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1500);
      toast.success(
        wroteToDisk
          ? `Saved ${target} to disk`
          : `Saved ${target} (browser session)`,
      );
      logActivity(`Saved ${target}`);
    },
    [activeFile, fileContents, editorSettings, writeFileToDisk],
  );

  const saveAllFiles = useCallback(async () => {
    const modified = Object.keys(fileContents).filter(
      (f) => fileContents[f] !== originalContents[f],
    );
    if (modified.length === 0) {
      toast.info("No unsaved changes");
      return;
    }
    let wroteToDisk = false;
    for (const f of modified) {
      wroteToDisk = (await writeFileToDisk(f, fileContents[f])) || wroteToDisk;
    }
    setOriginalContents({ ...fileContents });
    toast.success(
      `Saved ${modified.length} file(s)${wroteToDisk ? " to disk" : ""}`,
    );
    logActivity(`Saved ${modified.length} files`);
  }, [fileContents, originalContents, writeFileToDisk]);

  const deleteFile = async (name: string) => {
    setFileTree(removePathFromTree(fileTree, name));
    setOpenTabs((prev) => prev.filter((t) => t !== name));
    if (activeFile === name)
      setActiveFile(openTabs.filter((t) => t !== name)[0] || "");
    const newContents = { ...fileContents };
    delete newContents[name];
    setFileContents(newContents);
    setOriginalContents((prev) => {
      const n = { ...prev };
      delete n[name];
      return n;
    });
    const onDisk = await deleteFromDisk(name);
    toast.success(`Deleted ${name}${onDisk ? " from disk" : ""}`);
    logActivity(`Deleted ${name}`);
  };

  const deleteFolder = async (name: string) => {
    setFileTree(removePathFromTree(fileTree, name));
    // Drop all contained file contents/tabs as well
    const prefix = `${name}/`;
    setOpenTabs((prev) => prev.filter((t) => !t.startsWith(prefix)));
    setFileContents((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([k]) => !k.startsWith(prefix)),
      ),
    );
    setOriginalContents((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([k]) => !k.startsWith(prefix)),
      ),
    );
    const onDisk = await deleteFromDisk(name, true);
    toast.success(`Deleted folder ${name}${onDisk ? " from disk" : ""}`);
    logActivity(`Deleted folder ${name}`);
  };

  const renameItem = async (oldName: string, newName: string) => {
    const trimmed = newName.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    const parentPath = oldName.includes("/")
      ? oldName.slice(0, oldName.lastIndexOf("/"))
      : "";
    const resolvedName = trimmed.includes("/")
      ? trimmed
      : parentPath
        ? `${parentPath}/${trimmed}`
        : trimmed;

    if (!resolvedName || resolvedName === oldName) {
      setRenamingItem(null);
      return;
    }

    const existing = flattenFileTree(fileTree).some(
      (item) => item.name === resolvedName,
    );
    if (existing || fileContents[resolvedName] !== undefined) {
      toast.error(`${resolvedName} already exists`);
      setRenamingItem(null);
      return;
    }

    setFileTree(renamePathInTree(fileTree, oldName, resolvedName));

    const isFolder = fileTree.some((item) => {
      const stack = [item];
      while (stack.length) {
        const current = stack.pop()!;
        if (current.name === oldName) return current.type === "folder";
        stack.push(...(current.children || []));
      }
      return false;
    });

    if (isFolder) {
      const oldPrefix = `${oldName}/`;
      const newPrefix = `${resolvedName}/`;
      const newContents: Record<string, string> = {};
      const newOriginals: Record<string, string> = {};

      for (const [path, content] of Object.entries(fileContents)) {
        const nextPath = path.startsWith(oldPrefix)
          ? `${newPrefix}${path.slice(oldPrefix.length)}`
          : path;
        newContents[nextPath] = content;
      }
      for (const [path, content] of Object.entries(originalContents)) {
        const nextPath = path.startsWith(oldPrefix)
          ? `${newPrefix}${path.slice(oldPrefix.length)}`
          : path;
        newOriginals[nextPath] = content;
      }

      setFileContents(newContents);
      setOriginalContents(newOriginals);
      setOpenTabs((prev) =>
        prev.map((t) =>
          t.startsWith(oldPrefix)
            ? `${newPrefix}${t.slice(oldPrefix.length)}`
            : t,
        ),
      );
      if (activeFile.startsWith(oldPrefix)) {
        setActiveFile(`${newPrefix}${activeFile.slice(oldPrefix.length)}`);
      }
      setExpandedFolders((prev) =>
        prev.map((f) =>
          f === oldName
            ? resolvedName
            : f.startsWith(oldPrefix)
              ? `${newPrefix}${f.slice(oldPrefix.length)}`
              : f,
        ),
      );

      for (const [path, content] of Object.entries(newContents)) {
        if (path.startsWith(newPrefix)) await writeFileToDisk(path, content);
      }
      await deleteFromDisk(oldName, true);
    } else if (fileContents[oldName] !== undefined) {
      const content = fileContents[oldName];
      const newContents = { ...fileContents, [resolvedName]: content };
      delete newContents[oldName];
      setFileContents(newContents);
      setOriginalContents((prev) => {
        const n = { ...prev, [resolvedName]: prev[oldName] ?? content };
        delete n[oldName];
        return n;
      });
      // FS Access API has no portable rename — write new, delete old.
      if (await writeFileToDisk(resolvedName, content))
        await deleteFromDisk(oldName);
      setOpenTabs((prev) =>
        prev.map((t) => (t === oldName ? resolvedName : t)),
      );
      if (activeFile === oldName) setActiveFile(resolvedName);
    }

    setRenamingItem(null);
    toast.success(`Renamed to ${resolvedName}`);
  };

  const createNewFile = (parentFolder: string | null, name: string) => {
    if (!name.trim()) {
      setNewItemParent(null);
      setNewRootItemType(null);
      return;
    }
    const cleanName = name.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    const fullPath = parentFolder ? `${parentFolder}/${cleanName}` : cleanName;
    if (fileContents[fullPath] !== undefined) {
      toast.error(`${fullPath} already exists`);
      setNewItemParent(null);
      setNewRootItemType(null);
      setNewItemName("");
      return;
    }
    const lang = guessLanguage(name);
    const newFile: FileItem = { name: fullPath, type: "file", language: lang };
    if (!parentFolder) {
      setFileTree((prev) => [...prev, newFile]);
    } else {
      const addToTree = (items: FileItem[]): FileItem[] =>
        items.map((item) => {
          if (item.name === parentFolder && item.type === "folder")
            return { ...item, children: [...(item.children || []), newFile] };
          if (item.children)
            return { ...item, children: addToTree(item.children) };
          return item;
        });
      setFileTree(addToTree(fileTree));
    }
    setFileContents((prev) => ({ ...prev, [fullPath]: "" }));
    // Write-through to disk if backed by a real directory
    writeFileToDisk(fullPath, "").then((wrote) => {
      if (wrote) {
        setOriginalContents((prev) => ({ ...prev, [fullPath]: "" }));
        toast.success(`Created ${fullPath}`);
      } else {
        // In-memory project — persist immediately to localStorage
        toast.info(
          `Created ${fullPath} (in memory — open a folder to save to disk)`,
        );
      }
    });
    // Force immediate session save (don't wait for debounce)
    persistSession({
      projectName,
      fileTree: parentFolder
        ? (() => {
            const addToTree = (items: FileItem[]): FileItem[] =>
              items.map((item) => {
                if (item.name === parentFolder && item.type === "folder")
                  return {
                    ...item,
                    children: [...(item.children || []), newFile],
                  };
                if (item.children)
                  return { ...item, children: addToTree(item.children) };
                return item;
              });
            return addToTree(fileTree);
          })()
        : [...fileTree, newFile],
      fileContents: { ...fileContents, [fullPath]: "" },
      openTabs: [...openTabs, fullPath],
      activeFile: fullPath,
      expandedFolders,
    });
    logActivity(`Created ${fullPath}`);
    openFile(fullPath);
    setNewItemParent(null);
    setNewRootItemType(null);
    setNewItemName("");
    if (parentFolder)
      setExpandedFolders((prev) =>
        prev.includes(parentFolder) ? prev : [...prev, parentFolder],
      );
  };

  const createNewFolder = (parentFolder: string | null, name: string) => {
    if (!name.trim()) {
      setNewItemParent(null);
      setNewRootItemType(null);
      return;
    }
    const cleanName = name.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    const fullPath = parentFolder ? `${parentFolder}/${cleanName}` : cleanName;
    const exists = flattenFileTree(fileTree).some(
      (item) => item.name === fullPath,
    );
    if (exists) {
      toast.error(`${fullPath} already exists`);
      setNewItemParent(null);
      setNewRootItemType(null);
      setNewItemName("");
      return;
    }
    const newFolder: FileItem = {
      name: fullPath,
      type: "folder",
      children: [],
    };
    if (!parentFolder) {
      setFileTree((prev) => [...prev, newFolder]);
    } else {
      const addToTree = (items: FileItem[]): FileItem[] =>
        items.map((item) => {
          if (item.name === parentFolder && item.type === "folder")
            return { ...item, children: [...(item.children || []), newFolder] };
          if (item.children)
            return { ...item, children: addToTree(item.children) };
          return item;
        });
      setFileTree(addToTree(fileTree));
    }
    createFolderOnDisk(fullPath).then((wrote) => {
      if (wrote) {
        toast.success(`Created folder ${fullPath}`);
      } else {
        toast.info(
          `Created folder ${fullPath} (in memory — open a folder to save to disk)`,
        );
      }
    });
    // Force immediate session save
    persistSession({
      projectName,
      fileTree: parentFolder
        ? (() => {
            const addToTree = (items: FileItem[]): FileItem[] =>
              items.map((item) => {
                if (item.name === parentFolder && item.type === "folder")
                  return {
                    ...item,
                    children: [...(item.children || []), newFolder],
                  };
                if (item.children)
                  return { ...item, children: addToTree(item.children) };
                return item;
              });
            return addToTree(fileTree);
          })()
        : [...fileTree, newFolder],
      fileContents,
      openTabs,
      activeFile,
      expandedFolders: [...expandedFolders, fullPath],
    });
    logActivity(`Created folder ${fullPath}`);
    setNewItemParent(null);
    setNewRootItemType(null);
    setNewItemName("");
    setExpandedFolders((prev) => [...prev, fullPath]);
  };

  // ─── Terminal colorizer ───────────────────────────────────────────────────
  // Returns a base CSS class for overall line styling
  const getTermLineClass = (line: string): string => {
    if (line === "$ _") return "text-primary animate-blink";
    if (line.startsWith("$ ")) return "text-muted-foreground/70";
    if (line.startsWith(">>> ") || line === ">>>") return "text-green-400";
    if (line.startsWith("... ") || line === "...") return "text-yellow-400/80";
    if (
      line.startsWith("Traceback") ||
      /^(TypeError|ValueError|SyntaxError|NameError|AttributeError|IndexError|KeyError|RuntimeError|ZeroDivisionError|Exception|ModuleNotFoundError|ImportError|OSError|FileNotFoundError):/.test(
        line,
      )
    )
      return "text-red-400";
    if (/^\s+File "/.test(line)) return "text-red-400/70";
    if (line.includes("Error:") || line.startsWith("[error]"))
      return "text-red-400";
    if (line.includes("Python 3.") || line.startsWith('Type "help"'))
      return "text-muted-foreground/60 italic";
    if (line.includes("✓") || line.includes("Training complete"))
      return "text-green-400";
    if (line.includes("⚠") || line.includes("[warn]")) return "text-yellow-400";
    if (line.includes("[info]")) return "text-blue-400";
    if (line.includes("Epoch ") && line.includes("loss:"))
      return "text-primary";
    if (line.startsWith("  + ")) return "text-green-400";
    if (line.startsWith("added ") || line.includes("packages in"))
      return "text-muted-foreground";
    if (line.startsWith("TensorFlow.js") || line.includes("Backend:"))
      return "text-cyan-400";
    return "";
  };

  // Colorize Python output tokens (numbers, strings, booleans, None)
  const colorizeOutput = (line: string): React.ReactNode => {
    const tokens: { text: string; cls: string }[] = [];
    let remaining = line;
    while (remaining.length > 0) {
      // Python string literals (single or double quoted)
      const strMatch = remaining.match(
        /^('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/,
      );
      if (strMatch) {
        tokens.push({ text: strMatch[0], cls: "text-yellow-300" });
        remaining = remaining.slice(strMatch[0].length);
        continue;
      }
      // Numbers (int, float, complex, hex)
      const numMatch = remaining.match(
        /^-?(?:0x[\da-fA-F]+|\d+\.?\d*(?:[eE][+-]?\d+)?)/,
      );
      if (numMatch) {
        tokens.push({ text: numMatch[0], cls: "text-cyan-300" });
        remaining = remaining.slice(numMatch[0].length);
        continue;
      }
      // Booleans and None
      const boolMatch = remaining.match(/^(True|False|None)\b/);
      if (boolMatch) {
        tokens.push({ text: boolMatch[0], cls: "text-purple-400" });
        remaining = remaining.slice(boolMatch[0].length);
        continue;
      }
      // Brackets/braces/parens color
      if ("[]{}()".includes(remaining[0])) {
        tokens.push({ text: remaining[0], cls: "text-muted-foreground/70" });
        remaining = remaining.slice(1);
        continue;
      }
      tokens.push({ text: remaining[0], cls: "" });
      remaining = remaining.slice(1);
    }
    return (
      <>
        {tokens.map((t, i) =>
          t.cls ? (
            <span key={i} className={t.cls}>
              {t.text}
            </span>
          ) : (
            t.text
          ),
        )}
      </>
    );
  };

  // Rich terminal line renderer with per-token colorization
  const renderTermLine = (line: string): React.ReactNode => {
    // Traceback / error type lines: red
    if (
      line.startsWith("Traceback") ||
      /^(TypeError|ValueError|SyntaxError|NameError|AttributeError|IndexError|KeyError|RuntimeError|ZeroDivisionError|Exception|ModuleNotFoundError|ImportError|OSError|FileNotFoundError):/.test(
        line,
      )
    ) {
      return <span className="text-red-400">{line}</span>;
    }
    // Indented traceback context
    if (/^\s+File "/.test(line) || /^\s+\^+/.test(line)) {
      return <span className="text-red-400/70">{line}</span>;
    }
    // Error lines
    if (line.includes("Error:") || line.startsWith("[error]")) {
      return <span className="text-red-400">{line}</span>;
    }
    // REPL output lines (not prompts, not $ commands) — tokenize
    if (
      !line.startsWith(">>>") &&
      !line.startsWith("...") &&
      !line.startsWith("$") &&
      line !== "$ _"
    ) {
      return colorizeOutput(line);
    }
    // Prompts
    if (line.startsWith(">>>"))
      return <span className="text-green-400">{line}</span>;
    if (line.startsWith("..."))
      return <span className="text-yellow-400/80">{line}</span>;
    return <>{line}</>;
  };

  // ─── Monaco config ────────────────────────────────────────────────────────
  // Extension-provided themes (Extensions view) take precedence over the
  // default light/dark pair.
  const [extensionTheme, setExtensionTheme] = useState<string | null>(null);

  useEffect(() => {
    setExtensionTheme(getActiveEditorTheme());
  }, []);

  const [, setExtensionVersion] = useState(0);
  useEffect(() => {
    const handler = () => {
      setExtensionTheme(getActiveEditorTheme());
      setExtensionVersion((v) => v + 1); // re-render for icon/format extension changes
    };
    window.addEventListener("studio:extensionsChanged", handler);
    return () =>
      window.removeEventListener("studio:extensionsChanged", handler);
  }, []);

  // ─── Auto Save extension support (silent flush, no toasts) ────────────────
  useEffect(() => {
    const onAutoSave = () => {
      const modified = Object.keys(fileContents).filter(
        (f) => fileContents[f] !== originalContents[f],
      );
      if (modified.length === 0) return;
      modified.forEach((f) => writeFileToDisk(f, fileContents[f]));
      setOriginalContents({ ...fileContents });
    };
    window.addEventListener("studio:autoSave", onAutoSave);
    return () => window.removeEventListener("studio:autoSave", onAutoSave);
  }, [fileContents, originalContents, writeFileToDisk]);
  const monacoTheme =
    extensionTheme ?? (resolvedTheme === "dark" ? "vs-dark" : "light");
  const monacoOptions = useMemo(
    () => ({
      fontSize: editorSettings?.fontSize ?? 16,
      lineHeight: 24,
      fontFamily:
        editorSettings?.fontFamily ??
        "'Fira Code', 'Cascadia Code', 'Consolas', monospace",
      fontLigatures: true,
      minimap: { enabled: editorSettings?.minimap ?? true },
      scrollBeyondLastLine: false,
      lineNumbers: (editorSettings?.lineNumbers ?? "on") as "on" | "off",
      tabSize: editorSettings?.tabSize ?? 4,
      wordWrap: (editorSettings?.wordWrap ?? "off") as "on" | "off",
      renderWhitespace: "selection" as const,
      cursorStyle: "line" as const,
      cursorBlinking: (editorSettings?.cursorBlinking ?? "smooth") as
        | "smooth"
        | "blink"
        | "solid"
        | "expand"
        | "phase",
      renderLineHighlight: (editorSettings?.renderLineHighlight ?? "line") as
        | "none"
        | "gutter"
        | "line"
        | "all",
      smoothScrolling: true,
      cursorSmoothCaretAnimation: "on" as const,
      bracketPairColorization: { enabled: true },
      formatOnPaste: editorSettings?.formatOnPaste ?? true,
      quickSuggestions: editorSettings?.autoComplete ?? true,
      quickSuggestionsDelay: editorSettings?.suggestionDelay ?? 300,
      suggest: { showKeywords: true, showSnippets: true },
      parameterHints: { enabled: editorSettings?.autoComplete ?? true },
      codeLens: true,
    }),
    [editorSettings],
  );

  const getMonacoLanguage = (filename: string) => {
    const ext = filename.split(".").pop() || "";
    return extToMonacoLang[ext] || "plaintext";
  };

  const handlePrimaryMount: OnMount = (editor, monaco) => {
    primaryEditorRef.current = editor;
    editorRefCallback?.(editor);
    // Share the monaco namespace so the extension system can register
    // themes, formatters and tokenizers against it.
    setMonacoInstance(monaco);
    applyExtensionEffects(monaco);
    editor.onDidChangeCursorPosition((e) => {
      cursorPosRef.current = { line: e.position.lineNumber, col: e.position.column };
      onCursorChange?.({
        line: e.position.lineNumber,
        col: e.position.column,
        language: currentLangRef.current,
      });
    });
    // Any marker change can affect the active model's counts (and cheap to
    // recompute), so no need to filter by which URI changed.
    monaco.editor.onDidChangeMarkers(() => {
      computeEditorStatus();
    });
    computeEditorStatus();

    // Real (if basic) Python diagnostics: no language server exists for
    // Python here, so this is the one signal that can be real rather than
    // always-zero — a debounced syntax-only check via the already-running
    // Pyodide worker, converted into real Monaco markers. Registered once;
    // Monaco keeps onDidChangeModelContent following whichever model is
    // currently attached across tab switches.
    let syntaxCheckTimer: ReturnType<typeof setTimeout> | null = null;
    editor.onDidChangeModelContent(() => {
      const model = editor.getModel();
      if (!model || model.getLanguageId() !== "python") return;
      if (syntaxCheckTimer) clearTimeout(syntaxCheckTimer);
      syntaxCheckTimer = setTimeout(() => {
        // Never contend with an actual Run for the single-threaded worker.
        if (pyodideStatusRef.current !== "ready") return;
        const src = model.getValue();
        void pyodideCheckSyntax(src).then((result) => {
          // Model or content may have moved on during the round-trip.
          if (editor.getModel() !== model || model.getValue() !== src) return;
          monaco.editor.setModelMarkers(
            model,
            "pyodide-syntax",
            result
              ? [
                  {
                    startLineNumber: result.line,
                    startColumn: result.col,
                    endLineNumber: result.line,
                    endColumn: result.col + 1,
                    message: result.message,
                    severity: monaco.MarkerSeverity.Error,
                  },
                ]
              : [],
          );
        });
      }, 600);
    });
  };

  // ─── Render file tree ─────────────────────────────────────────────────────
  const renderTree = (items: FileItem[], depth = 0): React.ReactNode =>
    items.map((item) => {
      const displayName = item.name.includes("/")
        ? item.name.split("/").pop()!
        : item.name;
      return (
        <div key={item.name + depth}>
          {item.type === "folder" ? (
            <ContextMenu>
              <ContextMenuTrigger>
                <button
                  onClick={() => toggleFolder(item.name)}
                  className="flex items-center gap-2 w-full text-left py-1.5 px-2 text-sm hover:bg-muted/50 transition-colors rounded-sm text-muted-foreground"
                  style={{ paddingLeft: `${depth * 12 + 8}px` }}
                >
                  {expandedFolders.includes(item.name) ? (
                    <>
                      <ChevronDown className="h-4 w-4 shrink-0" />
                      <FolderOpen className="h-4 w-4 text-accent shrink-0" />
                    </>
                  ) : (
                    <>
                      <ChevronRight className="h-4 w-4 shrink-0" />
                      <Folder className="h-4 w-4 text-accent shrink-0" />
                    </>
                  )}
                  {renamingItem === item.name ? (
                    <input
                      className="bg-studio-bg border border-primary rounded px-1.5 py-0.5 text-sm text-foreground outline-none flex-1"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => renameItem(item.name, renameValue)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          renameItem(item.name, renameValue);
                        if (e.key === "Escape") setRenamingItem(null);
                      }}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span className="truncate">{displayName}</span>
                  )}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent className="text-sm w-56">
                <ContextMenuItem
                  onClick={() => {
                    setNewItemParent(item.name);
                    setNewItemType("file");
                    setNewRootItemType(null);
                    setNewItemName("");
                    setExpandedFolders((p) =>
                      p.includes(item.name) ? p : [...p, item.name],
                    );
                  }}
                >
                  <Plus className="h-4 w-4 mr-2" /> New File
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    setNewItemParent(item.name);
                    setNewItemType("folder");
                    setNewRootItemType(null);
                    setNewItemName("");
                  }}
                >
                  <FolderPlus className="h-4 w-4 mr-2" /> New Folder
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => {
                    setRenamingItem(item.name);
                    setRenameValue(item.name);
                  }}
                >
                  Rename
                </ContextMenuItem>
                <ContextMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => deleteFolder(item.name)}
                >
                  Delete Folder
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => {
                    navigator.clipboard.writeText(item.name);
                    toast.success("Path copied");
                  }}
                >
                  Copy Path
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          ) : (
            <ContextMenu>
              <ContextMenuTrigger>
                <button
                  onClick={() => openFile(item.name)}
                  className={`flex items-center gap-2 w-full text-left py-1.5 px-2 text-sm hover:bg-muted/50 transition-colors rounded-sm ${
                    activeFile === item.name
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground"
                  }`}
                  style={{ paddingLeft: `${depth * 12 + 8 + 14}px` }}
                >
                  <FileIcon language={item.language} />
                  {renamingItem === item.name ? (
                    <input
                      className="bg-studio-bg border border-primary rounded px-1.5 py-0.5 text-sm text-foreground outline-none flex-1"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onBlur={() => renameItem(item.name, renameValue)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          renameItem(item.name, renameValue);
                        if (e.key === "Escape") setRenamingItem(null);
                      }}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span className="truncate">{displayName}</span>
                  )}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent className="text-sm w-56">
                <ContextMenuItem onClick={() => openFile(item.name)}>
                  Open
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    setSplitMode(true);
                    setSplitFile(item.name);
                  }}
                >
                  Open to the Side
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => {
                    setRenamingItem(item.name);
                    setRenameValue(item.name);
                  }}
                >
                  Rename
                </ContextMenuItem>
                <ContextMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => deleteFile(item.name)}
                >
                  Delete
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => {
                    navigator.clipboard.writeText(item.name);
                    toast.success("Path copied");
                  }}
                >
                  Copy Path
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    navigator.clipboard.writeText(
                      fileContents[item.name] || "",
                    );
                    toast.success("Content copied");
                  }}
                >
                  Copy Content
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )}

          {newItemParent === item.name && item.type === "folder" && (
            <div
              style={{ paddingLeft: `${(depth + 1) * 12 + 8}px` }}
              className="pr-2 py-1"
            >
              <input
                className="w-full bg-studio-bg border border-primary rounded px-2 py-1 text-sm text-foreground outline-none"
                placeholder={
                  newItemType === "file" ? "filename.js" : "folder name"
                }
                value={newItemName}
                onChange={(e) => setNewItemName(e.target.value)}
                onBlur={() => {
                  if (newItemName.trim()) {
                    if (newItemType === "file")
                      createNewFile(item.name, newItemName);
                    else createNewFolder(item.name, newItemName);
                  } else {
                    setNewItemParent(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (newItemType === "file")
                      createNewFile(item.name, newItemName);
                    else createNewFolder(item.name, newItemName);
                  }
                  if (e.key === "Escape") {
                    setNewItemParent(null);
                    setNewItemName("");
                  }
                }}
                autoFocus
              />
            </div>
          )}
          {item.type === "folder" &&
            expandedFolders.includes(item.name) &&
            item.children &&
            renderTree(item.children, depth + 1)}
        </div>
      );
    });

  // ─── Editor pane ──────────────────────────────────────────────────────────
  const renderEditorPane = (file: string, isPrimary: boolean) => {
    const paneCode = fileContents[file] || "";
    const monacoLang = getMonacoLanguage(file);

    return (
      <div className="@container h-full flex flex-col bg-studio-panel">
        <div className="flex items-center border-b border-studio-border bg-studio-tab-inactive shrink-0">
          <div className="flex-1 flex overflow-x-auto">
            {openTabs.map((tab) => (
              <button
                key={tab}
                onClick={() =>
                  isPrimary ? setActiveFile(tab) : setSplitFile(tab)
                }
                className={`group flex items-center gap-2.5 px-4 py-2.5 text-sm border-r border-studio-border whitespace-nowrap transition-colors ${
                  (isPrimary ? activeFile : splitFile) === tab
                    ? "bg-studio-tab-active text-foreground border-t-2 border-t-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileIcon language={languageMap[tab]} />
                {tab}
                {isModified(tab) && (
                  <span className="w-2.5 h-2.5 rounded-full bg-primary/60" />
                )}
                <X
                  className="h-4 w-4 opacity-0 group-hover:opacity-50 hover:!opacity-100 hover:text-destructive transition-opacity"
                  onClick={(e) => closeTab(tab, e)}
                />
              </button>
            ))}
          </div>
          {isPrimary && (
            <div className="flex items-center gap-1 px-2 shrink-0 overflow-x-auto max-w-full">
              {/* TF.js status indicator */}
              <div className="flex items-center gap-1.5 mr-1 shrink-0">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${tfjsStatus === "ready" ? "bg-success" : tfjsStatus === "loading" ? "bg-warning animate-pulse" : tfjsStatus === "running" ? "bg-primary animate-pulse" : "bg-red-400"}`}
                />
                <span className="text-xs text-muted-foreground/60 font-mono hidden @xl:block">
                  {tfjsStatus === "loading"
                    ? "TF.js loading…"
                    : tfjsStatus === "ready"
                      ? "TF.js ready"
                      : tfjsStatus === "running"
                        ? "Running…"
                        : "TF.js error"}
                </span>
              </div>
              {resourceStats?.backend === "webgpu" && gpuKind !== "unknown" && (
                <div
                  className="flex items-center gap-1.5 mr-1 shrink-0"
                  title={gpuAdapterInfo?.description || ""}
                >
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      gpuKind === "dedicated"
                        ? "bg-success"
                        : gpuKind === "integrated"
                          ? "bg-warning"
                          : "bg-red-400"
                    }`}
                  />
                  <span className="text-xs text-muted-foreground/60 font-mono hidden @xl:block">
                    {gpuKind === "dedicated"
                      ? "Dedicated GPU"
                      : gpuKind === "integrated"
                        ? "Integrated GPU ⚠"
                        : "Software GPU ⚠"}
                  </span>
                </div>
              )}
              {savedFlash && (
                <span className="text-xs text-primary animate-fade-in">
                  Saved ✓
                </span>
              )}
              {dataRegistry.sources.length > 0 && (
                <select
                  className="h-9 text-xs rounded border border-studio-border bg-studio-bg px-2 max-w-[160px]"
                  value={selectedSourceId ?? ""}
                  onChange={(e) => setSelectedSourceId(e.target.value || null)}
                  title="Active dataset for this run"
                >
                  <option value="">No dataset</option>
                  {dataRegistry.sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {s.access === "cursor"
                        ? ` (${s.totalRows.toLocaleString()} rows)`
                        : ""}
                    </option>
                  ))}
                </select>
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                onClick={saveFile}
                title="Save (⌘S)"
              >
                <Save className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                onClick={() => {
                  setSplitMode((p) => !p);
                  if (!splitFile)
                    setSplitFile(
                      openTabs.find((t) => t !== activeFile) || activeFile,
                    );
                }}
                title="Split Editor"
              >
                <Columns2 className="h-4 w-4" />
              </Button>
              {sharedDataset && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 gap-2 text-sm px-3 text-primary border border-primary/20 hover:bg-primary/10"
                  title={`Insert hubData snippet (${sharedDataset.name})`}
                  onClick={() => {
                    const numericHeaders = sharedDataset.headers.filter((h) => {
                      const vals = sharedDataset.records.map((r) => r[h]);
                      return vals.every(
                        (v) => typeof v === "number" || !isNaN(Number(v)),
                      );
                    });
                    const featureHeaders = numericHeaders.slice(0, -1);
                    const labelHeader =
                      numericHeaders[numericHeaders.length - 1] ||
                      sharedDataset.headers[sharedDataset.headers.length - 1];
                    const snippet = [
                      `// Data Hub: ${sharedDataset.name} (${sharedDataset.records.length} rows × ${sharedDataset.headers.length} cols)`,
                      `// hubData is pre-injected — available globally`,
                      `// Columns: ${sharedDataset.headers.join(", ")}`,
                      ``,
                      `const xs = tf.tensor2d(hubData.map(d => [${featureHeaders.map((h) => `d["${h}"]`).join(", ")}]));`,
                      `const ys = tf.tensor1d(hubData.map(d => +d["${labelHeader}"]));`,
                      `console.log('Dataset shape — xs:', xs.shape, 'ys:', ys.shape);`,
                    ].join("\n");
                    const editor = primaryEditorRef.current as {
                      getPosition?: () => {
                        lineNumber: number;
                        column: number;
                      };
                      executeEdits?: (source: string, edits: object[]) => void;
                      focus?: () => void;
                    } | null;
                    if (editor?.getPosition && editor?.executeEdits) {
                      const position = editor.getPosition()!;
                      editor.executeEdits("insert-data-snippet", [
                        {
                          range: {
                            startLineNumber: position.lineNumber,
                            startColumn: position.column,
                            endLineNumber: position.lineNumber,
                            endColumn: position.column,
                          },
                          text: snippet,
                        },
                      ]);
                      editor.focus?.();
                      toast.success(
                        `Data snippet inserted — ${sharedDataset.records.length} rows ready as hubData`,
                      );
                    } else {
                      navigator.clipboard.writeText(snippet);
                      toast.success("Snippet copied to clipboard");
                    }
                  }}
                >
                  <Database className="h-4 w-4" />
                  Insert Data
                </Button>
              )}
              <Button
                size="sm"
                className="h-9 gap-2 bg-primary text-primary-foreground hover:bg-primary/90 text-sm px-4"
                onClick={runActiveFile}
                disabled={isRunning}
              >
                {isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {isRunning ? "Running…" : "RUN"}
              </Button>
              {isRunning && (
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-9 gap-2 text-sm px-4"
                  onClick={stopActiveRun}
                >
                  <Square className="h-4 w-4" />
                  STOP
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2 px-4 py-2 text-sm text-muted-foreground border-b border-studio-border bg-studio-panel shrink-0">
          <span className="shrink-0">{projectName}</span>
          <ChevronRight className="h-4 w-4 shrink-0" />
          <span className="text-foreground truncate min-w-0" title={file}>{file}</span>
        </div>

        <div className="flex-1 overflow-hidden">
          {file ? (
            <Editor
              height="100%"
              // Both panes and layout transitions can share this URI. Disposing its
              // model while the replacement pane mounts crashes Monaco's widget view.
              keepCurrentModel
              path={file}
              language={monacoLang}
              value={paneCode}
              theme={monacoTheme}
              options={monacoOptions}
              onChange={(value) => {
                if (isPrimary) updateEditorBuffer(activeFile, value ?? "");
                else if (splitFile) updateEditorBuffer(splitFile, value ?? "");
              }}
              onMount={
                isPrimary
                  ? handlePrimaryMount
                  : (editor) => {
                      splitEditorRef.current = editor;
                    }
              }
              loading={
                <div className="h-full flex items-center justify-center text-muted-foreground text-sm bg-studio-panel">
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Loading editor...
                </div>
              }
            />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
              No file open
            </div>
          )}
        </div>
      </div>
    );
  };

  // ─── Terminal pane ────────────────────────────────────────────────────────
  const termTabs = [
    "Terminal",
    "npm",
    "Output",
    "Charts",
    "Resources",
    "Problems",
    "GitLens",
  ];

  const renderTerminal = () => (
    <div className="h-full bg-studio-terminal flex flex-col border-t border-studio-border">
      <div className="flex items-center justify-between border-b border-studio-border shrink-0">
        <div className="flex flex-1 min-w-0 overflow-x-auto">
          {termTabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTermTab(tab)}
              className={`px-4 py-2 text-sm border-b-2 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                activeTermTab === tab
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab === "Terminal" && <Terminal className="h-4 w-4" />}
              {tab === "npm" && <PackageOpen className="h-4 w-4" />}
              {tab === "Charts" && <BarChart3 className="h-4 w-4" />}
              {tab === "Resources" && <Activity className="h-4 w-4" />}
              {tab}
              {tab === "Charts" && showTrainingChart && (
                <span className="h-1.5 w-1.5 rounded-full bg-primary animate-pulse" />
              )}
            </button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 mr-1 shrink-0"
          onClick={() => setTerminalOpen(false)}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {activeTermTab === "npm" ? (
        <NpmPanel
          installedPackages={installedNpmPackages}
          packageInput={npmPackageInput}
          setPackageInput={setNpmPackageInput}
          onInstall={(pkg) => {
            handleNpmCommand(`npm install ${pkg}`);
            setNpmPackageInput("");
          }}
          installing={npmInstalling}
        />
      ) : activeTermTab === "Output" ? (
        <>
          <div className="flex items-center justify-between px-3 py-2 border-b border-studio-border shrink-0">
            <span className="text-xs text-muted-foreground">
              stdout / stderr from last run
            </span>
            <button
              onClick={() => setOutputLines([])}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded hover:bg-muted"
            >
              Clear
            </button>
          </div>
          <ScrollArea className="flex-1 p-3">
            <pre className="font-mono text-sm leading-6 whitespace-pre-wrap">
              {outputLines.length === 0 ? (
                <div className="text-muted-foreground/50">
                  No output yet. Run a file (▶) to see output here.
                </div>
              ) : (
                outputLines.map((line, i) => (
                  <div key={i} className={getTermLineClass(line)}>
                    {renderTermLine(line) || "\u00A0"}
                  </div>
                ))
              )}
            </pre>
          </ScrollArea>
        </>
      ) : activeTermTab === "Resources" ? (
        <ResourceMonitor
          resourceStats={resourceStats}
          tfjsStatus={tfjsStatus}
          modelEstimate={codeEstimate ?? undefined}
        />
      ) : activeTermTab === "Charts" ? (
        trainingData.length > 0 ? (
          <TrainingChart data={trainingData} fillContainer />
        ) : (
          <div className="flex-1 flex items-center justify-center text-muted-foreground text-sm">
            No training metrics yet — run a training script to see live charts
            here.
          </div>
        )
      ) : (
        <>
          <ScrollArea className="flex-1 p-3">
            <pre className="font-mono text-sm leading-6 whitespace-pre-wrap">
              {(activeTermTab === "Terminal"
                ? terminalLines
                : [
                    activeTermTab === "Problems"
                      ? "No problems detected."
                      : activeTermTab === "GitLens"
                        ? "Open the Source Control view (⌘⇧G) for branches, commits and history."
                        : "",
                  ]
              ).map((line, i) => (
                <div
                  key={i}
                  className={`${getTermLineClass(line)} text-muted-foreground`}
                >
                  {renderTermLine(line) || "\u00A0"}
                </div>
              ))}
            </pre>
          </ScrollArea>
        </>
      )}

      {activeTermTab === "Terminal" && (
        <div className="flex items-center border-t border-studio-border px-3 py-2 gap-2 shrink-0">
          <span
            className={`text-sm font-mono shrink-0 ${replMode ? "text-green-400" : "text-primary"}`}
          >
            {replMode ? (replContinuation ? "..." : ">>>") : "$"}
          </span>
          <input
            ref={termInputRef}
            value={terminalInput}
            onChange={(e) => setTerminalInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                if (replMode) runReplLine(terminalInput);
                else handleTerminalCommand(terminalInput);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (replMode) {
                  const idx = Math.min(
                    replHistoryIndex + 1,
                    replHistory.length - 1,
                  );
                  setReplHistoryIndex(idx);
                  setTerminalInput(replHistory[idx] ?? "");
                } else {
                  const idx = Math.min(
                    termHistoryIndex + 1,
                    termHistory.length - 1,
                  );
                  setTermHistoryIndex(idx);
                  setTerminalInput(termHistory[idx] ?? "");
                }
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (replMode) {
                  const idx = Math.max(replHistoryIndex - 1, -1);
                  setReplHistoryIndex(idx);
                  setTerminalInput(idx === -1 ? "" : (replHistory[idx] ?? ""));
                } else {
                  const idx = Math.max(termHistoryIndex - 1, -1);
                  setTermHistoryIndex(idx);
                  setTerminalInput(idx === -1 ? "" : (termHistory[idx] ?? ""));
                }
              } else if (e.key === "d" && e.ctrlKey && replMode) {
                setReplMode(false);
                setReplContinuation(false);
                setReplPendingBlock([]);
                setTerminalLines((prev) => [...prev.slice(0, -1), "$ _"]);
              } else if (e.key === "c" && e.ctrlKey) {
                setTerminalInput("");
                if (isRunning) {
                  stopActiveRun();
                }
              }
            }}
            className="flex-1 bg-transparent text-sm font-mono text-foreground outline-none placeholder:text-muted-foreground/40"
            placeholder={
              replMode ? "" : "Type a command… (try: node src/train.js)"
            }
            spellCheck={false}
            autoComplete="off"
          />
        </div>
      )}
    </div>
  );

  // ─── Sidebar ──────────────────────────────────────────────────────────────
  const renderSidebar = () => (
    <div className="h-full bg-studio-sidebar border-r border-studio-border flex flex-col">
      {showSearch ? (
        <>
          <div className="px-4 py-3 text-sm font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0 flex items-center justify-between">
            Search
            <div className="flex gap-1">
              <button
                className={`h-7 w-7 flex items-center justify-center rounded text-xs font-bold ${searchReplaceMode ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                onClick={() => setSearchReplaceMode((p) => !p)}
                title="Toggle Replace"
              >
                ↕
              </button>
              <button
                className="h-7 w-7 flex items-center justify-center rounded hover:bg-muted"
                onClick={runSearch}
                title="Refresh"
              >
                <RefreshCw className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
          </div>
          <div className="p-3 space-y-2 shrink-0">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search..."
                className="h-9 text-sm pl-8 pr-20 bg-studio-bg border-studio-border"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") runSearch();
                }}
                autoFocus
              />
              <div className="absolute right-1 top-1/2 -translate-y-1/2 flex gap-0.5">
                <button
                  className={`h-6 w-6 flex items-center justify-center rounded text-xs font-bold ${matchCase ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                  onClick={() => setMatchCase((p) => !p)}
                  title="Match Case"
                >
                  <CaseSensitive className="h-4 w-4" />
                </button>
                <button
                  className={`h-6 w-6 flex items-center justify-center rounded text-xs font-bold ${matchWholeWord ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                  onClick={() => setMatchWholeWord((p) => !p)}
                  title="Match Whole Word"
                >
                  <WholeWord className="h-4 w-4" />
                </button>
                <button
                  className={`h-6 w-6 flex items-center justify-center rounded text-xs font-bold ${useRegex ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
                  onClick={() => setUseRegex((p) => !p)}
                  title="Use Regex"
                >
                  <Regex className="h-4 w-4" />
                </button>
              </div>
            </div>
            {searchReplaceMode && (
              <div className="flex gap-1">
                <Input
                  placeholder="Replace..."
                  className="h-9 text-sm flex-1 bg-studio-bg border-studio-border"
                  value={searchReplace}
                  onChange={(e) => setSearchReplace(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 px-3 text-sm shrink-0"
                  onClick={handleReplaceAll}
                >
                  Replace All
                </Button>
              </div>
            )}
            {searchResults && (
              <div className="text-[10px] text-muted-foreground">
                {searchResults.matches.length} result
                {searchResults.matches.length !== 1 ? "s" : ""} in{" "}
                {searchResults.fileCount} file
                {searchResults.fileCount !== 1 ? "s" : ""}
              </div>
            )}
          </div>
          <ScrollArea className="flex-1 px-1">
            {searchQuery && !searchResults && (
              <div className="p-4 text-xs text-muted-foreground text-center">
                Press Enter to search
              </div>
            )}
            {searchResults && searchResults.matches.length === 0 && (
              <div className="p-4 text-xs text-muted-foreground text-center">
                No results for "{searchQuery}"
              </div>
            )}
            {Object.entries(groupedResults).map(([fileName, matches]) => (
              <div key={fileName}>
                <button
                  className="flex items-center gap-1.5 w-full text-left py-1 px-2 hover:bg-muted/50 rounded-sm"
                  onClick={() =>
                    setCollapsedSearchFiles((prev) => {
                      const s = new Set(prev);
                      if (s.has(fileName)) s.delete(fileName);
                      else s.add(fileName);
                      return s;
                    })
                  }
                >
                  {collapsedSearchFiles.has(fileName) ? (
                    <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
                  )}
                  <FileIcon language={languageMap[fileName]} />
                  <span className="text-xs text-foreground truncate flex-1">
                    {fileName}
                  </span>
                  <Badge
                    variant="secondary"
                    className="text-[9px] h-4 px-1 ml-auto shrink-0"
                  >
                    {matches.length}
                  </Badge>
                </button>
                {!collapsedSearchFiles.has(fileName) &&
                  matches.map((match, idx) => (
                    <button
                      key={idx}
                      className="w-full text-left py-0.5 pl-8 pr-2 hover:bg-muted/30 rounded-sm"
                      onClick={() => jumpToMatch(match)}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-muted-foreground font-mono w-6 shrink-0 text-right">
                          {match.lineNumber}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono truncate">
                          {match.lineContent.substring(0, match.matchStart)}
                          <mark className="bg-primary/30 text-foreground rounded-sm">
                            {match.lineContent.substring(
                              match.matchStart,
                              match.matchEnd,
                            )}
                          </mark>
                          {match.lineContent.substring(match.matchEnd)}
                        </span>
                      </div>
                    </button>
                  ))}
              </div>
            ))}
            {!searchQuery && (
              <div className="p-4 text-xs text-muted-foreground text-center">
                Search across all files in the project.
              </div>
            )}
          </ScrollArea>
        </>
      ) : showSourceControl ? (
        <SourceControlView />
      ) : (
        <>
          <div className="px-4 py-3 text-sm font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0 flex items-center justify-between">
            Explorer
            <div className="flex gap-1">
              <button
                className="h-7 w-7 flex items-center justify-center hover:bg-muted rounded"
                onClick={() => {
                  setNewItemParent(null);
                  setNewItemType("file");
                  setNewRootItemType("file");
                  setNewItemName("");
                }}
                title="New File"
              >
                <Plus className="h-4 w-4 text-muted-foreground" />
              </button>
              <button
                className="h-7 w-7 flex items-center justify-center hover:bg-muted rounded"
                onClick={() => {
                  setNewItemParent(null);
                  setNewItemType("folder");
                  setNewRootItemType("folder");
                  setNewItemName("");
                }}
                title="New Folder"
              >
                <FolderPlus className="h-4 w-4 text-muted-foreground" />
              </button>
              <button
                className="h-7 w-7 flex items-center justify-center hover:bg-muted rounded"
                onClick={openFolder}
                title="Open Folder"
              >
                <FolderOpenIcon className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
          </div>

          <div className="px-4 py-2 text-xs font-semibold uppercase text-muted-foreground/60 tracking-wider">
            Open Editors
          </div>
          <div className="px-1 mb-2">
            {openTabs.map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveFile(tab)}
                className={`flex items-center gap-2 w-full text-left py-1.5 px-2 text-sm rounded-sm ${activeFile === tab ? "text-primary" : "text-muted-foreground"}`}
              >
                <FileIcon language={languageMap[tab]} />
                <span className="truncate">{tab}</span>
                {isModified(tab) && (
                  <span className="w-2 h-2 rounded-full bg-primary/60 ml-auto" />
                )}
              </button>
            ))}
          </div>

          <div className="px-4 py-2 text-xs font-semibold uppercase text-muted-foreground/60 tracking-wider border-t border-studio-border flex items-center justify-between">
            <span>{projectName}</span>
            <button
              className="h-7 w-7 flex items-center justify-center hover:bg-destructive/20 rounded text-muted-foreground hover:text-destructive transition-colors"
              onClick={closeProject}
              title="Close Project"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {projectOpened && (
            <div className="px-4 pb-2 text-[11px] leading-snug text-muted-foreground" data-testid="project-storage-note">
              {hasDiskAccess ? (
                <span>Saving to a folder on your computer.</span>
              ) : canSaveToFolder() ? (
                <span>
                  Saved in this browser only.{" "}
                  <button
                    type="button"
                    className="font-medium text-primary hover:underline"
                    title={BROWSER_ONLY_EXPLANATION}
                    onClick={() => currentProjectId && void connectFolder(currentProjectId, projectName)}
                  >
                    Save to a folder…
                  </button>
                </span>
              ) : (
                <span title={BROWSER_ONLY_EXPLANATION}>
                  Saved in this browser. {NO_FOLDER_SUPPORT_EXPLANATION}
                </span>
              )}
            </div>
          )}

          <ScrollArea className="flex-1 px-1">
            {newRootItemType === "file" && (
              <div className="px-2 py-0.5">
                <input
                  className="w-full bg-studio-bg border border-primary rounded px-2 py-1 text-sm text-foreground outline-none"
                  placeholder="filename.js"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  onBlur={() => {
                    if (newItemName.trim()) createNewFile(null, newItemName);
                    else {
                      setNewRootItemType(null);
                      setNewItemName("");
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createNewFile(null, newItemName);
                    if (e.key === "Escape") {
                      setNewItemParent(null);
                      setNewRootItemType(null);
                      setNewItemName("");
                    }
                  }}
                  autoFocus
                />
              </div>
            )}
            {newRootItemType === "folder" && (
              <div className="px-2 py-0.5">
                <input
                  className="w-full bg-studio-bg border border-primary rounded px-2 py-1 text-sm text-foreground outline-none"
                  placeholder="folder name"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  onBlur={() => {
                    if (newItemName.trim()) createNewFolder(null, newItemName);
                    else {
                      setNewRootItemType(null);
                      setNewItemName("");
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createNewFolder(null, newItemName);
                    if (e.key === "Escape") {
                      setNewItemParent(null);
                      setNewRootItemType(null);
                      setNewItemName("");
                    }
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
  );

  // ─── Hidden file inputs ───────────────────────────────────────────────────
  const hiddenInputs = (
    <>
      <input
        ref={folderInputRef}
        type="file"
        {...{ webkitdirectory: "" }}
        multiple
        className="hidden"
        onChange={handleFolderInputChange}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />
    </>
  );

  // ─── Show welcome screen if no project opened ─────────────────────────────
  if (!projectOpened) {
    return (
      <>
        {hiddenInputs}
        <ProjectOpenScreen
          onOpenFolder={openFolder}
          onOpenFiles={openFiles}
          onTemplate={loadTemplate}
          onOpenProject={openSavedProject}
          onOpenProjectsView={onOpenProjectsView}
        />
      </>
    );
  }

  // ─── Main editor layout ───────────────────────────────────────────────────
  return (
    <>
      {hiddenInputs}
      <ResizablePanelGroup direction="horizontal" className="flex-1">
        <ResizablePanel defaultSize={24} minSize={18} maxSize={36}>
          {renderSidebar()}
        </ResizablePanel>

        <ResizableHandle />

        <ResizablePanel defaultSize={76}>
          {showCopilot ? (
            <ResizablePanelGroup direction="horizontal" className="h-full">
              <ResizablePanel defaultSize={65} minSize={40}>
                <ResizablePanelGroup direction="vertical">
                  <ResizablePanel defaultSize={terminalOpen ? 65 : 100}>
                    {splitMode && splitFile ? (
                      <ResizablePanelGroup direction="horizontal">
                        <ResizablePanel defaultSize={50} minSize={25}>
                          {renderEditorPane(activeFile, true)}
                        </ResizablePanel>
                        <ResizableHandle />
                        <ResizablePanel defaultSize={50} minSize={25}>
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
                      <ResizablePanel defaultSize={35} minSize={22}>
                        {renderTerminal()}
                      </ResizablePanel>
                    </>
                  )}
                </ResizablePanelGroup>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize={38} minSize={28} maxSize={55}>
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
                    <ResizablePanel defaultSize={50} minSize={25}>
                      {renderEditorPane(activeFile, true)}
                    </ResizablePanel>
                    <ResizableHandle />
                    <ResizablePanel defaultSize={50} minSize={25}>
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
                  <ResizablePanel defaultSize={35} minSize={22}>
                    {renderTerminal()}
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

export type { CodeEditorExports };
