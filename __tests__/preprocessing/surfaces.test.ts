import { describe, it, expect } from "vitest";
import { requireTransform, getAllTransforms } from "../../lib/ml/preprocessing/registry";
import {
  DATA_HUB_TRANSFORMS,
  DATA_HUB_TRANSFORM_IDS,
  getTransformsForSurface,
  isTransformOnSurface,
  getDataHubRibbon,
} from "../../lib/ml/preprocessing/surfaces";

describe("transform surface split", () => {
  it("every allowlisted id resolves in the registry (catches renames)", () => {
    for (const entry of DATA_HUB_TRANSFORMS) {
      expect(() => requireTransform(entry.transformId), entry.transformId).not.toThrow();
    }
  });

  it("has no duplicate ids in the allowlist", () => {
    const ids = DATA_HUB_TRANSFORMS.map((e) => e.transformId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is exactly 29 transforms", () => {
    expect(DATA_HUB_TRANSFORMS).toHaveLength(29);
    expect(DATA_HUB_TRANSFORM_IDS.size).toBe(29);
  });

  it("getTransformsForSurface('dataHub') returns exactly the allowlist", () => {
    const ids = getTransformsForSurface("dataHub").map((t) => t.id).sort();
    expect(ids).toEqual([...DATA_HUB_TRANSFORM_IDS].sort());
  });

  it("PrepFlow's surface still contains every transform (nothing removed by default)", () => {
    const prepflowIds = new Set(getTransformsForSurface("prepflow").map((t) => t.id));
    const allIds = getAllTransforms().map((t) => t.id);
    for (const id of allIds) {
      expect(prepflowIds.has(id), `expected ${id} to remain visible on prepflow`).toBe(true);
    }
  });

  it("excludes fitted/ML-only transforms from the DataHub surface", () => {
    const excluded = [
      "one-hot-encode", "ordinal-encode", "target-encode", "min-max-scaling",
      "z-score-standardization", "pca", "smote", "impute-constant", "impute-statistic",
      "custom-code", "tfidf-vectorize", "image-resize", "mel-spectrogram", "lag-lead",
    ];
    for (const id of excluded) {
      expect(isTransformOnSurface(id, "dataHub"), id).toBe(false);
      expect(DATA_HUB_TRANSFORM_IDS.has(id), id).toBe(false);
    }
  });

  it("isTransformOnSurface matches the allowlist for dataHub", () => {
    for (const id of DATA_HUB_TRANSFORM_IDS) {
      expect(isTransformOnSurface(id, "dataHub")).toBe(true);
    }
  });

  it("getDataHubRibbon groups by column/row/reduce/combine/quality, ordered, with no ml group", () => {
    const ribbon = getDataHubRibbon();
    expect(Object.keys(ribbon).sort()).toEqual(["column", "combine", "quality", "reduce", "row"].sort());

    const total = Object.values(ribbon).reduce((n, list) => n + list.length, 0);
    expect(total).toBe(29);

    expect(ribbon.column.map((t) => t.id)).toEqual([
      "rename-column", "cast-type", "column-select", "reorder-columns", "split-column",
      "merge-columns", "format-column", "trim-whitespace", "normalize-case",
      "sanitize-column-names", "derive-column", "hash-column",
    ]);
    expect(ribbon.row.map((t) => t.id)).toEqual([
      "filter-rows", "sort-rows", "deduplicate-rows", "drop-missing-rows", "drop-empty-records",
    ]);
    expect(ribbon.combine.map((t) => t.id)).toEqual(["join", "union", "promote-header", "melt", "pivot"]);
    expect(ribbon.quality.map((t) => t.id)).toEqual(["assert-not-null", "assert-range", "assert-unique"]);
  });

  it("ribbon entries carry the transform's real name unless a label override is set", () => {
    const ribbon = getDataHubRibbon();
    const rename = ribbon.column.find((t) => t.id === "rename-column")!;
    expect(rename.name).toBe("Rename Column");
  });
});

describe("transform ribbon layout", () => {
  it("places every DataHub transform on some tab, so none is unreachable", async () => {
    const { resolveRibbon, RIBBON_LAYOUT } = await import("../../lib/dataHub/transform/ribbonLayout");
    const available = Object.values(getDataHubRibbon()).flat();
    const tabs = resolveRibbon(available);
    const shown = new Set(tabs.flatMap((tab) => tab.groups.flatMap((group) => group.items.map((t) => t.id))));
    expect([...shown].sort()).toEqual(available.map((t) => t.id).sort());
    // Everything is placed by the layout itself, not rescued by the "More" fallback.
    expect(tabs.flatMap((tab) => tab.groups).some((group) => group.caption === "More")).toBe(false);
    expect(RIBBON_LAYOUT.length).toBeGreaterThan(1);
  });

  it("puts a transform the layout doesn't know about in a More group on the last tab", async () => {
    const { resolveRibbon } = await import("../../lib/dataHub/transform/ribbonLayout");
    const tabs = resolveRibbon([{ id: "filter-rows" }, { id: "brand-new-transform" }]);
    const last = tabs[tabs.length - 1];
    expect(last.groups[last.groups.length - 1]).toEqual({ caption: "More", items: [{ id: "brand-new-transform" }] });
  });

  it("drops ids that aren't available, and groups left empty", async () => {
    const { resolveRibbon } = await import("../../lib/dataHub/transform/ribbonLayout");
    const tabs = resolveRibbon([{ id: "filter-rows" }]);
    expect(tabs.map((tab) => tab.id)).toEqual(["home"]);
    expect(tabs[0].groups.map((group) => group.caption)).toEqual(["Reduce rows"]);
  });
});
