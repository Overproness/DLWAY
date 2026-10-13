import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PaperPage } from "@/lib/research/types";
import { localPdfOptions } from './pdfAssets';
import { analyzeOperators, classifyPage, SCAN_MAX_CHARS, textQuality, type PageScan, type ScanReason } from "./ocr/scanMetrics";

const SCAN_WARNING: Record<ScanReason, string> = {
  "no-text": "No usable text layer; read this page with OCR or exclude it.",
  scan: "This page is a scanned image with little real text; read it with OCR.",
  garbled: "The text layer of this page is garbled; read the page with OCR.",
};
const round = (value: number) => Math.round(value * 100) / 100;

/** How much of a page its pictures cover, and their resolution; zero when the drawing operators cannot be read. */
async function measurePictures(page: { getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }> }, width: number, height: number) {
  try {
    const { fnArray, argsArray } = await page.getOperatorList();
    const { OPS } = pdfjs;
    const images = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
    return analyzeOperators(fnArray, argsArray, { save: OPS.save, restore: OPS.restore, transform: OPS.transform, images }, { width, height });
  } catch {
    return { coverage: 0, dpi: undefined };
  }
}

export interface PositionedText { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean; }
/** Keep original strings in stable blocks. Offsets never refer to normalized/dehyphenated text. */
export function orderTextItems(items: PositionedText[], width: number): PositionedText[] {
  const positioned = items.filter(item => item.str.trim());
  // Detect a central gutter; wide spanning headings remain before the columns on their row.
  const left = positioned.filter(item => item.transform[4] < width * 0.45 && item.transform[4] + item.width < width * 0.57);
  const right = positioned.filter(item => item.transform[4] > width * 0.48);
  const twoColumns = left.length > 8 && right.length > 8 && !positioned.some(item => item.width > width * 0.75);
  return positioned.sort((a, b) => {
    const ay = a.transform[5], by = b.transform[5];
    if (twoColumns) {
      const ac = a.transform[4] > width * 0.48 ? 1 : 0;
      const bc = b.transform[4] > width * 0.48 ? 1 : 0;
      if (ac !== bc) return ac - bc;
    }
    return Math.abs(ay - by) > 3 ? by - ay : a.transform[4] - b.transform[4];
  });
}
export async function parsePdfDocument(buffer: ArrayBuffer, options: { maxPages?: number; signal?: AbortSignal; onPage?: (page: number, total: number) => void } = {}): Promise<PaperPage[]> {
  options.signal?.throwIfAborted();
  const task = pdfjs.getDocument({ ...localPdfOptions(), data: buffer, stopAtErrors: true });
  const cancel = () => { void task.destroy(); }; options.signal?.addEventListener("abort", cancel, { once: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > (options.maxPages ?? 200)) throw new Error(`PDF exceeds the ${options.maxPages ?? 200}-page limit.`);
    const pages: PaperPage[] = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      options.signal?.throwIfAborted(); const page = await pdf.getPage(index);
      try {
        const viewport = page.getViewport({ scale: 1 }); const content = await page.getTextContent();
        const items = orderTextItems(content.items.filter((item): item is typeof item & PositionedText => "str" in item), viewport.width);
        const blocks: PaperPage["blocks"] = [];
        for (const item of items) {
          const y = viewport.height - item.transform[5]; const previous = blocks[blocks.length - 1];
          if (previous && Math.abs(previous.bbox[1] - y) < Math.max(3, item.height * 0.4) && item.transform[4] >= previous.bbox[0] && item.transform[4] - (previous.bbox[0] + previous.bbox[2]) < 30) {
            previous.text += ` ${item.str}`; previous.bbox[2] = Math.max(previous.bbox[2], item.transform[4] + item.width - previous.bbox[0]);
          } else blocks.push({ id: `p${index}-b${blocks.length}`, text: item.str, bbox: [item.transform[4], y - item.height, item.width, item.height] });
        }
        const chars = blocks.reduce((n, block) => n + block.text.trim().length, 0);
        // Pages with plenty of text are text pages; only the short ones are worth a look at their pictures.
        const pictures = chars < SCAN_MAX_CHARS ? await measurePictures(page, viewport.width, viewport.height) : { coverage: 0, dpi: undefined };
        const metrics = { chars, imageCoverage: pictures.coverage, textQuality: textQuality(blocks.map(block => block.text).join(" ")) };
        const reason = classifyPage(metrics);
        const scan: PageScan = { ...metrics, imageCoverage: round(metrics.imageCoverage), textQuality: round(metrics.textQuality), ...(pictures.dpi ? { dpi: pictures.dpi } : {}), reason };
        const needsOcr = reason !== null;
        pages.push({ page: index, width: viewport.width, height: viewport.height, rotation: page.rotate, blocks, needsOcr, warnings: needsOcr ? [SCAN_WARNING[reason]] : ["Reading order is heuristic; inspect evidence against the page."], scan });
        options.onPage?.(index, pdf.numPages);
      } finally { page.cleanup(); }
    }
    return pages;
  } finally { options.signal?.removeEventListener("abort", cancel); await task.destroy(); }
}
