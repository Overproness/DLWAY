"use client";
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { FigureSpec, Experiment } from '@/lib/research/types';
export function FigureEditor({ figure, experiments, busy, onSave }: { figure: FigureSpec; experiments: Experiment[]; busy: boolean; onSave: (figure: FigureSpec) => void }) {
  const [draft, setDraft] = useState(figure);
  const select = (label: string, value: string, options: string[], set: (value: string) => void) => <label className="block">{label}<select aria-label={label + ' for ' + figure.id} className="block bg-studio-panel border rounded p-1 w-full" value={value} onChange={e => set(e.target.value)}>{options.map(option => <option key={option}>{option}</option>)}</select></label>;
  return <details className="w-full"><summary className="text-primary cursor-pointer">Correct figure intent</summary><div className="grid md:grid-cols-2 gap-3 mt-3">
    <label>Figure title<input aria-label={'Figure title for ' + figure.id} className="block w-full bg-studio-panel border rounded p-1" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} maxLength={300} /></label>
    {select('Figure kind', draft.kind, ['learning_curve', 'confusion_matrix', 'method_comparison', 'roc', 'pr', 'regression_scatter', 'residuals', 'ablation', 'architecture', 'unknown'], kind => setDraft({ ...draft, kind: kind as FigureSpec['kind'] }))}
    {select('Experiment', draft.experimentIds[0], experiments.map(exp => exp.id), id => setDraft({ ...draft, experimentIds: [id] }))}
    <label>Metric name<input aria-label={'Metric name for ' + figure.id} className="block w-full bg-studio-panel border rounded p-1" value={draft.metric.name} onChange={e => setDraft({ ...draft, metric: { ...draft.metric, name: e.target.value } })} maxLength={80} /></label>
    {select('Metric split', draft.metric.split, ['train', 'validation', 'test'], split => setDraft({ ...draft, metric: { ...draft.metric, split: split as FigureSpec['metric']['split'] } }))}
    {select('Metric unit', draft.metric.unit, ['fraction', 'percent', 'count', 'value'], unit => setDraft({ ...draft, metric: { ...draft.metric, unit: unit as FigureSpec['metric']['unit'] } }))}
    {select('Metric averaging', draft.metric.averaging, ['none', 'macro', 'micro', 'weighted'], averaging => setDraft({ ...draft, metric: { ...draft.metric, averaging: averaging as FigureSpec['metric']['averaging'] } }))}
    {select('Confusion normalization', draft.normalization, ['none', 'row', 'column', 'all'], normalization => setDraft({ ...draft, normalization: normalization as FigureSpec['normalization'] }))}
    {(draft.kind === 'roc' || draft.kind === 'pr') && <label>Positive class<input aria-label={'Positive class for ' + figure.id} className="block w-full bg-studio-panel border rounded p-1" value={draft.positiveClass ?? ''} onChange={e => setDraft({ ...draft, positiveClass: e.target.value || null })} /></label>}
    <Button size="sm" disabled={busy || !draft.title || !draft.metric.name} onClick={() => onSave({ ...draft, supported: !['ablation', 'architecture', 'unknown'].includes(draft.kind), diagnostic: ['ablation', 'architecture', 'unknown'].includes(draft.kind) ? 'This figure family has no verified measurement mapping.' : null })}>Save figure revision</Button>
  </div><p className="mt-2 text-muted-foreground">This creates an immutable specification revision. Reconcile completed figures to apply compatible intent changes; chart styling remains editable in Dashboard.</p></details>;
}
