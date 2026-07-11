import { paletteSnippet, fmtSnippet, tooltipDiv, titleSnippet, TEXT_DIM, TEXT_BRIGHT, GRID_DASH, BORDER } from "../shared/theme";
import type { HistogramChartConfig } from "./types";

export function buildHistogramCode(rawRecords: Record<string, unknown>[], cfg: HistogramChartConfig): string {
  const key = cfg.measureKeys[0];
  if (!key) return `// Histogram needs at least one measure`;

  const op = (cfg.opacity ?? 90) / 100;
  const showLabels = cfg.showLabels ?? false;
  const showTooltip = cfg.showTooltip ?? true;
  const binCount = cfg.bins ?? 12;
  const fontSize = cfg.fontSize ?? 10;
  const xAxisTitle = cfg.xAxisTitle?.trim();
  const yAxisTitle = cfg.yAxisTitle?.trim();
  const titleH = cfg.title?.trim() ? 22 : 0;

  const values = rawRecords
    .map((r) => Number(r[key]))
    .filter((v) => Number.isFinite(v));

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
${showTooltip ? tooltipDiv : "const showTip=()=>{}; const hideTip=()=>{}; const tip={style:()=>tip};"}

const key = ${JSON.stringify(key)};
const values = ${JSON.stringify(values)};

const marginTop = 20 + ${titleH}, marginRight = 20, marginBottom = 44 + ${xAxisTitle ? 16 : 0}, marginLeft = 50 + ${yAxisTitle ? 14 : 0};
const svgWidth = Math.max(width, 280);
const svgHeight = Math.max(height, 200);
d3.select(svg).attr("width", svgWidth).attr("height", svgHeight);
const w = svgWidth - marginLeft - marginRight;
const h = svgHeight - marginTop - marginBottom;

const svg_ = d3.select(svg);
svg_.selectAll("*").remove();
${titleSnippet(cfg.title, cfg.fontSize, cfg.titleColor)}

if (values.length === 0) {
  svg_.append("text").attr("x", svgWidth / 2).attr("y", svgHeight / 2).attr("text-anchor", "middle")
    .style("fill", "${TEXT_DIM}").style("font-size", "12px").text("No numeric values for " + key);
} else {
  const g = svg_.append("g").attr("transform", \`translate(\${marginLeft},\${marginTop})\`);

  const x = d3.scaleLinear().domain(d3.extent(values)).nice().range([0, w]);
  const binGen = d3.bin().domain(x.domain()).thresholds(${binCount});
  const bins = binGen(values);
  const y = d3.scaleLinear().domain([0, d3.max(bins, b => b.length) || 1]).nice().range([h, 0]);

  g.append("g").attr("class", "grid")
    .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
    .call(a => { a.select(".domain").remove(); a.selectAll("line").style("stroke", "${GRID_DASH}").style("stroke-dasharray", "3,3"); });

  const xAxisG = g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6).tickFormat(fmt));
  xAxisG.select(".domain").remove();
  xAxisG.selectAll("text").style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}");

  const yAxisG = g.append("g").call(d3.axisLeft(y).ticks(5));
  yAxisG.select(".domain").remove();
  yAxisG.selectAll("text").style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}");

  ${xAxisTitle ? `
  g.append("text").attr("x", w / 2).attr("y", h + marginBottom - 6).attr("text-anchor", "middle")
    .style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}").text(${JSON.stringify(xAxisTitle)});` : ""}
  ${yAxisTitle ? `
  g.append("text").attr("transform", "rotate(-90)").attr("x", -h / 2).attr("y", -marginLeft + 12).attr("text-anchor", "middle")
    .style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}").text(${JSON.stringify(yAxisTitle)});` : ""}

  const bars = g.selectAll(".bar")
    .data(bins)
    .join("rect")
    .attr("class", "interactive-mark")
    .attr("x", b => x(b.x0) + 1)
    .attr("width", b => Math.max(0, x(b.x1) - x(b.x0) - 2))
    .attr("y", b => y(b.length))
    .attr("height", b => h - y(b.length))
    .attr("fill", COLORS[0])
    .attr("opacity", ${op});

  ${showTooltip ? `
  bars
    .on("mouseover", function(event, b) {
      d3.select(this).attr("opacity", 1).attr("stroke", "${TEXT_BRIGHT}").attr("stroke-width", 1);
      bars.filter(function() { return this !== event.currentTarget; }).attr("opacity", 0.25);
      const pct = ((b.length / values.length) * 100).toFixed(1);
      showTip(\`<div style="font-weight:600;margin-bottom:4px;color:${TEXT_BRIGHT};border-bottom:1px solid ${BORDER};padding-bottom:4px">\${fmt(b.x0)} – \${fmt(b.x1)}</div><span style="color:${TEXT_BRIGHT};font-weight:600">\${b.length}</span> <span style="color:${TEXT_DIM}">rows (\${pct}%)</span>\`, event);
    })
    .on("mousemove", event => tip.style("left", (event.clientX + 14) + "px").style("top", (event.clientY - 32) + "px"))
    .on("mouseout", function() {
      bars.attr("opacity", ${op}).attr("stroke", "none");
      hideTip();
    });` : ""}

  ${showLabels ? `
  g.selectAll(".bar-label").data(bins.filter(b => b.length > 0)).join("text")
    .attr("class", "bar-label")
    .attr("x", b => x(b.x0) + (x(b.x1) - x(b.x0)) / 2)
    .attr("y", b => y(b.length) - 4)
    .attr("text-anchor", "middle")
    .style("font-size", "8.5px").style("fill", "${TEXT_DIM}")
    .text(b => b.length);` : ""}

  window.addEventListener("message", function(e) {
    if (e.data === "export-svg") {
      const s = new XMLSerializer().serializeToString(svg);
      const blob = new Blob([s], { type: "image/svg+xml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "histogram.svg"; a.click();
      URL.revokeObjectURL(url);
    }
    if (e.data === "export-csv") {
      const rows = bins.map(b => \`\${b.x0},\${b.x1},\${b.length}\`);
      navigator.clipboard.writeText(["bin_start,bin_end,count", ...rows].join("\\n")).catch(() => {});
    }
  });

  svg_.attr("role", "img").attr("aria-label", \`Histogram of ${key} across \${values.length} values, \${bins.length} bins\`);
}
`.trim();
}
