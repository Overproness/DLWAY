// Everything else the project keeps as an asset: trained models, model graphs, generated code, reports, recipes, bundles. It runs
// after the other providers and leaves out the assets they took as part of their own items (a dataset's versions, a research
// session's papers). A browser-stored model is deleted with its own helper, which knows that its file may carry more references
// than the project has assets; every other asset is removed from the project and its files are let go by the manager afterwards.

import { getProjectAssets, removeAsset, type ProjectAsset } from "@/lib/project-store";
import { deleteBrowserModel, isBrowserModelAsset } from "@/lib/ml/browserModels";
import { findDependents } from "../dependents";
import type { StorageProvider } from "../providers";
import { STORAGE_MODULE_INFO, storageModuleOfAsset, type ProvidedItem, type StorageTarget } from "../types";
import { blobHashesIn, jsonBytes } from "../usage";

/** "modelGraph" → "Model graph". */
export function assetTypeLabel(type: string): string {
  const words = type.replace(/([A-Z])/g, " $1").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function targetOf(asset: ProjectAsset): StorageTarget {
  return { view: STORAGE_MODULE_INFO[storageModuleOfAsset(asset.module)].view, assetId: asset.id };
}

function subtitleOf(asset: ProjectAsset): string {
  const parts = [assetTypeLabel(asset.type)];
  if (isBrowserModelAsset(asset)) {
    const classes = asset.metadata.classNames;
    if (Array.isArray(classes) && classes.length > 0) parts.push(`${classes.length} classes`);
    if (typeof asset.metadata.encoder === "object" && asset.metadata.encoder) parts.push("head on a downloaded encoder");
  }
  if (asset.status === "archived") parts.push("archived");
  return parts.join(" · ");
}

export const assetsProvider: StorageProvider = {
  id: "builtin:assets",
  module: "other",
  order: 1000,

  async scan(ctx) {
    const items: ProvidedItem[] = [];
    for (const asset of getProjectAssets(ctx.projectId)) {
      if (ctx.claimedAssetIds.has(asset.id)) continue;
      const model = isBrowserModelAsset(asset);
      items.push({
        id: `asset:${asset.id}`,
        kind: model ? "model" : "asset",
        module: storageModuleOfAsset(asset.module),
        title: asset.name,
        subtitle: subtitleOf(asset),
        createdAt: asset.createdAt,
        updatedAt: asset.updatedAt,
        hashes: blobHashesIn(JSON.stringify(asset)),
        ownBytes: jsonBytes(asset),
        records: 1,
        target: targetOf(asset),
        actions: asset.type === "sourceFile" ? [] : ["delete"],
        viewOnly: asset.type === "sourceFile" ? "This is one of your own files. Manage it in the Explorer." : undefined,
        ref: { assetId: asset.id },
      });
      await ctx.tick();
    }
    return items;
  },

  async describeDelete(projectId, item) {
    const assetId = item.ref?.assetId as string | undefined;
    if (!assetId) return {};
    return { usedBy: await findDependents(projectId, [assetId], { ownAssetIds: new Set([assetId]) }) };
  },

  async deleteItem(projectId, item) {
    const assetId = item.ref?.assetId as string | undefined;
    const asset = assetId ? getProjectAssets(projectId).find((a) => a.id === assetId) : undefined;
    if (!assetId || !asset) throw new Error("This item was already removed.");
    if (isBrowserModelAsset(asset)) {
      await deleteBrowserModel(projectId, assetId);
      return;
    }
    removeAsset(assetId, projectId);
  },
};
