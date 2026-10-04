// Which pipelines use an asset — what a delete or trash is about to break.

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
  const revisions = await import("../../../lib/pipelines/definitions/revisionStore");
  const dependents = await import("../../../lib/pipelines/assets/dependents");
  return { revisions, dependents };
}

const read = (id: string, datasetId: string, versionId?: string): PipelineNode => ({
  id, operationId: "dataHub.readDataset", operationVersion: 1, inputs: [], outputs: ["output"],
  config: { projectId: "proj-1", datasetId, policy: versionId ? { policy: "pinned", versionId } : { policy: "latestReady" } },
});
const model = (id: string, modelAssetId: string): PipelineNode => ({ id, operationId: "ml.readModel", operationVersion: 1, inputs: [], outputs: ["model"], config: { projectId: "proj-1", modelAssetId } });

describe("findPipelinesUsing", () => {
  beforeEach(() => installLocalStorageShim());
  afterEach(() => uninstallLocalStorageShim());

  it("finds the pipelines whose draft reads the dataset, by name, and not the ones that don't", async () => {
    const { revisions, dependents } = await freshEnv();
    await revisions.saveDraft({ projectId: "proj-1", name: "Churn", nodes: [read("r", "ds-1")], edges: [], layout: {} });
    await revisions.saveDraft({ projectId: "proj-1", name: "Other", nodes: [read("r", "ds-2")], edges: [], layout: {} });
    await revisions.saveDraft({ projectId: "proj-1", name: "Alpha", nodes: [read("a", "ds-1"), read("b", "ds-1")], edges: [], layout: {} });
    const found = await dependents.findPipelinesUsing("proj-1", ["ds-1"]);
    expect(found.map((d) => [d.name, d.steps, d.inDraft, d.inPublished])).toEqual([["Alpha", 2, true, false], ["Churn", 1, true, false]]);
  });

  it("also finds a pipeline whose PUBLISHED revision uses it after the draft stopped (a schedule runs the published one)", async () => {
    const { revisions, dependents } = await freshEnv();
    const def = await revisions.saveDraft({ projectId: "proj-1", name: "Nightly", nodes: [read("r", "ds-1")], edges: [], layout: {} });
    await revisions.publishRevision({ projectId: "proj-1", definitionId: def.id, name: "Nightly", nodes: [read("r", "ds-1")], edges: [], requiredCapabilities: ["manualExecution"] });
    await revisions.saveDraft({ projectId: "proj-1", definitionId: def.id, name: "Nightly", nodes: [read("r", "ds-2")], edges: [], layout: {} });
    const [found] = await dependents.findPipelinesUsing("proj-1", ["ds-1"]);
    expect(found).toMatchObject({ name: "Nightly", inDraft: false, inPublished: true, steps: 1 });
  });

  it("finds a step pinned to one of the dataset's versions when asked about the versions too", async () => {
    const { revisions, dependents } = await freshEnv();
    await revisions.saveDraft({ projectId: "proj-1", name: "Pinned", nodes: [read("r", "ds-other", "v-7")], edges: [], layout: {} });
    expect(await dependents.findPipelinesUsing("proj-1", ["ds-1"])).toEqual([]);
    // the step reads ds-other, so it is only found through the version it is pinned to
    expect((await dependents.findPipelinesUsing("proj-1", ["ds-other"])).map((d) => d.name)).toEqual(["Pinned"]);
    expect((await dependents.findPipelinesUsing("proj-1", ["v-7"])).map((d) => d.name)).toEqual(["Pinned"]);
  });

  it("finds models too, and flags archived pipelines and ones with a schedule on", async () => {
    const { revisions, dependents } = await freshEnv();
    const def = await revisions.saveDraft({ projectId: "proj-1", name: "Scorer", nodes: [model("m", "model-1")], edges: [], layout: {} });
    await revisions.setTrigger(def.id, { kind: "interval", everyMinutes: 60, enabled: true });
    const quiet = await revisions.saveDraft({ projectId: "proj-1", name: "Quiet", nodes: [model("m", "model-1")], edges: [], layout: {} });
    await revisions.setTrigger(quiet.id, { kind: "interval", everyMinutes: 60, enabled: false });
    const found = await dependents.findPipelinesUsing("proj-1", ["model-1"]);
    expect(found.map((d) => [d.name, d.triggered])).toEqual([["Quiet", false], ["Scorer", true]]);
  });

  it("looks only at the given project, and asking about nothing finds nothing", async () => {
    const { revisions, dependents } = await freshEnv();
    await revisions.saveDraft({ projectId: "proj-1", name: "Mine", nodes: [read("r", "ds-1")], edges: [], layout: {} });
    await revisions.saveDraft({ projectId: "proj-2", name: "Theirs", nodes: [read("r", "ds-1")], edges: [], layout: {} });
    expect((await dependents.findPipelinesUsing("proj-1", ["ds-1"])).map((d) => d.name)).toEqual(["Mine"]);
    expect(await dependents.findPipelinesUsing("proj-1", [])).toEqual([]);
    expect(await dependents.findPipelinesUsing("proj-1", [""])).toEqual([]);
  });
});

describe("describeDependents", () => {
  it("says nothing for none, and names a few and counts the rest", async () => {
    const { dependents } = await freshEnv();
    const d = (name: string, triggered = false) => ({ definitionId: name, name, archived: false, steps: 1, inDraft: true, inPublished: false, triggered });
    expect(dependents.describeDependents([])).toBe("");
    expect(dependents.describeDependents([d("Churn", true)])).toBe("Used by 1 pipeline: “Churn” (scheduled). It will fail until another is chosen in its settings.");
    const many = dependents.describeDependents(["A", "B", "C", "D", "E", "F"].map((n) => d(n)));
    expect(many).toContain("Used by 6 pipelines: “A”, “B”, “C”, “D”, and 2 more.");
    expect(many).toContain("They will fail until another is chosen in their settings.");
  });
});
