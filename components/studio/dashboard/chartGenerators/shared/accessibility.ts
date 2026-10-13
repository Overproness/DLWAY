import { TEXT_DIM } from "./theme";

// Sets aria attributes on the SVG and adds a screen-reader title/desc
export function a11ySnippet(chartLabel: string): string {
  return `
d3.select(svg)
  .attr("role","img")
  .attr("aria-label", \`${chartLabel}: \${data.length} data points, range \${fmt(d3.min(data,d=>+d[keys[0]]||0))} to \${fmt(d3.max(data,d=>+d[keys[0]]||0))}\`);
d3.select(svg).insert("title","*").text(\`${chartLabel}\`);`.trim();
}