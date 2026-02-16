import { useState, useMemo, useCallback } from "react";
import { Filter, SortAsc, Sparkles, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { ChartArea } from "./dashboard/ChartArea";
import { MarksPanel } from "./dashboard/MarksPanel";
import { dimensions, measures, rawData, aggregateData, filterData } from "./dashboard/mockData";
import type { Field, ShelfState, DashboardFilters, MarksConfig } from "./dashboard/types";

export function DashboardView() {
  const [shelves, setShelves] = useState<ShelfState>({ columns: [], rows: [] });
  const [marks, setMarks] = useState<MarksConfig>({
    chartType: "bar", barSize: 40, opacity: 90, showLabels: false, showTooltip: true,
  });
  const [filters, setFilters] = useState<DashboardFilters>({
    segments: { Consumer: true, Corporate: true, "Home Office": true },
    regions: { East: true, West: true, Central: true, South: true },
    dateRange: [0, 100],
  });

  const handleShelfDrop = useCallback((shelf: "columns" | "rows", field: Field) => {
    setShelves(prev => {
      if (prev[shelf].some(f => f.id === field.id)) return prev;
      return { ...prev, [shelf]: [...prev[shelf], field] };
    });
  }, []);

  const handleShelfRemove = useCallback((shelf: "columns" | "rows", fieldId: string) => {
    setShelves(prev => ({ ...prev, [shelf]: prev[shelf].filter(f => f.id !== fieldId) }));
  }, []);

  const groupByField = shelves.columns.find(f => f.type === "dimension")?.id;
  const measureFields = [
    ...shelves.rows.filter(f => f.type === "measure").map(f => f.id),
    ...shelves.columns.filter(f => f.type === "measure").map(f => f.id),
  ];

  const chartData = useMemo(() => {
    if (!groupByField || measureFields.length === 0) return [];
    const filtered = filterData(rawData, filters);
    return aggregateData(filtered, groupByField, measureFields);
  }, [groupByField, measureFields.join(","), filters]);

  const hasConfig = !!groupByField && measureFields.length > 0;

  const chartTitle = hasConfig
    ? `${measureFields.map(m => m.charAt(0).toUpperCase() + m.slice(1)).join(" & ")} by ${groupByField.charAt(0).toUpperCase() + groupByField.slice(1)}`
    : "Visualization";

  const insight = useMemo(() => {
    if (!hasConfig || chartData.length === 0) return null;
    const firstMeasure = measureFields[0];
    const sorted = [...chartData].sort((a, b) => (b[firstMeasure] as number) - (a[firstMeasure] as number));
    const top = sorted[0];
    return `${top.name} leads in ${firstMeasure} with ${new Intl.NumberFormat().format(top[firstMeasure] as number)}. Try adding Segment to columns to reveal cross-segment patterns.`;
  }, [chartData, hasConfig]);

  return (
    <div className="flex-1 flex overflow-hidden">
      <FieldList dimensions={dimensions} measures={measures} onDragStart={() => {}} />

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Shelves */}
        <div className="border-b border-studio-border bg-studio-panel">
          <div className="border-b border-studio-border">
            <Shelf label="Columns" fields={shelves.columns} onDrop={(f) => handleShelfDrop("columns", f)} onRemove={(id) => handleShelfRemove("columns", id)} />
          </div>
          <Shelf label="Rows" fields={shelves.rows} onDrop={(f) => handleShelfDrop("rows", f)} onRemove={(id) => handleShelfRemove("rows", id)} />
        </div>

        {/* Chart Title */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-studio-border bg-studio-panel">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">{chartTitle}</h3>
            <Filter className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
            <SortAsc className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
          </div>
          <Button size="sm" className="h-7 text-xs bg-primary text-primary-foreground gap-1.5">
            <Upload className="h-3 w-3" /> Publish
          </Button>
        </div>

        {/* Chart */}
        <div className="flex-1 p-6 bg-studio-bg min-h-0">
          <div className="h-full bg-studio-panel rounded-lg border border-studio-border p-4">
            <ChartArea
              data={chartData}
              measureKeys={measureFields}
              chartType={marks.chartType}
              barSize={marks.barSize}
              opacity={marks.opacity}
              showLabels={marks.showLabels}
              showTooltip={marks.showTooltip}
              hasConfig={hasConfig}
            />
          </div>
        </div>

        {/* AI Insight */}
        {insight && (
          <div className="border-t border-studio-border bg-studio-panel px-4 py-3">
            <Card className="p-3 border-primary/20 bg-primary/5">
              <div className="flex items-start gap-2">
                <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-medium">AI Insight</div>
                  <div className="text-[11px] text-muted-foreground">{insight}</div>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>

      <MarksPanel marks={marks} filters={filters} onMarksChange={setMarks} onFiltersChange={setFilters} />
    </div>
  );
}
