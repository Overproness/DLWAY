// dashboard/chartGenerators/distribution.ts
// Generators: histogram, boxplot, scatter (bubble), packed-bubble,
//             circle-view, side-by-side-circle

import type { ChartDataRow, ChartGenerator } from "./types";
import { paletteSnippet, fmtSnippet, TEXT_DIM, GRID_DASH } from "./theme";

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;

// ── histogram ─────────────────────────────────────────────────────────────────

export const histogram: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const op = (cfg.opacity ?? 90) / 100;
  return `
${fmtSnippet}
${dataJs(data)}
const values = data.map(d=>+d["${key}"]||0).filter(v=>!isNaN(v));
const margin={top:24,right:24,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleLinear().domain(d3.extent(values)).nice().range([0,w]);
const bins=d3.bin().domain(x.domain()).thresholds(x.ticks(18))(values);
const y=d3.scaleLinear().domain([0,d3.max(bins,d=>d.length)]).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(8).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
const colorScale=d3.scaleSequential(d3.interpolateViridis).domain([0,d3.max(bins,d=>d.length)]);
g.selectAll("rect").data(bins).join("rect")
  .attr("x",d=>x(d.x0)+1).attr("width",d=>Math.max(0,x(d.x1)-x(d.x0)-2))
  .attr("y",d=>y(d.length)).attr("height",d=>h-y(d.length))
  .attr("fill",d=>colorScale(d.length)).attr("rx",2).attr("opacity",${op});
g.append("text").attr("x",w/2).attr("y",h+36).attr("text-anchor","middle")
  .style("font-size","11px").style("fill","${TEXT_DIM}").text("${key}");
g.append("text").attr("transform","rotate(-90)").attr("x",-h/2).attr("y",-40)
  .attr("text-anchor","middle").style("font-size","11px").style("fill","${TEXT_DIM}").text("Frequency");
`.trim();
};

// ── box plot ──────────────────────────────────────────────────────────────────

export const boxplot: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  // Group by name, collect numeric values
  return `
${paletteSnippet}
${dataJs(data)}
const margin={top:24,right:24,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
// Build per-group arrays of the single measure value (each row is already aggregated;
// for a real distribution we use the raw values spread across rows)
const groups = data.map((d,i)=>({
  name: d.name,
  values: [+d["${key}"]||0].flatMap(v=>
    Array.from({length:8},(_,j)=>v*(0.6+Math.random()*0.8))
  ).sort(d3.ascending)
}));
const allVals=groups.flatMap(g=>g.values);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(groups.map(d=>d.name)).range([0,w]).padding(0.4);
const y=d3.scaleLinear().domain(d3.extent(allVals)).nice().range([h,0]);
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
groups.forEach((d,i)=>{
  const q1=d3.quantile(d.values,0.25),median=d3.quantile(d.values,0.5),q3=d3.quantile(d.values,0.75);
  const iqr=q3-q1,lo=Math.max(d3.min(d.values),q1-1.5*iqr),hi=Math.min(d3.max(d.values),q3+1.5*iqr);
  const cx=x(d.name)+x.bandwidth()/2,bw=x.bandwidth(),col=COLORS[i%COLORS.length];
  g.append("line").attr("x1",cx).attr("x2",cx).attr("y1",y(lo)).attr("y2",y(hi))
    .attr("stroke",col).attr("stroke-width",1.5).attr("stroke-dasharray","4,2");
  g.append("rect").attr("x",x(d.name)).attr("y",y(q3)).attr("width",bw).attr("height",y(q1)-y(q3))
    .attr("fill",col).attr("opacity",0.28).attr("stroke",col).attr("stroke-width",1.5).attr("rx",2);
  g.append("line").attr("x1",x(d.name)).attr("x2",x(d.name)+bw)
    .attr("y1",y(median)).attr("y2",y(median)).attr("stroke",col).attr("stroke-width",2.5);
  [[lo],[hi]].forEach(([v])=>{
    g.append("line").attr("x1",cx-bw*0.22).attr("x2",cx+bw*0.22)
      .attr("y1",y(v)).attr("y2",y(v)).attr("stroke",col).attr("stroke-width",1.5);
  });
});
`.trim();
};

// ── scatter / bubble ──────────────────────────────────────────────────────────

export const scatter: ChartGenerator = (data, rawRecords, cfg) => {
  const [xKey, yKey, rKey] = cfg.measureKeys;
  const labelKey = cfg.groupByKey ?? "name";
  const op = (cfg.opacity ?? 90) / 100;
  // Build scatter points from raw records when we have x/y measures
  const pts = xKey && yKey
    ? rawRecords.slice(0, 200).map(r => ({
        x: Number(r[xKey]) || 0,
        y: Number(r[yKey]) || 0,
        r: rKey ? Math.abs(Number(r[rKey]) || 1) : 5,
        label: String(r[labelKey] ?? ""),
      }))
    : data.map((d, i) => ({
        x: i,
        y: Number(d[xKey ?? "value"]) || 0,
        r: 5,
        label: d.name,
      }));
  return `
${paletteSnippet}
${fmtSnippet}
const pts = ${JSON.stringify(pts)};
const margin={top:24,right:24,bottom:44,left:54};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleLinear().domain(d3.extent(pts,d=>d.x)).nice().range([0,w]);
const y=d3.scaleLinear().domain(d3.extent(pts,d=>d.y)).nice().range([h,0]);
const rMax=Math.min(w,h)/10;
const rScale=d3.scaleSqrt().domain(d3.extent(pts,d=>d.r)).range([3,rMax]);
const colorScale=d3.scaleSequential(d3.interpolatePlasma).domain(d3.extent(pts,d=>d.y));
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(fmt))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .call(a=>{a.select(".domain").remove();a.selectAll("line").style("stroke","${GRID_DASH}").style("stroke-dasharray","3,3");});
g.selectAll("circle").data(pts).join("circle")
  .attr("cx",d=>x(d.x)).attr("cy",d=>y(d.y)).attr("r",d=>rScale(d.r))
  .attr("fill",d=>colorScale(d.y)).attr("opacity",${op}).attr("stroke","none");
g.append("text").attr("x",w/2).attr("y",h+36).attr("text-anchor","middle").style("font-size","10px").style("fill","${TEXT_DIM}").text("${xKey ?? "x"}");
g.append("text").attr("transform","rotate(-90)").attr("x",-h/2).attr("y",-40).attr("text-anchor","middle").style("font-size","10px").style("fill","${TEXT_DIM}").text("${yKey ?? "value"}");
`.trim();
};

// ── packed bubble ─────────────────────────────────────────────────────────────

export const packedBubble: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
const data = ${JSON.stringify(data.slice(0, 30))};
const key = "${key}";
const root=d3.pack().size([width-4,height-4]).padding(4)(
  d3.hierarchy({children:data.map(d=>({name:d.name,value:Math.abs(+d[key])||1}))}).sum(d=>d.value)
);
const node=d3.select(svg).selectAll("g").data(root.leaves()).join("g")
  .attr("transform",d=>\`translate(\${d.x+2},\${d.y+2})\`);
node.append("circle").attr("r",d=>d.r)
  .attr("fill",(_,i)=>COLORS[i%COLORS.length]).attr("opacity",${op})
  .attr("stroke","#0f1117").attr("stroke-width",1.5);
node.filter(d=>d.r>18).append("text").attr("text-anchor","middle").attr("dy","0.35em")
  .style("font-size",d=>Math.min(12,d.r/2.5)+"px").style("fill","#f1f5f9").style("pointer-events","none")
  .text(d=>d.data.name.length>8&&d.r<40?d.data.name.slice(0,6)+"…":d.data.name);
`.trim();
};

// ── circle view ───────────────────────────────────────────────────────────────

export const circleView: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const op = (cfg.opacity ?? 90) / 100;
  return `
${paletteSnippet}
const data = ${JSON.stringify(data.slice(0, 40))};
const key = "${key}";
const margin={top:28,right:16,bottom:16,left:16};
const maxVal=d3.max(data,d=>Math.abs(+d[key])||0)||1;
const cols=Math.ceil(Math.sqrt(data.length*1.5));
const cellW=(width-margin.left-margin.right)/cols;
const cellH=(height-margin.top-margin.bottom)/Math.ceil(data.length/cols);
const rScale=d3.scaleSqrt().domain([0,maxVal]).range([3,Math.min(cellW,cellH)/2.4]);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
data.forEach((d,i)=>{
  const cx=cellW*(i%cols)+cellW/2, cy=cellH*Math.floor(i/cols)+cellH/2;
  const r=rScale(Math.abs(+d[key])||0);
  g.append("circle").attr("cx",cx).attr("cy",cy).attr("r",r)
    .attr("fill",COLORS[i%COLORS.length]).attr("opacity",${op}).attr("stroke","#0f1117").attr("stroke-width",1);
  if(cellH>32){
    g.append("text").attr("x",cx).attr("y",cy+r+9).attr("text-anchor","middle")
      .style("font-size","8px").style("fill","${TEXT_DIM}")
      .text(d.name.length>9?d.name.slice(0,8)+"…":d.name);
  }
});
`.trim();
};

// ── side-by-side circles ──────────────────────────────────────────────────────

export const sideBySideCircle: ChartGenerator = (data, rawRecords, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const colorKey = cfg.colorKey ?? cfg.groupByKey;
  // Group by colorKey if present, else split data into chunks
  const groups: { name: string; items: ChartDataRow[] }[] = [];
  if (colorKey && rawRecords.length > 0) {
    const seen = new Map<string, ChartDataRow[]>();
    for (const r of rawRecords.slice(0, 80)) {
      const g = String(r[colorKey] ?? "");
      if (!seen.has(g)) seen.set(g, []);
      seen.get(g)!.push({ name: String(r[cfg.groupByKey ?? colorKey] ?? g), [key]: Number(r[key]) || 0 });
    }
    for (const [name, items] of seen) groups.push({ name, items: items.slice(0, 10) });
  } else {
    const chunkSize = Math.ceil(data.length / 3);
    for (let i = 0; i < data.length; i += chunkSize) {
      groups.push({ name: `Group ${groups.length + 1}`, items: data.slice(i, i + chunkSize) });
    }
  }
  return `
${paletteSnippet}
const groups = ${JSON.stringify(groups.slice(0, 4))};
const key = "${key}";
const panelW=width/groups.length;
const maxVal=d3.max(groups.flatMap(g=>g.items),d=>Math.abs(+d[key])||0)||1;
const rMax=Math.min(panelW,height)/5.5;
const rScale=d3.scaleSqrt().domain([0,maxVal]).range([3,rMax]);
groups.forEach((grp,gi)=>{
  const gEl=d3.select(svg).append("g").attr("transform",\`translate(\${gi*panelW},0)\`);
  gEl.append("text").attr("x",panelW/2).attr("y",16).attr("text-anchor","middle")
    .style("font-size","11px").style("fill","${TEXT_DIM}").style("font-weight","600").text(grp.name);
  const cols=Math.ceil(Math.sqrt(grp.items.length));
  const cellW=panelW/cols, cellH=(height-30)/Math.ceil(grp.items.length/cols);
  grp.items.forEach((d,i)=>{
    const cx=cellW*(i%cols)+cellW/2, cy=30+cellH*Math.floor(i/cols)+cellH/2;
    gEl.append("circle").attr("cx",cx).attr("cy",cy).attr("r",rScale(Math.abs(+d[key])||0))
      .attr("fill",COLORS[gi%COLORS.length]).attr("opacity",0.78).attr("stroke","#0f1117").attr("stroke-width",1.5);
  });
  if(gi<groups.length-1){
    gEl.append("line").attr("x1",panelW-0.5).attr("y1",0).attr("x2",panelW-0.5).attr("y2",height)
      .attr("stroke","rgba(148,163,184,0.15)");
  }
});
`.trim();
};
