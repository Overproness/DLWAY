import { it, expect } from 'vitest';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fixtureSpec } from './fixtures';
import { compileProject } from '@/lib/research/generation/compile';
import { applyParameter } from '@/lib/research/config/resolve';
import { runSchema } from '@/lib/research/schemas';
const execute = promisify(execFile);
it.each(['tfjs', 'pytorch'] as const)('runs a complete bound acceptance dataset in %s without smoke substitution', async target => {
  if (target === 'pytorch' && !process.env.RESEARCH_PYTHON) return;
  const spec = fixtureSpec('mlp', target); let experiment = spec.experiments[0];
  for (const [path, value] of Object.entries({ features: ['f0', 'f1', 'f2', 'f3'], classOrder: ['0', '1', '2'], label: 'label', dataPath: target === 'tfjs' ? 'data/acceptance.json' : 'data/acceptance.csv', epochs: 5, batchSize: 16, learningRate: 0.002 })) experiment = applyParameter(experiment, path, value);
  spec.experiments = [experiment];
  const generation = await compileProject(spec, experiment.id, target), root = resolve('.research-validation', 'full-' + target + '-' + Date.now());
  generation.files[target === 'tfjs' ? 'data/acceptance.json' : 'data/acceptance.csv'] = await readFile('public/samples/research/acceptance-data.' + (target === 'tfjs' ? 'json' : 'csv'), 'utf8');
  for (const [path, content] of Object.entries(generation.files)) { const file = resolve(root, path); await mkdir(dirname(file), { recursive: true }); await writeFile(file, content); }
  if (target === 'tfjs') await execute(process.execPath, ['train.mjs', '--config', 'configs/effective.json', '--run-id', 'full'], { cwd: root, timeout: 60000 });
  else {
    await execute(process.env.RESEARCH_PYTHON!, ['train.py', '--config', 'configs/effective.json', '--run-id', 'full'], { cwd: root, timeout: 60000 });
    await execute(process.env.RESEARCH_PYTHON!, ['evaluate.py', '--run-id', 'full', '--split', 'test'], { cwd: root, timeout: 60000 });
  }
  const run = runSchema.parse(JSON.parse(await readFile(resolve(root, 'runs/full/run.json'), 'utf8')));
  expect(run.mode).toBe('full'); expect(run.classes).toEqual(['0', '1', '2']); expect(run.predictions).toHaveLength(24);
  expect(run.config.learningRate).toBe(0.002); expect(run.config.batchSize).toBe(16); expect(run.history.filter(row => row.split === 'train')).toHaveLength(5);
  await execute(target === 'tfjs' ? process.execPath : process.env.RESEARCH_PYTHON!, [target === 'tfjs' ? 'self_test.mjs' : 'self_test.py'], { cwd: root, timeout: 90000 });
}, 180000);
