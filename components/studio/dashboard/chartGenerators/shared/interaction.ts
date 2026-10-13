import { TEXT_DIM, GRID_DASH, TEXT_BRIGHT } from "./theme";

// Hover dim/brighten for any selection of rects or paths
export function hoverDimSnippet(selector: string): string {
  return `
${selector}
  .on("mouseover", function() {
    d3.selectAll(".interactive-mark").attr("opacity", 0.25);
    d3.select(this).attr("opacity", 1);
  })
  .on("mouseout", function() {
    d3.selectAll(".interactive-mark").attr("opacity", op);
  });`.trim();
}

// Crosshair vertical line that follows mouse on a transparent overlay rect
export function crosshairSnippet(): string {
  return `
const crossV = g.append("line")
  .attr("y1",0).attr("y2",h)
  .style("stroke","${GRID_DASH}").style("stroke-width","1")
  .style("stroke-dasharray","4,3").style("opacity",0).style("pointer-events","none");

g.append("rect")
  .attr("width",w).attr("height",h)
  .attr("fill","none").style("pointer-events","all")
  .on("mousemove", function(event) {
    const [mx] = d3.pointer(event);
    const xVals = data.map(d => x(d.name));
    const closest = xVals.reduce((a,b) => Math.abs(b-mx) < Math.abs(a-mx) ? b : a);
    crossV.attr("x1",closest).attr("x2",closest).style("opacity",1);
  })
  .on("mouseleave", () => crossV.style("opacity",0));`.trim();
}

// Dot hover: expand on mouseover, shrink on mouseout + tooltip
export function dotHoverSnippet(keysVar: string): string {
  return `
dots
  .on("mouseover", function(event, d) {
    d3.select(this).raise().transition().duration(100).attr("r",6).attr("stroke-width",2.5);
    d3.selectAll(".interactive-mark").filter(function(){ return this !== event.currentTarget; })
      .attr("opacity", 0.3);
    const seriesRows = ${keysVar}.map((kk,ii) => {
      const row = data.find(r => r.name === d.name);
      return \`<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:\${COLORS[ii%COLORS.length]};margin-right:5px"></span><span style="color:${TEXT_BRIGHT}">\${kk}</span>: \${fmt(+(row?.[kk]??0))}\`;
    }).join("<br/>");
    showTip(\`<div style="font-weight:600;margin-bottom:4px;color:${TEXT_BRIGHT}">\${d.name}</div>\${seriesRows}\`, event);
  })
  .on("mousemove", event => {
    tip.style("left",(event.clientX+14)+"px").style("top",(event.clientY-32)+"px");
  })
  .on("mouseout", function() {
    d3.select(this).transition().duration(100).attr("r",3.5).attr("stroke-width",1.5);
    d3.selectAll(".interactive-mark").attr("opacity", op);
    hideTip();
  });`.trim();
}

// Click-to-select a dot — single selection, re-click deselects
export function dotSelectSnippet(): string {
  return `
let selectedName = null;
dots.on("click", function(event, d) {
  event.stopPropagation();
  if (selectedName === d.name) {
    selectedName = null;
    dots.attr("stroke","#0f1117").attr("stroke-width",1.5).attr("r",3.5);
  } else {
    selectedName = d.name;
    dots.attr("stroke","#0f1117").attr("stroke-width",1.5).attr("r",3.5);
    d3.select(this).attr("stroke","${TEXT_BRIGHT}").attr("stroke-width",2.5).attr("r",5.5);
  }
});
d3.select("body").on("click.deselect", () => {
  selectedName = null;
  dots.attr("stroke","#0f1117").attr("stroke-width",1.5).attr("r",3.5);
});`.trim();
}

// Keyboard arrow navigation through x-axis points
export function keyboardNavSnippet(): string {
  return `
let focusIdx = -1;
const focusRing = g.append("circle")
  .attr("r",8).attr("fill","none")
  .attr("stroke","${TEXT_BRIGHT}").attr("stroke-width",1.5)
  .attr("stroke-dasharray","3,2").style("opacity",0).style("pointer-events","none");

d3.select("body").on("keydown.linechart", function(event) {
  if(!["ArrowLeft","ArrowRight","Escape"].includes(event.key)) return;
  event.preventDefault();
  if(event.key === "Escape") {
    focusIdx = -1; focusRing.style("opacity",0); hideTip(); return;
  }
  focusIdx = event.key === "ArrowRight"
    ? Math.min(focusIdx+1, data.length-1)
    : Math.max(focusIdx-1, 0);
  if(focusIdx < 0) focusIdx = 0;
  const d = data[focusIdx];
  const cx = x(d.name), cy = y(+d[keys[0]]||0);
  focusRing.attr("cx",cx).attr("cy",cy).style("opacity",1);
  const rows = keys.map((k,i) => \`<span style="color:\${COLORS[i%COLORS.length]}">\${k}</span>: \${fmt(+d[k]||0)}\`).join("<br/>");
  tip.html(\`<div style="font-weight:600;color:${TEXT_BRIGHT}">\${d.name}</div>\${rows}\`)
    .style("opacity",1)
    .style("left",(cx+margin.left+14)+"px")
    .style("top",(cy+margin.top-32)+"px");
});`.trim();
}