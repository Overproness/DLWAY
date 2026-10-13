// d3-templates/composition.ts
// Templates: stacked_column, stacked_bar_100, stacked_column_100, area,
//            treemap, pie, ribbon, funnel, waterfall

export const stacked_column = `// Stacked Column Chart
const margin = { top: 20, right: 30, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS = ["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b"];

const categories = hubData.length > 0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,8)
  : ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug"];
const keys = hubData.length > 0 ? Object.keys(hubData[0]).slice(1,6) : ["A","B","C"];

const data = hubData.length > 0
  ? categories.map(cat=>{
      const rows=hubData.filter(d=>String(Object.values(d)[0])===cat);
      const obj={category:cat};
      keys.forEach(k=>{obj[k]=d3.sum(rows,r=>+r[k]||0);});
      return obj;
    })
  : categories.map(c=>{ const o={category:c}; keys.forEach(k=>{o[k]=20+Math.random()*80;}); return o; });

const stack = d3.stack().keys(keys)(data);
const g = d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x = d3.scaleBand().domain(categories).range([0,w]).padding(0.3);
const y = d3.scaleLinear().domain([0,d3.max(stack,s=>d3.max(s,d=>d[1]))]).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();

stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("x",d=>x(d.data.category)).attr("width",x.bandwidth())
    .attr("y",d=>y(d[1])).attr("height",d=>y(d[0])-y(d[1]))
    .attr("fill",COLORS[li%COLORS.length]).attr("rx",li===0?3:0).attr("opacity",0.85);
});

const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+28})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*80},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(k);
});
`;

export const stacked_bar_100 = `// 100% Stacked Bar Chart (horizontal)
const margin = { top: 10, right: 30, bottom: 40, left: 110 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b"];

const categories = hubData.length > 0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,8)
  : ["Region A","Region B","Region C","Region D","Region E"];
const keys = hubData.length > 0 ? Object.keys(hubData[0]).slice(1,5) : ["Q1","Q2","Q3","Q4"];

const raw = hubData.length > 0
  ? categories.map(cat=>{
      const rows=hubData.filter(d=>String(Object.values(d)[0])===cat);
      const obj={category:cat}; keys.forEach(k=>{obj[k]=d3.sum(rows,r=>+r[k]||0);}); return obj;
    })
  : categories.map(c=>{const o={category:c};keys.forEach(k=>{o[k]=10+Math.random()*90;});return o;});

// Normalize to 100%
const normalized = raw.map(d=>{
  const tot=d3.sum(keys,k=>+d[k]); const o={category:d.category};
  keys.forEach(k=>{o[k]=(+d[k]/tot)*100;}); return o;
});

const stack=d3.stack().keys(keys)(normalized);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const y=d3.scaleBand().domain(categories).range([0,h]).padding(0.3);
const x=d3.scaleLinear().domain([0,100]).range([0,w]);

g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(5).tickFormat(d=>d+"%")).select(".domain").remove();

stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("y",d=>y(d.data.category)).attr("height",y.bandwidth())
    .attr("x",d=>x(d[0])).attr("width",d=>x(d[1])-x(d[0]))
    .attr("fill",COLORS[li%COLORS.length]).attr("opacity",0.85);
});

const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+28})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*80},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(k);
});
`;

export const stacked_column_100 = `// 100% Stacked Column Chart
const margin = { top: 20, right: 20, bottom: 50, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b"];

const categories = hubData.length > 0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,8)
  : ["Jan","Feb","Mar","Apr","May","Jun"];
const keys = hubData.length > 0 ? Object.keys(hubData[0]).slice(1,5) : ["A","B","C","D"];

const raw = hubData.length > 0
  ? categories.map(cat=>{
      const rows=hubData.filter(d=>String(Object.values(d)[0])===cat);
      const obj={category:cat}; keys.forEach(k=>{obj[k]=d3.sum(rows,r=>+r[k]||0);}); return obj;
    })
  : categories.map(c=>{const o={category:c};keys.forEach(k=>{o[k]=10+Math.random()*90;});return o;});

const normalized=raw.map(d=>{
  const tot=d3.sum(keys,k=>+d[k]);const o={category:d.category};
  keys.forEach(k=>{o[k]=(+d[k]/tot)*100;});return o;
});

const stack=d3.stack().keys(keys)(normalized);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(categories).range([0,w]).padding(0.3);
const y=d3.scaleLinear().domain([0,100]).range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5).tickFormat(d=>d+"%")).select(".domain").remove();

stack.forEach((layer,li)=>{
  g.selectAll(\`.l\${li}\`).data(layer).join("rect").attr("class",\`l\${li}\`)
    .attr("x",d=>x(d.data.category)).attr("width",x.bandwidth())
    .attr("y",d=>y(d[1])).attr("height",d=>y(d[0])-y(d[1]))
    .attr("fill",COLORS[li%COLORS.length]).attr("opacity",0.85);
});

const leg=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${h+margin.top+28})\`);
keys.forEach((k,i)=>{
  const lg=leg.append("g").attr("transform",\`translate(\${i*80},0)\`);
  lg.append("rect").attr("width",10).attr("height",10).attr("fill",COLORS[i]).attr("rx",2);
  lg.append("text").attr("x",14).attr("y",9).style("font-size","10px").style("fill","#94a3b8").text(k);
});
`;

export const area = `// Stacked Area Chart
const margin = { top: 20, right: 20, bottom: 40, left: 55 };
const w = width - margin.left - margin.right;
const h = height - margin.top - margin.bottom;
const COLORS=["#6366f1","#8b5cf6","#06b6d4"];

const keys = hubData.length > 0 ? Object.keys(hubData[0]).slice(1,4) : ["series_a","series_b","series_c"];
const data = hubData.length > 0
  ? hubData.slice(0,20).map((d,i)=>{ const o={x:i}; keys.forEach(k=>{o[k]=Math.abs(+d[k])||0;}); return o; })
  : Array.from({length:20},(_,i)=>({
      x:i, series_a:10+Math.random()*30+Math.sin(i/3)*10,
      series_b:5+Math.random()*20+Math.cos(i/4)*8, series_c:8+Math.random()*25+Math.sin(i/2)*12
    }));

const stack=d3.stack().keys(keys)(data);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleLinear().domain([0,data.length-1]).range([0,w]);
const y=d3.scaleLinear().domain([0,d3.max(stack,s=>d3.max(s,d=>d[1]))]).nice().range([h,0]);
const areaGen=d3.area().x((_,i)=>x(i)).y0(d=>y(d[0])).y1(d=>y(d[1])).curve(d3.curveCatmullRom);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(6)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();

stack.forEach((layer,i)=>{
  g.append("path").datum(layer).attr("d",areaGen)
    .attr("fill",COLORS[i%COLORS.length]).attr("opacity",0.75);
});
`;

export const treemap = `// Treemap
const data = hubData.length > 0
  ? { name:"root", children: hubData.slice(0,20).map(d=>({
        name:String(Object.values(d)[0]),
        value:Math.abs(+Object.values(d)[1])||1
      })) }
  : { name:"root", children:[
      {name:"Category A",value:120},{name:"Category B",value:95},
      {name:"Category C",value:70},{name:"Category D",value:55},
      {name:"Category E",value:45},{name:"Category F",value:35},
      {name:"Category G",value:30},{name:"Category H",value:25},
    ]};

const root=d3.hierarchy(data).sum(d=>d.value).sort((a,b)=>b.value-a.value);
d3.treemap().size([width,height]).padding(2).round(true)(root);

const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#3b82f6"];
const colorScale=d3.scaleOrdinal(COLORS);

const node=d3.select(svg).selectAll("g").data(root.leaves()).join("g")
  .attr("transform",d=>\`translate(\${d.x0},\${d.y0})\`);

node.append("rect")
  .attr("width",d=>d.x1-d.x0).attr("height",d=>d.y1-d.y0)
  .attr("fill",d=>colorScale(d.data.name)).attr("opacity",0.85)
  .attr("stroke","#0f1117").attr("stroke-width",1.5).attr("rx",2);

node.filter(d=>d.x1-d.x0>40&&d.y1-d.y0>25).append("text")
  .attr("x",6).attr("y",16).style("font-size","11px").style("fill","#f1f5f9")
  .style("font-weight","600").style("pointer-events","none")
  .text(d=>{const maxLen=Math.floor((d.x1-d.x0)/7);return d.data.name.length>maxLen?d.data.name.slice(0,maxLen-1)+"…":d.data.name;});

node.filter(d=>d.x1-d.x0>40&&d.y1-d.y0>42).append("text")
  .attr("x",6).attr("y",30).style("font-size","10px").style("fill","rgba(241,245,249,0.7)")
  .style("pointer-events","none")
  .text(d=>new Intl.NumberFormat("en",{notation:"compact"}).format(d.data.value));
`;

export const pie = `// Donut Chart
const r=Math.min(width,height)/2-20, innerR=r*0.55;
const dataset=hubData.length>0
  ? hubData.slice(0,8).map(d=>({label:String(Object.values(d)[0]),value:Math.abs(+Object.values(d)[1])||1}))
  : [{label:"Category A",value:35},{label:"Category B",value:28},{label:"Category C",value:20},{label:"Category D",value:10},{label:"Category E",value:7}];
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#3b82f6"];
const g=d3.select(svg).append("g").attr("transform",\`translate(\${width/2},\${height/2})\`);
const pie=d3.pie().value(d=>d.value).sort(null);
const arc=d3.arc().innerRadius(innerR).outerRadius(r);
const labelArc=d3.arc().innerRadius(r*0.75).outerRadius(r*0.75);
const arcs=g.selectAll(".arc").data(pie(dataset)).join("g").attr("class","arc");
arcs.append("path").attr("d",arc).attr("fill",(d,i)=>COLORS[i%COLORS.length])
  .attr("stroke","#0f1117").attr("stroke-width",2).attr("opacity",0.9);
const total=d3.sum(dataset,d=>d.value);
arcs.filter(d=>(d.endAngle-d.startAngle)>0.3).append("text")
  .attr("transform",d=>\`translate(\${labelArc.centroid(d)})\`)
  .attr("text-anchor","middle").attr("font-size","9px").attr("fill","#f1f5f9")
  .text(d=>\`\${Math.round(d.data.value/total*100)}%\`);
g.append("text").attr("text-anchor","middle").attr("dy","-0.2em")
  .style("font-size","20px").style("fill","#f1f5f9").style("font-weight","bold").text(dataset.length);
g.append("text").attr("text-anchor","middle").attr("dy","1.2em")
  .style("font-size","11px").style("fill","#94a3b8").text("segments");
`;

export const ribbon = `// Ribbon / Chord Chart
const size=Math.min(width,height)-40;
const outerR=size/2, innerR=outerR-22;
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444"];

const names = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,6)
  : ["Alpha","Beta","Gamma","Delta","Epsilon"];
const n=names.length;
const matrix=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?0:Math.round(Math.random()*100)));

const chord=d3.chord().padAngle(0.05)(matrix);
const arc=d3.arc().innerRadius(innerR).outerRadius(outerR);
const ribbon=d3.ribbon().radius(innerR);

const g=d3.select(svg).append("g").attr("transform",\`translate(\${width/2},\${height/2})\`);
const grp=g.append("g").selectAll("g").data(chord.groups).join("g");
grp.append("path").attr("d",arc).attr("fill",(d,i)=>COLORS[i%COLORS.length]).attr("opacity",0.85)
  .attr("stroke","#0f1117").attr("stroke-width",1);
grp.append("text").each(d=>{d.angle=(d.startAngle+d.endAngle)/2;})
  .attr("transform",d=>\`rotate(\${d.angle*180/Math.PI-90}) translate(\${outerR+8}) \${d.angle>Math.PI?"rotate(180)":""}\`)
  .attr("text-anchor",d=>d.angle>Math.PI?"end":"start")
  .style("font-size","10px").style("fill","#94a3b8").text(d=>names[d.index]);

g.append("g").selectAll("path").data(chord).join("path").attr("d",ribbon)
  .attr("fill",d=>COLORS[d.source.index%COLORS.length]).attr("opacity",0.4)
  .attr("stroke","#0f1117").attr("stroke-width",0.5);
`;

export const funnel = `// Funnel Chart
const margin={top:20,right:60,bottom:20,left:60};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const COLORS=["#6366f1","#8b5cf6","#818cf8","#a5b4fc","#c7d2fe","#e0e7ff"];

const stages=hubData.length>0
  ? hubData.slice(0,7).map(d=>({label:String(Object.values(d)[0]),value:+Object.values(d)[1]||0}))
  : [
    {label:"Awareness",value:5000},{label:"Interest",value:3800},{label:"Consideration",value:2400},
    {label:"Intent",value:1500},{label:"Purchase",value:900},{label:"Loyalty",value:500}
  ];
stages.sort((a,b)=>b.value-a.value);
const maxVal=stages[0].value;
const rowH=h/stages.length-4;
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);

stages.forEach((d,i)=>{
  const barW=(d.value/maxVal)*w;
  const x=(w-barW)/2;
  const y=i*(rowH+4);
  g.append("rect").attr("x",x).attr("y",y).attr("width",barW).attr("height",rowH)
    .attr("fill",COLORS[i%COLORS.length]).attr("rx",4).attr("opacity",0.9);
  g.append("text").attr("x",w/2).attr("y",y+rowH/2).attr("dy","0.35em")
    .attr("text-anchor","middle").style("font-size","11px").style("fill","#f1f5f9").style("font-weight","600")
    .text(\`\${d.label}: \${new Intl.NumberFormat("en",{notation:"compact"}).format(d.value)}\`);
  if(i>0){
    const pct=Math.round((d.value/stages[i-1].value)*100);
    g.append("text").attr("x",w-8).attr("y",y+rowH/2).attr("dy","0.35em")
      .attr("text-anchor","end").style("font-size","9px").style("fill","#94a3b8").text(\`\${pct}%\`);
  }
});
`;

export const waterfall = `// Waterfall Chart
const margin={top:20,right:30,bottom:50,left:60};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;

const rawData=hubData.length>0
  ? hubData.slice(0,8).map(d=>({label:String(Object.values(d)[0]),value:+Object.values(d)[1]||0}))
  : [
    {label:"Start",value:500},{label:"Product Sales",value:320},{label:"Services",value:180},
    {label:"COGS",value:-220},{label:"OpEx",value:-150},{label:"Tax",value:-80},{label:"End",value:0}
  ];

// Compute running total
let running=0;
const data=rawData.map((d,i)=>{
  if(i===0||i===rawData.length-1){
    const start=0, end=running+(i===0?d.value:0);
    if(i===rawData.length-1){
      return {label:d.label,start:0,end:running,isTotal:true,value:running};
    }
    running=d.value;
    return {label:d.label,start:0,end:d.value,isTotal:true,value:d.value};
  }
  const start=running, end=running+d.value;
  running=end;
  return {label:d.label,start:Math.min(start,end),end:Math.max(start,end),delta:d.value,isTotal:false,value:d.value};
});

const allVals=data.flatMap(d=>[d.start,d.end]);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(data.map(d=>d.label)).range([0,w]).padding(0.35);
const y=d3.scaleLinear().domain([Math.min(0,...allVals)-10,Math.max(...allVals)+10]).nice().range([h,0]);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x)).selectAll("text").attr("transform","rotate(-20)").attr("text-anchor","end");
g.select(".domain").remove();
g.append("g").call(d3.axisLeft(y).ticks(5)).select(".domain").remove();
g.append("line").attr("x1",0).attr("x2",w).attr("y1",y(0)).attr("y2",y(0))
  .attr("stroke","rgba(148,163,184,0.3)").attr("stroke-dasharray","4,2");

data.forEach((d,i)=>{
  const col=d.isTotal?"#475569":d.value>=0?"#10b981":"#ef4444";
  g.append("rect").attr("x",x(d.label)).attr("y",y(d.end))
    .attr("width",x.bandwidth()).attr("height",Math.abs(y(d.start)-y(d.end)))
    .attr("fill",col).attr("rx",3).attr("opacity",0.85);
  if(i<data.length-1){
    const nextStart=data[i+1].start??data[i+1].end;
    g.append("line").attr("x1",x(d.label)+x.bandwidth()).attr("x2",x(data[i+1].label))
      .attr("y1",y(d.isTotal?d.end:running)).attr("y2",y(d.isTotal?d.end:running))
      .attr("stroke","rgba(148,163,184,0.3)").attr("stroke-dasharray","3,2");
  }
  const labelY=d.value>=0?y(d.end)-5:y(d.start)+14;
  g.append("text").attr("x",x(d.label)+x.bandwidth()/2).attr("y",labelY)
    .attr("text-anchor","middle").style("font-size","9px")
    .style("fill",d.isTotal?"#94a3b8":d.value>=0?"#34d399":"#f87171")
    .text(d.value>=0?"+"+d.value:d.value);
});
`;
