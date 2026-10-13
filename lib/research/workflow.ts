import { registerJobHandler } from '@/lib/jobs/runner';
import { useJobStore } from '@/lib/jobs/jobStore';
import { analyzeSession } from './extraction/extract';
import { getSession, assertResearchOwner, listRuns, listSpecs, listGenerations, updateSession, notifyResearch } from './repository';
import { getActiveProjectId, getProjectLockState, subscribeProject, subscribeProjectLock } from '@/lib/project-store';
import { openStudioDb } from '@/lib/idb/schema';
import { get } from '@/lib/idb/db';
import type { GenerationTarget } from './types';
import type { JobContext } from '@/lib/jobs/types';
let registered = false;
export function registerResearchJobs(): void {
  if (registered) return; registered = true;
  registerJobHandler('extract', researchExtractionJob);
  registerJobHandler('researchStage', researchFigureJob);
  registerJobHandler('ocr', researchOcrJob);
}
export function enqueueFigures(projectId: string, sessionId: string, runId: string) {
  registerResearchJobs();
  return useJobStore.getState().enqueue({ id: 'research-figures-' + runId, projectId, kind: 'researchStage', title: 'Research · generate result figures', input: { module: 'research', sessionId, runId } });
}
export async function researchFigureJob(ctx: JobContext) {
  const { runId } = ctx.job.input as { runId: string };
  assertResearchOwner(ctx.job.projectId); ctx.signal.throwIfAborted();
  const run = (await listRuns(ctx.job.projectId)).find(run => run.id === runId && run.status === 'completed');
  const spec = run && (await listSpecs(ctx.job.projectId)).find(spec => spec.hash === run.specHash);
  if (!run || !spec) throw new Error('Verified run/spec artifacts are unavailable.');
  const { publishRunFigures } = await import('./figures/coordinator');
  ctx.report({ stage: 'Publishing measured figures', unit: 'steps', done: 0, total: spec.figures.length });
  const statuses = await publishRunFigures(spec, run, ctx.signal);
  ctx.report({ stage: 'Result figures saved', done: statuses.length });
  const session = await getSession(run.sessionId);
  if (session.latestSpecId === spec.id) await updateSession(session, { state: 'results_ready', diagnostic: null });
  notifyResearch(run.projectId);
  return { module: 'research', runId, statuses };
}
const scanning = new Set<string>();
export async function recoverFigureJobs(projectId: string): Promise<void> {
  if (scanning.has(projectId) || getActiveProjectId() !== projectId || getProjectLockState() !== 'leader') return;
  scanning.add(projectId);
  try {
    const generations = await listGenerations(projectId), db = await openStudioDb();
    for (const run of await listRuns(projectId)) {
      if (run.status !== 'completed' || !generations.some(generation => generation.id === run.generationId && generation.status === 'committed')) continue;
      const state = await get<{ status: string }>(db, 'kv', 'research:figures:' + projectId + ':' + run.id);
      if (state?.status !== 'completed') enqueueFigures(projectId, run.sessionId, run.id);
    }
  } finally { scanning.delete(projectId); }
}
/** Installed at Studio boot; results do not depend on the Research or Dashboard view mounting. */
export function installResearchRecovery(): () => void {
  const scan = () => { const projectId = getActiveProjectId(); if (projectId) void recoverFigureJobs(projectId).catch(() => { /* A persisted job exposes retry and its diagnostic. */ }); };
  window.addEventListener('studio:researchChanged', scan);
  const project = subscribeProject(scan), lock = subscribeProjectLock(scan); scan();
  return () => { window.removeEventListener('studio:researchChanged', scan); project(); lock(); };
}
export async function researchExtractionJob(ctx: JobContext) {
    const { module, sessionId, target } = ctx.job.input as { module: string; sessionId: string; target: GenerationTarget };
    if (module !== 'research') throw new Error('Unknown extraction job.');
    const session = await getSession(sessionId);
    if (session.projectId !== ctx.job.projectId) throw new Error('Project mismatch.');
    assertResearchOwner(session.projectId);
    const spec = await analyzeSession(sessionId, target, ctx.signal, (stage, done) => { ctx.report({ stage, done, unit: 'steps' }); });
    return { module: 'research', sessionId, specId: spec.id };
}
export function enqueueAnalysis(projectId: string, sessionId: string, target: GenerationTarget) {
  registerResearchJobs();
  const existing = Object.values(useJobStore.getState().jobs).find(j => j.projectId === projectId && ['queued', 'running'].includes(j.state) && (j.input as { sessionId?: string })?.sessionId === sessionId);
  if (existing) return existing;
  return useJobStore.getState().enqueue({ projectId, kind: 'extract', title: 'Research · analyze sources', input: { module: 'research', sessionId, target } });
}
export async function researchOcrJob(ctx: JobContext) {
  const { module, documentId } = ctx.job.input as { module: string; sessionId: string; documentId: string };
  if (module !== 'research') throw new Error('Unknown OCR job.');
  assertResearchOwner(ctx.job.projectId);
  const { ocrDocument } = await import('./ingestion/ocr');
  const summary = await ocrDocument(ctx.job.projectId, documentId, { signal: ctx.signal, report: (stage, done, total) => ctx.report({ stage, done, total, unit: 'steps' }) });
  if (summary.failed.length) ctx.log('warn', 'Pages that could not be read: ' + summary.failed.join(', '));
  return { module: 'research', documentId, ...summary };
}
/** Reads a source's scanned pages in the background. One job per document, however often it is asked for. */
export function enqueueOcr(projectId: string, sessionId: string, document: { id: string; filename: string }) {
  registerResearchJobs();
  const existing = Object.values(useJobStore.getState().jobs).find(j => j.projectId === projectId && j.kind === 'ocr' && ['queued', 'running'].includes(j.state) && (j.input as { documentId?: string })?.documentId === document.id);
  if (existing) return existing;
  return useJobStore.getState().enqueue({ projectId, kind: 'ocr', title: 'Research · OCR ' + document.filename, input: { module: 'research', sessionId, documentId: document.id } });
}
