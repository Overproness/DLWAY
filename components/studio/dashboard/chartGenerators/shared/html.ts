// Helper for chart types that render as styled HTML (tables, KPI tiles)
// instead of SVG. The iframe harness (ChartArea.buildD3Iframe) only clears
// the <svg> and any ".d3-tooltip" between re-renders, so HTML-based charts
// must own a single persistent container and clear it themselves on every
// render() call (render() re-runs on data change AND on resize).
export const htmlRootSnippet = `
let root = document.getElementById("html-root");
if (!root) {
  root = document.createElement("div");
  root.id = "html-root";
  root.style.width = "100%";
  root.style.height = "100%";
  root.style.overflow = "auto";
  document.getElementById("chart-inner").appendChild(root);
}
root.innerHTML = "";
svg.style.display = "none";
root.style.display = "block";
`.trim();

/** Charts that fall back to SVG on a later render must restore default svg display + hide the html root. */
export const htmlRootHideSnippet = `
const _root = document.getElementById("html-root");
if (_root) _root.style.display = "none";
svg.style.display = "block";
`.trim();
