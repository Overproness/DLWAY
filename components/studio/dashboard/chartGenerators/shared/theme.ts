  // dashboard/chartGenerators/theme.ts
  // Shared palette, font, and grid helpers injected into D3 chart code.

export const DEFAULT_PALETTE = [
  "#6366f1","#06b6d4","#10b981","#f59e0b",
  "#ef4444","#8b5cf6","#ec4899","#3b82f6",
];

export const DARK_BG    = "#0f1117";
export const PANEL_BG   = "#1e293b";
export const BORDER     = "#334155";
export const TEXT_DIM   = "#94a3b8";
export const TEXT_MED   = "#cbd5e1";
export const TEXT_BRIGHT = "#f1f5f9";
export const GRID_DASH  = "rgba(148,163,184,0.15)";

export function paletteSnippet(custom?: string[]): string {
  const colors = custom && custom.length > 0 ? custom : DEFAULT_PALETTE;
  return `const COLORS = ${JSON.stringify(colors)};`;
}

export const fmtSnippet = `
const fmt = v => {
  if(v==null||isNaN(v)) return "";
  const n = +v;
  if(Math.abs(n)>=1e6) return (n/1e6).toFixed(1)+"M";
  if(Math.abs(n)>=1e3) return (n/1e3).toFixed(1)+"K";
  return n % 1 === 0 ? String(n) : n.toFixed(2);
};`.trim();

export const tooltipDiv = `
const tip = d3.select("body").append("div")
  .attr("class","d3-tooltip")
  .style("position","fixed").style("pointer-events","none")
  .style("background","${PANEL_BG}").style("border","1px solid ${BORDER}")
  .style("border-radius","6px").style("padding","6px 10px")
  .style("font-size","11px").style("color","${TEXT_MED}")
  .style("opacity",0).style("transition","opacity .12s");
const showTip = (html, event) => {
  tip.html(html).style("opacity",1)
    .style("left",(event.clientX+14)+"px").style("top",(event.clientY-32)+"px");
};
const hideTip = () => tip.style("opacity",0);`.trim();

/**
 * Emits a cross-filter (click) or drill-through (right-click) request up to
 * Dashboard.tsx, which resolves it against page/widget state (see
 * effectiveConditionsFor / the message listener in Dashboard.tsx). No-ops
 * silently if there's no bound dimension to filter by. When `urlAction` is
 * set, a click opens the templated URL (via the parent window, since the
 * chart iframe's sandbox has no allow-popups) instead of cross-filtering —
 * right-click/drill-through is unaffected.
 */
export function crossFilterEmitSnippet(
  rawGroupByField: string | null | undefined,
  widgetId: string | undefined,
  urlAction?: string | null,
): string {
  return `
function __dlwayEmit(kind, value) {
  ${urlAction ? `
  if (kind === "cross-filter") {
    const url = ${JSON.stringify(urlAction)}.replace("{field}", encodeURIComponent(value));
    window.parent.postMessage({ source: "dlway-chart", type: "url-action", url, widgetId: ${JSON.stringify(widgetId ?? null)} }, "*");
    return;
  }` : ""}
  ${rawGroupByField ? `
  window.parent.postMessage({ source: "dlway-chart", type: kind, field: ${JSON.stringify(rawGroupByField)}, value, widgetId: ${JSON.stringify(widgetId ?? null)} }, "*");
  ` : "/* no bound dimension — cross-filter/drill-through unavailable */"}
}`.trim();
}

/** Centered title text for chart types that build their own custom SVG (not the shared cartesian frame). */
export function titleSnippet(title: string | undefined, fontSize = 10, color?: string): string {
  const t = title?.trim();
  if (!t) return "";
  return `
svg_.append("text").attr("x", svgWidth / 2).attr("y", 16).attr("text-anchor", "middle")
  .style("font-size", "${fontSize + 2}px").style("font-weight", "600").style("fill", "${color?.trim() || TEXT_BRIGHT}")
  .text(${JSON.stringify(t)});`.trim();
}