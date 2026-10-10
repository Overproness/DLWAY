// Reading a source's scanned pages with OCR.
//
// The original PDF is rendered page by page and each page image is read by the OCR engine, all on
// this device. A page's result is saved the moment it is read, so a cancel, a closed tab or a
// failure loses at most the pages in flight; the source's own pages are rewritten once, at the end.
// Both the engine and the renderer are passed in (and default to the real ones, loaded lazily), so
// all of this can be tested without a browser.

import { del, get, put } from "@/lib/idb/db";
import { openStudioDb } from "@/lib/idb/schema";
import { getBlobByHash, releaseBlob } from "@/lib/dataHub/storage/opfs";
import type { ContentHash } from "@/lib/dataHub/model/types";
import { buildOcrBlocks } from "@/lib/dataHub/parse/ocr/ocrBlocks";
import { ocrDpi } from "@/lib/dataHub/parse/ocr/scanMetrics";
import type { OcrEngine, PageRenderer } from "@/lib/dataHub/parse/ocr/types";
import { BoundedSlots } from "../concurrency";
import { fingerprint, sha256 } from "../hash";
import { readOcrPreferences } from "../ocrPreferences";
import { assertResearchOwner, listDocuments, listSessions, saveDocument, updateSession } from "../repository";
import { loadPages, storePages } from "../storage";
import type { PaperDocument } from "../types";
import { applyReadings, documentOcrState, OCR_DIAGNOSTIC, ocrDiagnostics, titleAfterOcr, type PageReading } from "./ocrPages";

/** One document at a time: each run starts its own engine, and a few of those at once would exhaust a laptop. */
const slots = new BoundedSlots(1);

export interface OcrEngineRequest {
  languages: string[];
  /** The most pages that can be read at once: the pages still to read. */
  workers: number;
  signal: AbortSignal;
  onStatus?: (status: string, progress: number) => void;
}

export interface OcrOptions {
  signal: AbortSignal;
  languages?: string[];
  /** Progress, as a line for people and the pages read so far out of the pages to read. */
  report?: (stage: string, done: number, total: number) => void;
  createEngine?: (request: OcrEngineRequest) => Promise<OcrEngine>;
  openRenderer?: (pdf: ArrayBuffer) => Promise<PageRenderer>;
}

export interface OcrSummary {
  /** Pages read in this run or an earlier, interrupted one. */
  read: number;
  /** Page numbers that could not be read. */
  failed: number[];
  meanConfidence: number;
}

const defaultCreateEngine = async (request: OcrEngineRequest) => (await import("@/lib/dataHub/parse/ocr/tesseractEngine")).createTesseractEngine(request);
const defaultOpenRenderer = async (pdf: ArrayBuffer) => (await import("@/lib/dataHub/parse/ocr/renderPage")).openPageRenderer(pdf);

export function ocrDocument(projectId: string, documentId: string, options: OcrOptions): Promise<OcrSummary> {
  return slots.run(() => readDocument(projectId, documentId, options), options.signal);
}

async function readDocument(projectId: string, documentId: string, options: OcrOptions): Promise<OcrSummary> {
  const { signal } = options;
  const report = options.report ?? (() => {});
  assertResearchOwner(projectId);
  const document = (await listDocuments(projectId)).find((item) => item.id === documentId);
  if (!document) throw new Error("This source was removed.");
  const pages = await loadPages(document);
  const targets = pages.filter((page) => page.needsOcr);
  if (!targets.length) return { read: 0, failed: [], meanConfidence: 0 };

  if (!document.blobHash) throw new Error("The original PDF is not stored in this browser, so its pages cannot be read. Add the PDF again.");
  const blob = await getBlobByHash(projectId, document.blobHash as ContentHash);
  if (!blob) throw new Error("The original PDF is no longer in this browser's storage. Add the PDF again.");
  const bytes = await blob.arrayBuffer();
  if ((await sha256(new Uint8Array(bytes))) !== document.hash) throw new Error("The stored PDF does not match this source. Add the PDF again.");

  const languages = options.languages ?? readOcrPreferences().languages;
  // A saved page only counts for these exact pages and settings.
  const signature = await fingerprint({ parsed: document.parsedHash, hash: document.hash, languages, v: 1 });
  const db = await openStudioDb();
  const keyOf = (page: number) => `research:ocr:${document.id}:${signature}:${page}`;

  const readings = new Map<number, PageReading>();
  for (const page of targets) {
    const saved = await get<{ value: PageReading }>(db, "kv", keyOf(page.page));
    if (saved) readings.set(page.page, saved.value);
  }
  const total = targets.length;
  const failed: number[] = [];
  const queue = targets.filter((page) => !readings.has(page.page));

  let engine: OcrEngine | undefined;
  let renderer: PageRenderer | undefined;
  try {
    if (queue.length) {
      report(readings.size ? `OCR · resuming at page ${queue[0].page}` : "Preparing the OCR engine", readings.size, total);
      renderer = await (options.openRenderer ?? defaultOpenRenderer)(bytes);
      engine = await (options.createEngine ?? defaultCreateEngine)({
        languages,
        workers: queue.length,
        signal,
        onStatus: (status, progress) => report(progress > 0 && progress < 1 ? `${status} ${Math.round(progress * 100)}%` : status, readings.size, total),
      });
      const reader = engine;
      const pageRenderer = renderer;
      const lane = async () => {
        for (let page = queue.shift(); page; page = queue.shift()) {
          signal.throwIfAborted();
          try {
            const rendered = await pageRenderer.renderPage(page.page, ocrDpi(page.scan), signal);
            const recognition = await reader.recognize(rendered.image);
            const built = buildOcrBlocks(recognition.blocks, { page: page.page, scale: rendered.pixelsPerUnit });
            const reading: PageReading = { blocks: built.blocks, meanConfidence: built.meanConfidence, dpi: Math.round(rendered.pixelsPerUnit * 72), version: recognition.version };
            await put(db, "kv", { key: keyOf(page.page), projectId, value: reading });
            readings.set(page.page, reading);
          } catch (error) {
            if (signal.aborted) throw error;
            failed.push(page.page);
          }
          report(`OCR · page ${readings.size + failed.length} of ${total}`, readings.size + failed.length, total);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, reader.workers) }, lane));
    }
  } finally {
    await engine?.dispose().catch(() => {});
    await renderer?.destroy().catch(() => {});
  }
  signal.throwIfAborted();
  if (!readings.size) throw new Error("None of the scanned pages could be read.");

  assertResearchOwner(projectId);
  const first = readings.values().next().value as PageReading;
  const merged = applyReadings(pages, readings, { engine: "tesseract.js", engineVersion: first.version.slice(0, 80), languages, at: Date.now() });
  const parsedHash = await storePages(projectId, document.id, merged);
  const next: PaperDocument = {
    ...document,
    parsedHash,
    title: titleAfterOcr(document, pages, merged),
    status: merged.every((page) => page.needsOcr) ? "needs_ocr" : "ready",
    diagnostics: [...document.diagnostics.filter((line) => !OCR_DIAGNOSTIC.test(line)), ...ocrDiagnostics(merged)],
    ocr: documentOcrState(merged),
  };
  await saveDocument(next);
  if (document.parsedHash && document.parsedHash !== parsedHash) await releaseBlob(projectId, document.parsedHash as ContentHash).catch(() => {});
  await Promise.all(targets.map((page) => del(db, "kv", keyOf(page.page)).catch(() => {})));
  await detachAnalyses(projectId, document.id);

  const meanConfidence = [...readings.values()].reduce((sum, reading) => sum + reading.meanConfidence, 0) / readings.size;
  return { read: readings.size, failed, meanConfidence: Math.round(meanConfidence * 10) / 10 };
}

/** New text is new evidence: a specification made from the old text no longer describes this source. */
async function detachAnalyses(projectId: string, documentId: string): Promise<void> {
  for (const listed of await listSessions(projectId)) {
    if (!listed.assignments.some((assignment) => assignment.documentId === documentId)) continue;
    if (!listed.latestSpecId && listed.state === "draft") continue;
    const detach = { latestSpecId: null, state: "draft" } as const;
    try {
      await updateSession(listed, detach);
    } catch {
      // The session was written to since it was listed; take it as it is now, once.
      const current = (await listSessions(projectId)).find((item) => item.id === listed.id);
      if (current) await updateSession(current, detach);
    }
  }
}
