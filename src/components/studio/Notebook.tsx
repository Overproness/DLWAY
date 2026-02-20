import { useState, useCallback, useEffect } from "react";
import Editor from "@monaco-editor/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Play, Plus, Trash2, ChevronUp, ChevronDown,
  RotateCcw, BookOpen, Loader2, Check, AlertCircle, Code2, FileText
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { usePyodide } from "@/hooks/use-pyodide";
import { useTheme } from "@/hooks/use-theme";
import { toast } from "sonner";

// ─── Types ────────────────────────────────────────────────────────────────────
type CellType = "code" | "markdown";
type CellLanguage = "python" | "javascript";
type CellStatus = "idle" | "running" | "done" | "error";

interface CellOutput {
  type: "text" | "error" | "image";
  content: string;
}

interface NotebookCell {
  id: string;
  type: CellType;
  language: CellLanguage;
  content: string;
  output: CellOutput[];
  status: CellStatus;
  executionCount: number | null;
}

// ─── JavaScript sandbox ───────────────────────────────────────────────────────
function runJavaScript(code: string): { outputs: CellOutput[]; error: string | null } {
  const outputs: CellOutput[] = [];
  const sandbox = {
    console: {
      log: (...args: unknown[]) => outputs.push({ type: "text", content: args.map(String).join(" ") }),
      error: (...args: unknown[]) => outputs.push({ type: "error", content: "[error] " + args.map(String).join(" ") }),
      warn: (...args: unknown[]) => outputs.push({ type: "text", content: "[warn] " + args.map(String).join(" ") }),
      info: (...args: unknown[]) => outputs.push({ type: "text", content: "[info] " + args.map(String).join(" ") }),
    },
    setTimeout: undefined as undefined,
    setInterval: undefined as undefined,
    fetch: undefined as undefined,
    XMLHttpRequest: undefined as undefined,
  };
  try {
    const fn = new Function(...Object.keys(sandbox), code);
    const result = fn(...Object.values(sandbox));
    if (result !== undefined) outputs.push({ type: "text", content: String(result) });
    return { outputs, error: null };
  } catch (e) {
    return { outputs, error: String(e) };
  }
}

// ─── Simple markdown renderer ─────────────────────────────────────────────────
function SimpleMarkdown({ content }: { content: string }) {
  const html = content
    .replace(/^### (.+)$/gm, "<h3 class='text-sm font-bold mt-3 mb-1'>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2 class='text-base font-bold mt-4 mb-1'>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1 class='text-lg font-bold mt-4 mb-2'>$1</h1>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code class='bg-muted px-1 rounded text-xs font-mono'>$1</code>")
    .replace(/^- (.+)$/gm, "<li class='ml-4 list-disc'>$1</li>")
    .replace(/\n\n/g, "<br/><br/>");
  return <div className="text-sm leading-6 text-foreground" dangerouslySetInnerHTML={{ __html: html }} />;
}

// ─── Single cell component ────────────────────────────────────────────────────
interface CellProps {
  cell: NotebookCell;
  index: number;
  totalCells: number;
  isSelected: boolean;
  onSelect: () => void;
  onRun: () => void;
  onContentChange: (content: string) => void;
  onTypeChange: (type: CellType) => void;
  onLanguageChange: (lang: CellLanguage) => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onInsertBelow: (type: CellType) => void;
}

function CellComponent({
  cell, index, totalCells, isSelected, onSelect, onRun,
  onContentChange, onTypeChange, onLanguageChange,
  onDelete, onMoveUp, onMoveDown, onInsertBelow,
}: CellProps) {
  const { resolvedTheme } = useTheme();
  const [editMarkdown, setEditMarkdown] = useState(cell.type === "markdown" && !cell.content);

  const lineCount = Math.max(3, Math.min(cell.content.split("\n").length + 1, 25));

  const statusColor =
    cell.status === "running" ? "bg-yellow-400" :
    cell.status === "done" ? "bg-primary" :
    cell.status === "error" ? "bg-destructive" :
    "bg-muted-foreground/30";

  return (
    <div
      className={`group relative border rounded-lg transition-colors ${
        isSelected ? "border-primary/50 bg-studio-panel" : "border-studio-border bg-studio-panel/50 hover:border-studio-border/80"
      }`}
      onClick={onSelect}
    >
      {/* Cell header */}
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-studio-border/50">
        {/* Run button + status */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); onRun(); }}
            className="h-6 w-6 flex items-center justify-center rounded hover:bg-primary/10 hover:text-primary transition-colors"
            title="Run cell (Shift+Enter)"
          >
            {cell.status === "running"
              ? <Loader2 className="h-3.5 w-3.5 animate-spin text-yellow-400" />
              : <Play className="h-3.5 w-3.5" />
            }
          </button>
          <div className={`h-2 w-2 rounded-full ${statusColor}`} />
          <span className="text-[10px] text-muted-foreground font-mono w-4 text-center">
            {cell.executionCount ?? ""}
          </span>
        </div>

        {/* Type / Language selector */}
        <div className="flex items-center gap-1 flex-1">
          <Select value={cell.type} onValueChange={(v) => onTypeChange(v as CellType)}>
            <SelectTrigger className="h-5 w-auto text-[10px] px-1.5 border-0 bg-transparent hover:bg-muted">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="code" className="text-xs">Code</SelectItem>
              <SelectItem value="markdown" className="text-xs">Markdown</SelectItem>
            </SelectContent>
          </Select>

          {cell.type === "code" && (
            <Select value={cell.language} onValueChange={(v) => onLanguageChange(v as CellLanguage)}>
              <SelectTrigger className="h-5 w-auto text-[10px] px-1.5 border-0 bg-transparent hover:bg-muted">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="python" className="text-xs">🐍 Python</SelectItem>
                <SelectItem value="javascript" className="text-xs">⚡ JavaScript</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>

        {/* Cell actions */}
        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
          <button onClick={(e) => { e.stopPropagation(); onMoveUp(); }} disabled={index === 0} className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30">
            <ChevronUp className="h-3 w-3" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); onMoveDown(); }} disabled={index === totalCells - 1} className="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30">
            <ChevronDown className="h-3 w-3" />
          </button>
          <button onClick={(e) => { e.stopPropagation(); onDelete(); }} className="h-5 w-5 flex items-center justify-center rounded hover:bg-destructive/10 hover:text-destructive">
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Cell content */}
      <div className="p-0">
        {cell.type === "markdown" ? (
          editMarkdown || !cell.content ? (
            <Textarea
              value={cell.content}
              onChange={e => onContentChange(e.target.value)}
              onBlur={() => { if (cell.content.trim()) setEditMarkdown(false); }}
              placeholder="Write markdown here..."
              className="min-h-[80px] rounded-none border-0 border-b border-studio-border/50 bg-transparent font-mono text-xs resize-none focus-visible:ring-0 focus-visible:ring-offset-0 px-4 py-2"
              autoFocus
            />
          ) : (
            <div
              className="px-4 py-3 cursor-text min-h-[40px]"
              onClick={(e) => { e.stopPropagation(); setEditMarkdown(true); }}
            >
              <SimpleMarkdown content={cell.content} />
            </div>
          )
        ) : (
          <div style={{ height: `${lineCount * 19 + 16}px` }} className="min-h-[60px]">
            <Editor
              height="100%"
              language={cell.language}
              value={cell.content}
              theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
              onChange={v => onContentChange(v ?? "")}
              options={{
                minimap: { enabled: false },
                lineNumbers: "on",
                scrollBeyondLastLine: false,
                wordWrap: "on",
                fontSize: 12,
                fontFamily: "'Fira Code', 'Cascadia Code', monospace",
                automaticLayout: true,
                padding: { top: 8, bottom: 8 },
                lineDecorationsWidth: 0,
                overviewRulerLanes: 0,
                renderLineHighlight: "none",
                scrollbar: { vertical: "hidden", horizontal: "auto" },
              }}
            />
          </div>
        )}
      </div>

      {/* Output area */}
      {cell.output.length > 0 && (
        <div className="border-t border-studio-border/50 bg-studio-bg/50 px-4 py-2 space-y-1">
          {cell.output.map((out, i) => (
            <div key={i}>
              {out.type === "image" ? (
                <img src={`data:image/png;base64,${out.content}`} alt="Cell output" className="max-w-full rounded" />
              ) : (
                <pre className={`font-mono text-xs whitespace-pre-wrap leading-5 ${out.type === "error" ? "text-destructive" : "text-foreground/80"}`}>
                  {out.content}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Insert below buttons */}
      <div className="absolute -bottom-3 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 z-10">
        <button onClick={(e) => { e.stopPropagation(); onInsertBelow("code"); }} className="flex items-center gap-1 bg-studio-panel border border-studio-border rounded px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors">
          <Code2 className="h-2.5 w-2.5" /> Code
        </button>
        <button onClick={(e) => { e.stopPropagation(); onInsertBelow("markdown"); }} className="flex items-center gap-1 bg-studio-panel border border-studio-border rounded px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors">
          <FileText className="h-2.5 w-2.5" /> MD
        </button>
      </div>
    </div>
  );
}

// ─── Main Notebook view ───────────────────────────────────────────────────────
function makeCell(type: CellType = "code", language: CellLanguage = "python"): NotebookCell {
  return {
    id: Math.random().toString(36).slice(2),
    type,
    language,
    content: "",
    output: [],
    status: "idle",
    executionCount: null,
  };
}

const DEFAULT_CELLS: NotebookCell[] = [
  {
    id: "c1",
    type: "markdown",
    language: "python",
    content: "# My AI Notebook\n\nWelcome to the AI Studio Notebook. Write Python or JavaScript cells below and run them with **Shift+Enter**.",
    output: [],
    status: "done",
    executionCount: null,
  },
  {
    id: "c2",
    type: "code",
    language: "python",
    content: "# Run Python using Pyodide (real in-browser Python runtime)\nprint('Hello from Python!')\n\n# Try numpy:\nimport numpy as np\narr = np.arange(10)\nprint('Array:', arr)\nprint('Mean:', arr.mean())",
    output: [],
    status: "idle",
    executionCount: null,
  },
  {
    id: "c3",
    type: "code",
    language: "javascript",
    content: "// JavaScript runs natively in the browser\nconst greet = (name) => `Hello, ${name}!`;\nconsole.log(greet('World'));\n\nconst nums = [1, 2, 3, 4, 5];\nconst sum = nums.reduce((a, b) => a + b, 0);\nconsole.log('Sum:', sum);",
    output: [],
    status: "idle",
    executionCount: null,
  },
];

export function NotebookView() {
  const [cells, setCells] = useState<NotebookCell[]>(DEFAULT_CELLS);
  const [selectedCellId, setSelectedCellId] = useState<string | null>("c2");
  const [executionCounter, setExecutionCounter] = useState(1);
  const { status: pyStatus, runCode: runPython } = usePyodide();

  const updateCell = useCallback((id: string, updates: Partial<NotebookCell>) => {
    setCells(prev => prev.map(c => c.id === id ? { ...c, ...updates } : c));
  }, []);

  const runCell = useCallback((cellId: string) => {
    const cell = cells.find(c => c.id === cellId);
    if (!cell || cell.type !== "code") return;

    const count = executionCounter;
    setExecutionCounter(e => e + 1);
    updateCell(cellId, { status: "running", output: [], executionCount: null });

    if (cell.language === "javascript") {
      // Synchronous JS execution
      const { outputs, error } = runJavaScript(cell.content);
      const finalOutput: CellOutput[] = [...outputs];
      if (error) finalOutput.push({ type: "error", content: error });
      updateCell(cellId, { status: error ? "error" : "done", output: finalOutput, executionCount: count });
      return;
    }

    // Python via Pyodide
    if (pyStatus === "loading") {
      updateCell(cellId, {
        status: "error",
        output: [{ type: "text", content: "⏳ Python runtime is loading, please wait..." }],
        executionCount: count,
      });
      return;
    }
    if (pyStatus === "error") {
      updateCell(cellId, {
        status: "error",
        output: [{ type: "error", content: "❌ Failed to load Python runtime. Check your network connection." }],
        executionCount: count,
      });
      return;
    }

    const outputAccum: CellOutput[] = [];

    runPython(cell.content, {
      onOutput: (text) => {
        outputAccum.push({ type: "text", content: text });
        updateCell(cellId, { output: [...outputAccum] });
      },
      onError: (text) => {
        outputAccum.push({ type: "error", content: text });
        updateCell(cellId, { output: [...outputAccum], status: "error" });
      },
      onImage: (base64) => {
        outputAccum.push({ type: "image", content: base64 });
        updateCell(cellId, { output: [...outputAccum] });
      },
      onDone: () => {
        const hasError = outputAccum.some(o => o.type === "error");
        updateCell(cellId, { status: hasError ? "error" : "done", executionCount: count });
      },
    });
  }, [cells, executionCounter, pyStatus, runPython, updateCell]);

  const runAll = useCallback(() => {
    cells.filter(c => c.type === "code").forEach(c => runCell(c.id));
  }, [cells, runCell]);

  const restart = useCallback(() => {
    setCells(prev => prev.map(c => ({ ...c, output: [], status: "idle", executionCount: null })));
    setExecutionCounter(1);
    toast.info("Kernel restarted");
  }, []);

  const insertCell = useCallback((afterId: string | null, type: CellType) => {
    const newCell = makeCell(type);
    if (!afterId) {
      setCells(prev => [...prev, newCell]);
    } else {
      setCells(prev => {
        const idx = prev.findIndex(c => c.id === afterId);
        const next = [...prev];
        next.splice(idx + 1, 0, newCell);
        return next;
      });
    }
    setSelectedCellId(newCell.id);
  }, []);

  const deleteCell = useCallback((id: string) => {
    setCells(prev => {
      const idx = prev.findIndex(c => c.id === id);
      const next = prev.filter(c => c.id !== id);
      setSelectedCellId(next[Math.max(0, idx - 1)]?.id ?? null);
      return next;
    });
  }, []);

  const moveCell = useCallback((id: string, dir: "up" | "down") => {
    setCells(prev => {
      const idx = prev.findIndex(c => c.id === id);
      const next = [...prev];
      const swapIdx = dir === "up" ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= next.length) return prev;
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return next;
    });
  }, []);

  // Keyboard shortcut: Shift+Enter → run selected cell
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!selectedCellId) return;
      if (e.shiftKey && e.key === "Enter") {
        e.preventDefault();
        runCell(selectedCellId);
        // Move to next cell
        const idx = cells.findIndex(c => c.id === selectedCellId);
        if (idx < cells.length - 1) setSelectedCellId(cells[idx + 1].id);
        else insertCell(selectedCellId, "code");
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runCell(selectedCellId);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedCellId, cells, runCell, insertCell]);

  const pyStatusLabel =
    pyStatus === "loading" ? "⏳ Loading Python..." :
    pyStatus === "ready" ? "🐍 Python 3 (Pyodide)" :
    pyStatus === "running" ? "⚙️ Running..." :
    "❌ Python Error";

  return (
    <div className="h-full flex flex-col bg-studio-bg overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center gap-2 px-4 py-2 border-b border-studio-border bg-studio-panel shrink-0">
        <div className="flex items-center gap-1.5">
          <BookOpen className="h-4 w-4 text-primary" />
          <span className="text-xs font-semibold text-foreground">Notebook</span>
        </div>

        <div className="flex items-center gap-1 ml-2">
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => insertCell(selectedCellId, "code")}>
            <Plus className="h-3 w-3" /> Code
          </Button>
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => insertCell(selectedCellId, "markdown")}>
            <Plus className="h-3 w-3" /> Markdown
          </Button>
        </div>

        <div className="flex items-center gap-1 ml-2">
          <Button variant="default" size="sm" className="h-7 gap-1.5 text-xs bg-primary" onClick={runAll}>
            <Play className="h-3 w-3" /> Run All
          </Button>
          <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" onClick={restart}>
            <RotateCcw className="h-3 w-3" /> Restart
          </Button>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Badge
            variant="outline"
            className={`text-[10px] h-5 px-2 ${
              pyStatus === "ready" ? "border-primary/30 text-primary" :
              pyStatus === "loading" ? "border-yellow-500/30 text-yellow-500" :
              pyStatus === "running" ? "border-primary/30 text-primary" :
              "border-destructive/30 text-destructive"
            }`}
          >
            {pyStatus === "loading" && <Loader2 className="h-2.5 w-2.5 mr-1 animate-spin" />}
            {pyStatus === "ready" && <Check className="h-2.5 w-2.5 mr-1" />}
            {pyStatus === "error" && <AlertCircle className="h-2.5 w-2.5 mr-1" />}
            {pyStatusLabel}
          </Badge>
          <Badge variant="outline" className="text-[10px] h-5 px-2 border-yellow-500/30 text-yellow-500">
            ⚡ JavaScript
          </Badge>
        </div>
      </div>

      {/* Cells */}
      <ScrollArea className="flex-1 px-6 py-4">
        <div className="max-w-4xl mx-auto space-y-6 pb-16">
          {cells.map((cell, index) => (
            <CellComponent
              key={cell.id}
              cell={cell}
              index={index}
              totalCells={cells.length}
              isSelected={selectedCellId === cell.id}
              onSelect={() => setSelectedCellId(cell.id)}
              onRun={() => runCell(cell.id)}
              onContentChange={(content) => updateCell(cell.id, { content })}
              onTypeChange={(type) => updateCell(cell.id, { type, output: [], status: "idle" })}
              onLanguageChange={(language) => updateCell(cell.id, { language, output: [], status: "idle" })}
              onDelete={() => deleteCell(cell.id)}
              onMoveUp={() => moveCell(cell.id, "up")}
              onMoveDown={() => moveCell(cell.id, "down")}
              onInsertBelow={(type) => insertCell(cell.id, type)}
            />
          ))}

          {/* Add cell at bottom */}
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              onClick={() => insertCell(cells[cells.length - 1]?.id ?? null, "code")}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-dashed border-studio-border hover:border-primary/50 rounded-md px-4 py-2 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Add Code Cell
            </button>
            <button
              onClick={() => insertCell(cells[cells.length - 1]?.id ?? null, "markdown")}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground border border-dashed border-studio-border hover:border-primary/50 rounded-md px-4 py-2 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Add Markdown Cell
            </button>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
