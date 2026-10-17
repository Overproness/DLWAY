// A profile written out, and a profile clicked: the table of what was measured (for a spreadsheet, a ticket, a report), a self-contained HTML page of it (to print to PDF or mail), and the
// filter that a click on a bar of a column's chart stands for, so the preview can show just those rows.

import type { ColumnProfile } from "../eda";
import type { FilterCondition } from "../../ml/preprocessing/types";
import { stdevOf, type StdevBasis } from "./stdev";

export type ProfileCell = string | number | null;

export const PROFILE_TABLE_COLUMNS = ["column", "kind", "rows", "missing", "missing %", "distinct", "min", "max", "mean", "median", "std dev", "skewness", "kurtosis", "most common"] as const;

const round = (n: number | null | undefined, digits = 4): number | null => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** digits) / 10 ** digits);

export interface ProfileTableOptions {
  /** Which standard deviation the "std dev" column holds (population unless asked); the heading says when it is the sample one. */
  stdev?: StdevBasis;
}

/** One row for each column, in PROFILE_TABLE_COLUMNS order. */
export function profileAsTable(profiles: readonly ColumnProfile[], options: ProfileTableOptions = {}): { headers: string[]; rows: ProfileCell[][] } {
  const basis = options.stdev ?? "population";
  const rows = profiles.map((p): ProfileCell[] => [
    p.header,
    p.kind,
    p.count,
    p.missing,
    p.count === 0 ? 0 : round((100 * p.missing) / p.count, 2),
    p.distinct,
    round(p.numeric?.min),
    round(p.numeric?.max),
    round(p.numeric?.mean),
    round(p.numeric?.median),
    p.numeric ? round(stdevOf(p.numeric, basis)) : null,
    round(p.numeric?.skewness),
    round(p.numeric?.kurtosis),
    p.categorical?.topValues[0] ? `${p.categorical.topValues[0].value} (${p.categorical.topValues[0].count})` : null,
  ]);
  return { headers: PROFILE_TABLE_COLUMNS.map((h) => (basis === "sample" && h === "std dev" ? "std dev (sample)" : h)), rows };
}

const csvCell = (v: ProfileCell): string => {
  if (v === null) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function profileToCsv(profiles: readonly ColumnProfile[], options: ProfileTableOptions = {}): string {
  const { headers, rows } = profileAsTable(profiles, options);
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const esc = (s: unknown): string => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A page that stands on its own (no scripts, no outside files): the table, a bar for how full each column is, the histogram of each number column. Print it to PDF from any browser. */
export function profileToHtml(profiles: readonly ColumnProfile[], options: { title?: string; generated?: Date } & ProfileTableOptions = {}): string {
  const title = options.title ?? "Data profile";
  const { headers, rows } = profileAsTable(profiles, options);
  const generated = (options.generated ?? new Date()).toISOString().slice(0, 16).replace("T", " ");
  const bar = (share: number) => `<div class="bar"><span style="width:${Math.round(share * 100)}%"></span></div>`;
  const head = headers.map((h) => `<th>${esc(h)}</th>`).join("") + "<th>filled</th>";
  const body = rows
    .map((r, i) => `<tr>${r.map((v, c) => `<td${typeof v === "number" ? ' class="n"' : ""}>${c === 0 ? `<b>${esc(v)}</b>` : esc(v)}</td>`).join("")}<td>${bar(profiles[i].count === 0 ? 1 : 1 - profiles[i].missing / profiles[i].count)}</td></tr>`)
    .join("");
  const histograms = profiles
    .filter((p) => p.numeric && p.numeric.histogram.length > 0)
    .map((p) => {
      const max = Math.max(...p.numeric!.histogram.map((h) => h.count), 1);
      return `<section><h3>${esc(p.header)}</h3><div class="hist">${p.numeric!.histogram.map((h) => `<div title="${esc(h.bucket)}: ${h.count}"><span style="height:${Math.round((100 * h.count) / max)}%"></span></div>`).join("")}</div></section>`;
    })
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b1f}h1{font-size:20px;margin:0 0 4px}p.meta{color:#666;margin:0 0 16px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e3e3e8;padding:4px 8px;text-align:left;white-space:nowrap}th{background:#f5f5f8;font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums}
.bar{width:80px;height:8px;background:#e8e8ee;border-radius:4px;overflow:hidden}.bar span{display:block;height:100%;background:#4f46e5}
.hists{display:flex;flex-wrap:wrap;gap:16px;margin-top:20px}section{width:200px}h3{font-size:12px;margin:0 0 4px}.hist{display:flex;align-items:flex-end;gap:2px;height:60px}.hist div{flex:1;height:100%;display:flex;align-items:flex-end}.hist span{display:block;width:100%;background:#4f46e5}
@media print{body{margin:12mm}}
</style></head><body><h1>${esc(title)}</h1><p class="meta">${profiles.length} column${profiles.length === 1 ? "" : "s"} · ${profiles[0]?.count.toLocaleString("en-US") ?? 0} rows · made ${esc(generated)}</p><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><div class="hists">${histograms}</div></body></html>`;
}

/** What a click on a bar stands for. A text column's bar is the rows with that value; a number column's bar is the rows from its bin's low edge up to (not including) its high edge,
 *  the last bin including the top. Matches how the histogram is drawn: eight equal-width bins from the smallest to the largest value. */
export function brushConditions(profile: ColumnProfile, pick: { value: string } | { bin: number }): FilterCondition[] {
  if ("value" in pick) {
    return [{ column: profile.header, operator: pick.value === "(empty)" ? "is_null" : "eq", value: pick.value === "(empty)" ? "" : pick.value }];
  }
  const n = profile.numeric;
  if (!n || n.histogram.length === 0 || pick.bin < 0 || pick.bin >= n.histogram.length) return [];
  if (n.min === n.max) return [{ column: profile.header, operator: "eq", value: String(n.min) }];
  const bins = n.histogram.length;
  const width = (n.max - n.min) / bins;
  const lo = n.min + pick.bin * width;
  const hi = n.min + (pick.bin + 1) * width;
  const last = pick.bin === bins - 1;
  return [
    { column: profile.header, operator: "gte", value: String(lo) },
    { column: profile.header, operator: last ? "lte" : "lt", value: String(last ? n.max : hi) },
  ];
}

/** The Filter rows step a click on a bar makes: keep the rows of that bar. */
export function brushStepParams(profile: ColumnProfile, pick: { value: string } | { bin: number }): { conditions: FilterCondition[]; logic: "AND"; action: "keep" } | null {
  const conditions = brushConditions(profile, pick);
  return conditions.length === 0 ? null : { conditions, logic: "AND", action: "keep" };
}
