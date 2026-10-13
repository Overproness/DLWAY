import { describe, it, expect } from 'vitest';
import { fixtureSpec } from './fixtures';
import { compileProject } from '@/lib/research/generation/compile';
import { runSchema } from '@/lib/research/schemas';
import { trainEvaluate } from '@/lib/research/execution/browserRuntime.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, dirname } from 'node:path';
import { fingerprint } from '@/lib/research/hash';
import { PYTHON_CANONICAL } from '@/lib/research/generation/templates/canonical';
const execute = promisify(execFile);
async function materialize(root: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) { const file = resolve(root, path); await mkdir(dirname(file), { recursive: true }); await writeFile(file, content); }
}
describe('Generated projects execute real training', () => {
  it.each(['mlp', 'regression', 'cnn', 'residual'] as const)('trains, evaluates and reloads %s in TFJS CPU', async family => {
    const tf = await import('@tensorflow/tfjs'); await tf.setBackend('cpu'); await tf.ready();
    const generation = await compileProject(fixtureSpec(family, 'tfjs'), 'experiment', 'tfjs');
    const result = await trainEvaluate(tf, JSON.parse(generation.files['configs/smoke.json']));
    expect(result.history).toHaveLength(4); expect(result.checks.every(c => c.passed)).toBe(true);
    expect(result.predictions.length).toBeGreaterThan(0); expect(result.checkpoint.weightData.byteLength).toBeGreaterThan(0);
    expect(result.metrics.every(m => Number.isFinite(m.value))).toBe(true);
    if (family !== 'regression') expect(result.confusion.flat().reduce((a,b) => a+b, 0)).toBe(result.predictions.length);
  }, 60000);
  it.skipIf(!process.env.RESEARCH_PYTHON).each(['mlp', 'regression', 'cnn', 'residual', 'classical'] as const)('trains/evaluates/plots native %s in separate processes', async family => {
    const root = resolve('.research-validation', family + '-' + Date.now());
    const generation = await compileProject(fixtureSpec(family, family === 'classical' ? 'sklearn' : 'pytorch'), 'experiment', family === 'classical' ? 'sklearn' : 'pytorch');
    for (const [path, content] of Object.entries(generation.files)) { const file = resolve(root, path); await mkdir(dirname(file), { recursive: true }); await writeFile(file, content); }
    await execute(process.env.RESEARCH_PYTHON!, ['train.py', '--config', 'configs/smoke.json', '--run-id', 'smoke'], { cwd: root, timeout: 60000 });
    await execute(process.env.RESEARCH_PYTHON!, ['evaluate.py', '--run-id', 'smoke', '--split', 'test'], { cwd: root, timeout: 60000 });
    const run = runSchema.parse(JSON.parse(await readFile(resolve(root, 'runs/smoke/run.json'), 'utf8')));
    expect(run.status).toBe('completed'); expect(run.checks.every(c => c.passed)).toBe(true); expect(run.predictions.length).toBeGreaterThan(0);
    await execute(process.env.RESEARCH_PYTHON!, ['plot_results.py', '--run-id', 'smoke'], { cwd: root, timeout: 60000 });
    const status = JSON.parse(await readFile(resolve(root, 'runs/smoke/figures/status.json'), 'utf8'));
    expect(JSON.stringify(status)).toContain('ready');
  }, 180000);
  it.each(['mlp','regression','cnn','residual'] as const)('exports an importable CLI run and source-backed SVG for %s', async family => {
    const root=resolve('.research-validation','cli-'+family+'-'+Date.now()), generation=await compileProject(fixtureSpec(family,'tfjs'),'experiment','tfjs');
    await materialize(root,generation.files);
    await execute(process.execPath,['train.mjs','--config','configs/smoke.json','--run-id','cli'],{cwd:root,timeout:60000});
    const run=runSchema.parse(JSON.parse(await readFile(resolve(root,'runs/cli/run.json'),'utf8')));
    expect(run.status).toBe('completed');expect(run.configHash).toBe(await fingerprint(run.config));expect(run.artifacts.some(artifact=>artifact.kind==='checkpoint')).toBe(true);
    const manifest=JSON.parse(await readFile(resolve(root,'runs/cli/figures/artifacts.json'),'utf8'));
    expect(manifest.artifacts.some((artifact:{kind:string})=>artifact.kind==='figure_svg')).toBe(true);
    const source=manifest.artifacts.find((artifact:{kind:string})=>artifact.kind==='figure_json');
    const figure=JSON.parse(await readFile(resolve(root,source.path),'utf8'));
    expect(figure.runId).toBe(run.id);expect(figure.data.status).toBe('ready');
  },90000);
  it.skipIf(!process.env.RESEARCH_PYTHON)('preserves optimizer/RNG resume state and consumes externally edited hidden width',async()=>{
    const root=resolve('.research-validation','resume-'+Date.now()), generation=await compileProject(fixtureSpec(),'experiment','pytorch');
    const doc=JSON.parse(generation.files['configs/smoke.json']);doc.values.epochs=3;doc.values['model.hidden.units']=6;doc.values.learningRate=0.007;
    generation.files['configs/smoke.json']=JSON.stringify(doc);await materialize(root,generation.files);
    await execute(process.env.RESEARCH_PYTHON!,['train.py','--config','configs/smoke.json','--run-id','segmented','--segment-epochs','1'],{cwd:root,timeout:60000});
    await expect(execute(process.env.RESEARCH_PYTHON!,['evaluate.py','--run-id','segmented'],{cwd:root,timeout:60000})).rejects.toThrow();
    await execute(process.env.RESEARCH_PYTHON!,['train.py','--config','configs/smoke.json','--run-id','segmented','--resume'],{cwd:root,timeout:60000});
    await execute(process.env.RESEARCH_PYTHON!,['evaluate.py','--run-id','segmented'],{cwd:root,timeout:60000});
    await execute(process.env.RESEARCH_PYTHON!,['train.py','--config','configs/smoke.json','--run-id','continuous'],{cwd:root,timeout:60000});
    await execute(process.env.RESEARCH_PYTHON!,['evaluate.py','--run-id','continuous'],{cwd:root,timeout:60000});
    const segmented=runSchema.parse(JSON.parse(await readFile(resolve(root,'runs/segmented/run.json'),'utf8'))),continuous=runSchema.parse(JSON.parse(await readFile(resolve(root,'runs/continuous/run.json'),'utf8')));
    expect(segmented.history).toEqual(continuous.history);expect(segmented.predictions).toEqual(continuous.predictions);
    expect(segmented.configHash).toBe(await fingerprint(doc.values));expect(segmented.config['model.hidden.units']).toBe(6);
  },180000);
  it.skipIf(!process.env.RESEARCH_PYTHON)('uses the same canonical cross-language configuration hash',async()=>{
    const values={epsilon:1e-8,small:1e-6,large:1e21,integer:1.0,zero:-0,ordinary:0.007,unicode:'é 🧪',list:[true,null,'x',0.999]};
    const script='import json,math,hashlib\n'+PYTHON_CANONICAL+'\nvalue=json.loads('+JSON.stringify(JSON.stringify(values))+')\nprint(hashlib.sha256(canonical(value).encode()).hexdigest())';
    const result=await execute(process.env.RESEARCH_PYTHON!,['-c',script]);expect(result.stdout.trim()).toBe(await fingerprint(values));
  });
});
