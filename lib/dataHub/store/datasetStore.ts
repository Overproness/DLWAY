"use client";
// The Dataset -> DatasetVersion -> DatasetAsset model's live store (Zustand, matching
// lib/ml/preprocessing/prepFlowStore.ts's conventions). Backed by IndexedDB (lib/idb/schema.ts's
// `datasets`/`versions`/`trees` stores); every mutator writes IDB *and* calls
// project-store.ts's upsertAsset/recordLineage so the ProjectAsset DAG stays the single
// lineage source of truth (see lib/project-store.ts's own header comment on that).
//
// On load(), any legacy dataSource/dataset/predictionDataset ProjectAsset not yet represented
// here is migrated in place (lib/dataHub/model/migrate.ts) — additively: the original
// ProjectAsset is never mutated, so app/studio/page.tsx's dataSourceFromAsset keeps reading it
// unchanged until that read path is switched over to this store in a later pass.

import { create } from "zustand";
import { openStudioDb } from "@/lib/idb/schema";
import { get as idbGet, getAll as idbGetAll, getAllByIndex, put as idbPut, bulkPut as idbBulkPut, del as idbDel, bulkDelete as idbBulkDelete } from "@/lib/idb/db";
import { getProjectAssets, upsertAsset, recordLineage, removeAsset as removeProjectAsset } from "@/lib/project-store";
import { migrateLegacyAsset } from "../model/migrate";
import { computeTreeId } from "../model/types";
import type { Dataset, DatasetVersion, DatasetAsset, DatasetVersionStats } from "../model/types";
import type { DatasetKind } from "../types";
import type { DatasetSchema } from "@/lib/ml/preprocessing/columnSchema";

function newId(prefix: string): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

/** Bounds a compound-key index/range to every entry for one id, across the second key part. */
function allForId(id: string): IDBKeyRange {
  return IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
}

export interface NewDatasetInput {
  name: string;
  kind: DatasetKind;
  origin: Dataset["origin"];
  folderPath?: string;
  tags?: string[];
}

export interface NewVersionInput {
  createdBy: DatasetVersion["createdBy"];
  /** Defaults to the dataset's current version id. */
  parentVersionId?: string | null;
  assets: DatasetAsset[];
  primaryAssetPath: string | null;
  schema?: DatasetSchema;
  stats: DatasetVersionStats;
  label?: string;
  recipeRef?: DatasetVersion["recipeRef"];
}

interface DatasetStoreState {
  ready: boolean;
  projectId: string | null;

  datasets: Record<string, Dataset>;
  /** Stable, sorted (most-recently-updated first) list of dataset ids for rendering. */
  datasetOrder: string[];
  /** Current versions only — full history is loaded lazily via loadVersionHistory. */
  versions: Record<string, DatasetVersion>;
  versionIdsByDataset: Record<string, string[]>;

  activeDatasetId: string | null;
  /** Per-dataset time-travel selection — defaults to the current version when absent. */
  activeVersionIdByDataset: Record<string, string>;

  load(projectId: string): Promise<void>;
  addDataset(input: NewDatasetInput): Promise<Dataset>;
  addVersion(datasetId: string, input: NewVersionInput): Promise<DatasetVersion>;
  renameDataset(id: string, name: string): Promise<void>;
  removeDataset(id: string): Promise<void>;
  setActive(datasetId: string | null): void;
  setActiveVersion(datasetId: string, versionId: string): void;
  loadVersionHistory(datasetId: string): Promise<DatasetVersion[]>;
  listChildren(treeId: string, parentPath: string): Promise<DatasetAsset[]>;
  /** Fetches one specific asset by its exact path — the [treeId, path] primary key. */
  getAsset(treeId: string, path: string): Promise<DatasetAsset | null>;
}

export const useDatasetStore = create<DatasetStoreState>((set, get) => ({
  ready: false,
  projectId: null,
  datasets: {},
  datasetOrder: [],
  versions: {},
  versionIdsByDataset: {},
  activeDatasetId: null,
  activeVersionIdByDataset: {},

  async load(projectId: string) {
    set({
      ready: false,
      projectId,
      datasets: {},
      datasetOrder: [],
      versions: {},
      versionIdsByDataset: {},
      activeDatasetId: null,
      activeVersionIdByDataset: {},
    });

    const db = await openStudioDb();
    const existingDatasets = await getAllByIndex<Dataset>(db, "datasets", "by_project", projectId);
    const existingById = new Map(existingDatasets.map((d) => [d.id, d]));

    const legacyAssets = getProjectAssets(projectId).filter(
      (a) => a.type === "dataSource" || a.type === "dataset" || a.type === "predictionDataset",
    );

    const allDatasets: Dataset[] = [];
    const currentVersions: DatasetVersion[] = [];

    for (const asset of legacyAssets) {
      const existing = existingById.get(asset.id);

      if (!existing) {
        // First-time migration.
        const result = migrateLegacyAsset(projectId, asset);
        if (!result) continue;
        await idbPut(db, "datasets", result.dataset);
        await idbPut(db, "versions", result.version);
        await idbBulkPut(db, "trees", result.assets);
        const versionAsset = upsertAsset({
          id: result.version.id,
          type: "datasetVersion",
          name: `${asset.name} — v${result.version.versionNumber}`,
          module: "dataHub",
          status: "ready",
          metadata: { datasetId: result.dataset.id, versionNumber: result.version.versionNumber },
        });
        if (versionAsset) recordLineage([asset.id], versionAsset.id);
        allDatasets.push(result.dataset);
        currentVersions.push(result.version);
        continue;
      }

      if (existing.sourceAssetVersion === undefined || existing.sourceAssetVersion === asset.version) {
        // Either a natively-created dataset (addDataset also writes a "dataSource"-typed
        // ProjectAsset, so it lands in `legacyAssets` too, but was never migrated and has no
        // sourceAssetVersion to compare) or an already-migrated dataset that's unchanged since
        // — either way, carry the existing row through as-is.
        const version = await idbGet<DatasetVersion>(db, "versions", existing.currentVersionId);
        allDatasets.push(existing);
        if (version) currentVersions.push(version);
        continue;
      }

      // The underlying legacy asset's content changed since it was last migrated (e.g. the
      // same file re-imported, which keeps the same ProjectAsset.id but a new blob) — detected
      // via ProjectAsset.version, project-store.ts's own monotonic per-write counter. Re-migrate
      // as a genuinely new DatasetVersion rather than silently treating "already has a Dataset
      // row" as "nothing to do," which would otherwise make re-imports invisible to this model.
      const fresh = migrateLegacyAsset(projectId, asset);
      if (!fresh) {
        const version = await idbGet<DatasetVersion>(db, "versions", existing.currentVersionId);
        allDatasets.push(existing);
        if (version) currentVersions.push(version);
        continue;
      }

      const versionNumber = existing.versionCount + 1;
      const newVersion: DatasetVersion = {
        ...fresh.version,
        id: `dsv_${asset.id}_v${versionNumber}`,
        versionNumber,
        parentVersionId: existing.currentVersionId,
      };
      const updatedDataset: Dataset = {
        ...existing,
        name: asset.name,
        updatedAt: asset.updatedAt,
        currentVersionId: newVersion.id,
        versionCount: versionNumber,
        sourceAssetVersion: asset.version,
      };

      await idbPut(db, "versions", newVersion);
      await idbBulkPut(db, "trees", fresh.assets);
      await idbPut(db, "datasets", updatedDataset);

      const versionAsset = upsertAsset({
        id: newVersion.id,
        type: "datasetVersion",
        name: `${asset.name} — v${versionNumber}`,
        module: "dataHub",
        status: "ready",
        metadata: { datasetId: existing.id, versionNumber },
      });
      if (versionAsset) recordLineage([existing.currentVersionId], versionAsset.id);

      allDatasets.push(updatedDataset);
      currentVersions.push(newVersion);
    }

    const datasets: Record<string, Dataset> = {};
    const versions: Record<string, DatasetVersion> = {};
    const versionIdsByDataset: Record<string, string[]> = {};
    for (const d of allDatasets) {
      datasets[d.id] = d;
      versionIdsByDataset[d.id] = [d.currentVersionId];
    }
    for (const v of currentVersions) versions[v.id] = v;

    const datasetOrder = allDatasets
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((d) => d.id);

    set({ ready: true, datasets, datasetOrder, versions, versionIdsByDataset });
  },

  async addDataset(input: NewDatasetInput) {
    const { projectId } = get();
    if (!projectId) throw new Error("datasetStore.addDataset: no project loaded — call load() first");
    const db = await openStudioDb();

    const datasetId = newId("dataset");
    const versionId = newId("dsv");
    const now = Date.now();

    const version: DatasetVersion = {
      id: versionId,
      datasetId,
      projectId,
      versionNumber: 1,
      createdAt: now,
      createdBy: "import",
      parentVersionId: null,
      treeId: computeTreeId([]),
      stats: { fileCount: 0, totalBytes: 0, rowCount: null, columnCount: null },
      primaryAssetPath: null,
      status: "ready",
    };

    const dataset: Dataset = {
      id: datasetId,
      projectId,
      name: input.name,
      kind: input.kind,
      createdAt: now,
      updatedAt: now,
      currentVersionId: versionId,
      versionCount: 1,
      folderPath: input.folderPath,
      origin: input.origin,
      tags: input.tags,
    };

    await idbPut(db, "datasets", dataset);
    await idbPut(db, "versions", version);

    upsertAsset({
      id: datasetId,
      type: "dataSource",
      name: input.name,
      module: "dataHub",
      status: "ready",
      metadata: { storeVersion: 2, currentVersionId: versionId, versionCount: 1, kind: input.kind },
    });
    const versionAsset = upsertAsset({
      id: versionId,
      type: "datasetVersion",
      name: `${input.name} — v1`,
      module: "dataHub",
      status: "ready",
      metadata: { datasetId, versionNumber: 1 },
    });
    if (versionAsset) recordLineage([datasetId], versionAsset.id);

    set((state) => ({
      datasets: { ...state.datasets, [datasetId]: dataset },
      datasetOrder: [datasetId, ...state.datasetOrder],
      versions: { ...state.versions, [versionId]: version },
      versionIdsByDataset: { ...state.versionIdsByDataset, [datasetId]: [versionId] },
    }));

    return dataset;
  },

  async addVersion(datasetId: string, input: NewVersionInput) {
    const { projectId, datasets } = get();
    if (!projectId) throw new Error("datasetStore.addVersion: no project loaded — call load() first");
    const existing = datasets[datasetId];
    if (!existing) throw new Error(`datasetStore.addVersion: unknown dataset "${datasetId}"`);

    const db = await openStudioDb();
    const versionId = newId("dsv");
    const now = Date.now();
    const versionNumber = existing.versionCount + 1;
    const parentVersionId = input.parentVersionId ?? existing.currentVersionId;
    const treeId = computeTreeId(input.assets.map((a) => ({ path: a.path, blobHash: a.blob?.hash ?? null })));
    const assetsWithTree = input.assets.map((a) => ({ ...a, treeId }));

    const version: DatasetVersion = {
      id: versionId,
      datasetId,
      projectId,
      versionNumber,
      label: input.label,
      createdAt: now,
      createdBy: input.createdBy,
      parentVersionId,
      treeId,
      stats: input.stats,
      primaryAssetPath: input.primaryAssetPath,
      schema: input.schema,
      recipeRef: input.recipeRef,
      status: "ready",
    };
    const updatedDataset: Dataset = {
      ...existing,
      updatedAt: now,
      currentVersionId: versionId,
      versionCount: versionNumber,
    };

    await idbPut(db, "versions", version);
    await idbBulkPut(db, "trees", assetsWithTree);
    await idbPut(db, "datasets", updatedDataset);

    const versionAsset = upsertAsset({
      id: versionId,
      type: "datasetVersion",
      name: `${existing.name} — v${versionNumber}`,
      module: "dataHub",
      status: "ready",
      metadata: { datasetId, versionNumber },
    });
    if (versionAsset) recordLineage([parentVersionId], versionAsset.id);

    set((state) => ({
      datasets: { ...state.datasets, [datasetId]: updatedDataset },
      datasetOrder: [datasetId, ...state.datasetOrder.filter((id) => id !== datasetId)],
      versions: { ...state.versions, [versionId]: version },
      versionIdsByDataset: {
        ...state.versionIdsByDataset,
        [datasetId]: [versionId, ...(state.versionIdsByDataset[datasetId] ?? [])],
      },
    }));

    return version;
  },

  async renameDataset(id: string, name: string) {
    const { datasets } = get();
    const existing = datasets[id];
    if (!existing) return;
    const db = await openStudioDb();
    const updated: Dataset = { ...existing, name, updatedAt: Date.now() };
    await idbPut(db, "datasets", updated);
    // metadata: {} is a no-op merge (upsertAsset spreads existing metadata under new keys) —
    // this only updates the top-level ProjectAsset.name, which dataSourceFromAsset's legacy
    // reconstruction also reads directly, so a rename here is visible on the old read path too.
    upsertAsset({ id, type: "dataSource", name, module: "dataHub", status: "ready", metadata: {} });
    set((state) => ({ datasets: { ...state.datasets, [id]: updated } }));
  },

  async removeDataset(id: string) {
    const { datasets } = get();
    if (!datasets[id]) return;
    const db = await openStudioDb();

    const allVersions = await getAllByIndex<DatasetVersion>(db, "versions", "by_dataset", allForId(id));
    const versionIds = allVersions.map((v) => v.id);
    const treeIds = [...new Set(allVersions.map((v) => v.treeId))];

    for (const treeId of treeIds) {
      const rows = await idbGetAll<DatasetAsset>(
        db,
        "trees",
        IDBKeyRange.bound([treeId, ""], [treeId, "￿"]),
      );
      await idbBulkDelete(
        db,
        "trees",
        rows.map((r) => [r.treeId, r.path]),
      );
    }
    await idbBulkDelete(db, "versions", versionIds);
    await idbDel(db, "datasets", id);

    // Also removes the underlying ProjectAsset(s) — keeps the old dataRegistry view in sync
    // (a dataset removed here also disappears from app/studio/page.tsx's reconstruction).
    // Blob bytes themselves aren't touched here; the existing sweepOrphanedBlobs (chunk 1)
    // reconciles those independently.
    removeProjectAsset(id);
    for (const versionId of versionIds) removeProjectAsset(versionId);

    set((state) => {
      const nextDatasets = { ...state.datasets };
      delete nextDatasets[id];
      const nextVersionIdsByDataset = { ...state.versionIdsByDataset };
      delete nextVersionIdsByDataset[id];
      const nextVersions = { ...state.versions };
      for (const vId of versionIds) delete nextVersions[vId];
      const nextActiveVersionIdByDataset = { ...state.activeVersionIdByDataset };
      delete nextActiveVersionIdByDataset[id];

      return {
        datasets: nextDatasets,
        datasetOrder: state.datasetOrder.filter((dId) => dId !== id),
        versions: nextVersions,
        versionIdsByDataset: nextVersionIdsByDataset,
        activeVersionIdByDataset: nextActiveVersionIdByDataset,
        activeDatasetId: state.activeDatasetId === id ? null : state.activeDatasetId,
      };
    });
  },

  setActive(datasetId: string | null) {
    set({ activeDatasetId: datasetId });
  },

  setActiveVersion(datasetId: string, versionId: string) {
    set((state) => ({
      activeVersionIdByDataset: { ...state.activeVersionIdByDataset, [datasetId]: versionId },
    }));
  },

  async loadVersionHistory(datasetId: string) {
    const { projectId } = get();
    if (!projectId) return [];
    const db = await openStudioDb();
    const rows = await getAllByIndex<DatasetVersion>(db, "versions", "by_dataset", allForId(datasetId));
    const sorted = rows.slice().sort((a, b) => b.versionNumber - a.versionNumber);

    set((state) => ({
      versions: { ...state.versions, ...Object.fromEntries(sorted.map((v) => [v.id, v])) },
      versionIdsByDataset: { ...state.versionIdsByDataset, [datasetId]: sorted.map((v) => v.id) },
    }));

    return sorted;
  },

  async listChildren(treeId: string, parentPath: string) {
    const db = await openStudioDb();
    return getAllByIndex<DatasetAsset>(db, "trees", "by_parent", [treeId, parentPath]);
  },

  async getAsset(treeId: string, path: string) {
    const db = await openStudioDb();
    const row = await idbGet<DatasetAsset>(db, "trees", [treeId, path]);
    return row ?? null;
  },
}));
