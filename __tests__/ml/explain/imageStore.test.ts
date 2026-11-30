// Batches of picture explanations kept with the model (M22): the last three stay, older ones are let go, and the estimate counts the model passes.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";

describe("kept picture explanations", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("keeps the last three batches with the model and reads them back", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    const store = await import("@/lib/project-store");
    await store.initProjectStore();
    store.setActiveProjectId("proj-1");
    const kept = await import("@/lib/ml/explain/image/store");
    const model = store.upsertAsset({ type: "modelArtifact", name: "digits", status: "ready", module: "modelBuilder", metadata: {} }, "proj-1")!;
    const batch = (at: number) => ({ at, part: "test", methods: ["saliency" as const], steps: 30, classIndex: null, images: [{ index: 0, ref: `r${at}`, chances: [0.1, 0.9], predicted: 1, explained: 1, pixels: [[[0]]], maps: {} }], sanity: [], labels: { [`r${at}`]: "1" } });
    expect(await kept.keepBatch("proj-1", model.id, { ...batch(0), images: [] })).toBe(false);
    for (let at = 1; at <= 4; at++) expect(await kept.keepBatch("proj-1", model.id, batch(at))).toBe(true);
    const refs = kept.batchesOf("proj-1", model.id);
    expect(refs.map((r) => r.at)).toEqual([4, 3, 2]);
    expect((await kept.loadBatch("proj-1", refs[0]))!.images[0].ref).toBe("r4");
    expect(await kept.loadBatch("proj-1", { ...refs[0], hash: "sha256-" + "0".repeat(64) })).toBeNull();
  });

  it("counts the model passes a batch takes", async () => {
    const { passesFor } = await import("@/lib/ml/explain/image/store");
    expect(passesFor(10, ["saliency", "gradcam"], 50)).toBe(30);
    expect(passesFor(10, ["integrated"], 50)).toBe(510);
  });
});
