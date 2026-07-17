"use client";
import { useMemo } from "react";
import { Label } from "../../../../ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../../ui/select";
import type { NodeFormProps } from "./types";

type ColumnAlignment = "by_name" | "by_position";
type MismatchStrategy = "fill_null" | "error" | "coerce_type";

const UNMAPPED = "__unmapped__";

/** Union config (PLAN §4.3): lists every connected input, alignment mode, a per-input column-
 *  mapping table (shown only in by-name mode, once there's an actual name mismatch to resolve),
 *  and the schema-mismatch strategy. */
export function UnionNodeForm({ draftParams, onChange, inputDfs, previewDf }: NodeFormProps) {
  const params = draftParams as {
    columnAlignment?: ColumnAlignment;
    schemaMismatchStrategy?: MismatchStrategy;
    columnMappings?: Record<number, Record<string, string | null>>;
  };
  const alignment = params.columnAlignment ?? "by_name";
  const set = (patch: Record<string, unknown>) => onChange({ ...draftParams, ...patch });

  const targetNames = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const df of inputDfs) {
      for (const col of df.columns) {
        if (!seen.has(col.name)) { seen.add(col.name); names.push(col.name); }
      }
    }
    return names;
  }, [inputDfs]);

  const hasMismatch = useMemo(() => {
    if (inputDfs.length < 2) return false;
    const first = new Set(inputDfs[0].columns.map((c) => c.name));
    return inputDfs.slice(1).some((df) => {
      const names = new Set(df.columns.map((c) => c.name));
      return names.size !== first.size || [...names].some((n) => !first.has(n));
    });
  }, [inputDfs]);

  const setMapping = (inputIndex: number, sourceCol: string, target: string | null) => {
    const columnMappings = { ...(params.columnMappings ?? {}) };
    columnMappings[inputIndex] = { ...columnMappings[inputIndex], [sourceCol]: target };
    set({ columnMappings });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label className="text-xs font-medium">Connected inputs ({inputDfs.length})</Label>
        {inputDfs.length === 0 ? (
          <p className="text-xs text-muted-foreground">Connect 2 or more inputs.</p>
        ) : (
          <div className="space-y-1">
            {inputDfs.map((df, i) => (
              <div key={i} className="flex items-center justify-between rounded border border-studio-border px-2 py-1 text-xs">
                <span className="font-medium">Input {i}{i === 0 ? " (primary)" : ""}</span>
                <span className="text-muted-foreground">{df.rowCount.toLocaleString()} rows · {df.columns.length} cols</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <Label className="text-xs font-medium">Column alignment</Label>
        <Select value={alignment} onValueChange={(v) => set({ columnAlignment: v as ColumnAlignment })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="by_name" className="text-xs">By column name</SelectItem>
            <SelectItem value="by_position" className="text-xs">By column position</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label className="text-xs font-medium">On schema mismatch</Label>
        <Select value={params.schemaMismatchStrategy ?? "fill_null"} onValueChange={(v) => set({ schemaMismatchStrategy: v as MismatchStrategy })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="fill_null" className="text-xs">Fill missing columns with null</SelectItem>
            <SelectItem value="error" className="text-xs">Block the union (flag as error)</SelectItem>
            <SelectItem value="coerce_type" className="text-xs">Coerce mismatched types</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {alignment === "by_name" && hasMismatch && (
        <div className="space-y-2">
          <Label className="text-xs font-medium">Column mapping (name mismatches found)</Label>
          {inputDfs.map((df, i) => (
            <div key={i} className="space-y-1 rounded border border-studio-border p-2">
              <p className="text-[11px] font-medium text-muted-foreground">Input {i}</p>
              {df.columns.map((col) => {
                const mapped = params.columnMappings?.[i]?.[col.name];
                const value = mapped === null ? UNMAPPED : mapped ?? col.name;
                return (
                  <div key={col.name} className="flex items-center gap-1.5">
                    <span className="w-24 flex-shrink-0 truncate text-[11px]" title={col.name}>{col.name}</span>
                    <span className="text-[11px] text-muted-foreground">→</span>
                    <Select value={value} onValueChange={(v) => setMapping(i, col.name, v === UNMAPPED ? null : v)}>
                      <SelectTrigger className="h-7 flex-1 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {targetNames.map((n) => <SelectItem key={n} value={n} className="text-xs">{n}</SelectItem>)}
                        <SelectItem value={UNMAPPED} className="text-xs text-muted-foreground">Fill as null (unmapped)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {previewDf && (
        <p className="rounded border border-studio-border bg-muted/40 px-2 py-1.5 text-xs text-muted-foreground">
          Estimated result: <span className="font-medium text-foreground">{previewDf.rowCount.toLocaleString()} rows · {previewDf.columns.length} columns</span>
        </p>
      )}
    </div>
  );
}
