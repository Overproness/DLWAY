// dashboard/MarksPanel.tsx
import { useState, useRef, useEffect } from "react";
import { HexColorPicker } from "react-colorful";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectGroup,
  SelectLabel,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  getAllChartTypes,
  CHART_CATEGORIES,
  type ChartTypeMeta,
} from "@/components/studio/chart-registry";
import type { ChartType, DashboardFilters, MarksConfig } from "./types";

interface MarksPanelProps {
  marks: MarksConfig;
  filters: DashboardFilters;
  onMarksChange: (marks: MarksConfig) => void;
  onFiltersChange: (filters: DashboardFilters) => void;
  customPalette?: string[];
  onPaletteChange: (palette: string[] | undefined) => void;
  chartType: ChartType;
}

export function MarksPanel({
  marks,
  filters,
  onMarksChange,
  onFiltersChange,
  customPalette,
  onPaletteChange,
  chartType,
}: MarksPanelProps) {
  const segmentEntries = Object.entries(filters.segments);
  const regionEntries = Object.entries(filters.regions);
  const allTypes: ChartTypeMeta[] = getAllChartTypes();
  const [openPickerIndex, setOpenPickerIndex] = useState<number | null>(null);

  return (
    <aside className="w-56 bg-studio-sidebar border-l border-studio-border flex flex-col shrink-0">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border">
        Marks
      </div>
      <ScrollArea className="flex-1 p-3">
        <div className="space-y-4">
          {/* Chart Type */}
          <div>
            <label className="text-[10px] text-muted-foreground mb-1.5 block uppercase tracking-wider">
              Type
            </label>
            <Select
              value={chartType}
              onValueChange={(v) => onMarksChange({ ...marks })}
            >
              <SelectTrigger className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CHART_CATEGORIES.map((cat) => {
                  const charts = allTypes.filter(
                    (c: ChartTypeMeta) => c.category === cat,
                  );
                  if (charts.length === 0) return null;
                  return (
                    <SelectGroup key={cat}>
                      <SelectLabel className="text-[9px] uppercase tracking-wider text-muted-foreground/60">
                        {cat}
                      </SelectLabel>
                      {charts.map((ct: ChartTypeMeta) => (
                        <SelectItem
                          key={ct.key}
                          value={ct.key}
                          className="text-xs"
                        >
                          {ct.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          {/* Bar Size – only relevant for some types */}
          {(chartType === "column" ||
            chartType === "clustered-column" ||
            chartType === "stacked-column") && (
            <div>
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
                Bar Size <span className="text-primary">{marks.barSize}</span>
              </label>
              <Slider
                value={[marks.barSize]}
                onValueChange={([v]) => onMarksChange({ ...marks, barSize: v })}
                min={10}
                max={80}
              />
            </div>
          )}

          {/* Opacity */}
          <div>
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Opacity <span className="text-primary">{marks.opacity}%</span>
            </label>
            <Slider
              value={[marks.opacity]}
              onValueChange={([v]) => onMarksChange({ ...marks, opacity: v })}
              min={10}
              max={100}
            />
          </div>

          {/* Custom Palette */}
          <div className="border-t border-studio-border pt-4">
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Palette
            </label>
            <div className="flex flex-col gap-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Popover
                    open={openPickerIndex === i}
                    onOpenChange={(open) => setOpenPickerIndex(open ? i : null)}
                  >
                    <PopoverTrigger asChild>
                      <button
                        className="w-7 h-7 rounded border border-studio-border"
                        style={{
                          backgroundColor: customPalette?.[i] ?? "#6366f1",
                        }}
                      />
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-2">
                      <HexColorPicker
                        color={customPalette?.[i] ?? "#6366f1"}
                        onChange={(newColor) => {
                          const newPalette = [...(customPalette ?? [])];
                          newPalette[i] = newColor;
                          onPaletteChange(newPalette);
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                  <Input
                    className="h-6 w-20 text-[10px] font-mono"
                    value={customPalette?.[i] ?? "#6366f1"}
                    onChange={(e) => {
                      const newPalette = [...(customPalette ?? [])];
                      newPalette[i] = e.target.value;
                      onPaletteChange(newPalette);
                    }}
                    placeholder="#000000"
                  />
                </div>
              ))}
            </div>
            {customPalette && (
              <Button
                size="sm"
                variant="ghost"
                className="text-[10px] mt-1 h-6"
                onClick={() => onPaletteChange(undefined)}
              >
                Reset default
              </Button>
            )}
          </div>
          {/* Labels */}
          <div className="border-t border-studio-border pt-4">
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Label
            </label>
            <div className="flex items-center">
              <Checkbox
                checked={marks.showLabels}
                onCheckedChange={(c) =>
                  onMarksChange({ ...marks, showLabels: !!c })
                }
              />
              <span className="text-xs ml-2">Show values</span>
            </div>
          </div>

          {/* Tooltip */}
          <div className="border-t border-studio-border pt-4">
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Tooltip
            </label>
            <div className="flex items-center">
              <Checkbox
                checked={marks.showTooltip}
                onCheckedChange={(c) =>
                  onMarksChange({ ...marks, showTooltip: !!c })
                }
              />
              <span className="text-xs ml-2">Enabled</span>
            </div>
          </div>

          {/* Filters */}
          {segmentEntries.length > 0 && (
            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
                Segment Filter
              </label>
              <div className="space-y-1">
                {segmentEntries.map(([key, checked]) => (
                  <div key={key} className="flex items-center gap-2">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(c) =>
                        onFiltersChange({
                          ...filters,
                          segments: { ...filters.segments, [key]: !!c },
                        })
                      }
                    />
                    <span className="text-xs">{key}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {regionEntries.length > 0 && (
            <div className="border-t border-studio-border pt-4">
              <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
                Region Filter
              </label>
              <div className="space-y-1">
                {regionEntries.map(([key, checked]) => (
                  <div key={key} className="flex items-center gap-2">
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(c) =>
                        onFiltersChange({
                          ...filters,
                          regions: { ...filters.regions, [key]: !!c },
                        })
                      }
                    />
                    <span className="text-xs">{key}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>
    </aside>
  );
}
