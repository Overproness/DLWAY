import { describe, expect, it, vi } from "vitest";
import { featureDocuments, searchFeatures } from "@/lib/search/catalog";
import { highlightRanges, indexDocument, normalize, queryTerms, rankDocuments, withinEdits } from "@/lib/search/matching";
import type { SearchDocument } from "@/lib/search/types";

// Importing/matching the catalog must never require project, workspace or persistence access.
vi.mock("@/lib/project-store", () => { throw new Error("Feature matching read project state"); });
vi.mock("@/lib/workspace-store", () => { throw new Error("Feature matching read workspace files"); });
vi.mock("@/lib/idb/db", () => { throw new Error("Feature matching read IndexedDB"); });

const doc = (id: string, title: string, patch: Partial<SearchDocument> = {}): SearchDocument => ({ id, title, module: "prepflow", kind: "tool", destination: { view: "prepflow" }, ...patch });

describe("Studio functionality search", () => {
  it("routes Transform to its Data Hub surface and imputation to PrepFlow", () => {
    expect(searchFeatures("transform")[0].destination).toEqual({ view: "data", surface: "transform" });
    expect(searchFeatures("imputation")[0].destination.view).toBe("prepflow");
  });
  it("finds module names, everyday task aliases and settings", () => {
    expect(searchFeatures("fill missing values").some(result => result.destination.view === "prepflow")).toBe(true);
    expect(searchFeatures("standardise").some(result => result.destination.view === "prepflow")).toBe(true);
    expect(searchFeatures("font size")[0].destination).toMatchObject({ view: "settings", section: "editor" });
    expect(searchFeatures("search files")[0].destination.view).toBe("search");
  });
  it("opens Add column inside Data Hub's Transform rather than PrepFlow", () => {
    for (const query of ["add column", "adding new column", "add a new column", "create a column", "new column"]) {
      expect(searchFeatures(query)[0]?.destination, query).toMatchObject({ view: "data", surface: "transform", section: "add-column" });
    }
    expect(searchFeatures("custom column")[0].destination).toMatchObject({ view: "data", surface: "transform", toolId: "derive-column" });
  });
  it("routes model and media preprocessing to PrepFlow", () => {
    for (const query of ["image augmentation", "resize images", "audio preprocessing", "mel spectrogram", "standard scaler", "one hot encoding", "imputation"]) {
      expect(searchFeatures(query)[0]?.destination.view, query).toBe("prepflow");
    }
  });
  it("does not offer duplicate preprocessing tools across both modules", () => {
    const homes = new Map<string, Set<string>>();
    for (const document of featureDocuments) {
      if (!document.id.startsWith("tool:") || !["transform", "prepflow"].includes(document.module)) continue;
      const id = document.destination.toolId!;
      const modules = homes.get(id) ?? new Set(); modules.add(document.module); homes.set(id, modules);
    }
    expect([...homes.values()].every(modules => modules.size === 1)).toBe(true);
  });
  it("contains only built-in functionalities and no project destinations", () => {
    expect(featureDocuments.length).toBeGreaterThan(100);
    expect(new Set(featureDocuments.map(document => document.id)).size).toBe(featureDocuments.length);
    expect(featureDocuments.every(document => ["module", "tool", "setting"].includes(document.kind))).toBe(true);
    for (const document of featureDocuments) expect(Object.keys(document.destination).every(key => ["view", "surface", "toolId", "section", "anchor", "action"].includes(key))).toBe(true);
    expect(searchFeatures("ask ai")[0].destination.action).toBe("studio-agent");
    expect(searchFeatures("private_customer_records_8675309.csv")).toEqual([]);
  });
  it("filters modules, tools and settings independently", () => {
    for (const [filter, kind] of [["modules", "module"], ["tools", "tool"], ["settings", "setting"]] as const) {
      const results = searchFeatures("", filter);
      expect(results.length).toBeGreaterThan(0);
      expect(results.every(result => result.document.kind === kind)).toBe(true);
    }
  });
  it("normalizes accents, camelCase, punctuation and quoted phrases", () => {
    expect(normalize("Café/customerAccount_North-West")).toBe("cafe customer account north west");
    expect(queryTerms('customerAccount "north west"')).toEqual([{ value: "customer", phrase: false }, { value: "account", phrase: false }, { value: "north west", phrase: true }]);
    expect(rankDocuments([indexDocument(doc("a", "North revenue west"))], '"north west"')).toEqual([]);
  });
  it("ranks exact names and exact task phrases before broad prefixes, metadata and typos", () => {
    const documents = [doc("metadata", "Elsewhere", { description: "standardize" }), doc("alias", "Scale", { aliases: ["standardize"] }), doc("prefix", "Standardize values"), doc("exact", "Standardize"), doc("typo", "Standardise")];
    const rank = (docs: SearchDocument[]) => rankDocuments(docs.map(indexDocument), "standardize").map(result => result.document.id);
    expect(rank(documents)).toEqual(["exact", "alias", "prefix", "metadata", "typo"]);
    expect(rank([...documents].reverse())).toEqual(rank(documents));
  });
  it("supports transpositions while keeping very short tokens precise", () => {
    expect(withinEdits("revenue", "reveneu", 1)).toBe(true);
    expect(rankDocuments([indexDocument(doc("a", "Join"))], "jon")).toEqual([]);
    expect(searchFeatures("imputaiton").some(result => result.destination.view === "prepflow")).toBe(true);
  });
  it("highlights folded accents at the original display offsets", () => {
    expect(highlightRanges("A Café report", "cafe")).toEqual([[2, 6]]);
  });
});
