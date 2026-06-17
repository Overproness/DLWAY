import { useState, useMemo, useCallback, useRef } from "react";
import { Filter, SortAsc, Sparkles, Upload, Code2, BarChart2, Play, RefreshCw, Database, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Editor from "@monaco-editor/react";
import { useTheme } from "@/hooks/use-theme";
import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { ChartArea } from "./dashboard/ChartArea";
import { MarksPanel } from "./dashboard/MarksPanel";
import type { Field, ShelfState, DashboardFilters, MarksConfig } from "./dashboard/types";
import type { SharedDataset } from "@/app/studio/page";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

// ── D3 Templates ──────────────────────────────────────────────────────────────

const BAR_CHART_CODE = `// Bar Chart
// hubData is available if you loaded a dataset in the Data Hub
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const g = d3.select(svg)
  .append("g")
  .attr("transform", \`translate(\${margin.left},\${margin.top})\`);

const data = hubData.length > 0
  ? hubData.slice(0, 12).map(d => ({ label: String(Object.values(d)[0]), value: +Object.values(d)[1] || 0 }))
  : [
    { label: "Jan", value: 420 }, { label: "Feb", value: 650 },
    { label: "Mar", value: 380 }, { label: "Apr", value: 820 },
    { label: "May", value: 540 }, { label: "Jun", value: 710 },
    { label: "Jul", value: 930 }, { label: "Aug", value: 480 },
  ];

const x = d3.scaleBand().domain(data.map(d => d.label)).range([0, w]).padding(0.35);
const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value)]).nice().range([h, 0]);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();

g.append("g").attr("class", "grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
  .selectAll("line").style("stroke", "rgba(148,163,184,0.15)").style("stroke-dasharray", "3,3");
g.select(".grid .domain").remove();

const defs = d3.select(svg).append("defs");
const grad = defs.append("linearGradient").attr("id", "bar-gradient").attr("x1","0").attr("y1","0").attr("x2","0").attr("y2","1");
grad.append("stop").attr("offset","0%").attr("stop-color","#6366f1").attr("stop-opacity",0.9);
grad.append("stop").attr("offset","100%").attr("stop-color","#818cf8").attr("stop-opacity",0.5);

g.selectAll(".bar").data(data).join("rect")
  .attr("class","bar").attr("x", d => x(d.label)).attr("y", d => y(d.value))
  .attr("width", x.bandwidth()).attr("height", d => h - y(d.value))
  .attr("fill","url(#bar-gradient)").attr("rx",4);

g.selectAll(".label").data(data).join("text")
  .attr("class","label").attr("x", d => x(d.label) + x.bandwidth()/2)
  .attr("y", d => y(d.value) - 6).attr("text-anchor","middle")
  .style("font-size","10px").style("fill","#94a3b8").text(d => d.value);
`;

const LINE_CHART_CODE = `// Line Chart
// hubData is available if you loaded a dataset in the Data Hub
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const raw = hubData.length > 0
  ? hubData.map((d, i) => ({ x: i, y: +Object.values(d)[1] || 0 }))
  : Array.from({length: 12}, (_, i) => ({ x: i, y: Math.round(30 + Math.sin(i/2)*30 + Math.random()*20) }));

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);

const x = d3.scaleLinear().domain(d3.extent(raw, d => d.x)).range([0, w]);
const y = d3.scaleLinear().domain([0, d3.max(raw, d => d.y)]).nice().range([h, 0]);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();

g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.12)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

// Area fill
const area = d3.area().x(d => x(d.x)).y0(h).y1(d => y(d.y)).curve(d3.curveCatmullRom);
g.append("path").datum(raw).attr("d", area)
  .attr("fill","#6366f1").attr("fill-opacity",0.12);

// Line
const line = d3.line().x(d => x(d.x)).y(d => y(d.y)).curve(d3.curveCatmullRom);
g.append("path").datum(raw).attr("fill","none").attr("stroke","#6366f1").attr("stroke-width",2.5).attr("d", line);

// Dots
g.selectAll("circle").data(raw).join("circle")
  .attr("cx", d => x(d.x)).attr("cy", d => y(d.y)).attr("r", 4)
  .attr("fill","#6366f1").attr("stroke","#1e1b4b").attr("stroke-width",2);
`;

const PIE_CHART_CODE = `// Pie / Donut Chart
// hubData is available if you loaded a dataset in the Data Hub
const r = Math.min(width, height) / 2 - 20;
const innerR = r * 0.55; // donut hole

const dataset = hubData.length > 0
  ? hubData.slice(0, 8).map(d => ({ label: String(Object.values(d)[0]), value: Math.abs(+Object.values(d)[1]) || 1 }))
  : [
    { label: "Category A", value: 35 }, { label: "Category B", value: 28 },
    { label: "Category C", value: 20 }, { label: "Category D", value: 10 },
    { label: "Category E", value: 7 },
  ];

const colors = ["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#3b82f6"];

const g = d3.select(svg).append("g").attr("transform", \`translate(\${width/2},\${height/2})\`);

const pie = d3.pie().value(d => d.value).sort(null);
const arc = d3.arc().innerRadius(innerR).outerRadius(r);
const labelArc = d3.arc().innerRadius(r * 0.75).outerRadius(r * 0.75);

const arcs = g.selectAll(".arc").data(pie(dataset)).join("g").attr("class","arc");

arcs.append("path")
  .attr("d", arc)
  .attr("fill", (d, i) => colors[i % colors.length])
  .attr("stroke","#0f1117").attr("stroke-width",2)
  .attr("opacity",0.9);

arcs.append("text")
  .attr("transform", d => \`translate(\${labelArc.centroid(d)})\`)
  .attr("text-anchor","middle").attr("font-size","9px").attr("fill","#f1f5f9")
  .text(d => d.data.value > (d3.sum(dataset, d => d.value) * 0.05) ? d.data.label : "");

// Center label
g.append("text").attr("text-anchor","middle").attr("dy","-0.2em")
  .style("font-size","18px").style("fill","#f1f5f9").style("font-weight","bold")
  .text(dataset.length);
g.append("text").attr("text-anchor","middle").attr("dy","1.2em")
  .style("font-size","11px").style("fill","#94a3b8").text("segments");
`;

const SCATTER_CHART_CODE = `// Scatter Plot
// hubData is available if you loaded a dataset in the Data Hub
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const dataset = hubData.length > 0
  ? hubData.map(d => {
      const vals = Object.values(d);
      return { x: +vals[0] || 0, y: +vals[1] || 0, r: +vals[2] || 4 };
    })
  : Array.from({length: 60}, () => ({
      x: Math.random() * 100, y: Math.random() * 100,
      r: 2 + Math.random() * 6,
    }));

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);

const x = d3.scaleLinear().domain(d3.extent(dataset, d => d.x)).nice().range([0, w]);
const y = d3.scaleLinear().domain(d3.extent(dataset, d => d.y)).nice().range([h, 0]);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();

g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.1)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

// Color scale
const colorScale = d3.scaleSequential(d3.interpolatePlasma).domain(d3.extent(dataset, d => d.y));

g.selectAll("circle").data(dataset).join("circle")
  .attr("cx", d => x(d.x)).attr("cy", d => y(d.y))
  .attr("r", d => d.r || 5)
  .attr("fill", d => colorScale(d.y))
  .attr("opacity", 0.75)
  .attr("stroke","none");
`;

const AREA_CHART_CODE = `// Stacked Area Chart
// hubData is available if you loaded a dataset in the Data Hub
const margin = { top: 20, right: 30, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

// Generate layered time series data
const n = 10, m = 20;
const keys = hubData.length > 0
  ? Object.keys(hubData[0]).slice(1, 4)
  : ["series_a", "series_b", "series_c"];

const data = hubData.length > 0
  ? hubData.slice(0, m).map((d, i) => {
      const row = { x: i };
      keys.forEach(k => { row[k] = Math.abs(+d[k]) || 0; });
      return row;
    })
  : Array.from({length: m}, (_, i) => ({
      x: i,
      series_a: 10 + Math.random()*30 + Math.sin(i/3)*10,
      series_b: 5 + Math.random()*20 + Math.cos(i/4)*8,
      series_c: 8 + Math.random()*25 + Math.sin(i/2)*12,
    }));

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);
const colors = ["#6366f1","#8b5cf6","#06b6d4"];

const stack = d3.stack().keys(keys).order(d3.stackOrderNone).offset(d3.stackOffsetNone);
const series = stack(data);

const x = d3.scaleLinear().domain([0, data.length - 1]).range([0, w]);
const y = d3.scaleLinear().domain([0, d3.max(series, s => d3.max(s, d => d[1]))]).nice().range([h, 0]);

const area = d3.area().x((d, i) => x(i)).y0(d => y(d[0])).y1(d => y(d[1])).curve(d3.curveCatmullRom);

g.selectAll(".layer").data(series).join("path").attr("class","layer")
  .attr("d", area).attr("fill", (d, i) => colors[i % colors.length]).attr("opacity", 0.75);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
`;

const FORCE_GRAPH_CODE = `// Force-Directed Graph
// Note: hubData is available but force graphs typically use explicit node/link data
const nodeCount = 14;
const graphNodes = Array.from({length: nodeCount}, (_, i) => ({
  id: String.fromCharCode(65 + i), group: Math.floor(i / 4)
}));
const links = [
  {source:"A",target:"B"},{source:"A",target:"C"},{source:"B",target:"D"},
  {source:"C",target:"D"},{source:"D",target:"E"},{source:"E",target:"F"},
  {source:"F",target:"G"},{source:"G",target:"H"},{source:"H",target:"I"},
  {source:"I",target:"J"},{source:"J",target:"K"},{source:"K",target:"L"},
  {source:"L",target:"M"},{source:"M",target:"N"},{source:"A",target:"E"},
  {source:"B",target:"F"},{source:"C",target:"G"},{source:"D",target:"H"},
];

const colors = ["#6366f1","#8b5cf6","#06b6d4","#10b981"];

const sim = d3.forceSimulation(graphNodes)
  .force("link", d3.forceLink(links).id(d => d.id).distance(55))
  .force("charge", d3.forceManyBody().strength(-180))
  .force("center", d3.forceCenter(width / 2, height / 2))
  .force("collision", d3.forceCollide(22));

const s = d3.select(svg);
const link = s.append("g").selectAll("line").data(links).join("line")
  .attr("stroke","#334155").attr("stroke-width",1.5).attr("opacity",0.6);

const node = s.append("g").selectAll("g").data(graphNodes).join("g")
  .call(d3.drag()
    .on("start", (event, d) => { if (!event.active) sim.alphaTarget(0.3).restart(); d.fx=d.x; d.fy=d.y; })
    .on("drag",  (event, d) => { d.fx=event.x; d.fy=event.y; })
    .on("end",   (event, d) => { if (!event.active) sim.alphaTarget(0); d.fx=null; d.fy=null; })
  );

node.append("circle").attr("r",14).attr("fill", d => colors[d.group % colors.length]).attr("opacity",0.85).attr("stroke","#0f1117").attr("stroke-width",2);
node.append("text").attr("text-anchor","middle").attr("dy","0.35em").style("font-size","10px").style("fill","#f1f5f9").style("pointer-events","none").text(d => d.id);

sim.on("tick", () => {
  link.attr("x1",d=>d.source.x).attr("y1",d=>d.source.y).attr("x2",d=>d.target.x).attr("y2",d=>d.target.y);
  node.attr("transform", d => \`translate(\${d.x},\${d.y})\`);
});
`;

const D3_TEMPLATES: Record<string, { label: string; code: string }> = {
  blank:  { label: "Blank Slate",      code: "" },
  bar:    { label: "Bar Chart",        code: BAR_CHART_CODE },
  line:   { label: "Line Chart",       code: LINE_CHART_CODE },
  pie:    { label: "Pie / Donut",      code: PIE_CHART_CODE },
  scatter:{ label: "Scatter Plot",     code: SCATTER_CHART_CODE },
  area:   { label: "Area Chart",       code: AREA_CHART_CODE },
  force:  { label: "Force Graph",      code: FORCE_GRAPH_CODE },
};

const DEFAULT_MARKS: MarksConfig = {
  chartType: "bar",
  barSize: 40,
  opacity: 90,
  showLabels: false,
  showTooltip: true,
};

const DEFAULT_FILTERS: DashboardFilters = {
  segments: {},
  regions: {},
  dateRange: [0, 100],
};

// ── iframe builder ────────────────────────────────────────────────────────────
function buildIframeSrc(code: string, isDark: boolean, dataset?: SharedDataset | null): string {
  const bg = isDark ? "#0f1117" : "#ffffff";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(148,163,184,0.12)" : "rgba(100,116,139,0.12)";

  const hubDataJs = dataset
    ? `const hubData = ${JSON.stringify(dataset.records)};
const dataHeaders = ${JSON.stringify(dataset.headers)};
const dataName = ${JSON.stringify(dataset.name)};`
    : `const hubData = [];
const dataHeaders = [];
const dataName = "";`;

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
  ${hubDataJs}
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

// ── Type detection helper ─────────────────────────────────────────────────────
function detectColType(dataset: SharedDataset, header: string): string {
  const vals = dataset.records.map(r => r[header]);
  const numericCount = vals.filter(v => typeof v === "number" || (v !== "" && !isNaN(Number(v)))).length;
  if (numericCount === vals.length) return "float64";
  if (numericCount === 0) return "str";
  return "mixed";
}

// ── Schema preview panel ──────────────────────────────────────────────────────
function DataSchemaPreview({ dataset }: { dataset: SharedDataset }) {
  const [open, setOpen] = useState(true);
  // Reset open state when dataset changes
  const prevName = useRef(dataset.name);
  if (prevName.current !== dataset.name) { prevName.current = dataset.name; }

  const preview = dataset.records.slice(0, 3);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button className="w-full flex items-center justify-between px-3 py-1.5 border-b border-studio-border text-[10px] text-muted-foreground hover:bg-muted/20 transition-colors shrink-0">
          <span className="flex items-center gap-1.5">
            <Database className="h-2.5 w-2.5 text-primary" />
            <span className="font-medium text-foreground">{dataset.name}</span>
            <span className="text-muted-foreground/60">— {dataset.headers.length} cols · {dataset.records.length} rows</span>
          </span>
          {open
            ? <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
            : <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
          }
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="overflow-x-auto border-b border-studio-border shrink-0" style={{ maxHeight: 110 }}>
          <table className="w-full text-[9px] font-mono" style={{ minWidth: "max-content" }}>
            <thead>
              <tr className="bg-muted/30 sticky top-0">
                {dataset.headers.map(h => (
                  <th key={h} className="px-2 py-1 text-left text-muted-foreground whitespace-nowrap border-r border-studio-border/50 last:border-r-0">
                    {h}
                    <span className="text-primary/60 ml-1">({detectColType(dataset, h)})</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.map((row, i) => (
                <tr key={i} className="border-t border-studio-border/30">
                  {dataset.headers.map(h => (
                    <td key={h} className="px-2 py-0.5 text-muted-foreground/80 whitespace-nowrap max-w-[90px] truncate border-r border-studio-border/30 last:border-r-0">
                      {String(row[h] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

// ── Props ─────────────────────────────────────────────────────────────────────
interface DashboardViewProps {
  sharedDataset?: SharedDataset | null;
}

export function DashboardView({ sharedDataset }: DashboardViewProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  // ── Visual mode state ──────────────────────────────────────────────────────
  const [shelves, setShelves] = useState<ShelfState>({ columns: [], rows: [] });
  const [marks, setMarks] = useState<MarksConfig>(DEFAULT_MARKS);
  const [filters, setFilters] = useState<DashboardFilters>(DEFAULT_FILTERS);

  // ── Code mode state ────────────────────────────────────────────────────────
  const [dashMode, setDashMode] = useState<"visual" | "code">("visual");
  const [selectedTemplate, setSelectedTemplate] = useState("blank");
  const [d3Code, setD3Code] = useState("");
  const [iframeSrc, setIframeSrc] = useState(() => buildIframeSrc("", isDark, null));
  const [d3Error, setD3Error] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const runD3Code = useCallback(() => {
    setD3Error(null);
    try {
      const src = buildIframeSrc(d3Code, isDark, sharedDataset);
      setIframeSrc(src);
    } catch (e) {
      setD3Error(String(e));
    }
  }, [d3Code, isDark, sharedDataset]);

  const applyTemplate = useCallback((key: string) => {
    setSelectedTemplate(key);
    setD3Code(D3_TEMPLATES[key].code);
  }, []);

  const clearDashboard = useCallback(() => {
    setShelves({ columns: [], rows: [] });
    setMarks(DEFAULT_MARKS);
    setFilters(DEFAULT_FILTERS);
    setSelectedTemplate("blank");
    setD3Code("");
    setIframeSrc(buildIframeSrc("", isDark, sharedDataset));
    setD3Error(null);
  }, [isDark, sharedDataset]);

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

  // ── Derive dimensions/measures from sharedDataset when active ──────────
  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!sharedDataset) return { activeDimensions: [], activeMeasures: [] };
    const dims: Field[] = [];
    const meas: Field[] = [];
    sharedDataset.headers.forEach(h => {
      const colType = detectColType(sharedDataset, h);
      if (colType === "float64") {
        meas.push({ name: h, type: "measure", id: h });
      } else {
        dims.push({ name: h, type: "dimension", id: h });
      }
    });
    if (dims.length === 0 && meas.length === 0) {
      return { activeDimensions: [], activeMeasures: [] };
    }
    return { activeDimensions: dims, activeMeasures: meas };
  }, [sharedDataset]);

  const groupByField = shelves.columns.find(f => f.type === "dimension")?.id;
  const measureFields = [
    ...shelves.rows.filter(f => f.type === "measure").map(f => f.id),
    ...shelves.columns.filter(f => f.type === "measure").map(f => f.id),
  ];

  const chartData = useMemo(() => {
    if (!groupByField || measureFields.length === 0) return [];
    // Use sharedDataset records when available
    if (sharedDataset) {
      const grouped = new Map<string, Record<string, number>>();
      for (const row of sharedDataset.records) {
        const key = String(row[groupByField] ?? "");
        if (!grouped.has(key)) {
          const init: Record<string, number> = {};
          measureFields.forEach(m => { init[m] = 0; });
          grouped.set(key, init);
        }
        const g = grouped.get(key)!;
        measureFields.forEach(m => { g[m] += Number(row[m]) || 0; });
      }
      return Array.from(grouped.entries()).map(([name, vals]) => ({ name, ...vals }));
    }
    return [];
  }, [groupByField, measureFields.join(","), sharedDataset]);

  const hasConfig = !!groupByField && measureFields.length > 0;

  const chartTitle = hasConfig
    ? `${measureFields.map(m => m.charAt(0).toUpperCase() + m.slice(1)).join(" & ")} by ${groupByField.charAt(0).toUpperCase() + groupByField.slice(1)}`
    : "Visualization";

  const insight = useMemo(() => {
    if (!hasConfig || chartData.length === 0) return null;
    const firstMeasure = measureFields[0];
    const measureValue = (row: Record<string, unknown>) =>
      Number(row[firstMeasure]) || 0;
    const sorted = [...chartData].sort(
      (a, b) => measureValue(b) - measureValue(a)
    );
    const top = sorted[0] as Record<string, unknown> & { name: string };
    return `${top.name} leads in ${firstMeasure} with ${new Intl.NumberFormat().format(measureValue(top))}. Try adding another field to columns to reveal cross-segment patterns.`;
  }, [chartData, hasConfig]);

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Left: field list (visual mode only) */}
      {dashMode === "visual" && (
        <FieldList dimensions={activeDimensions} measures={activeMeasures} onDragStart={() => {}} />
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
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1.5"
                  onClick={clearDashboard}
                >
                  <RefreshCw className="h-3 w-3" /> Clear
                </Button>
                <Button size="sm" className="h-7 text-xs bg-primary text-primary-foreground gap-1.5">
                  <Upload className="h-3 w-3" /> Publish
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs gap-1.5"
                  onClick={clearDashboard}
                >
                  <RefreshCw className="h-3 w-3" /> Clear
                </Button>
                <Button
                  size="sm"
                  className="h-7 text-xs bg-primary text-primary-foreground gap-1.5"
                  onClick={runD3Code}
                >
                  <Play className="h-3 w-3" /> Run
                </Button>
              </>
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
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">d3.js</span>
                  {/* Template dropdown */}
                  <select
                    value={selectedTemplate}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="text-[10px] bg-studio-bg border border-studio-border rounded px-1.5 py-0.5 text-muted-foreground cursor-pointer hover:border-primary/50 transition-colors"
                  >
                    {Object.entries(D3_TEMPLATES).map(([key, { label }]) => (
                      <option key={key} value={key}>{label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  {/* Dataset badge */}
                  {sharedDataset ? (
                    <span className="flex items-center gap-1 text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded">
                      <Database className="h-2.5 w-2.5" />
                      {sharedDataset.name} · {sharedDataset.records.length} rows
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground/40">no dataset</span>
                  )}
                  <button
                    onClick={() => setD3Code(D3_TEMPLATES[selectedTemplate].code)}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                    title="Reset to template"
                  >
                    <RefreshCw className="h-2.5 w-2.5" /> Reset
                  </button>
                </div>
              </div>
              {/* Schema preview panel */}
              {sharedDataset ? (
                <>
                  <DataSchemaPreview dataset={sharedDataset} />
                  {/* Data usage guide */}
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <button className="w-full flex items-center gap-1.5 px-3 py-1.5 border-b border-studio-border text-[10px] text-muted-foreground hover:bg-muted/20 transition-colors shrink-0">
                        <Sparkles className="h-2.5 w-2.5 text-primary" />
                        <span className="font-medium">How to use your data in D3</span>
                        <ChevronDown className="h-2.5 w-2.5 ml-auto" />
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="px-3 py-2 border-b border-studio-border text-[10px] font-mono bg-muted/10 space-y-1.5 shrink-0">
                        <p className="text-muted-foreground"><span className="text-primary">hubData</span> — array of row objects: <code className="bg-muted px-1 rounded">[{`{ ${sharedDataset.headers.slice(0, 3).join(", ")}${sharedDataset.headers.length > 3 ? ", ..." : ""} }`}]</code></p>
                        <p className="text-muted-foreground"><span className="text-primary">dataHeaders</span> — column names: <code className="bg-muted px-1 rounded">["{sharedDataset.headers.slice(0, 3).join('", "')}"...]</code></p>
                        <p className="text-muted-foreground"><span className="text-primary">dataName</span> — "{sharedDataset.name}"</p>
                        <div className="border-t border-studio-border/30 pt-1.5 mt-1.5">
                          <p className="text-foreground/70 font-semibold">Examples:</p>
                          <p className="text-muted-foreground">Access column: <code className="bg-muted px-1 rounded">hubData.map(d =&gt; d.{sharedDataset.headers[0]})</code></p>
                          <p className="text-muted-foreground">Filter: <code className="bg-muted px-1 rounded">hubData.filter(d =&gt; d.{sharedDataset.headers[0]} !== "")</code></p>
                          <p className="text-muted-foreground">Aggregate: <code className="bg-muted px-1 rounded">d3.sum(hubData, d =&gt; +d.{sharedDataset.headers.find(h => detectColType(sharedDataset, h) === "float64") || sharedDataset.headers[0]})</code></p>
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                </>
              ) : (
                <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center gap-1.5 text-[10px] text-muted-foreground/40">
                  <Database className="h-2.5 w-2.5" />
                  No dataset — load a CSV/JSON in Data Hub to see schema here
                </div>
              )}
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
