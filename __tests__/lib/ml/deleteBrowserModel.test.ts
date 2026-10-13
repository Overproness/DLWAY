// Deleting a model kept in browser storage must give its bytes back. A model's blob can carry more references than the
// project has assets: registering the same content twice bumps the blob's count and, with reuseExisting, adds no asset.
// So "remove the asset and release the blob once" leaves the bytes for ever.

import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";

function artifact(name: string, marker = name): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: name, savedAt: "2026-01-01T00:00:00.000Z", framework: "tfjs",
    modality: { input: "tabular", output: "classification" }, inputShape: [2],
    featureNames: ["a", "b"], classNames: ["x", "y"], topology: { marker }, weightSpecs: [], weightDataBase64: "",
  };
}

async function freshEnv() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  const projectStore = await import("../../../lib/project-store");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  const browserModels = await import("../../../lib/ml/browserModels");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  const idb = await import("../../../lib/idb/schema");
  const idbDb = await import("../../../lib/idb/db");
  return { projectStore, browserModels, opfs, idb, idbDb };
}
type Env = Awaited<ReturnType<typeof freshEnv>>;

const blobRow = async (env: Env, hash: string) => env.idbDb.get<{ refCount: number }>(await env.idb.openStudioDb(), "blobs", ["proj-1", hash]);

describe("deleteBrowserModel", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("removes the asset and the bytes, and says how much it freed", async () => {
    const env = await freshEnv();
    const kept = await env.browserModels.registerBrowserModel("proj-1", artifact("kept", "k"));
    const doomed = await env.browserModels.registerBrowserModel("proj-1", artifact("doomed", "d"));

    const result = await env.browserModels.deleteBrowserModel("proj-1", doomed!.asset.id);

    expect(result).toEqual({ removed: true, freedBytes: doomed!.size, sharedWith: [] });
    expect(env.projectStore.getAsset(doomed!.asset.id, "proj-1")).toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", doomed!.hash)).toBeNull();
    expect(await blobRow(env, doomed!.hash)).toBeUndefined();
    expect(env.browserModels.listBrowserModels("proj-1").map((m) => m.name)).toEqual(["kept"]);
    expect(await env.opfs.getBlobByHash("proj-1", kept!.hash)).not.toBeNull();
  });

  it("frees a model whose content was registered more than once, which leaves its count above the number of assets", async () => {
    const env = await freshEnv();
    const first = await env.browserModels.registerBrowserModel("proj-1", artifact("net", "same"), { reuseExisting: true });
    const again = await env.browserModels.registerBrowserModel("proj-1", artifact("net", "same"), { reuseExisting: true });
    expect(again!.asset.id).toBe(first!.asset.id); // one asset...
    expect((await blobRow(env, first!.hash))!.refCount).toBe(2); // ...two references

    const result = await env.browserModels.deleteBrowserModel("proj-1", first!.asset.id);

    expect(result.freedBytes).toBe(first!.size);
    expect(await env.opfs.getBlobByHash("proj-1", first!.hash)).toBeNull();
  });

  it("keeps the bytes while another model in the project holds the same content", async () => {
    const env = await freshEnv();
    const a = await env.browserModels.registerBrowserModel("proj-1", artifact("a", "same")); // two assets, one blob: no reuseExisting
    const b = await env.browserModels.registerBrowserModel("proj-1", artifact("a", "same"));
    expect(a!.hash).toBe(b!.hash);
    expect(a!.asset.id).not.toBe(b!.asset.id);

    const first = await env.browserModels.deleteBrowserModel("proj-1", a!.asset.id);
    expect(first).toEqual({ removed: true, freedBytes: 0, sharedWith: [b!.asset.id] });
    expect(await env.opfs.getBlobByHash("proj-1", b!.hash)).not.toBeNull();

    const last = await env.browserModels.deleteBrowserModel("proj-1", b!.asset.id);
    expect(last.freedBytes).toBe(b!.size);
    expect(await env.opfs.getBlobByHash("proj-1", b!.hash)).toBeNull();
  });

  it("does nothing for an asset that is missing, not a browser model, or in another project", async () => {
    const env = await freshEnv();
    const registered = await env.browserModels.registerBrowserModel("proj-1", artifact("net"));
    const notAModel = env.projectStore.upsertAsset({ type: "dataSource", name: "x.csv", module: "dataHub", status: "ready", metadata: {} }, "proj-1")!;

    expect(await env.browserModels.deleteBrowserModel("proj-1", "nope")).toEqual({ removed: false, freedBytes: 0, sharedWith: [] });
    expect(await env.browserModels.deleteBrowserModel("proj-1", notAModel.id)).toEqual({ removed: false, freedBytes: 0, sharedWith: [] });
    expect(await env.browserModels.deleteBrowserModel("proj-other", registered!.asset.id)).toEqual({ removed: false, freedBytes: 0, sharedWith: [] });
    expect(env.projectStore.getAsset(notAModel.id, "proj-1")).not.toBeNull();
    expect(await env.opfs.getBlobByHash("proj-1", registered!.hash)).not.toBeNull();
  });

  it("leaves a record that names the model as it is, so a view can see the model is gone", async () => {
    const env = await freshEnv();
    const registered = await env.browserModels.registerBrowserModel("proj-1", artifact("net"));
    const run = env.projectStore.upsertAsset({ type: "trainingRun", name: "run", module: "fineTune", status: "ready", inputs: [registered!.asset.id], metadata: { tunedModelAssetId: registered!.asset.id } }, "proj-1")!;

    await env.browserModels.deleteBrowserModel("proj-1", registered!.asset.id);

    const after = env.projectStore.getAsset(run.id, "proj-1")!;
    expect(after.metadata.tunedModelAssetId).toBe(registered!.asset.id); // the record is history; it is not rewritten
    expect(after.inputs).toEqual([]); // removeAsset scrubs the lineage edge
    expect(env.projectStore.getAsset(registered!.asset.id, "proj-1")).toBeNull();
  });
});
