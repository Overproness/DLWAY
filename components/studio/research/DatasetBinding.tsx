"use client";
import { useState } from 'react';
import { useDatasetStore } from '@/lib/dataHub/store/datasetStore';
import { Button } from '@/components/ui/button';
export function DatasetBinding({ busy, onBind }: { busy: boolean; onBind: (datasetId: string, versionId: string) => void }) {
  const datasets = useDatasetStore(state => state.datasets);
  const [selected, setSelected] = useState('');
  const eligible = Object.values(datasets).filter(dataset => dataset.kind === 'tabular' && !dataset.deletedAt && !dataset.id.startsWith('research-data-'));
  const dataset = datasets[selected];
  return <div className="space-y-2 text-xs"><label>Data Hub dataset version<select aria-label="Data Hub dataset" value={selected} onChange={event => setSelected(event.target.value)} className="block mt-1 rounded border border-studio-border bg-studio-panel p-2"><option value="">Select a complete dataset…</option>{eligible.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{dataset && <p>Pin {dataset.pinnedVersionId || dataset.currentVersionId}. Complete local CSV, TSV or JSON bytes are copied into the editable project.</p>}<Button size="sm" variant="outline" disabled={busy || !dataset} onClick={() => dataset && onBind(dataset.id, dataset.pinnedVersionId || dataset.currentVersionId)}>Bind immutable version</Button></div>;
}
