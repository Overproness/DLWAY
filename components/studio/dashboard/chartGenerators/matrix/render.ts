import { fmtSnippet, TEXT_DIM, TEXT_BRIGHT, BORDER, PANEL_BG } from "../shared/theme";
import { htmlRootSnippet } from "../shared/html";
import type { ChartDataRow } from "../types";
import type { MatrixChartConfig } from "./types";

export function buildMatrixCode(data: ChartDataRow[], cfg: MatrixChartConfig): string {
  const keys = cfg.measureKeys.slice(0, 10);
  if (keys.length === 0) return `// Matrix needs at least one measure`;

  return `
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};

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
["", ...keys].forEach((col, i) => {
  const th = document.createElement("th");
  th.textContent = col;
  th.style.position = "sticky";
  th.style.top = "0";
  th.style.background = "${PANEL_BG}";
  th.style.textAlign = i === 0 ? "left" : "right";
  th.style.padding = "6px 10px";
  th.style.borderBottom = "2px solid ${BORDER}";
  th.style.color = "${TEXT_DIM}";
  headRow.appendChild(th);
});
thead.appendChild(headRow);
tableEl.appendChild(thead);

const tbody = document.createElement("tbody");
const colTotals = keys.map(k => d3.sum(data, d => +d[k] || 0));

data.forEach((d, i) => {
  const tr = document.createElement("tr");
  tr.style.background = i % 2 === 0 ? "transparent" : "rgba(148,163,184,0.04)";
  tr.addEventListener("mouseover", () => { tr.style.background = "rgba(99,102,241,0.12)"; });
  tr.addEventListener("mouseout", () => { tr.style.background = i % 2 === 0 ? "transparent" : "rgba(148,163,184,0.04)"; });

  const nameTd = document.createElement("td");
  nameTd.textContent = d.name;
  nameTd.style.padding = "5px 10px";
  nameTd.style.borderBottom = "1px solid rgba(148,163,184,0.08)";
  nameTd.style.color = "${TEXT_BRIGHT}";
  nameTd.style.fontWeight = "600";
  tr.appendChild(nameTd);

  keys.forEach(k => {
    const td = document.createElement("td");
    td.textContent = fmt(+d[k] || 0);
    td.style.padding = "5px 10px";
    td.style.textAlign = "right";
    td.style.borderBottom = "1px solid rgba(148,163,184,0.08)";
    td.style.color = "${TEXT_DIM}";
    tr.appendChild(td);
  });
  tbody.appendChild(tr);
});
tableEl.appendChild(tbody);

// grand total row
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
  td.textContent = fmt(t);
  td.style.padding = "6px 10px";
  td.style.textAlign = "right";
  td.style.fontWeight = "700";
  td.style.color = "${TEXT_BRIGHT}";
  totalRow.appendChild(td);
});
tfoot.appendChild(totalRow);
tableEl.appendChild(tfoot);
`.trim();
}
