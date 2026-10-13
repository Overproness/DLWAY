// dashboard/chartGenerators/shared/referenceLines.ts
// Tableau/Power BI-style reference lines (constant/average/min/max, with a
// label template) and reference bands (shaded region between two computed
// values) for cartesian charts. Values are resolved at generation time (TS
// side, from the already-aggregated `data`) so the emitted D3 just draws
// pre-computed positions — no runtime stats logic duplicated per chart type.
import type { ChartDataRow } from "../types";
import { TEXT_DIM, TEXT_BRIGHT } from "./theme";

export type ReferenceStatType = "constant" | "average" | "median" | "min" | "max";

export interface ReferenceLineSpec {
  id: string;
  kind: "line" | "band";
  // line
  type?: ReferenceStatType;
  value?: number;
  // band
  fromType?: ReferenceStatType;
  fromValue?: number;
  toType?: ReferenceStatType;
  toValue?: number;
  // shared
  measureKey?: string;
  /** Label template — "{value}" is replaced with the resolved number. Lines only. */
  label?: string;
  color?: string;
}

interface ResolvedLine {
  id: string;
  kind: "line";
  value: number;
  color?: string;
  label?: string;
}
interface ResolvedBand {
  id: string;
  kind: "band";
  from: number;
  to: number;
  color?: string;
  label?: string;
}
type ResolvedMark = ResolvedLine | ResolvedBand;

function computeStat(data: ChartDataRow[], measureKey: string, type: ReferenceStatType | undefined, constant: number | undefined): number {
  if (type === "constant" || !type) return constant ?? 0;
  const values = data.map((d) => Number(d[measureKey]) || 0);
  if (values.length === 0) return 0;
  switch (type) {
    case "average":
      return values.reduce((s, v) => s + v, 0) / values.length;
    case "median": {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
    case "min":
      return Math.min(...values);
    case "max":
      return Math.max(...values);
    default:
      return 0;
  }
}

export function resolveReferenceMarks(
  data: ChartDataRow[],
  specs: ReferenceLineSpec[] | undefined,
  defaultMeasureKey: string,
): ResolvedMark[] {
  if (!specs || specs.length === 0) return [];
  return specs.map((spec) => {
    const measureKey = spec.measureKey || defaultMeasureKey;
    if (spec.kind === "band") {
      const from = computeStat(data, measureKey, spec.fromType ?? "min", spec.fromValue);
      const to = computeStat(data, measureKey, spec.toType ?? "average", spec.toValue);
      return { id: spec.id, kind: "band", from, to, color: spec.color, label: spec.label };
    }
    const value = computeStat(data, measureKey, spec.type ?? "average", spec.value);
    const rounded = Math.round(value * 100) / 100;
    // toLocaleString adds thousands separators (e.g. 71599 -> "71,599") so a label template
    // like "Average Profit: {value}" reads the way Tableau/Power BI render it, not as a raw digit run.
    const label = spec.label ? spec.label.replace("{value}", rounded.toLocaleString("en-US")) : undefined;
    return { id: spec.id, kind: "line", value, color: spec.color, label };
  });
}

/** Emits D3 code drawing resolved lines/bands. Assumes `g`, `valScale`, `w`,
 *  `h`, and `horizontal` are already in scope — call this right after
 *  cartesianFrameSnippet's frame setup and before the series marks are drawn,
 *  so bars/lines paint on top of (not under) the reference marks. */
export function referenceMarksSnippet(resolved: ResolvedMark[]): string {
  if (resolved.length === 0) return "";
  return `
const refMarks = ${JSON.stringify(resolved)};
const refG = g.append("g").attr("class", "reference-marks");
refMarks.forEach(m => {
  if (m.kind === "band") {
    const y1 = valScale(m.from), y2 = valScale(m.to);
    refG.append("rect")
      .attr("x", horizontal ? Math.min(valScale(m.from), valScale(m.to)) : 0)
      .attr("y", horizontal ? 0 : Math.min(y1, y2))
      .attr("width", horizontal ? Math.abs(valScale(m.to) - valScale(m.from)) : w)
      .attr("height", horizontal ? h : Math.abs(y2 - y1))
      .attr("fill", m.color || "${TEXT_DIM}").attr("opacity", 0.18);
    if (m.label) {
      refG.append("text")
        .attr("x", horizontal ? (valScale(m.from) + valScale(m.to)) / 2 : w - 4)
        .attr("y", horizontal ? 10 : Math.min(y1, y2) + 10)
        .attr("text-anchor", horizontal ? "middle" : "end")
        .style("font-size", "9px").style("fill", m.color || "${TEXT_DIM}")
        .text(m.label);
    }
  } else {
    const pos = valScale(m.value);
    refG.append("line")
      .attr("x1", horizontal ? pos : 0).attr("x2", horizontal ? pos : w)
      .attr("y1", horizontal ? 0 : pos).attr("y2", horizontal ? h : pos)
      .attr("stroke", m.color || "${TEXT_BRIGHT}").attr("stroke-width", 1.5).attr("stroke-dasharray", "5,3");
    if (m.label) {
      refG.append("text")
        .attr("x", horizontal ? pos + 4 : w - 4).attr("y", horizontal ? 10 : pos - 4)
        .attr("text-anchor", horizontal ? "start" : "end")
        .style("font-size", "9px").style("fill", m.color || "${TEXT_BRIGHT}")
        .text(m.label);
    }
  }
});`.trim();
}
