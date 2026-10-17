"use client";
import { useMemo } from "react";
import { cn } from "../../../../../lib/utils";
import { ColumnTypeIcon } from "../../ColumnTypeIcon";
import { columnStatsCached, emptyCounts, formatStat, isNumberType } from "../../../../../lib/ml/preprocessing/columnStats";
import { trainRowsOf } from "../../../../../lib/ml/preprocessing/trainRows";
import { imputeStatistic } from "../../../../../lib/ml/preprocessing/transforms/cleaning/imputeStatistic";
import type { ColumnType } from "../../../../../lib/ml/preprocessing/types";
import type { NodeFormProps } from "./types";

type Strategy = "mean" | "median" | "mode";

const STRATEGIES: { value: Strategy; label: string; hint: string }[] = [
  { value: "mean", label: "Mean", hint: "The average. Pulled toward a few very large or small values." },
  { value: "median", label: "Median", hint: "The middle value. Not pulled by extremes, so the safer choice when the values are lopsided." },
  { value: "mode", label: "Most common", hint: "The value that appears most often. The only choice for text columns." },
];

interface Row {
  name: string;
  type: ColumnType;
  empty: number;
  blank: number;
  mean?: number;
  median?: number;
  mode?: string | number | boolean;
  /** Can the chosen strategy fill this column? Mean and median need numbers. */
  eligible: boolean;
  /** What the step fills it with (null when it can't, or the column has nothing to learn from). */
  fill: string | number | null;
}

/** Fill empty cells with the mean, the median or the most common value. The form shows each column's real mean, median and most common value next to each other, so the choice is made
 *  looking at the numbers, and says exactly what each empty cell will become. The fill values come from the step itself (its own `fit`), so what is shown is what is applied. */
export function ImputeStatisticForm({ draftParams, onChange, inputDfs }: NodeFormProps) {
  const df = inputDfs[0];
  const strategy: Strategy = draftParams.strategy === "median" || draftParams.strategy === "mode" ? draftParams.strategy : "mean";
  const picked = useMemo(() => (Array.isArray(draftParams.columns) ? (draftParams.columns as string[]) : []), [draftParams.columns]);
  const explicit = picked.length > 0 ? new Set(picked) : null;

  // The step learns its value from the train rows when the table has been split, then fills every row with it: the numbers shown are from the same rows.
  const learnFrom = useMemo(() => (df ? (trainRowsOf(df)?.train ?? df) : null), [df]);
  const trainNote = useMemo(() => {
    const rows = df ? trainRowsOf(df) : null;
    return rows ? `${rows.trainCount.toLocaleString()} train rows (of ${rows.totalCount.toLocaleString()})` : null;
  }, [df]);

  const rows = useMemo<Row[]>(() => {
    if (!df || !learnFrom) return [];
    const out: Row[] = [];
    const learnByName = new Map(learnFrom.columns.map((c) => [c.name, c]));
    for (const column of df.columns) {
      const { empty, blank } = emptyCounts(column);
      if (empty === 0 && !picked.includes(column.name)) continue;
      const source = learnByName.get(column.name);
      const stats = source ? columnStatsCached(source) : null;
      out.push({
        name: column.name,
        type: column.type,
        empty,
        blank,
        mean: stats?.numeric?.mean,
        median: stats?.numeric?.median,
        mode: stats?.mode?.value,
        eligible: strategy === "mode" ? ["float64", "int64", "string", "boolean"].includes(column.type) : isNumberType(column.type),
        fill: null,
      });
    }
    // One run of the step's own fit over the table decides every fill value.
    const eligibleNames = out.filter((r) => r.eligible).map((r) => r.name);
    if (eligibleNames.length > 0) {
      const state = imputeStatistic.fit(learnFrom, { strategy, columns: eligibleNames });
      for (const row of out) row.fill = state.fillValues[row.name] ?? null;
    }
    return out;
  }, [df, learnFrom, picked, strategy]);

  if (!df) return <p className="text-xs text-muted-foreground">Connect this node&apos;s input first.</p>;

  const isChecked = (row: Row) => row.eligible && (explicit ? explicit.has(row.name) : true);
  const checked = rows.filter(isChecked);
  const willFill = checked.reduce((sum, r) => sum + (r.fill === null ? 0 : r.empty), 0);
  const eligibleNames = rows.filter((r) => r.eligible).map((r) => r.name);

  const setStrategy = (value: Strategy) => onChange({ ...draftParams, strategy: value });
  const toggle = (name: string) => {
    const next = new Set(checked.map((r) => r.name));
    if (next.has(name)) next.delete(name);
    else next.add(name);
    // Nothing ticked can't be written down (an empty list means every column), so the last tick stays.
    if (next.size === 0) return;
    const allEligible = eligibleNames.every((n) => next.has(n));
    onChange({ ...draftParams, columns: allEligible ? [] : df.columns.filter((c) => next.has(c.name)).map((c) => c.name) });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">Fill empty cells with</span>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="What to fill empty cells with">
          {STRATEGIES.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={strategy === s.value}
              onClick={() => setStrategy(s.value)}
              className={cn("rounded-md border px-2 py-1.5 text-xs font-medium", strategy === s.value ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted/50")}
            >
              {s.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">{STRATEGIES.find((s) => s.value === strategy)?.hint}</p>
        {trainNote && (
          <p className="rounded border border-primary/30 bg-primary/[0.06] px-2 py-1.5 text-[11px] leading-snug">
            The numbers below are worked out from the {trainNote}, the rows a model learns from, and the result is used for every row. This table has been split into train, validation and test rows; the count of all the rows is in the panel above.
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-md border px-2.5 py-2 text-xs text-muted-foreground">No column has empty cells here, so this step changes nothing. A text cell that holds only spaces is not empty: Data type can turn those into empty cells first.</p>
      ) : (
        <div className="overflow-hidden rounded-md border">
          <div className="grid grid-cols-[16px_minmax(0,1fr)_40px_repeat(3,minmax(66px,1fr))] items-center gap-2 border-b bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
            <span />
            <span>Column</span>
            <span className="text-right" title="Empty cells in the column">Empty</span>
            {STRATEGIES.map((s) => (
              <span key={s.value} className={cn("truncate text-right", strategy === s.value && "text-primary")} title={s.label}>
                {s.value === "mode" ? "Common" : s.label}
              </span>
            ))}
          </div>
          <div className="max-h-[260px] divide-y overflow-y-auto">
            {rows.map((row) => {
              const on = isChecked(row);
              const onlyOne = on && checked.length === 1;
              const cell = (value: string | number | boolean | undefined, which: Strategy) => {
                const text = value === undefined ? "–" : typeof value === "number" ? formatStat(value) : String(value);
                return (
                  <span
                    key={which}
                    className={cn("truncate text-right font-mono text-xs tabular-nums", value === undefined && "text-muted-foreground/50", strategy === which && value !== undefined && "rounded bg-primary/10 px-1 py-px font-semibold text-primary")}
                    title={value === undefined ? (which === "mode" ? "Nothing to learn from: every cell is empty" : "Needs a number column") : String(value)}
                  >
                    {text}
                  </span>
                );
              };
              return (
                <div key={row.name} className={cn("px-2.5 py-1.5", !row.eligible && "opacity-60")}>
                  <div className="grid grid-cols-[16px_minmax(0,1fr)_40px_repeat(3,minmax(66px,1fr))] items-center gap-2">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!row.eligible || onlyOne}
                      onChange={() => toggle(row.name)}
                      aria-label={`Fill ${row.name}`}
                      title={!row.eligible ? "Mean and median need a number column. Pick Most common to fill a text column." : onlyOne ? "Keep at least one column ticked" : undefined}
                      className="h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                    />
                    <span className="flex min-w-0 items-center text-xs font-medium">
                      <ColumnTypeIcon type={row.type} />
                      <span className="truncate" title={row.name}>
                        {row.name}
                      </span>
                    </span>
                    <span className={cn("text-right font-mono text-xs tabular-nums", row.empty > 0 ? "text-warning" : "text-muted-foreground/60")}>{row.empty.toLocaleString()}</span>
                    {cell(row.mean, "mean")}
                    {cell(row.median, "median")}
                    {cell(row.mode, "mode")}
                  </div>
                  {on && row.fill !== null && row.empty > 0 && (
                    <p className="mt-1 pl-[26px] text-[11px] text-muted-foreground">
                      {row.empty.toLocaleString()} empty cell{row.empty === 1 ? "" : "s"} become <span className="font-mono font-medium text-foreground">{typeof row.fill === "number" ? formatStat(row.fill) : String(row.fill)}</span>
                    </p>
                  )}
                  {!row.eligible && <p className="mt-1 pl-[26px] text-[11px] text-muted-foreground">Mean and median need numbers. Pick Most common to fill this one.</p>}
                  {row.blank > 0 && (
                    <p className="mt-1 pl-[26px] text-[11px] text-warning">
                      {row.blank.toLocaleString()} more cell{row.blank === 1 ? " holds" : "s hold"} only spaces, which this step does not treat as empty. Data type can turn {row.blank === 1 ? "it" : "them"} into empty cells first.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <p className="text-[11px] leading-snug text-muted-foreground">
          {willFill > 0 ? (
            <>
              <span className="font-medium text-foreground">{willFill.toLocaleString()}</span> empty cell{willFill === 1 ? "" : "s"} in {checked.filter((r) => r.fill !== null && r.empty > 0).length} column{checked.filter((r) => r.fill !== null && r.empty > 0).length === 1 ? "" : "s"} will be filled.
            </>
          ) : (
            "Nothing will be filled with these settings."
          )}
        </p>
      )}
    </div>
  );
}
