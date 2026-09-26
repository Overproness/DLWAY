"use client";

// Import of a pipeline package (see exportPackage.ts). Everything is checked BEFORE anything is written: the zip and its
// manifest, every dataset file's presence, the pipeline file (same rules as importing a definition), each model and each
// workflow. Only then are the datasets, models and workflows added to the project — as copies with their own ids — and the
// pipeline saved as a NEW DRAFT whose steps point at those copies. Nothing is published, scheduled or run, and code steps
// are untrusted, exactly as when importing a definition.

import { z } from "zod";
import { getProjectAssets, upsertAsset } from "@/lib/project-store";
import { importBundle, readBundle } from "@/lib/dataHub/bundle/importBundle";
import { entryText, type ZipEntry } from "@/lib/dataHub/bundle/zip";
import { isValidModelArtifactFile, type ModelArtifactFile } from "@/lib/ml/modelArtifact";
import { registerBrowserModel } from "@/lib/ml/browserModels";
import { importPipelineDefinition, readPipelineFile, unsafeConfigProblem, type ImportReport } from "./importDefinition";
import { PACKAGE_FORMAT, PACKAGE_FORMAT_VERSION, PIPELINE_ENTRY, SAFE_ASSET_ID, modelEntryPath, workflowEntryPath } from "./exportPackage";

/** A model is one JSON file of base64 weights; this is far more than any model trained in a browser tab. */
const MAX_MODEL_BYTES = 512 * 1024 * 1024;
const MAX_WORKFLOW_BYTES = 8 * 1024 * 1024;

const idSchema = z.string().regex(SAFE_ASSET_ID);
const infoSchema = z.object({
  format: z.literal(PACKAGE_FORMAT),
  formatVersion: z.number().int().min(1),
  pipelineName: z.string().max(300),
  pipelineFile: z.literal(PIPELINE_ENTRY),
  models: z.array(z.object({ assetId: idSchema, name: z.string().max(300), size: z.number().min(0), metadata: z.record(z.string(), z.unknown()) })).max(200),
  workflows: z.array(z.object({ assetId: idSchema, type: z.enum(["prepFlow", "modelGraph"]), name: z.string().max(300), size: z.number().min(0) })).max(200),
  notIncluded: z.array(z.object({ name: z.string().max(300), assetType: z.string().max(80), reason: z.string().max(400) })).max(500),
});

const workflowSchema = z.object({
  type: z.enum(["prepFlow", "modelGraph"]),
  name: z.string().max(300),
  module: z.enum(["prepFlow", "modelBuilder"]).catch("modelBuilder"),
  metadata: z.record(z.string(), z.unknown()),
});

/** The model settings that mean something in another project; anything else the file claims is dropped. */
const ALLOWED_MODEL_METADATA = ["targetColumn", "taskType", "epochs", "metrics"] as const;

export interface PackageImportReport extends ImportReport {
  /** What came with the package and was added to the project (names as they are in this project). */
  datasets: string[];
  models: string[];
  workflows: string[];
  /** What the package's author said it could not include. */
  notIncluded: { name: string; assetType: string; reason: string }[];
  bytes: number;
}

export type PackageImportResult = { ok: true; report: PackageImportReport } | { ok: false; message: string };

export function isPackageFile(file: { name: string }): boolean {
  return file.name.toLowerCase().endsWith(".dlway-package");
}

function fail(message: string): PackageImportResult {
  return { ok: false, message };
}

export async function importPipelinePackage(
  projectId: string,
  file: Blob,
  opts: { signal?: AbortSignal; onProgress?: (bytesDone: number, bytesTotal: number) => void } = {},
): Promise<PackageImportResult> {
  // 1. Read and check everything, writing nothing.
  let read: Awaited<ReturnType<typeof readBundle>>;
  try {
    read = await readBundle(file);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "This file couldn't be read as a package.");
  }
  const rawInfo = (read.manifest as unknown as { pipelinePackage?: unknown }).pipelinePackage;
  if (rawInfo === undefined) return fail("This is a dataset bundle, not a pipeline package. Import it from the Data Hub instead.");
  const unsafe = unsafeConfigProblem(rawInfo);
  if (unsafe) return fail(`This package can't be imported: ${unsafe}.`);
  const parsedInfo = infoSchema.safeParse(rawInfo);
  if (!parsedInfo.success) return fail("This package's description is damaged, so it wasn't imported.");
  const info = parsedInfo.data;
  if (info.formatVersion > PACKAGE_FORMAT_VERSION) {
    return fail(`This package was made by a newer version of DLWAY (package format ${info.formatVersion}); this version reads format ${PACKAGE_FORMAT_VERSION}. Update DLWAY to import it.`);
  }

  const entry = (name: string): ZipEntry | undefined => read.byName.get(name);
  const pipelineEntry = entry(PIPELINE_ENTRY);
  if (!pipelineEntry) return fail("This package has no pipeline in it.");
  let pipelineText: string;
  try {
    pipelineText = await entryText(file, pipelineEntry);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The pipeline in this package is damaged.");
  }
  const checked = await readPipelineFile(pipelineText);
  if (!checked.ok) return fail(checked.message);

  const models: { info: (typeof info.models)[number]; artifact: ModelArtifactFile }[] = [];
  for (const m of info.models) {
    const zipEntry = entry(modelEntryPath(m.assetId));
    if (!zipEntry) return fail(`The package lists the model "${m.name}" but doesn't contain it. It may have been cut short while copying.`);
    if (zipEntry.size > MAX_MODEL_BYTES) return fail(`The model "${m.name}" in this package is larger than ${MAX_MODEL_BYTES / (1024 * 1024)} MB, which is more than DLWAY keeps in the browser.`);
    let artifact: unknown;
    try {
      artifact = JSON.parse(await entryText(file, zipEntry));
    } catch (err) {
      return fail(err instanceof SyntaxError ? `The model "${m.name}" in this package isn't readable.` : err instanceof Error ? err.message : `The model "${m.name}" is damaged.`);
    }
    if (!isValidModelArtifactFile(artifact)) return fail(`The model "${m.name}" in this package isn't a DLWAY model file.`);
    models.push({ info: m, artifact });
  }

  const workflows: { info: (typeof info.workflows)[number]; content: z.infer<typeof workflowSchema> }[] = [];
  for (const w of info.workflows) {
    const zipEntry = entry(workflowEntryPath(w.assetId));
    if (!zipEntry) return fail(`The package lists the ${w.type === "prepFlow" ? "PrepFlow workflow" : "model graph"} "${w.name}" but doesn't contain it.`);
    if (zipEntry.size > MAX_WORKFLOW_BYTES) return fail(`The ${w.type === "prepFlow" ? "workflow" : "model graph"} "${w.name}" in this package is unreasonably large.`);
    let raw: unknown;
    try {
      raw = JSON.parse(await entryText(file, zipEntry));
    } catch {
      return fail(`The ${w.type === "prepFlow" ? "workflow" : "model graph"} "${w.name}" in this package isn't readable.`);
    }
    const problem = unsafeConfigProblem(raw);
    if (problem) return fail(`The ${w.type === "prepFlow" ? "workflow" : "model graph"} "${w.name}" can't be imported: ${problem}.`);
    const parsed = workflowSchema.safeParse(raw);
    if (!parsed.success || parsed.data.type !== w.type || !parsed.data.metadata.graph) return fail(`The ${w.type === "prepFlow" ? "workflow" : "model graph"} "${w.name}" in this package isn't valid.`);
    workflows.push({ info: w, content: parsed.data });
  }

  // 2. Write: datasets first (they are the largest and the only part with their own integrity checks), then models and workflows.
  const assetIds = new Map<string, string>();
  const datasetNames: string[] = [];
  let bytes = 0;
  let versionIds = new Map<string, string>();
  try {
    const imported = await importBundle(projectId, file, { mode: "copy", signal: opts.signal, onProgress: opts.onProgress });
    bytes = imported.bytes;
    for (const [oldId, newId] of Object.entries(imported.datasetIdMap)) assetIds.set(oldId, newId);
    versionIds = new Map(Object.entries(imported.versionIdMap));
    datasetNames.push(...imported.names);
  } catch (err) {
    return fail(err instanceof Error ? err.message : "The package's datasets couldn't be imported.");
  }

  const modelNames: string[] = [];
  for (const { info: m, artifact } of models) {
    const metadata: Record<string, unknown> = { importedFrom: "package" };
    for (const key of ALLOWED_MODEL_METADATA) if (m.metadata[key] !== undefined) metadata[key] = m.metadata[key];
    const registered = await registerBrowserModel(projectId, artifact, { reuseExisting: true, module: "modelBuilder", metadata });
    if (!registered) return fail(`The model "${m.name}" couldn't be added to the project. Its datasets were imported; nothing else was.`);
    assetIds.set(m.assetId, registered.asset.id);
    modelNames.push(registered.asset.name);
    bytes += registered.size;
  }

  const workflowNames: string[] = [];
  const taken = new Set(getProjectAssets(projectId).map((a) => `${a.type}:${a.name}`));
  for (const { info: w, content } of workflows) {
    let name = content.name;
    for (let n = 1; taken.has(`${w.type}:${name}`); n++) name = `${content.name} (imported${n > 1 ? ` ${n}` : ""})`;
    taken.add(`${w.type}:${name}`);
    const asset = upsertAsset({ type: w.type, name, status: "ready", module: content.module, inputs: [], metadata: { ...content.metadata, importedFrom: "package" } }, projectId);
    if (!asset) return fail(`The ${w.type === "prepFlow" ? "workflow" : "model graph"} "${w.name}" couldn't be added to the project. Its datasets were imported; nothing else was.`);
    assetIds.set(w.assetId, asset.id);
    workflowNames.push(asset.name);
  }

  // 3. The pipeline, pointed at the copies.
  const result = await importPipelineDefinition(projectId, pipelineText, { remap: { assetIds, versionIds } });
  if (!result.ok) return fail(`${result.message} The package's datasets, models and workflows were already added to the project.`);

  const notes = [...result.report.notes];
  for (const skipped of info.notIncluded) notes.push(`Not in the package: ${skipped.assetType} "${skipped.name}" — ${skipped.reason}.`);
  return {
    ok: true,
    report: { ...result.report, notes, datasets: datasetNames, models: modelNames, workflows: workflowNames, notIncluded: info.notIncluded, bytes },
  };
}
