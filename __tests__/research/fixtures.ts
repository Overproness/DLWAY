import type { ResearchSpec, GenerationTarget } from '@/lib/research/types';
import { resolveConfig } from '@/lib/research/config/resolve';
export function fixtureSpec(family: 'mlp' | 'regression' | 'cnn' | 'residual' | 'classical' = 'mlp', target: GenerationTarget = 'pytorch'): ResearchSpec {
  const image = family === 'cnn' || family === 'residual';
  const operations: ResearchSpec['experiments'][number]['architecture']['operations'] = family === 'classical' ? [{ id: 'estimator', kind: 'logistic_regression', inputs: ['input'], params: { classes: 3 }, evidence: [] }] : image ? [
    { id: 'stem', kind: 'conv2d', inputs: ['input'], params: { filters: 4, kernelSize: 3, padding: 'same' }, evidence: [] },
    { id: 'activation', kind: 'relu', inputs: ['stem'], params: {}, evidence: [] },
    ...(family === 'residual' ? [
      { id: 'branch', kind: 'conv2d', inputs: ['activation'], params: { filters: 4, kernelSize: 3, padding: 'same' }, evidence: [] },
      { id: 'residual', kind: 'add', inputs: ['activation', 'branch'], params: {}, evidence: [] },
    ] : []),
    { id: 'pool', kind: 'maxpool2d', inputs: [family === 'residual' ? 'residual' : 'activation'], params: { kernelSize: 2, stride: 2 }, evidence: [] },
    { id: 'flatten', kind: 'flatten', inputs: ['pool'], params: {}, evidence: [] },
    { id: 'head', kind: 'dense', inputs: ['flatten'], params: { units: 3 }, evidence: [] },
  ] : [
    { id: 'hidden', kind: 'dense', inputs: ['input'], params: { units: 8 }, evidence: [] },
    { id: 'activation', kind: 'relu', inputs: ['hidden'], params: {}, evidence: [] },
    { id: 'head', kind: 'dense', inputs: ['activation'], params: { units: family === 'regression' ? 1 : 3 }, evidence: [] },
  ];
  const experiment: ResearchSpec['experiments'][number] = { id: 'experiment', title: 'Synthetic fixture ' + family, sourceDocumentId: 'paper', task: family === 'classical' ? 'classical_classification' : family === 'regression' ? 'tabular_regression' : image ? 'image_classification' : 'tabular_classification', architecture: { inputShape: image ? target === 'tfjs' ? [8, 8, 1] : [1, 8, 8] : [4], layout: image ? target === 'tfjs' ? 'NHWC' : 'NCHW' : 'NC', operations, outputId: family === 'classical' ? 'estimator' : 'head', output: family === 'regression' ? 'values' : family === 'classical' ? 'probabilities' : 'logits' }, parameters: {}, dataset: { name: 'Synthetic fixture only', version: '1', protocol: 'Deterministic held-out split', preprocessing: 'Fit standardization on training only' }, metrics: [] };
  experiment.parameters = resolveConfig(experiment, target).provenance;
  return { schemaVersion: 1, id: 'spec', projectId: 'project', sessionId: 'session', revision: 1, hash: '0'.repeat(64), title: experiment.title, sources: [{ documentId: 'paper', hash: '1'.repeat(64), title: 'Original synthetic test fixture (CC0)', role: 'primary', arxivId: null }], experiments: [experiment], figures: [
    { id: 'curve', label: 'Figure 1', panel: '', title: 'Training loss', caption: 'Measured epoch losses', evidence: [], kind: 'learning_curve', experimentIds: ['experiment'], metric: { name: 'loss', definition: 'Mean training/evaluation loss', unit: 'value', split: 'train', averaging: 'none', direction: 'lower' }, xLabel: 'Epoch', yLabel: 'Loss', normalization: 'none', supported: true, included: true, diagnostic: null, reported: [] },
    { id: 'outcome', label: 'Figure 2', panel: '', title: family === 'regression' ? 'Predictions' : 'Confusion counts', caption: 'Full held-out split', evidence: [], kind: family === 'regression' ? 'regression_scatter' : 'confusion_matrix', experimentIds: ['experiment'], metric: { name: family === 'regression' ? 'mse' : 'accuracy', definition: 'Full held-out split', unit: family === 'regression' ? 'value' : 'fraction', split: 'test', averaging: 'none', direction: family === 'regression' ? 'lower' : 'higher' }, xLabel: family === 'regression' ? 'Actual' : 'Predicted class', yLabel: family === 'regression' ? 'Predicted' : 'Actual class', normalization: 'none', supported: true, included: true, diagnostic: null, reported: [] },
  ], conflicts: [], assumptions: ['This is an original synthetic test fixture, not a published paper.'], createdAt: 1 };
}
