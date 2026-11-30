// The Research native runtime with the out-of-memory guard, on a CPU, with errors injected (DLWAY_OOM_INJECT): the executor's transfer protocol is run as it runs on a kernel.
// A run that is split recovers and ends with the parameters an uninterrupted run ends with; a run whose CUDA context is "lost" is restarted from its checkpoint (exit code 3)
// by the executor and finishes; the manifest says what happened. Skipped without RESEARCH_PYTHON.

import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { nativeSnapshotCode } from '@/lib/research/execution/native';
import { RunEventReader } from '@/lib/research/execution/events';
import { compileProject } from '@/lib/research/generation/compile';
import { runSchema } from '@/lib/research/schemas';
import { OOM_GUARD_PY } from '@/lib/training/oom/guardPy';
import { fixtureSpec } from './fixtures';

const execute = promisify(execFile);
const python = process.env.RESEARCH_PYTHON;

async function transfer(name: string, files: Record<string, string>, env: Record<string, string> = {}) {
  const root = resolve('.research-validation', `oom-${name}-${Date.now()}`);
  await mkdir(root, { recursive: true });
  const snapshot = resolve(root, 'snapshot').replaceAll('\\', '/');
  const code = nativeSnapshotCode(files, 'project', 'oom', 'smoke', false).replace('root=Path.home()/".dlway-research"/"project"/"oom"', 'root=Path(' + JSON.stringify(snapshot) + ')');
  const script = resolve(root, 'transfer.py');
  await writeFile(script, code);
  const result = await execute(python!, [script], { timeout: 170000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env } });
  const manifest = runSchema.parse(JSON.parse(result.stdout.split('\n').find((line) => line.startsWith('DLWAY_RESEARCH_MANIFEST '))!.slice(24)));
  const events: { type: string; [key: string]: unknown }[] = [];
  new RunEventReader('oom', (event) => events.push(event as never)).write(result.stdout);
  return { manifest, events, snapshot, stdout: result.stdout };
}

/** Largest difference between the parameters two runs left in their checkpoints. */
async function parameterGap(a: string, b: string): Promise<number> {
  const script = resolve('.research-validation', `gap-${Date.now()}-${Math.random().toString(36).slice(2)}.py`);
  await writeFile(script, `import sys, json, torch\nx = torch.load(sys.argv[1] + "/runs/oom/checkpoint.pt", map_location="cpu", weights_only=True)["model"]\ny = torch.load(sys.argv[2] + "/runs/oom/checkpoint.pt", map_location="cpu", weights_only=True)["model"]\nprint(json.dumps(max(float((x[k] - y[k]).abs().max()) for k in x)))\n`);
  const out = await execute(python!, [script, a, b], { timeout: 60000 });
  return JSON.parse(out.stdout.trim().split('\n').pop()!);
}

describe.skipIf(!python)('the Research native runtime, out of GPU memory', () => {
  it('is generated with the guard beside the runtime, the parameter in the configuration, and the model able to checkpoint its layers', async () => {
    const generation = await compileProject(fixtureSpec(), 'experiment', 'pytorch');
    expect(generation.files['src/dlway_oom.py']).toBe(OOM_GUARD_PY);
    expect(generation.files['src/runtime.py']).toContain('from . import dlway_oom');
    expect(generation.files['src/model.py']).toContain('dlway_checkpointing = False');
    expect(generation.files['src/model.py']).toContain('checkpoint(layer, x, use_reentrant=False, preserve_rng_state=True)');
    const config = JSON.parse(generation.files['configs/effective.json']);
    expect(config.values.oomRecovery).toBe('same-numbers');
    expect(JSON.parse(generation.files['configs/schema.json']).properties.oomRecovery.enum).toEqual(['same-numbers', 'allow-precision-change', 'off']);
    // The browser and scikit-learn projects have no such parameter.
    for (const target of ['tfjs'] as const) expect(JSON.parse((await compileProject(fixtureSpec('mlp', target), 'experiment', target)).files['configs/effective.json']).values.oomRecovery).toBeUndefined();
  }, 60000);

  it('is a run like any other when nothing goes wrong: no recoveries, no final split, no check of its own', async () => {
    const generation = await compileProject(fixtureSpec(), 'experiment', 'pytorch');
    const run = await transfer('plain', generation.files);
    expect(run.manifest.status).toBe('completed');
    expect(run.manifest.recoveries).toBeUndefined();
    expect(run.manifest.finalTraining).toBeUndefined();
    expect(run.manifest.checks.map((check) => check.name)).not.toContain('oom_recovery');
    expect(run.events.map((event) => event.type)).not.toContain('oom');
  }, 180000);

  it('recovers from an error in the backward pass by splitting the batch, ends with the same parameters, and says what it did', async () => {
    const generation = await compileProject(fixtureSpec(), 'experiment', 'pytorch');
    const plain = await transfer('split-plain', generation.files);
    const hurt = await transfer('split-hurt', generation.files, { DLWAY_OOM_INJECT: 'step=2,micro>2,phase=backward' });
    expect(hurt.manifest.status).toBe('completed');
    expect(hurt.manifest.finalTraining).toEqual({ microBatch: 2, accumulation: 4, checkpointing: false, precision: 'fp32' });
    const kinds = (hurt.manifest.recoveries ?? []).map((entry) => (entry.kind === 'oom' ? 'oom' : entry.action));
    expect(kinds).toEqual(['oom', 'split', 'oom', 'split']);
    expect(hurt.manifest.checks).toContainEqual(expect.objectContaining({ name: 'oom_recovery', passed: true, detail: expect.stringContaining('the same updates') }));
    expect(hurt.events.map((event) => event.type)).toEqual(expect.arrayContaining(['oom', 'recovery']));
    // The same effective batch, so the same updates: parameters and metrics agree.
    expect(await parameterGap(plain.snapshot, hurt.snapshot)).toBeLessThan(1e-5);
    expect(hurt.manifest.metrics.map((m) => m.value)).toEqual(plain.manifest.metrics.map((m) => m.value));
    expect(hurt.manifest.history.map((row) => row.value).every((value, index) => Math.abs(value - plain.manifest.history[index].value) < 1e-5)).toBe(true);
  }, 360000);

  it('restarts a run whose CUDA context is lost from its last checkpoint (exit code 3), as the executor does, and finishes', async () => {
    const generation = await compileProject(fixtureSpec(), 'experiment', 'pytorch');
    // The second step of the second epoch: there is a checkpoint to come back to. "fresh" injects only before the restart.
    const run = await transfer('restart', generation.files, { DLWAY_OOM_INJECT: 'fatal,fresh,step=10,phase=forward,times=1' });
    expect(run.manifest.status).toBe('completed');
    const actions = (run.manifest.recoveries ?? []).filter((entry) => entry.kind === 'recovery').map((entry) => entry.action);
    expect(actions).toEqual(['restart']);
    expect(run.manifest.history.filter((row) => row.split === 'train').map((row) => row.epoch)).toEqual([1, 2]);
  }, 360000);

  it('does not restart a run that has no checkpoint to come back to: it ends, with the diagnosis, instead of starting over for ever', async () => {
    const generation = await compileProject(fixtureSpec(), 'experiment', 'pytorch');
    // The third step of the first epoch: nothing has been saved yet.
    await expect(transfer('no-checkpoint', generation.files, { DLWAY_OOM_INJECT: 'fatal,step=3,phase=forward' })).rejects.toThrow();
  }, 360000);
});
