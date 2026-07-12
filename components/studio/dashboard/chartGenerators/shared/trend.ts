// dashboard/chartGenerators/shared/trend.ts
// Trend line (linear regression), moving average, and a naive linear forecast
// with a ± stdev confidence band — all computed at generation time (TS side,
// plain least-squares over the already-aggregated `data`), matching how
// applySortOrder pre-computes rather than emitting runtime stats logic.
import type { ChartDataRow } from "../types";
import { TEXT_DIM } from "./theme";

function linearRegression(values: number[]): { slope: number; intercept: number } {
  const n = values.length;
  if (n === 0) return { slope: 0, intercept: 0 };
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (values[i] - yMean);
    den += (i - xMean) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  return { slope, intercept };
}

/** Trend-line values, one per data point, aligned to the same x positions. */
export function computeTrendLine(data: ChartDataRow[], measureKey: string): number[] {
  const values = data.map((d) => Number(d[measureKey]) || 0);
  const { slope, intercept } = linearRegression(values);
  return values.map((_, i) => slope * i + intercept);
}

/** Rolling-window mean, one per data point (window shrinks at the start). */
export function computeMovingAverage(data: ChartDataRow[], measureKey: string, window: number): number[] {
  const values = data.map((d) => Number(d[measureKey]) || 0);
  return values.map((_, i) => {
    const start = Math.max(0, i - window + 1);
    const slice = values.slice(start, i + 1);
    return slice.reduce((s, v) => s + v, 0) / slice.length;
  });
}

export interface ForecastResult {
  values: number[]; // one per forecast period
  lo: number[];
  hi: number[];
}

/** Naive linear extrapolation of the last N points ± 1 stdev of residuals. */
export function computeForecast(data: ChartDataRow[], measureKey: string, periods: number): ForecastResult {
  const values = data.map((d) => Number(d[measureKey]) || 0);
  const { slope, intercept } = linearRegression(values);
  const n = values.length;
  const residuals = values.map((v, i) => v - (slope * i + intercept));
  const variance = residuals.reduce((s, r) => s + r * r, 0) / (n || 1);
  const stdev = Math.sqrt(variance);
  const fVals: number[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  for (let i = 1; i <= periods; i++) {
    const idx = n - 1 + i;
    const v = slope * idx + intercept;
    fVals.push(v);
    lo.push(v - stdev);
    hi.push(v + stdev);
  }
  return { values: fVals, lo, hi };
}

/** Emits D3 code drawing a dashed overlay line for pre-computed values aligned
 *  to the existing `x`/`y` scales and `data` array (trend line / moving avg). */
export function overlayLineSnippet(varName: string, values: number[], color: string, label: string): string {
  return `
{
  const ${varName} = ${JSON.stringify(values)};
  const pts = data.map((d, i) => ({ name: d.name, v: ${varName}[i] }));
  const gen = d3.line().x(d => x(d.name)).y(d => y(d.v)).curve(d3.curveMonotoneX);
  g.append("path").datum(pts).attr("fill", "none")
    .attr("stroke", "${color}").attr("stroke-width", 2).attr("stroke-dasharray", "6,3")
    .attr("opacity", 0.85).attr("d", gen);
  if (pts.length) {
    const last = pts[pts.length - 1];
    g.append("text").attr("x", x(last.name) + 6).attr("y", y(last.v))
      .style("font-size", "9px").style("fill", "${color}").text(${JSON.stringify(label)});
  }
}`.trim();
}

/** Emits D3 code drawing a forecast continuation (dashed line + shaded band)
 *  past the last real data point, using the point scale's step size to place
 *  synthetic positions beyond the domain — doesn't touch the real series/x
 *  domain, so it can't regress any existing line-chart behavior. Caller must
 *  have widened `w`/`svgWidth` to leave room (see line/render.ts). */
export function forecastOverlaySnippet(forecast: ForecastResult, color: string): string {
  if (forecast.values.length === 0) return "";
  return `
{
  const fVals = ${JSON.stringify(forecast.values)};
  const fLo = ${JSON.stringify(forecast.lo)};
  const fHi = ${JSON.stringify(forecast.hi)};
  const lastReal = data[data.length - 1];
  const step = x.step();
  const baseX = x(lastReal.name);
  const baseY = y(+lastReal[keys[0]] || 0);
  const fPoints = fVals.map((v, i) => ({ px: baseX + step * (i + 1), v, lo: fLo[i], hi: fHi[i] }));
  const bandArea = d3.area()
    .x(d => d.px).y0(d => y(d.lo)).y1(d => y(d.hi)).curve(d3.curveMonotoneX);
  g.append("path")
    .datum([{ px: baseX, v: +lastReal[keys[0]] || 0, lo: +lastReal[keys[0]] || 0, hi: +lastReal[keys[0]] || 0 }, ...fPoints])
    .attr("fill", "${color}").attr("opacity", 0.12).attr("d", bandArea);
  const fLine = d3.line().x(d => d.px).y(d => y(d.v)).curve(d3.curveMonotoneX);
  g.append("path")
    .datum([{ px: baseX, v: baseY !== undefined ? +lastReal[keys[0]] || 0 : 0 }, ...fPoints])
    .attr("fill", "none").attr("stroke", "${color}").attr("stroke-width", 2)
    .attr("stroke-dasharray", "4,3").attr("d", fLine);
  g.selectAll(".forecast-dot").data(fPoints).join("circle")
    .attr("class", "forecast-dot")
    .attr("cx", d => d.px).attr("cy", d => y(d.v)).attr("r", 3)
    .attr("fill", "${color}").attr("stroke", "#0f1117").attr("stroke-width", 1);
  g.append("text").attr("x", baseX).attr("y", 12)
    .style("font-size", "9px").style("fill", "${TEXT_DIM}").text("Forecast →");
}`.trim();
}
