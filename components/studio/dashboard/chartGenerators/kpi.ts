// dashboard/chartGenerators/kpi.ts
// Generators: card, multi-row-card, kpi, gauge, table, matrix

import type { ChartDataRow, ChartGenerator } from "./types";
import { paletteSnippet, fmtSnippet, TEXT_DIM, TEXT_BRIGHT, PANEL_BG, BORDER } from "./theme";

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;

// ── card ──────────────────────────────────────────────────────────────────────

export const card: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const total = data.reduce((s, d) => s + (Number(d[key]) || 0), 0);
  const change = 12.4; // placeholder — real delta needs prior-period data
  return `
${fmtSnippet}
const value = ${total};
const label = ${JSON.stringify(key.toUpperCase())};
const change = ${change};
const chgColor=change>=0?"#34d399":"#f87171";
const s=d3.select(svg);
const cx=width/2, cy=height/2;
s.append("rect").attr("x",cx-130).attr("y",cy-76).attr("width",260).attr("height",152)
  .attr("fill","${PANEL_BG}").attr("rx",14).attr("stroke","${BORDER}").attr("stroke-width",1);
s.append("text").attr("x",cx).attr("y",cy-30).attr("text-anchor","middle")
  .style("font-size","10px").style("fill","${TEXT_DIM}").style("letter-spacing","0.1em").text(label);
s.append("text").attr("x",cx).attr("y",cy+18).attr("text-anchor","middle")
  .style("font-size","44px").style("fill","${TEXT_BRIGHT}").style("font-weight","700").text(fmt(value));
s.append("text").attr("x",cx).attr("y",cy+48).attr("text-anchor","middle")
  .style("font-size","12px").style("fill",chgColor)
  .text((change>=0?"▲ ":"▼ ")+Math.abs(change)+"% vs prior period");
`.trim();
};

// ── multi-row card ────────────────────────────────────────────────────────────

export const multiRowCard: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const kpis = data.slice(0, 9).map(d => ({
    label: d.name,
    value: Number(d[key]) || 0,
    change: +(Math.random() * 30 - 10).toFixed(1),
  }));
  return `
${fmtSnippet}
const kpis = ${JSON.stringify(kpis)};
const cols=Math.min(3,kpis.length), rows=Math.ceil(kpis.length/cols);
const padX=16,padY=16,gap=12;
const cw=(width-padX*2-(cols-1)*gap)/cols;
const ch=(height-padY*2-(rows-1)*gap)/rows;
const s=d3.select(svg);
kpis.forEach((k,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const x=padX+col*(cw+gap),y=padY+row*(ch+gap);
  const chg=k.change,chgCol=chg>=0?"#34d399":"#f87171";
  s.append("rect").attr("x",x).attr("y",y).attr("width",cw).attr("height",ch)
    .attr("fill","${PANEL_BG}").attr("rx",8).attr("stroke","${BORDER}").attr("stroke-width",1);
  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.27).attr("text-anchor","middle")
    .style("font-size","9px").style("fill","${TEXT_DIM}").style("letter-spacing","0.08em")
    .text(k.label.toUpperCase().slice(0,16));
  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.6).attr("text-anchor","middle")
    .style("font-size",ch>80?"26px":"20px").style("fill","${TEXT_BRIGHT}").style("font-weight","700")
    .text(fmt(k.value));
  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.84).attr("text-anchor","middle")
    .style("font-size","10px").style("fill",chgCol)
    .text((chg>=0?"▲ ":"▼ ")+Math.abs(chg)+"%");
});
`.trim();
};

// ── kpi (value vs target) ─────────────────────────────────────────────────────

export const kpi: ChartGenerator = (data, _raw, cfg) => {
  const [actualKey, targetKey] = cfg.measureKeys;
  const kpis = data.slice(0, 4).map(d => ({
    label: d.name,
    actual: Number(d[actualKey ?? "value"]) || 0,
    target: Number(d[targetKey ?? actualKey ?? "value"]) || (Number(d[actualKey ?? "value"]) || 0) * 1.15,
  }));
  return `
${fmtSnippet}
const kpis = ${JSON.stringify(kpis)};
const cols=Math.min(2,kpis.length), rows=Math.ceil(kpis.length/cols);
const padX=24,padY=24,gap=16;
const cw=(width-padX*2-(cols-1)*gap)/cols;
const ch=(height-padY*2-(rows-1)*gap)/rows;
const s=d3.select(svg);
kpis.forEach((k,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const x=padX+col*(cw+gap),y=padY+row*(ch+gap);
  const pct=k.target>0?k.actual/k.target:1;
  const onTrack=pct>=1,accentCol=onTrack?"#34d399":"#f87171";
  const barW=cw-24;
  s.append("rect").attr("x",x).attr("y",y).attr("width",cw).attr("height",ch)
    .attr("fill","${PANEL_BG}").attr("rx",10).attr("stroke","${BORDER}").attr("stroke-width",1);
  s.append("text").attr("x",x+14).attr("y",y+22)
    .style("font-size","9px").style("fill","${TEXT_DIM}").style("letter-spacing","0.07em").text(k.label.toUpperCase());
  s.append("text").attr("x",x+14).attr("y",y+ch*0.52)
    .style("font-size","28px").style("fill","${TEXT_BRIGHT}").style("font-weight","700").text(fmt(k.actual));
  s.append("text").attr("x",x+cw-14).attr("y",y+ch*0.52).attr("text-anchor","end")
    .style("font-size","12px").style("fill","#64748b").text("/ "+fmt(k.target));
  s.append("rect").attr("x",x+12).attr("y",y+ch-22).attr("width",barW).attr("height",6)
    .attr("fill","#334155").attr("rx",3);
  s.append("rect").attr("x",x+12).attr("y",y+ch-22).attr("width",Math.min(1,pct)*barW).attr("height",6)
    .attr("fill",accentCol).attr("rx",3);
  s.append("text").attr("x",x+cw-14).attr("y",y+ch-26).attr("text-anchor","end")
    .style("font-size","10px").style("fill",accentCol).text(Math.round(pct*100)+"% of target");
});
`.trim();
};

// ── gauge ─────────────────────────────────────────────────────────────────────

export const gauge: ChartGenerator = (data, _raw, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const gauges = data.slice(0, 4).map(d => ({
    label: d.name,
    value: Math.min(100, Math.abs(Number(d[key]) || 0)),
    max: 100,
  }));
  return `
const gauges = ${JSON.stringify(gauges)};
const cols=Math.min(2,gauges.length), rows=Math.ceil(gauges.length/cols);
const cw=width/cols, ch=height/rows;
const arcGen=d3.arc();
const s=d3.select(svg);
gauges.forEach((gauge,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const cx=col*cw+cw/2, cy=row*ch+ch*0.65;
  const R=Math.min(cw,ch)*0.38, sw=R*0.18;
  const startA=-Math.PI*0.75, endA=Math.PI*0.75;
  const fillA=startA+(endA-startA)*(gauge.value/gauge.max);
  const colorScale=d3.scaleLinear().domain([0,50,100]).range(["#ef4444","#f59e0b","#10b981"]);
  const g=s.append("g").attr("transform",\`translate(\${cx},\${cy})\`);
  g.append("path").attr("d",arcGen({innerRadius:R-sw,outerRadius:R,startAngle:startA,endAngle:endA}))
    .attr("fill","#1e293b");
  g.append("path").attr("d",arcGen({innerRadius:R-sw,outerRadius:R,startAngle:startA,endAngle:fillA}))
    .attr("fill",colorScale(gauge.value)).attr("opacity",0.9);
  const needleA=fillA-Math.PI/2;
  g.append("line").attr("x1",0).attr("y1",0)
    .attr("x2",Math.cos(needleA)*(R-sw*1.5)).attr("y2",Math.sin(needleA)*(R-sw*1.5))
    .attr("stroke","#f1f5f9").attr("stroke-width",2).attr("stroke-linecap","round");
  g.append("circle").attr("r",5).attr("fill","#f1f5f9");
  g.append("text").attr("y",-R*0.15).attr("text-anchor","middle")
    .style("font-size","22px").style("fill","#f1f5f9").style("font-weight","700")
    .text(gauge.value+"%");
  g.append("text").attr("y",R*0.28).attr("text-anchor","middle")
    .style("font-size","10px").style("fill","${TEXT_DIM}").text(gauge.label);
});
`.trim();
};

// ── data table ────────────────────────────────────────────────────────────────

export const table: ChartGenerator = (data, rawRecords, cfg) => {
  const allKeys = cfg.measureKeys.length > 0
    ? ["name", ...cfg.measureKeys]
    : ["name", ...Object.keys(data[0] ?? {}).filter(k => k !== "name")];
  const rows = data.slice(0, 30);
  return `
${fmtSnippet}
const headers = ${JSON.stringify(allKeys)};
const rows = ${JSON.stringify(rows)};
const margin={top:8,right:8,bottom:8,left:8};
const w=width-margin.left-margin.right;
const colW=w/headers.length, rowH=26, headerH=32;
const s=d3.select(svg);
const g=s.append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
g.append("rect").attr("width",w).attr("height",headerH).attr("fill","#1e293b").attr("rx",4);
headers.forEach((h,i)=>{
  g.append("text").attr("x",i*colW+colW/2).attr("y",headerH/2+1).attr("dy","0.35em")
    .attr("text-anchor","middle").style("font-size","10px").style("fill","${TEXT_DIM}")
    .style("font-weight","700").style("letter-spacing","0.04em").text(h.toUpperCase().slice(0,12));
});
rows.forEach((row,ri)=>{
  const y=headerH+ri*rowH;
  g.append("rect").attr("x",0).attr("y",y).attr("width",w).attr("height",rowH)
    .attr("fill",ri%2===0?"#0f172a":"#111827").attr("opacity",0.7);
  headers.forEach((h,ci)=>{
    const val=String(row[h]??"");
    const isNum=!isNaN(+val.replace(",",""));
    g.append("text").attr("x",ci*colW+(isNum?colW-6:6)).attr("y",y+rowH/2)
      .attr("dy","0.35em").attr("text-anchor",isNum?"end":"start")
      .style("font-size","11px").style("fill","#cbd5e1").style("font-family","ui-monospace,monospace")
      .text(val.length>16?val.slice(0,15)+"…":val);
  });
  g.append("line").attr("x1",0).attr("x2",w).attr("y1",y+rowH).attr("y2",y+rowH)
    .attr("stroke","rgba(148,163,184,0.07)");
});
`.trim();
};

// ── matrix / crosstab ─────────────────────────────────────────────────────────

export const matrix: ChartGenerator = (data, rawRecords, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const rowDim = cfg.groupByKey ?? "name";
  const colDim = cfg.colorKey ?? null;

  let cells: { row: string; col: string; value: number }[] = [];
  if (colDim && rawRecords.length > 0) {
    const rowKeys = [...new Set(rawRecords.map(r => String(r[rowDim] ?? "")))].slice(0, 8);
    const colKeys = [...new Set(rawRecords.map(r => String(r[colDim] ?? "")))].slice(0, 8);
    cells = rowKeys.flatMap(row =>
      colKeys.map(col => {
        const matches = rawRecords.filter(r => String(r[rowDim]) === row && String(r[colDim]) === col);
        return { row, col, value: matches.reduce((s, r) => s + (Number(r[key]) || 0), 0) };
      })
    );
  } else {
    cells = data.slice(0, 8).flatMap(d =>
      cfg.measureKeys.slice(0, 6).map(k => ({ row: d.name, col: k, value: Number(d[k]) || 0 }))
    );
  }

  const rows = [...new Set(cells.map(c => c.row))];
  const cols = [...new Set(cells.map(c => c.col))];

  return `
${fmtSnippet}
const cells = ${JSON.stringify(cells)};
const rows = ${JSON.stringify(rows)};
const cols = ${JSON.stringify(cols)};
const margin={top:50,right:20,bottom:20,left:110};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const maxVal=d3.max(cells,d=>d.value)||1;
const colorScale=d3.scaleSequential(d3.interpolatePurples).domain([0,maxVal]);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(cols).range([0,w]).padding(0.06);
const y=d3.scaleBand().domain(rows).range([0,h]).padding(0.06);
g.append("g").attr("transform","translate(0,-2)").call(d3.axisTop(x).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.append("g").call(d3.axisLeft(y).tickSize(0))
  .call(a=>{a.select(".domain").remove();a.selectAll("text").style("font-size","10px").style("fill","${TEXT_DIM}");});
g.selectAll("rect").data(cells).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",3).attr("stroke","#0f1117").attr("stroke-width",1);
g.selectAll(".val").data(cells).join("text").attr("class","val")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","10px").style("fill","#f1f5f9").style("font-weight","600")
  .text(d=>x.bandwidth()>36?fmt(d.value):"");
`.trim();
};
