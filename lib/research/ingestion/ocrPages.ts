// What reading a source with OCR does to its pages, and how its state is described. No storage and
// no engine in here, so every rule can be tested on plain objects.

import type { PaperBlock } from "@/lib/dataHub/parse/ocr/ocrBlocks";
import type { PaperDocument, PaperPage } from "../types";

/** The result of reading one page. */
export interface PageReading {
  blocks: PaperBlock[];
  /** Mean word confidence, 0-100. */
  meanConfidence: number;
  /** Resolution the page image was read at. */
  dpi: number;
  /** The engine's version string. */
  version: string;
}

export interface OcrRunInfo {
  engine: string;
  engineVersion: string;
  languages: string[];
  at: number;
}

/** Diagnostics about scanned pages all say OCR, which is how a re-run tells them from the others. */
export const OCR_DIAGNOSTIC = /\bOCR\b/;

export function pagesNeedingOcr(pages: PaperPage[]): number {
  return pages.filter((page) => page.needsOcr).length;
}

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = row;
  }
  return previous[b.length];
}

/**
 * True when `read` is the same text as `known` up to what OCR gets wrong: the same words, or all
 * but a few characters of them. Used to leave out of a page what the page's own text layer already
 * says exactly, such as a banner that is both stamped as text and drawn on the page.
 */
export function isDuplicateText(read: string, known: string): boolean {
  const a = normalize(read);
  const b = normalize(known);
  if (!a || !b) return false;
  if (a === b) return true;
  // A short text has to match outright: one wrong character is a different number or word.
  if (Math.min(a.length, b.length) < 20) return false;
  // Long text is compared by edit distance, but only between texts of a similar size.
  const longer = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < longer * 0.8 || longer > 1500) return false;
  return editDistance(a, b) <= longer * 0.1;
}

/**
 * The pages with `readings` applied to the ones that need OCR. A page whose text layer is garbage
 * is replaced by what was read; any other keeps its own text (a banner stamped on a scan, a page
 * number) and the reading follows it, so nothing the PDF itself said is lost. What was read that
 * the text layer already says is left out: the text layer is exact, and saying it twice would only
 * repeat it in the evidence.
 */
export function applyReadings(pages: PaperPage[], readings: ReadonlyMap<number, PageReading>, info: OcrRunInfo): PaperPage[] {
  return pages.map((page) => {
    const reading = readings.get(page.page);
    if (!reading || !page.needsOcr) return page;
    const garbled = page.scan?.reason === "garbled";
    const fresh = garbled ? reading.blocks : reading.blocks.filter((block) => !page.blocks.some((known) => isDuplicateText(block.text, known.text)));
    return {
      ...page,
      blocks: garbled ? fresh : [...page.blocks, ...fresh],
      needsOcr: false,
      ocr: { ...info, dpi: reading.dpi, meanConfidence: reading.meanConfidence },
      warnings: [reading.blocks.length ? "Read by OCR; check numbers and symbols against the page." : "OCR found no text on this page."],
    };
  });
}

export function ocrDiagnostics(pages: PaperPage[]): string[] {
  const pending = pagesNeedingOcr(pages);
  const read = pages.filter((page) => page.ocr);
  const diagnostics: string[] = [];
  if (pending) diagnostics.push(`${pending} of ${pages.length} pages are scanned images without usable text and need OCR.`);
  if (read.length) {
    const mean = read.reduce((sum, page) => sum + (page.ocr?.meanConfidence ?? 0), 0) / read.length;
    diagnostics.push(
      `${read.length} ${read.length === 1 ? "page was" : "pages were"} read by OCR (mean confidence ${Math.round(mean)}%). Values read from page images are marked for review.`,
    );
  }
  return diagnostics;
}

/** The document's summary of its scanned pages, or none when it never had any. */
export function documentOcrState(pages: PaperPage[]): PaperDocument["ocr"] {
  const pending = pagesNeedingOcr(pages);
  const read = pages.filter((page) => page.ocr);
  if (!pending && !read.length) return undefined;
  const state: NonNullable<PaperDocument["ocr"]> = { pending, read: read.length };
  if (read.length) {
    const latest = read.reduce((a, b) => ((b.ocr?.at ?? 0) > (a.ocr?.at ?? 0) ? b : a));
    state.engine = latest.ocr!.engine;
    state.at = latest.ocr!.at;
    state.meanConfidence = Math.round((read.reduce((sum, page) => sum + (page.ocr?.meanConfidence ?? 0), 0) / read.length) * 10) / 10;
  }
  return state;
}

/** A line of a title is no longer than this, however long the paragraph it was found in. */
const MAX_TITLE = 200;

/**
 * A source's title is its first line of text when nothing better is known, and for a scan that line
 * can be a stamp (a download banner). Once the page itself has been read the title is taken from what
 * was read, but only if it is still the one the parser chose: a title that came with the source (from
 * arXiv) or was typed is never replaced.
 */
export function titleAfterOcr(document: PaperDocument, before: PaperPage[], after: PaperPage[]): string {
  if (document.source !== "pdf") return document.title;
  const derived = before[0]?.blocks.find((block) => block.text.length > 10)?.text ?? document.filename;
  if (document.title !== derived || !after[0]?.ocr) return document.title;
  const block = after[0].blocks.find((item) => item.origin === "ocr" && item.text.length > 10);
  if (!block) return document.title;
  const line = block.lines?.[0];
  return (line ? block.text.slice(line.start, line.end) : block.text).slice(0, MAX_TITLE).trim() || document.title;
}
