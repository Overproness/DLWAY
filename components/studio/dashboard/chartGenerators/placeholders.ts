// dashboard/chartGenerators/placeholders.ts
import type { ChartGenerator } from "./types";

const placeholder = (name: string): ChartGenerator => () => `
// ${name} placeholder – not yet implemented in the visual editor.
const g = d3.select(svg);
g.append("rect").attr("width", width).attr("height", height).attr("fill", "#1e293b").attr("rx", 8);
g.append("text").attr("x", width/2).attr("y", height/2 - 10).attr("text-anchor", "middle")
  .style("fill", "#94a3b8").style("font-size", "16px").text("${name}");
g.append("text").attr("x", width/2).attr("y", height/2 + 16).attr("text-anchor", "middle")
  .style("fill", "#64748b").style("font-size", "12px").text("Visual coming soon");
`;

export const shapeMap      = placeholder("Shape Map");
export const azureMaps     = placeholder("Azure Maps");
export const keyInfluencers = placeholder("Key Influencers");
export const qaVisual      = placeholder("Q&A Visual");
export const smartNarrative = placeholder("Smart Narrative");