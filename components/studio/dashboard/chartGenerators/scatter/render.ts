import { paletteSnippet, fmtSnippet, tooltipDiv, titleSnippet, TEXT_DIM, TEXT_BRIGHT, GRID_DASH, BORDER } from "../shared/theme";
import type { ChartDataRow } from "../types";
import type { ScatterChartConfig } from "./types";

export function buildScatterCode(data: ChartDataRow[], cfg: ScatterChartConfig): string {
  const keyX = cfg.measureKeys[0];
  if (!keyX) return `// Scatter needs at least one measure`;
  const keyY = cfg.measureKeys[1] ?? null;
  const keySize = cfg.measureKeys[2] ?? null;

  const op = (cfg.opacity ?? 90) / 100;
  const showLabels = cfg.showLabels ?? false;
  const showTooltip = cfg.showTooltip ?? true;
  const fontSize = cfg.fontSize ?? 10;
  const xAxisLabel = cfg.xAxisTitle?.trim() || keyX;
  const yAxisLabel = cfg.yAxisTitle?.trim() || keyY || "";
  const titleH = cfg.title?.trim() ? 22 : 0;

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
${showTooltip ? tooltipDiv : "const showTip=()=>{}; const hideTip=()=>{}; const tip={style:()=>tip};"}

const data = ${JSON.stringify(data)};
const keyX = ${JSON.stringify(keyX)};
const keyY = ${JSON.stringify(keyY)};
const keySize = ${JSON.stringify(keySize)};

const points = data.map((d, i) => ({
  name: d.name,
  x: +d[keyX] || 0,
  y: keyY ? (+d[keyY] || 0) : i,
  size: keySize ? Math.max(0, +d[keySize] || 0) : null,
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
  .join("circle")
  .attr("class", "interactive-mark")
  .attr("cx", d => x(d.x)).attr("cy", d => y(d.y))
  .attr("r", d => rScale(d.size ?? 0))
  .attr("fill", (d, i) => COLORS[i % COLORS.length])
  .attr("fill-opacity", ${op})
  .attr("stroke", "#0f1117").attr("stroke-width", 1);

${showTooltip ? `
dots
  .on("mouseover", function(event, d) {
    d3.select(this).raise().attr("stroke", "${TEXT_BRIGHT}").attr("stroke-width", 2);
    dots.filter(function() { return this !== event.currentTarget; }).attr("fill-opacity", 0.2);
    const sizeLine = keySize ? \`<br/><span style="color:${TEXT_DIM}">\${keySize}</span>: <span style="color:${TEXT_BRIGHT}">\${fmt(d.size)}</span>\` : "";
    showTip(\`<div style="font-weight:600;margin-bottom:4px;color:${TEXT_BRIGHT};border-bottom:1px solid ${BORDER};padding-bottom:4px">\${d.name}</div><span style="color:${TEXT_DIM}">\${keyX}</span>: <span style="color:${TEXT_BRIGHT}">\${fmt(d.x)}</span>\${keyY ? '<br/><span style="color:${TEXT_DIM}">' + keyY + '</span>: <span style="color:${TEXT_BRIGHT}">' + fmt(d.y) + '</span>' : ''}\${sizeLine}\`, event);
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
});
svg_.on("click.deselect", () => { selectedName = null; dots.attr("fill-opacity", ${op}); });

${showLabels ? `
g.selectAll(".dot-label").data(points).join("text")
  .attr("class", "dot-label")
  .attr("x", d => x(d.x) + rScale(d.size ?? 0) + 4).attr("y", d => y(d.y) + 3)
  .style("font-size", "8.5px").style("fill", "${TEXT_DIM}")
  .text(d => d.name);` : ""}

window.addEventListener("message", function(e) {
  if (e.data === "export-svg") {
    const s = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([s], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "scatter-chart.svg"; a.click();
    URL.revokeObjectURL(url);
  }
  if (e.data === "export-csv") {
    const headers = ["name", keyX, ...(keyY ? [keyY] : []), ...(keySize ? [keySize] : [])];
    const rows = points.map(d => [d.name, d.x, ...(keyY ? [d.y] : []), ...(keySize ? [d.size] : [])].join(","));
    navigator.clipboard.writeText([headers.join(","), ...rows].join("\\n")).catch(() => {});
  }
});

svg_.attr("role", "img").attr("aria-label", \`Scatter plot of ${keyX}\${keyY ? " vs " + keyY : ""} across \${points.length} points\`);
`.trim();
}
