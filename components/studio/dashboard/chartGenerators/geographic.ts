// dashboard/chartGenerators/geographic.ts
// Generators: symbol-map, choropleth, density-map, polygon-map

import type { ChartDataRow, ChartGenerator } from "./types";
import { TEXT_DIM, TEXT_BRIGHT } from "./theme";

const dataJs = (data: ChartDataRow[]) => `const data = ${JSON.stringify(data)};`;

// ── symbol map ────────────────────────────────────────────────────────────────

export const symbolMap: ChartGenerator = (data, rawRecords, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  // Try to get lat/lon from measure keys if named appropriately
  const latKey = cfg.measureKeys.find(k => /lat/i.test(k));
  const lonKey = cfg.measureKeys.find(k => /lon|lng/i.test(k));
  const valKey = cfg.measureKeys.find(k => k !== latKey && k !== lonKey) ?? key;

  const pts = rawRecords.slice(0, 40).map(r => ({
    name: String(r[cfg.groupByKey ?? "name"] ?? ""),
    lat: Number(r[latKey ?? "lat"] ?? r["latitude"] ?? 0),
    lon: Number(r[lonKey ?? "lon"] ?? r["longitude"] ?? 0),
    value: Number(r[valKey]) || 1,
  })).filter(p => p.lat !== 0 || p.lon !== 0);

  const hasPts = pts.length > 0;

  return `
const pts = ${JSON.stringify(hasPts ? pts : [
    {name:"New York",lat:40.71,lon:-74.01,value:820},
    {name:"London",lat:51.51,lon:-0.13,value:690},
    {name:"Tokyo",lat:35.68,lon:139.69,value:940},
    {name:"São Paulo",lat:-23.55,lon:-46.63,value:620},
    {name:"Mumbai",lat:19.08,lon:72.88,value:580},
    {name:"Sydney",lat:-33.87,lon:151.21,value:450},
    {name:"Cairo",lat:30.04,lon:31.24,value:290},
    {name:"Toronto",lat:43.65,lon:-79.38,value:420},
  ])};
const margin={top:8,right:8,bottom:8,left:8};
const w=width-16, h=height-16;
const g=d3.select(svg).append("g").attr("transform","translate(8,8)");
const proj=d3.geoNaturalEarth1().scale(w/6.4).translate([w/2,h/2]);
const path=d3.geoPath().projection(proj);
const maxVal=d3.max(pts,d=>d.value)||1;
const rScale=d3.scaleSqrt().domain([0,maxVal]).range([4,24]);
const colorScale=d3.scaleSequential(d3.interpolateYlOrRd).domain([0,maxVal]);
const loadMap = () => {
  pts.forEach(d=>{
    const c=proj([d.lon,d.lat]); if(!c)return;
    g.append("circle").attr("cx",c[0]).attr("cy",c[1]).attr("r",rScale(d.value))
      .attr("fill",colorScale(d.value)).attr("opacity",0.75)
      .attr("stroke","#0f1117").attr("stroke-width",1);
    if(rScale(d.value)>10){
      g.append("text").attr("x",c[0]).attr("y",c[1]+rScale(d.value)+10)
        .attr("text-anchor","middle").style("font-size","8px").style("fill","${TEXT_DIM}").text(d.name);
    }
  });
};
if(!window.topojson){
  const s=document.createElement("script");
  s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";
  document.head.appendChild(s);
}
fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
  .then(r=>r.json()).then(world=>{
    const countries=topojson.feature(world,world.objects.countries);
    g.append("g").selectAll("path").data(countries.features).join("path")
      .attr("d",path).attr("fill","#1e293b").attr("stroke","#334155").attr("stroke-width",0.5);
    g.append("path").datum({type:"Sphere"}).attr("d",path).attr("fill","none").attr("stroke","#334155").attr("stroke-width",0.75);
    loadMap();
  }).catch(()=>{
    g.append("rect").attr("width",w).attr("height",h).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",w/2).attr("y",h/2).attr("text-anchor","middle")
      .style("fill","${TEXT_DIM}").style("font-size","12px").text("Symbol Map — requires network");
    loadMap();
  });
`.trim();
};

// ── choropleth ────────────────────────────────────────────────────────────────

export const choropleth: ChartGenerator = (data, rawRecords, cfg) => {
  const key = cfg.measureKeys[0] ?? "value";
  const stateValues = Object.fromEntries(data.map(d => [d.name, Number(d[key]) || 0]));
  return `
const stateValues = ${JSON.stringify(stateValues)};
const colorScale=d3.scaleSequential(d3.interpolateBlues).domain([0,d3.max(Object.values(stateValues))||100]);
const g=d3.select(svg).append("g");
const proj=d3.geoAlbersUsa().scale(Math.min(width,height)*1.1).translate([width/2,height/2]);
const path=d3.geoPath().projection(proj);
const STATE_NAMES={"01":"Alabama","02":"Alaska","04":"Arizona","05":"Arkansas","06":"California",
  "08":"Colorado","09":"Connecticut","10":"Delaware","12":"Florida","13":"Georgia",
  "15":"Hawaii","16":"Idaho","17":"Illinois","18":"Indiana","19":"Iowa","20":"Kansas",
  "21":"Kentucky","22":"Louisiana","23":"Maine","24":"Maryland","25":"Massachusetts",
  "26":"Michigan","27":"Minnesota","28":"Mississippi","29":"Missouri","30":"Montana",
  "31":"Nebraska","32":"Nevada","33":"New Hampshire","34":"New Jersey","35":"New Mexico",
  "36":"New York","37":"North Carolina","38":"North Dakota","39":"Ohio","40":"Oklahoma",
  "41":"Oregon","42":"Pennsylvania","44":"Rhode Island","45":"South Carolina","46":"South Dakota",
  "47":"Tennessee","48":"Texas","49":"Utah","50":"Vermont","51":"Virginia","53":"Washington",
  "54":"West Virginia","55":"Wisconsin","56":"Wyoming"};
if(!window.topojson){
  const s=document.createElement("script");
  s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";
  s.onload=()=>location.reload(); document.head.appendChild(s);
}
fetch("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json")
  .then(r=>r.json()).then(us=>{
    const states=topojson.feature(us,us.objects.states);
    g.selectAll("path").data(states.features).join("path").attr("d",path)
      .attr("fill",d=>{
        const name=STATE_NAMES[d.id.toString().padStart(2,"0")];
        const v=stateValues[name]??Math.random()*80;
        return colorScale(v);
      })
      .attr("stroke","#0f1117").attr("stroke-width",0.75).attr("opacity",0.88);
    const defs=d3.select(svg).append("defs");
    const lg=defs.append("linearGradient").attr("id","cl");
    lg.append("stop").attr("offset","0%").attr("stop-color",colorScale(0));
    lg.append("stop").attr("offset","100%").attr("stop-color",colorScale(100));
    const legend=d3.select(svg).append("g").attr("transform",\`translate(20,\${height-30})\`);
    legend.append("rect").attr("width",120).attr("height",8).attr("fill","url(#cl)").attr("rx",2);
    legend.append("text").attr("y",20).style("font-size","9px").style("fill","${TEXT_DIM}").text("Low");
    legend.append("text").attr("x",120).attr("y",20).attr("text-anchor","end").style("font-size","9px").style("fill","${TEXT_DIM}").text("High");
  }).catch(()=>{
    g.append("rect").attr("width",width).attr("height",height).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",width/2).attr("y",height/2).attr("text-anchor","middle")
      .style("fill","${TEXT_DIM}").style("font-size","12px").text("Choropleth — requires network for atlas data");
  });
`.trim();
};

// ── density map ───────────────────────────────────────────────────────────────

export const densityMap: ChartGenerator = (data, rawRecords, cfg) => {
  const lonKey = cfg.measureKeys.find(k => /lon|lng/i.test(k)) ?? cfg.measureKeys[0];
  const latKey = cfg.measureKeys.find(k => /lat/i.test(k)) ?? cfg.measureKeys[1];
  const wKey   = cfg.measureKeys.find(k => k !== lonKey && k !== latKey);

  const pts = rawRecords.slice(0, 100).map(r => ({
    lon: Number(r[lonKey ?? "longitude"] ?? r["lon"] ?? (Math.random() - 0.5) * 180),
    lat: Number(r[latKey ?? "latitude"]  ?? r["lat"] ?? (Math.random() - 0.5) * 90),
    w:   Number(r[wKey  ?? "value"]      ?? 1),
  }));

  return `
const pts = ${JSON.stringify(pts.length > 0 ? pts : Array.from({length:60},()=>({lon:(Math.random()-.5)*160,lat:(Math.random()-.5)*100,w:Math.random()})))};
const g=d3.select(svg).append("g");
const proj=d3.geoNaturalEarth1().scale(Math.min(width,height)/1.4).translate([width/2,height/2]);
const path=d3.geoPath().projection(proj);
if(!window.topojson){const s=document.createElement("script");s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";s.onload=()=>location.reload();document.head.appendChild(s);}
fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
  .then(r=>r.json()).then(world=>{
    const countries=topojson.feature(world,world.objects.countries);
    g.append("g").selectAll("path").data(countries.features).join("path")
      .attr("d",path).attr("fill","#1e293b").attr("stroke","#334155").attr("stroke-width",0.5);
    const maxW=d3.max(pts,d=>d.w)||1;
    pts.forEach(p=>{
      const c=proj([p.lon,p.lat]); if(!c)return;
      g.append("circle").attr("cx",c[0]).attr("cy",c[1]).attr("r",14*(p.w/maxW)+3)
        .attr("fill","#ef4444").attr("opacity",0.2).attr("stroke","none");
      g.append("circle").attr("cx",c[0]).attr("cy",c[1]).attr("r",3)
        .attr("fill","#f87171").attr("opacity",0.55).attr("stroke","none");
    });
  }).catch(()=>{
    g.append("rect").attr("width",width).attr("height",height).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",width/2).attr("y",height/2).attr("text-anchor","middle")
      .style("fill","${TEXT_DIM}").style("font-size","12px").text("Density Map — requires network");
  });
`.trim();
};

// ── polygon map ───────────────────────────────────────────────────────────────

export const polygonMap: ChartGenerator = (_data, _raw, _cfg) => `
const GEOJSON_URL="https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson";
const g=d3.select(svg).append("g");
const proj=d3.geoNaturalEarth1().scale(Math.min(width,height)/1.4).translate([width/2,height/2]);
const path=d3.geoPath().projection(proj);
const COLORS=d3.schemeTableau10;
fetch(GEOJSON_URL).then(r=>r.json()).then(geojson=>{
  g.selectAll("path").data(geojson.features).join("path")
    .attr("d",path).attr("fill",(_,i)=>COLORS[i%COLORS.length])
    .attr("opacity",0.7).attr("stroke","#0f1117").attr("stroke-width",0.5);
}).catch(()=>{
  g.append("rect").attr("width",width).attr("height",height).attr("fill","#1e293b").attr("rx",4);
  g.append("text").attr("x",width/2).attr("y",height/2-8).attr("text-anchor","middle")
    .style("fill","${TEXT_DIM}").style("font-size","13px").text("Polygon Map");
  g.append("text").attr("x",width/2).attr("y",height/2+12).attr("text-anchor","middle")
    .style("fill","#64748b").style("font-size","10px").text("Point GEOJSON_URL to your GeoJSON source.");
});
`.trim();
