// dashboard/ParametersPanel.tsx
// Tableau/Power BI-style Parameters pane: create named number-range or list
// values, adjust them with a live control, and reference them in chart
// titles via "{paramName}" (see types.ts's applyParameterTemplate).
import { useState } from "react";
import { SlidersHorizontal, Plus, X, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import type { DashboardParameter } from "./types";

interface ParametersPanelProps {
  parameters: DashboardParameter[];
  onCreate: (p: Omit<DashboardParameter, "id">) => void;
  onUpdate: (id: string, updater: (p: DashboardParameter) => DashboardParameter) => void;
  onDelete: (id: string) => void;
}

function NewParameterForm({ onCreate, onDone }: { onCreate: ParametersPanelProps["onCreate"]; onDone: () => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"number" | "list">("number");
  const [min, setMin] = useState(0);
  const [max, setMax] = useState(100);
  const [step, setStep] = useState(1);
  const [listValues, setListValues] = useState("");

  const canCreate = name.trim().length > 0;

  return (
    <div className="space-y-2 border-t border-studio-border pt-2 mt-2">
      <Input className="h-7 text-xs" placeholder="Parameter name" value={name} onChange={(e) => setName(e.target.value)} />
      <div className="flex gap-1">
        {(["number", "list"] as const).map((k) => (
          <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} className="h-6 text-[10px] flex-1 px-1" onClick={() => setKind(k)}>
            {k === "number" ? "Number range" : "List"}
          </Button>
        ))}
      </div>
      {kind === "number" ? (
        <div className="grid grid-cols-3 gap-1.5">
          <Input className="h-7 text-xs" type="number" placeholder="Min" value={min} onChange={(e) => setMin(Number(e.target.value))} />
          <Input className="h-7 text-xs" type="number" placeholder="Max" value={max} onChange={(e) => setMax(Number(e.target.value))} />
          <Input className="h-7 text-xs" type="number" placeholder="Step" value={step} onChange={(e) => setStep(Number(e.target.value))} />
        </div>
      ) : (
        <Input className="h-7 text-xs" placeholder="Comma-separated values" value={listValues} onChange={(e) => setListValues(e.target.value)} />
      )}
      <Button
        size="sm"
        className="h-7 w-full text-xs"
        disabled={!canCreate}
        onClick={() => {
          const values = listValues.split(",").map((v) => v.trim()).filter(Boolean);
          onCreate({
            name: name.trim(),
            kind,
            numberRange: kind === "number" ? { min, max, step: step || 1 } : undefined,
            listValues: kind === "list" ? values : undefined,
            currentValue: kind === "number" ? min : values[0] ?? "",
          });
          onDone();
        }}
      >
        Create
      </Button>
    </div>
  );
}

export function ParametersPanel({ parameters, onCreate, onUpdate, onDelete }: ParametersPanelProps) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5 shadow-lg bg-studio-panel">
          <SlidersHorizontal className="h-4 w-4" /> Parameters
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3 space-y-3" align="end">
        <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Parameters</div>
        <ScrollArea className="max-h-64">
          <div className="space-y-3">
            {parameters.map((p) => (
              <div key={p.id} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">{p.name}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-primary">{p.currentValue}</span>
                    <button className="text-muted-foreground hover:text-destructive transition-colors" onClick={() => onDelete(p.id)}>
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                {p.kind === "number" && p.numberRange ? (
                  <Slider
                    value={[Number(p.currentValue)]}
                    min={p.numberRange.min}
                    max={p.numberRange.max}
                    step={p.numberRange.step}
                    onValueChange={([v]) => onUpdate(p.id, (prev) => ({ ...prev, currentValue: v }))}
                  />
                ) : (
                  <select
                    className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-2"
                    value={String(p.currentValue)}
                    onChange={(e) => onUpdate(p.id, (prev) => ({ ...prev, currentValue: e.target.value }))}
                  >
                    {(p.listValues ?? []).map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
            {parameters.length === 0 && !creating && (
              <div className="text-[10px] text-muted-foreground p-2 text-center">
                No parameters yet, create one below, then use {"{name}"} in a chart title.
              </div>
            )}
          </div>
        </ScrollArea>
        {creating ? (
          <div className="relative">
            <button className="absolute -top-1 right-0 text-muted-foreground hover:text-foreground" onClick={() => setCreating(false)}>
              <X className="h-3.5 w-3.5" />
            </button>
            <NewParameterForm onCreate={onCreate} onDone={() => setCreating(false)} />
          </div>
        ) : (
          <Button size="sm" variant="outline" className="h-7 w-full text-xs gap-1" onClick={() => setCreating(true)}>
            <Plus className="h-3.5 w-3.5" /> New parameter
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
