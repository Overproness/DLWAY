import { describe, it, expect } from 'vitest';
import { fixtureSpec } from './fixtures';
import { compileProject, safeProjectPath } from '@/lib/research/generation/compile';
import { inferShapes } from '@/lib/research/generation/shapeInference';
import { resolveConfig, applyParameter, validateConfig } from '@/lib/research/config/resolve';
import { mergeGeneratedFiles } from '@/lib/research/generation/regenerate';
import { canonicalJson } from '@/lib/research/hash';
import { readFile } from 'node:fs/promises';
import { TFJS_RUNTIME } from '@/lib/research/generation/templates/browser';
describe('Research compiler and configuration', () => {
  it.each(['mlp', 'cnn', 'residual', 'regression'] as const)('compiles the real %s graph for both targets', async family => {
    for (const target of ['pytorch', 'tfjs'] as const) { const spec = fixtureSpec(family, target), generation = await compileProject(spec, 'experiment', target); expect(generation.validation).toBe('static_passed'); expect(JSON.parse(generation.files['configs/smoke.json']).compiled.outputShape).toEqual([family === 'regression' ? 1 : 3]); expect(generation.files['research/spec.json']).toContain('Synthetic fixture'); expect(generation.files['src/model.py'] ?? generation.files['src/runtime.mjs']).not.toContain('TODO'); }
  });
  it('preserves residual topology and rejects shape-incompatible branches', () => {
    const graph = fixtureSpec('residual').experiments[0].architecture;
    expect(inferShapes(graph, 'pytorch').operations.find(o => o.operation.id === 'residual')?.shape).toEqual([4, 8, 8]);
    graph.operations.find(o => o.id === 'branch')!.params.filters = 3;
    expect(() => inferShapes(graph, 'pytorch')).toThrow();
  });
  it('makes numeric edits actual configuration with pinned provenance', async () => {
    const spec = fixtureSpec(), original = spec.experiments[0];
    const edited = applyParameter(original, 'learningRate', 0.007);
    expect(edited.parameters.learningRate.origin).toBe('user-override');
    expect(edited.parameters.learningRate.defaultRule?.value).toBe(0.001);
    spec.experiments[0] = edited;
    const generation = await compileProject(spec, 'experiment', 'pytorch');
    expect(JSON.parse(generation.files['configs/effective.json']).values.learningRate).toBe(0.007);
    expect(validateConfig(edited, 'pytorch', { ...resolveConfig(edited, 'pytorch').config, batchSize: 0 })).toHaveProperty('batchSize');
  });
  it('requires explicit keep/replace for edited generated files and preserves user files', () => {
    const result = mergeGeneratedFiles({ 'model.py': 'old' }, { 'model.py': 'edited', 'notes.md': 'mine' }, { 'model.py': 'new' });
    expect(result.conflicts.map(c => c.path)).toEqual(['model.py']); expect(result.files['notes.md']).toBe('mine');
    expect(mergeGeneratedFiles({ 'model.py': 'old' }, result.files, { 'model.py': 'new' }, { 'model.py': 'keep' }).files['model.py']).toBe('edited');
  });
  it('preserves a bound complete dataset through configuration regeneration without copying unrelated files', async () => {
    const spec=fixtureSpec('mlp','tfjs');
    spec.experiments[0]=applyParameter(spec.experiments[0],'dataPath','data/bound.json');
    const data='[{"f0":1,"label":0}]',receipt=JSON.stringify({dataPath:'data/bound.json',versionId:'immutable-version'});
    const old=await compileProject(spec,'experiment','tfjs',{'data/bound.json':data,'research/dataset-binding.json':receipt,'private-notes.txt':'Unrelated'});
    spec.experiments[0]=applyParameter(spec.experiments[0],'learningRate',0.002);
    const next=await compileProject(spec,'experiment','tfjs',old.files);
    expect(next.files['data/bound.json']).toBe(data);expect(next.files['research/dataset-binding.json']).toBe(receipt);
    expect(next.files).not.toHaveProperty('private-notes.txt');
    expect(mergeGeneratedFiles(old.baseline,old.files,next.files).deletions).not.toContain('data/bound.json');
    spec.experiments[0]=applyParameter(spec.experiments[0],'dataPath','train.mjs');
    await expect(compileProject(spec,'experiment','tfjs',{'train.mjs':data})).rejects.toThrow('collide');
  });
  it('rejects unknown math and unsafe portable paths', async () => {
    const spec = fixtureSpec(); spec.experiments[0].architecture.operations[0].kind = 'attention_custom';
    await expect(compileProject(spec, 'experiment', 'pytorch')).rejects.toThrow();
    for (const path of ['../escape.py', '/absolute.py', 'C:/thing.py', '.env', 'dir/CON.py', 'dir\\bad.py']) expect(safeProjectPath(path)).toBe(false);
  });
  it('uses locale-independent canonical identity and identical portable/browser runtime source', async () => {
    expect(canonicalJson({ z: 1, A: 2, a: 3 })).toBe('{"A":2,"a":3,"z":1}');
    expect((await readFile('lib/research/execution/browserRuntime.mjs', 'utf8')).replaceAll('\r\n', '\n')).toBe(TFJS_RUNTIME.replaceAll('\r\n', '\n'));
  });
});
