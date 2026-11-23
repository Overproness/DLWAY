// How a source is described once some of its pages were read by OCR, read by a model, or corrected by hand.
import { describe, expect, it } from "vitest";
import { applyReadings, documentAfterPages, documentOcrState, OCR_DIAGNOSTIC, ocrDiagnostics, type PageReading } from "@/lib/research/ingestion/ocrPages";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

const ocrInfo = (confidence: number, at = 1) => ({ engine: "tesseract.js", engineVersion: "5", languages: ["eng"], dpi: 200, meanConfidence: confidence, at });
const page = (n: number, over: Partial<PaperPage> = {}): PaperPage => ({ page: n, width: 612, height: 792, rotation: 0, blocks: [{ id: `p${n}-b0`, text: "Text layer of the page", bbox: [0, 0, 10, 10] }], needsOcr: false, warnings: [], ...over });
const scan = (n: number): PaperPage => page(n, { blocks: [], needsOcr: true, scan: { chars: 0, imageCoverage: 1, textQuality: 1, reason: "no-text" } });
const read = (n: number, confidence: number): PaperPage => page(n, { ocr: ocrInfo(confidence) });
const modelRead = (n: number): PaperPage => page(n, { ocr: ocrInfo(40), vision: { provider: "anthropic", model: "model-x", at: 3, numbers: 4, differing: 1 } });
const typed = (n: number): PaperPage => page(n, { editedAt: 5 });
const document = (over: Partial<PaperDocument> = {}): PaperDocument => ({
  schemaVersion: 1, id: "d", projectId: "p", hash: "a".repeat(64), blobHash: null, parsedHash: null, filename: "f.pdf", source: "pdf", sourceInput: "f.pdf", arxivId: null, title: "T", authors: [],
  size: 1, pageCount: 4, parserVersion: "1", status: "ready", diagnostics: [], createdAt: 1, ...over,
});

describe("documentOcrState", () => {
  it("is nothing for a source with nothing special on any page", () => {
    expect(documentOcrState([page(1), page(2)])).toBeUndefined();
  });

  it("counts pages waiting, read by OCR, read by a model and corrected, with the OCR mean over OCR pages only", () => {
    const state = documentOcrState([scan(1), read(2, 90), read(3, 70), modelRead(4), typed(5)]);
    expect(state).toMatchObject({ pending: 1, read: 3, vision: 1, edited: 1, meanConfidence: 80, engine: "tesseract.js" });
  });

  it("has no OCR confidence when only a model read the pages", () => {
    const state = documentOcrState([{ ...modelRead(1), ocr: undefined }])!;
    expect(state).toMatchObject({ read: 1, vision: 1 });
    expect(state.meanConfidence).toBeUndefined();
  });
});

describe("ocrDiagnostics", () => {
  it("says each thing once, and all of them are recognised as the kind a re-run replaces", () => {
    const lines = ocrDiagnostics([scan(1), read(2, 90), modelRead(3), typed(4)]);
    expect(lines).toEqual([
      "1 of 4 pages are scanned images without usable text and need OCR.",
      "1 page was read by OCR (mean confidence 90%). Values read from page images are marked for review.",
      "1 page was read from page images by model-x. Values read from page images are marked for review.",
      "1 page has text corrected by hand.",
    ]);
    for (const line of lines) expect(OCR_DIAGNOSTIC.test(line)).toBe(true);
    expect(OCR_DIAGNOSTIC.test("Source only: PDF bytes could not be persisted; parsed text is saved in IndexedDB.")).toBe(false);
  });

  it("names every model that read pages", () => {
    const other = modelRead(2);
    other.vision!.model = "model-y";
    expect(ocrDiagnostics([modelRead(1), other])[0]).toMatch(/by model-x, model-y\./);
  });
});

describe("documentAfterPages", () => {
  it("makes the source ready once no page waits, replaces its notes about its pages and keeps the others", () => {
    const before = [scan(1), page(2)];
    const after = [read(1, 88), page(2)];
    const next = documentAfterPages(document({ status: "needs_ocr", diagnostics: ["1 of 2 pages are scanned images without usable text and need OCR.", "Source only: PDF bytes could not be persisted."], ocr: { pending: 1, read: 0 } }), before, after, "mrkl-" + "b".repeat(64));
    expect(next.status).toBe("ready");
    expect(next.parsedHash).toBe("mrkl-" + "b".repeat(64));
    expect(next.diagnostics).toEqual(["Source only: PDF bytes could not be persisted.", "1 page was read by OCR (mean confidence 88%). Values read from page images are marked for review."]);
    expect(next.ocr).toMatchObject({ pending: 0, read: 1 });
  });

  it("is needs_ocr when every page still waits, and drops the summary when nothing is left to say", () => {
    expect(documentAfterPages(document(), [scan(1)], [scan(1)], null).status).toBe("needs_ocr");
    const cleared = documentAfterPages(document({ ocr: { pending: 0, read: 1, edited: 1 }, diagnostics: ["1 page has text corrected by hand."] }), [typed(1)], [page(1)], null);
    expect("ocr" in cleared).toBe(false);
    expect(cleared.diagnostics).toEqual([]);
  });
});

describe("applyReadings with reread", () => {
  const reading = (text: string): PageReading => ({ blocks: [{ id: "p1-o0", text, bbox: [1, 2, 3, 4], origin: "ocr", confidence: 90 }], meanConfidence: 90, dpi: 200, version: "5" });
  const info = { engine: "tesseract.js", engineVersion: "5", languages: ["eng"], at: 9 };

  it("leaves a page that was not asked for, whatever state it is in, as it was", () => {
    const pages = [read(1, 50)];
    expect(applyReadings(pages, new Map(), info, { reread: true })[0]).toBe(pages[0]);
  });

  it("does nothing to a page that needs no OCR unless it was asked for by name", () => {
    const pages = [page(1)];
    expect(applyReadings(pages, new Map([[1, reading("x")]]), info)[0]).toBe(pages[0]);
    expect(applyReadings(pages, new Map([[1, reading("fresh")]]), info, { reread: true })[0].blocks.map((b) => b.text)).toEqual(["fresh"]);
  });

  it("forgets the marks of what was on the page before: a model's reading, a correction", () => {
    const worked = { ...modelRead(1), editedAt: 4 };
    const [result] = applyReadings([worked], new Map([[1, reading("fresh")]]), info, { reread: true });
    expect(result.vision).toBeUndefined();
    expect(result.editedAt).toBeUndefined();
    expect(result.ocr).toMatchObject({ meanConfidence: 90, at: 9 });
  });
});
