"use client";
import { Label } from "../../../../ui/label";
import { Checkbox } from "../../../../ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../../ui/select";
import { ColumnTypeIcon } from "../../ColumnTypeIcon";
import type { ColumnCastSpec, CastTargetType, CastOnFailure } from "../../../../../lib/ml/preprocessing/transforms/structural/castType";
import type { NodeFormProps } from "./types";

const CAST_TARGETS: CastTargetType[] = ["float64", "int64", "string", "boolean", "datetime"];
const ON_FAILURE: { value: CastOnFailure; label: string }[] = [
  { value: "null", label: "Set to null" },
  { value: "error", label: "Flag as error" },
  { value: "keep_original", label: "Keep original value" },
];

/** Type Cast config (PLAN §4.5): a per-column table — include/exclude, target type, and
 *  per-column on-failure behavior — covering every connected column, not a single global cast. */
export function TypeCastNodeForm({ draftParams, onChange, inputDfs }: NodeFormProps) {
  const params = draftParams as { columns?: Record<string, ColumnCastSpec> };
  const df = inputDfs[0];
  const columns = params.columns ?? {};

  const setColumns = (next: Record<string, ColumnCastSpec>) => onChange({ ...draftParams, columns: next });

  const toggle = (name: string, currentType: string, checked: boolean) => {
    const next = { ...columns };
    if (checked) {
      next[name] = next[name] ?? { targetType: (currentType as CastTargetType) ?? "string", onFailure: "null" };
    } else {
      delete next[name];
    }
    setColumns(next);
  };

  const update = (name: string, patch: Partial<ColumnCastSpec>) => {
    setColumns({ ...columns, [name]: { ...columns[name], ...patch } as ColumnCastSpec });
  };

  if (!df) {
    return <p className="text-xs text-muted-foreground">Connect this node&apos;s input first.</p>;
  }

  return (
    <div className="space-y-2">
      <Label className="text-xs font-medium">Columns to cast</Label>
      <div className="space-y-1.5">
        {df.columns.map((col) => {
          const spec = columns[col.name];
          const active = spec != null;
          return (
            <div key={col.name} className="rounded border border-studio-border p-2">
              <label className="flex items-center gap-2">
                <Checkbox checked={active} onCheckedChange={(v) => toggle(col.name, col.type, Boolean(v))} />
                <ColumnTypeIcon type={col.type} />
                <span className="flex-1 truncate text-xs font-medium">{col.name}</span>
                <span className="text-[10px] text-muted-foreground">{col.type}</span>
              </label>
              {active && (
                <div className="mt-2 grid grid-cols-2 gap-1.5 pl-6">
                  <Select value={spec.targetType} onValueChange={(v) => update(col.name, { targetType: v as CastTargetType })}>
                    <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CAST_TARGETS.map((t) => (
                        <SelectItem key={t} value={t} className="text-xs">
                          <span className="flex items-center gap-1"><ColumnTypeIcon type={t} />{t}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={spec.onFailure} onValueChange={(v) => update(col.name, { onFailure: v as CastOnFailure })}>
                    <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {ON_FAILURE.map((o) => <SelectItem key={o.value} value={o.value} className="text-xs">{o.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
