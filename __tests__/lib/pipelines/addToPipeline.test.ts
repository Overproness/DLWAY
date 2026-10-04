// @vitest-environment jsdom
// "Add to pipeline" from other modules: the request that carries one step to the Pipelines view.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";

describe("add a step to a pipeline", () => {
  beforeEach(() => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    installLocalStorageShim();
    vi.resetModules();
  });
  afterEach(() => uninstallLocalStorageShim());

  it("hands one step to the Pipelines view, for a chosen pipeline or a new one", async () => {
    const nav = await import("../../../lib/studioNavigation");
    const add = await import("../../../lib/pipelines/operations/addToPipeline");
    const seen: unknown[] = [];
    window.addEventListener(nav.OPEN_VIEW_EVENT, (e) => seen.push((e as CustomEvent).detail));

    add.requestAddStep({ operationId: "dataHub.readDataset", config: { datasetId: "ds-1" }, suggestedName: "iris pipeline" });
    const first = nav.consumeOpenViewRequest("pipelines");
    expect(first).toMatchObject({ view: "pipelines", target: undefined });
    const step = add.addStepFrom(first);
    expect(step).toMatchObject({ operationId: "dataHub.readDataset", config: { datasetId: "ds-1" }, suggestedName: "iris pipeline" });
    expect(typeof step!.token).toBe("string");

    add.requestAddStep({ operationId: "ml.readModel", config: { modelAssetId: "m" } }, "def-9");
    const second = nav.consumeOpenViewRequest("pipelines");
    expect(second!.target).toEqual({ definitionId: "def-9" });
    expect(add.addStepFrom(second)!.operationId).toBe("ml.readModel");
    expect(seen).toHaveLength(2);
  });

  it("gives every request its own token, so the editor adds each one exactly once", async () => {
    const nav = await import("../../../lib/studioNavigation");
    const add = await import("../../../lib/pipelines/operations/addToPipeline");
    add.requestAddStep({ operationId: "a", config: {} });
    const a = add.addStepFrom(nav.consumeOpenViewRequest("pipelines"))!;
    add.requestAddStep({ operationId: "a", config: {} });
    const b = add.addStepFrom(nav.consumeOpenViewRequest("pipelines"))!;
    expect(a.token).not.toBe(b.token);
  });

  it("reads nothing from a request that doesn't carry a step, or carries a malformed one", async () => {
    const add = await import("../../../lib/pipelines/operations/addToPipeline");
    expect(add.addStepFrom(null)).toBeNull();
    expect(add.addStepFrom({ view: "pipelines" })).toBeNull();
    expect(add.addStepFrom({ view: "pipelines", target: { definitionId: "d" } })).toBeNull();
    expect(add.addStepFrom({ view: "pipelines", payload: { kind: "somethingElse" } })).toBeNull();
    expect(add.addStepFrom({ view: "pipelines", payload: { kind: "addStep", step: { operationId: 5, token: "t" } } })).toBeNull();
    expect(add.addStepFrom({ view: "pipelines", payload: { kind: "addStep", step: { operationId: "x" } } })).toBeNull();
  });

  it("builds the same step for an asset that dragging it onto the canvas would", async () => {
    const add = await import("../../../lib/pipelines/operations/addToPipeline");
    expect(await add.stepForAsset("proj-1", "dataSource", "ds-1")).toEqual({ operationId: "dataHub.readDataset", config: { projectId: "proj-1", datasetId: "ds-1", policy: { policy: "latestReady" } } });
    expect(await add.stepForAsset("proj-1", "modelArtifact", "m-1")).toEqual({ operationId: "ml.readModel", config: { projectId: "proj-1", modelAssetId: "m-1" } });
    // a workflow that was never saved has no graph to run, so there is no step
    expect(await add.stepForAsset("proj-1", "prepFlow", "never-saved")).toBeNull();
    expect(await add.stepForAsset("proj-1", "generatedCode", "x")).toBeNull();
  });

  it("makes a dashboard refresh step from a dataset, and names a new pipeline after what it was made for", async () => {
    const add = await import("../../../lib/pipelines/operations/addToPipeline");
    expect(add.refreshDashboardStep("proj-1", "ds-1")).toEqual({ operationId: "report.refreshDashboard", config: { projectId: "proj-1", datasetId: "ds-1" } });
    expect(add.suggestedPipelineName("iris_qa.csv")).toBe("iris_qa pipeline");
    expect(add.suggestedPipelineName("Sales data")).toBe("Sales data pipeline");
    expect(add.suggestedPipelineName("  ")).toBe("Untitled pipeline");
  });
});
