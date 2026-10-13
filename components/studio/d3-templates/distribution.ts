// d3-templates/distribution.ts
// Templates: histogram, boxplot, scatter, packed_bubble, circle_view, side_by_side_circle

export const histogram = `// Histogram
const margin = { top: 20, right: 30, bottom: 45, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const numKey = hubData.length > 0
  ? Object.keys(hubData[0]).find(k => !isNaN(+hubData[0][k])) || Object.keys(hubData[0])[0]
  : null;
const values = numKey
  ? hubData.map(d => +d[numKey]).filter(v => !isNaN(v))
  : Array.from({length:200}, () => d3.randomNormal(50,15)());

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleLinear().domain(d3.extent(values)).nice().range([0, w]);
const bins = d3.bin().domain(x.domain()).thresholds(x.ticks(20))(values);
const y = d3.scaleLinear().domain([0, d3.max(bins, d => d.length)]).nice().range([h, 0]);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.12)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

const colorScale = d3.scaleSequential(d3.interpolateInferno).domain([0, d3.max(bins,d=>d.length)]);

g.selectAll("rect").data(bins).join("rect")
  .attr("x", d => x(d.x0)+1)
  .attr("width", d => Math.max(0, x(d.x1)-x(d.x0)-2))
  .attr("y", d => y(d.length))
  .attr("height", d => h-y(d.length))
  .attr("fill", d => colorScale(d.length))
  .attr("rx", 2).attr("opacity", 0.85);

g.append("text").attr("x", w/2).attr("y", h+36)
  .attr("text-anchor","middle").style("font-size","11px").style("fill","#94a3b8")
  .text(numKey || "Value");
g.append("text").attr("transform","rotate(-90)").attr("x", -h/2).attr("y", -42)
  .attr("text-anchor","middle").style("font-size","11px").style("fill","#94a3b8").text("Frequency");
`;

export const boxplot = `// Box-and-Whisker Plot
const margin = { top: 20, right: 20, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS = ["#6366f1","#06b6d4","#10b981","#f59e0b","#ef4444"];

// Build groups from data
const groups = hubData.length > 0
  ? (() => {
      const catKey = Object.keys(hubData[0])[0];
      const numKey = Object.keys(hubData[0]).find(k => !isNaN(+hubData[0][k]) && k!==catKey);
      const grouped = d3.group(hubData, d => String(d[catKey]));
      return [...grouped].slice(0,6).map(([name, rows]) => ({
        name, values: rows.map(r => +r[numKey]).filter(v=>!isNaN(v)).sort(d3.ascending)
      }));
    })()
  : ["Alpha","Beta","Gamma","Delta","Epsilon"].map((name,i) => ({
      name,
      values: Array.from({length:50}, ()=>d3.randomNormal(50+i*8, 10+i*3)()).sort(d3.ascending)
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleBand().domain(groups.map(d=>d.name)).range([0,w]).padding(0.4);
const allVals = groups.flatMap(g=>g.values);
const y = d3.scaleLinear().domain(d3.extent(allVals)).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.1)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

groups.forEach((d,i) => {
  const q1=d3.quantile(d.values,0.25), median=d3.quantile(d.values,0.5), q3=d3.quantile(d.values,0.75);
  const iqr=q3-q1, lo=Math.max(d3.min(d.values),q1-1.5*iqr), hi=Math.min(d3.max(d.values),q3+1.5*iqr);
  const cx=x(d.name)+x.bandwidth()/2, bw=x.bandwidth(), col=COLORS[i%COLORS.length];

  g.append("line").attr("x1",cx).attr("x2",cx).attr("y1",y(lo)).attr("y2",y(hi))
    .attr("stroke",col).attr("stroke-width",1.5).attr("stroke-dasharray","4,2");
  g.append("rect").attr("x",x(d.name)).attr("y",y(q3)).attr("width",bw).attr("height",y(q1)-y(q3))
    .attr("fill",col).attr("opacity",0.3).attr("stroke",col).attr("stroke-width",1.5).attr("rx",2);
  g.append("line").attr("x1",x(d.name)).attr("x2",x(d.name)+bw)
    .attr("y1",y(median)).attr("y2",y(median)).attr("stroke",col).attr("stroke-width",2.5);
  // Whisker caps
  [[lo],[hi]].forEach(([v])=>{
    g.append("line").attr("x1",cx-bw*0.25).attr("x2",cx+bw*0.25)
      .attr("y1",y(v)).attr("y2",y(v)).attr("stroke",col).attr("stroke-width",1.5);
  });
  // Outliers
  d.values.filter(v=>v<lo||v>hi).forEach(v=>{
    g.append("circle").attr("cx",cx).attr("cy",y(v)).attr("r",3)
      .attr("fill","none").attr("stroke",col).attr("stroke-width",1.5).attr("opacity",0.6);
  });
});
`;

export const scatter = `// Bubble / Scatter Plot
const margin = { top: 20, right: 30, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const dataset = hubData.length > 0
  ? hubData.map(d=>{
      const v=Object.values(d);
      return { x:+v[0]||0, y:+v[1]||0, r:Math.abs(+v[2])||4 };
    })
  : Array.from({length:60}, ()=>({
      x:Math.random()*100, y:Math.random()*100, r:2+Math.random()*10
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleLinear().domain(d3.extent(dataset,d=>d.x)).nice().range([0,w]);
const y = d3.scaleLinear().domain(d3.extent(dataset,d=>d.y)).nice().range([h,0]);
const rScale = d3.scaleSqrt().domain(d3.extent(dataset,d=>d.r)).range([3,18]);
const colorScale = d3.scaleSequential(d3.interpolatePlasma).domain(d3.extent(dataset,d=>d.y));

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.1)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

g.selectAll("circle").data(dataset).join("circle")
  .attr("cx",d=>x(d.x)).attr("cy",d=>y(d.y)).attr("r",d=>rScale(d.r))
  .attr("fill",d=>colorScale(d.y)).attr("opacity",0.65).attr("stroke","none");
`;

export const packed_bubble = `// Packed Bubble Chart
const data = hubData.length > 0
  ? hubData.slice(0,20).map(d=>({
      name:String(Object.values(d)[0]),
      value:Math.abs(+Object.values(d)[1])||1
    }))
  : Array.from({length:18},(_,i)=>({ name:\`Item \${i+1}\`, value:10+Math.random()*90 }));

const root = d3.pack().size([width-4,height-4]).padding(3)(
  d3.hierarchy({children:data}).sum(d=>d.value)
);

const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#3b82f6"];
const s = d3.select(svg);

const node = s.selectAll("g").data(root.leaves()).join("g")
  .attr("transform",d=>\`translate(\${d.x+2},\${d.y+2})\`);

node.append("circle").attr("r",d=>d.r)
  .attr("fill",(d,i)=>COLORS[i%COLORS.length]).attr("opacity",0.8)
  .attr("stroke","#0f1117").attr("stroke-width",1.5);

node.filter(d=>d.r>20).append("text")
  .attr("text-anchor","middle").attr("dy","0.35em")
  .style("font-size",d=>Math.min(12,d.r/2.5)+"px").style("fill","#f1f5f9")
  .style("pointer-events","none")
  .text(d=>d.data.name.length>8&&d.r<40?d.data.name.slice(0,6)+"…":d.data.name);
`;

export const circle_view = `// Circle View (unit-chart style)
const margin = { top: 30, right: 20, bottom: 20, left: 20 };
const data = hubData.length > 0
  ? hubData.slice(0,40).map(d=>({ label:String(Object.values(d)[0]), value:+Object.values(d)[1]||1 }))
  : Array.from({length:30},(_,i)=>({ label:\`Item \${i+1}\`, value:Math.round(10+Math.random()*90) }));

const maxVal = d3.max(data,d=>d.value);
const rScale = d3.scaleSqrt().domain([0,maxVal]).range([4,Math.min(width,height)/10]);
const cols = Math.ceil(Math.sqrt(data.length*1.5));
const cellW = (width-margin.left-margin.right)/cols;
const cellH = (height-margin.top-margin.bottom)/Math.ceil(data.length/cols);
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981"];

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
data.forEach((d,i)=>{
  const cx=cellW*(i%cols)+cellW/2, cy=cellH*Math.floor(i/cols)+cellH/2;
  const r=rScale(d.value);
  g.append("circle").attr("cx",cx).attr("cy",cy).attr("r",r)
    .attr("fill",COLORS[i%COLORS.length]).attr("opacity",0.75)
    .attr("stroke","#0f1117").attr("stroke-width",1);
  if(cellH>30){
    g.append("text").attr("x",cx).attr("y",cy+r+10)
      .attr("text-anchor","middle").style("font-size","8px").style("fill","#64748b")
      .text(d.label.length>8?d.label.slice(0,7)+"…":d.label);
  }
});
`;

export const side_by_side_circle = `// Side-by-Side Circle Chart
const COLORS=["#6366f1","#06b6d4","#10b981","#f59e0b"];
const groups = hubData.length > 0
  ? (() => {
      const catKey=Object.keys(hubData[0])[0];
      const numKey=Object.keys(hubData[0]).find(k=>!isNaN(+hubData[0][k])&&k!==catKey)||Object.keys(hubData[0])[1];
      const grpd=d3.group(hubData,d=>String(d[catKey]));
      return [...grpd].slice(0,4).map(([name,rows])=>({
        name, values:rows.slice(0,8).map(r=>({label:String(r[numKey]),value:+r[numKey]||1}))
      }));
    })()
  : ["Group A","Group B","Group C"].map((name,gi)=>({
      name, values:Array.from({length:6},(_,i)=>({ label:\`\${name}-\${i+1}\`, value:10+Math.random()*80 }))
    }));

const panelW = width/groups.length;
const maxVal = d3.max(groups.flatMap(g=>g.values),d=>d.value);
const rMax = Math.min(panelW,height)/5;
const rScale = d3.scaleSqrt().domain([0,maxVal]).range([4,rMax]);

groups.forEach((grp,gi)=>{
  const gEl=d3.select(svg).append("g").attr("transform",\`translate(\${gi*panelW},0)\`);
  gEl.append("text").attr("x",panelW/2).attr("y",16).attr("text-anchor","middle")
    .style("font-size","11px").style("fill","#94a3b8").style("font-weight","600").text(grp.name);

  const cols=Math.ceil(Math.sqrt(grp.values.length));
  const cellW=panelW/cols, cellH=(height-30)/Math.ceil(grp.values.length/cols);
  grp.values.forEach((d,i)=>{
    const cx=cellW*(i%cols)+cellW/2, cy=30+cellH*Math.floor(i/cols)+cellH/2;
    gEl.append("circle").attr("cx",cx).attr("cy",cy).attr("r",rScale(d.value))
      .attr("fill",COLORS[gi%COLORS.length]).attr("opacity",0.75)
      .attr("stroke","#0f1117").attr("stroke-width",1.5);
  });
  gEl.append("line").attr("x1",panelW-0.5).attr("y1",0).attr("x2",panelW-0.5).attr("y2",height)
    .attr("stroke","rgba(148,163,184,0.15)");
});
`;
