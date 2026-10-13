"use client";
import { useMemo } from "react";
import { Label } from "../../../../ui/label";
import { RadioGroup, RadioGroupItem } from "../../../../ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../../ui/select";
import { ColumnTypeIcon } from "../../ColumnTypeIcon";
import { analyseCast, typeLabel, type CastAnalysis } from "../../../../../lib/ml/preprocessing/castAnalysis";
import { castSpecsOf } from "../../../../../lib/ml/preprocessing/castSpecs";
import type { ColumnCastSpec, CastTargetType, CastOnFailure } from "../../../../../lib/ml/preprocessing/transforms/structural/castType";
import type { NodeFormProps } from "./types";

const CAST_TARGETS: CastTargetType[] = ["float64", "int64", "string", "boolean", "datetime"];
const NO_CHANGE = "__no_change__";
const ON_FAILURE: { value: CastOnFailure; label: string; hint: string }[] = [
  { value: "null", label: "Leave the cell empty", hint: "the value is dropped" },
  { value: "keep_original", label: "Keep the original value", hint: "the column then stays text" },
  { value: "error", label: "Stop with an error", hint: "the step is marked as failed" },
];

/** Data type: every column in a table — what it is now, what to change it to, and how many values can't be converted — then one choice for
 *  what happens to a value that can't be. The counts and the example values come from the real conversion run on the rows in hand, so
 *  nothing about a column changes without the person seeing what will happen to it first. */
export function TypeCastNodeForm({ draftParams, onChange, inputDfs }: NodeFormProps) {
  const df = inputDfs[0];
  const columns = useMemo(() => castSpecsOf(draftParams.columns), [draftParams.columns]);
  const analyses = useMemo(() => {
    const out: Record<string, CastAnalysis> = {};
    for (const [name, spec] of Object.entries(columns)) {
      const column = df?.columns.find((c) => c.name === name);
      if (column) out[name] = analyseCast(column, spec.targetType);
    }
    return out;
  }, [df, columns]);

  if (!df) return <p className="text-xs text-muted-foreground">Connect this node&apos;s input first.</p>;

  const active = Object.keys(columns);
  const onFailure: CastOnFailure = columns[active[0]]?.onFailure ?? "null";
  const setColumns = (next: Record<string, ColumnCastSpec>) => onChange({ ...draftParams, columns: next });
  const change = (name: string, value: string) => {
    const next = { ...columns };
    if (value === NO_CHANGE) delete next[name];
    else next[name] = { targetType: value as CastTargetType, onFailure };
    setColumns(next);
  };
  const setFailure = (value: CastOnFailure) => setColumns(Object.fromEntries(Object.entries(columns).map(([name, spec]) => [name, { ...spec, onFailure: value }])));
  const totalFailing = Object.values(analyses).reduce((sum, a) => sum + a.failCount, 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-md border">
        <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.3fr)] gap-2 border-b bg-muted/40 px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
          <span>Column</span>
          <span>Now</span>
          <span>Change to</span>
          <span>Can&apos;t convert</span>
        </div>
        <div className="max-h-[260px] divide-y overflow-y-auto">
          {df.columns.map((col) => {
            const spec = columns[col.name];
            const analysis = analyses[col.name];
            return (
              <div key={col.name} className="px-2.5 py-1.5">
                <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.3fr)] items-center gap-2">
                  <span className="flex min-w-0 items-center gap-1 text-xs font-medium">
                    <ColumnTypeIcon type={col.type} />
                    <span className="truncate" title={col.name}>
                      {col.name}
                    </span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground" title={col.type}>
                    {typeLabel(col.type)}
                  </span>
                  <Select value={spec?.targetType ?? NO_CHANGE} onValueChange={(v) => change(col.name, v)}>
                    <SelectTrigger className="h-7 text-xs" aria-label={`Change ${col.name} to`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_CHANGE} className="text-xs text-muted-foreground">
                        (no change)
                      </SelectItem>
                      {CAST_TARGETS.map((t) => (
                        <SelectItem key={t} value={t} className="text-xs">
                          {typeLabel(t)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="min-w-0 truncate text-xs" title={analysis?.examples.length ? `For example: ${analysis.examples.join(", ")}` : undefined}>
                    {!spec ? (
                      <span className="text-muted-foreground/60">–</span>
                    ) : !analysis ? null : analysis.failCount === 0 ? (
                      <span className="text-hub-success">none</span>
                    ) : (
                      <span className="text-hub-warn">
                        {analysis.failCount.toLocaleString()} · e.g. {analysis.examples.map((e) => `“${e}”`).join(", ")}
                      </span>
                    )}
                  </span>
                </div>
                {spec?.targetType === "boolean" && analysis?.booleanReadings && analysis.booleanReadings.length > 0 && (
                  <p className="mt-1 pl-1 text-[11px] leading-snug text-muted-foreground">
                    Read as:{" "}
                    {analysis.booleanReadings.map((r, i) => (
                      <span key={r.value}>
                        {i > 0 && " · "}
                        <span className="text-foreground/80">“{r.value}”</span> → {r.reading === null ? <span className="text-hub-warn">can&apos;t convert</span> : String(r.reading)}
                      </span>
                    ))}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {active.length === 0 ? (
        <p className="text-xs text-muted-foreground">Pick a new type for each column you want to change. Columns left on (no change) stay as they are.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label className="text-xs font-medium">
            If a value can&apos;t be converted{totalFailing > 0 && <span className="ml-1 font-normal text-hub-warn">({totalFailing.toLocaleString()} found in these rows)</span>}
          </Label>
          <RadioGroup value={onFailure} onValueChange={(v) => setFailure(v as CastOnFailure)} className="gap-1">
            {ON_FAILURE.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-center gap-2 text-xs">
                <RadioGroupItem value={o.value} />
                <span>{o.label}</span>
                <span className="text-[11px] text-muted-foreground">{o.hint}</span>
              </label>
            ))}
          </RadioGroup>
        </div>
      )}
    </div>
  );
}
