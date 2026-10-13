import { z } from "zod";
import type { EvidenceRef, PaperExtraction } from "../types";
import { AIError } from "@/lib/ai/errors";
export const chunkSchema = z.object({ documentId: z.string().max(160), documentHash: z.string().regex(/^[a-f0-9]{64}$/), page: z.number().int().positive().max(200), blockId: z.string().max(160), start: z.number().int().nonnegative(), text: z.string().min(1).max(20000), method: z.enum(['text', 'manual', 'ocr', 'vision']).default('text') }).strict();
export type SourceChunk = z.infer<typeof chunkSchema>;
/** Derive offsets from a unique exact quote; provider character arithmetic is not evidence. */
export function alignExtractionEvidence(data: PaperExtraction, chunks: SourceChunk[]): PaperExtraction {
  const result = structuredClone(data);
  const align = (ref: EvidenceRef) => {
    const matches = chunks.filter(chunk => chunk.documentId === ref.documentId && chunk.documentHash === ref.documentHash && chunk.page === ref.page && chunk.blockId === ref.blockId && chunk.method === ref.method);
    if (matches.some(chunk => ref.start >= chunk.start && ref.end <= chunk.start + chunk.text.length && ref.end > ref.start && chunk.text.slice(ref.start - chunk.start, ref.end - chunk.start) === ref.quote)) return;
    const positions: number[] = [];
    for (const chunk of matches) {
      for (let position = chunk.text.indexOf(ref.quote); position !== -1; position = chunk.text.indexOf(ref.quote, position + 1)) positions.push(chunk.start + position);
    }
    const unique = [...new Set(positions)];
    if (unique.length === 1) { ref.start = unique[0]; ref.end = ref.start + ref.quote.length; }
  };
  result.facts.forEach(fact => fact.evidence.forEach(align));
  result.experiments.forEach(exp => exp.operations.forEach(op => op.evidence.forEach(align)));
  result.figures.forEach(figure => { figure.evidence.forEach(align); figure.reported.forEach(value => value.evidence.forEach(align)); });
  return result;
}
export function verifyEvidence(ref: EvidenceRef, chunks: SourceChunk[]): void {
  const chunk = chunks.find(c => c.documentId === ref.documentId && c.documentHash === ref.documentHash && c.page === ref.page && c.blockId === ref.blockId && ref.start >= c.start && ref.end <= c.start + c.text.length);
  if (!chunk || ref.method !== chunk.method || ref.end <= ref.start || chunk.text.slice(ref.start - chunk.start, ref.end - chunk.start) !== ref.quote) throw new AIError("EVIDENCE_INVALID", `A reported fact has an invalid source quote/address at page ${ref.page}, block ${ref.blockId}. Copy a supplied evidence template or an exact substring; preserve document hash and method.`);
}
export function validateExtractionEvidence(data: PaperExtraction, chunks: SourceChunk[]): void {
  for (const fact of data.facts) fact.evidence.forEach(ref => verifyEvidence(ref, chunks));
  for (const exp of data.experiments) for (const op of exp.operations) {
    if (!op.evidence.length) throw new AIError("EVIDENCE_INVALID", "A model operation lacks source evidence.");
    op.evidence.forEach(ref => verifyEvidence(ref, chunks));
  }
  for (const figure of data.figures) { if (!figure.evidence.length) throw new AIError("EVIDENCE_INVALID", "A paper figure lacks source evidence."); figure.evidence.forEach(ref => verifyEvidence(ref, chunks)); figure.reported.forEach(value => value.evidence.forEach(ref => verifyEvidence(ref, chunks))); }
}
