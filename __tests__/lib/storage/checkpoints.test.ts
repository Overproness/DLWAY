// Saved training progress in the storage manager: one item for each model with a slot in this browser's file storage, counted as the item's own bytes, deleted slot by slot.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

let projectStore: { flushPendingProjectWrites(): Promise<void>; setActiveProjectId(id: string | null): void } | null = null;

async function setup() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const store = await import("../../../lib/project-store");
  await store.initProjectStore();
  store.ensureProject("p1", "p1");
  store.setActiveProjectId("p1");
  projectStore = store;
  const checkpoints = await import("../../../lib/ml/browserCheckpoints");
  const storage = await import("../../../lib/storage");
  const dir = (await checkpoints.browserCheckpointDir("p1"))!;
  const save = async (name: string, epoch: number, total: number) => {
    const slot = await dir.getDirectoryHandle(name, { create: true });
    const handle = await (slot as unknown as { getFileHandle(n: string, o: { create: boolean }): Promise<{ createWritable(): Promise<WritableStream> }> }).getFileHandle("latest.json", { create: true });
    const writer = (await handle.createWritable()).getWriter();
    await writer.write(new TextEncoder().encode(JSON.stringify({ weightDataBase64: "A".repeat(2000), trainingState: { epoch, totalEpochs: total } })));
    await writer.close();
  };
  return { checkpoints, storage, save };
}

describe("saved training progress in the storage manager", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(async () => {
    await projectStore?.flushPendingProjectWrites();
    projectStore?.setActiveProjectId(null);
    projectStore = null;
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("lists each model's slot under Model Builder with its size and where it stopped", async () => {
    const { storage, save } = await setup();
    await save("fashion-cnn", 7, 20);
    await save("done-one", 5, 5);
    const report = await storage.scanProjectStorage("p1");
    const stopped = report.items.find((item) => item.id === "checkpoint:fashion-cnn")!;
    expect(stopped).toMatchObject({ kind: "checkpoint", module: "modelBuilder", title: "Saved progress: fashion-cnn", actions: ["delete"] });
    expect(stopped.subtitle).toMatch(/^epoch 7 of 20 · .* · can be resumed$/);
    expect(stopped.bytes).toBeGreaterThan(2000);
    expect(report.items.find((item) => item.id === "checkpoint:done-one")!.subtitle).toMatch(/finished$/);
    expect(report.modules.reduce((sum, m) => sum + m.bytes, 0)).toBe(report.totalBytes);
  });

  it("deletes one slot and leaves the others", async () => {
    const { storage, checkpoints, save } = await setup();
    await save("a", 1, 9);
    await save("b", 2, 9);
    const report = await storage.scanProjectStorage("p1");
    await storage.deleteStorageItem("p1", report.items.find((item) => item.id === "checkpoint:a")!, "delete");
    expect((await checkpoints.listBrowserCheckpoints("p1")).map((s) => s.name)).toEqual(["b"]);
  });
});
