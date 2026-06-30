"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "../../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../ui/command";
import { Badge } from "../../ui/badge";
import { getAllTransforms } from "../../../lib/ml/preprocessing/registry";
import { usePrepFlowStore } from "../../../lib/ml/preprocessing/prepFlowStore";
import type { TransformCategory } from "../../../lib/ml/preprocessing/types";
import { autoPopulateColumnParams, countApplicableColumns } from "../../../lib/ml/preprocessing/autoPopulate";
// Import transforms to ensure they are registered
import "../../../lib/ml/preprocessing/transforms/index";

const CATEGORY_ORDER: TransformCategory[] = [
  "structural", "cleaning", "encoding", "scaling", "text",
  "datetime", "timeseries", "imbalance", "validation", "mlprep",
  "featureEngineering", "imaging", "audio", "specialized",
];

function defaultParams(t: ReturnType<typeof getAllTransforms>[number]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(t.paramsSchema.properties)) {
    if (schema.default !== undefined) out[key] = schema.default;
  }
  return out;
}

export function AddStepMenu() {
  const [open, setOpen] = useState(false);
  const addStep = usePrepFlowStore(s => s.addStep);
  const inputSchema = usePrepFlowStore(s => s.inputSchema);
  const transforms = getAllTransforms();

  const byCategory = CATEGORY_ORDER.reduce<Record<string, typeof transforms>>((acc, cat) => {
    const group = transforms.filter(t => t.category === cat);
    if (group.length) acc[cat] = group;
    return acc;
  }, {});

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5">
          <Plus className="w-4 h-4" />
          Add Step
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[360px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search transforms…" className="text-xs" />
          <CommandList className="max-h-[400px]">
            <CommandEmpty>No transforms found.</CommandEmpty>
            {Object.entries(byCategory).map(([cat, items]) => (
              <CommandGroup key={cat} heading={cat}>
                {items.map(t => {
                  const columnFieldCount = Object.values(t.paramsSchema.properties)
                    .filter(field => field.type === "columns" || (field.type === "multiselect" && !field.enum)).length;
                  const applicableCount = inputSchema ? countApplicableColumns(t, inputSchema) : null;
                  const disabled = Boolean(inputSchema && columnFieldCount > 0 && applicableCount === 0);
                  return (
                    <CommandItem
                      key={t.id}
                      value={`${t.name} ${t.id} ${t.category}`}
                      disabled={disabled}
                      onSelect={() => {
                        const baseStep = {
                        id: crypto.randomUUID(),
                        transformId: t.id,
                        params: defaultParams(t),
                        enabled: true,
                        };
                        addStep(autoPopulateColumnParams(baseStep, t, inputSchema));
                        setOpen(false);
                      }}
                      className="flex items-center gap-2 text-xs"
                    >
                      <span className="flex-1">{t.name}</span>
                      {applicableCount !== null && columnFieldCount > 0 && (
                        <span className={`text-xs ${applicableCount === 0 ? "text-muted-foreground/50" : "text-muted-foreground"}`}>
                          {applicableCount} cols
                        </span>
                      )}
                      {t.workerRequired && (
                        <Badge variant="secondary" className="text-xs py-0">GPU</Badge>
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
