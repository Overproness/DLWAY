import { cartesianFrameSnippet, bandPaddingFromBarSize } from "../shared/cartesian";
import { TEXT_BRIGHT, TEXT_DIM, BORDER } from "../shared/theme";
import type { ChartDataRow } from "../types";
import type { BoxplotChartConfig } from "./types";

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function buildBoxplotCode(
  data: ChartDataRow[],
  rawRecords: Record<string, unknown>[],
  cfg: BoxplotChartConfig,
): string {
  const key = cfg.measureKeys[0];
  if (!key) return `// Box plot needs at least one measure`;

  const op = (cfg.opacity ?? 90) / 100;
  const showTooltip = cfg.showTooltip ?? true;
  const groupField = cfg.rawGroupByField;

  const groups: Record<string, number[]> = {};
  const degenerate = !groupField || rawRecords.length === 0;
  if (!degenerate) {
    for (const row of rawRecords) {
      const cat = String(row[groupField!] ?? "");
      const v = Number(row[key]);
      if (!Number.isFinite(v)) continue;
      (groups[cat] ??= []).push(v);
    }
  }

  const stats = data.map((d) => {
    const vals = degenerate ? [Number(d[key]) || 0] : (groups[d.name] ?? []).slice().sort((a, b) => a - b);
    if (vals.length === 0) return { name: d.name, min: 0, q1: 0, median: 0, q3: 0, max: 0, outliers: [] as number[] };
    const q1 = quantile(vals, 0.25);
    const q3 = quantile(vals, 0.75);
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    const inliers = vals.filter((v) => v >= lo && v <= hi);
    const outliers = vals.filter((v) => v < lo || v > hi);
    return {
      name: d.name,
      min: inliers.length ? inliers[0] : vals[0],
      q1,
      median: quantile(vals, 0.5),
      q3,
      max: inliers.length ? inliers[inliers.length - 1] : vals[vals.length - 1],
      outliers,
    };
  });

  const allVals = stats.flatMap((s) => [s.min, s.max, ...s.outliers]);
  const vMin = Math.min(0, ...allVals);
  const vMax = Math.max(...allVals, 1);
  const pad = (vMax - vMin) * 0.08 || 1;
  const valueDomain: [number, number] = [vMin, vMax + pad];

  const frame = cartesianFrameSnippet(data, [key], cfg.palette, {
    orientation: "vertical",
    catScaleType: "band",
    bandPadding: bandPaddingFromBarSize(cfg.barSize),
    valueDomain,
    showTooltip,
    title: cfg.title,
    fontSize: cfg.fontSize,
    xAxisTitle: cfg.xAxisTitle,
    yAxisTitle: cfg.yAxisTitle,
    titleColor: cfg.titleColor,
    axisLabelColor: cfg.axisLabelColor,
  });

  return `
${frame}

const stats = ${JSON.stringify(stats)};
const bw = catScale.bandwidth();
const boxW = Math.min(bw * 0.6, 48);

${degenerate ? `
g.append("text").attr("x", w / 2).attr("y", -6).attr("text-anchor", "middle")
  .style("font-size", "9px").style("fill", "${TEXT_DIM}")
  .text("Showing per-category totals only — load the raw dataset for true quartiles");` : ""}

const boxG = seriesG.selectAll(".box").data(stats).join("g").attr("class", "box interactive-mark");

// whiskers
boxG.append("line")
  .attr("x1", d => catScale(d.name) + bw / 2).attr("x2", d => catScale(d.name) + bw / 2)
  .attr("y1", d => valScale(d.min)).attr("y2", d => valScale(d.q1))
  .style("stroke", "${TEXT_DIM}").style("stroke-width", 1.5);
boxG.append("line")
  .attr("x1", d => catScale(d.name) + bw / 2).attr("x2", d => catScale(d.name) + bw / 2)
  .attr("y1", d => valScale(d.q3)).attr("y2", d => valScale(d.max))
  .style("stroke", "${TEXT_DIM}").style("stroke-width", 1.5);
boxG.append("line")
  .attr("x1", d => catScale(d.name) + bw / 2 - boxW * 0.25).attr("x2", d => catScale(d.name) + bw / 2 + boxW * 0.25)
  .attr("y1", d => valScale(d.min)).attr("y2", d => valScale(d.min))
  .style("stroke", "${TEXT_DIM}").style("stroke-width", 1.5);
boxG.append("line")
  .attr("x1", d => catScale(d.name) + bw / 2 - boxW * 0.25).attr("x2", d => catScale(d.name) + bw / 2 + boxW * 0.25)
  .attr("y1", d => valScale(d.max)).attr("y2", d => valScale(d.max))
  .style("stroke", "${TEXT_DIM}").style("stroke-width", 1.5);

// box (Q1-Q3)
boxG.append("rect")
  .attr("x", d => catScale(d.name) + bw / 2 - boxW / 2)
  .attr("width", boxW)
  .attr("y", d => valScale(d.q3))
  .attr("height", d => Math.max(1, valScale(d.q1) - valScale(d.q3)))
  .attr("fill", COLORS[0]).attr("opacity", ${op}).attr("stroke", "${TEXT_DIM}").attr("stroke-width", 1).attr("rx", 2);

// median line
boxG.append("line")
  .attr("x1", d => catScale(d.name) + bw / 2 - boxW / 2).attr("x2", d => catScale(d.name) + bw / 2 + boxW / 2)
  .attr("y1", d => valScale(d.median)).attr("y2", d => valScale(d.median))
  .style("stroke", "${TEXT_BRIGHT}").style("stroke-width", 2);

// outliers
boxG.each(function(d) {
  d3.select(this).selectAll(".outlier").data(d.outliers).join("circle")
    .attr("class", "outlier")
    .attr("cx", catScale(d.name) + bw / 2).attr("cy", v => valScale(v))
    .attr("r", 2.5).attr("fill", "none").attr("stroke", COLORS[0]).attr("stroke-width", 1.2);
});

${showTooltip ? `
boxG
  .on("mouseover", function(event, d) {
    d3.select(this).style("opacity", 1);
    boxG.filter(function() { return this !== event.currentTarget; }).style("opacity", 0.35);
    showTip(\`<div style="font-weight:600;margin-bottom:4px;color:${TEXT_BRIGHT};border-bottom:1px solid ${BORDER};padding-bottom:4px">\${d.name}</div>Max: <b style="color:${TEXT_BRIGHT}">\${fmt(d.max)}</b><br/>Q3: \${fmt(d.q3)}<br/>Median: <b style="color:${TEXT_BRIGHT}">\${fmt(d.median)}</b><br/>Q1: \${fmt(d.q1)}<br/>Min: <b style="color:${TEXT_BRIGHT}">\${fmt(d.min)}</b>\${d.outliers.length ? '<br/><span style="color:${TEXT_DIM}">' + d.outliers.length + ' outlier(s)</span>' : ''}\`, event);
  })
  .on("mousemove", event => tip.style("left", (event.clientX + 14) + "px").style("top", (event.clientY - 32) + "px"))
  .on("mouseout", function() {
    boxG.style("opacity", 1);
    hideTip();
  });` : ""}

window.addEventListener("message", function(e) {
  if (e.data === "export-svg") {
    const s = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([s], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "boxplot.svg"; a.click();
    URL.revokeObjectURL(url);
  }
  if (e.data === "export-csv") {
    const rows = stats.map(d => \`\${d.name},\${d.min},\${d.q1},\${d.median},\${d.q3},\${d.max}\`);
    navigator.clipboard.writeText(["name,min,q1,median,q3,max", ...rows].join("\\n")).catch(() => {});
  }
});

svg_.attr("role", "img").attr("aria-label", \`Box plot of ${key} across \${stats.length} categories\`);
`.trim();
}
