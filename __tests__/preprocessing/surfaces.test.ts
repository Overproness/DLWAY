import { describe, it, expect } from "vitest";
import { requireTransform, getAllTransforms } from "../../lib/ml/preprocessing/registry";
import catalog from "../../lib/search/tool-catalog.json";
import {
  DATA_HUB_TRANSFORMS,
  DATA_HUB_TRANSFORM_IDS,
  DATA_HUB_GRID_TRANSFORM_IDS,
  getTransformsForSurface,
  isTransformOnSurface,
  getDataHubRibbon,
} from "../../lib/ml/preprocessing/surfaces";

// How many tools the Transform window offers. Bump it when a tool is added on purpose, so a tool never joins the allowlist by accident.
const EXPECTED_TOOLS = 74;

/** The tools a group listed first, in order; tools added later come after them, so adding one does not rewrite this list. */
function expectStartsWith(actual: string[], expected: string[]) {
  expect(actual.slice(0, expected.length)).toEqual(expected);
}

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

  it("keeps a deliberate table-shaping allowlist for Transform", () => {
    expect(DATA_HUB_TRANSFORMS).toHaveLength(EXPECTED_TOOLS);
    expect(DATA_HUB_TRANSFORM_IDS.size).toBe(EXPECTED_TOOLS);
  });

  it("getTransformsForSurface('dataHub') returns exactly the allowlist", () => {
    const ids = getTransformsForSurface("dataHub").map((t) => t.id).sort();
    expect(ids).toEqual([...DATA_HUB_TRANSFORM_IDS].sort());
  });

  it("assigns every visible tool one home without palette duplicates", () => {
    const prepflowIds = new Set(getTransformsForSurface("prepflow").map((t) => t.id));
    const dataHubIds = new Set(getTransformsForSurface("dataHub").map((t) => t.id));
    const hiddenOnPurpose = new Set(["split-dataset", "row-split", ...DATA_HUB_GRID_TRANSFORM_IDS]);
    const allIds = getAllTransforms().map((t) => t.id).filter((id) => !hiddenOnPurpose.has(id));
    for (const id of hiddenOnPurpose) expect(prepflowIds.has(id), `${id} is hidden from PrepFlow's palette`).toBe(false);
    for (const id of allIds) {
      expect(Number(prepflowIds.has(id)) + Number(dataHubIds.has(id)), `${id} has exactly one palette`).toBe(1);
    }
    expect([...prepflowIds].filter(id => dataHubIds.has(id))).toEqual([]);
  });

  it("excludes fitted/ML-only transforms from the DataHub surface", () => {
    const excluded = [
      "one-hot-encode", "ordinal-encode", "target-encode", "min-max-scaling",
      "z-score-standardization", "pca", "smote", "impute-constant", "impute-statistic",
      "custom-code", "tfidf-vectorize", "image-resize", "image-augment", "image-normalize", "mel-spectrogram", "resample-waveform", "lag-lead",
      "impute-model", "select-features", "cluster-rows", "detect-anomalies", "project-rows", "learn-rules", "topic-model", "score-sentiment", "regression-analysis",
    ];
    for (const id of excluded) {
      expect(isTransformOnSurface(id, "dataHub"), id).toBe(false);
      expect(DATA_HUB_TRANSFORM_IDS.has(id), id).toBe(false);
      expect(isTransformOnSurface(id, "prepflow"), id).toBe(true);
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
    expect(total).toBe(EXPECTED_TOOLS);

    expectStartsWith(ribbon.column.map((t) => t.id), [
      "rename-column", "cast-type", "column-select", "reorder-columns", "split-column",
      "merge-columns", "format-column", "trim-whitespace", "normalize-case",
      "sanitize-column-names", "derive-column", "hash-column", "bin",
      "conditional-column", "index-column", "duplicate-column", "extract-date-parts", "date-difference", "rank-column", "running-total", "percent-of-total", "parse-values", "parse-structured", "derive-columns", "build-structured", "fill-series", "normalize-delimited-tokens", "schema-discovery", "ip-convert", "url-parse",
    ]);
    expectStartsWith(ribbon.row.map((t) => t.id), [
      "filter-rows", "sort-rows", "deduplicate-rows", "drop-missing-rows", "drop-empty-records", "keep-rows", "keep-duplicates", "reverse-rows", "remove-errors", "generate-sequence", "expand-rows", "generate-date-table",
    ]);
    expectStartsWith(ribbon.combine.map((t) => t.id), ["join", "union", "promote-header", "melt", "pivot", "transpose", "demote-header", "flatten-hierarchy"]);
    expect(ribbon.quality).toEqual([]); // ML validation assertions live in PrepFlow.
  });

  it("ribbon entries carry the transform's real name unless a label override is set", () => {
    const ribbon = getDataHubRibbon();
    const rename = ribbon.column.find((t) => t.id === "rename-column")!;
    expect(rename.name).toBe("Rename Column");
  });
  it("generates search tools from the same single-surface assignments", () => {
    for (const [surface, module] of [["dataHub", "transform"], ["prepflow", "prepflow"]] as const) {
      expect(catalog.filter(tool => tool.module === module).map(tool => tool.id).sort()).toEqual(getTransformsForSurface(surface).map(tool => tool.id).sort());
    }
  });
  it("keeps existing saved steps registered after moving their palette entry", () => {
    for (const id of ["derive-column", "join", "impute-model", "image-resize"]) expect(requireTransform(id)).toBeDefined();
    expect(isTransformOnSurface("does-not-exist", "prepflow")).toBe(false);
    expect(isTransformOnSurface("row-split", "prepflow")).toBe(false);
    for (const id of DATA_HUB_GRID_TRANSFORM_IDS) {
      expect(isTransformOnSurface(id, "dataHub")).toBe(true);
      expect(isTransformOnSurface(id, "prepflow")).toBe(false);
    }
  });
});

describe("transform ribbon layout", () => {
  it("places every DataHub transform on some tab, so none is unreachable", async () => {
    const { resolveRibbon, RIBBON_LAYOUT } = await import("../../lib/dataHub/transform/ribbonLayout");
    const available = Object.values(getDataHubRibbon()).flat();
    const tabs = resolveRibbon(available);
    const shown = new Set(tabs.flatMap((tab) => tab.groups.flatMap((group) => [...group.items, ...group.compactItems].map((t) => t.id))));
    expect([...shown].sort()).toEqual(available.map((t) => t.id).sort());
    // Everything is placed by the layout itself, not rescued by the "More" fallback.
    expect(tabs.flatMap((tab) => tab.groups).some((group) => group.caption === "More")).toBe(false);
    expect(RIBBON_LAYOUT.length).toBeGreaterThan(1);
  });

  it("puts a transform the layout doesn't know about in a More group on the last tab", async () => {
    const { resolveRibbon } = await import("../../lib/dataHub/transform/ribbonLayout");
    const tabs = resolveRibbon([{ id: "filter-rows" }, { id: "brand-new-transform" }]);
    const last = tabs[tabs.length - 1];
    expect(last.groups[last.groups.length - 1]).toEqual({ caption: "More", items: [{ id: "brand-new-transform" }], compactItems: [] });
  });

  it("drops ids that aren't available, and groups left empty", async () => {
    const { resolveRibbon } = await import("../../lib/dataHub/transform/ribbonLayout");
    const tabs = resolveRibbon([{ id: "filter-rows" }]);
    expect(tabs.map((tab) => tab.id)).toEqual(["home"]);
    expect(tabs[0].groups.map((group) => group.caption)).toEqual(["Reduce rows"]);
  });
});
