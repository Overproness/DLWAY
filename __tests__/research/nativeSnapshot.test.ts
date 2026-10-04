import { it, expect } from 'vitest';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixtureSpec } from './fixtures';
import { compileProject } from '@/lib/research/generation/compile';
import { nativeSnapshotCode } from '@/lib/research/execution/native';
import { RunEventReader } from '@/lib/research/execution/events';
import { runSchema } from '@/lib/research/schemas';
import { sha256, fingerprint } from '@/lib/research/hash';
import { applyParameter } from '@/lib/research/config/resolve';
const execute = promisify(execFile);
it.skipIf(!process.env.RESEARCH_PYTHON)('executes the exact native transfer protocol and verifies its returned manifest and binaries', async () => {
  const spec = fixtureSpec(), generation = await compileProject(spec, 'experiment', 'pytorch');
  const root = resolve('.research-validation', 'transfer-' + Date.now()); await mkdir(root, { recursive: true });
  let code = nativeSnapshotCode(generation.files, 'project', 'transfer', 'smoke', false);
  code = code.replace('root=Path.home()/".dlway-research"/"project"/"transfer"', 'root=Path(' + JSON.stringify(resolve(root, 'snapshot').replaceAll('\\', '/')) + ')');
  const path = resolve(root, 'transfer.py'); await writeFile(path, code);
  const result = await execute(process.env.RESEARCH_PYTHON!, [path], { timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
  const lines = result.stdout.split('\n'), manifest = runSchema.parse(JSON.parse(lines.find(line => line.startsWith('DLWAY_RESEARCH_MANIFEST '))!.slice(24)));
  expect(manifest.status).toBe('completed'); expect(manifest.specHash).toBe(spec.hash);
  expect(manifest.configHash).toBe(await fingerprint(JSON.parse(generation.files['configs/smoke.json']).values));
  expect(manifest.codeHash).toBe(await fingerprint(Object.fromEntries(Object.entries(generation.files).filter(([path]) => /\.(py|mjs)$/.test(path)))));
  const events: string[] = []; new RunEventReader('transfer', event => events.push(event.type)).write(result.stdout); expect(events).toContain('epoch_metric');
  const binaries = lines.filter(line => line.startsWith('DLWAY_RESEARCH_BINARY ')).map(line => JSON.parse(line.slice(22)));
  expect(binaries).toHaveLength(manifest.artifacts.length);
  for (const binary of binaries) { const bytes = new Uint8Array(Buffer.from(binary.content, 'base64')); expect(await sha256(bytes)).toBe(binary.hash); expect(bytes.length).toBe(manifest.artifacts.find(artifact => artifact.path === binary.path)?.size); }
}, 120000);

it.skipIf(!process.env.RESEARCH_PYTHON)('resumes and reconciles the original remote snapshot after the editor has changed', async () => {
  const spec = fixtureSpec();
  let experiment = spec.experiments[0];
  for (const [path,value] of Object.entries({epochs:5,features:['f0','f1','f2','f3'],classOrder:['0','1','2'],dataPath:'data/acceptance.csv'})) experiment=applyParameter(experiment,path,value);
  spec.experiments=[experiment];
  const generation=await compileProject(spec,'experiment','pytorch');
  generation.files['data/acceptance.csv']=await readFile('public/samples/research/acceptance-data.csv','utf8');
  const root=resolve('.research-validation','resume-transfer-'+Date.now());await mkdir(root,{recursive:true});
  async function segment(files:Record<string,string>,resume:boolean,reconcile=false) {
    const code=nativeSnapshotCode(files,'project','resume','full',resume,'pytorch',reconcile).replace('root=Path.home()/".dlway-research"/"project"/"resume"','root=Path('+JSON.stringify(resolve(root,'snapshot').replaceAll('\\','/'))+')');
    const path=resolve(root,'transfer.py');await writeFile(path,code);
    const result=await execute(process.env.RESEARCH_PYTHON!,[path],{timeout:90000,maxBuffer:8*1024*1024});
    return runSchema.parse(JSON.parse(result.stdout.split('\n').find(line=>line.startsWith('DLWAY_RESEARCH_MANIFEST '))!.slice(24)));
  }
  const first=await segment(generation.files,false);expect(first.status).toBe('running');
  const changed={'train.py':'raise RuntimeError("Later editor code must never execute")'};
  const inspected=await segment(changed,true,true);expect(inspected.history).toEqual(first.history);
  const second=await segment(changed,true);expect(second.history.filter(row=>row.split==='train')).toHaveLength(4);
  const last=await segment(changed,true);expect(last.status).toBe('completed');expect(last.predictions).toHaveLength(24);
  expect(last.configHash).toBe(first.configHash);expect(last.codeHash).toBe(first.codeHash);expect(last.dataHash).toBe(first.dataHash);
}, 180000);
