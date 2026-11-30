// A deployment gets the ranges and typical values of data nobody profiled in the Data Hub: they are worked out from the version itself, and the Data Hub's own records are left as they are.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../helpers/opfsShim";
import type { DatasetAsset } from "@/lib/dataHub/model/types";

describe("the profile a deployment reads", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("is worked out for a version that was never profiled", async () => {
    (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
    vi.resetModules();
    await import("@/lib/dataHub/formats/index");
    const projectStore = await import("@/lib/project-store");
    await projectStore.initProjectStore();
    projectStore.ensureProject("proj-1", "proj-1");
    projectStore.setActiveProjectId("proj-1");
    const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore");
    await useDatasetStore.getState().load("proj-1");
    const { putBlob } = await import("@/lib/dataHub/storage/opfs");
    const { getCachedProfile } = await import("@/lib/dataHub/profile/profileStore");
    const { profileForVersion, profileForModel } = await import("@/lib/deploy/profile");

    const csv = "age,colour\n20,red\n30,blue\n40,red\n50,red\n";
    const stored = await putBlob("proj-1", new File([csv], "data.csv", { type: "text/csv" }));
    const dataset = await useDatasetStore.getState().addDataset({ name: "people.csv", kind: "tabular", origin: "data_hub" });
    const asset: DatasetAsset = { treeId: "", path: "data.csv", parentPath: "", name: "data.csv", nameLower: "data.csv", kind: "file", role: "primary", formatId: "csv", blob: { hash: stored.hash, size: stored.size, contentType: "text/csv" }, addedAt: Date.now() };
    const version = await useDatasetStore.getState().addVersion(dataset.id, { createdBy: "transform", assets: [asset], primaryAssetPath: "data.csv", stats: { fileCount: 1, totalBytes: stored.size, rowCount: 4, columnCount: 2 } });

    expect(await getCachedProfile(version.id, "data.csv")).toBeNull();
    const found = await profileForVersion("proj-1", version.id);
    expect(found?.source).toBe(`people.csv, version ${version.versionNumber}`);
    const age = found!.profile.find((c) => c.header === "age")!;
    expect(age.numeric).toMatchObject({ min: 20, max: 50, median: 35 });
    expect(found!.profile.find((c) => c.header === "colour")!.categorical!.topValues[0].value).toBe("red");
    // Nothing is written into the Data Hub's records.
    expect(await getCachedProfile(version.id, "data.csv")).toBeNull();

    // The same for a model that records the version it was trained on.
    const model = projectStore.upsertAsset({ type: "modelArtifact", name: "m", module: "modelBuilder", status: "ready", metadata: { dataVersionId: version.id, datasetAssetId: dataset.id } }, "proj-1")!;
    expect((await profileForModel("proj-1", model.id))?.profile).toEqual(found!.profile);

    // A version whose data cannot be read gives no profile, and no error.
    expect(await profileForVersion("proj-1", "no-such-version")).toBeNull();
  });
});
