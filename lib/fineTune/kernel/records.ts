// What a LoRA run on a kernel leaves in the project. Two assets:
//
//  - a `trainingRun`, made when the run starts and kept up to date as it goes, so a reload (or another day) finds it and can look at the
//    kernel again: it says which kernel folder holds the run, what the run has reported, and how it ended;
//  - an `exportBundle` with the adapter's files, made when they have been brought back. It is an export because DLWAY cannot run an adapter
//    (transformers.js has no LoRA): it is for PEFT, outside DLWAY, and it sits in the same blob store as models and packages, so the storage
//    manager counts and deletes it with them.

import { putBlob } from "@/lib/dataHub/storage/opfs";
import { getActiveProject, getAsset, upsertAsset, type ProjectAsset } from "@/lib/project-store";
import type { ExportBundleFile } from "@/lib/ml/exportBundles";
import { resultOf, type KernelProgress } from "./protocol";

export interface KernelRunMeta {
  /** What the person calls the kernel: "Kaggle", or the host. */
  label: string;
  provider: string;
  runId: string;
  folder: string;
}

export interface KernelRunRecordInput {
  outputName: string;
  baseModelName: string;
  task: string;
  datasetAssetId: string | null;
  hyperparams: Record<string, unknown>;
  kernel: KernelRunMeta;
  startedAt: number;
}

/** The run's asset id is made from the kernel folder, so starting the record twice, or picking a run up again, finds the same one. */
export const kernelRunAssetId = (runId: string) => `trainingRun_kernel_${runId}`;

export type KernelOutcome = "running" | "done" | "stopped" | "failed";

export interface KernelRunPatch {
  progress: KernelProgress;
  outcome: KernelOutcome;
  /** Lost contact: the run may still be going. */
  lost?: boolean;
  adapterBundleAssetId?: string | null;
  /** Why the adapter was not brought back. */
  fetchError?: string | null;
  /** The run's files are still on the kernel. */
  filesOnKernel?: boolean;
  stoppedByUser?: boolean;
}

const known = (id: string | null | undefined, projectId: string): id is string => !!id && !!getAsset(id, projectId);

/** Makes the run's record when it starts. */
export function recordKernelRunStart(input: KernelRunRecordInput, projectId = getActiveProject()?.id): ProjectAsset | null {
  if (!projectId) return null;
  return upsertAsset(
    {
      id: kernelRunAssetId(input.kernel.runId),
      type: "trainingRun",
      name: `${input.outputName}, LoRA on ${input.kernel.label}`,
      status: "running",
      module: "fineTune",
      inputs: known(input.datasetAssetId, projectId) ? [input.datasetAssetId] : [],
      metadata: {
        engine: "kernel",
        kind: "fineTune",
        method: "lora",
        baseModelName: input.baseModelName,
        task: input.task,
        hyperparams: input.hyperparams,
        outputName: input.outputName,
        kernel: input.kernel,
        stage: "starting",
        message: "Starting on the kernel",
        filesOnKernel: true,
        startedAt: input.startedAt,
      },
    },
    projectId,
  );
}

/** Writes what the run has reported so far, and how it stands, into its record. */
export function recordKernelRunProgress(runAssetId: string, patch: KernelRunPatch, projectId = getActiveProject()?.id): ProjectAsset | null {
  if (!projectId) return null;
  const asset = getAsset(runAssetId, projectId);
  if (!asset) return null;
  const { progress, outcome } = patch;
  const result = resultOf(progress);
  const status = outcome === "failed" ? "failed" : outcome === "running" ? "running" : "ready";
  return upsertAsset(
    {
      ...asset,
      status,
      metadata: {
        stage: patch.lost ? "lost" : progress.stage,
        message: patch.lost ? "Lost contact with the kernel" : progress.message,
        history: progress.epochs,
        epochsCompleted: progress.epochs[progress.epochs.length - 1]?.epoch ?? 0,
        bestEpoch: result?.bestEpoch || undefined,
        ...(result ? { evaluation: { base: result.base, tuned: result.tuned, baseConfusion: result.baseConfusion, tunedConfusion: result.tunedConfusion, classNames: progress.classNames } } : {}),
        ...(progress.rows ? { rows: { train: progress.rows.train, val: progress.rows.val, split: "held-out" } } : {}),
        ...(progress.files ? { files: progress.files } : {}),
        ...(progress.error ? { error: progress.error.message } : {}),
        ...(patch.stoppedByUser || progress.result?.stopped ? { stoppedByUser: true } : {}),
        ...(patch.adapterBundleAssetId !== undefined ? { adapterBundleAssetId: patch.adapterBundleAssetId } : {}),
        ...(patch.fetchError !== undefined ? { fetchError: patch.fetchError } : {}),
        ...(patch.filesOnKernel !== undefined ? { filesOnKernel: patch.filesOnKernel } : {}),
        ...(outcome !== "running" ? { finishedAt: Date.now() } : {}),
      },
    },
    projectId,
  );
}

/** Writes into the run's record whether its adapter was brought back, after a try that came later than the run's end. */
export function recordAdapterFetch(runAssetId: string, result: { adapterBundleAssetId: string | null; fetchError: string | null }, projectId = getActiveProject()?.id): void {
  if (!projectId) return;
  const asset = getAsset(runAssetId, projectId);
  if (asset) upsertAsset({ ...asset, metadata: { adapterBundleAssetId: result.adapterBundleAssetId, fetchError: result.fetchError } }, projectId);
}

/** Says that the run's folder was removed from the kernel. */
export function markKernelFilesRemoved(runAssetId: string, projectId = getActiveProject()?.id): void {
  if (!projectId) return;
  const asset = getAsset(runAssetId, projectId);
  if (asset) upsertAsset({ ...asset, metadata: { filesOnKernel: false } }, projectId);
}

const CONTENT_TYPE: Record<string, string> = { json: "application/json", md: "text/markdown", safetensors: "application/octet-stream", bin: "application/octet-stream", txt: "text/plain", model: "application/octet-stream" };

function contentTypeOf(name: string): string {
  return CONTENT_TYPE[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

/** Keeps the adapter's files and lists them as one export bundle that names the run it came from. */
export async function recordAdapterBundle(
  input: { runAssetId: string; outputName: string; baseModelName: string; classNames: string[]; files: { name: string; bytes: Uint8Array }[] },
  projectId = getActiveProject()?.id,
): Promise<ProjectAsset | null> {
  if (!projectId) return null;
  const stored: ExportBundleFile[] = [];
  for (const file of input.files) {
    const type = contentTypeOf(file.name);
    const blob = await putBlob(projectId, new Blob([file.bytes as BlobPart], { type }));
    stored.push({ name: file.name, hash: blob.hash, size: blob.size, contentType: type });
  }
  return upsertAsset(
    {
      id: `exportBundle_adapter_${input.runAssetId.replace(/^trainingRun_kernel_/, "")}`,
      type: "exportBundle",
      name: `${input.outputName}, adapter`,
      status: "ready",
      module: "fineTune",
      inputs: known(input.runAssetId, projectId) ? [input.runAssetId] : [],
      metadata: {
        kind: "loraAdapter",
        source: "kernel",
        files: stored,
        baseModelName: input.baseModelName,
        classNames: input.classNames,
        note: `A LoRA adapter for ${input.baseModelName}. It holds only the weights LoRA trained, so it needs the base model to run: load it with PEFT (README.md in the bundle shows how). DLWAY cannot run it.`,
      },
    },
    projectId,
  );
}

