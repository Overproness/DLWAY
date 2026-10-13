"use client";
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { hubSelectClass } from "@/components/studio/datahub/ui/hub";
import { newConstraintId, type Constraint } from "@/lib/dataHub/schema/constraints";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import type { ValidateDatasetAdapterConfig } from "@/lib/pipelines/adapters/validateDatasetAdapter";

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <Label htmlFor={htmlFor} className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </Label>
  );
}

const optionalNumber = (raw: string): number | undefined => (raw.trim() === "" || !Number.isFinite(Number(raw)) ? undefined : Number(raw));

export function ValidateDataForm({
  config,
  upstreamDatasetId,
  update,
}: {
  config: ValidateDatasetAdapterConfig;
  upstreamDatasetId: string | undefined;
  update: (config: ValidateDatasetAdapterConfig) => void;
}) {
  const id = useId();
  const savedCount = useDatasetStore((s) => (upstreamDatasetId ? s.datasets[upstreamDatasetId]?.constraints?.list.length : undefined));

  const setRule = (index: number, next: Constraint) => update({ ...config, extraConstraints: config.extraConstraints.map((c, i) => (i === index ? next : c)) });
  const changeKind = (index: number, kind: Constraint["kind"]) => {
    const rule = config.extraConstraints[index];
    setRule(index, kind === "range" ? { id: rule.id, kind, column: rule.column, min: 0 } : { id: rule.id, kind, column: rule.column });
  };

  return (
    <>
      <p className="text-xs text-muted-foreground">
        Checks the connected dataset against rules. The dataset passes through unchanged, so this step can sit anywhere in a chain, and the report shows what was checked and how many rows broke each
        rule.
      </p>

      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={config.useDatasetConstraints} onChange={(e) => update({ ...config, useDatasetConstraints: e.target.checked })} />
        <span>
          Enforce the constraints saved on the dataset
          <span className="block text-[10px] text-muted-foreground">
            The range, unique and not-null rules from Data Hub&rsquo;s Schema Editor
            {typeof savedCount === "number" ? `: ${savedCount === 0 ? "none saved on this dataset yet" : `${savedCount} saved on this dataset`}` : ""}.
          </span>
        </span>
      </label>

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-columns`}>Required columns</FieldLabel>
        <Input
          id={`${id}-columns`}
          value={config.requiredColumns.join(", ")}
          onChange={(e) => update({ ...config, requiredColumns: e.target.value.split(",").map((c) => c.trim()).filter(Boolean) })}
          placeholder="id, date, amount"
          className="h-8 text-xs"
        />
        <p className="text-[10px] text-muted-foreground">Comma-separated. A column that is missing fails the check.</p>
      </div>

      <div className="space-y-1">
        <FieldLabel htmlFor={`${id}-rows`}>Minimum rows</FieldLabel>
        <Input id={`${id}-rows`} type="number" min={1} value={config.minRows ?? ""} onChange={(e) => update({ ...config, minRows: optionalNumber(e.target.value) })} placeholder="no minimum" className="h-8 w-40 text-xs" />
      </div>

      <div className="space-y-1.5">
        <FieldLabel>Extra rules</FieldLabel>
        {config.extraConstraints.map((rule, index) => (
          <div key={rule.id} className="space-y-1 rounded-md border border-border bg-card/55 p-2">
            <div className="flex items-center gap-1.5">
              <select aria-label={`Rule type ${index + 1}`} className={`${hubSelectClass} w-32`} value={rule.kind} onChange={(e) => changeKind(index, e.target.value as Constraint["kind"])}>
                <option value="range">Value range</option>
                <option value="unique">Unique</option>
                <option value="not-null">Not empty</option>
              </select>
              <Input aria-label={`Rule column ${index + 1}`} value={rule.column} onChange={(e) => setRule(index, { ...rule, column: e.target.value })} placeholder="column" className="h-8 min-w-0 flex-1 text-xs" />
              <button type="button" onClick={() => update({ ...config, extraConstraints: config.extraConstraints.filter((_, i) => i !== index) })} className="rounded px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-destructive" aria-label={`Remove rule ${index + 1}`}>
                Remove
              </button>
            </div>
            {rule.kind === "range" && (
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                between
                <Input aria-label={`Rule minimum ${index + 1}`} type="number" step="any" value={rule.min ?? ""} onChange={(e) => setRule(index, { ...rule, min: optionalNumber(e.target.value) })} placeholder="min" className="h-7 w-24 text-xs" />
                and
                <Input aria-label={`Rule maximum ${index + 1}`} type="number" step="any" value={rule.max ?? ""} onChange={(e) => setRule(index, { ...rule, max: optionalNumber(e.target.value) })} placeholder="max" className="h-7 w-24 text-xs" />
              </div>
            )}
          </div>
        ))}
        <button type="button" onClick={() => update({ ...config, extraConstraints: [...config.extraConstraints, { id: newConstraintId(), kind: "not-null", column: "" }] })} className="rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted/50">
          Add a rule
        </button>
      </div>

      <div className="space-y-2">
        <FieldLabel>When a rule is broken</FieldLabel>
        <RadioGroup value={config.onViolation} onValueChange={(onViolation) => update({ ...config, onViolation: onViolation as "fail" | "warn" })}>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="fail" id={`${id}-fail`} />
            <Label htmlFor={`${id}-fail`} className="text-xs font-normal">
              Stop here, steps after it don&rsquo;t run
            </Label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="warn" id={`${id}-warn`} />
            <Label htmlFor={`${id}-warn`} className="text-xs font-normal">
              Keep going, and finish the run with a warning
            </Label>
          </div>
        </RadioGroup>
      </div>
    </>
  );
}
