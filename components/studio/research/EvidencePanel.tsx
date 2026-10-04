"use client";
import { useEffect, useState } from 'react';
import { loadPages } from '@/lib/research/storage';
import type { EvidenceRef, PaperDocument, PaperPage } from '@/lib/research/types';
import { Button } from '@/components/ui/button';
import { PdfPagePreview } from './PdfPagePreview';
export function EvidencePanel({ documents, evidence, onClose }: { documents: PaperDocument[]; evidence: EvidenceRef[]; onClose: () => void }) {
  const [pages, setPages] = useState<Record<string, PaperPage[]>>({});
  const [error, setError] = useState('');
  useEffect(() => {
    let stopped = false;
    Promise.all([...new Set(evidence.map(e => e.documentId))].map(async id => {
      const document = documents.find(d => d.id === id); if (!document) throw new Error('Source document is unavailable.');
      return [id, await loadPages(document)] as const;
    })).then(values => { if (!stopped) setPages(Object.fromEntries(values)); }).catch(e => { if (!stopped) setError(e.message); });
    return () => { stopped = true; };
  }, [documents, evidence]);
  return <aside className="rounded-lg border border-studio-border bg-studio-panel p-4 space-y-3" aria-label="Source evidence">
    <div className="flex items-center justify-between"><h2 className="font-semibold text-sm">Source evidence</h2><Button size="sm" variant="ghost" onClick={onClose}>Close</Button></div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {evidence.map((ref, index) => {
      const block = pages[ref.documentId]?.find(p => p.page === ref.page)?.blocks.find(b => b.id === ref.blockId);
      return <div key={index} className="text-xs space-y-2">
        <p className="text-muted-foreground">{documents.find(d => d.id === ref.documentId)?.filename ?? ref.documentId} · page {ref.page} · {ref.method}</p>
        {documents.find(d => d.id === ref.documentId) && <PdfPagePreview document={documents.find(d => d.id === ref.documentId)!} evidence={ref} page={pages[ref.documentId]?.find(p => p.page === ref.page)} />}
        <pre className="whitespace-pre-wrap font-sans leading-relaxed">{block ? <>{block.text.slice(0, ref.start)}<mark className="bg-primary/20 text-foreground">{block.text.slice(ref.start, ref.end)}</mark>{block.text.slice(ref.end)}</> : ref.quote}</pre>
        <p className="font-mono text-[10px] break-all">Source SHA-256: {ref.documentHash}</p>
      </div>;
    })}
  </aside>;
}
