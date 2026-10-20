import { getActiveProjectId, getProjectLockState, getProjectAssets, getAsset, loadProject, commitProjectBatch, flushPendingProjectWrites, loadSavedProjects, type ProjectAsset, type SavedSession } from "@/lib/project-store";
import { getRunOwnerToken } from "@/lib/pipelines/runtime/ownership";
import { getAgentRun, saveAgentRun, appendAgentEvent } from "./store";
import { agentHash } from "./validation";
import { hasAgentTask } from "./tasks";
import { currentProjectFiles } from "./files";
import type { AgentRun, AgentStepRun } from "./types";
import { get, getAllByIndex, put } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import type { Dataset } from "@/lib/dataHub/model/types";

export const undoAssetHash = (asset: ProjectAsset) => agentHash({ type: asset.type, name: asset.name, status: asset.status, metadata: asset.metadata });
export async function captureStepCheckpoint(run: AgentRun, step: AgentStepRun, dashboard: boolean) {
  const before = structuredClone(getProjectAssets(run.projectId));
  const dashboardBefore = dashboard ? structuredClone((await import("@/lib/dashboard-store")).currentDashboardDocument(run.projectId)) : undefined;
  const beforeDatasets = await getAllByIndex<Dataset>(await openStudioDb(), "datasets", "by_project", run.projectId);
  step.checkpoint = { before, beforeDatasets, ...(dashboard ? { dashboardBefore } : {}) };
}
export async function finishStepCheckpoint(run: AgentRun, step: AgentStepRun) {
  const checkpoint = step.checkpoint; if (!checkpoint || !step.result) return;
  const stamped = (await import("@/lib/pipelines/assets/commitProvenance")).findStepOutputs(run.projectId, run.id, step.id);
  const ids = new Set([...(step.result.artifacts ?? []).flatMap(artifact => [artifact.assetId, artifact.versionId]).filter((id): id is string => !!id), ...stamped.map(asset => asset.id)]);
  checkpoint.ownedAfter = Object.fromEntries(await Promise.all(getProjectAssets(run.projectId).filter(asset => ids.has(asset.id) && JSON.stringify(checkpoint.before.find(before => before.id === asset.id)) !== JSON.stringify(asset)).map(async asset => [asset.id, await undoAssetHash(asset)])));
  checkpoint.before = checkpoint.before.filter(asset => Object.hasOwn(checkpoint.ownedAfter!, asset.id));
  checkpoint.beforeDatasets = checkpoint.beforeDatasets?.filter(dataset => ids.has(dataset.id));
  const datasets = (await getAllByIndex<Dataset>(await openStudioDb(), "datasets", "by_project", run.projectId)).filter(dataset => ids.has(dataset.id));
  checkpoint.datasetAfter = Object.fromEntries(await Promise.all(datasets.map(async dataset => [dataset.id, await agentHash(dataset)])));
  if (step.result.outputs.definitionId && step.result.outputs.contentHash) checkpoint.pipeline = { id: String(step.result.outputs.definitionId), hash: String(step.result.outputs.contentHash) };
  if (checkpoint.dashboardBefore !== undefined) checkpoint.dashboardAfterHash = await agentHash((await import("@/lib/dashboard-store")).currentDashboardDocument(run.projectId));
}
async function restoreFiles(run: AgentRun, step: AgentStepRun, notes: string[]) {
  for (const entry of [...(step.checkpoint?.files ?? [])].reverse()) {
    const { getDiskHandle } = await import("@/lib/idb/diskHandles");
    const { fileTree, writeDirectory } = await import("@/lib/research/generation/publish");
    const root = await getDiskHandle(run.projectId), files = currentProjectFiles(run.projectId), current = files[entry.path] ?? null;
    if (current !== entry.before && await agentHash(current) !== entry.afterHash) { notes.push(`Kept edited file ${entry.path}.`); continue; }
    if (root) {
      let parent = root;
      const parts = entry.path.split("/"), name = parts.pop()!;
      try {
        for (const folder of parts) parent = await parent.getDirectoryHandle(folder);
        const disk = await (await (await parent.getFileHandle(name)).getFile()).text();
        if (disk !== entry.before && await agentHash(disk) !== entry.afterHash) { notes.push(`Kept edited disk file ${entry.path}.`); continue; }
        if (entry.before === null) await parent.removeEntry(name); else await writeDirectory(root, entry.path, entry.before);
      } catch (error) { if ((error as DOMException).name !== "NotFoundError") throw error; }
    }
    await flushPendingProjectWrites();
    const project = loadProject(run.projectId)!;
    if (currentProjectFiles(run.projectId)[entry.path] !== files[entry.path]) { notes.push(`File ${entry.path} changed during undo; reconcile its disk copy.`); continue; }
    const next = { ...files }; if (entry.before === null) delete next[entry.path]; else next[entry.path] = entry.before;
    const existing = loadSavedProjects().find(session => session.id === run.projectId);
    const session: SavedSession = { ...existing, id: project.id, projectName: project.name, fileContents: next, fileTree: fileTree(next), openTabs: (existing?.openTabs ?? []).filter(path => path in next), activeFile: existing?.activeFile && existing.activeFile in next ? existing.activeFile : Object.keys(next)[0] ?? null, expandedFolders: existing?.expandedFolders ?? [], updatedAt: Date.now() };
    await commitProjectBatch(run.projectId, project.updatedAt, [], session);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("studio:applyFileChanges", { detail: { projectId: project.id, files: entry.before === null ? {} : { [entry.path]: entry.before }, deletions: entry.before === null ? [entry.path] : [], skipDisk: true } }));
  }
}
/** Undo only checkpointed local effects, preserving changed revisions and external effects. */
export async function undoAgentRun(runId: string): Promise<string[]> {
  const run = await getAgentRun(runId); if (!run?.plan) throw new Error("No saved workflow.");
  if (hasAgentTask(run.projectId) || getActiveProjectId() !== run.projectId || getProjectLockState() !== "leader") throw new Error("Stop this workflow and open its owning project before undoing changes.");
  if (Object.values(run.steps).some(step => ["running", "needs_reconciliation"].includes(step.status))) throw new Error("Reconcile uncertain jobs before undoing their outputs.");
  const owner = await getRunOwnerToken(run.projectId); if (!owner.ok) throw new Error("Project ownership is unavailable."); run.fencingToken = owner.token;
  const notes: string[] = [], owned = new Set(Object.values(run.steps).flatMap(step => Object.keys(step.checkpoint?.ownedAfter ?? {})));
  for (const planned of [...run.plan.steps].reverse()) {
    const step = run.steps[planned.id], checkpoint = step.checkpoint; if (!checkpoint || checkpoint.reverted) continue;
    await restoreFiles(run, step, notes);
    const removeIds: string[] = [], replacements: ProjectAsset[] = [];
    for (const [id, hash] of Object.entries(checkpoint.ownedAfter ?? {})) {
      const asset = getAsset(id, run.projectId); if (!asset) continue;
      if (await undoAssetHash(asset) !== hash) { notes.push(`Kept edited artifact ${asset.name}.`); continue; }
      if (getProjectAssets(run.projectId).some(candidate => !owned.has(candidate.id) && candidate.inputs.includes(id))) { notes.push(`Kept ${asset.name}; other work depends on it.`); continue; }
      if (checkpoint.datasetAfter?.[id]) {
        const db = await openStudioDb(), current = await get<Dataset>(db, "datasets", id);
        if (!current || await agentHash(current) !== checkpoint.datasetAfter[id]) { notes.push(`Kept edited dataset ${asset.name}.`); continue; }
        const before = checkpoint.beforeDatasets?.find(dataset => dataset.id === id);
        await put(db, "datasets", before ? { ...before, versionCount: current.versionCount, updatedAt: Date.now() } : { ...current, deletedAt: Date.now() });
      }
      const before = checkpoint.before.find(item => item.id === id); if (before) replacements.push(before); else removeIds.push(id);
    }
    if (checkpoint.dashboardAfterHash && (removeIds.includes("visual-report-main") || replacements.some(asset => asset.id === "visual-report-main"))) {
      const dashboard = await import("@/lib/dashboard-store");
      if (await agentHash(dashboard.currentDashboardDocument(run.projectId)) !== checkpoint.dashboardAfterHash) {
        const index = removeIds.indexOf("visual-report-main"); if (index >= 0) removeIds.splice(index, 1);
        const replacement = replacements.findIndex(asset => asset.id === "visual-report-main"); if (replacement >= 0) replacements.splice(replacement, 1);
        notes.push("Kept dashboard edits made after this workflow.");
      } else if (checkpoint.dashboardBefore) dashboard.acceptExternalDashboard(run.projectId, checkpoint.dashboardBefore, dashboard.currentDashboardDocument(run.projectId));
      else { dashboard.clearDashboardDraft(run.projectId); }
    }
    await flushPendingProjectWrites();
    const project = loadProject(run.projectId)!;
    if (removeIds.length || replacements.length) await commitProjectBatch(run.projectId, project.updatedAt, [], undefined, undefined, undefined, { removeIds, replacements });
    if (checkpoint.pipeline) {
      const { getDefinition, deleteDefinition } = await import("@/lib/pipelines/definitions/revisionStore");
      const definition = await getDefinition(checkpoint.pipeline.id);
      if (definition?.draft?.contentHash === checkpoint.pipeline.hash && !definition.trigger) { const result = await deleteDefinition(definition.id); if (!result.ok) notes.push(result.reason); }
      else if (definition) notes.push(`Kept edited or scheduled pipeline ${definition.name}.`);
    }
    checkpoint.reverted = true; await saveAgentRun(run);
  }
  run.status = "cancelled"; if (run.approval) run.approval.revoked = true;
  const { useDatasetStore } = await import("@/lib/dataHub/store/datasetStore");
  if (useDatasetStore.getState().projectId === run.projectId) await useDatasetStore.getState().load(run.projectId);
  notes.push("External writes and runtime side effects remain unchanged. Retained dataset versions and blobs remain available for provenance.");
  await saveAgentRun(run); await appendAgentEvent(run.id, run.projectId, "run.undo", notes.join(" ")); return notes;
}
