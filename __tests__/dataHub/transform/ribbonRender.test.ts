import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../lib/ml/preprocessing/transforms";
import { TransformRibbon, type RibbonCommandGroup } from "../../../components/studio/datahub/transform/TransformRibbon";
import { RIBBON_PRESETS } from "../../../lib/dataHub/transform/ribbonPresets";

const commands: RibbonCommandGroup[] = [
  {
    tabId: "home",
    caption: "Keep or remove rows",
    commands: RIBBON_PRESETS.filter((p) => p.tabId === "home").map((p) => ({ id: p.id, label: p.label, hint: p.hint, icon: p.icon, small: true, onRun: () => {} })),
  },
  { tabId: "home", caption: "Query", commands: [{ id: "refresh-preview", label: "Refresh preview", hint: "again", icon: "refresh", onRun: () => {} }] },
];

describe("the ribbon, drawn", () => {
  const html = renderToStaticMarkup(createElement(TransformRibbon, { onAddStep: () => {}, commands }));

  it("offers table-shaping tabs without ML or media analysis tabs", () => {
    for (const label of ["Home", "Transform", "Reshape", "Add column", "Parse", "Statistics", "Data quality"]) expect(html).toContain(`>${label}`);
    for (const label of ["Time series", "Text &amp; map", "Machine learning"]) expect(html).not.toContain(`>${label}`);
  });

  it("draws the rarely used tools of the open tab as small buttons beside the large ones", () => {
    expect(html).toContain("data-ribbon-compact");
    for (const label of ["Keep duplicates", "Reverse rows", "Keep top rows", "Remove alternate rows"]) expect(html).toContain(label);
    // The presets sit in the group of Keep rows, not in a group of their own.
    expect(html.match(/Keep or remove rows<\/span>/g)).toHaveLength(1);
  });

  it("puts the window's own command in a group of its own after the tools", () => {
    expect(html.indexOf("Combine</span>")).toBeLessThan(html.indexOf("Query</span>"));
    expect(html).toContain("Refresh preview");
  });
});
