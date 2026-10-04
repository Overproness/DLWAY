"use client";
import { useEffect, useRef, useState } from 'react';
import { getBlobByHash } from '@/lib/dataHub/storage/opfs';
import { sha256 } from '@/lib/research/hash';
import type { ContentHash } from '@/lib/dataHub/model/types';
import type { PaperDocument, EvidenceRef, PaperPage } from '@/lib/research/types';
import { BoundedSlots } from '@/lib/research/concurrency';
const previews = new BoundedSlots(2);

export function PdfPagePreview({ document, evidence, page }: { document: PaperDocument; evidence: EvidenceRef; page?: PaperPage }) {
  const canvas = useRef<HTMLCanvasElement>(null), [message, setMessage] = useState('Loading source page…');
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    let cancelled = false, task: { destroy: () => Promise<void> } | undefined;
    const abort = new AbortController();
    if (!document.blobHash || !opened) return;
    void previews.run(async () => {
      try {
      const blob = await getBlobByHash(document.projectId, document.blobHash as ContentHash);
      if (!blob) throw new Error('Source PDF bytes are unavailable. Reattach the original PDF.');
      const bytes = await blob.arrayBuffer();
      if (await sha256(new Uint8Array(bytes)) !== document.hash) throw new Error('Source PDF hash mismatch.');
      if (cancelled) return;
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const { localPdfOptions } = await import('@/lib/dataHub/parse/pdfAssets');
      const loading = pdfjs.getDocument({ ...localPdfOptions(), data: bytes }); task = loading;
      const pdf = await loading.promise, source = await pdf.getPage(evidence.page);
      if (cancelled || !canvas.current) return;
      const viewport = source.getViewport({ scale: 1.2 }), context = canvas.current.getContext('2d');
      if (!context) throw new Error('Source page canvas is unavailable.');
      canvas.current.width = viewport.width; canvas.current.height = viewport.height;
      await source.render({ canvas: canvas.current, canvasContext: context, viewport }).promise;
      const block = page?.blocks.find(block => block.id === evidence.blockId);
      if (block) { context.fillStyle = 'rgba(255,190,0,0.28)'; context.fillRect(...block.bbox.map(value => value * 1.2) as [number, number, number, number]); }
      if (!cancelled) setMessage('Highlighted source block. Text offsets below identify the exact quote.');
      } finally { await task?.destroy(); }
    }, abort.signal).catch(error => { if (!cancelled) setMessage(error.message); });
    return () => { cancelled = true; abort.abort(); void task?.destroy(); };
  }, [document, evidence, page, opened]);
  if (!document.blobHash) return <p className="text-muted-foreground">Original page image is unavailable; supplied or archived text remains below.</p>;
  return <details onToggle={event => { setOpened(event.currentTarget.open); if (event.currentTarget.open) setMessage('Loading source page…'); }}><summary className="text-primary cursor-pointer">Original PDF page</summary><p className="my-2 text-muted-foreground">{message}</p><canvas ref={canvas} aria-label={'Source PDF page ' + evidence.page} className="max-w-full h-auto bg-white rounded" /></details>;
}
