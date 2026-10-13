// What Deployment keeps in the project today: the packages that pipelines build (lib/ml/deploymentPackages.ts), each a `deploymentConfig` asset
// whose files sit in the blob store. The generic assets provider already counted them; this one names them for what they are (their targets,
// the model they were built from, whether their check passed) and says what a delete leaves alone, which is the rule Deployment's own plan
// states: a package that was downloaded or published depends on nothing here. It claims the assets it lists, so nothing is counted twice.
//
// Deployment's bundles and releases (deployment_module_plan.md, 4.11) do not exist yet. When they do, they register a provider of their own
// (lib/deploy/storage.ts) beside this one; the manager needs no change.

import { describePackage, isPipelinePackageAsset, type PackageTarget, type PipelinePackage } from "@/lib/ml/deploymentPackages";
import { getProjectAssets, removeAsset } from "@/lib/project-store";
import { findDependents } from "../dependents";
import type { StorageProvider } from "../providers";
import type { ProvidedItem } from "../types";
import { blobHashesIn, jsonBytes } from "../usage";

const TARGET_LABEL: Record<PackageTarget, string> = { browserDemo: "browser demo", modelFile: "model file" };

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function subtitleOf(pkg: PipelinePackage): string {
  const parts = ["Package", pkg.targets.map((target) => TARGET_LABEL[target] ?? target).join(" + ") || "no targets", plural(pkg.files.length, "file")];
  if (pkg.modelName) parts.push(`built from ${pkg.modelName}`);
  if (pkg.smokeCheck && pkg.smokeCheck.status !== "passed") parts.push(`check ${pkg.smokeCheck.status}`);
  return parts.join(" · ");
}

export const deploymentProvider: StorageProvider = {
  id: "builtin:deployment",
  module: "deployment",
  order: 400,

  async scan(ctx) {
    const items: ProvidedItem[] = [];
    for (const asset of getProjectAssets(ctx.projectId)) {
      if (ctx.claimedAssetIds.has(asset.id) || !isPipelinePackageAsset(asset)) continue;
      const pkg = describePackage(asset);
      if (!pkg) continue;
      ctx.claimedAssetIds.add(asset.id);
      items.push({
        id: `package:${asset.id}`,
        kind: "package",
        title: pkg.name,
        subtitle: subtitleOf(pkg),
        createdAt: asset.createdAt,
        updatedAt: asset.updatedAt,
        hashes: new Set([...pkg.files.map((file) => file.hash), ...blobHashesIn(JSON.stringify(asset))]),
        ownBytes: jsonBytes(asset),
        records: 1,
        target: { view: "deploy", assetId: asset.id },
        actions: ["delete"],
        ref: { assetId: asset.id },
      });
      await ctx.tick();
    }
    return items;
  },

  async describeDelete(projectId, item) {
    const assetId = item.ref?.assetId as string | undefined;
    if (!assetId) return {};
    return {
      usedBy: await findDependents(projectId, [assetId], { ownAssetIds: new Set([assetId]) }),
      note: "Files you already downloaded from this package, and anything you published from it, keep working: they do not use this browser's copy. The model it was built from is not touched. Building the package again from the pipeline makes it anew.",
    };
  },

  async deleteItem(projectId, item) {
    const assetId = item.ref?.assetId as string | undefined;
    if (!assetId || !getProjectAssets(projectId).some((asset) => asset.id === assetId)) throw new Error("This package was already removed.");
    removeAsset(assetId, projectId);
  },
};
