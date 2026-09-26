"use client";

// Export of a pipeline as a self-contained package (plan §13.3, "packaged"). A package is a .dlway dataset bundle — so the
// Data Hub can open it too — plus the pipeline itself and what its steps read that a dataset bundle doesn't hold:
//
//   manifest.json                     the bundle's manifest, plus `pipelinePackage` (this file's own description)
//   pipeline.json                     the same file "Export…" writes (steps, settings, connections)
//   datasets/…, blobs/…               every dataset the steps read, with the versions they use
//   models/<assetId>.json             each browser-stored model a step reads
//   workflows/<assetId>.json          each Model Builder graph / PrepFlow workflow a step reads
//
// What is NOT included is listed, with the reason, in the manifest and in what the person sees before saving: saved
// recipes and fitted preprocessing (they hold secondary datasets and fitted state a package can't carry yet), models saved
// only in a project folder, and anything already missing from the project. Like the definition file, a package never holds
// the project's id, the trust given to code, a schedule or run history.

import { getAsset, type ProjectAsset } from "@/lib/project-store";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { planExport, writeBundle, type ExportPlan, type ExportSelection } from "@/lib/dataHub/bundle/exportBundle";
import { getBlobByHash } from "@/lib/dataHub/storage/opfs";
import { isBrowserModelAsset } from "@/lib/ml/browserModels";
import type { ZipSink } from "@/lib/dataHub/bundle/zip";
import { listAssetSlots, type AssetSlot } from "../assets/references";
import { ensureDatasetStoreLoaded } from "../assets/ensureDatasetStoreLoaded";
import { currentGraph } from "../definitions/currentGraph";
import type { PipelineDefinition } from "../types";
import { buildPipelineExport, serializePipelineExport, type PipelineExportFile } from "./exportDefinition";

export const PACKAGE_FORMAT = "dlway-pipeline-package";
export const PACKAGE_FORMAT_VERSION = 1;
export const PACKAGE_EXTENSION = ".dlway-package";
export const PIPELINE_ENTRY = "pipeline.json";

export const PACKAGE_NOTICE =
  "Package: this file carries the datasets, models and workflows the pipeline's steps read, so it can be imported somewhere else and work there. " +
  "Code steps are never trusted on import, schedules are not exported, and nothing here runs until it is imported, reviewed and published.";

export const PACKAGE_README = `This is a DLWAY pipeline package (${PACKAGE_EXTENSION}).

It holds a pipeline and what its steps read: datasets (with their files), models and saved workflows.
Open DLWAY, go to Pipelines, choose Import, and pick this file. It is imported as a new draft — nothing is published,
scheduled or run — and the datasets, models and workflows are added to the project as copies.

It is a zip archive, and its datasets are a standard .dlway bundle, so the Data Hub can open it too:
manifest.json describes the contents, pipeline.json is the pipeline, datasets/ and blobs/ hold the data,
models/ the trained models and workflows/ the saved Model Builder and PrepFlow graphs.
`;

export const modelEntryPath = (assetId: string) => `models/${assetId}.json`;
export const workflowEntryPath = (assetId: string) => `workflows/${assetId}.json`;

/** Asset ids become file names inside the package, so only plain ones are accepted (on export and on import). */
export const SAFE_ASSET_ID = /^[A-Za-z0-9_-]{1,120}$/;

export interface PackageModelInfo {
  assetId: string;
  name: string;
  /** What was known about the model — enough to list it and to be picked from Deploy and Fine-Tune. */
  metadata: Record<string, unknown>;
  size: number;
}

export interface PackageWorkflowInfo {
  assetId: string;
  type: "prepFlow" | "modelGraph";
  name: string;
  size: number;
}

export interface PackageNotIncluded {
  name: string;
  assetType: string;
  reason: string;
}

/** The `pipelinePackage` field of the manifest. */
export interface PackageInfo {
  format: typeof PACKAGE_FORMAT;
  formatVersion: number;
  pipelineName: string;
  pipelineFile: typeof PIPELINE_ENTRY;
  models: PackageModelInfo[];
  workflows: PackageWorkflowInfo[];
  notIncluded: PackageNotIncluded[];
}

/** The model settings that mean something in another project (ids of runs and datasets in this one do not). */
export const MODEL_METADATA_KEYS = ["targetColumn", "taskType", "epochs", "metrics"] as const;

export interface PackagePlan {
  file: PipelineExportFile;
  bundle: ExportPlan;
  info: PackageInfo;
  /** Model assets, with the hash of the stored file each was found under. */
  models: { asset: ProjectAsset; hash: string }[];
  workflows: ProjectAsset[];
  datasets: { id: string; name: string; versions: number }[];
  totalBytes: number;
}

export type PackagePlanResult = { ok: true; plan: PackagePlan } | { ok: false; message: string };

const WORKFLOW_TYPES = ["prepFlow", "modelGraph"] as const;
const byteLength = (text: string) => new TextEncoder().encode(text).length;

function workflowJson(asset: ProjectAsset): string {
  return JSON.stringify({ type: asset.type, name: asset.name, module: asset.module, metadata: asset.metadata });
}

/** What packaging this pipeline would include and leave out — nothing is read in full or written yet. */
export async function planPackage(projectId: string, definition: PipelineDefinition, now = new Date()): Promise<PackagePlanResult> {
  const built = await buildPipelineExport(projectId, definition, now);
  if (!built.ok) return built;
  const graph = await currentGraph(definition);
  if (!graph) return { ok: false, message: "This pipeline has nothing saved yet, so there is nothing to package." };

  try {
    await ensureDatasetStoreLoaded(projectId);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The project's datasets couldn't be read." };
  }

  const slots = listAssetSlots(graph.nodes);
  const notIncluded: PackageNotIncluded[] = [];
  const skip = (slot: AssetSlot, assetType: string, reason: string) => {
    const name = getAsset(slot.assetId, projectId)?.name ?? slot.label;
    if (!notIncluded.some((n) => n.name === name && n.assetType === assetType && n.reason === reason)) notIncluded.push({ name, assetType, reason });
  };

  const store = useDatasetStore.getState();
  const datasetVersions = new Map<string, Set<string>>();
  const models = new Map<string, { asset: ProjectAsset; hash: string }>();
  const workflows = new Map<string, ProjectAsset>();

  for (const slot of slots) {
    if (!SAFE_ASSET_ID.test(slot.assetId)) {
      skip(slot, slot.types[0], "its id can't be used as a file name");
      continue;
    }
    const asset = getAsset(slot.assetId, projectId);
    if (!asset) {
      skip(slot, slot.types[0], "it is already missing from this project");
      continue;
    }
    if (asset.type === "dataSource") {
      const dataset = store.datasets[asset.id];
      if (!dataset) skip(slot, "dataset", "it isn't a dataset the Data Hub holds");
      else if (dataset.archive) skip(slot, "dataset", "it is archived to disk — restore it first");
      else {
        const versions = datasetVersions.get(dataset.id) ?? new Set<string>([dataset.currentVersionId]);
        if (slot.pinnedVersionId) versions.add(slot.pinnedVersionId);
        datasetVersions.set(dataset.id, versions);
      }
    } else if (asset.type === "modelArtifact") {
      const hash = asset.metadata?.hash;
      if (!isBrowserModelAsset(asset) || typeof hash !== "string") skip(slot, "model", "it isn't stored in this browser (it was saved to a project folder)");
      else if (!(await getBlobByHash(projectId, hash))) skip(slot, "model", "its file is missing from browser storage");
      else models.set(asset.id, { asset, hash });
    } else if ((WORKFLOW_TYPES as readonly string[]).includes(asset.type)) {
      if (!asset.metadata?.graph) skip(slot, asset.type, "it has no saved graph yet");
      else workflows.set(asset.id, asset);
    } else if (asset.type === "transformRecipe") {
      skip(slot, "recipe", "saved recipes aren't included yet — choose one again after importing");
    } else if (asset.type === "fittedPreprocessing") {
      skip(slot, "fitted preprocessing", "fitted preprocessing isn't included — run the fit step again after importing");
    } else {
      skip(slot, asset.type, "this kind of asset can't be packaged");
    }
  }

  const selections: ExportSelection[] = [];
  const datasets: PackagePlan["datasets"] = [];
  for (const [datasetId, wanted] of datasetVersions) {
    const history = await store.loadVersionHistory(datasetId);
    const existing = history.filter((v) => wanted.has(v.id));
    // A pin to a version that is gone can't be carried; the imported step falls back to the latest one.
    if (existing.length === 0) {
      notIncluded.push({ name: store.datasets[datasetId].name, assetType: "dataset", reason: "none of the versions it uses could be found" });
      continue;
    }
    selections.push({ datasetId, versionIds: existing.map((v) => v.id) });
    datasets.push({ id: datasetId, name: store.datasets[datasetId].name, versions: existing.length });
  }

  let bundle: ExportPlan;
  try {
    bundle = selections.length > 0 ? await planExport(selections) : { entries: [], blobs: [], totalBytes: 0 };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "The datasets couldn't be prepared for a package." };
  }

  const modelList = [...models.values()];
  const workflowList = [...workflows.values()];
  const info: PackageInfo = {
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    pipelineName: definition.name,
    pipelineFile: PIPELINE_ENTRY,
    models: modelList.map(({ asset }) => ({
      assetId: asset.id,
      name: asset.name,
      size: typeof asset.metadata.size === "number" ? asset.metadata.size : 0,
      metadata: Object.fromEntries(
        [...MODEL_METADATA_KEYS, "featureNames", "classNames", "modality", "savedAt"].filter((k) => asset.metadata[k] !== undefined).map((k) => [k, asset.metadata[k]]),
      ),
    })),
    workflows: workflowList.map((asset) => ({ assetId: asset.id, type: asset.type as "prepFlow" | "modelGraph", name: asset.name, size: byteLength(workflowJson(asset)) })),
    notIncluded,
  };

  const file: PipelineExportFile = { ...built.file, contents: "package", notice: PACKAGE_NOTICE };
  const totalBytes = bundle.totalBytes + info.models.reduce((s, m) => s + m.size, 0) + info.workflows.reduce((s, w) => s + w.size, 0);
  return { ok: true, plan: { file, bundle, info, models: modelList, workflows: workflowList, datasets, totalBytes } };
}

/** Streams the package into `sink`; returns the bytes written. */
export async function writePackage(
  projectId: string,
  plan: PackagePlan,
  sink: ZipSink,
  opts: { signal?: AbortSignal; onProgress?: (bytesDone: number, bytesTotal: number) => void } = {},
): Promise<number> {
  const encoder = new TextEncoder();
  return writeBundle(projectId, plan.bundle, sink, {
    ...opts,
    extras: {
      readme: PACKAGE_README,
      manifest: { pipelinePackage: plan.info },
      entries: async (writer) => {
        await writer.addBytes(PIPELINE_ENTRY, encoder.encode(serializePipelineExport(plan.file)));
        for (const { asset, hash } of plan.models) {
          opts.signal?.throwIfAborted();
          const file = await getBlobByHash(projectId, hash);
          if (!file) throw new Error(`The model "${asset.name}" is no longer in browser storage, so the package would be incomplete.`);
          await writer.addStream(modelEntryPath(asset.id), file.stream(), { signal: opts.signal });
        }
        for (const asset of plan.workflows) await writer.addBytes(workflowEntryPath(asset.id), encoder.encode(workflowJson(asset)));
      },
    },
  });
}

/** A file name for the download, from the pipeline's name. */
export function packageFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "pipeline"}${PACKAGE_EXTENSION}`;
}
