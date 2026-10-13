// The storage manager's public surface. Importing this registers the built-in providers; a module that keeps its own bytes
// registers another with `registerStorageProvider`. Deployment's packages have one here (builtin/deployment.ts); its bundles, when they
// exist, register theirs from lib/deploy/storage.ts.

import { registerStorageProvider } from "./providers";
import { assetsProvider } from "./builtin/assets";
import { datasetsProvider } from "./builtin/datasets";
import { deploymentProvider } from "./builtin/deployment";
import { pipelinesProvider } from "./builtin/pipelines";
import { recordsProvider, unusedFilesProvider } from "./builtin/records";
import { researchProvider } from "./builtin/research";

/** Registers the built-in providers. Safe to call again: a provider is replaced by its id. */
export function registerBuiltinStorageProviders(): void {
  for (const provider of [datasetsProvider, pipelinesProvider, researchProvider, deploymentProvider, recordsProvider, assetsProvider, unusedFilesProvider]) registerStorageProvider(provider);
}

registerBuiltinStorageProviders();

export * from "./types";
export { registerStorageProvider, listStorageProviders, getStorageProvider, type StorageProvider, type ScanContext } from "./providers";
export { scanProjectStorage, projectFileBytes, type ScanOptions } from "./scan";
export { describeDeletion, deleteStorageItem, deleteStorageItems } from "./actions";
export { findDependents } from "./dependents";
