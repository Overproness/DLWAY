import type { PaperDocument, PaperPage } from "../types";
import type { SourceChunk } from "./evidence";
/** Where a block's text came from: what produced the block, else the kind of source it is in. */
export function chunkMethod(document: PaperDocument, block: PaperPage["blocks"][number]): SourceChunk["method"] {
  return block.origin ?? (document.source === 'manual' ? 'manual' : 'text');
}
export function documentChunks(document: PaperDocument, pages: PaperPage[]): SourceChunk[] {
  return pages.flatMap(page => page.blocks.flatMap(block => {
    const chunks: SourceChunk[] = [];
    for (let start = 0; start < block.text.length; start += 12000) chunks.push({ documentId: document.id, documentHash: document.hash, page: page.page, blockId: block.id, start, text: block.text.slice(start, start + 12000), method: chunkMethod(document, block) });
    return chunks;
  }));
}
export const EXTRACTION_STAGES = ["inventory", "architecture", "training", "data", "figures"] as const;
export function chunkBatches(chunks: SourceChunk[], maxCharacters = 16000): SourceChunk[][] {
  const batches: SourceChunk[][] = []; let batch: SourceChunk[] = [], size = 0;
  for (const chunk of chunks) { if (size + chunk.text.length > maxCharacters && batch.length) { batches.push(batch); batch = []; size = 0; } batch.push(chunk); size += chunk.text.length; }
  if (batch.length) batches.push(batch); return batches;
}
export function retrieveChunks(chunks: SourceChunk[], stage: typeof EXTRACTION_STAGES[number]): SourceChunk[] {
  const keywords = { inventory: /abstract|experiment|dataset|model|propos|method/i, architecture: /layer|convol|residual|architecture|network|hidden|relu|dropout|kernel|pool|dense|MLP/i, training: /train|optim|learning|batch|epoch|momentum|decay|seed|Adam|SGD/i, data: /dataset|split|preprocess|normaliz|feature|class|evaluation|accuracy|precision|recall|error/i, figures: /fig(?:ure)?\.?\s*\d|caption|curve|confusion|ablation|comparison|ROC/i };
  const selected = chunks.filter(chunk => keywords[stage].test(chunk.text));
  return selected.length ? selected : chunks;
}
