"use client";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Label } from "../../ui/label";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import { usePrepFlowStore as useStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import type { Transform, PipelineStep } from "../../../lib/ml/preprocessing/types";

interface ParamsFormProps {
  step: PipelineStep;
  transform: Transform;
}

export function ParamsForm({ step, transform }: ParamsFormProps) {
  const updateStep = usePrepFlowStore(s => s.updateStep);
  const previewBefore = useStore(s => s.previewBefore);
  const availableColumns = previewBefore?.columns.map(c => c.name) ?? [];

  const setParam = (key: string, value: unknown) => {
    updateStep(step.id, { params: { ...step.params, [key]: value } });
  };

  return (
    <div className="space-y-3">
      {Object.entries(transform.paramsSchema.properties).map(([key, schema]) => {
        const value = step.params[key] ?? schema.default;
        const labelText = schema.label ?? key;
        const isRequired = transform.paramsSchema.required?.includes(key);

        return (
          <div key={key} className="flex flex-col gap-1">
            <Label className="text-xs font-medium">
              {labelText}
              {isRequired && <span className="text-red-500 ml-0.5">*</span>}
            </Label>
            {schema.type === "boolean" ? (
              <Switch
                checked={Boolean(value)}
                onCheckedChange={(v) => setParam(key, v)}
              />
            ) : schema.type === "select" && schema.enum ? (
              <Select value={String(value ?? "")} onValueChange={(v) => setParam(key, v)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {schema.enum.map(opt => (
                    <SelectItem key={String(opt)} value={String(opt)} className="text-xs">
                      {String(opt)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : schema.type === "number" ? (
              <Input
                type="number"
                value={String(value ?? "")}
                min={schema.minimum}
                max={schema.maximum}
                onChange={(e) => setParam(key, Number(e.target.value))}
                className="h-8 text-xs"
              />
            ) : schema.type === "columns" ? (
              <Select value={String(value ?? "")} onValueChange={(v) => setParam(key, v)}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select column…" />
                </SelectTrigger>
                <SelectContent>
                  {availableColumns.map(col => (
                    <SelectItem key={col} value={col} className="text-xs">{col}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : schema.type === "multiselect" ? (
              <div className="flex flex-wrap gap-1 p-2 border rounded-md min-h-[32px]">
                {availableColumns.length > 0 ? availableColumns.map(col => {
                  const selected = Array.isArray(value) ? (value as string[]).includes(col) : false;
                  return (
                    <button
                      key={col}
                      onClick={() => {
                        const current = Array.isArray(value) ? (value as string[]) : [];
                        setParam(key, selected ? current.filter(c => c !== col) : [...current, col]);
                      }}
                      className={`text-xs px-2 py-0.5 rounded border ${selected ? "bg-primary text-primary-foreground border-primary" : "border-border"}`}
                    >
                      {col}
                    </button>
                  );
                }) : (
                  <span className="text-xs text-muted-foreground">Run pipeline to see columns</span>
                )}
              </div>
            ) : (
              <Input
                type="text"
                value={String(value ?? "")}
                onChange={(e) => setParam(key, e.target.value)}
                className="h-8 text-xs"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
