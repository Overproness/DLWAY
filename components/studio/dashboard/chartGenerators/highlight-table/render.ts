import { paletteSnippet, fmtSnippet, TEXT_DIM, TEXT_BRIGHT, BORDER, PANEL_BG } from "../shared/theme";
import { htmlRootSnippet } from "../shared/html";
import type { ChartDataRow } from "../types";
import type { HighlightTableChartConfig } from "./types";

export function buildHighlightTableCode(data: ChartDataRow[], cfg: HighlightTableChartConfig): string {
  const keys = cfg.measureKeys.slice(0, 10);
  if (keys.length === 0) return `// Highlight table needs at least one measure`;

  return `
${paletteSnippet(cfg.palette)}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};

${htmlRootSnippet}
root.style.height = "100%";
root.style.overflow = "auto";
root.style.fontFamily = "ui-sans-serif, system-ui, sans-serif";
root.style.fontSize = "11px";

const colExtent = {};
keys.forEach(k => { colExtent[k] = d3.extent(data, d => +d[k] || 0); });
const gradient = d3.interpolateRgbBasis(COLORS);
const colorFor = (k, v) => {
  const [lo, hi] = colExtent[k];
  const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
  return gradient(t);
};
const textColorFor = (k, v) => (d3.lab(colorFor(k, v)).l > 60 ? "#0f1117" : "${TEXT_BRIGHT}");

const tableEl = document.createElement("table");
tableEl.style.width = "100%";
tableEl.style.borderCollapse = "collapse";
root.appendChild(tableEl);

const thead = document.createElement("thead");
const headRow = document.createElement("tr");
["", ...keys].forEach((col, i) => {
  const th = document.createElement("th");
  th.textContent = col;
  th.style.position = "sticky";
  th.style.top = "0";
  th.style.background = "${PANEL_BG}";
  th.style.textAlign = i === 0 ? "left" : "right";
  th.style.padding = "6px 10px";
  th.style.borderBottom = "1px solid ${BORDER}";
  th.style.color = "${TEXT_DIM}";
  headRow.appendChild(th);
});
thead.appendChild(headRow);
tableEl.appendChild(thead);

const tbody = document.createElement("tbody");
data.forEach(d => {
  const tr = document.createElement("tr");
  const nameTd = document.createElement("td");
  nameTd.textContent = d.name;
  nameTd.style.padding = "5px 10px";
  nameTd.style.color = "${TEXT_BRIGHT}";
  nameTd.style.fontWeight = "600";
  nameTd.style.whiteSpace = "nowrap";
  tr.appendChild(nameTd);

  keys.forEach(k => {
    const v = +d[k] || 0;
    const td = document.createElement("td");
    td.textContent = fmt(v);
    td.style.padding = "5px 10px";
    td.style.textAlign = "right";
    td.style.background = colorFor(k, v);
    td.style.color = textColorFor(k, v);
    td.title = k + ": " + v;
    tr.appendChild(td);
  });
  tbody.appendChild(tr);
});
tableEl.appendChild(tbody);
`.trim();
}
