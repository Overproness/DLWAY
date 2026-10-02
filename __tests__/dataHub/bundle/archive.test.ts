import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

async function setup() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats");
  const projectStore = await import("../../../lib/project-store");
  const { useDatasetStore } = await import("../../../lib/dataHub/store/datasetStore");
  const { ingestFolderAsDataset } = await import("../../../lib/dataHub/ingestFolderDataset");
  const archive = await import("../../../lib/dataHub/bundle/archive");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  // The shim's OPFS root doubles as the "project folder" the user would pick.
  const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("project-folder", { create: true });
  return { useDatasetStore, ingestFolderAsDataset, archive, opfs, folder };
}

describe("archive to disk", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("moves only unshared files to disk, then restores them in place keeping later edits", async () => {
    const env = await setup();
    const shared = () => new File(["shared,1\n"], "shared.csv");
    const a = await env.ingestFolderAsDataset("proj-1", "alpha", [
      { file: shared(), relativePath: "shared.csv" },
      { file: new File(["only-alpha,2\n"], "own.csv"), relativePath: "own.csv" },
    ]);
    await env.ingestFolderAsDataset("proj-1", "beta", [{ file: shared(), relativePath: "shared.csv" }]);

    const store = env.useDatasetStore.getState();
    const version = store.versions[store.datasets[a.datasetId].currentVersionId];
    const assets = await store.listAllAssets(version.treeId);
    const ownHash = assets.find((x) => x.path === "own.csv")!.blob!.hash;
    const sharedHash = assets.find((x) => x.path === "shared.csv")!.blob!.hash;

    await store.setArchiveState(a.datasetId, { archivedAt: 1 });
    const { archive } = await env.archive.offloadDataset("proj-1", a.datasetId, env.folder);

    expect(archive.bundlePath).toBe(`.dlway/archive/${a.datasetId}.dlway`);
    expect(archive.freedBytes).toBe("only-alpha,2\n".length);
    expect(await env.opfs.getBlobByHash("proj-1", ownHash)).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", sharedHash)).not.toBeNull();
    expect(env.useDatasetStore.getState().datasets[a.datasetId].archive).toEqual(archive);

    // Edits made while archived survive the restore.
    await env.useDatasetStore.getState().renameDataset(a.datasetId, "alpha renamed");
    await env.archive.restoreDataset("proj-1", a.datasetId, env.folder);

    const restored = env.useDatasetStore.getState().datasets[a.datasetId];
    expect(restored.archive).toBeUndefined();
    expect(restored.archivedAt).toBeUndefined();
    expect(restored.name).toBe("alpha renamed");
    expect(await (await env.opfs.getBlobByHash("proj-1", ownHash))!.text()).toBe("only-alpha,2\n");
    await expect(env.folder.getDirectoryHandle(".dlway").then((d) => d.getDirectoryHandle("archive")).then((d) => d.getFileHandle(`${a.datasetId}.dlway`))).rejects.toThrow();
  });

  it("reports a missing archive file", async () => {
    const env = await setup();
    const a = await env.ingestFolderAsDataset("proj-1", "alpha", [{ file: new File(["x"], "x.csv"), relativePath: "x.csv" }]);
    await env.archive.offloadDataset("proj-1", a.datasetId, env.folder);
    const archiveDir = await (await env.folder.getDirectoryHandle(".dlway")).getDirectoryHandle("archive");
    await archiveDir.removeEntry(`${a.datasetId}.dlway`);
    await expect(env.archive.restoreDataset("proj-1", a.datasetId, env.folder)).rejects.toBeInstanceOf(env.archive.ArchiveFileMissingError);
  });
});
