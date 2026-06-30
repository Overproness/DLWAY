// dashboard/chartGenerators/comparison.ts
// Generators: column, bar (horizontal), line, dual-line, combo,
//             clustered-bar, clustered-column, bullet

import type { ChartDataRow, ChartGenerator, VisualChartConfig } from "./types";
import { paletteSnippet, tooltipDiv, fmtSnippet, TEXT_DIM, TEXT_BRIGHT, PANEL_BG, BORDER, GRID_DASH } from "./theme";

// ── helpers ───────────────────────────────────────────────────────────────────

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;

// ── column chart ──────────────────────────────────────────────────────────────

export const column: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const showLabels = cfg.showLabels ?? false;
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
${dataJs(data)}
const margin={top:24,right:24,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(data.map(d=>d.name)).range([0,w]).padding(0.32);
const y=d3.scaleLinear().domain([0,d3.max(data,d=>+d["${key}"]||0)]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
const defs=d3.select(svg).append("defs");
const grad=defs.append("linearGradient").attr("id","colGrad").attr("x1","0").attr("y1","0").attr("x2","0").attr("y2","1");
grad.append("stop").attr("offset","0%").attr("stop-color",COLORS[0]).attr("stop-opacity",0.92);
grad.append("stop").attr("offset","100%").attr("stop-color",COLORS[0]).attr("stop-opacity",0.45);
g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("x",d=>x(d.name)).attr("y",d=>y(+d["${key}"]||0))
  .attr("width",x.bandwidth()).attr("height",d=>h-y(+d["${key}"]||0))
  .attr("fill","url(#colGrad)").attr("rx",3).attr("opacity",${op});
${showLabels ? `
g.selectAll(".lbl").data(data).join("text").attr("class","lbl")
  .attr("x",d=>x(d.name)+x.bandwidth()/2).attr("y",d=>y(+d["${key}"]||0)-5)
  .attr("text-anchor","middle").style("font-size","10px").style("fill","${TEXT_DIM}")
  .text(d=>fmt(+d["${key}"]||0));` : ""}
`.trim();
};

// ── horizontal bar ────────────────────────────────────────────────────────────

export const bar: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const op = (cfg.opacity ?? 90) / 100;
  const valueOf = (row: ChartDataRow) => Number((row as Record<string, unknown>)[key]) || 0;
  const sorted = [...data].sort((a, b) => valueOf(b) - valueOf(a));
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(sorted)};
const margin={top:10,right:64,bottom:30,left:120};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const y=d3.scaleBand().domain(data.map(d=>d.name)).range([0,h]).padding(0.3);
const x=d3.scaleLinear().domain([0,d3.max(data,d=>+d["${key}"]||0)]).nice().range([0,w]);
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
const colorScale=d3.scaleSequential(d3.interpolateViridis).domain([0,data.length-1]);
g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("y",d=>y(d.name)).attr("x",0)
  .attr("height",y.bandwidth()).attr("width",d=>x(+d["${key}"]||0))
  .attr("fill",(_,i)=>colorScale(i)).attr("rx",3).attr("opacity",${op});
g.selectAll(".lbl").data(data).join("text").attr("class","lbl")
  .attr("y",d=>y(d.name)+y.bandwidth()/2).attr("x",d=>x(+d["${key}"]||0)+6)
  .attr("dy","0.35em").style("font-size","10px").style("fill","${TEXT_DIM}")
  .text(d=>fmt(+d["${key}"]||0));
`.trim();
};

// ── line chart ────────────────────────────────────────────────────────────────

export const line: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 4);
  const op = (cfg.opacity ?? 90) / 100;
  const showLabels = cfg.showLabels ?? false;
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};
const margin={top:24,right:30,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scalePoint().domain(data.map(d=>d.name)).range([0,w]).padding(0.3);
const allVals=data.flatMap(d=>keys.map(k=>+d[k]||0)).filter(v=>!isNaN(v));
const y=d3.scaleLinear().domain([Math.min(0,d3.min(allVals)),d3.max(allVals)]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
const lineGen=d3.line().x(d=>x(d.name)).y(d=>y(d._v)).curve(d3.curveCatmullRom);
keys.forEach((k,i)=>{
  const pts=data.map(d=>({name:d.name,_v:+d[k]||0}));
  const areaGen=d3.area().x(d=>x(d.name)).y0(h).y1(d=>y(d._v)).curve(d3.curveCatmullRom);
  g.append("path").datum(pts).attr("d",areaGen).attr("fill",COLORS[i%COLORS.length]).attr("fill-opacity",0.08);
  g.append("path").datum(pts).attr("fill","none").attr("stroke",COLORS[i%COLORS.length])
    .attr("stroke-width",2.5).attr("d",lineGen).attr("opacity",${op});
  g.selectAll(\`.dot-\${i}\`).data(pts).join("circle").attr("class",\`dot-\${i}\`)
    .attr("cx",d=>x(d.name)).attr("cy",d=>y(d._v)).attr("r",4)
    .attr("fill",COLORS[i%COLORS.length]).attr("stroke","#0f1117").attr("stroke-width",2);
  ${showLabels ? `
  g.selectAll(\`.lbl-\${i}\`).data(pts).join("text").attr("class",\`lbl-\${i}\`)
    .attr("x",d=>x(d.name)).attr("y",d=>y(d._v)-8).attr("text-anchor","middle")
    .style("font-size","9px").style("fill","${TEXT_DIM}").text(d=>fmt(d._v));
  ` : ""}
});
${keys.length > 1 ? `
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left+8},8)\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*110},0)\`);
  lg.append("line").attr("x1",0).attr("y1",5).attr("x2",18).attr("y2",5).attr("stroke",COLORS[i%COLORS.length]).attr("stroke-width",2.5);
  lg.append("text").attr("x",22).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});` : ""}
`.trim();
};

// ── dual line chart ───────────────────────────────────────────────────────────

export const dualLine: ChartGenerator = (data, _raw, cfg) => {
  const [keyA, keyB] = cfg.measureKeys;
  if (!keyA) return line(data, _raw, cfg);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const margin={top:24,right:60,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scalePoint().domain(data.map(d=>d.name)).range([0,w]).padding(0.3);
const yL=d3.scaleLinear().domain(d3.extent(data,d=>+d["${keyA}"]||0)).nice().range([h,0]);
const yR=d3.scaleLinear().domain(d3.extent(data,d=>+d["${keyB ?? keyA}"]||0)).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(yL).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("transform",\`translate(\${w},0)\`).call(d3.axisRight(yR).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
const lineA=d3.line().x(d=>x(d.name)).y(d=>yL(+d["${keyA}"]||0)).curve(d3.curveCatmullRom);
const lineB=d3.line().x(d=>x(d.name)).y(d=>yR(+d["${keyB ?? keyA}"]||0)).curve(d3.curveCatmullRom);
g.append("path").datum(data).attr("fill","none").attr("stroke",COLORS[0]).attr("stroke-width",2.5).attr("d",lineA).attr("opacity",${op});
g.append("path").datum(data).attr("fill","none").attr("stroke",COLORS[1]).attr("stroke-width",2.5).attr("d",lineB).attr("opacity",${op});
g.selectAll(".dA").data(data).join("circle").attr("cx",d=>x(d.name)).attr("cy",d=>yL(+d["${keyA}"]||0)).attr("r",4)
  .attr("fill",COLORS[0]).attr("stroke","#0f1117").attr("stroke-width",2);
g.selectAll(".dB").data(data).join("circle").attr("cx",d=>x(d.name)).attr("cy",d=>yR(+d["${keyB ?? keyA}"]||0)).attr("r",4)
  .attr("fill",COLORS[1]).attr("stroke","#0f1117").attr("stroke-width",2);
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left+8},8)\`);
[["${keyA}",COLORS[0]],["${keyB ?? keyA}",COLORS[1]]].forEach(([k,c],i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*130},0)\`);
  lg.append("line").attr("x1",0).attr("y1",5).attr("x2",18).attr("y2",5).attr("stroke",c).attr("stroke-width",2.5);
  lg.append("text").attr("x",22).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── combo chart ───────────────────────────────────────────────────────────────

export const combo: ChartGenerator = (data, _raw, cfg) => {
  const [barKey, lineKey] = cfg.measureKeys;
  if (!barKey) return column(data, _raw, cfg);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const margin={top:24,right:54,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(data.map(d=>d.name)).range([0,w]).padding(0.32);
const yBar=d3.scaleLinear().domain([0,d3.max(data,d=>+d["${barKey}"]||0)]).nice().range([h,0]);
const yLine=d3.scaleLinear().domain(d3.extent(data,d=>+d["${lineKey ?? barKey}"]||0)).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(yBar).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("transform",\`translate(\${w},0)\`).call(d3.axisRight(yLine).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("x",d=>x(d.name)).attr("y",d=>yBar(+d["${barKey}"]||0))
  .attr("width",x.bandwidth()).attr("height",d=>h-yBar(+d["${barKey}"]||0))
  .attr("fill",COLORS[0]).attr("rx",3).attr("opacity",${op}*0.75);
const lGen=d3.line().x(d=>x(d.name)+x.bandwidth()/2).y(d=>yLine(+d["${lineKey ?? barKey}"]||0)).curve(d3.curveCatmullRom);
g.append("path").datum(data).attr("fill","none").attr("stroke",COLORS[2]).attr("stroke-width",2.5).attr("d",lGen);
g.selectAll(".dot").data(data).join("circle")
  .attr("cx",d=>x(d.name)+x.bandwidth()/2).attr("cy",d=>yLine(+d["${lineKey ?? barKey}"]||0)).attr("r",4)
  .attr("fill",COLORS[2]).attr("stroke","#0f1117").attr("stroke-width",2);
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left+8},8)\`);
[["${barKey}","rect",COLORS[0]],["${lineKey ?? barKey}","line",COLORS[2]]].forEach(([k,type,c],i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*130},0)\`);
  if(type==="rect") lg.append("rect").attr("width",12).attr("height",10).attr("fill",c).attr("rx",2).attr("y",0);
  else lg.append("line").attr("x1",0).attr("y1",5).attr("x2",18).attr("y2",5).attr("stroke",c).attr("stroke-width",2.5);
  lg.append("text").attr("x",22).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── clustered bar (horizontal groups) ────────────────────────────────────────

export const clusteredBar: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 5);
  if (keys.length < 2) return bar(data, _raw, cfg);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};
const margin={top:10,right:44,bottom:30,left:120};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const y0=d3.scaleBand().domain(data.map(d=>d.name)).range([0,h]).paddingInner(0.22);
const y1=d3.scaleBand().domain(keys).range([0,y0.bandwidth()]).padding(0.08);
const x=d3.scaleLinear().domain([0,d3.max(data,d=>d3.max(keys,k=>+d[k]||0))]).nice().range([0,w]);
g.append("g").call(d3.axisLeft(y0).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
const grp=g.selectAll(".grp").data(data).join("g").attr("transform",d=>\`translate(0,\${y0(d.name)})\`);
grp.selectAll("rect").data(d=>keys.map(k=>({k,v:+d[k]||0}))).join("rect")
  .attr("y",d=>y1(d.k)).attr("height",y1.bandwidth()).attr("x",0).attr("width",d=>x(d.v))
  .attr("fill",(_,i)=>COLORS[i%COLORS.length]).attr("rx",2).attr("opacity",${op});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+16})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*110},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── clustered column ──────────────────────────────────────────────────────────

export const clusteredColumn: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 5);
  if (keys.length < 2) return column(data, _raw, cfg);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const keys = ${JSON.stringify(keys)};
const margin={top:24,right:20,bottom:52,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x0=d3.scaleBand().domain(data.map(d=>d.name)).range([0,w]).paddingInner(0.22);
const x1=d3.scaleBand().domain(keys).range([0,x0.bandwidth()]).padding(0.08);
const y=d3.scaleLinear().domain([0,d3.max(data,d=>d3.max(keys,k=>+d[k]||0))]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x0).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
const grp=g.selectAll(".grp").data(data).join("g").attr("transform",d=>\`translate(\${x0(d.name)},0)\`);
grp.selectAll("rect").data(d=>keys.map(k=>({k,v:+d[k]||0}))).join("rect")
  .attr("x",d=>x1(d.k)).attr("width",x1.bandwidth()).attr("y",d=>y(d.v)).attr("height",d=>h-y(d.v))
  .attr("fill",(_,i)=>COLORS[i%COLORS.length]).attr("rx",3).attr("opacity",${op});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+32})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*110},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── bullet graph ──────────────────────────────────────────────────────────────

export const bullet: ChartGenerator = (data, _raw, cfg) => {
  const [actualKey, targetKey] = cfg.measureKeys;
  if (!actualKey) return column(data, _raw, cfg);
  return `
${paletteSnippet}
${fmtSnippet}
const data = ${JSON.stringify(data)};
const margin={top:20,right:44,bottom:20,left:130};
const rowH=36, gap=10;
const w=width-margin.left-margin.right;
const totalH=data.length*(rowH+gap);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${(height-totalH)/2})\`);
const rangeColors=["#1e293b","#334155","#475569"];
data.forEach((d,i)=>{
  const actual=+d["${actualKey}"]||0;
  const target=+d["${targetKey ?? actualKey}"]||actual*1.2;
  const maxV=Math.max(actual,target)*1.1;
  const x=d3.scaleLinear().domain([0,maxV]).range([0,w]);
  const row=g.append("g").attr("transform",\`translate(0,\${i*(rowH+gap)})\`);
  [0.5,0.75,1.0].forEach((r,ri)=>{
    row.append("rect").attr("x",0).attr("y",0).attr("width",x(maxV*r)).attr("height",rowH)
      .attr("fill",rangeColors[ri]).attr("rx",2);
  });
  row.append("rect").attr("x",0).attr("y",rowH*0.25).attr("width",x(actual)).attr("height",rowH*0.5)
    .attr("fill",COLORS[0]).attr("rx",2).attr("opacity",0.9);
  row.append("line").attr("x1",x(target)).attr("x2",x(target))
    .attr("y1",rowH*0.08).attr("y2",rowH*0.92).attr("stroke","#f1f5f9").attr("stroke-width",2.5);
  row.append("text").attr("x",-10).attr("y",rowH/2).attr("dy","0.35em")
    .attr("text-anchor","end").style("font-size","11px").style("fill","${TEXT_DIM}").text(d.name);
  row.append("text").attr("x",x(actual)+6).attr("y",rowH/2).attr("dy","0.35em")
    .style("font-size","10px").style("fill",COLORS[0]).text(fmt(actual));
});
`.trim();
};

