// The generic "publish an already-computed DataFrame as a new dataset version" primitive neither
// applyRecipe (lib/dataHub/transform/apply.ts, entangled with recipe-specific SQL/JS dual-path
// execution and recipeRef bookkeeping) nor materializeStepOutput (lib/dataHub/materialize.ts,
// writes into the OLD DataSource/DataRegistry model via the old flat storeBlob — invisible to
// useDatasetStore/resolveDatasetVersion and everything built on them) can provide. Mirrors
// applyRecipe's own tail exactly (dataFrameToCsv -> putBlob -> one DatasetAsset -> addVersion),
// CSV-only to match applyRecipe's own JS-fallback output format — Parquet would need a
// DataFrame-to-engine-table helper that doesn't exist yet (named follow-up, not built here).

import { dataFrameToCsv } from "@/lib/dataHub/transform/dataFrameToCsv";
import { putBlob } from "@/lib/dataHub/storage/opfs";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { recordLineage } from "@/lib/project-store";
import { stampPipelineCommit, type PipelineCommit } from "./commitProvenance";
import type { DataFrame } from "@/lib/ml/preprocessing/types";
import type { DatasetAsset, DatasetVersion } from "@/lib/dataHub/model/types";
import { ensureDatasetStoreLoaded } from "./ensureDatasetStoreLoaded";

export interface PublishDataFrameAsVersionInput {
  projectId: string;
  /** The OUTPUT dataset (see outputDataset.ts) — the new version's parent is its previous version. */
  datasetId: string;
  df: DataFrame;
  createdBy: DatasetVersion["createdBy"];
  label?: string;
  /** The dataset versions this DataFrame was computed from. Recorded as lineage edges rather than
   *  as `parentVersionId`, which Data Hub's Versions panel assumes points inside the same dataset. */
  inputVersionIds?: string[];
  /** The pipeline step writing this version — stamped on it so an interrupted run can tell what it had already written. */
  commit?: PipelineCommit;
}

export async function publishDataFrameAsVersion(input: PublishDataFrameAsVersionInput): Promise<DatasetVersion> {
  const fileName = "data.csv";
  const contentType = "text/csv";
  const bytes = new TextEncoder().encode(dataFrameToCsv(input.df));
  const stored = await putBlob(input.projectId, new File([bytes], fileName, { type: contentType }));

  const asset: DatasetAsset = {
    treeId: "", // datasetStore.addVersion recomputes and overwrites this for every asset
    path: fileName,
    parentPath: "",
    name: fileName,
    nameLower: fileName.toLowerCase(),
    kind: "file",
    role: "primary",
    formatId: "csv",
    blob: { hash: stored.hash, size: stored.size, contentType },
    headers: input.df.columns.map((c) => c.name),
    rowCount: input.df.rowCount,
    addedAt: Date.now(),
  };

  await ensureDatasetStoreLoaded(input.projectId);
  const version = await useDatasetStore.getState().addVersion(input.datasetId, {
    createdBy: input.createdBy,
    assets: [asset],
    primaryAssetPath: fileName,
    stats: {
      fileCount: 1,
      totalBytes: stored.size,
      rowCount: input.df.rowCount,
      columnCount: input.df.columns.length,
    },
    label: input.label,
  });
  if (input.inputVersionIds?.length) recordLineage(input.inputVersionIds, version.id, input.projectId);
  if (input.commit) stampPipelineCommit(input.projectId, version.id, input.commit);
  return version;
}
