// Dashboard.tsx  —  DashboardView component
// All D3 template code lives in ./d3-templates/
// All chart-type metadata lives in ./chart-registry/

import { useState, useMemo, useCallback, useRef } from "react";
import {
  Filter,
  SortAsc,
  Sparkles,
  Upload,
  Code2,
  BarChart2,
  Play,
  RefreshCw,
  Database,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import Editor from "@monaco-editor/react";
import { useTheme } from "@/hooks/use-theme";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

import { FieldList } from "./dashboard/FieldList";
import { Shelf } from "./dashboard/Shelf";
import { ChartArea } from "./dashboard/ChartArea";
import { MarksPanel } from "./dashboard/MarksPanel";
import type {
  Field,
  ShelfState,
  DashboardFilters,
  MarksConfig,
} from "./dashboard/types";
import type { SharedDataset } from "@/app/studio/page";

import { D3_TEMPLATES, TEMPLATE_GROUPS } from "./d3-templates/index";

// ── iframe builder ─────────────────────────────────────────────────────────────

function buildIframeSrc(
  code: string,
  isDark: boolean,
  dataset?: SharedDataset | null,
): string {
  const bg = isDark ? "#0f1117" : "#ffffff";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark
    ? "rgba(148,163,184,0.12)"
    : "rgba(100,116,139,0.12)";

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

// ── Column type detection ──────────────────────────────────────────────────────

function detectColType(
  dataset: SharedDataset,
  header: string,
): "float64" | "str" | "mixed" {
  const vals = dataset.records.map((r) => r[header]);
  const numericCount = vals.filter(
    (v) => typeof v === "number" || (v !== "" && !isNaN(Number(v))),
  ).length;
  if (numericCount === vals.length) return "float64";
  if (numericCount === 0) return "str";
  return "mixed";
}

// ── Schema preview ─────────────────────────────────────────────────────────────

function DataSchemaPreview({ dataset }: { dataset: SharedDataset }) {
  const [open, setOpen] = useState(true);
  const preview = dataset.records.slice(0, 3);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button className="w-full flex items-center justify-between px-3 py-1.5 border-b border-studio-border text-[10px] text-muted-foreground hover:bg-muted/20 transition-colors shrink-0">
          <span className="flex items-center gap-1.5">
            <Database className="h-2.5 w-2.5 text-primary" />
            <span className="font-medium text-foreground">{dataset.name}</span>
            <span className="text-muted-foreground/60">
              — {dataset.headers.length} cols · {dataset.records.length} rows
            </span>
          </span>
          {open ? (
            <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 text-muted-foreground shrink-0" />
          )}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div
          className="overflow-x-auto border-b border-studio-border shrink-0"
          style={{ maxHeight: 110 }}
        >
          <table
            className="w-full text-[9px] font-mono"
            style={{ minWidth: "max-content" }}
          >
            <thead>
              <tr className="bg-muted/30 sticky top-0">
                {dataset.headers.map((h) => (
                  <th
                    key={h}
                    className="px-2 py-1 text-left text-muted-foreground whitespace-nowrap border-r border-studio-border/50 last:border-r-0"
                  >
                    {h}
                    <span className="text-primary/60 ml-1">
                      ({detectColType(dataset, h)})
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.map((row, i) => (
                <tr key={i} className="border-t border-studio-border/30">
                  {dataset.headers.map((h) => (
                    <td
                      key={h}
                      className="px-2 py-0.5 text-muted-foreground/80 whitespace-nowrap max-w-[90px] truncate border-r border-studio-border/30 last:border-r-0"
                    >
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

// ── Grouped template picker (replaces the flat <select>) ────────────────────

interface TemplatePickerProps {
  value: string;
  onChange: (key: string) => void;
}

function TemplatePicker({ value, onChange }: TemplatePickerProps) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="text-[10px] bg-studio-bg border border-studio-border rounded px-1.5 py-0.5 text-muted-foreground cursor-pointer hover:border-primary/50 transition-colors"
    >
      {TEMPLATE_GROUPS.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.keys.map((key) => (
            <option key={key} value={key}>
              {D3_TEMPLATES[key]?.label ?? key}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

// ── Default state ──────────────────────────────────────────────────────────────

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

// ── Props ──────────────────────────────────────────────────────────────────────

interface DashboardViewProps {
  sharedDataset?: SharedDataset | null;
}

// ── Component ──────────────────────────────────────────────────────────────────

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
  const [iframeSrc, setIframeSrc] = useState(() =>
    buildIframeSrc("", isDark, null),
  );
  const [d3Error, setD3Error] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // ── Code mode actions ──────────────────────────────────────────────────────

  const runD3Code = useCallback(() => {
    setD3Error(null);
    try {
      setIframeSrc(buildIframeSrc(d3Code, isDark, sharedDataset));
    } catch (e) {
      setD3Error(String(e));
    }
  }, [d3Code, isDark, sharedDataset]);

  const applyTemplate = useCallback((key: string) => {
    setSelectedTemplate(key);
    setD3Code(D3_TEMPLATES[key]?.code ?? "");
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

  // ── Visual mode — derive fields from dataset ───────────────────────────────

  const { activeDimensions, activeMeasures } = useMemo(() => {
    if (!sharedDataset) return { activeDimensions: [], activeMeasures: [] };
    const dims: Field[] = [];
    const meas: Field[] = [];
    sharedDataset.headers.forEach((h) => {
      const t = detectColType(sharedDataset, h);
      if (t === "float64") meas.push({ name: h, type: "measure", id: h });
      else dims.push({ name: h, type: "dimension", id: h });
    });
    return { activeDimensions: dims, activeMeasures: meas };
  }, [sharedDataset]);

  const handleShelfDrop = useCallback(
    (shelf: "columns" | "rows", field: Field) => {
      setShelves((prev) => {
        if (prev[shelf].some((f) => f.id === field.id)) return prev;
        return { ...prev, [shelf]: [...prev[shelf], field] };
      });
    },
    [],
  );

  const handleShelfRemove = useCallback(
    (shelf: "columns" | "rows", fieldId: string) => {
      setShelves((prev) => ({
        ...prev,
        [shelf]: prev[shelf].filter((f) => f.id !== fieldId),
      }));
    },
    [],
  );

  const groupByField = shelves.columns.find((f) => f.type === "dimension")?.id;
  const measureFields = [
    ...shelves.rows.filter((f) => f.type === "measure").map((f) => f.id),
    ...shelves.columns.filter((f) => f.type === "measure").map((f) => f.id),
  ];

  const chartData = useMemo(() => {
    if (!groupByField || measureFields.length === 0 || !sharedDataset)
      return [];
    const grouped = new Map<string, Record<string, number>>();
    for (const row of sharedDataset.records) {
      const key = String(row[groupByField] ?? "");
      if (!grouped.has(key)) {
        const init: Record<string, number> = {};
        measureFields.forEach((m) => {
          init[m] = 0;
        });
        grouped.set(key, init);
      }
      const g = grouped.get(key)!;
      measureFields.forEach((m) => {
        g[m] += Number(row[m]) || 0;
      });
    }
    return Array.from(grouped.entries()).map(([name, vals]) => ({
      name,
      ...vals,
    }));
  }, [groupByField, measureFields.join(","), sharedDataset]);

  const hasConfig = !!groupByField && measureFields.length > 0;

  const chartTitle = hasConfig
    ? `${measureFields.map((m) => m.charAt(0).toUpperCase() + m.slice(1)).join(" & ")} by ${groupByField.charAt(0).toUpperCase() + groupByField.slice(1)}`
    : "Visualization";

  const insight = useMemo(() => {
    if (!hasConfig || chartData.length === 0) return null;
    const firstMeasure = measureFields[0];
    const val = (row: Record<string, unknown>) =>
      Number(row[firstMeasure]) || 0;
    const sorted = [...chartData].sort((a, b) => val(b) - val(a));
    const top = sorted[0] as Record<string, unknown> & { name: string };
    return `${top.name} leads in ${firstMeasure} with ${new Intl.NumberFormat().format(val(top))}. Try adding another field to columns to reveal cross-segment patterns.`;
  }, [chartData, hasConfig]);

  // ── Data hint for selected template ───────────────────────────────────────
  const dataHint = D3_TEMPLATES[selectedTemplate]?.dataHint;

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex overflow-hidden">
      {/* Left: field list (visual mode only) */}
      {dashMode === "visual" && (
        <FieldList
          dimensions={activeDimensions}
          measures={activeMeasures}
          onDragStart={() => {}}
        />
      )}

      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Shelves (visual mode only) */}
        {dashMode === "visual" && (
          <div className="border-b border-studio-border bg-studio-panel">
            <div className="border-b border-studio-border">
              <Shelf
                label="Columns"
                fields={shelves.columns}
                onDrop={(f) => handleShelfDrop("columns", f)}
                onRemove={(id) => handleShelfRemove("columns", id)}
              />
            </div>
            <Shelf
              label="Rows"
              fields={shelves.rows}
              onDrop={(f) => handleShelfDrop("rows", f)}
              onRemove={(id) => handleShelfRemove("rows", id)}
            />
          </div>
        )}

        {/* Title / mode toggle bar */}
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
            {/* Visual / Code toggle */}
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

            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1.5"
              onClick={clearDashboard}
            >
              <RefreshCw className="h-3 w-3" /> Clear
            </Button>

            {dashMode === "visual" ? (
              <Button
                size="sm"
                className="h-7 text-xs bg-primary text-primary-foreground gap-1.5"
              >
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

        {/* ── Main content ────────────────────────────────────────────────── */}
        {dashMode === "visual" ? (
          <>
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
                  rawRecords={sharedDataset?.records ?? []}
                />
              </div>
            </div>

            {insight && (
              <div className="border-t border-studio-border bg-studio-panel px-4 py-3">
                <Card className="p-3 border-primary/20 bg-primary/5">
                  <div className="flex items-start gap-2">
                    <Sparkles className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-medium">AI Insight</div>
                      <div className="text-[11px] text-muted-foreground">
                        {insight}
                      </div>
                    </div>
                  </div>
                </Card>
              </div>
            )}
          </>
        ) : (
          /* ── D3 Code Mode: Monaco left, iframe preview right ─────────── */
          <div className="flex-1 flex overflow-hidden min-h-0">
            {/* Monaco editor pane */}
            <div className="w-1/2 flex flex-col border-r border-studio-border overflow-hidden">
              {/* Editor toolbar */}
              <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    d3.js
                  </span>
                  <TemplatePicker
                    value={selectedTemplate}
                    onChange={applyTemplate}
                  />
                </div>
                <div className="flex items-center gap-2">
                  {sharedDataset ? (
                    <span className="flex items-center gap-1 text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded">
                      <Database className="h-2.5 w-2.5" />
                      {sharedDataset.name} · {sharedDataset.records.length} rows
                    </span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground/40">
                      no dataset
                    </span>
                  )}
                  <button
                    onClick={() => applyTemplate(selectedTemplate)}
                    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                    title="Reset to template"
                  >
                    <RefreshCw className="h-2.5 w-2.5" /> Reset
                  </button>
                </div>
              </div>

              {/* Dataset schema preview */}
              {sharedDataset ? (
                <>
                  <DataSchemaPreview dataset={sharedDataset} />

                  {/* Template data hint */}
                  {dataHint && (
                    <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center gap-1.5 text-[10px] text-muted-foreground/70 bg-muted/10">
                      <Sparkles className="h-2.5 w-2.5 text-primary shrink-0" />
                      <span>
                        <span className="text-primary font-medium">
                          Expected shape:
                        </span>{" "}
                        {dataHint}
                      </span>
                    </div>
                  )}

                  {/* Quick data-access examples */}
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <button className="w-full flex items-center gap-1.5 px-3 py-1.5 border-b border-studio-border text-[10px] text-muted-foreground hover:bg-muted/20 transition-colors shrink-0">
                        <ChevronRight className="h-2.5 w-2.5" />
                        <span className="font-medium">
                          hubData usage examples
                        </span>
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="px-3 py-2 border-b border-studio-border text-[10px] font-mono bg-muted/10 space-y-1 shrink-0">
                        <p className="text-muted-foreground">
                          <span className="text-primary">hubData</span> — array:{" "}
                          <code className="bg-muted px-1 rounded">
                            [
                            {`{ ${sharedDataset.headers.slice(0, 2).join(", ")}${sharedDataset.headers.length > 2 ? ", ..." : ""} }`}
                            ]
                          </code>
                        </p>
                        <p className="text-muted-foreground">
                          Access:{" "}
                          <code className="bg-muted px-1 rounded">
                            hubData.map(d =&gt; d.{sharedDataset.headers[0]})
                          </code>
                        </p>
                        <p className="text-muted-foreground">
                          Filter:{" "}
                          <code className="bg-muted px-1 rounded">
                            hubData.filter(d =&gt; d.{sharedDataset.headers[0]}{" "}
                            !== "")
                          </code>
                        </p>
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

              {/* Monaco */}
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

            {/* Preview pane */}
            <div className="w-1/2 flex flex-col overflow-hidden">
              <div className="px-3 py-1.5 border-b border-studio-border shrink-0 flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Preview
                </span>
                <span className="text-[10px] text-muted-foreground/60">
                  Press Run ▶ to update
                </span>
              </div>
              <div className="flex-1 overflow-hidden bg-studio-bg">
                {d3Error ? (
                  <div className="p-4 text-xs text-destructive font-mono whitespace-pre-wrap">
                    {d3Error}
                  </div>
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
        <MarksPanel
          marks={marks}
          filters={filters}
          onMarksChange={setMarks}
          onFiltersChange={setFilters}
        />
      )}
    </div>
  );
}
