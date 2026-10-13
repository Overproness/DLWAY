// Save Files: writes what a pipeline produced into a folder inside the project's folder on disk — a dataset (as
// stored, or as CSV), the files of an export, a trained model, or an evaluation's metrics. This is a step that
// leaves DLWAY, so it is honest about what happened: it needs the project folder connected and permitted, it
// writes only under the folder it was given (never "..", never .git or .dlway), it never overwrites unless told
// to, and it reports a file as saved only after reading its size back from disk.

import { getAsset } from "@/lib/project-store";
import { useDatasetStore } from "@/lib/dataHub/store/datasetStore";
import { getBlobByHash } from "@/lib/dataHub/storage/opfs";
import type { EngineHandle } from "@/lib/dataHub/engine/types";
import { browserModelPath, readBrowserModelArtifact } from "@/lib/ml/browserModels";
import { toCsvText } from "@/lib/ml/csvText";
import { describeBundle, readBundleFile } from "@/lib/ml/exportBundles";
import { loadVersionFrame, ML_MAX_ROWS } from "../assets/loadVersionFrame";
import { resolveDatasetVersion } from "../assets/resolveDatasetVersion";
import { parseFolderPath, numberedName, safeFileName } from "../portability/folderPath";
import { accessProjectFolder, describeFolderError, writeFileInto, type WrittenFile } from "../portability/projectFolder";
import { saveFilesAdapterConfigSchema } from "../schemas";
import type { ArtifactReference, ExecuteContext, ExecuteResult, OperationAdapter, ValidateResult } from "../types";

export interface SaveFilesAdapterConfig {
  projectId: string;
  /** A folder inside the project folder, such as "exports/weekly". */
  folder: string;
  /** A file that already exists is kept (the new one gets a number) or replaced. */
  onExisting: "rename" | "replace";
  /** A connected dataset is written as it is stored, or converted to CSV. */
  dataFormat: "original" | "csv";
}

export const DEFAULT_SAVE_FILES_CONFIG = { folder: "pipeline-output", onExisting: "rename", dataFormat: "original" } as const;

interface Item {
  /** Folders below the chosen one ("" for none). */
  subfolder?: string;
  name: string;
  data: Blob | string;
}

type Built = { ok: true; items: Item[] } | { ok: false; message: string };

const fail = (reason: string, diagnostics: string[] = []): ExecuteResult => ({ ok: false, outputs: {}, diagnostics, reason });

async function datasetItem(ctx: ExecuteContext<SaveFilesAdapterConfig>, ref: ArtifactReference): Promise<Built> {
  const { config } = ctx;
  if (!ref.assetId || !ref.versionId) return { ok: false, message: 'The "data" input isn\'t a saved dataset version.' };
  const resolved = await resolveDatasetVersion(config.projectId, ref.assetId, { policy: "pinned", versionId: ref.versionId });
  if (!resolved.ok) return { ok: false, message: `The "data" input: ${resolved.message}` };
  const { version } = resolved;
  const file = version.primaryAssetPath ? await useDatasetStore.getState().getAsset(version.treeId, version.primaryAssetPath) : undefined;
  if (!file) return { ok: false, message: `The "data" input has no file to save.` };
  const datasetName = getAsset(ref.assetId, config.projectId)?.name ?? "dataset";
  const stem = safeFileName(`${datasetName.replace(/\.[a-z0-9]{1,8}$/i, "")}-v${version.versionNumber}`);

  // Saved as it is stored unless CSV was asked for and it isn't CSV already.
  if (config.dataFormat === "original" || file.formatId === "csv") {
    if (file.remote) return { ok: false, message: "This dataset is read in place from a remote source, so there is no file to save." };
    const blobRef = file.blob ?? file.parquet;
    const blob = blobRef ? await getBlobByHash(config.projectId, blobRef.hash) : null;
    if (!blob) return { ok: false, message: "The dataset's file is missing from this browser's storage." };
    const extension = /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0] ?? (file.formatId === "csv" ? ".csv" : "");
    return { ok: true, items: [{ name: `${stem}${extension}`, data: blob }] };
  }

  const engine = ctx.runtimeServices?.engine as EngineHandle | undefined;
  if (!engine) return { ok: false, message: "Converting to CSV needs the query engine, which isn't available." };
  const loaded = await loadVersionFrame({ projectId: config.projectId, ref, engine, tableName: `pipe-save-${ctx.runId}-${ctx.nodeId}`, label: 'The "data" input' });
  if (!loaded.ok) return { ok: false, message: loaded.message };
  const { df } = loaded;
  if (df.rowCount > ML_MAX_ROWS) return { ok: false, message: `The dataset has ${df.rowCount.toLocaleString()} rows; converting it to CSV here is limited to ${ML_MAX_ROWS.toLocaleString()}. Save it as stored instead.` };
  const rows = Array.from({ length: df.rowCount }, (_, r) => df.columns.map((c) => c.values[r]));
  return { ok: true, items: [{ name: `${stem}.csv`, data: toCsvText(df.columns.map((c) => c.name), rows) }] };
}

async function filesItems(projectId: string, ref: ArtifactReference): Promise<Built> {
  const asset = ref.assetId ? getAsset(ref.assetId, projectId) : null;
  const bundle = asset ? describeBundle(asset) : null;
  if (!bundle) return { ok: false, message: 'The "files" input isn\'t an export of files.' };
  const items: Item[] = [];
  for (const entry of bundle.files) {
    const file = await readBundleFile(projectId, entry);
    if (!file) return { ok: false, message: `${entry.name} is missing from this browser's storage.` };
    items.push({ subfolder: safeFileName(bundle.name), name: safeFileName(entry.name), data: file });
  }
  return { ok: true, items };
}

async function modelItem(projectId: string, ref: ArtifactReference): Promise<Built> {
  const asset = ref.assetId ? getAsset(ref.assetId, projectId) : null;
  if (!asset || asset.type !== "modelArtifact") return { ok: false, message: 'The "model" input isn\'t a trained model.' };
  const artifact = await readBrowserModelArtifact(projectId, browserModelPath(asset.id));
  if (!artifact) return { ok: false, message: `The model "${asset.name}" is missing from this browser's storage (a model saved to the project's models folder is already on disk).` };
  return { ok: true, items: [{ name: `${safeFileName(asset.name)}.dlway-model.json`, data: JSON.stringify(artifact) }] };
}

function metricsItem(projectId: string, ref: ArtifactReference): Built {
  const asset = ref.assetId ? getAsset(ref.assetId, projectId) : null;
  const metrics = asset?.metadata?.metrics;
  if (!asset || !metrics) return { ok: false, message: 'The "metrics" input has no metrics to save.' };
  const { partition, taskType, dataVersionId, modelAssetId } = asset.metadata;
  return { ok: true, items: [{ name: `${safeFileName(asset.name)}.metrics.json`, data: `${JSON.stringify({ name: asset.name, partition, taskType, dataVersionId, modelAssetId, metrics }, null, 2)}\n` }] };
}

export const saveFilesAdapter: OperationAdapter<SaveFilesAdapterConfig> = {
  operationId: "files.saveToFolder",
  operationVersion: 1,
  owningModule: "files",
  inputPorts: [
    { name: "data", kind: "Dataset", required: false },
    { name: "files", kind: "FileSet", required: false },
    { name: "model", kind: "ModelArtifact", required: false },
    { name: "metrics", kind: "MetricSet", required: false },
  ],
  outputPorts: [],
  requiredCapabilities: ["manualExecution"],
  sideEffects: "external-write",
  // Only converting a dataset to CSV needs a query engine.
  usesEngine: (config) => (config as SaveFilesAdapterConfig | undefined)?.dataFormat === "csv",
  capabilities: {
    cancellation: false,
    resume: false,
    batching: false,
    retries: false,
    samplePreview: false,
    deterministicCaching: false,
    fitApplyModes: false,
  },

  async validate(config: SaveFilesAdapterConfig, context): Promise<ValidateResult> {
    const parsed = saveFilesAdapterConfigSchema.safeParse(config);
    if (!parsed.success) {
      return { ok: false, issues: parsed.error.issues.map((issue) => ({ severity: "error" as const, message: issue.message })) };
    }
    if (context && context.connectedInputPorts.length === 0) {
      return { ok: false, issues: [{ severity: "error", message: "Connect something to save: a dataset, files, a model or metrics." }] };
    }
    return { ok: true, issues: [] };
  },

  async execute(ctx: ExecuteContext<SaveFilesAdapterConfig>): Promise<ExecuteResult> {
    const { config } = ctx;
    const folder = parseFolderPath(config.folder);
    if (!folder.ok || folder.segments.length === 0) return fail(folder.ok ? "Give a folder inside the project folder to save into." : folder.message);

    // Say early if there is nowhere to write, before anything is loaded.
    const access = await accessProjectFolder(config.projectId, { prompt: false });
    if (!access.ok) return fail(access.reason);

    const items: Item[] = [];
    const builders: [string, () => Promise<Built> | Built][] = [];
    if (ctx.inputs.data) builders.push(["data", () => datasetItem(ctx, ctx.inputs.data)]);
    if (ctx.inputs.files) builders.push(["files", () => filesItems(config.projectId, ctx.inputs.files)]);
    if (ctx.inputs.model) builders.push(["model", () => modelItem(config.projectId, ctx.inputs.model)]);
    if (ctx.inputs.metrics) builders.push(["metrics", () => metricsItem(config.projectId, ctx.inputs.metrics)]);
    if (builders.length === 0) return fail("Nothing is connected to save.");
    for (const [, build] of builders) {
      const built = await build();
      if (!built.ok) return fail(built.message); // nothing has been written yet
      items.push(...built.items);
    }

    // Two things with the same name in one run would overwrite each other whatever the setting says.
    const taken = new Set<string>();
    for (const item of items) {
      let name = item.name;
      for (let n = 2; taken.has(`${item.subfolder ?? ""}/${name}`.toLowerCase()); n++) name = numberedName(item.name, n);
      item.name = name;
      taken.add(`${item.subfolder ?? ""}/${name}`.toLowerCase());
    }

    const written: WrittenFile[] = [];
    for (const item of items) {
      try {
        ctx.onProgress?.(written.length / items.length, `Saving ${item.name}…`);
        written.push(await writeFileInto(access.root, [...folder.segments, ...(item.subfolder ? [item.subfolder] : [])], item.name, item.data, config.onExisting));
      } catch (err) {
        const saved = written.length > 0 ? ` ${written.length} of ${items.length} file${items.length === 1 ? " was" : "s were"} saved before it stopped: ${written.map((w) => w.path).join(", ")}.` : "";
        return fail(`Could not save "${item.name}" to the project folder: ${describeFolderError(err)}${saved}`, written.map((w) => w.path));
      }
    }

    const describe = (w: WrittenFile) => (w.replaced ? `${w.path} (replaced the existing file)` : w.renamed ? `${w.path} (an existing file was kept)` : w.path);
    const replacedCount = written.filter((w) => w.replaced).length;
    const note =
      `Saved ${written.length} file${written.length === 1 ? "" : "s"} to ${config.folder.trim().replace(/[\\/]+$/, "")}/ in the project folder: ${written.map((w) => w.path.slice(folder.segments.join("/").length + 1)).join(", ")}.` +
      (replacedCount > 0 ? ` Overwrote ${replacedCount} existing file${replacedCount === 1 ? "" : "s"}.` : "");
    return { ok: true, outputs: {}, diagnostics: written.map(describe), note };
  },
};
