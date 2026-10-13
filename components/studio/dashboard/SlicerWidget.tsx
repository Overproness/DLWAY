// dashboard/SlicerWidget.tsx
// A native (non-D3) filter control — Power BI's "Slicer" visual. Bind a
// dimension by dropping it on the Columns shelf for a checkbox/tile list, or
// a measure for a numeric dual-handle range slider. Selections filter every
// other widget on the page (see Dashboard.tsx's effectiveConditionsFor).
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import type { DashboardWidget } from "./types";
import { getDistinctValues } from "./filterEngine";

interface SlicerWidgetProps {
  widget: DashboardWidget;
  records?: Record<string, unknown>[];
  onSelectionChange: (values: (string | number)[]) => void;
}

export function SlicerWidget({ widget, records, onSelectionChange }: SlicerWidgetProps) {
  const [query, setQuery] = useState("");
  const field = widget.shelves.columns[0];
  const fieldId = field?.id;
  const isRange = field?.type === "measure";
  const style = widget.marks.slicerStyle ?? "list";
  const selection = widget.sliceSelection ?? [];

  const values = useMemo(() => {
    if (!fieldId || !records || isRange) return [];
    return getDistinctValues(records, fieldId, 500);
  }, [fieldId, records, isRange]);

  const range = useMemo(() => {
    if (!fieldId || !records || !isRange) return null;
    const nums = records.map((r) => Number(r[fieldId])).filter((n) => !isNaN(n));
    if (nums.length === 0) return null;
    const allIntegers = nums.every((n) => Number.isInteger(n));
    return { min: Math.min(...nums), max: Math.max(...nums), allIntegers };
  }, [fieldId, records, isRange]);

  const filteredValues = query.trim()
    ? values.filter((v) => String(v).toLowerCase().includes(query.toLowerCase()))
    : values;

  if (!field) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-2 p-4 text-center">
        <p className="text-xs font-medium">Slicer</p>
        <p className="text-[11px] text-muted-foreground/70">
          Drop a dimension (list) or measure (range) on the Columns shelf to bind this slicer.
        </p>
      </div>
    );
  }

  if (isRange) {
    if (!range) {
      return (
        <div className="h-full flex items-center justify-center text-[11px] text-muted-foreground/70 p-4 text-center">
          No numeric data loaded yet for {field.name}.
        </div>
      );
    }
    const [lo, hi] = selection.length === 2 ? (selection as number[]) : [range.min, range.max];
    const span = range.max - range.min;
    const step = range.allIntegers ? Math.max(1, Math.round(span / 100)) : span / 100 || 1;
    const fmt = (n: number) => (range.allIntegers ? Math.round(n).toLocaleString() : (Math.round(n * 100) / 100).toLocaleString());
    const clamp = (n: number) => Math.min(range.max, Math.max(range.min, n));

    return (
      <div className="h-full flex flex-col justify-center gap-3 p-4">
        <div className="text-[11px] font-medium text-center truncate" title={field.name}>
          {field.name}
        </div>

        <div className="flex items-center justify-between text-[9px] text-muted-foreground/60 px-0.5">
          <span>Min {fmt(range.min)}</span>
          <span>Max {fmt(range.max)}</span>
        </div>

        <Slider
          value={[lo, hi]}
          min={range.min}
          max={range.max}
          step={step}
          onValueChange={(v) => onSelectionChange(v)}
          className="[&_[role=slider]]:cursor-grab [&_[role=slider]]:active:cursor-grabbing"
        />

        <div className="flex items-center gap-1.5 justify-center">
          <Input
            type="number"
            className="h-6 w-20 text-[10px] text-center px-1"
            value={fmt(lo).replace(/,/g, "")}
            min={range.min}
            max={hi}
            step={step}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!isNaN(v)) onSelectionChange([clamp(Math.min(v, hi)), hi]);
            }}
          />
          <span className="text-[10px] text-muted-foreground shrink-0">to</span>
          <Input
            type="number"
            className="h-6 w-20 text-[10px] text-center px-1"
            value={fmt(hi).replace(/,/g, "")}
            min={lo}
            max={range.max}
            step={step}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!isNaN(v)) onSelectionChange([lo, clamp(Math.max(v, lo))]);
            }}
          />
        </div>

        <Button size="sm" variant="ghost" className="h-5 text-[10px] self-center" onClick={() => onSelectionChange([])}>
          Reset
        </Button>
      </div>
    );
  }

  if (style === "tile") {
    return (
      <div className="h-full flex flex-col">
        <div className="shrink-0 flex items-center gap-1.5 px-2 py-1.5 border-b border-studio-border">
          <Search className="h-3 w-3 text-muted-foreground shrink-0" />
          <Input
            className="h-6 text-[11px] border-0 shadow-none focus-visible:ring-0 px-0"
            placeholder={`Search ${field.name}…`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ScrollArea className="flex-1">
          <div className="p-1.5 flex flex-wrap gap-1.5">
            {filteredValues.map((v) => {
              const checked = selection.some((s) => String(s) === String(v));
              return (
                <button
                  key={String(v)}
                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                    checked
                      ? "bg-primary/15 border-primary/40 text-primary"
                      : "border-studio-border text-muted-foreground hover:bg-muted/50"
                  }`}
                  onClick={() =>
                    onSelectionChange(checked ? selection.filter((s) => String(s) !== String(v)) : [...selection, v])
                  }
                >
                  {String(v)}
                </button>
              );
            })}
            {filteredValues.length === 0 && (
              <div className="text-[10px] text-muted-foreground p-3 text-center w-full">
                {values.length === 0 ? "No data loaded yet." : "No matches."}
              </div>
            )}
          </div>
        </ScrollArea>
        <div className="shrink-0 flex items-center justify-between px-2 py-1 border-t border-studio-border">
          <span className="text-[10px] text-muted-foreground">
            {selection.length > 0 ? `${selection.length} selected` : "All"}
          </span>
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" className="h-5 text-[10px] px-1.5" onClick={() => onSelectionChange(values)}>
              All
            </Button>
            <Button size="sm" variant="ghost" className="h-5 text-[10px] px-1.5" onClick={() => onSelectionChange([])}>
              Clear
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <div className="shrink-0 flex items-center gap-1.5 px-2 py-1.5 border-b border-studio-border">
        <Search className="h-3 w-3 text-muted-foreground shrink-0" />
        <Input
          className="h-6 text-[11px] border-0 shadow-none focus-visible:ring-0 px-0"
          placeholder={`Search ${field.name}…`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <ScrollArea className="flex-1">
        <div className="p-1.5">
          {filteredValues.map((v) => {
            const checked = selection.some((s) => String(s) === String(v));
            return (
              <label
                key={String(v)}
                className={`flex items-center gap-2 px-1.5 py-1 text-xs rounded cursor-pointer hover:bg-muted/50 ${
                  checked ? "bg-primary/10 text-primary" : ""
                }`}
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={(c) => {
                    onSelectionChange(c ? [...selection, v] : selection.filter((s) => String(s) !== String(v)));
                  }}
                />
                <span className="truncate">{String(v)}</span>
              </label>
            );
          })}
          {filteredValues.length === 0 && (
            <div className="text-[10px] text-muted-foreground p-3 text-center">
              {values.length === 0 ? "No data loaded yet." : "No matches."}
            </div>
          )}
        </div>
      </ScrollArea>
      <div className="shrink-0 flex items-center justify-between px-2 py-1 border-t border-studio-border">
        <span className="text-[10px] text-muted-foreground">
          {selection.length > 0 ? `${selection.length} selected` : "All"}
        </span>
        <div className="flex gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-5 text-[10px] px-1.5"
            onClick={() => onSelectionChange(values)}
          >
            All
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-5 text-[10px] px-1.5"
            onClick={() => onSelectionChange([])}
          >
            Clear
          </Button>
        </div>
      </div>
    </div>
  );
}
