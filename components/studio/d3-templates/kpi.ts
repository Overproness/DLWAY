// d3-templates/kpi.ts
// Templates: card, multi_row_card, kpi, gauge

export const card = `// Single KPI Card
const value = hubData.length>0
  ? d3.sum(hubData,d=>+Object.values(d)[1]||0)
  : 42_817;
const label = hubData.length>0 ? Object.keys(hubData[0])[1] || "Total" : "Total Revenue";
const change = 12.4; // percent change, wire to your data

const fmt = new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1});
const s=d3.select(svg);
const cx=width/2, cy=height/2;

s.append("rect").attr("x",cx-120).attr("y",cy-70).attr("width",240).attr("height",140)
  .attr("fill","#1e293b").attr("rx",12).attr("stroke","#334155").attr("stroke-width",1);

s.append("text").attr("x",cx).attr("y",cy-28).attr("text-anchor","middle")
  .style("font-size","11px").style("fill","#94a3b8").style("letter-spacing","0.08em")
  .text(label.toUpperCase());

s.append("text").attr("x",cx).attr("y",cy+16).attr("text-anchor","middle")
  .style("font-size","42px").style("fill","#f1f5f9").style("font-weight","700")
  .text(fmt.format(value));

const chgColor=change>=0?"#34d399":"#f87171";
s.append("text").attr("x",cx).attr("y",cy+46).attr("text-anchor","middle")
  .style("font-size","13px").style("fill",chgColor)
  .text(\`\${change>=0?"▲":"▼"} \${Math.abs(change)}% vs prior period\`);
`;

export const multi_row_card = `// Multi-Row KPI Cards
const kpis = hubData.length>0
  ? hubData.slice(0,8).map(d=>{
      const v=Object.values(d);
      return {label:String(v[0]),value:+v[1]||0,change:((Math.random()-.4)*30).toFixed(1)};
    })
  : [
    {label:"Revenue",value:1_240_000,change:"12.4"},
    {label:"Users",value:84_320,change:"8.1"},
    {label:"Orders",value:12_445,change:"-3.2"},
    {label:"Conversion",value:3.8,change:"0.4"},
    {label:"Avg Order",value:142,change:"5.7"},
    {label:"NPS",value:72,change:"2.0"},
  ];

const fmt=new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1});
const cols=Math.min(3,kpis.length), rows=Math.ceil(kpis.length/cols);
const padX=20,padY=20,gap=12;
const cw=(width-padX*2-(cols-1)*gap)/cols;
const ch=(height-padY*2-(rows-1)*gap)/rows;

const s=d3.select(svg);
kpis.forEach((k,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const x=padX+col*(cw+gap),y=padY+row*(ch+gap);
  const chg=+k.change, chgCol=chg>=0?"#34d399":"#f87171";

  s.append("rect").attr("x",x).attr("y",y).attr("width",cw).attr("height",ch)
    .attr("fill","#1e293b").attr("rx",8).attr("stroke","#334155").attr("stroke-width",1);

  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.28).attr("text-anchor","middle")
    .style("font-size","9px").style("fill","#94a3b8").style("letter-spacing","0.08em")
    .text(k.label.toUpperCase());

  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.6).attr("text-anchor","middle")
    .style("font-size",ch>80?"26px":"20px").style("fill","#f1f5f9").style("font-weight","700")
    .text(fmt.format(k.value));

  s.append("text").attr("x",x+cw/2).attr("y",y+ch*0.85).attr("text-anchor","middle")
    .style("font-size","10px").style("fill",chgCol)
    .text(\`\${chg>=0?"▲":"▼"} \${Math.abs(chg)}%\`);
});
`;

export const kpi = `// KPI, value vs target with delta
const kpis = hubData.length>0
  ? hubData.slice(0,4).map(d=>{
      const v=Object.values(d);
      return {label:String(v[0]),actual:+v[1]||0,target:+v[2]||+v[1]*1.1};
    })
  : [
    {label:"Revenue",actual:824_000,target:900_000},
    {label:"New Users",actual:4_210,target:5_000},
    {label:"Churn Rate",actual:2.1,target:1.5},
    {label:"NPS",actual:68,target:75},
  ];

const fmt=new Intl.NumberFormat("en",{notation:"compact",maximumFractionDigits:1});
const cols=Math.min(2,kpis.length), rows=Math.ceil(kpis.length/cols);
const padX=24,padY=24,gap=16;
const cw=(width-padX*2-(cols-1)*gap)/cols;
const ch=(height-padY*2-(rows-1)*gap)/rows;
const s=d3.select(svg);

kpis.forEach((k,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const x=padX+col*(cw+gap),y=padY+row*(ch+gap);
  const pct=k.actual/k.target;
  const onTrack=pct>=1, accentCol=onTrack?"#34d399":"#f87171";
  const barW=cw-24, barH=6;

  s.append("rect").attr("x",x).attr("y",y).attr("width",cw).attr("height",ch)
    .attr("fill","#1e293b").attr("rx",10).attr("stroke","#334155").attr("stroke-width",1);

  s.append("text").attr("x",x+14).attr("y",y+22)
    .style("font-size","10px").style("fill","#94a3b8").style("letter-spacing","0.06em")
    .text(k.label.toUpperCase());

  s.append("text").attr("x",x+14).attr("y",y+ch*0.52)
    .style("font-size","28px").style("fill","#f1f5f9").style("font-weight","700")
    .text(fmt.format(k.actual));

  s.append("text").attr("x",x+cw-14).attr("y",y+ch*0.52).attr("text-anchor","end")
    .style("font-size","12px").style("fill","#64748b").text("/ "+fmt.format(k.target));

  // Progress bar
  s.append("rect").attr("x",x+12).attr("y",y+ch-22).attr("width",barW).attr("height",barH)
    .attr("fill","#334155").attr("rx",3);
  s.append("rect").attr("x",x+12).attr("y",y+ch-22).attr("width",Math.min(1,pct)*barW).attr("height",barH)
    .attr("fill",accentCol).attr("rx",3);

  s.append("text").attr("x",x+cw-14).attr("y",y+ch-26).attr("text-anchor","end")
    .style("font-size","10px").style("fill",accentCol)
    .text(\`\${Math.round(pct*100)}% of target\`);
});
`;

export const gauge = `// Gauge / Arc Dial
const gauges = hubData.length>0
  ? hubData.slice(0,4).map(d=>{
      const v=Object.values(d);
      return {label:String(v[0]),value:Math.min(100,Math.abs(+v[1]||0)),max:100};
    })
  : [
    {label:"Performance",value:78,max:100},
    {label:"Satisfaction",value:91,max:100},
    {label:"Completion",value:62,max:100},
    {label:"Health Score",value:84,max:100},
  ];

const cols=Math.min(2,gauges.length),rows=Math.ceil(gauges.length/cols);
const cw=width/cols, ch=height/rows;
const s=d3.select(svg);

const arcGen=d3.arc();
gauges.forEach((gauge,i)=>{
  const col=i%cols,row=Math.floor(i/cols);
  const cx=col*cw+cw/2, cy=row*ch+ch*0.65;
  const R=Math.min(cw,ch)*0.38, strokeW=R*0.18;
  const startAngle=-Math.PI*0.75, endAngle=Math.PI*0.75;
  const fillAngle=startAngle+(endAngle-startAngle)*(gauge.value/gauge.max);
  const colorScale=d3.scaleLinear().domain([0,50,100]).range(["#ef4444","#f59e0b","#10b981"]);

  const g=s.append("g").attr("transform",\`translate(\${cx},\${cy})\`);

  // Background arc
  g.append("path").attr("d",arcGen({innerRadius:R-strokeW,outerRadius:R,startAngle,endAngle}))
    .attr("fill","#1e293b");

  // Value arc
  g.append("path").attr("d",arcGen({innerRadius:R-strokeW,outerRadius:R,startAngle,endAngle:fillAngle}))
    .attr("fill",colorScale(gauge.value)).attr("opacity",0.9);

  // Needle
  const needleA=fillAngle-Math.PI/2;
  g.append("line")
    .attr("x1",0).attr("y1",0)
    .attr("x2",Math.cos(needleA)*(R-strokeW*1.5)).attr("y2",Math.sin(needleA)*(R-strokeW*1.5))
    .attr("stroke","#f1f5f9").attr("stroke-width",2).attr("stroke-linecap","round");
  g.append("circle").attr("r",5).attr("fill","#f1f5f9");

  // Labels
  g.append("text").attr("y",-R*0.15).attr("text-anchor","middle")
    .style("font-size","22px").style("fill","#f1f5f9").style("font-weight","700")
    .text(\`\${gauge.value}%\`);
  g.append("text").attr("y",R*0.25).attr("text-anchor","middle")
    .style("font-size","10px").style("fill","#94a3b8").text(gauge.label);

  // Min/max ticks
  g.append("text").attr("x",Math.cos(startAngle-Math.PI/2)*(R+10))
    .attr("y",Math.sin(startAngle-Math.PI/2)*(R+10)).attr("text-anchor","middle")
    .style("font-size","8px").style("fill","#64748b").text("0");
  g.append("text").attr("x",Math.cos(endAngle-Math.PI/2)*(R+10))
    .attr("y",Math.sin(endAngle-Math.PI/2)*(R+10)).attr("text-anchor","middle")
    .style("font-size","8px").style("fill","#64748b").text(gauge.max);
});
`;
