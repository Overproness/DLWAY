"use client";
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { activeDefinition, applyParameter, resolveConfig, resetParameter, validateConfig, configuredArchitecture } from '@/lib/research/config/resolve';
import { inferShapes } from '@/lib/research/generation/shapeInference';
import type { EvidenceRef, Experiment, GenerationTarget, Scalar } from '@/lib/research/types';

type ParameterControlsProps = { experiment: Experiment; target: GenerationTarget; busy: boolean; onApply: (experiment: Experiment) => Promise<void>; onEvidence: (evidence: EvidenceRef[]) => void };
export function ParameterControls(props: ParameterControlsProps) {
  try { resolveConfig(props.experiment, props.target); }
  catch (error) { return <p role="alert" className="text-sm text-destructive">{error instanceof Error ? error.message : 'Configuration is unavailable for this target.'} Choose a compatible target in Generate &amp; run.</p>; }
  return <ResolvedParameterControls {...props} />;
}
function ResolvedParameterControls({ experiment, target, busy, onApply, onEvidence }: ParameterControlsProps) {
  const initial = useMemo(() => ({ ...experiment, parameters: resolveConfig(experiment, target).provenance }), [experiment, target]);
  const [draft, setDraft] = useState(initial);
  const [text, setText] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState<Record<string, string>>({});
  const { config, provenance, definitions } = resolveConfig(draft, target);
  const errors = { ...validateConfig(draft, target, config), ...invalid };
  const changed = definitions.filter(def => JSON.stringify(initial.parameters[def.id].effectiveValue) !== JSON.stringify(provenance[def.id].effectiveValue));
  let shapes = '';
  try { shapes = inferShapes(configuredArchitecture(draft, config), target).operations.map(op => op.operation.id + ': [' + op.shape.join(', ') + ']').join(' → '); }
  catch (error) { shapes = error instanceof Error ? error.message : 'Invalid graph'; errors.architecture = shapes; }
  const edit = (id: string, value: Scalar) => { setDraft(valueDraft => applyParameter(valueDraft, id, value)); setInvalid(previous => { const next = { ...previous }; delete next[id]; return next; }); };
  return <section className="space-y-5">
    <div className="rounded-lg border border-studio-border bg-studio-panel p-4">
      <h2 className="font-semibold text-sm">Project configuration</h2>
      <p className="text-xs text-muted-foreground mt-1">Every active setting has a runtime binding and provenance. Paper values, defaults and overrides remain distinguishable. Full data must be bound explicitly.</p>
      <p className="font-mono text-xs mt-3 break-words" aria-live="polite">{shapes}</p>
    </div>
    {['Model', 'Data', 'Optimization', 'Training', 'Evaluation', 'Runtime'].map(group => <fieldset key={group} className="border border-studio-border rounded-lg p-4">
      <legend className="px-2 text-sm font-semibold">{group}</legend>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{definitions.filter(def => def.group === group && activeDefinition(def, config)).map(def => {
        const value = provenance[def.id]; const label = 'research-parameter-' + def.id;
        const numeric = def.type === 'integer' || def.type === 'number';
        const bounds = def.range; const sliderValue = Number(value.effectiveValue);
        return <div key={def.id} className="space-y-1.5 min-w-0">
          <label htmlFor={label} className="text-xs font-medium">{def.label}</label>
          <span className="ml-2 text-[10px] rounded bg-primary/10 px-1.5 py-0.5">{value.origin}</span>
          {def.type === 'boolean' ? <input id={label} type="checkbox" checked={value.effectiveValue === true} onChange={event => edit(def.id, event.target.checked)} className="block accent-primary" /> :
            def.type === 'enum' ? <select id={label} value={String(value.effectiveValue ?? '')} onChange={event => edit(def.id, event.target.value)} className="w-full h-9 rounded border border-studio-border bg-studio-bg text-xs px-2">{def.options?.map(option => <option key={option}>{option}</option>)}</select> :
            <Input id={label} type={numeric ? 'number' : 'text'} step={def.type === 'integer' ? 1 : 'any'} min={def.min} max={def.max} value={text[def.id] ?? (def.type === 'list' ? JSON.stringify(value.effectiveValue) : String(value.effectiveValue ?? ''))} aria-invalid={!!errors[def.id]} className="text-xs" onChange={event => {
              const input = event.target.value; setText(prev => ({ ...prev, [def.id]: input }));
              try {
                const parsed = def.type === 'list' ? JSON.parse(input) : numeric ? input.trim() ? Number(input) : null : input;
                if (def.type === 'list' && (!Array.isArray(parsed) || parsed.some(v => typeof v !== 'string'))) throw new Error('Use a JSON array of names.');
                edit(def.id, parsed);
              } catch { setInvalid(prev => ({ ...prev, [def.id]: 'Use a JSON array of names.' })); }
            }} />}
          {numeric && bounds && <input aria-label={def.label + ' slider'} type="range" min={def.log ? Math.log10(bounds[0]) : bounds[0]} max={def.log ? Math.log10(bounds[1]) : bounds[1]} step={def.log ? 0.01 : def.type === 'integer' ? 1 : (bounds[1] - bounds[0]) / 1000} value={def.log ? Math.log10(Math.max(bounds[0], sliderValue)) : sliderValue} className="w-full accent-primary" onChange={event => { const next = def.log ? 10 ** Number(event.target.value) : Number(event.target.value); edit(def.id, next); setText(prev => ({ ...prev, [def.id]: String(next) })); }} />}
          <p className="text-[11px] text-muted-foreground">{value.defaultRule?.reason ?? (value.origin === 'reported' ? 'Reported in the source.' : 'Explicit user configuration.')}</p>
          <details className="text-[11px] text-muted-foreground"><summary className="cursor-pointer">Audit and reset</summary>
            <p className="break-all">{def.id} → {def.consumer}; {def.files.join(', ')}</p>
            {value.reportedCandidates.map(candidate => <p key={candidate.id}>Reported value: {JSON.stringify(candidate.value)}</p>)}
            {value.derivation && <p>{value.derivation.formula}</p>}
            {value.evidence.length > 0 && <button onClick={() => onEvidence(value.evidence)} className="text-primary underline">View source evidence</button>}
            <p>{value.overrides.length} recorded overrides</p>
            {(value.defaultRule || value.reportedCandidates.length > 0) && <button className="text-primary underline" onClick={() => { setDraft(previous => ({ ...previous, parameters: { ...previous.parameters, [def.id]: resetParameter(value) } })); setText(previous => { const next = { ...previous }; delete next[def.id]; return next; }); setInvalid(previous => { const next = { ...previous }; delete next[def.id]; return next; }); }}>Reset to pinned baseline</button>}
          </details>
          {errors[def.id] && <p role="alert" className="text-xs text-destructive">{errors[def.id]}</p>}
        </div>;
      })}</div>
    </fieldset>)}
    <div className="sticky bottom-0 p-3 rounded-lg bg-studio-panel border border-studio-border">
      <p className="text-xs mb-2">{changed.length} changed parameters{changed.length ? ': ' + changed.map(def => def.label).join(', ') : ''}</p>
      <Button disabled={busy || !!Object.keys(errors).length || !changed.length} onClick={() => onApply(draft)} size="sm">Apply configuration and regenerate</Button>
      {errors.architecture && <p role="alert" className="text-xs text-destructive mt-2">{errors.architecture}</p>}
    </div>
  </section>;
}
