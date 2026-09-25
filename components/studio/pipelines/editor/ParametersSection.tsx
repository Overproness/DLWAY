"use client";
import { SlidersHorizontal } from "lucide-react";
import { Callout, hubInputClass, hubSelectClass, SectionLabel } from "@/components/studio/datahub/ui/hub";
import type { PipelineParameter } from "@/lib/pipelines/types";

interface ParametersSectionProps {
  parameters: PipelineParameter[];
  /** What was typed for the coming run, by parameter name; blank means "use the default". */
  values: Record<string, string>;
  onValuesChange: (values: Record<string, string>) => void;
  onEdit: () => void;
  /** Why the coming run can't start because of its parameters (bad definitions, values or bindings). */
  problems: string[];
  disabled?: boolean;
}

/** The pipeline's parameters as they apply to the next run: a box per parameter, blank for its default. */
export function ParametersSection({ parameters, values, onValuesChange, onEdit, problems, disabled }: ParametersSectionProps) {
  const setValue = (name: string, value: string) => onValuesChange({ ...values, [name]: value });

  return (
    <div>
      <SectionLabel
        right={
          <button type="button" onClick={onEdit} disabled={disabled} className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40">
            <SlidersHorizontal className="h-3 w-3" /> {parameters.length === 0 ? "Add" : "Edit"}
          </button>
        }
      >
        Parameters
      </SectionLabel>

      {parameters.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">None. Parameters let a run change a step&rsquo;s settings without editing the pipeline.</p>
      ) : (
        <div className="mt-2 space-y-2">
          {parameters.map((p) => (
            <label key={p.name} className="block">
              <span className="text-[11px] font-medium">{p.label || p.name}</span>
              {p.type === "boolean" || p.type === "enum" ? (
                <select aria-label={`Value of ${p.name}`} className={`${hubSelectClass} mt-0.5 w-full`} value={values[p.name] ?? ""} disabled={disabled} onChange={(e) => setValue(p.name, e.target.value)}>
                  <option value="">default ({String(p.default)})</option>
                  {(p.type === "boolean" ? ["true", "false"] : (p.options ?? [])).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  aria-label={`Value of ${p.name}`}
                  className={`${hubInputClass} mt-0.5`}
                  value={values[p.name] ?? ""}
                  inputMode={p.type === "number" ? "decimal" : undefined}
                  placeholder={`default ${String(p.default)}`}
                  disabled={disabled}
                  onChange={(e) => setValue(p.name, e.target.value)}
                />
              )}
              {p.description && <span className="block text-[10px] text-muted-foreground">{p.description}</span>}
            </label>
          ))}
          <p className="text-[10px] text-muted-foreground">Leave a box blank to use its default. The values used are kept with the run.</p>
        </div>
      )}

      {problems.length > 0 && (
        <div className="mt-2">
          <Callout tone="danger">
            <ul className="space-y-1">
              {problems.map((problem, i) => (
                <li key={i}>{problem}</li>
              ))}
            </ul>
          </Callout>
        </div>
      )}
    </div>
  );
}
