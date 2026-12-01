// A dataset of pictures dropped on the Data Hub (a zip or a folder) is kept as one table, one row per picture, whose primary asset is an
// "image" file with the rows saved beside it as a parsed table. The engine has no reader for "image", so every pipeline step refused it
// ('Format "image" has no DuckDB reader.', found running Retrain and evaluate on a picture model): its saved rows are now read instead.

import { describe, expect, it, vi } from "vitest";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DatasetVersion } from "../../../lib/dataHub/model/types";

const manifest = { headers: ["media_ref", "file_name", "label", "width"], rows: [["sha256-a", "a.png", "top_left", 16], ["sha256-b", "b.png", "bottom_right", 16]] };
const assets: Record<string, Record<string, unknown>> = {
  "pics.zip": { path: "pics.zip", formatId: "image", blob: { hash: "image-blob", size: 10 }, parsedTable: { hash: "parsed", size: 10 } },
  "lone.png": { path: "lone.png", formatId: "image", blob: { hash: "image-blob", size: 10 } },
};
vi.mock("@/lib/dataHub/store/datasetStore", () => ({ useDatasetStore: { getState: () => ({ getAsset: async (_tree: string, path: string) => assets[path] }) } }));
vi.mock("@/lib/dataHub/storage/opfs", () => ({
  getBlobByHash: async (_project: string, hash: string) => (hash === "parsed" ? new Blob([JSON.stringify(manifest)], { type: "application/json" }) : new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])])),
}));

import { registerDatasetVersionTable } from "../../../lib/pipelines/assets/registerDatasetVersionTable";

function engine() {
  const files = new Map<string, Blob>();
  const handle = { registerFile: async (name: string, file: Blob) => void files.set(name, file) } as unknown as EngineHandle;
  return { handle, files };
}
const version = (primaryAssetPath: string) => ({ id: "v1", treeId: "t", primaryAssetPath }) as unknown as DatasetVersion;

describe("a dataset of pictures in a pipeline", () => {
  it("is read from the rows the import saved, one row per picture", async () => {
    const { handle, files } = engine();
    const sql = await registerDatasetVersionTable("p", version("pics.zip"), handle, "pipe-split");
    expect(sql).toMatch(/^read_csv\('pipe-split', header=true, columns=\{/);
    expect(sql).toContain("'media_ref': 'VARCHAR'");
    expect(sql).toContain("'width': 'DOUBLE'");
    const csv = await files.get("pipe-split")!.text();
    expect(csv.split(/\r?\n/).filter(Boolean)).toEqual(["media_ref,file_name,label,width", "sha256-a,a.png,top_left,16", "sha256-b,b.png,bottom_right,16"]);
  });

  it("still says the format cannot be read when no rows were saved", async () => {
    const { handle } = engine();
    await expect(registerDatasetVersionTable("p", version("lone.png"), handle, "pipe-split")).rejects.toThrow('Format "image" has no DuckDB reader.');
  });
});
