// dashboard/FiltersShelf.tsx
// Power BI-style "Filters" wells: three drop zones (this visual / this page /
// all pages). Dropping a field creates a default condition scoped to that
// zone; clicking an existing chip opens a popover to configure operator +
// values. Scope itself is fixed by which zone the field was dropped into —
// to change scope, remove the chip and drop it in a different zone.
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { X, Filter as FilterIcon } from "lucide-react";
import type { DashboardParameter, Field, FilterCondition, FilterOp, FilterScope } from "./types";
import { getDistinctValues } from "./filterEngine";

interface FiltersShelfProps {
  visualConditions: FilterCondition[];
  pageConditions: FilterCondition[];
  allPagesConditions: FilterCondition[];
  selectedWidgetId: string | null;
  records: Record<string, unknown>[];
  measureFields: Field[];
  /** The dashboard's parameters: a Top N filter can take N from a number parameter. */
  parameters?: DashboardParameter[];
  onAdd: (scope: FilterScope, condition: Omit<FilterCondition, "id" | "scope">) => void;
  onUpdate: (id: string, updater: (c: FilterCondition) => FilterCondition) => void;
  onRemove: (id: string) => void;
}

const OP_LABELS: Record<FilterOp, string> = {
  in: "is one of",
  not_in: "is not",
  contains: "contains",
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  top_n: "top N",
};

function defaultOpFor(fieldType: "dimension" | "measure"): FilterOp {
  return fieldType === "measure" ? "gt" : "in";
}

function FilterChip({
  condition,
  records,
  measureFields,
  parameters,
  onUpdate,
  onRemove,
}: {
  condition: FilterCondition;
  records: Record<string, unknown>[];
  measureFields: Field[];
  parameters: DashboardParameter[];
  onUpdate: (id: string, updater: (c: FilterCondition) => FilterCondition) => void;
  onRemove: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  // Full-dataset scan (getDistinctValues) — memoized so it only re-runs when
  // the bound dataset or the filtered field actually changes, not on every
  // unrelated re-render of this chip (matches SlicerWidget's own handling of
  // the identical computation).
  const distinct = useMemo(
    () => (condition.fieldType === "dimension" ? getDistinctValues(records, condition.field) : []),
    [condition.fieldType, condition.field, records],
  );

  const numberParameters = parameters.filter((p) => p.kind === "number");
  const summary = (() => {
    switch (condition.op) {
      case "in":
        return `${condition.values?.length ?? 0} selected`;
      case "not_in":
        return `excl. ${condition.values?.length ?? 0}`;
      case "contains":
        return `contains "${condition.values?.[0] ?? ""}"`;
      case "top_n":
        return `top ${numberParameters.find((p) => p.id === condition.topNParamId)?.name ?? condition.topN ?? 10}`;
      default:
        return `${OP_LABELS[condition.op]} ${condition.numValue ?? 0}`;
    }
  })();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Badge
          variant="outline"
          className="text-[10px] h-6 gap-1 cursor-pointer bg-accent/10 border-accent/30 text-accent max-w-[11rem]"
        >
          <span className="truncate min-w-0" title={`${condition.field}: ${summary}`}>
            {condition.field}: {summary}
          </span>
          <X
            className="h-2.5 w-2.5 cursor-pointer hover:text-destructive transition-colors shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              onRemove(condition.id);
            }}
          />
        </Badge>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3 space-y-3" align="start">
        <div className="text-xs font-semibold">{condition.field}</div>

        <div className="flex flex-wrap gap-1">
          {(condition.fieldType === "dimension"
            ? (["in", "not_in", "contains", "top_n"] as FilterOp[])
            : (["gt", "gte", "lt", "lte", "top_n"] as FilterOp[])
          ).map((op) => (
            <Button
              key={op}
              size="sm"
              variant={condition.op === op ? "default" : "outline"}
              className="h-6 text-[10px] px-1.5"
              onClick={() => onUpdate(condition.id, (c) => ({ ...c, op }))}
            >
              {OP_LABELS[op]}
            </Button>
          ))}
        </div>

        {(condition.op === "in" || condition.op === "not_in") && (
          <ScrollArea className="h-40 border border-studio-border rounded p-1">
            {distinct.map((v) => {
              const checked = condition.values?.some((x) => String(x) === String(v)) ?? false;
              return (
                <label key={String(v)} className="flex items-center gap-2 px-1 py-1 text-xs cursor-pointer">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(c) =>
                      onUpdate(condition.id, (cond) => {
                        const values = cond.values ?? [];
                        return {
                          ...cond,
                          values: c ? [...values, v] : values.filter((x) => String(x) !== String(v)),
                        };
                      })
                    }
                  />
                  <span className="truncate">{String(v)}</span>
                </label>
              );
            })}
            {distinct.length === 0 && (
              <div className="text-[10px] text-muted-foreground p-2">No values loaded yet.</div>
            )}
          </ScrollArea>
        )}

        {condition.op === "contains" && (
          <Input
            className="h-7 text-xs"
            placeholder="Text to match…"
            value={String(condition.values?.[0] ?? "")}
            onChange={(e) => onUpdate(condition.id, (c) => ({ ...c, values: [e.target.value] }))}
          />
        )}

        {(condition.op === "gt" || condition.op === "gte" || condition.op === "lt" || condition.op === "lte") && (
          <Input
            className="h-7 text-xs"
            type="number"
            value={condition.numValue ?? 0}
            onChange={(e) => onUpdate(condition.id, (c) => ({ ...c, numValue: Number(e.target.value) }))}
          />
        )}

        {condition.op === "top_n" && (
          <div className="space-y-2">
            <Input
              className="h-7 text-xs"
              type="number"
              min={1}
              value={condition.topN ?? 10}
              onChange={(e) => onUpdate(condition.id, (c) => ({ ...c, topN: Number(e.target.value) }))}
            />
            {numberParameters.length > 0 && (
              <select
                className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-1"
                value={condition.topNParamId ?? ""}
                onChange={(e) => onUpdate(condition.id, (c) => ({ ...c, topNParamId: e.target.value || undefined }))}
              >
                <option value="">N is the number above</option>
                {numberParameters.map((p) => (
                  <option key={p.id} value={p.id}>
                    N is parameter {p.name}
                  </option>
                ))}
              </select>
            )}
            {measureFields.length > 0 && (
              <select
                className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-1"
                value={condition.topNMeasure ?? measureFields[0]?.id}
                onChange={(e) => onUpdate(condition.id, (c) => ({ ...c, topNMeasure: e.target.value }))}
              >
                {measureFields.map((m) => (
                  <option key={m.id} value={m.id}>
                    by {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function FilterZone({
  label,
  conditions,
  records,
  measureFields,
  parameters,
  onDropField,
  onUpdate,
  onRemove,
}: {
  label: string;
  conditions: FilterCondition[];
  records: Record<string, unknown>[];
  measureFields: Field[];
  parameters: DashboardParameter[];
  onDropField: (field: Field) => void;
  onUpdate: (id: string, updater: (c: FilterCondition) => FilterCondition) => void;
  onRemove: (id: string) => void;
}) {
  const [dragOver, setDragOver] = useState(false);
  return (
    <div
      className={`border-t border-studio-border px-3 py-2.5 transition-colors ${dragOver ? "bg-primary/10" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        try {
          const field: Field = JSON.parse(e.dataTransfer.getData("application/json"));
          onDropField(field);
        } catch {}
      }}
    >
      <div className="flex items-center gap-1 text-[10px] font-semibold uppercase text-muted-foreground tracking-wider mb-2">
        <FilterIcon className="h-2.5 w-2.5" /> {label}
      </div>
      <div className="flex flex-col items-start gap-1.5">
        {conditions.map((c) => (
          <FilterChip
            key={c.id}
            condition={c}
            records={records}
            measureFields={measureFields}
            parameters={parameters}
            onUpdate={onUpdate}
            onRemove={onRemove}
          />
        ))}
        {conditions.length === 0 && (
          <span className="text-[10px] text-muted-foreground/40 italic">Drag a field here</span>
        )}
      </div>
    </div>
  );
}

export function FiltersShelf({
  visualConditions,
  pageConditions,
  allPagesConditions,
  selectedWidgetId,
  records,
  measureFields,
  parameters = [],
  onAdd,
  onUpdate,
  onRemove,
}: FiltersShelfProps) {
  return (
    <ScrollArea className="h-full">
      <div className="bg-studio-sidebar">
        <FilterZone
          label="This visual"
          conditions={visualConditions}
          records={records}
          measureFields={measureFields}
          parameters={parameters}
          onDropField={(field) =>
            selectedWidgetId &&
            onAdd("visual", { field: field.name, fieldType: field.type, op: defaultOpFor(field.type), values: [], widgetId: selectedWidgetId })
          }
          onUpdate={onUpdate}
          onRemove={onRemove}
        />
        <FilterZone
          label="This page"
          conditions={pageConditions}
          records={records}
          measureFields={measureFields}
          parameters={parameters}
          onDropField={(field) => onAdd("page", { field: field.name, fieldType: field.type, op: defaultOpFor(field.type), values: [] })}
          onUpdate={onUpdate}
          onRemove={onRemove}
        />
        <FilterZone
          label="All pages"
          conditions={allPagesConditions}
          records={records}
          measureFields={measureFields}
          parameters={parameters}
          onDropField={(field) => onAdd("all_pages", { field: field.name, fieldType: field.type, op: defaultOpFor(field.type), values: [] })}
          onUpdate={onUpdate}
          onRemove={onRemove}
        />
      </div>
    </ScrollArea>
  );
}
