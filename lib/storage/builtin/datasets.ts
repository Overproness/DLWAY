// Data Hub's datasets in the storage manager: one item per dataset, naming the files of every version it keeps. Reading goes to
// IndexedDB directly (the dataset store holds only the open project); deleting goes through the store's own functions, which
// refuse to touch what another dataset still uses.

import { getAll as idbGetAll, getAllByIndex } from "@/lib/idb/db";
import { getProjectAssets } from "@/lib/project-store";
import type { Dataset, DatasetAsset, DatasetVersion } from "@/lib/dataHub/model/types";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { ensureDatasetStoreLoaded } from "@/lib/pipelines/assets/ensureDatasetStoreLoaded";
import { applyCompaction, planCompaction } from "@/lib/pipelines/catalogue/compaction";
import { findDependents } from "../dependents";
import type { StorageProvider } from "../providers";
import type { ProvidedItem } from "../types";
import { blobHashesIn, jsonBytes } from "../usage";

interface TreeSummary {
  bytes: number;
  hashes: string[];
}

function subtitleOf(dataset: Dataset, versions: number): string {
  const parts = [`${versions} version${versions === 1 ? "" : "s"}`];
  if (dataset.deletedAt) parts.push("in Trash");
  if (dataset.archive) parts.push("kept on disk as a bundle");
  if (dataset.archivedAt) parts.push("archived");
  return parts.join(" · ");
}

/** How many kept versions the confirm step names one by one. */
const MAX_KEPT_LISTED = 8;

export const datasetsProvider: StorageProvider = {
  id: "builtin:datasets",
  module: "dataHub",
  order: 10,

  async scan(ctx) {
    const datasets = await getAllByIndex<Dataset>(ctx.db, "datasets", "by_project", ctx.projectId);
    const versions = await getAllByIndex<DatasetVersion>(ctx.db, "versions", "by_project", ctx.projectId);
    const assets = getProjectAssets(ctx.projectId);

    // A file list is shared by every version with the same files, so it is read once, and its records are counted for the first
    // dataset (by id) that uses it. The files themselves are named by every one of them.
    const trees = new Map<string, TreeSummary>();
    for (const treeId of new Set(versions.map((v) => v.treeId))) {
      const rows = await idbGetAll<DatasetAsset>(ctx.db, "trees", IDBKeyRange.bound([treeId, ""], [treeId, "\uffff"]));
      const text = JSON.stringify(rows);
      trees.set(treeId, { bytes: text.length, hashes: blobHashesIn(text) });
      await ctx.tick();
    }
    const treeOwner = new Map<string, string>();
    for (const dataset of [...datasets].sort((a, b) => a.id.localeCompare(b.id))) {
      for (const version of versions) if (version.datasetId === dataset.id && !treeOwner.has(version.treeId)) treeOwner.set(version.treeId, dataset.id);
    }

    const items: ProvidedItem[] = [];
    for (const dataset of datasets) {
      const own = versions.filter((v) => v.datasetId === dataset.id);
      const versionIds = new Set(own.map((v) => v.id));
      const ownAssets = assets.filter((a) => a.id === dataset.id || versionIds.has(a.id) || (a.type === "datasetVersion" && a.metadata?.datasetId === dataset.id));
      for (const asset of ownAssets) ctx.claimedAssetIds.add(asset.id);

      const hashes = new Set<string>();
      let ownBytes = jsonBytes(dataset) + own.reduce((sum, v) => sum + jsonBytes(v), 0) + ownAssets.reduce((sum, a) => sum + jsonBytes(a), 0);
      let records = 1 + own.length + ownAssets.length;
      for (const asset of ownAssets) for (const hash of blobHashesIn(JSON.stringify(asset))) hashes.add(hash);
      for (const treeId of new Set(own.map((v) => v.treeId))) {
        const tree = trees.get(treeId);
        if (!tree) continue;
        if (treeOwner.get(treeId) === dataset.id) ownBytes += tree.bytes;
        for (const hash of tree.hashes) hashes.add(hash);
      }
      // Cached profiles are kept per version.
      for (const version of own) {
        const profiles = await idbGetAll<unknown>(ctx.db, "profiles", IDBKeyRange.bound([version.id, ""], [version.id, "\uffff"]));
        ownBytes += profiles.reduce<number>((sum, p) => sum + jsonBytes(p), 0);
        records += profiles.length;
      }
      await ctx.tick();

      items.push({
        id: `dataset:${dataset.id}`,
        kind: "dataset",
        title: dataset.name,
        subtitle: subtitleOf(dataset, own.length),
        createdAt: dataset.createdAt,
        updatedAt: dataset.updatedAt,
        hashes,
        ownBytes,
        records,
        target: { view: "data", assetId: dataset.id },
        actions: own.length > 1 ? ["delete", "removeOldVersions"] : ["delete"],
        ref: { datasetId: dataset.id, versionIds: [...versionIds] },
      });
    }
    return items;
  },

  async describeDelete(projectId, item, action) {
    const datasetId = item.ref?.datasetId as string | undefined;
    if (!datasetId) return {};
    if (action === "removeOldVersions") {
      await ensureDatasetStoreLoaded(projectId);
      const plan = await planCompaction(projectId, datasetId);
      if (plan.removable.length === 0) return { frees: 0, refusal: "Every version is still the current or pinned one, one of the newest, or in use by something, so none can go." };
      // The versions that stay, each with why, so what is kept is never a guess. A long list is cut, since the point is that it is explained.
      const shown = plan.kept.slice(0, MAX_KEPT_LISTED).map(({ version, reasons }) => `• v${version.versionNumber}: ${reasons.join("; ")}`);
      const hidden = plan.kept.length - shown.length;
      const stays = [`Staying (${plan.kept.length}):`, ...shown, ...(hidden > 0 ? [`• and ${hidden} more`] : [])].join("\n");
      return { frees: plan.reclaimableBytes, usedBy: [`${plan.removable.length} older version${plan.removable.length === 1 ? "" : "s"} that nothing refers to`], note: stays };
    }
    const versionIds = new Set((item.ref?.versionIds as string[] | undefined) ?? []);
    return { usedBy: await findDependents(projectId, [datasetId, ...versionIds], { ownAssetIds: new Set([datasetId, ...versionIds]) }) };
  },

  async deleteItem(projectId, item, action) {
    const datasetId = item.ref?.datasetId as string | undefined;
    if (!datasetId) throw new Error("This dataset can no longer be found.");
    await ensureDatasetStoreLoaded(projectId);
    if (action === "removeOldVersions") {
      const plan = await planCompaction(projectId, datasetId);
      await applyCompaction(projectId, datasetId, plan.removable.map((v) => v.id));
      return;
    }
    if (!useDatasetStore.getState().datasets[datasetId]) throw new Error("This dataset was already removed.");
    await useDatasetStore.getState().removeDataset(datasetId);
  },
};
