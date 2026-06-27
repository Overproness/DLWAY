// dashboard/chartGenerators/relationship.ts
// Generators: heatmap, highlight-table, gantt, decomposition-tree, scatter-plot

import type { ChartDataRow, ChartGenerator } from "./types";
import { paletteSnippet, fmtSnippet, TEXT_DIM, TEXT_BRIGHT } from "./theme";

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;

// ── heatmap ───────────────────────────────────────────────────────────────────

export const heatmap: ChartGenerator = (data, rawRecords, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const rowDim = cfg.groupByKey ?? "name";
  const colDim = cfg.colorKey ?? null;

  // Build heat cells: rows = unique groupByKey, cols = unique colorKey or measure names
  let cells: { row: string; col: string; value: number }[] = [];
  if (colDim && rawRecords.length > 0) {
    const rows = [...new Set(rawRecords.map(r => String(r[rowDim] ?? "")))].slice(0, 12);
    const cols = [...new Set(rawRecords.map(r => String(r[colDim] ?? "")))].slice(0, 12);
    cells = rows.flatMap(row =>
      cols.map(col => {
        const matches = rawRecords.filter(r => String(r[rowDim]) === row && String(r[colDim]) === col);
        return { row, col, value: matches.reduce((s, r) => s + (Number(r[key]) || 0), 0) };
      })
    );
  } else {
    // Fall back: rows = data items, cols = measure keys
    cells = data.slice(0, 12).flatMap(d =>
      cfg.measureKeys.slice(0, 8).map(k => ({ row: d.name, col: k, value: Number(d[k]) || 0 }))
    );
  }

  const rows = [...new Set(cells.map(c => c.row))];
  const cols = [...new Set(cells.map(c => c.col))];

  return `
${fmtSnippet}
const cells = ${JSON.stringify(cells)};
const rows = ${JSON.stringify(rows)};
const cols = ${JSON.stringify(cols)};
const margin={top:30,right:20,bottom:70,left:90};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(cols).range([0,w]).padding(0.05);
const y=d3.scaleBand().domain(rows).range([0,h]).padding(0.05);
const colorScale=d3.scaleSequential(d3.interpolateYlOrRd).domain(d3.extent(cells,d=>d.value));
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","9px").style("fill","${TEXT_DIM}").attr("transform","rotate(-30)").attr("text-anchor","end");});
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.selectAll("rect").data(cells).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",2)
  .attr("stroke","#0f1117").attr("stroke-width",1);
g.selectAll(".val").data(cells).join("text").attr("class","val")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","8px").style("fill","#0f1117").style("font-weight","600")
  .text(d=>x.bandwidth()>32?fmt(d.value):"");
`.trim();
};

// ── highlight table ───────────────────────────────────────────────────────────

export const highlightTable: ChartGenerator = (data, rawRecords, cfg) => {
  const measureKeys = cfg.measureKeys.slice(0, 8);
  const cells = data.slice(0, 12).flatMap(d =>
    measureKeys.map(k => ({ row: d.name, col: k, value: Number(d[k]) || 0 }))
  );
  const rows = data.slice(0, 12).map(d => d.name);
  const cols = measureKeys;
  return `
${fmtSnippet}
const cells = ${JSON.stringify(cells)};
const rows = ${JSON.stringify(rows)};
const cols = ${JSON.stringify(cols)};
const margin={top:40,right:20,bottom:10,left:110};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const allVals=cells.map(d=>d.value);
const colorScale=d3.scaleDiverging(d3.interpolateRdYlGn)
  .domain([d3.min(allVals),d3.mean(allVals),d3.max(allVals)]);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(cols).range([0,w]).padding(0.04);
const y=d3.scaleBand().domain(rows).range([0,h]).padding(0.04);
g.append("g").attr("transform","translate(0,-4)").call(d3.axisTop(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.selectAll("rect").data(cells).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",3).attr("opacity",0.9)
  .attr("stroke","#0f1117").attr("stroke-width",1);
g.selectAll(".lbl").data(cells).join("text").attr("class","lbl")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","10px").style("fill","#0f1117").style("font-weight","700")
  .text(d=>x.bandwidth()>36&&y.bandwidth()>20?fmt(d.value):"");
`.trim();
};

// ── gantt ─────────────────────────────────────────────────────────────────────

export const gantt: ChartGenerator = (data, rawRecords, cfg) => {
  const [startKey, endKey] = cfg.measureKeys;
  const tasks = data.slice(0, 12).map((d, i) => ({
    task: d.name,
    start: Number(d[startKey ?? "value"]) || i * 5,
    end: Number(d[endKey ?? startKey ?? "value"]) || i * 5 + 10 + Math.floor(Math.random() * 10),
    group: Math.floor(i / 3),
  }));
  return `
${paletteSnippet}
const tasks = ${JSON.stringify(tasks)};
const margin={top:30,right:24,bottom:30,left:130};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const maxEnd=d3.max(tasks,d=>d.end)||100;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleLinear().domain([0,maxEnd]).range([0,w]);
const y=d3.scaleBand().domain(tasks.map(d=>d.task)).range([0,h]).padding(0.35);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(8))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
x.ticks(8).forEach(t=>{
  g.append("line").attr("x1",x(t)).attr("x2",x(t)).attr("y1",0).attr("y2",h)
    .attr("stroke","rgba(148,163,184,0.1)").attr("stroke-dasharray","3,3");
});
tasks.forEach(d=>{
  const col=COLORS[d.group%COLORS.length];
  const bx=x(d.start), bw=Math.max(4,x(d.end)-x(d.start));
  g.append("rect").attr("x",bx).attr("y",y(d.task)).attr("width",bw).attr("height",y.bandwidth())
    .attr("fill",col).attr("rx",4).attr("opacity",0.85);
  if(bw>30){
    g.append("text").attr("x",bx+6).attr("y",y(d.task)+y.bandwidth()/2).attr("dy","0.35em")
      .style("font-size","10px").style("fill","#f1f5f9").style("pointer-events","none")
      .text(d.task.length>bw/7?d.task.slice(0,Math.floor(bw/7)-1)+"…":d.task);
  }
});
`.trim();
};

// ── decomposition tree ────────────────────────────────────────────────────────

export const decompositionTree: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const total = data.reduce((s, d) => s + (Number(d[key]) || 0), 0);
  // Build two-level hierarchy
  const children = data.slice(0, 6).map(d => ({
    name: d.name,
    value: Number(d[key]) || 0,
    children: [
      { name: `${d.name} A`, value: Math.round((Number(d[key]) || 0) * 0.6) },
      { name: `${d.name} B`, value: Math.round((Number(d[key]) || 0) * 0.4) },
    ],
  }));
  const tree = { name: "Total", value: total, children };
  return `
${paletteSnippet}
${fmtSnippet}
const tree = ${JSON.stringify(tree)};
const LINK_COLOR = "rgba(148,163,184,0.28)";
const margin={top:30,right:20,bottom:10,left:20};
const treeLayout=d3.tree().size([height-40,width-180]);
const root=d3.hierarchy(tree);
treeLayout(root);
const g=d3.select(svg).append("g").attr("transform",\`translate(90,\${margin.top})\`);
g.selectAll(".link").data(root.links()).join("path").attr("class","link")
  .attr("d",d3.linkHorizontal().x(d=>d.y).y(d=>d.x))
  .attr("fill","none").attr("stroke",LINK_COLOR).attr("stroke-width",1.5);
const node=g.selectAll(".node").data(root.descendants()).join("g").attr("class","node")
  .attr("transform",d=>\`translate(\${d.y},\${d.x})\`);
node.append("circle").attr("r",6)
  .attr("fill",d=>COLORS[d.depth%COLORS.length]).attr("stroke","#0f1117").attr("stroke-width",2);
node.append("text").attr("dy","0.35em")
  .attr("x",d=>d.children?-10:10).attr("text-anchor",d=>d.children?"end":"start")
  .style("font-size","10px").style("fill","${TEXT_DIM}")
  .text(d=>\`\${d.data.name} (\${new Intl.NumberFormat("en",{notation:"compact"}).format(d.data.value)})\`);
`.trim();
};
