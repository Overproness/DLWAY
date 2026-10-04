import { get, getAllByIndex, put, txDone, getAll, runTransaction } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import { getActiveProjectId, getProjectLockState } from "@/lib/project-store";
import { sessionSchema, documentSchema, specSchema, extractionRecordSchema, generationSchema, runSchema } from "./schemas";
import { fingerprint, newId } from "./hash";
import type { ResearchSession, PaperDocument, ResearchSpec, ExtractionRecord, GenerationManifest, ResearchRun } from "./types";

export const RESEARCH_CHANGED = "studio:researchChanged";
export function notifyResearch(projectId: string): void { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(RESEARCH_CHANGED, { detail: { projectId } })); }
export function assertResearchOwner(projectId: string): void {
  if (typeof window !== "undefined" && (getActiveProjectId() !== projectId || getProjectLockState() !== "leader")) throw new Error("LOCK_LOST: reopen this project and acquire its write lock.");
}
export async function createSession(projectId: string, title = "Untitled research"): Promise<ResearchSession> {
  assertResearchOwner(projectId);
  const now = Date.now();
  const session = sessionSchema.parse({ schemaVersion: 1, id: newId("research"), projectId, title, mode: "reproduce", assignments: [], selectedExperimentId: null, latestSpecId: null, state: "draft", revision: 1, diagnostic: null, createdAt: now, updatedAt: now });
  await put(await openStudioDb(), "researchSessions", session); notifyResearch(projectId); return session;
}
export async function listSessions(projectId: string): Promise<ResearchSession[]> { return (await getAllByIndex<ResearchSession>(await openStudioDb(), "researchSessions", "by_project", projectId)).map(s => sessionSchema.parse(s)).sort((a, b) => b.updatedAt - a.updatedAt); }
export async function getSession(id: string): Promise<ResearchSession> { const row = await get<ResearchSession>(await openStudioDb(), "researchSessions", id); if (!row) throw new Error("Research session was removed."); return sessionSchema.parse(row); }
export async function updateSession(session: ResearchSession, changes: Partial<ResearchSession>): Promise<ResearchSession> {
  assertResearchOwner(session.projectId);
  const next = sessionSchema.parse({ ...session, ...changes, id: session.id, projectId: session.projectId, revision: session.revision + 1, updatedAt: Date.now() });
  const db = await openStudioDb(); const tx = db.transaction("researchSessions", "readwrite"); const done = txDone(tx);
  const req = tx.objectStore("researchSessions").get(session.id);
  req.onsuccess = () => { const current = req.result as ResearchSession | undefined; if (!current || current.revision !== session.revision) tx.abort(); else tx.objectStore("researchSessions").put(next); };
  try { await done; } catch { throw new Error("FILE_CONFLICT: the research session changed; reload and retry."); }
  notifyResearch(session.projectId); return next;
}
export async function listDocuments(projectId: string): Promise<PaperDocument[]> { return (await getAllByIndex<PaperDocument>(await openStudioDb(), "researchDocuments", "by_project", projectId)).map(d => documentSchema.parse(d)); }
export async function saveDocument(document: PaperDocument): Promise<void> { assertResearchOwner(document.projectId); await put(await openStudioDb(), "researchDocuments", documentSchema.parse(document)); notifyResearch(document.projectId); }
export async function saveExtraction(record: ExtractionRecord): Promise<void> { assertResearchOwner(record.projectId); await put(await openStudioDb(), "researchExtractions", extractionRecordSchema.parse(record)); }
export async function listExtractions(sessionId: string): Promise<ExtractionRecord[]> { return getAllByIndex(await openStudioDb(), "researchExtractions", "by_session", sessionId); }
export async function saveSpec(spec: ResearchSpec): Promise<ResearchSpec> {
  assertResearchOwner(spec.projectId); const accepted = specSchema.parse({ ...spec, hash: await fingerprint({ ...spec, hash: "" }) });
  const db = await openStudioDb(); if (await get(db, "researchSpecRevisions", accepted.id)) throw new Error("Spec revisions are immutable; assign a fresh revision ID.");
  await put(db, "researchSpecRevisions", accepted); notifyResearch(spec.projectId); return accepted;
}
export async function getSpec(id: string): Promise<ResearchSpec> { const row = await get(await openStudioDb(), "researchSpecRevisions", id); return specSchema.parse(row); }
export async function saveGeneration(generation: GenerationManifest): Promise<void> { assertResearchOwner(generation.projectId); await put(await openStudioDb(), "researchGenerations", generationSchema.parse(generation)); notifyResearch(generation.projectId); }
export async function listGenerations(projectId: string): Promise<GenerationManifest[]> { return getAllByIndex(await openStudioDb(), "researchGenerations", "by_project", projectId); }
export async function listSpecs(projectId: string): Promise<ResearchSpec[]> { return getAllByIndex(await openStudioDb(), 'researchSpecRevisions', 'by_project', projectId); }
/** Called once when restoring a Research view. Remote work is inspected before any resume. */
export async function recoverInterruptedRuns(projectId: string): Promise<void> {
  assertResearchOwner(projectId);
  for (const run of await listRuns(projectId)) if (run.status === 'running' && run.environment.segmentState !== 'paused') await saveRun({ ...run, status: run.runtime.startsWith('native-') ? 'execution_unknown' : 'cancelled', diagnostic: run.runtime.startsWith('native-') ? 'The browser closed during execution. Reconcile the existing remote run before resuming.' : 'The browser worker stopped when the previous session closed. Start a new run to retry.', finishedAt: run.runtime.startsWith('native-') ? null : Date.now() });
}
export async function saveRun(run: ResearchRun): Promise<void> { assertResearchOwner(run.projectId); const db = await openStudioDb(); const key = `research:run:${run.projectId}:${run.id}`; const previous = await get<{ value: ResearchRun }>(db, "kv", key); if (previous?.value.status === "completed") throw new Error("Completed runs are immutable."); await put(db, "kv", { key, projectId: run.projectId, value: runSchema.parse(run) }); notifyResearch(run.projectId); }
export async function listRuns(projectId: string): Promise<ResearchRun[]> { return (await getAll<{ key: string; value: ResearchRun }>(await openStudioDb(), "kv")).filter(row => row.key.startsWith(`research:run:${projectId}:`)).map(row => runSchema.parse(row.value)); }
export async function deleteResearchProject(projectId: string): Promise<void> {
  const db = await openStudioDb(); const stores = ["researchSessions", "researchDocuments", "researchExtractions", "researchSpecRevisions", "researchTasks", "researchGenerations"];
  const keys = await Promise.all(stores.map(store => getAllByIndex<{ id: string }>(db, store, "by_project", projectId)));
  const kv = (await getAll<{ key: string; projectId?: string }>(db, "kv")).filter(row => row.projectId === projectId);
  await runTransaction(db, [...stores, "kv"], tx => { stores.forEach((store, index) => keys[index].forEach(row => tx.objectStore(store).delete(row.id))); kv.forEach(row => tx.objectStore("kv").delete(row.key)); });
  const { deleteProjectBlobs } = await import("@/lib/dataHub/storage/opfs"); await deleteProjectBlobs(projectId);
}
