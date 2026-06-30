// dashboard/chartGenerators/composition.ts
// Generators: stacked-column, stacked-bar-100, stacked-column-100, area,
//             treemap, donut, ribbon, funnel, waterfall

import type { ChartDataRow, ChartGenerator } from "./types";
import { paletteSnippet, fmtSnippet, TEXT_DIM, TEXT_BRIGHT, GRID_DASH } from "./theme";

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;
const keysJs = (keys: string[]) => `const keys = ${JSON.stringify(keys)};`;

// ── stacked column ────────────────────────────────────────────────────────────

export const stackedColumn: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 6);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${fmtSnippet}
${dataJs(data)}
${keysJs(keys)}
const margin={top:24,right:24,bottom:52,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const stack=d3.stack().keys(keys)(data);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(data.map(d=>d.name)).range([0,w]).padding(0.3);
const y=d3.scaleLinear().domain([0,d3.max(stack,s=>d3.max(s,d=>d[1]))]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("x",d=>x(d.data.name)).attr("width",x.bandwidth())
    .attr("y",d=>y(d[1])).attr("height",d=>Math.max(0,y(d[0])-y(d[1])))
    .attr("fill",COLORS[li%COLORS.length]).attr("opacity",${op})
    .attr("rx",li===stack.length-1?3:0);
});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+30})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── 100% stacked bar (horizontal) ────────────────────────────────────────────

export const stackedBar100: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 6);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${dataJs(data)}
${keysJs(keys)}
// normalize to 100%
const norm=data.map(d=>{
  const tot=d3.sum(keys,k=>+d[k]||0)||1;
  const o={name:d.name}; keys.forEach(k=>{o[k]=(+d[k]||0)/tot*100;}); return o;
});
const stack=d3.stack().keys(keys)(norm);
const margin={top:10,right:32,bottom:44,left:120};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const y=d3.scaleBand().domain(data.map(d=>d.name)).range([0,h]).padding(0.3);
const x=d3.scaleLinear().domain([0,100]).range([0,w]);
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5).tickFormat(d=>d+"%"))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("y",d=>y(d.data.name)).attr("height",y.bandwidth())
    .attr("x",d=>x(d[0])).attr("width",d=>Math.max(0,x(d[1])-x(d[0])))
    .attr("fill",COLORS[li%COLORS.length]).attr("opacity",${op});
});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+28})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── 100% stacked column ───────────────────────────────────────────────────────

export const stackedColumn100: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 6);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${dataJs(data)}
${keysJs(keys)}
const norm=data.map(d=>{
  const tot=d3.sum(keys,k=>+d[k]||0)||1;
  const o={name:d.name}; keys.forEach(k=>{o[k]=(+d[k]||0)/tot*100;}); return o;
});
const stack=d3.stack().keys(keys)(norm);
const margin={top:24,right:20,bottom:52,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(data.map(d=>d.name)).range([0,w]).padding(0.3);
const y=d3.scaleLinear().domain([0,100]).range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(d=>d+"%"))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("x",d=>x(d.data.name)).attr("width",x.bandwidth())
    .attr("y",d=>y(d[1])).attr("height",d=>Math.max(0,y(d[0])-y(d[1])))
    .attr("fill",COLORS[li%COLORS.length]).attr("opacity",${op});
});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+30})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── stacked area ──────────────────────────────────────────────────────────────

export const area: ChartGenerator = (data, _raw, cfg) => {
  const keys = cfg.measureKeys.slice(0, 5);
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
${dataJs(data)}
${keysJs(keys)}
const margin={top:24,right:20,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const stack=d3.stack().keys(keys)(data);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scalePoint().domain(data.map(d=>d.name)).range([0,w]).padding(0.3);
const y=d3.scaleLinear().domain([0,d3.max(stack,s=>d3.max(s,d=>d[1]))]).nice().range([h,0]);
const areaGen=d3.area().x((_,i)=>x(data[i].name)).y0(d=>y(d[0])).y1(d=>y(d[1])).curve(d3.curveCatmullRom);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
stack.forEach((layer,i)=>{
  g.append("path").datum(layer).attr("d",areaGen)
    .attr("fill",COLORS[i%COLORS.length]).attr("opacity",${op}*0.82);
});
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left+8},8)\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","${TEXT_DIM}").text(k);
});
`.trim();
};

// ── treemap ───────────────────────────────────────────────────────────────────

export const treemap: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  return `
${paletteSnippet}
const data = ${JSON.stringify(data.slice(0, 24))};
const key = "${key}";
const root=d3.hierarchy({children:data.map(d=>({name:d.name,value:Math.abs(+d[key])||1}))})
  .sum(d=>d.value).sort((a,b)=>b.value-a.value);
d3.treemap().size([width,height]).padding(2).round(true)(root);
const colorScale=d3.scaleOrdinal(${JSON.stringify(["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#3b82f6"])});
const node=d3.select(svg).selectAll("g").data(root.leaves()).join("g")
  .attr("transform",d=>\`translate(\${d.x0},\${d.y0})\`);
node.append("rect").attr("width",d=>d.x1-d.x0).attr("height",d=>d.y1-d.y0)
  .attr("fill",d=>colorScale(d.data.name)).attr("opacity",0.85)
  .attr("stroke","#0f1117").attr("stroke-width",1.5).attr("rx",2);
node.filter(d=>d.x1-d.x0>42&&d.y1-d.y0>24).append("text").attr("x",6).attr("y",16)
  .style("font-size","11px").style("fill","${TEXT_BRIGHT}").style("font-weight","600").style("pointer-events","none")
  .text(d=>{const ml=Math.floor((d.x1-d.x0)/7);return d.data.name.length>ml?d.data.name.slice(0,ml-1)+"…":d.data.name;});
node.filter(d=>d.x1-d.x0>42&&d.y1-d.y0>42).append("text").attr("x",6).attr("y",30)
  .style("font-size","10px").style("fill","rgba(241,245,249,0.65)").style("pointer-events","none")
  .text(d=>new Intl.NumberFormat("en",{notation:"compact"}).format(d.data.value));
`.trim();
};

// ── donut chart ───────────────────────────────────────────────────────────────

export const donut: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
const data = ${JSON.stringify(data.slice(0, 10))};
const key = "${key}";
const r=Math.min(width,height)/2-20, innerR=r*0.55;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${width/2},\${height/2})\`);
const pie=d3.pie().value(d=>Math.abs(+d[key])||0).sort(null);
const arc=d3.arc().innerRadius(innerR).outerRadius(r);
const labelArc=d3.arc().innerRadius(r*0.76).outerRadius(r*0.76);
const total=d3.sum(data,d=>Math.abs(+d[key])||0)||1;
const arcs=g.selectAll(".arc").data(pie(data)).join("g").attr("class","arc");
arcs.append("path").attr("d",arc).attr("fill",(_,i)=>COLORS[i%COLORS.length])
  .attr("stroke","#0f1117").attr("stroke-width",2).attr("opacity",${op});
arcs.filter(d=>(d.endAngle-d.startAngle)>0.3).append("text")
  .attr("transform",d=>\`translate(\${labelArc.centroid(d)})\`).attr("text-anchor","middle")
  .attr("font-size","9px").attr("fill","${TEXT_BRIGHT}")
  .text(d=>\`\${Math.round(d.data[key]/total*100)}%\`);
g.append("text").attr("text-anchor","middle").attr("dy","-0.2em")
  .style("font-size","20px").style("fill","${TEXT_BRIGHT}").style("font-weight","bold").text(data.length);
g.append("text").attr("text-anchor","middle").attr("dy","1.2em")
  .style("font-size","11px").style("fill","${TEXT_DIM}").text("segments");
// Legend
const legX=r+20, legStartY=-Math.min(data.length*14/2,r);
const leg=d3.select(svg).append("g").attr("transform",\`translate(\${width/2+legX},\${height/2+legStartY})\`);
data.slice(0,10).forEach((d,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(0,\${i*16})\`);
  lg.append("rect").attr("width",9).attr("height",9).attr("fill",COLORS[i%COLORS.length]).attr("rx",2);
  lg.append("text").attr("x",13).attr("y",8).style("font-size","9px").style("fill","${TEXT_DIM}")
    .text(d.name.length>14?d.name.slice(0,13)+"…":d.name);
});
`.trim();
};

// ── ribbon / chord ────────────────────────────────────────────────────────────

export const ribbon: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const names = data.slice(0, 6).map(d => d.name);
  return `
${paletteSnippet}
const names = ${JSON.stringify(names)};
const n=names.length;
const matrix=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>{
  return i===j?0:Math.round(Math.random()*100+10);
}));
const outerR=Math.min(width,height)/2-30, innerR=outerR-22;
const chord=d3.chord().padAngle(0.05)(matrix);
const arc=d3.arc().innerRadius(innerR).outerRadius(outerR);
const ribbonGen=d3.ribbon().radius(innerR);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${width/2},\${height/2})\`);
const grp=g.append("g").selectAll("g").data(chord.groups).join("g");
grp.append("path").attr("d",arc).attr("fill",(_,i)=>COLORS[i%COLORS.length]).attr("opacity",0.85)
  .attr("stroke","#0f1117").attr("stroke-width",1);
grp.append("text").each(d=>{d.angle=(d.startAngle+d.endAngle)/2;})
  .attr("transform",d=>\`rotate(\${d.angle*180/Math.PI-90}) translate(\${outerR+8}) \${d.angle>Math.PI?"rotate(180)":""}\`)
  .attr("text-anchor",d=>d.angle>Math.PI?"end":"start")
  .style("font-size","10px").style("fill","${TEXT_DIM}").text(d=>names[d.index]);
g.append("g").selectAll("path").data(chord).join("path").attr("d",ribbonGen)
  .attr("fill",d=>COLORS[d.source.index%COLORS.length]).attr("opacity",0.38)
  .attr("stroke","#0f1117").attr("stroke-width",0.5);
`.trim();
};

// ── funnel ────────────────────────────────────────────────────────────────────

export const funnel: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const valueOf = (row: ChartDataRow) => Number((row as Record<string, unknown>)[key]) || 0;
  const sorted = [...data].sort((a, b) => valueOf(b) - valueOf(a));
  return `
${paletteSnippet}
${fmtSnippet}
const stages = ${JSON.stringify(sorted.slice(0, 8))};
const key = "${key}";
const margin={top:20,right:60,bottom:20,left:60};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const rowH=h/stages.length-4;
const maxVal=+stages[0]?.[key]||1;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
stages.forEach((d,i)=>{
  const barW=(Math.abs(+d[key]||0)/maxVal)*w;
  const x=(w-barW)/2, y=i*(rowH+4);
  g.append("rect").attr("x",x).attr("y",y).attr("width",barW).attr("height",rowH)
    .attr("fill",COLORS[i%COLORS.length]).attr("rx",4).attr("opacity",0.9);
  g.append("text").attr("x",w/2).attr("y",y+rowH/2).attr("dy","0.35em")
    .attr("text-anchor","middle").style("font-size","11px").style("fill","#f1f5f9").style("font-weight","600")
    .text(\`\${d.name}: \${new Intl.NumberFormat("en",{notation:"compact"}).format(+d[key]||0)}\`);
  if(i>0){
    const prev=+stages[i-1][key]||1;
    const pct=Math.round((+d[key]||0)/prev*100);
    g.append("text").attr("x",w+8).attr("y",y+rowH/2).attr("dy","0.35em")
      .style("font-size","9px").style("fill","${TEXT_DIM}").text(\`\${pct}%\`);
  }
});
`.trim();
};

// ── waterfall ─────────────────────────────────────────────────────────────────

export const waterfall: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  return `
${paletteSnippet}
${fmtSnippet}
const rawData = ${JSON.stringify(data.slice(0, 10))};
const key = "${key}";
let running=0;
const wfData=rawData.map((d,i)=>{
  const v=+d[key]||0;
  if(i===0){running=v;return {name:d.name,start:0,end:v,isTotal:true,value:v};}
  if(i===rawData.length-1){return {name:d.name,start:0,end:running,isTotal:true,value:running};}
  const start=running,end=running+v; running=end;
  return {name:d.name,start:Math.min(start,end),end:Math.max(start,end),isTotal:false,value:v};
});
const allVals=wfData.flatMap(d=>[d.start,d.end]);
const margin={top:24,right:30,bottom:54,left:58};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(wfData.map(d=>d.name)).range([0,w]).padding(0.35);
const y=d3.scaleLinear().domain([Math.min(0,...allVals)-10,Math.max(...allVals)+10]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","9px").style("fill","${TEXT_DIM}").attr("transform","rotate(-22)").attr("text-anchor","end");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("line").attr("x1",0).attr("x2",w).attr("y1",y(0)).attr("y2",y(0))
  .attr("stroke","rgba(148,163,184,0.3)").attr("stroke-dasharray","4,2");
wfData.forEach((d,i)=>{
  const col=d.isTotal?"#475569":d.value>=0?"#10b981":"#ef4444";
  g.append("rect").attr("x",x(d.name)).attr("y",y(d.end))
    .attr("width",x.bandwidth()).attr("height",Math.max(1,Math.abs(y(d.start)-y(d.end))))
    .attr("fill",col).attr("rx",3).attr("opacity",0.88);
  if(i<wfData.length-1){
    const nx=wfData[i+1];
    g.append("line").attr("x1",x(d.name)+x.bandwidth()).attr("x2",x(nx.name))
      .attr("y1",y(d.end)).attr("y2",y(d.end))
      .attr("stroke","rgba(148,163,184,0.28)").attr("stroke-dasharray","3,2");
  }
  g.append("text").attr("x",x(d.name)+x.bandwidth()/2)
    .attr("y",d.value>=0?y(d.end)-5:y(d.start)+13)
    .attr("text-anchor","middle").style("font-size","9px")
    .style("fill",d.isTotal?"${TEXT_DIM}":d.value>=0?"#34d399":"#f87171")
    .text(d.value>=0?"+"+fmt(d.value):fmt(d.value));
});
`.trim();
};

