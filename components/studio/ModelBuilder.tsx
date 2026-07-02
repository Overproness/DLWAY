import { BuilderCanvas } from "./builder/BuilderCanvas";
import type { DataSource, DataRegistry } from "@/lib/dataHub/types";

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
  // Active source from registry, falling back to prop if needed
  const activeSource =
    dataRegistry.sources.find((s) => s.id === dataRegistry.activeId) ?? null;

  // BuilderCanvas expects inline dataset shape (with rows/records)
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
        }
      : null;

  const handleDatasetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newId = e.target.value || null;
    onDataRegistryChange((prev) => ({ ...prev, activeId: newId }));
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Dataset selector bar */}
      <div className="flex-shrink-0 flex items-center gap-2 border-b border-studio-border bg-studio-panel px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Dataset
        </span>
        <select
          className="h-7 text-xs rounded border border-studio-border bg-studio-bg px-2 min-w-[160px]"
          value={activeSource?.id ?? ""}
          onChange={handleDatasetChange}
        >
          <option value="">No dataset</option>
          {dataRegistry.sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.access === "cursor"
                ? ` (${s.totalRows.toLocaleString()} rows, sampled)`
                : ""}
            </option>
          ))}
        </select>
        {activeSource && activeSource.access === "cursor" && (
          <span className="text-[10px] text-yellow-400">
            Cursor datasets can't be used in Model Builder yet
          </span>
        )}
      </div>

      {/* Pass only inline-resolved dataset */}
      <BuilderCanvas
        onGenerateCode={onGenerateCode}
        sharedDataset={canvasDataset ?? (sharedDataset as any) ?? null}
      />
    </div>
  );
}