import { useCallback, useState } from "react";
import { toast } from "sonner";
import { BuilderCanvas } from "./builder/BuilderCanvas";
import { openCursorForSource } from "@/lib/dataHub/cursor";
import type { DataHubCell, DataSource, DataRegistry } from "@/lib/dataHub/types";
import { upsertAsset, setActiveAsset } from "@/lib/project-store";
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

interface ModelBuilderViewProps {
  onGenerateCode?: (code: string) => void;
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
      ? {
          name: activeSource.name,
          headers: activeSource.headers,
          rows: activeSource.rows,
          records: activeSource.records,
          queryBacked: activeSource.queryBacked,
          databaseToken: activeSource.databaseToken,
          serverDatasetId: activeSource.serverDatasetId,
          modelMeta: activeSource.modelMeta,
          mlSchema: activeSource.mlSchema,
        }
      : null;

  const handleDatasetChange = (value: string) => {
    const newId = value === NO_DATASET ? null : value;
    onDataRegistryChange((prev) => ({ ...prev, activeId: newId }));
  };

  // Pulls up to MATERIALIZE_SAMPLE_ROWS rows of a cursor-backed dataset fully
  // into memory as a new inline dataset, so it becomes trainable — cursor
  // datasets themselves stay unsupported (BuilderCanvas needs rows/records
  // resolved up front, not paged on demand).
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

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Dataset selector bar */}
      <div className="flex-shrink-0 flex items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Dataset
        </span>
        <Select
          value={activeSource?.id ?? NO_DATASET}
          onValueChange={handleDatasetChange}
        >
          <SelectTrigger className="h-7 text-xs min-w-[160px]">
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
        sharedDataset={canvasDataset ?? (sharedDataset as any) ?? null}
      />
    </div>
  );
}