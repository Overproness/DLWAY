"use client";
import { useMemo } from "react";
import { cn } from "../../../../../lib/utils";
import { Input } from "../../../../ui/input";
import { ColumnTypeIcon } from "../../ColumnTypeIcon";
import { columnStatsCached, emptyCounts, formatStat, isNumberType, type ColumnStats } from "../../../../../lib/ml/preprocessing/columnStats";
import type { ColumnType } from "../../../../../lib/ml/preprocessing/types";
import type { NodeFormProps } from "./types";

interface Row {
  name: string;
  type: ColumnType;
  empty: number;
  stats: ColumnStats;
}

/** Can a column of this type hold the typed fill? (The step leaves a number column alone when the fill is not a number, and a true/false one when it is not true or false.) */
function canHold(type: ColumnType, text: string): boolean {
  if (type === "float64" || type === "int64") return text.trim() !== "" && Number.isFinite(Number(text));
  if (type === "boolean") return /^(true|false)$/i.test(text.trim());
  return true;
}

const exact = (n: number) => String(Number(n.toPrecision(12)));

/** Fill empty cells with a value typed in. Beside each column with empty cells the form shows what it holds (median and mean for numbers, the most common value for text) and offers those
 *  as one-click fills, so "fill with the median" is a click and not a trip to the Columns tab to read it. */
export function ImputeConstantForm({ draftParams, onChange, inputDfs }: NodeFormProps) {
  const df = inputDfs[0];
  const fillText = draftParams.fillValue === undefined || draftParams.fillValue === null ? "Unknown" : String(draftParams.fillValue);
  const picked = useMemo(() => (Array.isArray(draftParams.columns) ? (draftParams.columns as string[]) : []), [draftParams.columns]);
  const explicit = picked.length > 0 ? new Set(picked) : null;

  const rows = useMemo<Row[]>(() => {
    if (!df) return [];
    const out: Row[] = [];
    for (const column of df.columns) {
      const { empty } = emptyCounts(column);
      if (empty === 0 && !picked.includes(column.name)) continue;
      out.push({ name: column.name, type: column.type, empty, stats: columnStatsCached(column) });
    }
    return out;
  }, [df, picked]);

  if (!df) return <p className="text-xs text-muted-foreground">Connect this node&apos;s input first.</p>;

  const isChecked = (row: Row) => (explicit ? explicit.has(row.name) : true);
  const checked = rows.filter(isChecked);
  const setFill = (value: string) => onChange({ ...draftParams, fillValue: value });
  const toggle = (name: string) => {
    const next = new Set(checked.map((r) => r.name));
    if (next.has(name)) next.delete(name);
    else next.add(name);
    // Nothing ticked can't be written down (an empty list means every column), so the last tick stays.
    if (next.size === 0) return;
    onChange({ ...draftParams, columns: rows.every((r) => next.has(r.name)) ? [] : df.columns.filter((c) => next.has(c.name)).map((c) => c.name) });
  };

  // One-click fills: what the single ticked column holds, then the usual stand-ins for its kind.
  const only = checked.length === 1 ? checked[0] : null;
  const suggestions: { label: string; value: string }[] = [];
  if (only?.stats.numeric) {
    suggestions.push({ label: `median ${formatStat(only.stats.numeric.median)}`, value: exact(only.stats.numeric.median) }, { label: `mean ${formatStat(only.stats.numeric.mean)}`, value: exact(only.stats.numeric.mean) });
  } else if (only?.stats.mode) {
    suggestions.push({ label: `most common “${String(only.stats.mode.value)}”`, value: String(only.stats.mode.value) });
  }
  const anyNumber = checked.some((r) => isNumberType(r.type));
  suggestions.push(...(anyNumber ? [{ label: "0", value: "0" }, { label: "-1", value: "-1" }] : []), { label: "Unknown", value: "Unknown" });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">Fill empty cells with</span>
        <Input value={fillText} onChange={(e) => setFill(e.target.value)} aria-label="Fill value" className="h-8 text-xs" />
        <div className="flex flex-wrap gap-1">
          {suggestions.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setFill(s.value)}
              className={cn("rounded border px-2 py-0.5 text-[11px]", fillText === s.value ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted/50")}
              title={`Fill with ${s.value}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-md border px-2.5 py-2 text-xs text-muted-foreground">No column has empty cells here, so this step changes nothing. A text cell that holds only spaces is not empty: Data type can turn those into empty cells first.</p>
      ) : (
        <div className="overflow-hidden rounded-md border">
          <div className="grid grid-cols-[16px_minmax(0,1fr)_40px_minmax(0,1.5fr)] items-center gap-2 border-b bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
            <span />
            <span>Column</span>
            <span className="text-right">Empty</span>
            <span className="text-right">What it holds</span>
          </div>
          <div className="max-h-[260px] divide-y overflow-y-auto">
            {rows.map((row) => {
              const on = isChecked(row);
              const holds = canHold(row.type, fillText);
              const holdsText = row.stats.numeric
                ? `median ${formatStat(row.stats.numeric.median)} · mean ${formatStat(row.stats.numeric.mean)}`
                : row.stats.mode
                  ? `most common “${String(row.stats.mode.value)}”`
                  : "nothing filled yet";
              return (
                <div key={row.name} className="px-2.5 py-1.5">
                  <div className="grid grid-cols-[16px_minmax(0,1fr)_40px_minmax(0,1.5fr)] items-center gap-2">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={on && checked.length === 1}
                      onChange={() => toggle(row.name)}
                      aria-label={`Fill ${row.name}`}
                      title={on && checked.length === 1 ? "Keep at least one column ticked" : undefined}
                      className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                    />
                    <span className="flex min-w-0 items-center text-xs font-medium">
                      <ColumnTypeIcon type={row.type} />
                      <span className="truncate" title={row.name}>
                        {row.name}
                      </span>
                    </span>
                    <span className={cn("text-right font-mono text-xs tabular-nums", row.empty > 0 ? "text-warning" : "text-muted-foreground/60")}>{row.empty.toLocaleString()}</span>
                    <span className="truncate text-right font-mono text-[11px] text-muted-foreground" title={holdsText}>
                      {holdsText}
                    </span>
                  </div>
                  {on && row.empty > 0 && (
                    <p className="mt-1 pl-[26px] text-[11px] text-muted-foreground">
                      {holds ? (
                        <>
                          {row.empty.toLocaleString()} empty cell{row.empty === 1 ? "" : "s"} become <span className="font-mono font-medium text-foreground">{fillText}</span>
                        </>
                      ) : (
                        <span className="text-warning">“{fillText}” can&apos;t go in {row.type === "boolean" ? "a true/false" : "a number"} column, so this one is left as it is.</span>
                      )}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
