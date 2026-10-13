import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import type { PipelineNode } from "../../../lib/pipelines/types";

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const refs = await import("../../../lib/pipelines/assets/references");
  const put = (id: string, type: string, name: string, status = "ready") =>
    projectStore.upsertAsset({ id, type: type as never, name, status: status as never, module: "dataHub", inputs: [], metadata: {} }, "proj-1")!;
  return { projectStore, refs, put };
}

const node = (id: string, operationId: string, config: Record<string, unknown>): PipelineNode => ({ id, operationId, operationVersion: 1, config: { projectId: "proj-1", ...config }, inputs: [], outputs: [] });

describe("finding what a pipeline points at that this project doesn't have", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("reports a missing dataset, and nothing when it is there", async () => {
    const { refs, put } = await freshEnv();
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-gone", policy: { policy: "latestReady" } });
    const missing = refs.findUnresolved("proj-1", [read]);
    expect(missing).toEqual([expect.objectContaining({ nodeId: "read", path: "datasetId", currentId: "ds-gone", label: "Dataset", kind: "asset", types: ["dataSource"] })]);

    put("ds-gone", "dataSource", "iris.csv");
    expect(refs.findUnresolved("proj-1", [read])).toEqual([]);
  });

  it("counts an asset of the wrong kind, an archived one, and an empty choice as missing", async () => {
    const { refs, put } = await freshEnv();
    put("model-1", "modelArtifact", "a model");
    put("old", "dataSource", "archived data", "archived");
    const nodes = [node("a", "dataHub.readDataset", { datasetId: "model-1", policy: { policy: "latestReady" } }), node("b", "dataHub.readDataset", { datasetId: "old", policy: { policy: "latestReady" } }), node("c", "report.refreshDashboard", { datasetId: "" })];
    expect(refs.findUnresolved("proj-1", nodes).map((m) => m.nodeId)).toEqual(["a", "b", "c"]);
  });

  it("finds every kind of asset a step can hold, including one dataset per PrepFlow source", async () => {
    const { refs } = await freshEnv();
    const nodes = [
      node("recipe", "dataHub.applyRecipe", { datasetId: "d1", recipeAssetId: "r1", primary: { policy: "latestReady" } }),
      node("flow", "prepFlow.runGraph", { prepFlowAssetId: "f1", sources: { "source-a": { datasetId: "d2", policy: { policy: "latestReady" } }, "source-b": { datasetId: "d3", policy: { policy: "latestReady" } } } }),
      node("model", "ml.readModel", { modelAssetId: "m1" }),
      node("fitted", "ml.readFitted", { fittedAssetId: "x1" }),
      node("train", "ml.trainModelGraph", { modelGraphAssetId: "g1" }),
      node("fit", "ml.fitPreprocessing", { prepFlowAssetId: "f2" }),
    ];
    const found = refs.findUnresolved("proj-1", nodes);
    expect(found.map((m) => `${m.nodeId}:${m.path}`)).toEqual([
      "recipe:datasetId",
      "recipe:recipeAssetId",
      "flow:prepFlowAssetId",
      "flow:sources.source-a.datasetId",
      "flow:sources.source-b.datasetId",
      "model:modelAssetId",
      "fitted:fittedAssetId",
      "train:modelGraphAssetId",
      "fit:prepFlowAssetId",
    ]);
    expect(found.find((m) => m.path === "sources.source-b.datasetId")!.pinPath).toBe("sources.source-b.policy");
  });

  it("looks at an output dataset only when the step appends to an existing one", async () => {
    const { refs } = await freshEnv();
    const dedicated = node("s1", "ml.splitDataset", { output: { mode: "dedicated" } });
    const existing = node("s2", "ml.splitDataset", { output: { mode: "existing", datasetId: "ds-x" } });
    const found = refs.findUnresolved("proj-1", [dedicated, existing]);
    expect(found).toEqual([expect.objectContaining({ nodeId: "s2", path: "output.datasetId", label: "Output dataset" })]);
  });

  it("reports a pinned version that is gone even though its dataset is there", async () => {
    const { refs, put } = await freshEnv();
    put("ds-1", "dataSource", "iris.csv");
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-1", policy: { policy: "pinned", versionId: "dsv-gone" } });
    expect(refs.findUnresolved("proj-1", [read])).toEqual([expect.objectContaining({ kind: "pin", path: "policy.versionId", currentId: "dsv-gone", label: "Dataset version" })]);
    put("dsv-gone", "datasetVersion", "v2");
    expect(refs.findUnresolved("proj-1", [read])).toEqual([]);
  });

  it("ignores operations it has no slots for, and settings that aren't there", async () => {
    const { refs } = await freshEnv();
    // A setting that isn't there at all isn't a reference to something missing; the step's own validation reports it.
    expect(refs.findUnresolved("proj-1", [node("q", "ml.qualityGate", { conditions: [] }), node("p", "prepFlow.runGraph", {})])).toEqual([]);
  });
});

describe("choosing what takes the place of a missing asset", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("lists the project's assets of the right kind", async () => {
    const { refs, put } = await freshEnv();
    put("d1", "dataSource", "iris.csv");
    put("d2", "dataSource", "reviews.csv");
    put("d3", "dataSource", "old.csv", "archived");
    put("m1", "modelArtifact", "a model");
    expect(refs.candidatesFor("proj-1", ["dataSource"]).map((c) => c.id).sort()).toEqual(["d1", "d2"]);
    expect(refs.candidatesFor("proj-1", ["modelArtifact"])).toEqual([{ id: "m1", name: "a model" }]);
    expect(refs.candidatesFor("proj-1", ["prepFlow"])).toEqual([]);
  });

  it("puts the chosen asset in place, without touching the original step", async () => {
    const { refs } = await freshEnv();
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-gone", policy: { policy: "latestReady" } });
    const [missing] = refs.findUnresolved("proj-1", [read]);
    const fixed = refs.applyReplacement(read, missing, "ds-new");
    expect((fixed.config as { datasetId: string }).datasetId).toBe("ds-new");
    expect((read.config as { datasetId: string }).datasetId).toBe("ds-gone");
  });

  it("sends a pin back to the latest version when its dataset is replaced. It belonged to the old dataset", async () => {
    const { refs } = await freshEnv();
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-gone", policy: { policy: "pinned", versionId: "dsv-old" } });
    const [missing] = refs.findUnresolved("proj-1", [read]);
    const fixed = refs.applyReplacement(read, missing, "ds-new");
    expect(fixed.config).toMatchObject({ datasetId: "ds-new", policy: { policy: "latestReady" } });
  });

  it("does the same for one source of a PrepFlow step and leaves the others alone", async () => {
    const { refs } = await freshEnv();
    const flow = node("flow", "prepFlow.runGraph", {
      prepFlowAssetId: "f1",
      sources: { a: { datasetId: "da", policy: { policy: "pinned", versionId: "va" } }, b: { datasetId: "db", policy: { policy: "pinned", versionId: "vb" } } },
    });
    const missingB = refs.findUnresolved("proj-1", [flow]).find((m) => m.path === "sources.b.datasetId")!;
    const fixed = refs.applyReplacement(flow, missingB, "db-new").config as { sources: Record<string, { datasetId: string; policy: unknown }> };
    expect(fixed.sources.b).toEqual({ datasetId: "db-new", policy: { policy: "latestReady" } });
    expect(fixed.sources.a).toEqual({ datasetId: "da", policy: { policy: "pinned", versionId: "va" } });
  });

  it("returns a missing pin to the latest version with no choice needed", async () => {
    const { refs, put } = await freshEnv();
    put("ds-1", "dataSource", "iris.csv");
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-1", policy: { policy: "pinned", versionId: "dsv-gone" } });
    const [missing] = refs.findUnresolved("proj-1", [read]);
    expect(refs.applyReplacement(read, missing).config).toMatchObject({ datasetId: "ds-1", policy: { policy: "latestReady" } });
    expect(refs.findUnresolved("proj-1", [refs.applyReplacement(read, missing)])).toEqual([]);
  });

  it("does nothing when no replacement was chosen or the setting isn't there", async () => {
    const { refs } = await freshEnv();
    const read = node("read", "dataHub.readDataset", { datasetId: "ds-gone", policy: { policy: "latestReady" } });
    const [missing] = refs.findUnresolved("proj-1", [read]);
    expect(refs.applyReplacement(read, missing)).toBe(read);
    const bogus = { ...missing, path: "nope.deeper" };
    expect((refs.applyReplacement(read, bogus, "x").config as Record<string, unknown>).nope).toBeUndefined();
    const evil = { ...missing, path: "__proto__.polluted" };
    refs.applyReplacement(read, evil, "x");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("listing the asset slots of a pipeline and pointing them elsewhere", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  const prep = node("prep", "prepFlow.runGraph", {
    prepFlowAssetId: "flow-1",
    sources: { "source-a": { datasetId: "ds-a", policy: { policy: "pinned", versionId: "v-a1" } }, "source-b": { datasetId: "ds-b", policy: { policy: "latestReady" } } },
    output: { mode: "existing", datasetId: "ds-out" },
  });

  it("lists every slot with its pin, whether or not the asset exists, including one slot per wildcard key", async () => {
    const { refs } = await freshEnv();
    const slots = refs.listAssetSlots([prep, node("read", "dataHub.readDataset", { datasetId: "ds-a", policy: { policy: "latestReady" } })]);
    expect(slots.map((s) => [s.nodeId, s.path, s.assetId, s.pinnedVersionId])).toEqual([
      ["prep", "prepFlowAssetId", "flow-1", undefined],
      ["prep", "sources.source-a.datasetId", "ds-a", "v-a1"],
      ["prep", "sources.source-b.datasetId", "ds-b", undefined],
      ["prep", "output.datasetId", "ds-out", undefined],
      ["read", "datasetId", "ds-a", undefined],
    ]);
  });

  it("replaces ids only at slots, keeps a pin whose version was mapped, and resets one that wasn't", async () => {
    const { refs } = await freshEnv();
    const ids = new Map([["ds-a", "new-a"], ["ds-b", "new-b"], ["flow-1", "new-flow"]]);
    const carried = refs.remapAssetSlots([prep], ids, new Map([["v-a1", "new-v-a1"]]))[0].config as Record<string, any>;
    expect(carried.prepFlowAssetId).toBe("new-flow");
    expect(carried.sources["source-a"]).toEqual({ datasetId: "new-a", policy: { policy: "pinned", versionId: "new-v-a1" } });
    expect(carried.sources["source-b"].datasetId).toBe("new-b");
    expect(carried.output.datasetId).toBe("ds-out"); // not in the map: untouched

    const reset = refs.remapAssetSlots([prep], ids)[0].config as Record<string, any>;
    expect(reset.sources["source-a"]).toEqual({ datasetId: "new-a", policy: { policy: "latestReady" } });
  });

  it("leaves a string that only looks like a mapped id alone when it isn't in a slot", async () => {
    const { refs } = await freshEnv();
    const code = node("code", "code.runScript", { code: "ds-a", params: { which: "ds-a" } });
    expect(refs.remapAssetSlots([code], new Map([["ds-a", "new-a"]]))[0]).toBe(code);
  });
});
