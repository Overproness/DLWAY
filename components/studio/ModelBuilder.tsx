import { useCallback, useState } from "react";
import { toast } from "sonner";
import { BuilderCanvas, type SharedDataset as BuilderSharedDataset } from "./builder/BuilderCanvas";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import type { DataHubCell, DataSource, DataRegistry } from "@/lib/dataHub/types";
import { upsertAsset, setActiveAsset } from "@/lib/project-store";
import { useRemoteRuntimeStore } from "@/lib/runtime/remoteRuntimeStore";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const NO_DATASET = "__none__";

// Cap on how many rows a cursor dataset materializes into — enough for real
// training without pulling an arbitrarily large file fully into memory.
const MATERIALIZE_SAMPLE_ROWS = 5000;

function toBuilderDataset(source: Extract<DataSource, { access: "inline" }>): BuilderSharedDataset {
  const normalize = (value: DataHubCell): string | number => {
    if (value === null) return "";
    if (typeof value === "boolean") return String(value);
    return value;
  };
  return {
    name: source.name,
    headers: source.headers,
    rows: source.rows.map((row) => row.map(normalize)),
    records: source.records.map((record) => Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, normalize(value)]),
    )),
    queryBacked: source.queryBacked,
    databaseToken: source.databaseToken,
    serverDatasetId: source.serverDatasetId,
    modelMeta: source.modelMeta,
    mlSchema: source.mlSchema,
  };
}

interface ModelBuilderViewProps {
  onGenerateCode?: (code: string, filename?: string) => void;
  dataRegistry: DataRegistry;
  onDataRegistryChange: React.Dispatch<React.SetStateAction<DataRegistry>>;
  sharedDataset?: DataSource | null; // fallback prop
}

export function ModelBuilderView({
  onGenerateCode,
  dataRegistry,
  onDataRegistryChange,
  sharedDataset,
}: ModelBuilderViewProps) {
  const [materializing, setMaterializing] = useState(false);
  const remoteAttached = useRemoteRuntimeStore((state) => Boolean(state.config));
  const remoteStatus = useRemoteRuntimeStore((state) => state.status);
  const [runtimePreference, setRuntimePreference] = useState<"browser" | "remote" | null>(null);
  // Follow the global attachment until the user explicitly chooses a target for this module.
  // A disconnected kernel always falls back to the fully local browser path.
  const runtimeTarget: "browser" | "remote" =
    runtimePreference === "browser" || !remoteAttached ? "browser" : "remote";

  // Active source from registry, falling back to prop if needed
  const activeSource =
    dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null;

  // BuilderCanvas expects inline dataset shape (with rows/records). This allowlist previously
  // dropped modelMeta/mlSchema entirely — meaning BuilderCanvas's own "PrepFlow marked a target
  // column" hint banner (and, before this fix, the equivalent Schema Editor suggestion) could
  // never fire for a dataset picked via this view's own Select, since canvasDataset (not the
  // fuller sharedDataset prop) is what gets passed down whenever an inline source is active — a
  // real, pre-existing gap, not something this pass introduced.
  const canvasDataset =
    activeSource?.access === "inline"
      ? toBuilderDataset(activeSource)
      : null;
  const fallbackDataset = sharedDataset?.access === "inline"
    ? toBuilderDataset(sharedDataset)
    : null;

  const handleDatasetChange = (value: string) => {
    const newId = value === NO_DATASET ? null : value;
    onDataRegistryChange((prev) => ({ ...prev, activeId: newId }));
  };

  // Pulls up to MATERIALIZE_SAMPLE_ROWS rows of a cursor-backed dataset fully
  // into memory as a new inline dataset, so it becomes trainable — cursor
  // datasets themselves stay unsupported (BuilderCanvas needs rows/records
  // resolved up front, not paged on demand).
  // This event callback intentionally captures the selected source as one snapshot. The source
  // object comes from an external registry and React Compiler cannot prove it is immutable.
  /* eslint-disable react-hooks/preserve-manual-memoization */
  const handleMaterializeSample = useCallback(async () => {
    if (!activeSource || activeSource.access !== "cursor") return;
    setMaterializing(true);
    try {
      const cursor = await openCursorForSource(activeSource);
      const sampleRows = await cursor.getSampleRows(
        Math.min(MATERIALIZE_SAMPLE_ROWS, cursor.totalRows),
      );
      const records: Record<string, DataHubCell>[] = sampleRows.map((row) => {
        const record: Record<string, DataHubCell> = {};
        cursor.headers.forEach((header, index) => {
          record[header] = row[index];
        });
        return record;
      });
      const id = `${activeSource.id}-sample-${Date.now().toString(36)}`;
      const name = `${activeSource.name} (sample)`;
      const source: DataSource = {
        access: "inline",
        id,
        name,
        headers: cursor.headers,
        rows: sampleRows,
        records,
        parsed: { headers: cursor.headers, rows: sampleRows },
        format: activeSource.format,
        formatId: activeSource.formatId,
        size: 0,
        addedAt: Date.now(),
      };
      upsertAsset({
        id,
        type: "dataSource",
        name,
        status: "ready",
        module: "dataHub",
        inputs: [activeSource.id],
        metadata: {
          format: activeSource.format,
          rowCount: sampleRows.length,
          columnCount: cursor.headers.length,
          dataset: source,
        },
      });
      onDataRegistryChange((prev) => ({
        sources: [source, ...prev.sources.filter((item) => item.id !== id)],
        activeId: id,
      }));
      setActiveAsset("datasetId", id);
    } catch (err) {
      toast.error(
        `Could not materialize sample: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setMaterializing(false);
    }
  }, [activeSource, onDataRegistryChange]);
  /* eslint-enable react-hooks/preserve-manual-memoization */

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Dataset selector bar */}
      <div className="flex-shrink-0 flex items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-1.5">
        <span className="hidden text-[11px] font-semibold uppercase tracking-wider text-muted-foreground sm:inline">
          Dataset
        </span>
        <Select
          value={activeSource?.id ?? NO_DATASET}
          onValueChange={handleDatasetChange}
        >
          <SelectTrigger className="h-7 w-[122px] text-xs sm:min-w-[160px]">
            <SelectValue placeholder="No dataset" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_DATASET}>No dataset</SelectItem>
            {dataRegistry.sources.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
                {s.access === "cursor"
                  ? ` (${s.totalRows.toLocaleString()} rows, sampled)`
                  : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {activeSource && activeSource.access === "cursor" && (
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-warning">
              Large datasets can&apos;t be trained on directly —
            </span>
            <button
              onClick={() => void handleMaterializeSample()}
              disabled={materializing}
              className="h-6 rounded border border-studio-border px-2 text-[10px] font-medium hover:bg-muted disabled:opacity-50"
            >
              {materializing
                ? "Materializing…"
                : `Materialize sample (up to ${MATERIALIZE_SAMPLE_ROWS.toLocaleString()} rows)`}
            </button>
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-[10px] font-semibold uppercase tracking-wider text-muted-foreground sm:inline">
            Training runtime
          </span>
          <Select
            value={runtimeTarget}
            onValueChange={(value) => setRuntimePreference(value as "browser" | "remote")}
          >
            <SelectTrigger className="h-7 w-[145px] text-xs sm:w-[174px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="browser">Browser · TF.js</SelectItem>
              <SelectItem value="remote" disabled={!remoteAttached}>
                {remoteAttached ? "Jupyter · Python" : "Jupyter · connect first"}
              </SelectItem>
            </SelectContent>
          </Select>
          <span
            className={`hidden h-2 w-2 rounded-full sm:block ${
              runtimeTarget === "remote" && remoteStatus === "ready" ? "bg-success" : "bg-muted-foreground/50"
            }`}
            title={runtimeTarget === "remote" ? `Remote kernel: ${remoteStatus}` : "Runs locally in this browser"}
          />
        </div>
      </div>

      {/* tfCodeGenerator.ts/classicalCodeGenerator.ts both already honor a real "split" column
          (train/val/test — the same values a Structure Manager manifest export or a PrepFlow
          Dataset Split step produces) when generating code, silently, with no UI ever saying so —
          real work with no discoverability. This makes it visible at the exact point a user picks
          the dataset it applies to. */}
      {canvasDataset?.headers.includes("split") && (
        <div className="flex-shrink-0 border-b border-studio-border bg-success/5 px-3 py-1.5 text-[11px] text-success">
          This dataset has a &quot;split&quot; column (from the Structure Manager&apos;s Splits tab, or a PrepFlow Dataset Split step) — a generated neural-net model trains on &quot;train&quot; rows, validates on &quot;val&quot; rows during training, and evaluates once on held-out &quot;test&quot; rows afterward; a classical model (regression/tree/etc.) trains on &quot;train&quot; rows and evaluates on everything else.
        </div>
      )}

      {/* Pass only inline-resolved dataset */}
      <BuilderCanvas
        onGenerateCode={onGenerateCode}
        sharedDataset={canvasDataset ?? fallbackDataset}
        runtimeTarget={runtimeTarget}
        remoteRuntimeStatus={remoteStatus}
      />
    </div>
  );
}
