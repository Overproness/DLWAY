import { useState, useCallback, useEffect, useRef } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { useDataWorker } from "@/hooks/use-data-worker";
import { bumpCounter, logActivity } from "@/lib/account-store";
import {
  markDependentsStale,
  removeAsset,
  setActiveAsset,
  upsertAsset,
} from "@/lib/project-store";
import {
  Table, Filter, Wand2, Database, HardDrive, Rows3, Loader2, CheckCircle,
  FolderOpen, FileUp, FileText, X, Upload
} from "lucide-react";

// ─── CSV Parser ─────────────────────────────────────────────────────────────
function parseCSV(text: string): { headers: string[]; rows: (string | number)[][] } {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const splitCSVLine = (line: string): string[] => {
    const result: string[] = [];
    let inQuote = false;
    let current = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuote = !inQuote; continue; }
      if (ch === "," && !inQuote) { result.push(current.trim()); current = ""; continue; }
      current += ch;
    }
    result.push(current.trim());
    return result;
  };
  const headers = splitCSVLine(lines[0]);
  const rows = lines.slice(1, 201).map(line => {
    return splitCSVLine(line).map(cell => {
      const n = Number(cell);
      return isNaN(n) || cell === "" ? cell : n;
    });
  });
  return { headers, rows };
}

function parseTSV(text: string): { headers: string[]; rows: (string | number)[][] } {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0].split("\t").map(h => h.trim());
  const rows = lines.slice(1, 201).map(line =>
    line.split("\t").map(cell => {
      const n = Number(cell.trim());
      return isNaN(n) || cell.trim() === "" ? cell.trim() : n;
    })
  );
  return { headers, rows };
}

function parseJSONTable(text: string): { headers: string[]; rows: (string | number)[][] } {
  const parsed = JSON.parse(text);
  const source = Array.isArray(parsed)
    ? parsed
    : Object.values(parsed || {}).find((value) => Array.isArray(value)) ||
      [parsed];
  const records = (source as unknown[])
    .filter((value) => value && typeof value === "object" && !Array.isArray(value))
    .slice(0, 5000) as Record<string, unknown>[];
  const headers = Array.from(
    new Set(records.flatMap((record) => Object.keys(record))),
  );
  const rows = records.map((record) =>
    headers.map((header) => {
      const value = record[header];
      if (typeof value === "number") return value;
      if (typeof value === "string") {
        const n = Number(value);
        return Number.isNaN(n) || value.trim() === "" ? value : n;
      }
      if (typeof value === "boolean") return value ? "true" : "false";
      if (value == null) return "";
      return JSON.stringify(value);
    }),
  );
  return { headers, rows };
}

function detectDtype(col: (string | number)[]): string {
  const nums = col.filter(v => typeof v === "number" || !isNaN(Number(v)));
  if (nums.length === col.length) return "float64";
  if (nums.length === 0) return "object";
  return "mixed";
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ─── Types ───────────────────────────────────────────────────────────────────
interface LoadedFile {
  name: string;
  file: File;
  folder?: string;
  parsed?: { headers: string[]; rows: (string | number)[][] };
  text?: string;
  type: "csv" | "tsv" | "json" | "txt" | "binary";
}

const preprocessOps = [
  { name: "Normalize", desc: "Scale values to [0, 1]" },
  { name: "Fill Missing Values", desc: "Replace NaN with mean" },
  { name: "Tokenize", desc: "Convert text to tokens" },
  { name: "One-Hot Encode", desc: "Categorical → binary" },
];

// ─── Types (mirrored from Studio.tsx) ────────────────────────────────────────
interface SharedDataset {
  name: string;
  headers: string[];
  rows: (string | number)[][];
  records: Record<string, string | number>[];
}

export interface DataSource extends SharedDataset {
  id: string;
  folderPath?: string;
  format?: LoadedFile["type"];
  size?: number;
  addedAt: number;
}

export interface DataRegistry {
  sources: DataSource[];
  activeId: string | null;
}

interface DataHubViewProps {
  dataRegistry: DataRegistry;
  onDataRegistryChange: React.Dispatch<React.SetStateAction<DataRegistry>>;
}

// ─── Main Component ───────────────────────────────────────────────────────────
export function DataHubView({ dataRegistry, onDataRegistryChange }: DataHubViewProps) {
  // Internal file list keeps full LoadedFile shape (with file/text/parsed)
  const [internalFiles, setInternalFiles] = useState<LoadedFile[]>([]);
  const [selectedInternalFile, setSelectedInternalFile] = useState<LoadedFile | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedOps, setSelectedOps] = useState<string[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [appliedOps, setAppliedOps] = useState<string[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<(string | number)[][]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { parseFile: workerParseFile, preprocess: workerPreprocess } = useDataWorker();

  // Restore lightweight dataset previews from the project manifest. The raw
  // File handle intentionally stays out of the manifest; the saved preview is
  // enough to reconnect Data Hub, dashboard, and Model Builder after reload.
  useEffect(() => {
    setInternalFiles((previous) => {
      const restored = dataRegistry.sources
        .filter(
          (source) =>
            !previous.some(
              (file) =>
                file.name === source.name && file.folder === source.folderPath,
            ),
        )
        .map((source): LoadedFile => ({
          name: source.name,
          file: new File([], source.name),
          folder: source.folderPath,
          parsed: { headers: source.headers, rows: source.rows },
          type: source.format || "csv",
        }));
      return restored.length ? [...previous, ...restored] : previous;
    });
  }, [dataRegistry.sources]);

  // Expose stable aliases for the rest of the component
  const loadedFiles = internalFiles;
  const selectedFile = selectedInternalFile;

  // Helper to generate short IDs
  const genId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

  // ─── Emit a LoadedFile (if it has parsed data) to the registry ───────────
  const emitToRegistry = useCallback((f: LoadedFile, id: string) => {
    if (!f.parsed) return;
    const records = f.parsed.rows.map(row => {
      const rec: Record<string, string | number> = {};
      f.parsed!.headers.forEach((h, i) => { rec[h] = row[i]; });
      return rec;
    });
    const source: DataSource = {
      id,
      name: f.name,
      folderPath: f.folder,
      headers: f.parsed.headers,
      rows: f.parsed.rows,
      records,
      format: f.type,
      size: f.file.size,
      addedAt: Date.now(),
    };
    const asset = upsertAsset({
      id,
      type: "dataSource",
      name: f.name,
      status: "ready",
      module: "dataHub",
      metadata: {
        format: f.type,
        folderPath: f.folder,
        size: f.file.size,
        rowCount: source.rows.length,
        columnCount: source.headers.length,
        dataset: source,
      },
    });
    const assetId = asset?.id || id;
    setActiveAsset("datasetId", assetId);
    onDataRegistryChange(prev => {
      const existingIdx = prev.sources.findIndex(s => s.id === id);
      const sources = existingIdx >= 0
        ? prev.sources.map((s, i) => i === existingIdx ? source : s)
        : [...prev.sources, source];
      return { sources, activeId: assetId };
    });
  }, [onDataRegistryChange]);

  // ─── Load file content ────────────────────────────────────────────────────
  const MAX_READ_BYTES = 50 * 1024 * 1024; // 50 MB guard — prevents OOM crash on large files

  const addFile = useCallback(async (file: File, folder?: string) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const isCsv = ext === "csv";
    const isTsv = ext === "tsv";
    const isJson = ext === "json";
    const isTxt = ["txt", "md", "log", "py", "js", "ts"].includes(ext);

    // Block dangerously large files before reading into memory
    if (file.size > MAX_READ_BYTES) {
      const mb = (file.size / 1024 / 1024).toFixed(0);
      toast({
        title: "File too large to load",
        description: `${file.name} is ${mb} MB. Max supported size is 50 MB. Try a sampled or compressed version.`,
      });
      return { loaded: null as unknown as LoadedFile, id: "" };
    }

    const loaded: LoadedFile = {
      name: file.name,
      file,
      folder,
      type: isCsv ? "csv" : isTsv ? "tsv" : isJson ? "json" : isTxt ? "txt" : "binary",
    };

    if (isCsv || isTsv || isJson || isTxt) {
      const text = await file.text();
      loaded.text = text;
      if (isCsv) {
        try { loaded.parsed = await workerParseFile(text, "csv"); } catch { loaded.parsed = parseCSV(text); }
      }
      if (isTsv) {
        try { loaded.parsed = await workerParseFile(text, "tsv"); } catch { loaded.parsed = parseTSV(text); }
      }
      if (isJson) {
        try { loaded.parsed = parseJSONTable(text); } catch { /* show as text only */ }
      }
    }

    const id = genId();
    setInternalFiles(prev => {
      if (prev.find(f => f.name === file.name && f.folder === folder)) return prev;
      return [...prev, loaded];
    });
    if (loaded.parsed) {
      emitToRegistry(loaded, id);
      bumpCounter("datasetsLoaded");
      logActivity(`Loaded dataset ${file.name}`);
    }
    return { loaded, id };
  }, [emitToRegistry, toast, workerParseFile]);

  // ─── Open files picker ────────────────────────────────────────────────────
  const handleOpenFiles = async () => {
    setIsLoading(true);
    try {
      if ("showOpenFilePicker" in window) {
        const handles = await (window as any).showOpenFilePicker({
          multiple: true,
          types: [{ description: "Data Files", accept: { "*/*": [".csv", ".tsv", ".json", ".txt", ".xlsx", ".npz", ".parquet", ".py", ".md"] } }]
        });
        for (const handle of handles) {
          const file = await handle.getFile();
          const { loaded } = await addFile(file);
          if (!loaded) continue;
          setSelectedInternalFile(loaded);
          if (loaded.parsed) {
            setHeaders(loaded.parsed.headers);
            setRows(loaded.parsed.rows);
          }
        }
      } else {
        fileInputRef.current?.click();
      }
    } catch { /* user cancelled */ }
    setIsLoading(false);
  };

  // ─── Open folder picker (recursive, 2 levels deep) ─────────────────────
  const handleOpenFolder = async () => {
    setIsLoading(true);
    try {
      if ("showDirectoryPicker" in window) {
        const dirHandle = await (window as any).showDirectoryPicker();
        const loadedResults: LoadedFile[] = [];

        const scanDir = async (handle: any, folderPath: string, depth: number) => {
          if (depth > 2) return;
          for await (const [name, entry] of handle.entries()) {
            if (entry.kind === "file") {
              const file = await entry.getFile();
              const { loaded } = await addFile(file, folderPath);
              if (loaded) loadedResults.push(loaded);
            } else if (entry.kind === "directory" && depth < 2) {
              await scanDir(entry, `${folderPath}/${name}`, depth + 1);
            }
          }
        };

        await scanDir(dirHandle, dirHandle.name, 0);

        const firstLoaded = loadedResults[0];
        if (firstLoaded) {
          setSelectedInternalFile(firstLoaded);
          if (firstLoaded.parsed) {
            setHeaders(firstLoaded.parsed.headers);
            setRows(firstLoaded.parsed.rows);
          }
        }
      } else {
        fileInputRef.current?.click();
      }
    } catch { /* user cancelled */ }
    setIsLoading(false);
  };

  // ─── Fallback input handler ───────────────────────────────────────────────
  const handleInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    setIsLoading(true);
    const loadedResults: LoadedFile[] = [];
    for (const file of files) {
      const { loaded } = await addFile(file);
      if (loaded) loadedResults.push(loaded);
    }
    const firstLoaded = loadedResults[0];
    if (firstLoaded) {
      setSelectedInternalFile(firstLoaded);
      if (firstLoaded.parsed) {
        setHeaders(firstLoaded.parsed.headers);
        setRows(firstLoaded.parsed.rows);
      }
    }
    setIsLoading(false);
    e.target.value = "";
  };

  const selectFile = (f: LoadedFile) => {
    setSelectedInternalFile(f);
    if (f.parsed) {
      setHeaders(f.parsed.headers);
      setRows(f.parsed.rows);
      setAppliedOps([]);
      setSelectedOps([]);
      // Find or create a registry id for this file
      const existing = dataRegistry.sources.find(s => s.name === f.name && s.folderPath === f.folder);
      const id = existing?.id ?? genId();
      emitToRegistry(f, id);
      setActiveAsset("datasetId", id);
    } else {
      // Select without parsed data — keep registry but change activeId to null
      onDataRegistryChange(prev => ({ ...prev, activeId: null }));
    }
  };

  const removeFile = (name: string, folder?: string) => {
    setInternalFiles(prev => prev.filter(f => !(f.name === name && f.folder === folder)));
    if (selectedFile?.name === name && selectedFile?.folder === folder) {
      setSelectedInternalFile(null);
      setHeaders([]);
      setRows([]);
    }
    // Remove from registry and the matching project asset.
    const asset = dataRegistry.sources.find(
      (source) => source.name === name && source.folderPath === folder,
    );
    if (asset) removeAsset(asset.id);
    onDataRegistryChange(prev => {
      const sources = prev.sources.filter(s => !(s.name === name && s.folderPath === folder));
      const activeId = prev.activeId && sources.find(s => s.id === prev.activeId) ? prev.activeId : (sources[0]?.id ?? null);
      return { sources, activeId };
    });
  };

  // ─── Preprocessing (offloaded to data worker) ──────────────────────────────
  const applyPreprocessing = useCallback(async () => {
    if (!selectedFile?.parsed && headers.length === 0) return;
    setIsProcessing(true);

    try {
      let currentHeaders = [...headers];
      let currentRows = rows.map(r => [...r]);

      for (const op of selectedOps) {
        try {
          const result = await workerPreprocess(op, currentHeaders, currentRows);
          currentHeaders = result.headers;
          currentRows = result.rows;
        } catch {
          // Fallback: skip this op
        }
      }

      setHeaders(currentHeaders);
      setRows(currentRows);
      setAppliedOps(prev => [...new Set([...prev, ...selectedOps])]);
      const source = dataRegistry.sources.find(
        (item) =>
          item.name === selectedFile?.name &&
          item.folderPath === selectedFile?.folder,
      );
      if (source) {
        const records = currentRows.map((row) => {
          const record: Record<string, string | number> = {};
          currentHeaders.forEach((header, index) => {
            record[header] = row[index];
          });
          return record;
        });
        const updated = {
          ...source,
          headers: currentHeaders,
          rows: currentRows,
          records,
        };
        upsertAsset({
          id: source.id,
          type: "dataSource",
          name: source.name,
          status: "ready",
          module: "dataHub",
          metadata: {
            format: source.format,
            folderPath: source.folderPath,
            size: source.size,
            rowCount: updated.rows.length,
            columnCount: updated.headers.length,
            dataset: updated,
            operations: [...appliedOps, ...selectedOps],
          },
        });
        markDependentsStale(source.id);
        onDataRegistryChange((previous) => ({
          ...previous,
          sources: previous.sources.map((item) =>
            item.id === updated.id ? updated : item,
          ),
          activeId: updated.id,
        }));
      }
      setSelectedOps([]);
      toast({ title: "Preprocessing complete", description: `Applied ${selectedOps.length} operation(s).` });
    } catch {
      toast({ title: "Preprocessing failed", description: "An error occurred during preprocessing." });
    } finally {
      setIsProcessing(false);
    }
  }, [selectedOps, headers, rows, selectedFile, toast, workerPreprocess]);

  // ─── Render table or text preview ─────────────────────────────────────────
  const renderPreview = () => {
    if (!selectedFile) return null;

    if (
      selectedFile.type === "csv" ||
      selectedFile.type === "tsv" ||
      (selectedFile.type === "json" && selectedFile.parsed)
    ) {
      const displayHeaders = headers.length ? headers : (selectedFile.parsed?.headers ?? []);
      const displayRows = headers.length ? rows : (selectedFile.parsed?.rows ?? []);
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono">
            <thead>
              <tr className="border-b border-studio-border bg-muted/30">
                <th className="px-3 py-2 text-left text-muted-foreground font-medium w-10">#</th>
                {displayHeaders.map(h => (
                  <th key={h} className="px-3 py-2 text-left text-muted-foreground font-medium min-w-[80px]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayRows.map((row, i) => (
                <tr key={i} className="border-b border-studio-border hover:bg-studio-line-highlight/50">
                  <td className="px-3 py-2 text-muted-foreground/50">{i}</td>
                  {row.map((cell, j) => (
                    <td key={j} className={`px-3 py-2 ${cell === "NaN" ? "text-destructive font-semibold" : ""}`}>
                      {String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    if (selectedFile.type === "json" || selectedFile.type === "txt") {
      return (
        <pre className="p-4 text-xs font-mono text-muted-foreground whitespace-pre-wrap break-words">
          {selectedFile.text?.slice(0, 5000)}
          {(selectedFile.text?.length ?? 0) > 5000 && "\n\n... (truncated)"}
        </pre>
      );
    }

    return (
      <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-8 gap-3">
        <FileText className="h-12 w-12 text-muted-foreground/30" />
        <p className="text-sm font-medium">{selectedFile.name}</p>
        <p className="text-xs">{formatBytes(selectedFile.file.size)} — Binary file</p>
        <p className="text-xs text-center max-w-xs">Use Python in the terminal to process this file:<br /><code className="bg-muted px-1 rounded">python -c "import numpy as np; d=np.load('{selectedFile.name}')"</code></p>
      </div>
    );
  };

  const activeHeaders = headers.length ? headers : (selectedFile?.parsed?.headers ?? []);
  const activeRows = rows.length ? rows : (selectedFile?.parsed?.rows ?? []);

  // ─── Dataset Info ──────────────────────────────────────────────────────────
  const dtypes = activeHeaders.length
    ? [...new Set(activeHeaders.map((_, colIdx) => detectDtype(activeRows.map(r => r[colIdx]))))].join(", ")
    : "—";

  // ─── Empty state ──────────────────────────────────────────────────────────
  if (loadedFiles.length === 0) {
    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept=".csv,.tsv,.json,.txt,.xlsx,.npz,.parquet,.py,.md"
          onChange={handleInputChange}
        />
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center px-4">
          <span className="text-xs font-semibold">Data Hub</span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-6 p-8">
          <div className="flex flex-col items-center gap-3">
            <div className="h-16 w-16 rounded-2xl bg-primary/10 flex items-center justify-center">
              <Database className="h-8 w-8 text-primary" />
            </div>
            <h2 className="text-base font-semibold">Connect Your Data</h2>
            <p className="text-xs text-muted-foreground text-center max-w-xs">
              Open local files or an entire folder. CSV, TSV, and JSON become shared datasets for dashboards and model code.
            </p>
          </div>
          <div className="flex gap-3">
            <Button variant="outline" className="gap-2 text-xs" onClick={handleOpenFiles} disabled={isLoading}>
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              Open Files…
            </Button>
            <Button variant="outline" className="gap-2 text-xs" onClick={handleOpenFolder} disabled={isLoading}>
              {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" />}
              Open Folder…
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5 justify-center max-w-sm">
            {["CSV", "TSV", "JSON", "TXT", "Markdown", "Python"].map(t => (
              <Badge key={t} variant="outline" className="text-[10px] h-5">{t}</Badge>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ─── Loaded state ─────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex overflow-hidden">
      <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleInputChange} />

      {/* File list sidebar */}
      <aside className="w-56 bg-studio-sidebar border-r border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center justify-between">
          Files
          <div className="flex gap-1">
            <button onClick={handleOpenFiles} title="Add files" className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded">
              <FileUp className="h-3.5 w-3.5" />
            </button>
            <button onClick={handleOpenFolder} title="Add folder" className="h-5 w-5 flex items-center justify-center hover:bg-muted rounded">
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <ScrollArea className="flex-1 p-1">
          {loadedFiles.map(f => (
            <div key={f.name + f.folder} className="group flex items-center gap-1.5 py-1 px-2 rounded-sm hover:bg-muted/50">
              <button
                onClick={() => selectFile(f)}
                className={`flex items-center gap-1.5 flex-1 text-left text-xs min-w-0 ${selectedFile?.name === f.name ? "text-primary" : "text-muted-foreground"}`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{f.name}</span>
                {f.folder && <span className="text-[9px] text-muted-foreground/40 shrink-0 truncate max-w-[40px]">{f.folder}/</span>}
              </button>
              <span className="text-[10px] text-muted-foreground/50 shrink-0">{formatBytes(f.file.size)}</span>
              <button onClick={() => removeFile(f.name, f.folder)} className="h-4 w-4 flex items-center justify-center rounded opacity-0 group-hover:opacity-100 hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <button
            onClick={handleOpenFiles}
            className="flex items-center gap-1.5 w-full text-left py-2 px-2 text-xs text-muted-foreground/50 hover:text-muted-foreground hover:bg-muted/30 rounded-sm mt-1 border border-dashed border-muted"
          >
            <Upload className="h-3 w-3" /> Add more files…
          </button>
        </ScrollArea>
      </aside>

      {/* Preview area */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="h-10 border-b border-studio-border bg-studio-panel flex items-center justify-between px-3">
          <div className="flex items-center gap-2">
            <Table className="h-4 w-4 text-muted-foreground" />
            <span className="text-xs font-medium">{selectedFile?.name ?? "No file selected"}</span>
            {activeHeaders.length > 0 && (
              <Badge variant="outline" className="text-[10px] h-5">{activeRows.length} rows × {activeHeaders.length} cols</Badge>
            )}
            {appliedOps.length > 0 && (
              <Badge className="bg-green-500/20 text-green-400 border-green-500/30 text-[10px] h-5 gap-1">
                <CheckCircle className="h-3 w-3" /> Preprocessed
              </Badge>
            )}
          </div>
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1.5">
            <Filter className="h-3 w-3" /> Filter
          </Button>
        </div>

        {selectedFile ? (
          <ScrollArea className="flex-1">{renderPreview()}</ScrollArea>
        ) : (
          <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
            Select a file from the sidebar to preview it
          </div>
        )}
      </div>

      {/* Right info panel */}
      <aside className="w-60 bg-studio-sidebar border-l border-studio-border flex flex-col">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
          Dataset Info
        </div>
        {selectedFile ? (
          <div className="p-3 space-y-3 border-b border-studio-border">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground flex items-center gap-1.5"><Rows3 className="h-3 w-3" /> Shape</span>
              <span className="font-mono">{activeRows.length} × {activeHeaders.length || "—"}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground flex items-center gap-1.5"><Database className="h-3 w-3" /> Dtypes</span>
              <span className="font-mono text-[10px]">{dtypes}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground flex items-center gap-1.5"><HardDrive className="h-3 w-3" /> Size</span>
              <span className="font-mono">{formatBytes(selectedFile.file.size)}</span>
            </div>
          </div>
        ) : (
          <div className="p-3 text-xs text-muted-foreground">No file selected</div>
        )}

        <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border flex items-center gap-1.5">
          <Wand2 className="h-3.5 w-3.5" /> Preprocessing
        </div>
        <ScrollArea className="flex-1 p-3">
          {activeHeaders.length === 0 ? (
            <p className="text-[10px] text-muted-foreground">Load a CSV/TSV file to enable preprocessing.</p>
          ) : (
            <div className="space-y-3">
              {preprocessOps.map((op) => (
                <div key={op.name} className="flex items-start gap-2">
                  <Checkbox
                    checked={selectedOps.includes(op.name)}
                    disabled={appliedOps.includes(op.name)}
                    onCheckedChange={(checked) => {
                      setSelectedOps(prev =>
                        checked ? [...prev, op.name] : prev.filter(o => o !== op.name)
                      );
                    }}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="text-xs font-medium flex items-center gap-1.5">
                      {op.name}
                      {appliedOps.includes(op.name) && <CheckCircle className="h-3 w-3 text-green-400" />}
                    </div>
                    <div className="text-[10px] text-muted-foreground">{op.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {selectedOps.length > 0 && (
            <Button
              size="sm"
              className="w-full mt-4 h-8 text-xs bg-primary text-primary-foreground gap-1.5"
              onClick={applyPreprocessing}
              disabled={isProcessing}
            >
              {isProcessing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
              {isProcessing ? "Processing..." : `Apply (${selectedOps.length})`}
            </Button>
          )}
        </ScrollArea>
      </aside>
    </div>
  );
}
