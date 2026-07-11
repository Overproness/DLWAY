import * as pdfjsLib from "pdfjs-dist";
import { buildDocumentTable, type ParsedTable } from "./documentRows";

// No workerSrc configured: pdf.js falls back to "fake worker" (same-thread) mode,
// which is fine here since parsing already runs inside our own dedicated worker.
const MIN_CHARS_FOR_TEXT_LAYER = 20;

interface TextItemLike {
  str?: string;
}

/** Extracts text page-by-page. Pages with a near-empty text layer are flagged `needs_ocr`. */
export async function parsePdf(buffer: ArrayBuffer, fileName: string): Promise<ParsedTable> {
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  try {
    const pdf = await loadingTask.promise;
    const rows = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const text = (content.items as TextItemLike[])
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      rows.push({
        doc_id: fileName,
        source_file: fileName,
        location: `page ${pageNum}`,
        text,
        needs_ocr: text.length < MIN_CHARS_FOR_TEXT_LAYER ? "true" : "false",
      });
      page.cleanup();
    }
    return buildDocumentTable(rows, ["needs_ocr"]);
  } finally {
    await loadingTask.destroy();
  }
}
