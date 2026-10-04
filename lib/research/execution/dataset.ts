import { useDatasetStore } from '@/lib/dataHub/store/datasetStore';
import { getBlobByHash } from '@/lib/dataHub/storage/opfs';
import { get } from '@/lib/idb/db';
import { openStudioDb } from '@/lib/idb/schema';
import type { DatasetVersion } from '@/lib/dataHub/model/types';
import { parseDelimited } from '@/lib/dataHub/parse/csv';
import { sha256 } from '../hash';
import { RESEARCH_LIMITS } from '../limits';
import { assertResearchOwner } from '../repository';

/** Read an immutable version's complete bytes, never the Data Hub preview or sampling buffer. */
export async function bindDataset(projectId: string, datasetId: string, versionId: string, target: 'tfjs' | 'pytorch' | 'sklearn') {
  assertResearchOwner(projectId);
  const store = useDatasetStore.getState();
  const dataset = store.datasets[datasetId];
  const version = await get<DatasetVersion>(await openStudioDb(), 'versions', versionId);
  if (!dataset || dataset.projectId !== projectId || !version || version.projectId !== projectId || version.datasetId !== datasetId || version.status !== 'ready' || !version.primaryAssetPath) throw new Error('Select a ready tabular dataset version in this project.');
  const asset = await store.getAsset(version.treeId, version.primaryAssetPath);
  if (!asset?.blob || !['csv', 'tsv', 'json', 'derived'].includes(asset.formatId)) throw new Error('This binding supports complete CSV/TSV/JSON assets. Materialize other formats to one of these, or use an explicit native filesystem path.');
  if (asset.blob.size > RESEARCH_LIMITS.artifactBytes) throw new Error('Dataset exceeds the 16 MiB binding limit; export it and run natively.');
  const blob = await getBlobByHash(projectId, asset.blob.hash);
  if (!blob || blob.size !== asset.blob.size) throw new Error('Pinned dataset bytes are missing.');
  const bytes = new Uint8Array(await blob.arrayBuffer()), text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const hash = await sha256(bytes);
  if (asset.blob.hash.startsWith('sha256-') && asset.blob.hash !== 'sha256-' + hash) throw new Error('Dataset content checksum mismatch.');
  let rows: Record<string, unknown>[];
  if (asset.formatId === 'csv' || asset.formatId === 'tsv') {
    const table = parseDelimited(text, asset.formatId === 'tsv' ? '\t' : ',', { inferTypes: false });
    if (new Set(table.headers).size !== table.headers.length) throw new Error('Duplicate feature headers are ambiguous.');
    rows = table.rows.map(row => Object.fromEntries(table.headers.map((key, index) => [key, row[index] ?? null])));
  } else {
    const value = JSON.parse(text);
    rows = Array.isArray(value) ? value : Array.isArray(value.headers) && Array.isArray(value.rows) ? value.rows.map((row: unknown[]) => Object.fromEntries(value.headers.map((key: string, index: number) => [key, row[index] ?? null]))) : [];
    if (rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Expected complete row objects.');
  }
  if (!rows.length || rows.length > 100000 || version.stats.rowCount !== null && version.stats.rowCount !== rows.length) throw new Error('Dataset row count is empty, oversized or differs from the pinned full version.');
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const quote = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  const content = target === 'tfjs' ? JSON.stringify(rows) : [columns.map(quote).join(','), ...rows.map(row => columns.map(key => quote(row[key])).join(','))].join('\n') + '\n';
  if (new TextEncoder().encode(content).length > RESEARCH_LIMITS.artifactBytes) throw new Error('Portable rows exceed 16 MiB.');
  const path = 'data/bound-' + hash.slice(0, 16) + (target === 'tfjs' ? '.json' : '.csv');
  const binding = { schemaVersion: 1, projectId, datasetId, versionId, treeId: version.treeId, assetPath: asset.path, sourceHash: hash, rowCount: rows.length, dataPath: path, complete: true };
  return { rows, path, files: { [path]: content, 'research/dataset-binding.json': JSON.stringify(binding, null, 2) + '\n' }, binding };
}
