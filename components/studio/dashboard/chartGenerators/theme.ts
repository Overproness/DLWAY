// dashboard/chartGenerators/theme.ts
// Shared palette, font, and grid helpers injected into D3 chart code.

export const PALETTE = [
  "#6366f1", // indigo
  "#06b6d4", // cyan
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ef4444", // red
  "#8b5cf6", // violet
  "#ec4899", // pink
  "#3b82f6", // blue
];

export const DARK_BG   = "#0f1117";
export const PANEL_BG  = "#1e293b";
export const BORDER    = "#334155";
export const TEXT_DIM  = "#94a3b8";
export const TEXT_MED  = "#cbd5e1";
export const TEXT_BRIGHT = "#f1f5f9";
export const GRID      = "rgba(148,163,184,0.12)";
export const GRID_DASH = "rgba(148,163,184,0.15)";

/** JS snippet defining the shared palette array for use inside generated code */
export const paletteSnippet = `
const COLORS = ${JSON.stringify(PALETTE)};
`.trim();

/** Standard grid lines helper — call after axes are appended */
export const gridSnippet = (axis: "y" | "x", ticks = 5, innerSize = "w") => `
g.append("g").attr("class","grid")
  .call(d3.axis${axis === "y" ? "Left" : "Bottom"}(${axis}).ticks(${ticks}).tickSize(-${innerSize}).tickFormat(()=>""))
  .selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();
`.trim();

/** Axis style — removes domain line, styles ticks */
export const axisStyle = `
g.selectAll(".domain").remove();
g.selectAll(".tick text").style("font-size","10px").style("fill","${TEXT_DIM}");
`.trim();

/** Tooltip div snippet — injects a floating div into body */
export const tooltipDiv = `
const tip = d3.select("body").append("div")
  .style("position","fixed").style("pointer-events","none")
  .style("background","${PANEL_BG}").style("border","1px solid ${BORDER}")
  .style("border-radius","6px").style("padding","6px 10px")
  .style("font-size","11px").style("color","${TEXT_MED}")
  .style("opacity",0).style("transition","opacity .12s");
const showTip = (html, event) => {
  tip.html(html).style("opacity",1)
    .style("left",(event.clientX+12)+"px").style("top",(event.clientY-28)+"px");
};
const hideTip = () => tip.style("opacity",0);
`.trim();

/** Number formatter snippet */
export const fmtSnippet = `
const fmt = v => {
  if(v==null||isNaN(v)) return "";
  const n = +v;
  if(Math.abs(n)>=1e6) return (n/1e6).toFixed(1)+"M";
  if(Math.abs(n)>=1e3) return (n/1e3).toFixed(1)+"K";
  return n % 1 === 0 ? String(n) : n.toFixed(2);
};
`.trim();
