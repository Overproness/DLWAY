// dashboard/ChartArea.tsx (complete rewrite)
import { useMemo } from "react";
import { BarChart3 } from "lucide-react";
import { getGenerator } from "./chartGenerators";
import type { VisualChartConfig, ChartDataRow } from "./chartGenerators/types";
import type { ChartType } from "./types";

interface ChartAreaProps {
  data: Record<string, unknown>[];
  measureKeys: string[];
  chartType: ChartType;
  barSize: number;
  opacity: number;
  showLabels: boolean;
  showTooltip: boolean;
  hasConfig: boolean;
  // Optional: a shared dataset (passed from Dashboard.tsx)
  rawRecords?: Record<string, unknown>[];
}

// Build an iframe srcdoc from D3 code – identical to Dashboard's buildIframeSrc
// (you can import it from a shared utility)
function buildD3Iframe(code: string, isDark = true): string {
  const bg = isDark ? "#0f1117" : "#ffffff";
  const textColor = isDark ? "#94a3b8" : "#64748b";
  const gridColor = isDark ? "rgba(148,163,184,0.12)" : "rgba(100,116,139,0.12)";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:100%; height:100%; background:${bg}; overflow:hidden; }
  svg { display:block; }
  text, .tick text { font-family:ui-sans-serif,system-ui,sans-serif; font-size:11px; fill:${textColor}; }
  .domain { stroke:${gridColor}; }
  .tick line { stroke:${gridColor}; }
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

export function ChartArea({
  data,
  measureKeys,
  chartType,
  barSize,
  opacity,
  showLabels,
  showTooltip,
  hasConfig,
  rawRecords,
}: ChartAreaProps) {
  // Generate D3 code from the current config
  const d3Code = useMemo(() => {
    if (!hasConfig || data.length === 0) return "";

    const generator = getGenerator(chartType);
    if (!generator) return `// Unsupported chart type: ${chartType}`;

    const config: VisualChartConfig = {
      measureKeys,
      groupByKey: "name",         // the ChartArea already expects data with "name" property
      colorKey: null,
      sizeKey: null,
      labelKey: "name",
      barSize,
      opacity,
      showLabels,
      showTooltip,
      isDark: true,
    };

    try {
      return generator(
        data as ChartDataRow[],
        rawRecords ?? (data as Record<string, unknown>[]),
        config
      );
    } catch (e: any) {
      return `// Error generating chart: ${e.message}`;
    }
  }, [hasConfig, data, chartType, measureKeys, barSize, opacity, showLabels, showTooltip, rawRecords]);

  const iframeSrc = d3Code ? buildD3Iframe(d3Code) : "";

  if (!hasConfig || data.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-muted-foreground gap-4">
        <BarChart3 className="h-16 w-16 opacity-20" />
        <div className="text-center">
          <p className="text-sm font-medium">Drop fields to build a visualization</p>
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