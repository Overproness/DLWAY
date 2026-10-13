// d3-templates/tabular.ts
// Templates: table, matrix, highlight_table

export const table = `// Data Table
const margin={top:8,right:8,bottom:8,left:8};
const w=width-margin.left-margin.right;

const headers = hubData.length>0
  ? Object.keys(hubData[0])
  : ["Name","Category","Value","Change","Status"];
const rows = hubData.length>0
  ? hubData.slice(0,30)
  : Array.from({length:10},(_,i)=>({
      Name:\`Item \${i+1}\`, Category:["A","B","C"][i%3],
      Value:Math.round(Math.random()*1000),
      Change:((Math.random()-.4)*30).toFixed(1)+"%",
      Status:["Active","Pending","Closed"][i%3]
    }));

const colW=w/headers.length;
const rowH=26, headerH=32;
const s=d3.select(svg);
const g=s.append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);

// Header
g.append("rect").attr("width",w).attr("height",headerH).attr("fill","#1e293b").attr("rx",4);
headers.forEach((h,i)=>{
  g.append("text").attr("x",i*colW+colW/2).attr("y",headerH/2+1).attr("dy","0.35em")
    .attr("text-anchor","middle").style("font-size","10px").style("fill","#94a3b8")
    .style("font-weight","700").style("letter-spacing","0.04em").text(h.toUpperCase());
});

// Rows
rows.forEach((row,ri)=>{
  const y=headerH+ri*rowH;
  g.append("rect").attr("x",0).attr("y",y).attr("width",w).attr("height",rowH)
    .attr("fill",ri%2===0?"#0f172a":"#111827").attr("opacity",0.6);
  headers.forEach((h,ci)=>{
    const val=String(row[h]??"");
    const isNum=!isNaN(+val.replace("%","").replace(",",""));
    const isNeg=val.startsWith("-");
    const fillColor=isNum&&val.includes("%")?(isNeg?"#f87171":"#34d399"):"#cbd5e1";
    g.append("text").attr("x",ci*colW+(isNum?colW-8:8)).attr("y",y+rowH/2)
      .attr("dy","0.35em").attr("text-anchor",isNum?"end":"start")
      .style("font-size","11px").style("fill",fillColor).style("font-family","ui-monospace,monospace")
      .text(val.length>18?val.slice(0,17)+"…":val);
  });
  g.append("line").attr("x1",0).attr("x2",w).attr("y1",y+rowH).attr("y2",y+rowH)
    .attr("stroke","rgba(148,163,184,0.08)");
});
`;

export const matrix = `// Matrix / Crosstab
const margin={top:50,right:20,bottom:20,left:100};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;

const rowKeys = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,8)
  : ["Product A","Product B","Product C","Product D","Product E"];
const colKeys = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[1])))].slice(0,8)
  : ["Q1","Q2","Q3","Q4"];

const lookup = new Map(
  hubData.map(d=>{
    const v=Object.values(d);
    return [\`\${v[0]}|\${v[1]}\`,+v[2]||0];
  })
);

const cells = rowKeys.flatMap(r=>colKeys.map(c=>({
  row:r, col:c,
  value: lookup.get(\`\${r}|\${c}\`) ?? (Math.round(Math.random()*500))
})));
const maxVal=d3.max(cells,d=>d.value);

const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(colKeys).range([0,w]).padding(0.06);
const y=d3.scaleBand().domain(rowKeys).range([0,h]).padding(0.06);
const colorScale=d3.scaleSequential(d3.interpolatePurples).domain([0,maxVal]);
const fmt=new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1});

g.append("g").attr("transform",\`translate(0,-2)\`).call(d3.axisTop(x).tickSize(0)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
g.selectAll(".tick text").style("font-size","10px").style("fill","#94a3b8");

g.selectAll("rect").data(cells).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",3)
  .attr("stroke","#0f1117").attr("stroke-width",1);

g.selectAll(".val").data(cells).join("text").attr("class","val")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","10px").style("fill","#f1f5f9").style("font-weight","600")
  .text(d=>x.bandwidth()>36?fmt.format(d.value):"");
`;

export const highlight_table = `// Highlight Table (color-encoded data table)
const margin={top:40,right:20,bottom:10,left:110};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;

const rowKeys = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,10)
  : ["Alpha","Beta","Gamma","Delta","Epsilon","Zeta"];
const colKeys = hubData.length>0
  ? Object.keys(hubData[0]).slice(1,7)
  : ["Jan","Feb","Mar","Apr","May","Jun"];

const rawData = hubData.length>0
  ? rowKeys.flatMap(r=>{
      const row=hubData.find(d=>String(Object.values(d)[0])===r)||{};
      return colKeys.map(c=>({row:r,col:c,value:+row[c]||Math.random()*100}));
    })
  : rowKeys.flatMap(r=>colKeys.map(c=>({row:r,col:c,value:Math.random()*100})));

const allVals=rawData.map(d=>d.value);
const colorScale=d3.scaleDiverging(d3.interpolateRdYlGn)
  .domain([d3.min(allVals),d3.mean(allVals),d3.max(allVals)]);
const fmt=new Intl.NumberFormat("en",{maximumFractionDigits:1});

const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(colKeys).range([0,w]).padding(0.04);
const y=d3.scaleBand().domain(rowKeys).range([0,h]).padding(0.04);

g.append("g").attr("transform","translate(0,-4)").call(d3.axisTop(x).tickSize(0)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
g.selectAll(".tick text").style("font-size","10px").style("fill","#94a3b8");

g.selectAll("rect").data(rawData).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",3).attr("opacity",0.9)
  .attr("stroke","#0f1117").attr("stroke-width",1);

g.selectAll(".lbl").data(rawData).join("text").attr("class","lbl")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","10px").style("fill","#0f1117").style("font-weight","700")
  .text(d=>x.bandwidth()>36&&y.bandwidth()>20?fmt.format(d.value):"");
`;
