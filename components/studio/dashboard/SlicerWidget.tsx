// dashboard/SlicerWidget.tsx
// A native (non-D3) filter control — Power BI's "Slicer" visual. Bind a
// dimension by dropping it on the Columns shelf; checking values here filters
// every other widget on the page (see Dashboard.tsx's effectiveConditionsFor).
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { DashboardWidget } from "./types";
import { getDistinctValues } from "./filterEngine";

interface SlicerWidgetProps {
  widget: DashboardWidget;
  records?: Record<string, unknown>[];
  onSelectionChange: (values: (string | number)[]) => void;
}

export function SlicerWidget({ widget, records, onSelectionChange }: SlicerWidgetProps) {
  const [query, setQuery] = useState("");
  const field = widget.shelves.columns[0]?.name;
  const selection = widget.sliceSelection ?? [];

  const values = useMemo(() => {
    if (!field || !records) return [];
    return getDistinctValues(records, field, 500);
  }, [field, records]);

  const filteredValues = query.trim()
    ? values.filter((v) => String(v).toLowerCase().includes(query.toLowerCase()))
    : values;

  if (!field) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-2 p-4 text-center">
        <p className="text-xs font-medium">Slicer</p>
        <p className="text-[11px] text-muted-foreground/70">
          Drop a dimension on the Columns shelf to bind this slicer to a field.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <div className="shrink-0 flex items-center gap-1.5 px-2 py-1.5 border-b border-studio-border">
        <Search className="h-3 w-3 text-muted-foreground shrink-0" />
        <Input
          className="h-6 text-[11px] border-0 shadow-none focus-visible:ring-0 px-0"
          placeholder={`Search ${field}…`}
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
