// d3-templates/geographic.ts
// Templates: symbol_map, choropleth, density_map, polygon_map
// Note: Full choropleth/polygon maps require TopoJSON. These templates include
// a fallback schematic and instructions for loading external GeoJSON.

export const symbol_map = `// Symbol Map
// Loads world GeoJSON from CDN; symbols from hubData or sample city data
const margin={top:10,right:10,bottom:10,left:10};
const w=width-margin.left-margin.right, h=height-margin.top-margin.bottom;

const samplePoints=[
  {name:"New York",lat:40.71,lon:-74.01,value:820},
  {name:"London",lat:51.51,lon:-0.13,value:690},
  {name:"Tokyo",lat:35.68,lon:139.69,value:940},
  {name:"São Paulo",lat:-23.55,lon:-46.63,value:620},
  {name:"Mumbai",lat:19.08,lon:72.88,value:580},
  {name:"Lagos",lat:6.52,lon:3.38,value:310},
  {name:"Sydney",lat:-33.87,lon:151.21,value:450},
  {name:"Beijing",lat:39.91,lon:116.39,value:730},
  {name:"Cairo",lat:30.04,lon:31.24,value:290},
  {name:"Toronto",lat:43.65,lon:-79.38,value:420},
];

const points = hubData.length>0
  ? hubData.slice(0,20).map(d=>{
      const v=Object.values(d);
      return {name:String(v[0]),lat:+v[1]||0,lon:+v[2]||0,value:Math.abs(+v[3])||1};
    })
  : samplePoints;

const g=d3.select(svg).append("g").attr("transform",\`translate(\${margin.left},\${margin.top})\`);
const projection=d3.geoNaturalEarth1().scale(width/6.5).translate([w/2,h/2]);
const path=d3.geoPath().projection(projection);
const maxVal=d3.max(points,d=>d.value);
const rScale=d3.scaleSqrt().domain([0,maxVal]).range([4,24]);
const colorScale=d3.scaleSequential(d3.interpolateYlOrRd).domain([0,maxVal]);

// Load world map
fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
  .then(r=>r.json()).then(world=>{
    const countries=topojson.feature(world,world.objects.countries);
    g.append("g").selectAll("path").data(countries.features).join("path")
      .attr("d",path).attr("fill","#1e293b").attr("stroke","#334155").attr("stroke-width",0.5);
    g.append("path").datum({type:"Sphere"}).attr("d",path)
      .attr("fill","none").attr("stroke","#334155").attr("stroke-width",0.75);

    points.forEach(d=>{
      const coords=projection([d.lon,d.lat]);
      if(!coords)return;
      g.append("circle").attr("cx",coords[0]).attr("cy",coords[1]).attr("r",rScale(d.value))
        .attr("fill",colorScale(d.value)).attr("opacity",0.75)
        .attr("stroke","#0f1117").attr("stroke-width",1);
      if(rScale(d.value)>10){
        g.append("text").attr("x",coords[0]).attr("y",coords[1]+rScale(d.value)+10)
          .attr("text-anchor","middle").style("font-size","8px").style("fill","#94a3b8").text(d.name);
      }
    });
  }).catch(()=>{
    // Fallback: schematic layout if CDN unavailable
    g.append("rect").attr("width",w).attr("height",h).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",w/2).attr("y",h/2-8).attr("text-anchor","middle")
      .style("font-size","12px").style("fill","#94a3b8").text("Symbol Map, requires network to load world atlas.");
    g.append("text").attr("x",w/2).attr("y",h/2+12).attr("text-anchor","middle")
      .style("font-size","10px").style("fill","#64748b").text("Add topojson script or check your connection.");
  });

// Load topojson if not present
if(!window.topojson){
  const s=document.createElement("script");
  s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";
  s.onload=()=>location.reload();
  document.head.appendChild(s);
}
`;

export const choropleth = `// Choropleth Map (US States by value)
const g=d3.select(svg).append("g");
const projection=d3.geoAlbersUsa().scale(Math.min(width,height)*1.1).translate([width/2,height/2]);
const path=d3.geoPath().projection(projection);
const colorScale=d3.scaleSequential(d3.interpolateBlues).domain([0,100]);

const stateValues=hubData.length>0
  ? Object.fromEntries(hubData.map(d=>[String(Object.values(d)[0]),+Object.values(d)[1]||0]))
  : {};

const fallbackValues={California:95,Texas:88,Florida:74,New_York:82,Pennsylvania:67,
  Illinois:71,Ohio:59,Georgia:63,North_Carolina:55,Michigan:60};

if(!window.topojson){
  const s=document.createElement("script");
  s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";
  s.onload=()=>location.reload(); document.head.appendChild(s);
}

fetch("https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json")
  .then(r=>r.json()).then(us=>{
    const states=topojson.feature(us,us.objects.states);
    const names={"01":"Alabama","02":"Alaska","04":"Arizona","05":"Arkansas","06":"California",
      "08":"Colorado","09":"Connecticut","10":"Delaware","12":"Florida","13":"Georgia",
      "15":"Hawaii","16":"Idaho","17":"Illinois","18":"Indiana","19":"Iowa","20":"Kansas",
      "21":"Kentucky","22":"Louisiana","23":"Maine","24":"Maryland","25":"Massachusetts",
      "26":"Michigan","27":"Minnesota","28":"Mississippi","29":"Missouri","30":"Montana",
      "31":"Nebraska","32":"Nevada","33":"New Hampshire","34":"New Jersey","35":"New Mexico",
      "36":"New York","37":"North Carolina","38":"North Dakota","39":"Ohio","40":"Oklahoma",
      "41":"Oregon","42":"Pennsylvania","44":"Rhode Island","45":"South Carolina","46":"South Dakota",
      "47":"Tennessee","48":"Texas","49":"Utah","50":"Vermont","51":"Virginia","53":"Washington",
      "54":"West Virginia","55":"Wisconsin","56":"Wyoming"};
    g.selectAll("path").data(states.features).join("path")
      .attr("d",path)
      .attr("fill",d=>{
        const name=names[d.id.toString().padStart(2,"0")];
        const val=stateValues[name]??fallbackValues[name?.replace(/ /g,"_")]??Math.random()*100;
        return colorScale(val);
      })
      .attr("stroke","#0f1117").attr("stroke-width",0.75).attr("opacity",0.85);
    // Color legend
    const defs=d3.select(svg).append("defs");
    const lgGrad=defs.append("linearGradient").attr("id","cl");
    lgGrad.append("stop").attr("offset","0%").attr("stop-color",colorScale(0));
    lgGrad.append("stop").attr("offset","100%").attr("stop-color",colorScale(100));
    const lg=d3.select(svg).append("g").attr("transform",\`translate(20,\${height-30})\`);
    lg.append("rect").attr("width",120).attr("height",8).attr("fill","url(#cl)").attr("rx",2);
    lg.append("text").attr("y",20).style("font-size","9px").style("fill","#94a3b8").text("Low");
    lg.append("text").attr("x",120).attr("y",20).attr("text-anchor","end").style("font-size","9px").style("fill","#94a3b8").text("High");
  }).catch(()=>{
    g.append("rect").attr("width",width).attr("height",height).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",width/2).attr("y",height/2).attr("text-anchor","middle")
      .style("font-size","12px").style("fill","#94a3b8").text("Choropleth, requires network for atlas data.");
  });
`;

export const density_map = `// Density / Heatmap Overlay Map
const g=d3.select(svg).append("g");
const projection=d3.geoNaturalEarth1().scale(Math.min(width,height)/1.4).translate([width/2,height/2]);
const path=d3.geoPath().projection(projection);

const pts=hubData.length>0
  ? hubData.map(d=>{const v=Object.values(d);return {lon:+v[0]||0,lat:+v[1]||0,w:+v[2]||1};})
  : Array.from({length:80},()=>({lon:(Math.random()-0.5)*180,lat:(Math.random()-0.5)*120,w:Math.random()}));

if(!window.topojson){const s=document.createElement("script");s.src="https://cdn.jsdelivr.net/npm/topojson-client@3/dist/topojson-client.min.js";s.onload=()=>location.reload();document.head.appendChild(s);}

fetch("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json")
  .then(r=>r.json()).then(world=>{
    const countries=topojson.feature(world,world.objects.countries);
    g.append("g").selectAll("path").data(countries.features).join("path")
      .attr("d",path).attr("fill","#1e293b").attr("stroke","#334155").attr("stroke-width",0.5);

    // Density circles
    const maxW=d3.max(pts,d=>d.w);
    pts.forEach(p=>{
      const c=projection([p.lon,p.lat]);
      if(!c)return;
      g.append("circle").attr("cx",c[0]).attr("cy",c[1]).attr("r",12*(p.w/maxW)+4)
        .attr("fill","#ef4444").attr("opacity",0.25).attr("stroke","none");
    });
    pts.forEach(p=>{
      const c=projection([p.lon,p.lat]);
      if(!c)return;
      g.append("circle").attr("cx",c[0]).attr("cy",c[1]).attr("r",4)
        .attr("fill","#f87171").attr("opacity",0.6).attr("stroke","none");
    });
  }).catch(()=>{
    g.append("text").attr("x",width/2).attr("y",height/2).attr("text-anchor","middle")
      .style("fill","#94a3b8").style("font-size","12px").text("Density map requires network.");
  });
`;

export const polygon_map = `// Polygon Map (custom GeoJSON regions)
// Replace the URL below with your own GeoJSON endpoint or paste inline.
const GEOJSON_URL = "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson";
const COLORS=d3.schemeTableau10;

const g=d3.select(svg).append("g");
const projection=d3.geoNaturalEarth1().scale(Math.min(width,height)/1.4).translate([width/2,height/2]);
const path=d3.geoPath().projection(projection);

fetch(GEOJSON_URL)
  .then(r=>r.json())
  .then(geojson=>{
    g.selectAll("path").data(geojson.features).join("path")
      .attr("d",path).attr("fill",(d,i)=>COLORS[i%COLORS.length])
      .attr("opacity",0.7).attr("stroke","#0f1117").attr("stroke-width",0.5);
  })
  .catch(()=>{
    g.append("rect").attr("width",width).attr("height",height).attr("fill","#1e293b").attr("rx",4);
    g.append("text").attr("x",width/2).attr("y",height/2-10).attr("text-anchor","middle")
      .style("fill","#94a3b8").style("font-size","13px").text("Polygon Map");
    g.append("text").attr("x",width/2).attr("y",height/2+12).attr("text-anchor","middle")
      .style("fill","#64748b").style("font-size","10px").text("Point GEOJSON_URL to your GeoJSON file.");
  });
`;
