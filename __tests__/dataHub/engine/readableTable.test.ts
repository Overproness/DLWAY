import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { installLocalStorageShim, uninstallLocalStorageShim } from "../../helpers/localStorageShim";
import { installOpfsShim, uninstallOpfsShim } from "../../helpers/opfsShim";
import type { ProjectAsset } from "../../../lib/project-store";

async function freshModules() {
  (globalThis as unknown as { indexedDB: IDBFactory }).indexedDB = new IDBFactory();
  vi.resetModules();
  await import("../../../lib/dataHub/formats"); // side-effect: populates the format registry
  const { resolveAssetFile, readableTable } = await import("../../../lib/dataHub/engine/readableTable");
  const { migrateLegacyAsset } = await import("../../../lib/dataHub/model/migrate");
  const storage = await import("../../../lib/dataHub/storage");
  return { resolveAssetFile, readableTable, migrateLegacyAsset, storage };
}

/** The flat ProjectAsset an upload leaves behind when it is stored in the old flat blob store. */
function flatAsset(metadata: Record<string, unknown>): ProjectAsset {
  return { id: "d1", type: "dataSource", name: "adult.csv", createdAt: 1, updatedAt: 1, version: 1, metadata } as unknown as ProjectAsset;
}

describe("resolveAssetFile on assets in the old flat blob store", () => {
  beforeEach(() => {
    installLocalStorageShim();
    installOpfsShim();
  });

  afterEach(() => {
    uninstallLocalStorageShim();
    uninstallOpfsShim();
  });

  // A CSV over the inline threshold is stored as its raw bytes plus a row index, not as parsed JSON.
  it("reads a row-indexed (large) CSV as the CSV it is, not as saved JSON rows", async () => {
    const { resolveAssetFile, readableTable, migrateLegacyAsset, storage } = await freshModules();
    const csv = "age,workclass\n39,State-gov\n50,Private\n";
    await storage.storeBlob("dataset-d1", new Blob([csv]));
    await storage.storeBlob("dataset-d1.rowIndex", new Blob([JSON.stringify({ totalRows: 2, offsets: [14, 27] })]));

    const migrated = migrateLegacyAsset("proj-1", flatAsset({ format: "csv", blobKey: "dataset-d1", rowIndexKey: "dataset-d1.rowIndex" }));
    const stored = await resolveAssetFile("proj-1", migrated!.assets[0]);

    expect(stored?.formatId).toBe("csv");
    expect(await stored!.file.text()).toBe(csv);
    const readable = await readableTable(stored!.file, stored!.formatId);
    expect(readable?.reader("t")).toContain("read_csv");
  });

  // A small file in the same store holds the parsed table, and must keep being read that way.
  it("still reads a small flat-store table from its saved rows", async () => {
    const { resolveAssetFile, migrateLegacyAsset, storage } = await freshModules();
    await storage.storeBlob("dataset-d1", new Blob([JSON.stringify({ headers: ["age"], rows: [["39"]] })]));

    const migrated = migrateLegacyAsset("proj-1", flatAsset({ format: "csv", blobKey: "dataset-d1" }));
    const stored = await resolveAssetFile("proj-1", migrated!.assets[0]);

    expect(stored?.formatId).toBe("parsed-table");
  });
});
