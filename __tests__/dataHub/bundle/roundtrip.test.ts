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
  const exporter = await import("../../../lib/dataHub/bundle/exportBundle");
  const importer = await import("../../../lib/dataHub/bundle/importBundle");
  const zip = await import("../../../lib/dataHub/bundle/zip");
  const opfs = await import("../../../lib/dataHub/storage/opfs");
  await projectStore.initProjectStore();
  projectStore.setActiveProjectId("proj-1");
  await useDatasetStore.getState().load("proj-1");
  return { useDatasetStore, ingestFolderAsDataset, exporter, importer, zip, opfs };
}

type Env = Awaited<ReturnType<typeof setup>>;

async function bundleFor(env: Env, datasetId: string): Promise<Blob> {
  const versions = await env.exporter.listExportableVersions(datasetId);
  const plan = await env.exporter.planExport([{ datasetId, versionIds: versions.map((v) => v.version.id) }]);
  const chunks: Uint8Array[] = [];
  await env.exporter.writeBundle("proj-1", plan, async (c) => void chunks.push(c.slice()));
  return new Blob(chunks as BlobPart[]);
}

async function seed(env: Env) {
  const files = [
    { file: new File(["a,b\n1,2\n"], "train.csv", { type: "text/csv" }), relativePath: "data/train.csv" },
    { file: new File(["a,b\n3,4\n"], "test.csv", { type: "text/csv" }), relativePath: "data/test.csv" },
  ];
  return env.ingestFolderAsDataset("proj-1", "tiny", files);
}

describe(".dlway bundle round trip", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });
  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  it("exports and re-imports a dataset as an independent copy with identical files", async () => {
    const env = await setup();
    const { datasetId } = await seed(env);
    const original = env.useDatasetStore.getState().datasets[datasetId];
    const bundle = await bundleFor(env, datasetId);

    const result = await env.importer.importBundle("proj-1", bundle, { mode: "copy" });
    expect(result.datasetIds).toHaveLength(1);
    const copyId = result.datasetIds[0];
    expect(copyId).not.toBe(datasetId);

    const state = env.useDatasetStore.getState();
    const copy = state.datasets[copyId];
    expect(copy.name).toBe("tiny (imported)");
    expect(copy.versionCount).toBe(original.versionCount);

    const copyVersion = state.versions[copy.currentVersionId];
    const originalVersion = state.versions[original.currentVersionId];
    expect(copyVersion.datasetId).toBe(copyId);
    expect(copyVersion.treeId).toBe(originalVersion.treeId); // same paths + hashes → same tree

    const assets = await state.listAllAssets(copyVersion.treeId);
    const train = assets.find((a) => a.path === "data/train.csv")!;
    const bytes = await (await env.opfs.getBlobByHash("proj-1", train.blob!.hash))!.text();
    expect(bytes).toBe("a,b\n1,2\n");
  });

  it("rejects a bundle whose file doesn't match its checksum, and imports nothing", async () => {
    const env = await setup();
    const { datasetId } = await seed(env);
    const bundle = await bundleFor(env, datasetId);
    const entries = await env.zip.readZipDirectory(bundle);
    const blobEntry = entries.find((e) => e.name.startsWith("blobs/"))!;
    const bytes = new Uint8Array(await bundle.arrayBuffer());
    const dataStart = blobEntry.localHeaderOffset + 30 + new TextEncoder().encode(blobEntry.name).length;
    bytes[dataStart] ^= 0xff;

    const before = Object.keys(env.useDatasetStore.getState().datasets).length;
    await expect(env.importer.importBundle("proj-1", new Blob([bytes]), { mode: "copy" })).rejects.toThrow(/damaged/);
    expect(Object.keys(env.useDatasetStore.getState().datasets)).toHaveLength(before);
  });

  it("refuses a bundle from a newer format version", async () => {
    const env = await setup();
    const chunks: Uint8Array[] = [];
    const writer = new env.zip.ZipWriter(async (c) => void chunks.push(c.slice()));
    await writer.addBytes("manifest.json", new TextEncoder().encode(JSON.stringify({ format: "dlway-bundle", formatVersion: 99, datasets: [], blobs: [] })));
    await writer.finish();
    await expect(env.importer.readBundle(new Blob(chunks as BlobPart[]))).rejects.toThrow(/newer version of DLWAY/);
  });
});
