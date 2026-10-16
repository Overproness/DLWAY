import { fmtSnippet, paletteSnippet, TEXT_DIM, TEXT_BRIGHT, BORDER, PANEL_BG, crossFilterEmitSnippet } from "../shared/theme";
import { htmlRootSnippet } from "../shared/html";
import { conditionalFormatSnippet } from "../shared/conditionalFormat";
import { applySortOrder, applyColumnSortOrder } from "../shared/dataOps";
import type { ChartDataRow } from "../types";
import type { MatrixChartConfig } from "./types";

export function buildMatrixCode(data: ChartDataRow[], cfg: MatrixChartConfig): string {
  let keys = cfg.measureKeys.slice(0, 10);
  if (keys.length === 0) return `// Matrix needs at least one measure`;
  const showTotals = cfg.showTotals !== false;
  // A Total across a row adds the row's values together, which only means something for sums and counts: not for an average next to a count.
  const showRowTotal = showTotals && keys.length > 1 && cfg.totals?.additive !== false;

  // Row axis order — "axis-asc"/"axis-desc" sorts rows by name (e.g.
  // Continent); "asc"/"desc" sorts by the row total across all columns.
  data = applySortOrder(data, keys, cfg.sortOrder, cfg.customSortValues);
  // Column axis order — independent of the row order above (e.g. sort the
  // pivoted Year columns ascending while rows stay alphabetical).
  keys = applyColumnSortOrder(keys, data, cfg.columnSortOrder, cfg.customColumnSortValues);

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};
const showRowTotal = ${showRowTotal};
const showTotals = ${showTotals};
const labels = ${JSON.stringify(cfg.measureLabels ?? {})};
// The Total row as worked out over every row of each column (an average of a column is not the sum of its rows' averages); null shows nothing.
const givenTotals = ${JSON.stringify(cfg.totals?.values ?? null)};
${conditionalFormatSnippet(cfg.conditionalFormat)}
${crossFilterEmitSnippet(cfg.rawGroupByField, cfg.widgetId, cfg.urlAction)}

${htmlRootSnippet}
root.style.height = "100%";
root.style.overflow = "auto";
root.style.fontFamily = "ui-sans-serif, system-ui, sans-serif";
root.style.fontSize = "11px";

const tableEl = document.createElement("table");
tableEl.style.width = "100%";
tableEl.style.borderCollapse = "collapse";
root.appendChild(tableEl);

const thead = document.createElement("thead");
const headRow = document.createElement("tr");
["", ...keys, ...(showRowTotal ? ["Total"] : [])].forEach((col, i) => {
  const th = document.createElement("th");
  th.textContent = i >= 1 && i <= keys.length ? (labels[col] ?? col) : col;
  th.style.position = "sticky";
  th.style.top = "0";
  th.style.background = "${PANEL_BG}";
  th.style.textAlign = i === 0 ? "left" : "right";
  th.style.padding = "6px 10px";
  th.style.borderBottom = "2px solid ${BORDER}";
  th.style.color = "${TEXT_DIM}";
  if (showRowTotal && col === "Total") th.style.fontWeight = "700";
  headRow.appendChild(th);
});
thead.appendChild(headRow);
tableEl.appendChild(thead);

const tbody = document.createElement("tbody");
const colTotals = keys.map(k => givenTotals ? (givenTotals[k] ?? null) : d3.sum(data, d => +d[k] || 0));
const grandTotal = d3.sum(colTotals, t => t || 0);

data.forEach((d, i) => {
  const tr = document.createElement("tr");
  tr.style.background = i % 2 === 0 ? "transparent" : "rgba(148,163,184,0.04)";
  tr.style.transition = "opacity .1s";
  const restBg = i % 2 === 0 ? "transparent" : "rgba(148,163,184,0.04)";
  // Highlight action: hovering one row (e.g. a Segment) tints it and dims every other row,
  // so its full set of related column values (e.g. sub-categories) stand out together.
  tr.addEventListener("mouseover", () => {
    tbody.querySelectorAll("tr").forEach(r => { r.style.opacity = r === tr ? "1" : "0.35"; });
    tr.style.background = "rgba(99,102,241,0.12)";
  });
  tr.addEventListener("mouseout", () => {
    tbody.querySelectorAll("tr").forEach(r => { r.style.opacity = "1"; });
    tr.style.background = restBg;
  });
  tr.style.cursor = "pointer";
  tr.addEventListener("click", () => {
    __dlwayEmit(${cfg.drillDownEnabled ? `"drilldown"` : `"cross-filter"`}, d.name);
  });

  const nameTd = document.createElement("td");
  nameTd.textContent = d.name;
  nameTd.style.padding = "5px 10px";
  nameTd.style.borderBottom = "1px solid rgba(148,163,184,0.08)";
  nameTd.style.color = "${TEXT_BRIGHT}";
  nameTd.style.fontWeight = "600";
  tr.appendChild(nameTd);

  let rowTotal = 0;
  keys.forEach(k => {
    const v = d[k];
    rowTotal += +v || 0;
    const td = document.createElement("td");
    td.textContent = fmt(+v || 0);
    td.style.padding = "5px 10px";
    td.style.textAlign = "right";
    td.style.borderBottom = "1px solid rgba(148,163,184,0.08)";
    const bg = colorForCell(k, v, d);
    td.style.background = bg;
    td.style.color = bg ? (d3.lab(bg).l > 60 ? "#0f1117" : "${TEXT_BRIGHT}") : "${TEXT_DIM}";
    tr.appendChild(td);
  });
  if (showRowTotal) {
    const td = document.createElement("td");
    td.textContent = fmt(rowTotal);
    td.style.padding = "5px 10px";
    td.style.textAlign = "right";
    td.style.borderBottom = "1px solid rgba(148,163,184,0.08)";
    td.style.color = "${TEXT_BRIGHT}";
    td.style.fontWeight = "600";
    tr.appendChild(td);
  }
  tbody.appendChild(tr);
});
tableEl.appendChild(tbody);

// grand total row (+ grand total column, when row totals are shown)
const tfoot = document.createElement("tfoot");
const totalRow = document.createElement("tr");
totalRow.style.borderTop = "2px solid ${BORDER}";
const totalLabelTd = document.createElement("td");
totalLabelTd.textContent = "Total";
totalLabelTd.style.padding = "6px 10px";
totalLabelTd.style.fontWeight = "700";
totalLabelTd.style.color = "${TEXT_BRIGHT}";
totalRow.appendChild(totalLabelTd);
colTotals.forEach(t => {
  const td = document.createElement("td");
  td.textContent = t === null ? "" : fmt(t);
  td.style.padding = "6px 10px";
  td.style.textAlign = "right";
  td.style.fontWeight = "700";
  td.style.color = "${TEXT_BRIGHT}";
  totalRow.appendChild(td);
});
if (showRowTotal) {
  const td = document.createElement("td");
  td.textContent = fmt(grandTotal);
  td.style.padding = "6px 10px";
  td.style.textAlign = "right";
  td.style.fontWeight = "700";
  td.style.color = "${TEXT_BRIGHT}";
  totalRow.appendChild(td);
}
if (showTotals) {
  tfoot.appendChild(totalRow);
  tableEl.appendChild(tfoot);
}
`.trim();
}
