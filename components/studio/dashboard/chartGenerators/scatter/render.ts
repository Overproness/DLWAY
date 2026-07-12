import { paletteSnippet, fmtSnippet, tooltipDiv, titleSnippet, crossFilterEmitSnippet, TEXT_DIM, TEXT_BRIGHT, GRID_DASH, BORDER } from "../shared/theme";
import { DIVERGING_PALETTES } from "../shared/palettes";
import { kmeans } from "../shared/kmeans";
import type { ChartDataRow } from "../types";
import type { ScatterChartConfig } from "./types";

export function buildScatterCode(data: ChartDataRow[], cfg: ScatterChartConfig): string {
  const keyX = cfg.measureKeys[0];
  if (!keyX) return `// Scatter needs at least one measure`;
  const keyY = cfg.measureKeys[1] ?? null;
  const keySize = cfg.sizeKey ?? null;
  const keyColor = cfg.colorKey ?? null;
  const keyShape = cfg.shapeKey ?? null;
  const tooltipKeys = cfg.tooltipKeys ?? [];

  // k-means "color by cluster" mode (Lab 7) — takes precedence over a bound
  // Color field when active, computed once here rather than emitted as
  // runtime D3 code (keeps the generated chart's JS simple).
  const clusterK = Math.max(0, Math.floor(cfg.clusterK ?? 0));
  let clusterLabels: string[] | null = null;
  if (clusterK > 1) {
    const xs = data.map((d) => Number(d[keyX]) || 0);
    const ys = keyY ? data.map((d) => Number(d[keyY]) || 0) : xs.map((_, i) => i);
    const pts: [number, number][] = xs.map((x, i) => [x, ys[i]]);
    const assignments = kmeans(pts, clusterK);
    clusterLabels = assignments.map((a) => `Cluster ${a + 1}`);
  }

  // Statistical outlier flagging (Lab 5/7: value outside mean ± N·stdev),
  // computed once here so the emitted D3 just reads a precomputed flag.
  const outlierStdev = cfg.outlierStdev ?? 0;
  let outlierFlags: boolean[] | null = null;
  if (outlierStdev > 0) {
    const outlierKey = keyY ?? keyX;
    const vals = data.map((d) => Number(d[outlierKey]) || 0);
    const mean = vals.reduce((s, v) => s + v, 0) / (vals.length || 1);
    const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (vals.length || 1);
    const stdev = Math.sqrt(variance);
    outlierFlags = vals.map((v) => Math.abs(v - mean) > outlierStdev * stdev);
  }

  const op = (cfg.opacity ?? 90) / 100;
  const showLabels = cfg.showLabels ?? false;
  const showTooltip = cfg.showTooltip ?? true;
  const showLegend = cfg.showLegend ?? true;
  const fontSize = cfg.fontSize ?? 10;
  // Only a dimension-valued Color field makes sense to cross-filter by — a
  // measure-valued one drives a diverging gradient, not a discrete category.
  const colorIsDimension = !!keyColor && data.some((d) => typeof d[keyColor] === "string");
  const xAxisLabel = cfg.xAxisTitle?.trim() || keyX;
  const yAxisLabel = cfg.yAxisTitle?.trim() || keyY || "";
  const titleH = cfg.title?.trim() ? 22 : 0;
  const divergingColors = DIVERGING_PALETTES[0].colors;

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
${showTooltip ? tooltipDiv : "const showTip=()=>{}; const hideTip=()=>{}; const tip={style:()=>tip};"}

const data = ${JSON.stringify(data)};
const keyX = ${JSON.stringify(keyX)};
const keyY = ${JSON.stringify(keyY)};
const keySize = ${JSON.stringify(keySize)};
const keyColor = ${JSON.stringify(keyColor)};
const keyShape = ${JSON.stringify(keyShape)};
const tooltipKeys = ${JSON.stringify(tooltipKeys)};
const divergingColors = ${JSON.stringify(divergingColors)};
const clusterLabels = ${JSON.stringify(clusterLabels)};
const outlierFlags = ${JSON.stringify(outlierFlags)};

const points = data.map((d, i) => ({
  name: d.name,
  x: +d[keyX] || 0,
  y: keyY ? (+d[keyY] || 0) : i,
  size: keySize ? Math.max(0, +d[keySize] || 0) : null,
  color: clusterLabels ? clusterLabels[i] : (keyColor ? d[keyColor] : null),
  shape: keyShape ? d[keyShape] : null,
  outlier: outlierFlags ? outlierFlags[i] : false,
  raw: d,
}));

const marginTop = 20 + ${titleH}, marginRight = 20, marginBottom = 46, marginLeft = 58;
const svgWidth = Math.max(width, 280);
const svgHeight = Math.max(height, 200);
d3.select(svg).attr("width", svgWidth).attr("height", svgHeight);
const w = svgWidth - marginLeft - marginRight;
const h = svgHeight - marginTop - marginBottom;

const svg_ = d3.select(svg);
svg_.selectAll("*").remove();
${titleSnippet(cfg.title, cfg.fontSize, cfg.titleColor)}
const g = svg_.append("g").attr("transform", \`translate(\${marginLeft},\${marginTop})\`);

const xExtent = d3.extent(points, d => d.x);
const yExtent = d3.extent(points, d => d.y);
const xPad = (xExtent[1] - xExtent[0]) * 0.1 || 1;
const yPad = (yExtent[1] - yExtent[0]) * 0.1 || 1;
const x = d3.scaleLinear().domain([xExtent[0] - xPad, xExtent[1] + xPad]).nice().range([0, w]);
const y = d3.scaleLinear().domain([yExtent[0] - yPad, yExtent[1] + yPad]).nice().range([h, 0]);
const rScale = keySize
  ? d3.scaleSqrt().domain([0, d3.max(points, d => d.size) || 1]).range([4, Math.min(w, h) * 0.09 + 6])
  : () => 4.5;

// ── Color encoding: no Color field -> single palette color; a dimension ->
// categorical legend; a measure -> diverging gradient scaled around its extent.
const colorIsNumeric = keyColor && points.every(d => typeof d.color === "number" || d.color === null || d.color === "");
let colorScale;
let colorLegendValues = [];
if (!keyColor) {
  colorScale = () => COLORS[0];
} else if (colorIsNumeric) {
  const cExtent = d3.extent(points, d => +d.color || 0);
  colorScale = d3.scaleLinear().domain([cExtent[0], (cExtent[0] + cExtent[1]) / 2, cExtent[1]]).range(divergingColors).clamp(true);
} else {
  colorLegendValues = Array.from(new Set(points.map(d => String(d.color ?? "")))).slice(0, 12);
  const ordinal = d3.scaleOrdinal().domain(colorLegendValues).range(COLORS);
  colorScale = d => ordinal(String(d ?? ""));
}

// ── Shape encoding: distinct Shape-field values cycle through a small marker set.
const SHAPE_TYPES = [d3.symbolCircle, d3.symbolSquare, d3.symbolTriangle, d3.symbolDiamond, d3.symbolCross, d3.symbolStar, d3.symbolWye];
const shapeLegendValues = keyShape ? Array.from(new Set(points.map(d => String(d.shape ?? "")))).slice(0, SHAPE_TYPES.length) : [];
const shapeScale = keyShape
  ? d3.scaleOrdinal().domain(shapeLegendValues).range(SHAPE_TYPES.slice(0, shapeLegendValues.length))
  : () => d3.symbolCircle;
const symbolPath = (d) => {
  const r = rScale(d.size ?? 0);
  return d3.symbol().type(shapeScale(String(d.shape ?? ""))).size(Math.PI * r * r)();
};

g.append("g").attr("class", "grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(() => ""))
  .call(a => { a.select(".domain").remove(); a.selectAll("line").style("stroke", "${GRID_DASH}").style("stroke-dasharray", "3,3"); });
g.append("g").attr("class", "grid").attr("transform", \`translate(0,\${h})\`)
  .call(d3.axisBottom(x).ticks(5).tickSize(-h).tickFormat(() => ""))
  .call(a => { a.select(".domain").remove(); a.selectAll("line").style("stroke", "${GRID_DASH}").style("stroke-dasharray", "3,3"); });

const xAxisG = g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6).tickFormat(fmt));
xAxisG.select(".domain").remove();
xAxisG.selectAll("text").style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}");
xAxisG.append("text").attr("x", w / 2).attr("y", 34).attr("text-anchor", "middle")
  .style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}").text(${JSON.stringify(xAxisLabel)});

const yAxisG = g.append("g").call(d3.axisLeft(y).ticks(6).tickFormat(fmt));
yAxisG.select(".domain").remove();
yAxisG.selectAll("text").style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}");
${yAxisLabel ? `
yAxisG.append("text").attr("transform", "rotate(-90)").attr("x", -h / 2).attr("y", -42)
  .attr("text-anchor", "middle").style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}").text(${JSON.stringify(yAxisLabel)});` : ""}

const dots = g.selectAll(".dot")
  .data(points)
  .join(keyShape ? "path" : "circle")
  .attr("class", "interactive-mark")
  ${keyShape ? `.attr("transform", d => \`translate(\${x(d.x)},\${y(d.y)})\`)
  .attr("d", symbolPath)` : `.attr("cx", d => x(d.x)).attr("cy", d => y(d.y))
  .attr("r", d => rScale(d.size ?? 0))`}
  .attr("fill", d => colorScale(d.color))
  .attr("fill-opacity", ${op})
  .attr("stroke", "#0f1117").attr("stroke-width", 1)
  .style("cursor", ${colorIsDimension} ? "pointer" : "default");

${showTooltip ? `
dots
  .on("mouseover", function(event, d) {
    d3.select(this).raise().attr("stroke", "${TEXT_BRIGHT}").attr("stroke-width", 2);
    dots.filter(function() { return this !== event.currentTarget; }).attr("fill-opacity", 0.2);
    const sizeLine = keySize ? \`<br/><span style="color:${TEXT_DIM}">\${keySize}</span>: <span style="color:${TEXT_BRIGHT}">\${fmt(d.size)}</span>\` : "";
    const colorLine = clusterLabels ? \`<br/><span style="color:${TEXT_BRIGHT}">\${d.color}</span>\` : (keyColor ? \`<br/><span style="color:${TEXT_DIM}">\${keyColor}</span>: <span style="color:${TEXT_BRIGHT}">\${colorIsNumeric ? fmt(d.color) : d.color}</span>\` : "");
    const shapeLine = keyShape ? \`<br/><span style="color:${TEXT_DIM}">\${keyShape}</span>: <span style="color:${TEXT_BRIGHT}">\${d.shape}</span>\` : "";
    const extraLines = tooltipKeys.map(k => \`<br/><span style="color:${TEXT_DIM}">\${k}</span>: <span style="color:${TEXT_BRIGHT}">\${fmt(+d.raw[k]) !== "NaN" && typeof d.raw[k] === "number" ? fmt(d.raw[k]) : d.raw[k]}</span>\`).join("");
    showTip(\`<div style="font-weight:600;margin-bottom:4px;color:${TEXT_BRIGHT};border-bottom:1px solid ${BORDER};padding-bottom:4px">\${d.name}</div><span style="color:${TEXT_DIM}">\${keyX}</span>: <span style="color:${TEXT_BRIGHT}">\${fmt(d.x)}</span>\${keyY ? '<br/><span style="color:${TEXT_DIM}">' + keyY + '</span>: <span style="color:${TEXT_BRIGHT}">' + fmt(d.y) + '</span>' : ''}\${sizeLine}\${colorLine}\${shapeLine}\${extraLines}\`, event);
  })
  .on("mousemove", event => tip.style("left", (event.clientX + 14) + "px").style("top", (event.clientY - 32) + "px"))
  .on("mouseout", function() {
    dots.attr("stroke", "#0f1117").attr("stroke-width", 1).attr("fill-opacity", ${op});
    hideTip();
  });` : ""}

let selectedName = null;
dots.on("click", function(event, d) {
  event.stopPropagation();
  selectedName = selectedName === d.name ? null : d.name;
  dots.attr("fill-opacity", dd => !selectedName || dd.name === selectedName ? ${op} : 0.15);
  ${colorIsDimension ? `__dlwayEmit("cross-filter", d.color);` : ""}
});
svg_.on("click.deselect", () => { selectedName = null; dots.attr("fill-opacity", ${op}); });

${showLabels ? `
g.selectAll(".dot-label").data(points).join("text")
  .attr("class", "dot-label")
  .attr("x", d => x(d.x) + rScale(d.size ?? 0) + 4).attr("y", d => y(d.y) + 3)
  .style("font-size", "8.5px").style("fill", "${TEXT_DIM}")
  .text(d => d.name);` : ""}

${outlierFlags ? `
const outliers = points.filter(d => d.outlier);
g.selectAll(".outlier-ring").data(outliers).join("circle")
  .attr("class", "outlier-ring")
  .attr("cx", d => x(d.x)).attr("cy", d => y(d.y))
  .attr("r", d => rScale(d.size ?? 0) + 4)
  .attr("fill", "none").attr("stroke", "#ef4444").attr("stroke-width", 1.5).attr("stroke-dasharray", "2,2");
g.selectAll(".outlier-label").data(outliers).join("text")
  .attr("class", "outlier-label")
  .attr("x", d => x(d.x)).attr("y", d => y(d.y) - rScale(d.size ?? 0) - 6)
  .attr("text-anchor", "middle")
  .style("font-size", "8.5px").style("font-weight", "600").style("fill", "#ef4444")
  .text(d => d.name);` : ""}

${showLegend ? `
if (colorLegendValues.length > 1 || shapeLegendValues.length > 1) {
  const legendItems = colorLegendValues.length > 1
    ? colorLegendValues.map((v, i) => ({ label: v, color: COLORS[i % COLORS.length], type: d3.symbolCircle }))
    : shapeLegendValues.map((v, i) => ({ label: v, color: "${TEXT_DIM}", type: SHAPE_TYPES[i % SHAPE_TYPES.length] }));
  const leg = svg_.append("g").attr("transform", \`translate(\${marginLeft}, 10)\`);
  legendItems.forEach((item, i) => {
    const lg = leg.append("g").attr("transform", \`translate(\${i * 90}, 0)\`);
    lg.append("path").attr("transform", "translate(5,-4)").attr("d", d3.symbol().type(item.type).size(50)()).attr("fill", item.color);
    lg.append("text").attr("x", 14).attr("y", -1)
      .style("font-size", "${fontSize}px").style("fill", "${TEXT_DIM}").text(item.label);
  });
}` : ""}

${crossFilterEmitSnippet(colorIsDimension ? keyColor : null, cfg.widgetId, cfg.urlAction)}

window.addEventListener("message", function(e) {
  if (e.data === "export-svg") {
    const s = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([s], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "scatter-chart.svg"; a.click();
    URL.revokeObjectURL(url);
  }
  if (e.data === "export-csv") {
    const headers = ["name", keyX, ...(keyY ? [keyY] : []), ...(keySize ? [keySize] : []), ...(keyColor ? [keyColor] : [])];
    const rows = points.map(d => [d.name, d.x, ...(keyY ? [d.y] : []), ...(keySize ? [d.size] : []), ...(keyColor ? [d.color] : [])].join(","));
    navigator.clipboard.writeText([headers.join(","), ...rows].join("\\n")).catch(() => {});
  }
});

svg_.attr("role", "img").attr("aria-label", \`Scatter plot of ${keyX}\${keyY ? " vs " + keyY : ""} across \${points.length} points\`);
`.trim();
}
