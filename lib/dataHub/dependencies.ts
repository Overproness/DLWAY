import { resolveDatasetVersion } from "@/lib/pipelines/assets/resolveDatasetVersion";
import { useDatasetStore } from "./store/datasetStore";
import { getBlobByHash } from "./storage/opfs";
import { getBlob } from "./storage";
import { getDatasetSource } from "./sourceLinks";
import { probeFile } from "@/lib/studio/folderWatch";
import { getActiveProjectId } from "@/lib/project-store";
import type { DataSource } from "./types";

/** Check actual storage immediately before consuming cached rows. Never delete the dependent work. */
export async function assertDatasetAvailable(projectId: string, datasetId: string, versionId?: string): Promise<void> {
  const resolved = await resolveDatasetVersion(projectId, datasetId, versionId ? { policy: "pinned", versionId } : { policy: "latestReady" });
  if (!resolved.ok) throw new Error(`${resolved.message} Restore or select the dataset in Data Hub.`);
  const handle = await getDatasetSource(projectId, datasetId);
  if (handle && await probeFile(handle) === "missing") {
    throw new Error(`The source file for dataset "${datasetId}" is missing. Restore or relink it in Data Hub.`);
  }
  const version = resolved.version;
  const asset = version.primaryAssetPath ? await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath) : null;
  if (!asset) throw new Error("The dataset's stored file is missing. Restore it in Data Hub.");
  if (asset.remote) return; // The remote reader verifies availability when it opens the stream.
  const blob = asset.parquet ?? asset.parsedTable ?? asset.blob;
  if (!blob || !await getBlobByHash(projectId, blob.hash)) {
    throw new Error(`The stored file for dataset "${datasetId}" is unavailable. Restore or re-import it in Data Hub.`);
  }
  if (asset.rowIndex && !await getBlobByHash(projectId, asset.rowIndex.hash)) {
    throw new Error("The dataset's row index is missing. Re-import it in Data Hub.");
  }
}

export async function assertDataSourceAvailable(source: DataSource): Promise<void> {
  const projectId = getActiveProjectId();
  if (!projectId) throw new Error("Open a project before using this dataset.");
  if (source.versionId) {
    await assertDatasetAvailable(projectId, source.id, source.versionId);
  } else if (source.blobKey) {
    const file = await getBlobByHash(projectId, source.blobKey) ?? await getBlob(source.blobKey);
    if (!file) throw new Error(`"${source.name}" is missing from browser storage. Restore or re-import it in Data Hub.`);
  }
  if (getActiveProjectId() !== projectId) throw new Error("The project changed while checking the dataset. Try again in the current project.");
}
