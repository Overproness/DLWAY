import { useState, useMemo, useCallback, useRef } from "react";
import { Filter, SortAsc, Sparkles, Upload, Code2, BarChart2, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Editor from "@monaco-editor/react";
import { useTheme } from "@/hooks/use-theme";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { ChartArea } from "./dashboard/ChartArea";
import { MarksPanel } from "./dashboard/MarksPanel";
import { dimensions, measures, rawData, aggregateData, filterData } from "./dashboard/mockData";
import type { Field, ShelfState, DashboardFilters, MarksConfig } from "./dashboard/types";

const DEFAULT_D3_CODE = `// D3.js Visualization
// Available globals: d3, svg, width, height
// Edit and press Run ▶ to render

const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const g = d3.select(svg)
  .append("g")
  .attr("transform", \`translate(\${margin.left},\${margin.top})\`);

const data = [
  { label: "Jan", value: 420 },
  { label: "Feb", value: 650 },
  { label: "Mar", value: 380 },
  { label: "Apr", value: 820 },
  { label: "May", value: 540 },
  { label: "Jun", value: 710 },
  { label: "Jul", value: 930 },
  { label: "Aug", value: 480 },
];

const x = d3.scaleBand().domain(data.map(d => d.label)).range([0, w]).padding(0.35);
const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value)]).nice().range([h, 0]);

// Axes
g.append("g")
  .attr("transform", \`translate(0,\${h})\`)
  .call(d3.axisBottom(x))
  .select(".domain").remove();

g.append("g")
  .call(d3.axisLeft(y).ticks(5).tickFormat(d => \`\${d}\`))
  .select(".domain").remove();

// Gridlines
g.append("g")
  .attr("class", "grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
  .selectAll("line")
  .style("stroke", "rgba(148,163,184,0.15)")
  .style("stroke-dasharray", "3,3");

g.select(".grid .domain").remove();

// Bars with gradient fill
const defs = d3.select(svg).append("defs");
const grad = defs.append("linearGradient")
  .attr("id", "bar-gradient")
  .attr("x1", "0").attr("y1", "0")
  .attr("x2", "0").attr("y2", "1");
grad.append("stop").attr("offset", "0%").attr("stop-color", "#6366f1").attr("stop-opacity", 0.9);
grad.append("stop").attr("offset", "100%").attr("stop-color", "#818cf8").attr("stop-opacity", 0.5);

g.selectAll(".bar")
  .data(data)
  .join("rect")
  .attr("class", "bar")
  .attr("x", d => x(d.label))
  .attr("y", d => y(d.value))
  .attr("width", x.bandwidth())
  .attr("height", d => h - y(d.value))
  .attr("fill", "url(#bar-gradient)")
  .attr("rx", 4);

// Value labels
g.selectAll(".label")
  .data(data)
  .join("text")
  .attr("class", "label")
  .attr("x", d => x(d.label) + x.bandwidth() / 2)
  .attr("y", d => y(d.value) - 6)
  .attr("text-anchor", "middle")
  .style("font-size", "10px")
  .style("fill", "#94a3b8")
  .text(d => d.value);
`;

function buildIframeSrc(code: string, isDark: boolean): string {
  const bg = isDark ? "#0f1117" : "#ffffff";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(148,163,184,0.12)" : "rgba(100,116,139,0.12)";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: 100%; height: 100%; background: ${bg}; overflow: hidden; }
  svg { display: block; }
  text, .tick text { font-family: ui-sans-serif, system-ui, sans-serif; font-size: 11px; fill: ${textColor}; }
  .domain { stroke: ${gridColor}; }
  .tick line { stroke: ${gridColor}; }
</style>
</head>
<body>
<svg id="chart" style="width:100%;height:100%"></svg>
<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>
<script>
(function() {
  const svg = document.getElementById('chart');
  const width = window.innerWidth;
  const height = window.innerHeight;
  try {
    ${code}
  } catch(e) {
    d3.select('body').append('div')
      .style('color','#f87171').style('padding','16px')
      .style('font-family','monospace').style('font-size','12px')
      .style('white-space','pre-wrap')
      .text('Error: ' + e.message + (e.stack ? '\\n' + e.stack : ''));
  }
})();
</script>
</body>
</html>`;
}

export function DashboardView() {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  // ── Visual mode state ──────────────────────────────────────────────────────
  const [shelves, setShelves] = useState<ShelfState>({ columns: [], rows: [] });
  const [marks, setMarks] = useState<MarksConfig>({
    chartType: "bar", barSize: 40, opacity: 90, showLabels: false, showTooltip: true,
  });
  const [filters, setFilters] = useState<DashboardFilters>({
    segments: { Consumer: true, Corporate: true, "Home Office": true },
    regions: { East: true, West: true, Central: true, South: true },
    dateRange: [0, 100],
  });

  // ── Code mode state ────────────────────────────────────────────────────────
  const [dashMode, setDashMode] = useState<"visual" | "code">("visual");
  const [d3Code, setD3Code] = useState(DEFAULT_D3_CODE);
  const [iframeSrc, setIframeSrc] = useState(() => buildIframeSrc(DEFAULT_D3_CODE, isDark));
  const [d3Error, setD3Error] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const runD3Code = useCallback(() => {
    setD3Error(null);
    try {
      const src = buildIframeSrc(d3Code, isDark);
      setIframeSrc(src);
    } catch (e) {
      setD3Error(String(e));
    }
  }, [d3Code, isDark]);

  // ── Visual mode logic ──────────────────────────────────────────────────────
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
      {/* Left: field list (visual mode only) */}
      {dashMode === "visual" && (
        <FieldList dimensions={dimensions} measures={measures} onDragStart={() => {}} />
      )}

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Shelves (visual mode only) */}
        {dashMode === "visual" && (
          <div className="border-b border-studio-border bg-studio-panel">
            <div className="border-b border-studio-border">
              <Shelf label="Columns" fields={shelves.columns} onDrop={(f) => handleShelfDrop("columns", f)} onRemove={(id) => handleShelfRemove("columns", id)} />
            </div>
            <Shelf label="Rows" fields={shelves.rows} onDrop={(f) => handleShelfDrop("rows", f)} onRemove={(id) => handleShelfRemove("rows", id)} />
          </div>
        )}

        {/* Title / Mode toggle bar */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-studio-border bg-studio-panel shrink-0">
          <div className="flex items-center gap-2">
            {dashMode === "visual" ? (
              <>
                <h3 className="text-sm font-semibold">{chartTitle}</h3>
                <Filter className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
                <SortAsc className="h-3.5 w-3.5 text-muted-foreground cursor-pointer" />
              </>
            ) : (
              <h3 className="text-sm font-semibold">D3.js Code Editor</h3>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Mode toggle */}
            <div className="flex items-center rounded-md border border-studio-border overflow-hidden">
              <button
                onClick={() => setDashMode("visual")}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs transition-colors ${
                  dashMode === "visual"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                }`}
              >
                <BarChart2 className="h-3 w-3" /> Visual
              </button>
              <button
                onClick={() => setDashMode("code")}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs transition-colors ${
                  dashMode === "code"
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                }`}
              >
                <Code2 className="h-3 w-3" /> Code
              </button>
            </div>

            {dashMode === "visual" ? (
              <Button size="sm" className="h-7 text-xs bg-primary text-primary-foreground gap-1.5">
                <Upload className="h-3 w-3" /> Publish
              </Button>
            ) : (
              <Button
                size="sm"
                className="h-7 text-xs bg-primary text-primary-foreground gap-1.5"
                onClick={runD3Code}
              >
                <Play className="h-3 w-3" /> Run
              </Button>
            )}
          </div>
        </div>

        {/* Main content area */}
        {dashMode === "visual" ? (
          <>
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
          </>
        ) : (
          /* D3 Code Mode: Monaco left, iframe preview right */
          <div className="flex-1 flex overflow-hidden min-h-0">
            {/* Monaco editor */}
            <div className="w-1/2 flex flex-col border-r border-studio-border overflow-hidden">
              <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">d3.js</span>
                <button
                  onClick={() => setD3Code(DEFAULT_D3_CODE)}
                  className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                  title="Reset to example"
                >
                  <RefreshCw className="h-2.5 w-2.5" /> Reset
                </button>
              </div>
              <div className="flex-1 overflow-hidden">
                <Editor
                  height="100%"
                  language="javascript"
                  value={d3Code}
                  theme={isDark ? "vs-dark" : "light"}
                  onChange={(v) => setD3Code(v ?? "")}
                  options={{
                    fontSize: 12,
                    minimap: { enabled: false },
                    lineNumbers: "on",
                    scrollBeyondLastLine: false,
                    wordWrap: "on",
                    tabSize: 2,
                    padding: { top: 8 },
                  }}
                />
              </div>
            </div>

            {/* Preview iframe */}
            <div className="w-1/2 flex flex-col overflow-hidden">
              <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Preview</span>
                <span className="text-[10px] text-muted-foreground/60">Press Run ▶ to update</span>
              </div>
              <div className="flex-1 overflow-hidden bg-studio-bg">
                {d3Error ? (
                  <div className="p-4 text-xs text-destructive font-mono whitespace-pre-wrap">{d3Error}</div>
                ) : (
                  <iframe
                    ref={iframeRef}
                    srcDoc={iframeSrc}
                    className="w-full h-full border-0"
                    sandbox="allow-scripts"
                    title="D3 Visualization Preview"
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right: marks panel (visual mode only) */}
      {dashMode === "visual" && (
        <MarksPanel marks={marks} filters={filters} onMarksChange={setMarks} onFiltersChange={setFilters} />
      )}
    </div>
  );
}
