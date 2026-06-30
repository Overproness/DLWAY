import { paletteSnippet, fmtSnippet, tooltipDiv, TEXT_DIM, TEXT_BRIGHT, GRID_DASH, PANEL_BG, BORDER } from "../shared/theme";
import { gridLinesSnippet, rotateXLabels } from "../shared/axis";
import type { ChartDataRow } from "../types";
import type { LineChartConfig } from "./types";

export function buildLineCode(data: ChartDataRow[], cfg: LineChartConfig): string {
  const keys = cfg.measureKeys.slice(0, 4);
  const op = (cfg.opacity ?? 90) / 100;
  const showLabels = cfg.showLabels ?? false;
  const showTooltip = cfg.showTooltip ?? true;
  const smoothing = cfg.smoothing ?? 0.5;

  // Compute bottom margin from label length — done at code-gen time
  const maxLabelLen = Math.max(...data.map(d => String(d.name ?? "").length), 4);
  const willRotate = data.length > 8;
  // rotated labels need more vertical room proportional to text length
  const bottomMargin = willRotate ? Math.min(20 + maxLabelLen * 5, 110) : 48;

  // Minimum px per category so labels are never squished
  const MIN_COL_PX = 42;

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
${showTooltip ? tooltipDiv : "const showTip=()=>{}; const hideTip=()=>{}; const tip={style:()=>tip};"}

const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};
const op = ${op};

// ── layout ─────────────────────────────────────────────────────────────────
const marginTop = 28;
const marginRight = keys.length > 1 ? 24 : 16;
const marginBottom = ${bottomMargin};
const marginLeft = 58;

// Tableau-style: if data is wide, expand SVG beyond container and let parent scroll
const minWidth = data.length * ${MIN_COL_PX} + marginLeft + marginRight;
const svgWidth = Math.max(width, minWidth);
const svgHeight = height;

// Write explicit size on SVG so scroll container measures it correctly
d3.select(svg).attr("width", svgWidth).attr("height", svgHeight);

const w = svgWidth - marginLeft - marginRight;
const h = svgHeight - marginTop - marginBottom;

const svg_ = d3.select(svg);
svg_.selectAll("*").remove(); // clear before redraw (ResizeObserver calls render() again)
const g = svg_.append("g").attr("transform", \`translate(\${marginLeft},\${marginTop})\`);

// ── scales ──────────────────────────────────────────────────────────────────
const x = d3.scalePoint().domain(data.map(d => d.name)).range([0, w]).padding(0.4);
const allVals = data.flatMap(d => keys.map(k => +d[k] || 0)).filter(v => !isNaN(v));
const yMin = d3.min(allVals) ?? 0;
const yMax = d3.max(allVals) ?? 1;
const yPad = (yMax - yMin) * 0.12 || 1;
const y = d3.scaleLinear().domain([Math.min(0, yMin - yPad), yMax + yPad]).nice().range([h, 0]);

// ── grid ────────────────────────────────────────────────────────────────────
${gridLinesSnippet(5)}

// ── x-axis ──────────────────────────────────────────────────────────────────
const xAxisG = g.append("g")
  .attr("transform", \`translate(0,\${h})\`)
  .call(d3.axisBottom(x).tickSize(0));
xAxisG.select(".domain").remove();
xAxisG.selectAll("text")
  .style("font-size", "10px")
  .style("fill", "${TEXT_DIM}")
  .attr("dy", "1.2em");

// Rotate when crowded — threshold: data points > 8 OR label text wider than slot
const slotPx = w / data.length;
const longestLabel = d3.max(data, d => String(d.name).length) ?? 0;
const approxLabelPx = longestLabel * 6.5; // ~6.5px per char at 10px font
if (data.length > 8 || approxLabelPx > slotPx) {
  xAxisG.selectAll("text")
    .attr("transform", "rotate(-35)")
    .attr("text-anchor", "end")
    .attr("dx", "-0.5em")
    .attr("dy", "0.5em");
}

// ── y-axis ──────────────────────────────────────────────────────────────────
const yAxisG = g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt));
yAxisG.select(".domain").remove();
yAxisG.selectAll("text").style("font-size", "10px").style("fill", "${TEXT_DIM}");

// Sticky y-axis: clip lines/dots but keep y-axis visible when scrolling
// (Works because the y-axis g is positioned at x=0 inside the transformed group)
// A clipPath constrains series drawing to the plot area only
svg_.append("defs").append("clipPath").attr("id", "plot-clip")
  .append("rect").attr("width", w).attr("height", h + 2).attr("y", -1);

// ── zero baseline ────────────────────────────────────────────────────────────
if (yMin < 0) {
  g.append("line")
    .attr("x1", 0).attr("x2", w)
    .attr("y1", y(0)).attr("y2", y(0))
    .style("stroke", "${GRID_DASH}").style("stroke-width", "1");
}

// ── series group (clipped) ────────────────────────────────────────────────────
const seriesG = g.append("g").attr("clip-path", "url(#plot-clip)");

// ── line + area generator ─────────────────────────────────────────────────────
const lineGen = d3.line()
  .defined(d => !isNaN(d._v))
  .x(d => x(d.name))
  .y(d => y(d._v))
  .curve(d3.curveCatmullRom.alpha(${smoothing}));

const areaGen = d3.area()
  .defined(d => !isNaN(d._v))
  .x(d => x(d.name))
  .y0(h).y1(d => y(d._v))
  .curve(d3.curveCatmullRom.alpha(${smoothing}));

// ── series ────────────────────────────────────────────────────────────────────
keys.forEach((k, i) => {
  const color = COLORS[i % COLORS.length];
  const pts = data.map(d => ({ name: d.name, _v: +d[k] || 0 }));
  seriesG.append("path").datum(pts).attr("d", areaGen)
    .attr("fill", color)
    .attr("fill-opacity", keys.length === 1 ? 0.12 : 0.06);
  seriesG.append("path").datum(pts).attr("fill", "none")
    .attr("stroke", color).attr("stroke-width", 2)
    .attr("stroke-linejoin", "round").attr("stroke-linecap", "round")
    .attr("opacity", op).attr("d", lineGen);
});

// ── dots ──────────────────────────────────────────────────────────────────────
keys.forEach((k, i) => {
  const color = COLORS[i % COLORS.length];
  const pts = data.map(d => ({ name: d.name, _v: +d[k] || 0, _k: k, _i: i }));

  const dots = seriesG.selectAll(\`.dot-\${i}\`)
    .data(pts.filter(d => !isNaN(d._v)))
    .join("circle")
    .attr("class", \`dot-series interactive-mark\`)
    .attr("cx", d => x(d.name))
    .attr("cy", d => y(d._v))
    .attr("r", 3.5)
    .attr("fill", color)
    .attr("stroke", "#0f1117").attr("stroke-width", 1.5)
    .attr("opacity", op);

  ${showTooltip ? `
  dots
    .on("mouseover", function(event, d) {
      d3.select(this).raise().attr("r", 6).attr("stroke-width", 2.5);
      seriesG.selectAll(".interactive-mark")
        .filter(function() { return this !== event.currentTarget; })
        .attr("opacity", 0.2);
      const row = data.find(r => r.name === d.name);
      const rows = keys.map((kk, ii) =>
        \`<span style="display:inline-flex;align-items:center;gap:5px">
          <span style="width:8px;height:8px;border-radius:50%;background:\${COLORS[ii % COLORS.length]};display:inline-block"></span>
          <span style="color:${TEXT_DIM}">\${kk}</span>
          <span style="color:${TEXT_BRIGHT};font-weight:600">\${fmt(+(row?.[kk] ?? 0))}</span>
        </span>\`
      ).join("<br/>");
      showTip(
        \`<div style="font-weight:600;margin-bottom:6px;color:${TEXT_BRIGHT};border-bottom:1px solid ${BORDER};padding-bottom:4px">\${d.name}</div>\${rows}\`,
        event
      );
    })
    .on("mousemove", event => {
      tip.style("left", (event.clientX + 14) + "px").style("top", (event.clientY - 32) + "px");
    })
    .on("mouseout", function() {
      d3.select(this).attr("r", 3.5).attr("stroke-width", 1.5);
      seriesG.selectAll(".interactive-mark").attr("opacity", op);
      hideTip();
    });
  ` : ""}
});

// ── click selection ───────────────────────────────────────────────────────────
let selectedName = null;
const mergedDots = seriesG.selectAll(".interactive-mark");
mergedDots.on("click", function(event, d) {
  event.stopPropagation();
  if (selectedName === d.name) {
    selectedName = null;
    mergedDots.attr("stroke", "#0f1117").attr("r", 3.5).attr("stroke-width", 1.5);
  } else {
    selectedName = d.name;
    mergedDots.attr("stroke", "#0f1117").attr("r", 3.5).attr("stroke-width", 1.5);
    mergedDots.filter(dd => dd.name === d.name)
      .attr("stroke", "${TEXT_BRIGHT}").attr("stroke-width", 2.5).attr("r", 5.5);
  }
});
svg_.on("click.deselect", () => {
  selectedName = null;
  mergedDots.attr("stroke", "#0f1117").attr("r", 3.5).attr("stroke-width", 1.5);
});

// ── crosshair ─────────────────────────────────────────────────────────────────
const crossV = g.append("line")
  .attr("y1", 0).attr("y2", h)
  .style("stroke", "${GRID_DASH}").style("stroke-width", "1")
  .style("stroke-dasharray", "4,3").style("opacity", 0)
  .style("pointer-events", "none");

// Invisible wide overlay BEHIND the dots for crosshair only — pointer-events none on dots handles tooltips
const overlayRect = g.insert("rect", ":first-child")
  .attr("width", w).attr("height", h)
  .attr("fill", "none").style("pointer-events", "all")
  .on("mousemove", function(event) {
    const [mx] = d3.pointer(event);
    const xVals = data.map(d => x(d.name));
    const closest = xVals.reduce((a, b) => Math.abs(b - mx) < Math.abs(a - mx) ? b : a);
    crossV.attr("x1", closest).attr("x2", closest).style("opacity", 1);
  })
  .on("mouseleave", () => crossV.style("opacity", 0));

// ── value labels ──────────────────────────────────────────────────────────────
${showLabels ? `
keys.forEach((k, i) => {
  const pts = data.map(d => ({ name: d.name, _v: +d[k] || 0 }));
  seriesG.selectAll(\`.lbl-\${i}\`).data(pts).join("text")
    .attr("class", \`lbl-\${i}\`)
    .attr("x", d => x(d.name))
    .attr("y", d => y(d._v) - 9)
    .attr("text-anchor", "middle")
    .style("font-size", "9px").style("fill", "${TEXT_DIM}")
    .text(d => fmt(d._v));
});` : ""}

// ── keyboard navigation ───────────────────────────────────────────────────────
let focusIdx = -1;
const focusRing = g.append("circle")
  .attr("r", 9).attr("fill", "none")
  .attr("stroke", "${TEXT_BRIGHT}").attr("stroke-width", 1.5)
  .attr("stroke-dasharray", "3,2").style("opacity", 0).style("pointer-events", "none");

d3.select(window).on("keydown.line", function(event) {
  if (!["ArrowLeft", "ArrowRight", "Escape"].includes(event.key)) return;
  event.preventDefault();
  if (event.key === "Escape") { focusIdx = -1; focusRing.style("opacity", 0); hideTip(); return; }
  focusIdx = event.key === "ArrowRight"
    ? Math.min(focusIdx + 1, data.length - 1)
    : Math.max(focusIdx - 1, 0);
  if (focusIdx < 0) focusIdx = 0;
  const d = data[focusIdx];
  const cx = x(d.name), cy = y(+d[keys[0]] || 0);
  focusRing.attr("cx", cx).attr("cy", cy).style("opacity", 1);
  const rows = keys.map((k, i) => \`<span style="color:\${COLORS[i % COLORS.length]}">\${k}</span>: \${fmt(+d[k] || 0)}\`).join("<br/>");
  tip.html(\`<div style="font-weight:600;color:${TEXT_BRIGHT}">\${d.name}</div>\${rows}\`)
    .style("opacity", 1)
    .style("left", (cx + marginLeft + 14) + "px")
    .style("top", (cy + marginTop - 40) + "px");
});

// ── legend ────────────────────────────────────────────────────────────────────
if (keys.length > 1) {
  const leg = svg_.append("g").attr("transform", \`translate(\${marginLeft}, 10)\`);
  keys.forEach((k, i) => {
    const lg = leg.append("g").attr("transform", \`translate(\${i * 110}, 0)\`);
    lg.append("line").attr("x1", 0).attr("y1", 5).attr("x2", 16).attr("y2", 5)
      .attr("stroke", COLORS[i % COLORS.length]).attr("stroke-width", 2);
    lg.append("circle").attr("cx", 8).attr("cy", 5).attr("r", 3)
      .attr("fill", COLORS[i % COLORS.length]).attr("stroke", "#0f1117").attr("stroke-width", 1);
    lg.append("text").attr("x", 20).attr("y", 9)
      .style("font-size", "10px").style("fill", "${TEXT_DIM}").text(k);
  });
}

// ── export listener ───────────────────────────────────────────────────────────
window.addEventListener("message", function(e) {
  if (e.data === "export-svg") {
    const s = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([s], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "line-chart.svg"; a.click();
    URL.revokeObjectURL(url);
  }
  if (e.data === "export-csv") {
    const headers = ["name", ...keys];
    const rows = data.map(d => headers.map(h => d[h] ?? '').join(","));
    navigator.clipboard.writeText([headers.join(","), ...rows].join("\\n")).catch(() => {});
  }
});

// ── a11y ──────────────────────────────────────────────────────────────────────
svg_.attr("role", "img")
  .attr("aria-label", \`Line chart with \${keys.length} series, \${data.length} points\`);
`.trim();
}