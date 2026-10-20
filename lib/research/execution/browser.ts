import { fingerprint, newId, sha256 } from '../hash';
import { runSchema } from '../schemas';
import { assertResearchOwner, saveRun, saveGeneration } from '../repository';
import { currentProjectFiles } from '../generation/publish';
import { validateConfig } from '../config/resolve';
import { putBlob } from '@/lib/dataHub/storage/opfs';
import { RESEARCH_LIMITS } from '../limits';
import type { GenerationManifest, ResearchSpec, ResearchRun } from '../types';
import type { trainEvaluate } from './browserRuntime.mjs';

export async function runBrowser(generation: GenerationManifest, spec: ResearchSpec, mode: 'smoke' | 'full', signal: AbortSignal, report: (observation: ResearchRun['history'][number]) => void, rows?: Record<string, unknown>[], recordRun?: (id: string) => Promise<void>): Promise<ResearchRun> {
  assertResearchOwner(generation.projectId);
  if (generation.target !== 'tfjs' || generation.status !== 'committed') throw new Error('Publish a browser project before running.');
  const files = currentProjectFiles(generation.projectId);
  for (const path of ['src/runtime.mjs', 'train.mjs']) if (files[path] !== generation.files[path]) throw new Error('Code changed after generation. Regenerate or run the edited project outside the browser.');
  const doc = JSON.parse(files[`configs/${mode === 'smoke' ? 'smoke' : 'effective'}.json`] ?? generation.files[`configs/${mode === 'smoke' ? 'smoke' : 'effective'}.json`]);
  const experiment = spec.experiments.find(e => e.id === doc.experimentId);
  if (!experiment || doc.specHash !== spec.hash) throw new Error('Config references a different specification.');
  const errors = validateConfig(experiment, 'tfjs', doc.values);
  if (Object.keys(errors).length) throw new Error(JSON.stringify(errors));
  if (mode === 'full' && !rows && typeof doc.values.dataPath === 'string' && files[doc.values.dataPath]) rows = JSON.parse(files[doc.values.dataPath]);
  if (mode === 'full' && (!rows?.length || JSON.stringify(rows).length > RESEARCH_LIMITS.artifactBytes)) throw new Error('Bind a full JSON dataset within the browser transfer limit.');
  const run: ResearchRun = runSchema.parse({ schemaVersion: 1, id: newId('run'), projectId: generation.projectId, sessionId: generation.sessionId, generationId: generation.id, experimentId: experiment.id, specHash: spec.hash, configHash: await fingerprint(doc.values), codeHash: await fingerprint(Object.fromEntries(Object.entries(files).filter(([p]) => p.endsWith('.mjs')))), dataHash: await fingerprint(mode === 'smoke' ? { source: 'synthetic-v1', seed: doc.values.seed, shape: doc.architecture.inputShape } : rows), config: doc.values, mode, runtime: 'TensorFlow.js 4.22 CPU worker', environment: { target: 'browser', backend: 'cpu' }, status: 'running', history: [], metrics: [], classes: [], confusion: [], predictions: [], artifacts: [], checks: [], diagnostic: null, startedAt: Date.now(), finishedAt: null });
  await saveRun(run);
  await recordRun?.(run.id);
  const worker = new Worker(new URL('../workers/run.worker.ts', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise<Awaited<ReturnType<typeof trainEvaluate>>>((resolve, reject) => {
      const abort = () => { worker.terminate(); reject(new DOMException('Run cancelled', 'AbortError')); };
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = () => { signal.removeEventListener('abort', abort); reject(new Error('Training worker failed.')); };
      worker.onmessage = event => { const msg = event.data; if (msg.type === 'observation') { run.history.push(msg.row); report(msg.row); } else { signal.removeEventListener('abort', abort); if (msg.type === 'done') resolve(msg.result); else reject(new Error(msg.message)); } };
      signal.throwIfAborted(); worker.postMessage({ type: 'run', document: doc, rows });
    });
    assertResearchOwner(run.projectId);
    const artifacts: ResearchRun['artifacts'] = [];
    for (const [path, content, kind] of [['weights.bin', new Blob([result.checkpoint.weightData]), 'checkpoint'], ['model.json', new Blob([JSON.stringify({ modelTopology: result.checkpoint.modelTopology, weightSpecs: result.checkpoint.weightSpecs })], { type: 'application/json' }), 'model'], ['preprocessing.json', new Blob([JSON.stringify(result.preprocessing)]), 'preprocessing']] as const) {
      if (content.size > RESEARCH_LIMITS.artifactBytes) throw new Error('Artifact exceeds the browser limit.');
      const reference = await putBlob(run.projectId, content);
      artifacts.push({ path: `runs/${run.id}/${path}`, hash: await sha256(new Uint8Array(await content.arrayBuffer())), size: content.size, kind, location: 'browser', blobHash: reference.hash });
    }
    const completed = runSchema.parse({ ...run, history: result.history, metrics: result.metrics, classes: result.classes, confusion: result.confusion, predictions: result.predictions, checks: result.checks, dataHash: await fingerprint(result.dataIdentity), artifacts, status: 'completed', finishedAt: Date.now() });
    await saveRun(completed);
    if (mode === 'smoke') await saveGeneration({ ...generation, validation: 'smoke_passed' });
    return completed;
  } catch (error) {
    assertResearchOwner(run.projectId);
    await saveRun({ ...run, status: signal.aborted ? 'cancelled' : 'failed', diagnostic: error instanceof Error ? error.message : 'Training failed', finishedAt: Date.now() });
    throw error;
  } finally { worker.terminate(); }
}
