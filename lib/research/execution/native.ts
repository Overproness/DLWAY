import { useRemoteRuntimeStore } from '@/lib/runtime/remoteRuntimeStore';
import { currentProjectFiles } from '../generation/publish';
import { validateFilePaths } from '../generation/compile';
import { assertResearchOwner, saveRun } from '../repository';
import { newId, fingerprint, sha256 } from '../hash';
import { runSchema } from '../schemas';
import { RESEARCH_LIMITS } from '../limits';
import { putBlob } from '@/lib/dataHub/storage/opfs';
import { RunEventReader } from './events';
import type { GenerationManifest, ResearchSpec, ResearchRun } from '../types';

function encode(bytes: Uint8Array): string { let value = ''; for (let start = 0; start < bytes.length; start += 32768) value += String.fromCharCode(...bytes.subarray(start, start + 32768)); return btoa(value); }
function decode(base64: string): Uint8Array { return Uint8Array.from(atob(base64), value => value.charCodeAt(0)); }

export function nativeSnapshotCode(files: Record<string, string>, projectId: string, runId: string, mode: 'smoke' | 'full', resume: boolean, target: 'pytorch' | 'sklearn' = 'pytorch', reconcileOnly = false): string {
  validateFilePaths(files);
  if (!/^[-\w]+$/.test(projectId) || !/^[-\w]+$/.test(runId)) throw new Error('Unsafe native snapshot identity.');
  const payload = encode(new TextEncoder().encode(JSON.stringify(files)));
  if (payload.length > RESEARCH_LIMITS.taskBytes) throw new Error('Native snapshot exceeds 1 MiB. Export the project and run it locally.');
  return [
    'import base64, hashlib, json, os, subprocess, sys',
    'from pathlib import Path',
    target === 'pytorch' ? 'import torch, numpy, matplotlib, PIL, jsonschema' : 'import sklearn, joblib, numpy, matplotlib, jsonschema',
    'assert sys.version_info >= (3, 11), "Python 3.11+ required"',
    'root=Path.home()/".dlway-research"/' + JSON.stringify(projectId) + '/' + JSON.stringify(runId),
    'root.mkdir(parents=True,exist_ok=True)',
    'files=json.loads(base64.b64decode(' + JSON.stringify(payload) + '))',
    // Continuations inspect the original remote snapshot. Later editor changes must
    // neither overwrite it nor prevent inspecting an interrupted historical run.
    'for name, content in ' + (reconcileOnly || resume ? '{}' : 'files') + '.items():',
    '    path=root/name; path.parent.mkdir(parents=True,exist_ok=True)',
    '    if path.exists(): assert path.read_text(encoding="utf-8")==content, "Snapshot changed; use a fresh run ID"',
    '    else: path.write_text(content,encoding="utf-8")',
    'def execute(args):',
    '    proc=subprocess.Popen([sys.executable,*args],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8")',
    '    try:',
    '        for line in proc.stdout: print(line,end="",flush=True)',
    '        assert proc.wait()==0, "Generated command failed"',
    '    finally:',
    '        if proc.poll() is None: proc.terminate(); proc.wait(timeout=10)',
    ...(reconcileOnly ? [] : ['execute(["train.py","--config",' + JSON.stringify('configs/' + (mode === 'smoke' ? 'smoke' : 'effective') + '.json') + ',"--run-id",' + JSON.stringify(runId) + (target === 'pytorch' ? ',"--segment-epochs","2"' + (resume ? ',"--resume"' : '') : '') + '])']),
    'path=root/"runs"/' + JSON.stringify(runId) + '/"run.json"',
    'run=json.loads(path.read_text()); config=json.loads((root/"configs"/' + JSON.stringify(mode === 'smoke' ? 'smoke.json' : 'effective.json') + ').read_text())',
    reconcileOnly ? 'if False:' : target === 'sklearn' ? 'if True:' : 'if run.get("trainingComplete",run.get("completedEpochs",0)>=config["values"]["epochs"]) and run["status"] != "completed":',
    '    execute(["evaluate.py","--run-id",' + JSON.stringify(runId) + '])',
    '    execute(["plot_results.py","--run-id",' + JSON.stringify(runId) + '])',
    '    run=json.loads(path.read_text())',
    'figure_manifest=path.parent/"figures"/"artifacts.json"',
    'if figure_manifest.exists():',
    '    figure_data=json.loads(figure_manifest.read_text()); assert figure_data["runId"]==run["id"] and figure_data["specHash"]==run["specHash"] and figure_data["configHash"]==run["configHash"], "Figure provenance mismatch"',
    '    run["artifacts"] += [artifact for artifact in figure_data["artifacts"] if artifact["path"] not in {a["path"] for a in run["artifacts"]}]',
    'run={key:value for key,value in run.items() if key not in ("sequence","cursor","document","completedEpochs","initialWeights","trainingComplete","bestLoss","staleEpochs")}',
    'print("DLWAY_RESEARCH_MANIFEST "+json.dumps(run,separators=(",",":")),flush=True)',
    'total=0',
    'for artifact in run["artifacts"]:',
    '    item=(root/artifact["path"]).resolve(); assert item.is_relative_to(root.resolve()), "Unsafe artifact path"; size=item.stat().st_size; total+=size',
    '    assert size <= ' + RESEARCH_LIMITS.artifactBytes + ' and total <= ' + RESEARCH_LIMITS.transferBytes + ', "Artifact transfer limit"',
    '    content=item.read_bytes(); assert hashlib.sha256(content).hexdigest()==artifact["hash"], "Artifact checksum mismatch"',
    '    print("DLWAY_RESEARCH_BINARY "+json.dumps({"path":artifact["path"],"hash":artifact["hash"],"content":base64.b64encode(content).decode()}),flush=True)',
  ].join('\n');
}

/** Explicit generated-code action. It sends only the frozen snapshot, never the editor workspace. */
export async function runNative(generation: GenerationManifest, spec: ResearchSpec, mode: 'smoke' | 'full', signal: AbortSignal, report: (message: string) => void, previous?: ResearchRun, reconcileOnly = false, recordRun?: (id: string) => Promise<void>): Promise<ResearchRun> {
  assertResearchOwner(spec.projectId);
  const remote = useRemoteRuntimeStore.getState();
  if (remote.status !== 'ready' || !remote.config) throw new Error('Connect a Python runtime using Remote Compute first.');
  if (generation.target === 'tfjs' || generation.status !== 'committed') throw new Error('Publish a native project first.');
  if (previous && (previous.generationId !== generation.id || previous.specHash !== spec.hash || previous.projectId !== spec.projectId || previous.sessionId !== spec.sessionId || previous.mode !== mode)) throw new Error('Continue the original frozen native snapshot.');
  const all = previous ? generation.files : currentProjectFiles(spec.projectId);
  const files = Object.fromEntries(Object.keys(generation.files).map(path => [path, all[path] ?? generation.files[path]]));
  const doc = previous ? { specHash: previous.specHash, experimentId: previous.experimentId, values: previous.config } : JSON.parse(files['configs/' + (mode === 'smoke' ? 'smoke' : 'effective') + '.json']);
  if (mode === 'full' && typeof doc.values.dataPath === 'string' && all[doc.values.dataPath]) { validateFilePaths({ [doc.values.dataPath]: '' }); files[doc.values.dataPath] = all[doc.values.dataPath]; }
  if (doc.specHash !== spec.hash) throw new Error('Config/spec mismatch. Regenerate this project.');
  const id = previous?.id ?? newId('run');
  const code = nativeSnapshotCode(files, spec.projectId, id, mode, !!previous, generation.target, reconcileOnly);
  const placeholder = previous ? { ...previous, status: 'running' as const, environment: { ...previous.environment, segmentState: 'executing' } } : runSchema.parse({ schemaVersion: 1, id, projectId: spec.projectId, sessionId: spec.sessionId, experimentId: doc.experimentId, generationId: generation.id, specHash: spec.hash, configHash: await fingerprint(doc.values), codeHash: await fingerprint(Object.fromEntries(Object.entries(files).filter(([path]) => /\.(py|mjs)$/.test(path)))), dataHash: '0'.repeat(64), config: doc.values, mode, runtime: generation.target === 'sklearn' ? 'native-sklearn' : 'native-pytorch', environment: { remoteRoot: '.dlway-research/' + spec.projectId + '/' + id }, status: 'running', history: [], metrics: [], classes: [], confusion: [], predictions: [], artifacts: [], checks: [], diagnostic: null, startedAt: Date.now(), finishedAt: null });
  await saveRun(placeholder);
  await recordRun?.(id);
  let pending = '', manifest: ResearchRun | null = null, failure = '', receivedBytes = 0;
  const binaries = new Map<string, { bytes: Uint8Array; hash: string }>();
  const reader = new RunEventReader(id, event => { if (event.type === 'epoch_metric') report(JSON.stringify(event.observation)); else report(event.type.replaceAll('_', ' ')); });
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => { void useRemoteRuntimeStore.getState().interrupt(); };
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      remote.execute(code, {
        onOutput: text => {
          try {
            pending += text; receivedBytes += new TextEncoder().encode(text).length;
            if (receivedBytes > RESEARCH_LIMITS.transferBytes * 1.4 || pending.length > RESEARCH_LIMITS.artifactBytes * 1.4) throw new Error('Runtime transfer exceeds its limit.');
            const lines = pending.split('\n'); pending = lines.pop() ?? '';
            for (const line of lines) {
              if (line.startsWith('DLWAY_RESEARCH_EVENT ')) reader.write(line + '\n');
              else if (line.startsWith('DLWAY_RESEARCH_MANIFEST ')) manifest = runSchema.parse(JSON.parse(line.slice(24)));
              else if (line.startsWith('DLWAY_RESEARCH_BINARY ')) {
                const value = JSON.parse(line.slice(22)); if (typeof value.path !== 'string' || typeof value.hash !== 'string' || typeof value.content !== 'string') throw new Error('Invalid artifact envelope.');
                const bytes = decode(value.content); if (bytes.byteLength > RESEARCH_LIMITS.artifactBytes || binaries.has(value.path)) throw new Error('Invalid duplicate/oversized artifact.');
                binaries.set(value.path, { bytes, hash: value.hash });
              }
            }
          } catch (error) { failure = error instanceof Error ? error.message : 'Invalid runtime output'; abort(); }
        },
        onError: text => { failure = text.slice(0, 1000); },
        onDone: () => { signal.removeEventListener('abort', abort); if (failure) reject(new Error(failure)); else resolve(); },
      }, 290000, { syncProject: false });
    });
    const accepted = manifest as ResearchRun | null;
    if (!accepted || accepted.id !== id || accepted.specHash !== spec.hash || accepted.projectId !== spec.projectId || accepted.generationId !== generation.id) throw new Error('Runtime ended without a matching run manifest; reconcile the remote run before retrying.');
    if (accepted.sessionId !== spec.sessionId || accepted.experimentId !== doc.experimentId || accepted.mode !== mode || accepted.configHash !== placeholder.configHash || accepted.configHash !== await fingerprint(accepted.config) || accepted.codeHash !== placeholder.codeHash || previous && previous.dataHash !== '0'.repeat(64) && accepted.dataHash !== previous.dataHash) throw new Error('Native run fingerprints differ from the frozen submitted experiment. Reconcile the original run before continuing.');
    assertResearchOwner(spec.projectId);
    for (const artifact of accepted.artifacts) {
      const content = binaries.get(artifact.path); if (!content || content.hash !== artifact.hash || content.bytes.byteLength !== artifact.size || await sha256(content.bytes) !== artifact.hash) throw new Error('Missing or corrupted native artifact: ' + artifact.path);
      artifact.blobHash = (await putBlob(spec.projectId, new Blob([new Uint8Array(content.bytes).buffer]))).hash; artifact.location = 'browser';
    }
    if (accepted.status === 'running') accepted.environment.segmentState = 'paused';
    await saveRun(accepted); return accepted;
  } catch (error) {
    assertResearchOwner(spec.projectId);
    await saveRun({ ...placeholder, status: 'execution_unknown', diagnostic: 'Remote status requires reconciliation: ' + (error instanceof Error ? error.message : 'Disconnected'), finishedAt: null }); throw error;
  }
}
