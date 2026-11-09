import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { StreamRecord } from "@/lib/dataHub/streaming/records";

vi.mock("@/lib/project-store", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/project-store")>();
  return { ...actual, getProjectLockState: () => "leader", subscribeProjectLock: () => () => {} };
});

beforeEach(() => { vi.resetModules(); vi.stubGlobal("indexedDB", new IDBFactory()); installLocalStorageShim(); installOpfsShim(); });
afterEach(() => { uninstallLocalStorageShim(); uninstallOpfsShim(); vi.unstubAllGlobals(); });

it("persists checkpoints as versions and resolves them as a pipeline source after reload", async () => {
  const project = await import("@/lib/project-store");
  await project.initProjectStore(); project.ensureProject("capture-project", "Capture"); project.setActiveProjectId("capture-project");
  const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore");
  await useDatasetStore.getState().load("capture-project");
  const { saveCapture } = await import("@/lib/dataHub/streaming/saveCapture");
  const rows: StreamRecord[] = [{ received_at: "2026-11-09T12:00:00Z", transport: "serial", payload: '{"temperature":21}', "data.temperature": 21 }];
  const id = await saveCapture("capture-project", "Sensor capture", rows);
  const firstVersion = useDatasetStore.getState().datasets[id].currentVersionId;
  rows.push({ ...rows[0], "data.temperature": 22 });
  expect(await saveCapture("capture-project", "Sensor capture", rows, id)).toBe(id);
  await useDatasetStore.getState().load("capture-project");
  const dataset = useDatasetStore.getState().datasets[id];
  const version = useDatasetStore.getState().versions[dataset.currentVersionId!];
  expect(dataset.tags).toContain("stream-capture");
  expect(version.stats.rowCount).toBe(2);
  expect(version.id).not.toBe(firstVersion);
  const { resolveDatasetVersion } = await import("@/lib/pipelines/assets/resolveDatasetVersion");
  const resolved = await resolveDatasetVersion("capture-project", id, { policy: "latestReady" });
  expect(resolved.ok).toBe(true);
  if (!resolved.ok) throw new Error(resolved.message);
  expect(resolved.version.id).toBe(version.id);
  const assets = await useDatasetStore.getState().listAllAssets(version.treeId);
  const { getBlobByHash } = await import("@/lib/dataHub/storage/opfs");
  const blob = await getBlobByHash("capture-project", assets[0].blob!.hash);
  expect(await blob!.text()).toContain("data.temperature");
  expect(await blob!.text()).toContain("22");
  project.setActiveProjectId("another-project");
  await expect(saveCapture("capture-project", "Wrong project", rows, id)).rejects.toThrow("project changed");
});
