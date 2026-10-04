import { it, expect } from 'vitest';
import { canonicalReportedValue } from '@/lib/research/config/reported';
import { resetParameter } from '@/lib/research/config/resolve';
import { reconcile } from '@/lib/research/reconciliation/merge';
import { compileProject } from '@/lib/research/generation/compile';
import { fixtureSpec } from './fixtures';
import type { ExtractionRecord, PaperDocument, ResearchSession } from '@/lib/research/types';
it('canonicalizes equivalent reported values without supplying missing scientific choices', () => {
  expect(canonicalReportedValue('optimizer','Adam')).toBe('adam');
  expect(canonicalReportedValue('normalization','standardization')).toBe('standard');
  expect(canonicalReportedValue('classOrder',[0,1,2])).toEqual(['0','1','2']);
  expect(canonicalReportedValue('features',4)).toBe(4);
  expect(canonicalReportedValue('normalization','normalize somehow')).toBe('normalize somehow');
  expect(canonicalReportedValue('initialization','Xavier')).toBe('Xavier');
});

function extraction(family: 'mlp' | 'classical' = 'mlp') {
  const spec = fixtureSpec(family, family === 'classical' ? 'sklearn' : 'pytorch');
  const experiment = spec.experiments[0];
  const session = { id: 'session', projectId: 'project', title: 'Reported values', mode: 'reproduce', assignments: [{ documentId: 'paper', role: 'primary', included: true, parentId: null }] } as ResearchSession;
  const documents = [{ id: 'paper', hash: '1'.repeat(64), title: 'paper', arxivId: null }] as PaperDocument[];
  const record: ExtractionRecord = { id: 'record', projectId: 'project', sessionId: 'session', documentId: 'paper', stage: 'architecture', fingerprint: '0'.repeat(64), provider: 'test', model: 'test', createdAt: 1, data: {
    title: '', authors: [], diagnostics: [], facts: [], figures: spec.figures,
    experiments: [{ ...experiment, ...experiment.architecture, operations: experiment.architecture.operations.map(op => ({ ...op, params: Object.entries(op.params).map(([name, value]) => ({ name, valueJson: JSON.stringify(value) })) })), datasetName: '', datasetVersion: '', protocol: '', preprocessing: '' }],
  } };
  return { session, documents, record };
}

it('preserves original reported candidates and resets to a valid typed baseline', () => {
  const { session, documents, record } = extraction();
  record.data.facts = ['Adam', 'adam'].map(value => ({ experimentId: 'experiment', path: 'optimizer', valueJson: JSON.stringify(value), unit: '', evidence: [] }));
  const spec = reconcile(session, documents, [record], 'pytorch');
  const value = spec.experiments[0].parameters.optimizer;
  expect(spec.conflicts).toEqual([]);
  expect(value.effectiveValue).toBe('adam');
  expect(value.reportedCandidates.map(candidate => candidate.value)).toEqual(['Adam', 'adam']);
  expect(value.derivation?.formula).toContain('original candidates retained');
  const reset = resetParameter({ ...value, effectiveValue: 'sgd', origin: 'user-override' });
  expect(reset.effectiveValue).toBe('adam'); expect(reset.status).toBe('accepted');
  const disagreeing = resetParameter({ ...value, reportedCandidates: [...value.reportedCandidates, { ...value.reportedCandidates[0], id: 'other', value: 'SGD' }] });
  expect(disagreeing.status).toBe('conflict');
});

it('reconciles a classical experiment using its supported registry before a target is selected', async () => {
  const { session, documents, record } = extraction('classical');
  const spec = reconcile(session, documents, [record], 'pytorch');
  expect(spec.experiments[0].parameters).toHaveProperty('model.estimator.C');
  expect((await compileProject(spec, 'experiment', 'sklearn')).validation).toBe('static_passed');
});

it('binds an equivalent mean-loss curve name to measured loss without changing its scientific metadata', () => {
  const { session, documents, record } = extraction();
  const original = { ...record.data.figures[0], metric: { ...record.data.figures[0].metric, name: 'mean loss' } };
  record.data.figures = [original];
  const figure = reconcile(session, documents, [record], 'pytorch').figures[0];
  expect(figure.metric.name).toBe('loss');
  expect(figure.metric.definition).toBe(original.metric.definition);
  expect(figure.caption).toBe(original.caption); expect(figure.evidence).toEqual(original.evidence);
});
