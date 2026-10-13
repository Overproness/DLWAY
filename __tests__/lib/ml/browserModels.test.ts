import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ModelArtifactFile } from "../../../lib/ml/modelArtifact";
import type { ModelRegistryEntry } from "../../../lib/ml/modelRegistry";

function artifact(name: string, marker = name, savedAt = "2026-01-01T00:00:00.000Z"): ModelArtifactFile {
  return {
    formatVersion: 1, kind: "model", modelName: name, savedAt, framework: "tfjs",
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
  const workspaceStore = await import("../../../lib/workspace-store");
  return { projectStore, browserModels, workspaceStore };
}

describe("lib/ml/browserModels.ts", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("registers a model, lists it under a browser: path, and reads it back", async () => {
    const { browserModels } = await freshEnv();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact("net"), { metadata: { targetColumn: "y", taskType: "classification" } });
    expect(registered).not.toBeNull();

    const [entry] = browserModels.listBrowserModels("proj-1");
    expect(entry).toMatchObject({ name: "net", path: `browser:${registered!.asset.id}`, storage: "browser", assetId: registered!.asset.id });
    expect(entry.modality).toEqual({ input: "tabular", output: "classification" });
    expect(entry.sizeBytes).toBe(registered!.size);
    expect(await browserModels.readBrowserModelArtifact("proj-1", entry.path)).toEqual(artifact("net"));
  });

  it("never lets a second model with the same name replace the first", async () => {
    const { browserModels } = await freshEnv();
    const first = await browserModels.registerBrowserModel("proj-1", artifact("net", "one"));
    const second = await browserModels.registerBrowserModel("proj-1", artifact("net", "two"));
    expect(first!.asset.id).not.toBe(second!.asset.id);
    expect(browserModels.listBrowserModels("proj-1")).toHaveLength(2);
    expect(await browserModels.readBrowserModelArtifact("proj-1", `browser:${first!.asset.id}`)).toMatchObject({ topology: { marker: "one" } });
  });

  it("returns null for a missing asset, a wrong project, or a non-browser path", async () => {
    const { browserModels } = await freshEnv();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact("net"));
    expect(await browserModels.readBrowserModelArtifact("proj-1", "browser:nope")).toBeNull();
    expect(await browserModels.readBrowserModelArtifact("proj-1", "models/net.json")).toBeNull();
    expect(await browserModels.readBrowserModelArtifact(null, `browser:${registered!.asset.id}`)).toBeNull();
    expect(browserModels.listBrowserModels(null)).toEqual([]);
  });

  it("importDiskModel registers a disk model once, remembers its source, and reuses identical content", async () => {
    const { browserModels } = await freshEnv();
    const entry: ModelRegistryEntry = {
      name: "disk-net", path: "models/disk-net.json", kind: "model", modality: { input: "tabular", output: "classification" },
      framework: "tfjs", savedAt: "2026-02-02T00:00:00.000Z", sizeBytes: 10,
    };
    expect(browserModels.isImportedFromDisk("proj-1", entry)).toBe(false);

    const first = await browserModels.importDiskModel("proj-1", entry, artifact("disk-net", "d", entry.savedAt));
    expect(browserModels.isImportedFromDisk("proj-1", entry)).toBe(true);
    const again = await browserModels.importDiskModel("proj-1", entry, artifact("disk-net", "d", entry.savedAt));
    expect(again!.asset.id).toBe(first!.asset.id);
    expect(browserModels.listBrowserModels("proj-1")).toHaveLength(1);

    // The same weights already trained here: importing them adds no duplicate, and the file is now "imported".
    const trained = await browserModels.registerBrowserModel("proj-1", artifact("trained", "t"));
    const sameContentEntry = { ...entry, path: "models/copy.json", savedAt: "2026-03-03T00:00:00.000Z" };
    const reused = await browserModels.importDiskModel("proj-1", sameContentEntry, artifact("trained", "t"));
    expect(reused!.asset.id).toBe(trained!.asset.id);
    expect(browserModels.isImportedFromDisk("proj-1", sameContentEntry)).toBe(true);
    expect(browserModels.listBrowserModels("proj-1")).toHaveLength(2);
  });
});

describe("lib/workspace-store.ts, saved-model registry", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("merges the models on disk with the ones in browser storage, newest first, and tells listeners", async () => {
    const { browserModels, workspaceStore } = await freshEnv();
    const seen: string[][] = [];
    const unsubscribe = workspaceStore.subscribeSavedModels((models) => seen.push(models.map((m) => m.name)));

    const disk: ModelRegistryEntry = {
      name: "on-disk", path: "models/on-disk.json", kind: "model", modality: { input: "tabular", output: "regression" },
      framework: "tfjs", savedAt: "2026-05-01T00:00:00.000Z", sizeBytes: 5,
    };
    workspaceStore.publishSavedModels([disk]);
    expect(workspaceStore.getSavedModels().map((m) => m.name)).toEqual(["on-disk"]);

    await browserModels.registerBrowserModel("proj-1", artifact("older", "o", "2026-01-01T00:00:00.000Z"));
    await browserModels.registerBrowserModel("proj-1", artifact("newer", "n", "2026-09-01T00:00:00.000Z"));
    expect(workspaceStore.getSavedModels().map((m) => m.name)).toEqual(["newer", "on-disk", "older"]); // project events refreshed the list
    expect(seen.at(-1)).toEqual(["newer", "on-disk", "older"]);

    workspaceStore.publishSavedModels([]); // the editor rescanned: the disk model is gone
    expect(workspaceStore.getSavedModels().map((m) => m.name)).toEqual(["newer", "older"]);
    unsubscribe();
  });

  it("serves a browser model's full artifact without the editor, and null for one that no longer exists", async () => {
    const { browserModels, workspaceStore } = await freshEnv();
    const registered = await browserModels.registerBrowserModel("proj-1", artifact("net"));
    const path = `browser:${registered!.asset.id}`;

    const snapshots: { path: string; file: ModelArtifactFile | null }[] = [];
    const unsubscribe = workspaceStore.subscribeModelArtifact((snap) => snap && snapshots.push(snap));
    workspaceStore.requestModelArtifact(path);
    workspaceStore.requestModelArtifact("browser:gone");
    await vi.waitFor(() => expect(snapshots).toHaveLength(2));

    // The two loads settle in either order; each answer is keyed by the path it was asked for.
    expect(snapshots.find((s) => s.path === path)).toEqual({ path, file: artifact("net") });
    expect(snapshots.find((s) => s.path === "browser:gone")).toEqual({ path: "browser:gone", file: null });
    unsubscribe();
  });
});
