// Finding a pipeline: by words in its name, description, tags and what it uses.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { matchesPipelineSearch, tagsInUse } from "../../../lib/pipelines/definitions/search";
import type { PipelineNode } from "../../../lib/pipelines/types";

const def = (name: string, description?: string, tags?: string[]) => ({ name, description, tags });

describe("matchesPipelineSearch", () => {
  const churn = def("Churn model", "Retrain weekly from the CRM export", ["ml", "Weekly"]);

  it("finds everything for an empty query", () => {
    expect(matchesPipelineSearch("", churn, [])).toBe(true);
    expect(matchesPipelineSearch("   ", churn, [])).toBe(true);
  });

  it("matches words in the name, description and tags, without regard to case or order", () => {
    expect(matchesPipelineSearch("churn", churn, [])).toBe(true);
    expect(matchesPipelineSearch("CRM", churn, [])).toBe(true);
    expect(matchesPipelineSearch("weekly ml", churn, [])).toBe(true);
    expect(matchesPipelineSearch("export churn", churn, [])).toBe(true);
    expect(matchesPipelineSearch("churn nightly", churn, [])).toBe(false);
  });

  it("matches the names of the datasets and models a pipeline uses", () => {
    expect(matchesPipelineSearch("orders.csv", churn, ["orders.csv", "Customers"])).toBe(true);
    expect(matchesPipelineSearch("customers", churn, ["orders.csv", "Customers"])).toBe(true);
    expect(matchesPipelineSearch("invoices", churn, ["orders.csv"])).toBe(false);
  });

  it("tag: needs a tag exactly, and uses: needs part of an asset's name, and neither matches on prose", () => {
    expect(matchesPipelineSearch("tag:weekly", churn, [])).toBe(true);
    expect(matchesPipelineSearch("tag:week", churn, [])).toBe(false);
    expect(matchesPipelineSearch("tag:crm", churn, [])).toBe(false); // it is in the description, not a tag
    expect(matchesPipelineSearch("uses:order", churn, ["orders.csv"])).toBe(true);
    expect(matchesPipelineSearch("uses:churn", churn, ["orders.csv"])).toBe(false); // it is in the name, not something used
    expect(matchesPipelineSearch("tag:", churn, [])).toBe(false);
    expect(matchesPipelineSearch("uses:", churn, ["a"])).toBe(false);
    expect(matchesPipelineSearch("tag:ml uses:orders churn", churn, ["orders.csv"])).toBe(true);
  });

  it("copes with a pipeline that has no description or tags", () => {
    expect(matchesPipelineSearch("plain", def("Plain"), [])).toBe(true);
    expect(matchesPipelineSearch("tag:x", def("Plain"), [])).toBe(false);
  });
});

describe("tagsInUse", () => {
  it("counts tags across pipelines without regard to case, most used first, keeping the first spelling", () => {
    const tags = tagsInUse([def("a", undefined, ["Sales", "ml"]), def("b", undefined, ["sales"]), def("c", undefined, ["ml", "zeta"]), def("d")]);
    expect(tags).toEqual([{ tag: "ml", count: 2 }, { tag: "Sales", count: 2 }, { tag: "zeta", count: 1 }]);
  });
});

describe("assetNamesForDefinition", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  async function setup() {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const projectStore = await import("../../../lib/project-store");
    await projectStore.initProjectStore();
    projectStore.setActiveProjectId("proj-1");
    projectStore.ensureProject("proj-1", "proj-1");
    const put = (id: string, type: string, name: string) => projectStore.upsertAsset({ id, type: type as never, name, status: "ready", module: "dataHub", inputs: [], metadata: {} }, "proj-1");
    const revisions = await import("../../../lib/pipelines/definitions/revisionStore");
    const search = await import("../../../lib/pipelines/definitions/search");
    return { put, revisions, search };
  }
  const read = (id: string, datasetId: string): PipelineNode => ({ id, operationId: "dataHub.readDataset", operationVersion: 1, config: { projectId: "proj-1", datasetId, policy: { policy: "latestReady" } }, inputs: [], outputs: ["output"] });

  it("lists what the draft and the published revision use, once each, and leaves out what no longer exists", async () => {
    const { put, revisions, search } = await setup();
    put("ds-orders", "dataSource", "orders.csv");
    put("ds-customers", "dataSource", "customers.csv");
    const published = await revisions.publishRevision({ projectId: "proj-1", name: "p", nodes: [read("a", "ds-orders")], edges: [], requiredCapabilities: ["manualExecution"] });
    // the draft has moved on to another dataset (and one that is not in the project)
    await revisions.saveDraft({ projectId: "proj-1", definitionId: published.definitionId, name: "p", nodes: [read("a", "ds-customers"), read("b", "ds-gone")], edges: [], layout: {} });
    const definition = (await revisions.getDefinition(published.definitionId))!;
    expect((await search.assetNamesForDefinition("proj-1", definition)).sort()).toEqual(["customers.csv", "orders.csv"]);
  });
});
