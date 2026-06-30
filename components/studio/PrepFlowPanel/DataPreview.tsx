"use client";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import type { DataFrame } from "../../../lib/ml/preprocessing/types";
import { ColumnTypeIcon } from "./ColumnTypeIcon";

const PREVIEW_ROWS = 20;

interface TableProps { df: DataFrame; changedCols?: Set<string>; droppedCols?: Set<string>; addedCols?: Set<string>; isOutput?: boolean; }

function DataTable({ df, changedCols, droppedCols, addedCols, isOutput }: TableProps) {
  const rows = Math.min(df.rowCount, PREVIEW_ROWS);
  const inputSchema = usePrepFlowStore(s => s.inputSchema);
  const schemaMap = new Map(inputSchema?.columns.map((column) => [column.name, column]) ?? []);

  return (
    <div className="overflow-auto max-h-64 border rounded text-xs">
      <table className="min-w-full">
        <thead className="sticky top-0 bg-muted">
          <tr>
            <th className="px-2 py-1 text-left text-muted-foreground font-medium">#</th>
            {df.columns.map(col => {
              const isDropped = droppedCols?.has(col.name);
              const isAdded = addedCols?.has(col.name);
              return (
                <th
                  key={col.name}
                  className={`px-2 py-1 text-left font-medium whitespace-nowrap ${
                    isDropped ? "line-through text-red-500 bg-red-50" :
                    isAdded ? "text-green-700 bg-green-50" :
                    ""
                  }`}
                >
                  {col.name}
                  <span className="ml-1 text-muted-foreground font-normal">{col.type}</span>
                </th>
              );
            })}
          </tr>
          <tr className="bg-muted/40">
            <th className="px-2 py-1 text-left text-[10px] font-normal text-muted-foreground">type</th>
            {df.columns.map(col => (
              <th key={`${col.name}-type`} className="px-2 py-1 text-left text-[10px] font-normal text-muted-foreground">
                <ColumnTypeIcon type={schemaMap.get(col.name)?.type ?? col.type} />
                {schemaMap.get(col.name)?.type ?? col.type}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => (
            <tr key={i} className="border-t hover:bg-muted/30">
              <td className="px-2 py-0.5 text-muted-foreground">{i}</td>
              {df.columns.map(col => {
                const val = col.values[i];
                const isChanged = changedCols?.has(col.name) && isOutput;
                return (
                  <td
                    key={col.name}
                    className={`px-2 py-0.5 whitespace-nowrap ${isChanged ? "bg-amber-50" : ""}`}
                  >
                    {val == null ? <span className="text-muted-foreground italic">null</span> : String(val)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {df.rowCount > PREVIEW_ROWS && (
        <p className="text-xs text-muted-foreground text-center py-1 border-t">
          Showing {PREVIEW_ROWS} of {df.rowCount} rows
        </p>
      )}
    </div>
  );
}

export function DataPreview() {
  const { previewBefore, previewAfter } = usePrepFlowStore();

  if (!previewBefore) {
    return <p className="text-sm text-muted-foreground p-4">Run the pipeline to see a preview.</p>;
  }

  const beforeColNames = new Set(previewBefore.columns.map(c => c.name));
  const afterColNames = previewAfter ? new Set(previewAfter.columns.map(c => c.name)) : new Set<string>();

  const addedCols = new Set([...afterColNames].filter(n => !beforeColNames.has(n)));
  const droppedCols = new Set([...beforeColNames].filter(n => !afterColNames.has(n)));

  const rowDiff = previewAfter ? previewAfter.rowCount - previewBefore.rowCount : 0;
  const rowDiffStr = rowDiff === 0 ? "rows unchanged" : rowDiff > 0 ? `+${rowDiff} rows` : `${rowDiff} rows`;

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {previewBefore.rowCount} rows → {previewAfter?.rowCount ?? "?"} rows ({rowDiffStr})
        {" · "}
        {previewBefore.columns.length} cols → {previewAfter?.columns.length ?? "?"} cols
        {addedCols.size > 0 && <span className="text-green-600"> +{addedCols.size} new</span>}
        {droppedCols.size > 0 && <span className="text-red-600"> -{droppedCols.size} dropped</span>}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs font-medium mb-1">Input</p>
          <DataTable df={previewBefore} droppedCols={droppedCols} />
        </div>
        {previewAfter && (
          <div>
            <p className="text-xs font-medium mb-1">Output</p>
            <DataTable df={previewAfter} addedCols={addedCols} isOutput />
          </div>
        )}
      </div>
    </div>
  );
}
