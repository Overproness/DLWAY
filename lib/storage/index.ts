// The storage manager's public surface. Importing this registers the built-in providers; a module that keeps its own bytes
// registers another with `registerStorageProvider`. Deployment's packages have one here (builtin/deployment.ts); its bundles and releases
// have theirs in lib/deploy/storage.ts, registered below with the others.

import { deployProvider } from "@/lib/deploy/storage";
import { registerStorageProvider } from "./providers";
import { assetsProvider } from "./builtin/assets";
import { checkpointsProvider } from "./builtin/checkpoints";
import { datasetsProvider } from "./builtin/datasets";
import { deploymentProvider } from "./builtin/deployment";
import { pipelinesProvider } from "./builtin/pipelines";
import { recordsProvider, unusedFilesProvider } from "./builtin/records";
import { researchProvider } from "./builtin/research";

/** Registers the built-in providers. Safe to call again: a provider is replaced by its id. */
export function registerBuiltinStorageProviders(): void {
  for (const provider of [datasetsProvider, checkpointsProvider, pipelinesProvider, researchProvider, deploymentProvider, deployProvider, recordsProvider, assetsProvider, unusedFilesProvider]) registerStorageProvider(provider);
}

registerBuiltinStorageProviders();

export * from "./types";
export { registerStorageProvider, listStorageProviders, getStorageProvider, type StorageProvider, type ScanContext } from "./providers";
export { scanProjectStorage, projectFileBytes, type ScanOptions } from "./scan";
export { describeDeletion, deleteStorageItem, deleteStorageItems, cleanUpUnusedFiles, type CleanUpResult } from "./actions";
export { findDependents } from "./dependents";
