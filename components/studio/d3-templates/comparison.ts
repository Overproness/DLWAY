// d3-templates/comparison.ts
// Templates: bar, bar_horizontal, clustered_bar, clustered_column,
//            dual_line, bullet, combo, line

export const bar = `// Column Chart
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const data = hubData.length > 0
  ? hubData.slice(0, 14).map(d => ({ label: String(Object.values(d)[0]), value: +Object.values(d)[1] || 0 }))
  : [
    { label: "Jan", value: 420 }, { label: "Feb", value: 650 },
    { label: "Mar", value: 380 }, { label: "Apr", value: 820 },
    { label: "May", value: 540 }, { label: "Jun", value: 710 },
    { label: "Jul", value: 930 }, { label: "Aug", value: 480 },
  ];

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleBand().domain(data.map(d => d.label)).range([0, w]).padding(0.35);
const y = d3.scaleLinear().domain([0, d3.max(data, d => d.value)]).nice().range([h, 0]);

g.append("g").attr("transform", \`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.15)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

const defs = d3.select(svg).append("defs");
const grad = defs.append("linearGradient").attr("id","cg").attr("x1","0").attr("y1","0").attr("x2","0").attr("y2","1");
grad.append("stop").attr("offset","0%").attr("stop-color","#6366f1").attr("stop-opacity",0.9);
grad.append("stop").attr("offset","100%").attr("stop-color","#818cf8").attr("stop-opacity",0.5);

g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("x",d=>x(d.label)).attr("y",d=>y(d.value))
  .attr("width",x.bandwidth()).attr("height",d=>h-y(d.value))
  .attr("fill","url(#cg)").attr("rx",3);

g.selectAll(".lbl").data(data).join("text").attr("class","lbl")
  .attr("x",d=>x(d.label)+x.bandwidth()/2).attr("y",d=>y(d.value)-6)
  .attr("text-anchor","middle").style("font-size","10px").style("fill","#94a3b8")
  .text(d=>d.value);
`;

export const bar_horizontal = `// Horizontal Bar Chart
const margin = { top: 10, right: 60, bottom: 30, left: 110 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const data = hubData.length > 0
  ? hubData.slice(0, 12).map(d => ({ label: String(Object.values(d)[0]), value: +Object.values(d)[1] || 0 }))
  : [
    { label: "North America", value: 820 }, { label: "Europe", value: 650 },
    { label: "Asia Pacific", value: 940 }, { label: "Latin America", value: 310 },
    { label: "Middle East", value: 280 }, { label: "Africa", value: 190 },
  ];
data.sort((a,b)=>b.value-a.value);

const g = d3.select(svg).append("g").attr("transform", \`translate(\${margin.left},\${margin.top})\`);
const y = d3.scaleBand().domain(data.map(d=>d.label)).range([0,h]).padding(0.3);
const x = d3.scaleLinear().domain([0,d3.max(data,d=>d.value)]).nice().range([0,w]);

g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5)).select(".domain").remove();

const colorScale = d3.scaleSequential(d3.interpolateViridis).domain([0, data.length-1]);

g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("y",d=>y(d.label)).attr("x",0)
  .attr("height",y.bandwidth()).attr("width",d=>x(d.value))
  .attr("fill",(d,i)=>colorScale(i)).attr("rx",3).attr("opacity",0.85);

g.selectAll(".lbl").data(data).join("text").attr("class","lbl")
  .attr("y",d=>y(d.label)+y.bandwidth()/2).attr("x",d=>x(d.value)+6)
  .attr("dy","0.35em").style("font-size","10px").style("fill","#94a3b8")
  .text(d=>d.value);
`;

export const clustered_bar = `// Clustered Bar Chart (horizontal groups)
const margin = { top: 10, right: 40, bottom: 30, left: 110 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS = ["#6366f1","#06b6d4","#10b981","#f59e0b"];

const categories = hubData.length > 0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,6)
  : ["Q1","Q2","Q3","Q4"];
const series = hubData.length > 0
  ? Object.keys(hubData[0]).slice(1,5)
  : ["Product A","Product B","Product C"];

const data = hubData.length > 0
  ? categories.map(cat=>{
      const rows=hubData.filter(d=>String(Object.values(d)[0])===cat);
      const obj={category:cat};
      series.forEach(s=>{obj[s]=d3.sum(rows,r=>+r[s]||0);});
      return obj;
    })
  : categories.map((c,i)=>({
      category:c,
      "Product A":200+i*30+Math.random()*100,
      "Product B":150+i*20+Math.random()*80,
      "Product C":100+i*25+Math.random()*90,
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const y0 = d3.scaleBand().domain(categories).range([0,h]).paddingInner(0.25);
const y1 = d3.scaleBand().domain(series).range([0,y0.bandwidth()]).padding(0.08);
const x = d3.scaleLinear().domain([0,d3.max(data,d=>d3.max(series,s=>+d[s]))]).nice().range([0,w]);

g.append("g").call(d3.axisLeft(y0).tickSize(0)).select(".domain").remove();
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5)).select(".domain").remove();

const grp = g.selectAll(".grp").data(data).join("g").attr("transform",d=>\`translate(0,\${y0(d.category)})\`);
grp.selectAll("rect").data(d=>series.map(s=>({s,v:+d[s]}))).join("rect")
  .attr("y",d=>y1(d.s)).attr("height",y1.bandwidth()).attr("x",0).attr("width",d=>x(d.v))
  .attr("fill",(d,i)=>COLORS[i%COLORS.length]).attr("rx",2).attr("opacity",0.85);

// Legend
const leg = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+16})\`);
series.forEach((s,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(s);
});
`;

export const clustered_column = `// Clustered Column Chart
const margin = { top: 20, right: 20, bottom: 50, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS = ["#6366f1","#06b6d4","#10b981","#f59e0b"];

const categories = hubData.length > 0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,6)
  : ["Jan","Feb","Mar","Apr","May","Jun"];
const series = hubData.length > 0
  ? Object.keys(hubData[0]).slice(1,5)
  : ["Series A","Series B","Series C"];

const data = hubData.length > 0
  ? categories.map(cat=>{
      const rows=hubData.filter(d=>String(Object.values(d)[0])===cat);
      const obj={category:cat};
      series.forEach(s=>{obj[s]=d3.sum(rows,r=>+r[s]||0);});
      return obj;
    })
  : categories.map((c,i)=>({
      category:c,
      "Series A":100+i*40+Math.random()*80,
      "Series B":80+i*30+Math.random()*60,
      "Series C":60+i*20+Math.random()*50,
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x0 = d3.scaleBand().domain(categories).range([0,w]).paddingInner(0.25);
const x1 = d3.scaleBand().domain(series).range([0,x0.bandwidth()]).padding(0.08);
const y = d3.scaleLinear().domain([0,d3.max(data,d=>d3.max(series,s=>+d[s]))]).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x0)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid").call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.12)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

const grp = g.selectAll(".grp").data(data).join("g").attr("transform",d=>\`translate(\${x0(d.category)},0)\`);
grp.selectAll("rect").data(d=>series.map(s=>({s,v:+d[s]}))).join("rect")
  .attr("x",d=>x1(d.s)).attr("width",x1.bandwidth()).attr("y",d=>y(d.v)).attr("height",d=>h-y(d.v))
  .attr("fill",(d,i)=>COLORS[i%COLORS.length]).attr("rx",3).attr("opacity",0.85);

const leg = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+32})\`);
series.forEach((s,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(s);
});
`;

export const dual_line = `// Dual Line Chart (two independent Y-axes)
const margin = { top: 20, right: 60, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const n = 12;
const raw = hubData.length >= n
  ? hubData.slice(0,n).map((d,i)=>{
      const vals=Object.values(d);
      return { x:i, a:+vals[1]||0, b:+vals[2]||0 };
    })
  : Array.from({length:n},(_,i)=>({
      x:i, a:30+Math.sin(i/2)*20+Math.random()*15, b:200+Math.cos(i/3)*80+Math.random()*40
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleLinear().domain([0,n-1]).range([0,w]);
const yL = d3.scaleLinear().domain(d3.extent(raw,d=>d.a)).nice().range([h,0]);
const yR = d3.scaleLinear().domain(d3.extent(raw,d=>d.b)).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(yL).ticks(5)).select(".domain").remove();
g.append("g").attr("transform",\`translate(\${w},0)\`).call(d3.axisRight(yR).ticks(5)).select(".domain").remove();

const lineA = d3.line().x(d=>x(d.x)).y(d=>yL(d.a)).curve(d3.curveCatmullRom);
const lineB = d3.line().x(d=>x(d.x)).y(d=>yR(d.b)).curve(d3.curveCatmullRom);

g.append("path").datum(raw).attr("fill","none").attr("stroke","#6366f1").attr("stroke-width",2.5).attr("d",lineA);
g.append("path").datum(raw).attr("fill","none").attr("stroke","#06b6d4").attr("stroke-width",2.5).attr("d",lineB);

g.selectAll(".dotA").data(raw).join("circle").attr("cx",d=>x(d.x)).attr("cy",d=>yL(d.a)).attr("r",3.5)
  .attr("fill","#6366f1").attr("stroke","#0f1117").attr("stroke-width",2);
g.selectAll(".dotB").data(raw).join("circle").attr("cx",d=>x(d.x)).attr("cy",d=>yR(d.b)).attr("r",3.5)
  .attr("fill","#06b6d4").attr("stroke","#0f1117").attr("stroke-width",2);

// Legend
const leg = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left+10},8)\`);
[["Series A","#6366f1"],["Series B","#06b6d4"]].forEach(([label,color],i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*100},0)\`);
  lg.append("line").attr("x1",0).attr("y1",5).attr("x2",16).attr("y2",5).attr("stroke",color).attr("stroke-width",2.5);
  lg.append("text").attr("x",20).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(label);
});
`;

export const bullet = `// Bullet Graph
const margin = { top: 20, right: 40, bottom: 20, left: 120 };
const rowH = 36, gap = 12;

const bulletData = hubData.length > 0
  ? hubData.slice(0,6).map(d=>{
      const v=Object.values(d);
      return { label:String(v[0]), value:+v[1]||0, target:+v[2]||+v[1]*1.2, ranges:[+v[1]*0.5,+v[1]*0.75,+v[1]*1.0] };
    })
  : [
    { label:"Revenue",    value:265, target:270, ranges:[200,240,280] },
    { label:"Profit",     value:80,  target:100, ranges:[50,70,110] },
    { label:"Customers",  value:2340,target:2500,ranges:[1500,2000,2800] },
    { label:"NPS",        value:72,  target:75,  ranges:[30,60,80] },
  ];

const w = width - margin.left - margin.right;
const totalH = bulletData.length*(rowH+gap);
const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${(height-totalH)/2})\`);
const colors = ["#1e293b","#334155","#475569"];

bulletData.forEach((d,i)=>{
  const maxV = d.ranges[2];
  const x = d3.scaleLinear().domain([0,maxV*1.05]).range([0,w]);
  const row = g.append("g").attr("transform",\`translate(0,\${i*(rowH+gap)})\`);

  // Qualitative ranges
  d.ranges.forEach((r,ri)=>{
    row.append("rect").attr("x",0).attr("y",0).attr("width",x(r)).attr("height",rowH)
      .attr("fill",colors[ri]).attr("rx",2);
  });
  // Value bar
  row.append("rect").attr("x",0).attr("y",rowH*0.25).attr("width",x(d.value)).attr("height",rowH*0.5)
    .attr("fill","#6366f1").attr("rx",2).attr("opacity",0.9);
  // Target marker
  row.append("line").attr("x1",x(d.target)).attr("x2",x(d.target))
    .attr("y1",rowH*0.1).attr("y2",rowH*0.9).attr("stroke","#f1f5f9").attr("stroke-width",2.5);

  row.append("text").attr("x",-8).attr("y",rowH/2).attr("dy","0.35em")
    .attr("text-anchor","end").style("font-size","11px").style("fill","#94a3b8").text(d.label);
  row.append("text").attr("x",x(d.value)+6).attr("y",rowH/2).attr("dy","0.35em")
    .style("font-size","10px").style("fill","#6366f1").text(d.value);
});
`;

export const combo = `// Combo Chart: Column + Line
const margin = { top: 20, right: 50, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const data = hubData.length > 0
  ? hubData.slice(0,10).map(d=>{
      const v=Object.values(d);
      return { label:String(v[0]), bar:+v[1]||0, line:+v[2]||0 };
    })
  : Array.from({length:8},(_,i)=>({
      label:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug"][i],
      bar:200+Math.random()*300,
      line:40+Math.sin(i/2)*20+Math.random()*15
    }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleBand().domain(data.map(d=>d.label)).range([0,w]).padding(0.35);
const yBar = d3.scaleLinear().domain([0,d3.max(data,d=>d.bar)]).nice().range([h,0]);
const yLine = d3.scaleLinear().domain(d3.extent(data,d=>d.line)).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(yBar).ticks(5)).select(".domain").remove();
g.append("g").attr("transform",\`translate(\${w},0)\`).call(d3.axisRight(yLine).ticks(5)).select(".domain").remove();

g.selectAll(".bar").data(data).join("rect").attr("class","bar")
  .attr("x",d=>x(d.label)).attr("y",d=>yBar(d.bar))
  .attr("width",x.bandwidth()).attr("height",d=>h-yBar(d.bar))
  .attr("fill","#6366f1").attr("rx",3).attr("opacity",0.7);

const line = d3.line().x(d=>x(d.label)+x.bandwidth()/2).y(d=>yLine(d.line)).curve(d3.curveCatmullRom);
g.append("path").datum(data).attr("fill","none").attr("stroke","#f59e0b").attr("stroke-width",2.5).attr("d",line);
g.selectAll(".dot").data(data).join("circle")
  .attr("cx",d=>x(d.label)+x.bandwidth()/2).attr("cy",d=>yLine(d.line)).attr("r",4)
  .attr("fill","#f59e0b").attr("stroke","#0f1117").attr("stroke-width",2);
`;

export const line = `// Line Chart
const margin = { top: 20, right: 30, bottom: 40, left: 50 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;

const raw = hubData.length > 0
  ? hubData.map((d,i)=>({ x:i, y:+Object.values(d)[1]||0 }))
  : Array.from({length:20},(_,i)=>({ x:i, y:Math.round(30+Math.sin(i/2)*30+Math.random()*20) }));

const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleLinear().domain(d3.extent(raw,d=>d.x)).range([0,w]);
const y = d3.scaleLinear().domain([0,d3.max(raw,d=>d.y)]).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("g").attr("class","grid")
  .call(d3.axisLeft(y).ticks(5).tickSize(-w).tickFormat(()=>""))
  .selectAll("line").style("stroke","rgba(148,163,184,0.12)").style("stroke-dasharray","3,3");
g.select(".grid .domain").remove();

const area = d3.area().x(d=>x(d.x)).y0(h).y1(d=>y(d.y)).curve(d3.curveCatmullRom);
g.append("path").datum(raw).attr("d",area).attr("fill","#6366f1").attr("fill-opacity",0.12);

const lineGen = d3.line().x(d=>x(d.x)).y(d=>y(d.y)).curve(d3.curveCatmullRom);
g.append("path").datum(raw).attr("fill","none").attr("stroke","#6366f1").attr("stroke-width",2.5).attr("d",lineGen);

g.selectAll("circle").data(raw).join("circle")
  .attr("cx",d=>x(d.x)).attr("cy",d=>y(d.y)).attr("r",4)
  .attr("fill","#6366f1").attr("stroke","#1e1b4b").attr("stroke-width",2);
`;
