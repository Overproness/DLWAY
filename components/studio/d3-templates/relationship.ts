// d3-templates/relationship.ts
// Templates: heatmap, gantt, decomposition_tree

export const heatmap = `// Heat Map
const margin={top:30,right:20,bottom:70,left:80};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;

const rows = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[0])))].slice(0,8)
  : ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const cols = hubData.length>0
  ? [...new Set(hubData.map(d=>String(Object.values(d)[1])))].slice(0,12)
  : Array.from({length:10},(_,i)=>\`W\${i+1}\`);

const data = hubData.length>0
  ? hubData.slice(0,rows.length*cols.length).map(d=>{
      const v=Object.values(d);
      return {row:String(v[0]),col:String(v[1]),value:+v[2]||0};
    })
  : rows.flatMap(r=>cols.map(c=>({row:r,col:c,value:Math.random()*100})));

const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleBand().domain(cols).range([0,w]).padding(0.05);
const y=d3.scaleBand().domain(rows).range([0,h]).padding(0.05);
const colorScale=d3.scaleSequential(d3.interpolateYlOrRd).domain(d3.extent(data,d=>d.value));

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).tickSize(0)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();
g.selectAll(".tick text").style("font-size","10px").style("fill","#94a3b8");

g.selectAll("rect").data(data).join("rect")
  .attr("x",d=>x(d.col)).attr("y",d=>y(d.row))
  .attr("width",x.bandwidth()).attr("height",y.bandwidth())
  .attr("fill",d=>colorScale(d.value)).attr("rx",2)
  .attr("stroke","#0f1117").attr("stroke-width",1);

g.selectAll(".val").data(data).join("text").attr("class","val")
  .attr("x",d=>x(d.col)+x.bandwidth()/2).attr("y",d=>y(d.row)+y.bandwidth()/2)
  .attr("dy","0.35em").attr("text-anchor","middle")
  .style("font-size","8px").style("fill","#0f1117").style("font-weight","600")
  .text(d=>x.bandwidth()>30?Math.round(d.value):"");
`;

export const gantt = `// Gantt Chart
const margin={top:30,right:20,bottom:30,left:120};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;
const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444"];

const tasks = hubData.length>0
  ? hubData.slice(0,10).map((d,i)=>{
      const v=Object.values(d);
      return {task:String(v[0]),start:+v[1]||i*5,end:+v[2]||(i*5+10+Math.random()*10),group:Math.floor(i/2)};
    })
  : [
    {task:"Research",start:0,end:8,group:0},{task:"Planning",start:5,end:15,group:0},
    {task:"Design",start:10,end:22,group:1},{task:"Development",start:18,end:40,group:1},
    {task:"Testing",start:35,end:48,group:2},{task:"Deployment",start:45,end:52,group:2},
    {task:"Review",start:50,end:56,group:3},
  ];

const maxEnd=d3.max(tasks,d=>d.end);
const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const x=d3.scaleLinear().domain([0,maxEnd]).range([0,w]);
const y=d3.scaleBand().domain(tasks.map(d=>d.task)).range([0,h]).padding(0.35);

g.append("g").attr("transform",\`translate(0,\${h})\`).call(d3.axisBottom(x).ticks(8)).select(".domain").remove();
g.append("g").call(d3.axisLeft(y).tickSize(0)).select(".domain").remove();

// Grid
x.ticks(8).forEach(t=>{
  g.append("line").attr("x1",x(t)).attr("x2",x(t)).attr("y1",0).attr("y2",h)
    .attr("stroke","rgba(148,163,184,0.1)").attr("stroke-dasharray","3,3");
});

tasks.forEach(d=>{
  const col=COLORS[d.group%COLORS.length];
  const bx=x(d.start), bw=x(d.end)-x(d.start);
  g.append("rect").attr("x",bx).attr("y",y(d.task)).attr("width",bw).attr("height",y.bandwidth())
    .attr("fill",col).attr("rx",4).attr("opacity",0.85);
  if(bw>30){
    g.append("text").attr("x",bx+6).attr("y",y(d.task)+y.bandwidth()/2).attr("dy","0.35em")
      .style("font-size","10px").style("fill","#f1f5f9").style("pointer-events","none")
      .text(d.task.length>bw/7?d.task.slice(0,Math.floor(bw/7)-1)+"…":d.task);
  }
});
`;

export const decomposition_tree = `// Decomposition Tree (collapsible)
const ROOT_VALUE = hubData.length>0 ? d3.sum(hubData,d=>+Object.values(d)[1]||0) : 1000;
const tree = {
  name: "Total", value: ROOT_VALUE,
  children: hubData.length>0
    ? (() => {
        const catKey=Object.keys(hubData[0])[0];
        const numKey=Object.keys(hubData[0]).find(k=>!isNaN(+hubData[0][k])&&k!==catKey)||Object.keys(hubData[0])[1];
        const grpd=d3.group(hubData,d=>String(d[catKey]));
        return [...grpd].slice(0,5).map(([name,rows])=>{
          const val=d3.sum(rows,r=>+r[numKey]||0);
          return {name,value:val,children:rows.slice(0,3).map((r,i)=>({name:\`\${name}-\${i+1}\`,value:+r[numKey]||0}))};
        });
      })()
    : [
      {name:"Region A",value:400,children:[{name:"Product 1",value:230},{name:"Product 2",value:170}]},
      {name:"Region B",value:350,children:[{name:"Product 1",value:200},{name:"Product 3",value:150}]},
      {name:"Region C",value:250,children:[{name:"Product 2",value:140},{name:"Product 4",value:110}]},
    ]
};

const COLORS=["#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b"];
const margin={top:30,right:20,bottom:10,left:20};
const treeLayout=d3.tree().size([height-40,width-160]);
const root=d3.hierarchy(tree);
treeLayout(root);

const g=d3.select(svg).append("g").attr("transform",\`translate(80,\${margin.top})\`);

// Links
g.selectAll(".link").data(root.links()).join("path").attr("class","link")
  .attr("d",d3.linkHorizontal().x(d=>d.y).y(d=>d.x))
  .attr("fill","none").attr("stroke","rgba(148,163,184,0.3)").attr("stroke-width",1.5);

// Nodes
const node=g.selectAll(".node").data(root.descendants()).join("g").attr("class","node")
  .attr("transform",d=>\`translate(\${d.y},\${d.x})\`);

node.append("circle").attr("r",6)
  .attr("fill",(d)=>COLORS[d.depth%COLORS.length]).attr("stroke","#0f1117").attr("stroke-width",2);

node.append("text").attr("dy","0.35em")
  .attr("x",d=>d.children?-10:10)
  .attr("text-anchor",d=>d.children?"end":"start")
  .style("font-size","10px").style("fill","#94a3b8")
  .text(d=>\`\${d.data.name} (\${new Intl.NumberFormat("en",{notation:"compact"}).format(d.data.value)})\`);
`;
