// Models kept in browser storage (the project's OPFS blob store, keyed by content hash) rather than
// as files in a project folder — what a pipeline's training step or an in-browser fine-tune produces
// when no folder is open. Each is registered as a `modelArtifact` project asset carrying the blob's
// hash, so it survives reloads and shows up in the same model pickers as models saved to disk.
//
// A model is addressed by its asset (`browser:<assetId>`), never by its display name: two runs of a
// model called "my-model" are two assets and neither overwrites the other.
//
// Deliberately imports no TF.js — modelArtifact.ts only loads it lazily, and these lists are read
// from views that must stay light.

import { getAsset, getProjectAssets, upsertAsset, type ProjectAsset, type ProjectAssetModule } from "@/lib/project-store";
import type { ModelArtifactFile, ModelArtifactModality } from "./modelArtifact";
import { loadModelArtifact, saveModelArtifact } from "./modelArtifactStore";
import type { ModelRegistryEntry } from "./modelRegistry";

export const BROWSER_MODEL_PREFIX = "browser:";

export function browserModelPath(assetId: string): string {
  return `${BROWSER_MODEL_PREFIX}${assetId}`;
}

export function isBrowserModelPath(path: string): boolean {
  return path.startsWith(BROWSER_MODEL_PREFIX);
}

export function browserModelAssetId(path: string): string {
  return path.slice(BROWSER_MODEL_PREFIX.length);
}

/** What the model was trained to predict — `taskType` is "classification", "binary" or "regression". */
function modalityOf(metadata: Record<string, unknown>): ModelArtifactModality {
  const stored = metadata.modality as ModelArtifactModality | undefined;
  if (stored?.input && stored.output) return stored;
  return { input: "tabular", output: metadata.taskType === "regression" ? "regression" : "classification" };
}

export function isBrowserModelAsset(asset: ProjectAsset): boolean {
  return asset.type === "modelArtifact" && asset.metadata?.storage === "browser" && typeof asset.metadata?.hash === "string";
}

function toEntry(asset: ProjectAsset): ModelRegistryEntry {
  const metadata = asset.metadata ?? {};
  return {
    name: asset.name,
    path: browserModelPath(asset.id),
    kind: "model",
    modality: modalityOf(metadata),
    framework: "tfjs",
    savedAt: typeof metadata.savedAt === "string" ? metadata.savedAt : new Date(asset.updatedAt).toISOString(),
    sizeBytes: typeof metadata.size === "number" ? metadata.size : 0,
    storage: "browser",
    assetId: asset.id,
  };
}

/** The browser-stored models of a project, newest first. */
export function listBrowserModels(projectId: string | null): ModelRegistryEntry[] {
  if (!projectId) return [];
  return getProjectAssets(projectId)
    .filter(isBrowserModelAsset)
    .map(toEntry)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** Loads the stored artifact behind a `browser:<assetId>` path; null when the asset or its blob is gone. */
export async function readBrowserModelArtifact(projectId: string | null, path: string): Promise<ModelArtifactFile | null> {
  if (!projectId || !isBrowserModelPath(path)) return null;
  const asset = getAsset(browserModelAssetId(path), projectId);
  const hash = asset?.metadata?.hash;
  if (!asset || typeof hash !== "string") return null;
  return loadModelArtifact(projectId, hash);
}

export interface RegisterBrowserModelOptions {
  /** Use this id for the model's asset (registering again with it updates that asset instead of adding another). */
  assetId?: string;
  /** Return the model's existing asset when one with identical stored content is already registered,
   *  instead of adding a duplicate (importing the same file twice). */
  reuseExisting?: boolean;
  module?: ProjectAssetModule;
  /** Assets this model derives from (a training run, usually). */
  inputs?: string[];
  /** Extra metadata to record — the target column, metrics, the model it was fine-tuned from. */
  metadata?: Record<string, unknown>;
}

/** Stores `artifact` in browser storage and registers it as a new `modelArtifact` asset. */
export async function registerBrowserModel(
  projectId: string,
  artifact: ModelArtifactFile,
  options: RegisterBrowserModelOptions = {},
): Promise<{ asset: ProjectAsset; hash: string; size: number } | null> {
  const saved = await saveModelArtifact(projectId, artifact);
  if (options.reuseExisting) {
    const existing = getProjectAssets(projectId).find((a) => isBrowserModelAsset(a) && a.metadata.hash === saved.hash);
    if (existing) return { asset: existing, hash: saved.hash, size: saved.size };
  }
  const asset = upsertAsset(
    {
      ...(options.assetId ? { id: options.assetId } : {}),
      type: "modelArtifact",
      name: artifact.modelName,
      status: "ready",
      module: options.module ?? "modelBuilder",
      inputs: options.inputs ?? [],
      metadata: {
        framework: artifact.framework,
        storage: "browser",
        hash: saved.hash,
        size: saved.size,
        featureNames: artifact.featureNames,
        classNames: artifact.classNames,
        modality: artifact.modality,
        savedAt: artifact.savedAt,
        ...options.metadata,
      },
    },
    projectId,
  );
  return asset ? { asset, hash: saved.hash, size: saved.size } : null;
}

/** True once a model saved on disk has been imported into browser storage (matched by its path and
 *  save time, so a model re-saved under the same name counts as a new one). */
export function isImportedFromDisk(projectId: string | null, entry: ModelRegistryEntry): boolean {
  if (!projectId) return false;
  return getProjectAssets(projectId).some(
    (a) => isBrowserModelAsset(a) && a.metadata.sourcePath === entry.path && a.metadata.sourceSavedAt === entry.savedAt,
  );
}

/** Copies a model saved under the project folder into browser storage so pipelines can use it. The
 *  same content is never registered twice. */
export async function importDiskModel(projectId: string, entry: ModelRegistryEntry, artifact: ModelArtifactFile) {
  const source = { source: "disk", sourcePath: entry.path, sourceSavedAt: entry.savedAt };
  const registered = await registerBrowserModel(projectId, artifact, {
    reuseExisting: true,
    metadata: { ...source, taskType: artifact.modality.output === "regression" ? "regression" : "classification" },
  });
  // The same content may already be registered (trained here, or imported before): note where this
  // copy came from so the file no longer offers to be imported again.
  if (registered && registered.asset.metadata.sourcePath !== entry.path) {
    upsertAsset({ ...registered.asset, metadata: source }, projectId);
  }
  return registered;
}
