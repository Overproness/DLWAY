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

  it("is exactly 91 transforms: the 30 first tools, the 18 wrangling tools added after them, Remove errors and Replace errors, and the 13 statistics, what-if, solver and row-making tools, the date table and hierarchy tools of a data model, the Lorenz, survival and session tools, Parse Values, Parse JSON / XML, Select Features, Cluster Rows, Detect Anomalies, Cluster Quality, Market Basket Rules, Geo Calculate, Graph Analysis, Shortest Paths the seven time-series tools and six text-mining tools", () => {
    expect(DATA_HUB_TRANSFORMS).toHaveLength(91);
    expect(DATA_HUB_TRANSFORM_IDS.size).toBe(91);
  });

  it("getTransformsForSurface('dataHub') returns exactly the allowlist", () => {
    const ids = getTransformsForSurface("dataHub").map((t) => t.id).sort();
    expect(ids).toEqual([...DATA_HUB_TRANSFORM_IDS].sort());
  });

  it("PrepFlow's surface still contains every transform (nothing removed by default), except the ones hidden on purpose", () => {
    const prepflowIds = new Set(getTransformsForSurface("prepflow").map((t) => t.id));
    // Hidden from every palette: Data Hub assigns train / validation / test, so PrepFlow no longer offers its own split.
    const hiddenOnPurpose = new Set(["split-dataset", "row-split"]);
    const allIds = getAllTransforms().map((t) => t.id).filter((id) => !hiddenOnPurpose.has(id));
    for (const id of hiddenOnPurpose) expect(prepflowIds.has(id), `${id} is hidden from PrepFlow's palette`).toBe(false);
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
    expect(total).toBe(91);

    expect(ribbon.column.map((t) => t.id)).toEqual([
      "rename-column", "cast-type", "column-select", "reorder-columns", "split-column",
      "merge-columns", "format-column", "trim-whitespace", "normalize-case",
      "sanitize-column-names", "derive-column", "hash-column", "bin",
      "conditional-column", "index-column", "duplicate-column", "extract-date-parts", "date-difference", "rank-column", "running-total", "percent-of-total", "sessionize", "parse-values", "parse-structured", "select-features", "cluster-rows", "detect-anomalies", "geo-calculate", "rolling-window", "difference-series", "decompose-series", "detect-changepoints", "text-tokens", "detect-language", "score-sentiment", "topic-model", "text-similarity", "extract-keywords",
    ]);
    expect(ribbon.row.map((t) => t.id)).toEqual([
      "filter-rows", "sort-rows", "deduplicate-rows", "drop-missing-rows", "drop-empty-records", "keep-rows", "keep-duplicates", "reverse-rows", "remove-errors", "generate-sequence", "expand-rows", "generate-date-table",
    ]);
    expect(ribbon.combine.map((t) => t.id)).toEqual(["join", "union", "promote-header", "melt", "pivot", "transpose", "demote-header", "flatten-hierarchy"]);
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
