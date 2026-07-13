// dashboard/ChartArea.tsx
import { useMemo } from "react";
import { BarChart3 } from "lucide-react";
import { getGenerator } from "./chartGenerators";
import type { VisualChartConfig, ChartDataRow } from "./chartGenerators/types";
import type { ChartType, MarksConfig } from "./types";
import { getColorMode } from "./colorModes";
import { resolvePalette, resolveSequentialColors } from "./chartGenerators/shared/palettes";
import { simulateColorVision } from "./chartGenerators/shared/colorVision";
import { applyParameterTemplate, type DashboardParameter } from "./types";
import { Loader2 } from "lucide-react"; // add this import

interface ChartAreaProps {
  data: Record<string, unknown>[];
  measureKeys: string[];
  chartType: ChartType;
  marks: MarksConfig;
  hasConfig: boolean;
  rawRecords?: Record<string, unknown>[];
  customPalette?: string[];
  width: number;
  height: number;
  isAggregating?: boolean;
  groupByField?: string | null;
  widgetId?: string;
  colorField?: string | null;
  sizeField?: string | null;
  shapeField?: string | null;
  detailField?: string | null;
  tooltipFields?: string[];
  parameters?: DashboardParameter[];
}

function buildD3Iframe(code: string, isDark = true): string {
  // Transparent — the tile's own bg-studio-panel shows through, so the chart
  // always matches the surrounding card instead of a hardcoded (and
  // mismatched) near-black fill.
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark
    ? "rgba(148,163,184,0.12)"
    : "rgba(100,116,139,0.12)";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:100%; height:100%; background:transparent; overflow:hidden; }
  #scroll-container { width:100%; height:100%; overflow-x:auto; overflow-y:hidden; }
  #chart-inner { height:100%; }
  svg { display:block; height:100%; }
  text, .tick text { font-family:ui-sans-serif,system-ui,sans-serif; font-size:11px; fill:${textColor}; }
  .domain { stroke:${gridColor}; }
  .tick line { stroke:${gridColor}; }

  * { scrollbar-width:thin; scrollbar-color:rgba(148,163,184,0.35) transparent; }
  *::-webkit-scrollbar { width:6px; height:6px; }
  *::-webkit-scrollbar-track { background:transparent; }
  *::-webkit-scrollbar-thumb { background:rgba(148,163,184,0.25); border-radius:999px; }
  *::-webkit-scrollbar-thumb:hover { background:rgba(148,163,184,0.55); }
  *::-webkit-scrollbar-corner { background:transparent; }
</style>
</head>
<body>
<div id="scroll-container">
  <div id="chart-inner">
    <svg id="chart"></svg>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>
<script>
(function() {
  function render() {
    const container = document.getElementById('scroll-container');
    const containerW = container.clientWidth;
    const containerH = container.clientHeight;
    const svg = document.getElementById('chart');
    d3.select(svg).selectAll('*').remove();
    d3.select('body').selectAll('.d3-tooltip').remove();

    let width = containerW;
    let height = containerH;

    try {
      ${code}
      const svgEl = document.getElementById('chart');
      const svgW = svgEl.getAttribute('width');
      if (svgW && parseInt(svgW) > containerW) {
        document.getElementById('chart-inner').style.width = svgW + 'px';
        document.getElementById('scroll-container').style.overflowX = 'auto';
      } else {
        document.getElementById('chart-inner').style.width = '100%';
      }
    } catch(e) {
      d3.select('body').append('div')
        .style('color','#f87171').style('padding','16px')
        .style('font-family','monospace').style('font-size','12px')
        .style('white-space','pre-wrap')
        .text('Error: ' + e.message + (e.stack ? '\\n' + e.stack : ''));
    }
  }

  render();

  if (window.ResizeObserver) {
    let timer;
    new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(render, 60);
    }).observe(document.getElementById('scroll-container'));
  }
})();
</script>
</body>
</html>`;
}
export function ChartArea({
  data,
  measureKeys,
  chartType,
  marks,
  hasConfig,
  rawRecords,
  customPalette,
  width,
  height,
  isAggregating,
  groupByField,
  widgetId,
  colorField,
  sizeField,
  shapeField,
  detailField,
  tooltipFields,
  parameters = [],
}: ChartAreaProps) {
  const d3Code = useMemo(() => {
    if (!hasConfig || data.length === 0) return "";

    const generator = getGenerator(chartType);
    if (!generator) return `// Unsupported chart type: ${chartType}`;

    const colorMode = getColorMode(chartType, measureKeys.length);
    const rawPalette =
      colorMode === "sequential"
        ? resolveSequentialColors(marks.paletteId)
        : resolvePalette(marks.paletteId, customPalette);
    const resolvedPalette = simulateColorVision(rawPalette, marks.colorVisionMode);

    const config: VisualChartConfig = {
      measureKeys,
      groupByKey: "name",
      colorKey: colorField ?? null,
      sizeKey: sizeField ?? null,
      shapeKey: shapeField ?? null,
      detailKey: detailField ?? null,
      tooltipKeys: tooltipFields ?? [],
      labelKey: "name",
      barSize: marks.barSize,
      opacity: marks.opacity,
      showLabels: marks.showLabels,
      showTooltip: marks.showTooltip,
      isDark: true,
      palette: resolvedPalette,
      rawGroupByField: groupByField ?? null,
      title: applyParameterTemplate(marks.title, parameters),
      fontSize: marks.fontSize,
      xAxisTitle: applyParameterTemplate(marks.xAxisTitle, parameters),
      yAxisTitle: applyParameterTemplate(marks.yAxisTitle, parameters),
      showLegend: marks.showLegend,
      sortOrder: marks.sortOrder,
      customSortValues: marks.customSortValues,
      smoothing: marks.smoothing,
      bins: marks.bins,
      showCenterTotal: marks.showCenterTotal,
      widgetId,
      titleColor: marks.titleColor,
      axisLabelColor: marks.axisLabelColor,
      yAxisMin: marks.yAxisMin,
      yAxisMax: marks.yAxisMax,
      displayUnit: marks.displayUnit,
      numberFormat: marks.numberFormat,
      referenceMarks: marks.referenceMarks,
      trendLine: marks.trendLine,
      movingAverageWindow: marks.movingAverageWindow,
      forecastPeriods: marks.forecastPeriods,
      conditionalFormat: marks.conditionalFormat,
      urlAction: marks.urlAction,
      clusterK: marks.clusterK,
      outlierStdev: marks.outlierStdev,
    };

    try {
      return generator(
        data as ChartDataRow[],
        rawRecords ?? (data as Record<string, unknown>[]),
        config,
      );
    } catch (e: any) {
      // Mirrors the runtime error path below (a JS comment here would render
      // as a silent blank chart — the generator threw before producing any
      // code to run, so build real D3 code that shows the same visible error).
      const message = e instanceof Error ? e.message : String(e);
      return `d3.select('body').append('div')
        .style('color','#f87171').style('padding','16px')
        .style('font-family','monospace').style('font-size','12px')
        .style('white-space','pre-wrap')
        .text(${JSON.stringify("Error generating chart: " + message)});`;
    }
  }, [
    hasConfig,
    data,
    chartType,
    measureKeys,
    marks,
    rawRecords,
    customPalette,
    groupByField,
    widgetId,
    colorField,
    sizeField,
    shapeField,
    detailField,
    tooltipFields,
    parameters,
  ]);

  // Note: width/height props still used as a cache-bust key so iframe rerenders when widget resizes
  const iframeSrc = d3Code ? buildD3Iframe(d3Code) : "";
  const cacheKey = d3Code;

  if (isAggregating) {
    return (
    <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-primary">
      <Loader2 className="h-5 w-5 animate-spin" />
      <span>Aggregating…</span>
    </div>
    );
  }

  if (!hasConfig || data.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-4">
        <BarChart3 className="h-16 w-16 opacity-20" />
        <div className="text-center">
          <p className="text-sm font-medium">
            Drop fields to build a visualization
          </p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Drag dimensions to Columns and measures to Rows
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full">
      {d3Code ? (
        <iframe
          key={cacheKey}
          srcDoc={iframeSrc}
          className="w-full h-full border-0"
          sandbox="allow-scripts"
          title="D3 Visualization"
        />
      ) : (
        <div className="flex items-center justify-center h-full text-muted-foreground">
          <p className="text-sm">Generating chart…</p>
        </div>
      )}
    </div>
  );
}
