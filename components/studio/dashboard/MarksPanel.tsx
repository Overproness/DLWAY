// dashboard/MarksPanel.tsx
import { useState } from "react";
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
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import type { ChartType, DashboardFilters, MarksConfig, SortOrder } from "./types";
import { getColorMode } from "./colorModes";
import { CATEGORICAL_PALETTES, SEQUENTIAL_PALETTES, getPreset } from "./chartGenerators/shared/palettes";

interface MarksPanelProps {
  marks: MarksConfig;
  filters: DashboardFilters;
  onMarksChange: (marks: MarksConfig) => void;
  onFiltersChange: (filters: DashboardFilters) => void;
  customPalette?: string[];
  onPaletteChange: (palette: string[] | undefined) => void;
  chartType: ChartType;
  /** Active series count (measures, or color-shelf values post-pivot) — decides single vs. full palette. */
  seriesCount: number;
}

// Chart-type families driving which "unique" controls show up — mirrors how
// Tableau/Power BI only surface a control when it actually does something.
const BAR_SIZE_TYPES = new Set([
  "column", "bar", "clustered-column", "clustered-bar",
  "stacked-column", "stacked-bar-100", "stacked-column-100",
  "waterfall", "combo", "boxplot",
]);
const AXIS_TITLE_TYPES = new Set([
  "column", "bar", "clustered-column", "clustered-bar",
  "stacked-column", "stacked-bar-100", "stacked-column-100",
  "waterfall", "line", "dual-line", "combo", "stacked-area",
  "scatter", "scatter-plot", "histogram", "boxplot",
]);
const LEGEND_TYPES = new Set([
  "clustered-column", "clustered-bar", "stacked-column",
  "stacked-bar-100", "stacked-column-100", "stacked-area",
  "dual-line", "combo", "line", "donut",
]);
const SORT_ORDER_TYPES = new Set([
  "column", "bar", "clustered-column", "clustered-bar",
  "stacked-column", "stacked-bar-100", "stacked-column-100",
  "donut", "treemap", "funnel", "packed-bubble", "bullet",
]);
const SMOOTHING_TYPES = new Set(["line", "dual-line", "combo", "stacked-area"]);
// No axis (or no meaningfully colorable axis text) — skip the axis-label-color picker.
const NO_AXIS_TYPES = new Set([
  "donut", "treemap", "packed-bubble", "card", "kpi", "gauge",
  "multi-row-card", "table", "matrix", "highlight-table", "slicer",
]);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-studio-border pt-4">
      <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
        {title}
      </label>
      {children}
    </div>
  );
}

function ColorSwatch({
  color,
  fallback,
  onChange,
}: {
  color: string | undefined;
  fallback: string;
  onChange: (color: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          className="w-7 h-7 rounded border border-studio-border shrink-0"
          style={{ backgroundColor: color || fallback }}
        />
      </PopoverTrigger>
      <PopoverContent className="w-auto p-2">
        <HexColorPicker color={color || fallback} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}

/** Title/axis text color row — a swatch + hex input + a clear button to fall back to the theme default. */
function TextColorRow({
  label,
  value,
  defaultHex,
  onChange,
}: {
  label: string;
  value: string | undefined;
  defaultHex: string;
  onChange: (v: string | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <ColorSwatch color={value} fallback={defaultHex} onChange={onChange} />
      <Input
        className="h-7 flex-1 text-[10px] font-mono"
        value={value ?? ""}
        placeholder={`Default (${defaultHex})`}
        onChange={(e) => onChange(e.target.value || undefined)}
      />
      {value && (
        <button
          className="text-muted-foreground hover:text-destructive transition-colors shrink-0"
          onClick={() => onChange(undefined)}
          title={`Reset ${label.toLowerCase()}`}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function MarksPanel({
  marks,
  filters,
  onMarksChange,
  onFiltersChange,
  customPalette,
  onPaletteChange,
  chartType,
  seriesCount,
}: MarksPanelProps) {
  const segmentEntries = Object.entries(filters.segments);
  const regionEntries = Object.entries(filters.regions);
  const [openPickerIndex, setOpenPickerIndex] = useState<number | null>(null);

  const fontSize = marks.fontSize ?? 11;
  const sortOrder: SortOrder = marks.sortOrder ?? "none";
  const colorMode = getColorMode(chartType, seriesCount);
  const paletteId = marks.paletteId ?? (colorMode === "sequential" ? "blues" : "default");
  const isCustomPalette = paletteId === "custom";
  const presetList = colorMode === "sequential" ? SEQUENTIAL_PALETTES : CATEGORICAL_PALETTES;

  return (
    // No w-* or shrink-0 here — the animated wrapper in Dashboard.tsx owns sizing
    <aside className="h-full bg-studio-sidebar border-l border-studio-border flex flex-col">
      <div className="px-3 py-2 text-[11px] font-semibold uppercase text-muted-foreground tracking-wider border-b border-studio-border shrink-0">
        Marks
      </div>
      <ScrollArea className="flex-1 p-3">
        <div className="space-y-4">
          {/* Title */}
          <div>
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Title
            </label>
            <Input
              className="h-7 text-xs"
              placeholder="Untitled chart"
              value={marks.title ?? ""}
              onChange={(e) => onMarksChange({ ...marks, title: e.target.value })}
            />
          </div>

          {/* Bar Size */}
          {BAR_SIZE_TYPES.has(chartType) && (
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

          {/* Font Size — universal */}
          <div>
            <label className="text-[10px] text-muted-foreground mb-2 block uppercase tracking-wider">
              Font Size <span className="text-primary">{fontSize}px</span>
            </label>
            <Slider
              value={[fontSize]}
              onValueChange={([v]) => onMarksChange({ ...marks, fontSize: v })}
              min={8}
              max={18}
            />
          </div>

          {/* Sort order — comparison/composition families */}
          {SORT_ORDER_TYPES.has(chartType) && (
            <Section title="Sort">
              <div className="flex gap-1">
                {(["none", "desc", "asc"] as SortOrder[]).map((opt) => (
                  <Button
                    key={opt}
                    size="sm"
                    variant={sortOrder === opt ? "default" : "outline"}
                    className="h-6 text-[10px] flex-1 px-1"
                    onClick={() => onMarksChange({ ...marks, sortOrder: opt })}
                  >
                    {opt === "none" ? "Default" : opt === "desc" ? "High→Low" : "Low→High"}
                  </Button>
                ))}
              </div>
            </Section>
          )}

          {/* Smoothing — line family */}
          {SMOOTHING_TYPES.has(chartType) && (
            <Section title={`Smoothing — ${((marks.smoothing ?? 0.5) * 100).toFixed(0)}%`}>
              <Slider
                value={[Math.round((marks.smoothing ?? 0.5) * 100)]}
                onValueChange={([v]) => onMarksChange({ ...marks, smoothing: v / 100 })}
                min={0}
                max={100}
              />
            </Section>
          )}

          {/* Bins — histogram */}
          {chartType === "histogram" && (
            <Section title={`Bins — ${marks.bins ?? 12}`}>
              <Slider
                value={[marks.bins ?? 12]}
                onValueChange={([v]) => onMarksChange({ ...marks, bins: v })}
                min={4}
                max={40}
              />
            </Section>
          )}

          {/* Center total — donut */}
          {chartType === "donut" && (
            <Section title="Center">
              <div className="flex items-center">
                <Checkbox
                  checked={marks.showCenterTotal ?? true}
                  onCheckedChange={(c) => onMarksChange({ ...marks, showCenterTotal: !!c })}
                />
                <span className="text-xs ml-2">Show total</span>
              </div>
            </Section>
          )}

          {/* Axis titles */}
          {AXIS_TITLE_TYPES.has(chartType) && (
            <Section title="Axis Titles">
              <div className="space-y-2">
                <Input
                  className="h-7 text-xs"
                  placeholder="X axis title"
                  value={marks.xAxisTitle ?? ""}
                  onChange={(e) => onMarksChange({ ...marks, xAxisTitle: e.target.value })}
                />
                <Input
                  className="h-7 text-xs"
                  placeholder="Y axis title"
                  value={marks.yAxisTitle ?? ""}
                  onChange={(e) => onMarksChange({ ...marks, yAxisTitle: e.target.value })}
                />
              </div>
            </Section>
          )}

          {/* Legend visibility */}
          {LEGEND_TYPES.has(chartType) && (
            <Section title="Legend">
              <div className="flex items-center">
                <Checkbox
                  checked={marks.showLegend ?? true}
                  onCheckedChange={(c) => onMarksChange({ ...marks, showLegend: !!c })}
                />
                <span className="text-xs ml-2">Show legend</span>
              </div>
            </Section>
          )}

          {/* Color — single swatch, full palette, or sequential scale depending on what this chart actually needs */}
          {colorMode === "single" && (
            <Section title="Color">
              <div className="flex items-center gap-2">
                <ColorSwatch
                  color={customPalette?.[0]}
                  fallback="#6366f1"
                  onChange={(c) => onPaletteChange([c])}
                />
                <Input
                  className="h-7 flex-1 text-[10px] font-mono"
                  value={customPalette?.[0] ?? ""}
                  placeholder="#6366f1"
                  onChange={(e) => onPaletteChange([e.target.value])}
                />
              </div>
            </Section>
          )}

          {colorMode === "categorical" && (
            <Section title="Color Palette">
              <select
                className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-2 mb-2"
                value={paletteId}
                onChange={(e) => onMarksChange({ ...marks, paletteId: e.target.value })}
              >
                {presetList.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
                <option value="custom">Custom…</option>
              </select>

              {isCustomPalette ? (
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
                  {customPalette && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-[10px] mt-1 h-6 self-start"
                      onClick={() => onPaletteChange(undefined)}
                    >
                      Clear custom colors
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex gap-1 flex-wrap">
                  {getPreset(paletteId)?.colors.map((c, i) => (
                    <div key={i} className="w-5 h-5 rounded border border-studio-border/50" style={{ backgroundColor: c }} />
                  ))}
                </div>
              )}
            </Section>
          )}

          {colorMode === "sequential" && (
            <Section title="Color Scale">
              <select
                className="h-7 w-full text-xs rounded border border-studio-border bg-studio-bg px-2 mb-2"
                value={paletteId}
                onChange={(e) => onMarksChange({ ...marks, paletteId: e.target.value })}
              >
                {presetList.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
              <div
                className="h-4 rounded"
                style={{
                  background: `linear-gradient(to right, ${(getPreset(paletteId)?.colors ?? []).join(", ")})`,
                }}
              />
              <div className="flex justify-between text-[9px] text-muted-foreground/60 mt-1">
                <span>Low</span>
                <span>High</span>
              </div>
            </Section>
          )}

          {/* Text colors — universal title color, axis label color where relevant */}
          <Section title="Title Color">
            <TextColorRow
              label="Title color"
              value={marks.titleColor || undefined}
              defaultHex="#f1f5f9"
              onChange={(v) => onMarksChange({ ...marks, titleColor: v ?? "" })}
            />
          </Section>

          {!NO_AXIS_TYPES.has(chartType) && (
            <Section title="Axis Label Color">
              <TextColorRow
                label="Axis label color"
                value={marks.axisLabelColor || undefined}
                defaultHex="#94a3b8"
                onChange={(v) => onMarksChange({ ...marks, axisLabelColor: v ?? "" })}
              />
            </Section>
          )}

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
