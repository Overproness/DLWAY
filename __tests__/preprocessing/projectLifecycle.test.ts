import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";

beforeEach(() => { vi.resetModules(); vi.stubGlobal("indexedDB", new IDBFactory()); installLocalStorageShim(); });
afterEach(() => { uninstallLocalStorageShim(); vi.unstubAllGlobals(); });

it("preserves the graph without datasets and restores each project's own workflow", async () => {
  const projects = await import("@/lib/project-store");
  const { bindPrepFlowProject } = await import("@/hooks/use-prepflow-project");
  const { usePrepFlowStore: store } = await import("@/lib/ml/preprocessing/prepFlowStore");
  await projects.initProjectStore();
  projects.ensureProject("a", "A"); projects.ensureProject("b", "B");
  projects.setActiveProjectId("a");
  let close = bindPrepFlowProject("a");
  store.getState().attachDataset("X", "X.csv");
  const graphId = store.getState().graph!.id;
  store.getState().setAvailableDatasets([]);
  store.getState().reconcileSourceNodes();
  expect(store.getState().graph?.nodes).toHaveLength(1);
  close(); projects.setActiveProjectId("b"); close = bindPrepFlowProject("b");
  expect(store.getState().graph).toBeNull();
  expect(store.getState().nodeResults).toEqual({});
  store.getState().attachDataset("Y", "Y.csv");
  close(); projects.setActiveProjectId("a"); close = bindPrepFlowProject("a");
  expect(store.getState().graph?.id).toBe(graphId);
  expect(store.getState().attachedDatasetIds).toEqual(["X"]);
  projects.upsertAsset({ id: graphId, type: "prepFlow", name: "Saved workflow", module: "prepFlow", status: "ready", metadata: {} }, "a");
  store.getState().setNodePosition("source-X", { x: 300, y: 200 });
  close();
  expect(projects.peekProject("a")?.assets[graphId].status).toBe("ready"); await projects.flushPendingProjectWrites();
});
