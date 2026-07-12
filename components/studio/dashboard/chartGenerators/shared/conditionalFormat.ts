// dashboard/chartGenerators/shared/conditionalFormat.ts
// Cell background rules for table/matrix/highlight-table — Power BI's
// "Conditional formatting" on a Values-well field. Every rule leaves
// missing/blank cells unformatted (Lab 10's "missing data should not be
// formatted"). Emits a `colorForCell(key, value)` JS function the caller
// applies to each `<td>`'s background.
export type ConditionalFormatRule = "none" | "sign" | "gradient" | "threshold" | "percentile";

export interface ConditionalFormatConfig {
  rule: ConditionalFormatRule;
  /** "threshold": ascending cutoffs; N cutoffs -> N+1 color buckets. */
  thresholds?: number[];
  /** Bucket colors — meaning depends on rule (see buildConditionalFormatColors' callers). */
  colors?: string[];
}

export function conditionalFormatSnippet(
  config: ConditionalFormatConfig | undefined,
  dataVar = "data",
  keysVar = "keys",
): string {
  const rule = config?.rule ?? "none";

  if (rule === "none") {
    return `const colorForCell = (k, v) => "";`;
  }

  if (rule === "sign") {
    const [neg, pos] = config?.colors ?? ["#b91c1c", "#15803d"];
    return `
const colorForCell = (k, v) => {
  if (v === null || v === undefined || v === "") return "";
  const n = +v;
  if (isNaN(n) || n === 0) return "";
  return n > 0 ? "${pos}" : "${neg}";
};`.trim();
  }

  if (rule === "gradient") {
    return `
const __cfExtent = {};
${keysVar}.forEach(k => { __cfExtent[k] = d3.extent(${dataVar}, d => +d[k] || 0); });
const __cfGradient = d3.interpolateRgbBasis(COLORS);
const colorForCell = (k, v) => {
  if (v === null || v === undefined || v === "") return "";
  const [lo, hi] = __cfExtent[k] || [0, 1];
  const t = hi > lo ? ((+v || 0) - lo) / (hi - lo) : 0.5;
  return __cfGradient(t);
};`.trim();
  }

  if (rule === "threshold") {
    const thresholds = config?.thresholds ?? [0];
    const colors = config?.colors ?? ["#b91c1c", "#d97706", "#15803d"];
    return `
const __cfThresholds = ${JSON.stringify(thresholds)};
const __cfColors = ${JSON.stringify(colors)};
const colorForCell = (k, v) => {
  if (v === null || v === undefined || v === "") return "";
  const n = +v;
  if (isNaN(n)) return "";
  let bucket = 0;
  for (let i = 0; i < __cfThresholds.length; i++) { if (n >= __cfThresholds[i]) bucket = i + 1; }
  return __cfColors[Math.min(bucket, __cfColors.length - 1)];
};`.trim();
  }

  // percentile — 25th/75th split into low/mid/high buckets
  const colors = config?.colors ?? ["#b91c1c", "#d97706", "#15803d"];
  return `
const __cfAllVals = ${keysVar}.flatMap(k => ${dataVar}.map(d => +d[k]).filter(v => !isNaN(v))).sort((a,b)=>a-b);
const __cfPct = (p) => {
  if (__cfAllVals.length === 0) return 0;
  const idx = (__cfAllVals.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return lo === hi ? __cfAllVals[lo] : __cfAllVals[lo] + (__cfAllVals[hi] - __cfAllVals[lo]) * (idx - lo);
};
const __cfP25 = __cfPct(0.25), __cfP75 = __cfPct(0.75);
const __cfColors = ${JSON.stringify(colors)};
const colorForCell = (k, v) => {
  if (v === null || v === undefined || v === "") return "";
  const n = +v;
  if (isNaN(n)) return "";
  if (n < __cfP25) return __cfColors[0];
  if (n > __cfP75) return __cfColors[2];
  return __cfColors[1];
};`.trim();
}
