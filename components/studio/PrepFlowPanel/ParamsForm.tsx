"use client";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Label } from "../../ui/label";
import { useSchemaContext, useConfirmExpensive } from "../schema/SchemaContext";
import type { Transform, PipelineStep, ParamsFieldSchema } from "../../../lib/ml/preprocessing/types";
import { ColumnTypeIcon } from "./ColumnTypeIcon";
import { KeyPairsField } from "./fields/KeyPairsField";
import { SortKeysField } from "./fields/SortKeysField";
import { ConditionsField } from "./fields/ConditionsField";
import { MappingsField } from "./fields/MappingsField";
import { RenamesField } from "./fields/RenamesField";
import { FormulaInput } from "./fields/FormulaInput";
import { CodeEditorField } from "./fields/CodeEditorField";
import { AggregationsField } from "./fields/AggregationsField";
import { LARGE_DATASET_THRESHOLD } from "../../../lib/ml/preprocessing/constants";

interface ParamsFormProps {
  step: PipelineStep;
  transform: Transform;
  /** Called with the next full params object on every field edit — NodeConfigPanel owns the
   *  local draft state and only commits it to the node on Apply. */
  onParamsChange: (params: Record<string, unknown>) => void;
}

// Fuzzy matching (join's fuzzyMatch, deduplicate-rows' fuzzy) is O(n·m) — warn before enabling
// it against a large dataset rather than letting the user discover the slowdown at Run time.
// Transforms run partly inside a Web Worker with no DOM access, so this confirm has to live
// here in the UI layer, at the point the param is actually toggled on.
const FUZZY_PARAM_KEYS = new Set(["fuzzy", "fuzzyMatch"]);

export function ParamsForm({ step, transform, onParamsChange }: ParamsFormProps) {
  const { inputSchema } = useSchemaContext();
  const confirmExpensive = useConfirmExpensive();
  const availableColumns = inputSchema?.columns ?? [];

  const setParam = async (key: string, value: unknown) => {
    if (
      FUZZY_PARAM_KEYS.has(key) &&
      value === true &&
      (inputSchema?.rowCount ?? 0) > LARGE_DATASET_THRESHOLD
    ) {
      const proceed = await confirmExpensive(
        `Fuzzy matching is slow on large datasets (this one has ${inputSchema!.rowCount.toLocaleString()} rows, ` +
        `above the ${LARGE_DATASET_THRESHOLD.toLocaleString()}-row guardrail). Enable anyway?`,
      );
      if (!proceed) return;
    }
    onParamsChange({ ...step.params, [key]: value });
  };

  const isCompatible = (schema: ParamsFieldSchema, columnName: string) => {
    if (!schema.acceptedColumnTypes?.length) return true;
    const column = availableColumns.find((item) => item.name === columnName);
    return column ? schema.acceptedColumnTypes.includes(column.type) : true;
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
                    <SelectItem key={col.name} value={col.name} className="text-xs">
                      <span className={`flex items-center gap-1 ${isCompatible(schema, col.name) ? "" : "text-warning"}`}>
                        <ColumnTypeIcon type={col.type} />
                        <span>{col.name}</span>
                        <span className="text-[10px] text-muted-foreground">
                          {col.type} · {col.uniqueCount} unique · {col.nullable ? "nullable" : "not null"}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : schema.type === "multiselect" && schema.enum ? (
              <div className="flex min-h-[32px] flex-wrap gap-1 rounded-md border p-2">
                {schema.enum.map(opt => {
                  const optValue = String(opt);
                  const selected = Array.isArray(value) ? (value as unknown[]).map(String).includes(optValue) : false;
                  return (
                    <button
                      key={optValue}
                      type="button"
                      onClick={() => {
                        const current = Array.isArray(value) ? (value as unknown[]).map(String) : [];
                        setParam(key, selected ? current.filter(item => item !== optValue) : [...current, optValue]);
                      }}
                      className={`rounded border px-2 py-0.5 text-xs ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}
                    >
                      {optValue}
                    </button>
                  );
                })}
              </div>
            ) : schema.type === "multiselect" ? (
              <div className="flex flex-wrap gap-1 p-2 border rounded-md min-h-[32px]">
                {availableColumns.length > 0 ? availableColumns.map(col => {
                  const selected = Array.isArray(value) ? (value as string[]).includes(col.name) : false;
                  const compatible = isCompatible(schema, col.name);
                  return (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() => {
                        const current = Array.isArray(value) ? (value as string[]) : [];
                        setParam(key, selected ? current.filter(c => c !== col.name) : [...current, col.name]);
                      }}
                      title={`${col.type} · ${col.uniqueCount} unique · ${col.nullable ? "nullable" : "not null"}`}
                      className={`inline-flex items-center rounded border px-2 py-0.5 text-xs ${selected ? "border-primary bg-primary text-primary-foreground" : compatible ? "border-border" : "border-warning/40 text-warning"}`}
                    >
                      <ColumnTypeIcon type={col.type} />
                      {col.name}
                    </button>
                  );
                }) : (
                  <span className="text-xs text-muted-foreground">Load a dataset to see columns</span>
                )}
              </div>
            ) : schema.type === "keyPairs" ? (
              <KeyPairsField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "sortKeys" ? (
              <SortKeysField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "conditions" ? (
              <ConditionsField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "mappings" ? (
              <MappingsField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "renames" ? (
              <RenamesField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "formula" ? (
              <FormulaInput value={String(value ?? "")} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "code" ? (
              <CodeEditorField value={String(value ?? "")} onChange={(v) => setParam(key, v)} />
            ) : schema.type === "aggregations" ? (
              <AggregationsField value={(value as never) ?? []} onChange={(v) => setParam(key, v)} />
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
