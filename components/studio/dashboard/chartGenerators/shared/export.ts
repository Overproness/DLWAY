// SVG export + CSV copy — injected into iframe via postMessage listener
// These are snippets of JS code that run inside the iframe srcdoc

export const svgExportSnippet = `
window.addEventListener("message", function(e) {
  if(e.data === "export-svg") {
    const s = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([s], {type:"image/svg+xml"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "chart.svg"; a.click();
    URL.revokeObjectURL(url);
  }
  if(e.data === "export-csv") {
    const headers = ["name",...keys];
    const rows = data.map(d => headers.map(h => d[h]??'').join(","));
    const csv = [headers.join(","),...rows].join("\\n");
    navigator.clipboard.writeText(csv).catch(()=>{});
  }
});`.trim();