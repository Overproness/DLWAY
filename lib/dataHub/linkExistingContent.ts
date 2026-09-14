// The Add Data wizard's "Link it" action (design artboard 5b: duplicate-by-hash detection ->
// "Link it" vs "Keep copy"). Given a File already proven byte-identical to an existing blob (via
// findDatasetsByContentHash), creates a NEW Dataset that references the EXISTING blob hash
// directly — zero bytes re-uploaded, zero re-hash needed (the caller already computed it for the
// duplicate check) — as opposed to "Keep copy", which is just the normal addFile() ingest path
// (naturally deduped at the storage layer via putBlob's own refCount bump, but producing a
// separate Dataset entry, which is the whole point of "keep copy").
//
// Mirrors ingestFolderDataset.ts's own DatasetAsset-construction shape for a single-file dataset —
// not a new pattern.

import { retainBlob } from "./storage/opfs";
import { detectFileFormat } from "./formats/detectFile";
import { useDatasetStore } from "./store/datasetStore";
import type { ContentHash } from "./model/types";

export interface LinkExistingBlobResult {
  datasetId: string;
}

export async function linkExistingBlobAsDataset(
  projectId: string,
  file: File,
  hash: ContentHash,
  datasetName: string,
): Promise<LinkExistingBlobResult> {
  await retainBlob(projectId, hash);
  const detection = await detectFileFormat(file);
  const now = Date.now();
  const dataset = await useDatasetStore.getState().addDataset({ name: datasetName, kind: "tabular", origin: "data_hub" });
  await useDatasetStore.getState().addVersion(dataset.id, {
    createdBy: "manual",
    assets: [
      {
        treeId: "",
        path: file.name,
        parentPath: "",
        name: file.name,
        nameLower: file.name.toLowerCase(),
        kind: "file",
        role: "primary",
        formatId: detection.formatId,
        blob: { hash, size: file.size, contentType: file.type || undefined },
        addedAt: now,
      },
    ],
    primaryAssetPath: file.name,
    stats: { fileCount: 1, totalBytes: file.size, rowCount: null, columnCount: null },
  });
  return { datasetId: dataset.id };
}
