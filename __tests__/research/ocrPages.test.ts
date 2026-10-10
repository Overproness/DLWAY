import { describe, expect, it } from "vitest";
import { applyReadings, documentOcrState, isDuplicateText, OCR_DIAGNOSTIC, ocrDiagnostics, pagesNeedingOcr, titleAfterOcr, type PageReading } from "@/lib/research/ingestion/ocrPages";
import { paperPageSchema } from "@/lib/research/schemas";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

const info = { engine: "tesseract.js", engineVersion: "5.1.0", languages: ["eng"], at: 1_700_000_000_000 };

function page(n: number, over: Partial<PaperPage> = {}): PaperPage {
  return { page: n, width: 612, height: 792, rotation: 0, blocks: [{ id: `p${n}-b0`, text: "Real text layer of this page", bbox: [10, 10, 200, 12] }], needsOcr: false, warnings: ["Reading order is heuristic; inspect evidence against the page."], ...over };
}
const scanned = (n: number, reason: "no-text" | "scan" | "garbled", text = "") =>
  page(n, { needsOcr: true, blocks: text ? [{ id: `p${n}-b0`, text, bbox: [0, 0, 300, 10] }] : [], scan: { chars: text.length, imageCoverage: 0.97, textQuality: reason === "garbled" ? 0.1 : 1, dpi: 300, reason }, warnings: ["No usable text layer"] });
const reading = (text: string, over: Partial<PageReading> = {}): PageReading => ({
  blocks: text ? [{ id: "p1-o0", text, bbox: [100, 100, 400, 50], origin: "ocr", confidence: 92 }] : [],
  meanConfidence: 92, dpi: 300, version: "5.1.0", ...over,
});

describe("applyReadings", () => {
  it("leaves pages that need no OCR exactly as they were", () => {
    const pages = [page(1), scanned(2, "no-text")];
    const result = applyReadings(pages, new Map([[1, reading("ignored")], [2, reading("Learning rate 1e-3")]]), info);
    expect(result[0]).toBe(pages[0]);
  });

  it("adds what was read to a page and clears its flag", () => {
    const result = applyReadings([scanned(2, "no-text")], new Map([[2, reading("Learning rate 1e-3")]]), info);
    expect(result[0].needsOcr).toBe(false);
    expect(result[0].blocks.map((b) => b.text)).toEqual(["Learning rate 1e-3"]);
    expect(result[0].ocr).toEqual({ ...info, dpi: 300, meanConfidence: 92 });
    expect(result[0].scan?.reason).toBe("no-text"); // why it was read stays on record
  });

  it("keeps the text layer of a scan, so a banner or page number is not lost", () => {
    const banner = "Authorized licensed use limited to: Test University. Downloaded from IEEE Xplore.";
    const [result] = applyReadings([scanned(1, "scan", banner)], new Map([[1, reading("Batch size is 64")]]), info);
    expect(result.blocks.map((b) => b.text)).toEqual([banner, "Batch size is 64"]);
    expect(result.blocks.map((b) => b.origin)).toEqual([undefined, "ocr"]);
  });

  it("replaces a garbled text layer", () => {
    const [result] = applyReadings([scanned(1, "garbled", "�� junk")], new Map([[1, reading("Batch size is 64")]]), info);
    expect(result.blocks.map((b) => b.text)).toEqual(["Batch size is 64"]);
  });

  it("leaves a page the run did not reach flagged, for the next run", () => {
    const [done, notYet] = applyReadings([scanned(1, "no-text"), scanned(2, "no-text")], new Map([[1, reading("text")]]), info);
    expect(done.needsOcr).toBe(false);
    expect(notYet.needsOcr).toBe(true);
    expect(notYet.ocr).toBeUndefined();
  });

  it("says so when a page has no text on it, and no longer asks for OCR", () => {
    const [result] = applyReadings([scanned(1, "no-text")], new Map([[1, reading("")]]), info);
    expect(result.needsOcr).toBe(false);
    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual(["OCR found no text on this page."]);
  });

  it("produces pages the schema accepts, and does not change its input", () => {
    const pages = [scanned(1, "no-text")];
    const before = JSON.stringify(pages);
    const result = applyReadings(pages, new Map([[1, reading("Learning rate 1e-3")]]), info);
    expect(() => result.forEach((p) => paperPageSchema.parse(p))).not.toThrow();
    expect(JSON.stringify(pages)).toBe(before);
  });
});

describe("paperPageSchema", () => {
  it("still accepts a page stored before OCR existed", () => {
    expect(() => paperPageSchema.parse({ page: 1, width: 612, height: 792, rotation: 0, blocks: [{ id: "p1-b0", text: "x", bbox: [0, 0, 1, 1] }], needsOcr: false, warnings: [] })).not.toThrow();
  });

  it("rejects an impossible confidence or scan measurement", () => {
    const base = { page: 1, width: 1, height: 1, rotation: 0, blocks: [], needsOcr: false, warnings: [] };
    expect(() => paperPageSchema.parse({ ...base, blocks: [{ id: "a", text: "x", bbox: [0, 0, 1, 1], origin: "ocr", confidence: 120 }] })).toThrow();
    expect(() => paperPageSchema.parse({ ...base, scan: { chars: 1, imageCoverage: 1.5, textQuality: 1, reason: null } })).toThrow();
    expect(() => paperPageSchema.parse({ ...base, blocks: [{ id: "a", text: "x", bbox: [0, 0, 1, 1], origin: "scribble" }] })).toThrow();
  });
});

describe("diagnostics and document state", () => {
  it("describes pages that still need OCR, in words the re-run can recognise as its own", () => {
    const lines = ocrDiagnostics([page(1), scanned(2, "no-text"), scanned(3, "scan")]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe("2 of 3 pages are scanned images without usable text and need OCR.");
    expect(lines.every((line) => OCR_DIAGNOSTIC.test(line))).toBe(true);
  });

  it("describes pages that were read, with their mean confidence", () => {
    const pages = applyReadings([scanned(1, "no-text"), scanned(2, "no-text")], new Map([[1, reading("a", { meanConfidence: 90 })], [2, reading("b", { meanConfidence: 80 })]]), info);
    expect(ocrDiagnostics(pages)).toEqual(["2 pages were read by OCR (mean confidence 85%). Values read from page images are marked for review."]);
    expect(ocrDiagnostics(applyReadings([scanned(1, "no-text")], new Map([[1, reading("a")]]), info))[0]).toMatch(/^1 page was read/);
  });

  it("says nothing about a source that never had a scanned page", () => {
    expect(ocrDiagnostics([page(1), page(2)])).toEqual([]);
    expect(documentOcrState([page(1), page(2)])).toBeUndefined();
  });

  it("summarises what is pending and what was read", () => {
    const pages = applyReadings([scanned(1, "no-text"), scanned(2, "no-text"), scanned(3, "no-text"), page(4)], new Map([[1, reading("a", { meanConfidence: 90 })], [2, reading("b", { meanConfidence: 81 })]]), info);
    expect(pagesNeedingOcr(pages)).toBe(1);
    expect(documentOcrState(pages)).toEqual({ pending: 1, read: 2, engine: "tesseract.js", at: info.at, meanConfidence: 85.5 });
  });

  it("summarises a source that has pending pages and nothing read yet without an engine", () => {
    expect(documentOcrState([scanned(1, "no-text")])).toEqual({ pending: 1, read: 0 });
  });
});

describe("titleAfterOcr", () => {
  const BANNER = "Authorized licensed use limited to: Test University. Downloaded from IEEE Xplore.";
  const doc = (over: Partial<PaperDocument> = {}) => ({ source: "pdf", filename: "paper.pdf", title: BANNER, ...over }) as PaperDocument;
  const withOcr = (text: string, lines = true): PaperPage[] => {
    const [page] = applyReadings(
      [scanned(1, "scan", BANNER)],
      new Map([[1, { blocks: [{ id: "p1-o0", text, bbox: [0, 0, 1, 1], origin: "ocr", confidence: 90, ...(lines ? { lines: [{ start: 0, end: text.indexOf(" Second"), bbox: [0, 0, 1, 1] as [number, number, number, number] }] } : {}) }], meanConfidence: 90, dpi: 300, version: "5.1" }]]),
      info,
    );
    return [page];
  };

  it("replaces a title that is a stamp with the first line that was read", () => {
    expect(titleAfterOcr(doc(), [scanned(1, "scan", BANNER)], withOcr("Deep Residual Learning for Images Second line of the title block"))).toBe("Deep Residual Learning for Images");
  });

  it("replaces a title that fell back to the file name", () => {
    expect(titleAfterOcr(doc({ title: "paper.pdf" }), [scanned(1, "no-text")], withOcr("A Study of Learning Rates Second line"))).toBe("A Study of Learning Rates");
  });

  it("uses the start of the text when the block has no line geometry, and never a very long one", () => {
    const long = "x".repeat(500);
    expect(titleAfterOcr(doc(), [scanned(1, "scan", BANNER)], withOcr(long, false))).toHaveLength(200);
  });

  it("leaves a title that came from somewhere else alone", () => {
    const before = [scanned(1, "scan", BANNER)];
    expect(titleAfterOcr(doc({ source: "arxiv" }), before, withOcr("Another Title Second line"))).toBe(BANNER);
    expect(titleAfterOcr(doc({ source: "manual" }), before, withOcr("Another Title Second line"))).toBe(BANNER);
    expect(titleAfterOcr(doc({ title: "My chosen title" }), before, withOcr("Another Title Second line"))).toBe("My chosen title");
  });

  it("keeps the title when page one was not read or nothing usable was found on it", () => {
    const before = [scanned(1, "scan", BANNER), scanned(2, "no-text")];
    expect(titleAfterOcr(doc(), before, before)).toBe(BANNER);
    expect(titleAfterOcr(doc(), [scanned(1, "scan", BANNER)], withOcr("short"))).toBe(BANNER);
  });
});

describe("what OCR leaves out because the text layer already says it", () => {
  const BANNER = "Authorized licensed use limited to: Test University. Downloaded on January 1, 2026 from IEEE Xplore. Restrictions apply.";

  it("recognises the same text despite case, spacing and punctuation", () => {
    expect(isDuplicateText(BANNER, BANNER)).toBe(true);
    expect(isDuplicateText("authorized  licensed use limited to Test University", "Authorized licensed use limited to: Test University.")).toBe(true);
  });

  it("recognises text OCR read with a few characters wrong", () => {
    expect(isDuplicateText(BANNER.replace("Xplore", "Xp1ore").replace("2026", "2O26"), BANNER)).toBe(true);
  });

  it("does not take different text, or a short text with one character wrong, for the same", () => {
    expect(isDuplicateText("We train the network with the Adam optimizer.", BANNER)).toBe(false);
    expect(isDuplicateText("Batch size is 64", "Batch size is 54")).toBe(false);
    expect(isDuplicateText("", BANNER)).toBe(false);
    expect(isDuplicateText("7", "1")).toBe(false);
  });

  it("does not compare texts of very different sizes or very long ones", () => {
    expect(isDuplicateText(BANNER, BANNER + " And then a great deal more text follows the banner on this page of the paper.")).toBe(false);
    const long = "word ".repeat(400);
    expect(isDuplicateText(long, long)).toBe(true); // identical is cheap
    expect(isDuplicateText(long, long.replace("word", "ward"))).toBe(false); // near-identical but too long to compare
  });

  it("leaves a banner that was read out of a scanned page, and keeps the rest", () => {
    const page = scanned(1, "scan", BANNER);
    const [result] = applyReadings([page], new Map([[1, { blocks: [
      { id: "p1-o0", text: BANNER.replace("Xplore", "Xp1ore"), bbox: [0, 0, 1, 1], origin: "ocr", confidence: 90 },
      { id: "p1-o1", text: "We train the network with the Adam optimizer.", bbox: [0, 20, 1, 1], origin: "ocr", confidence: 95 },
    ], meanConfidence: 92, dpi: 200, version: "5.1.0" }]]), info);
    expect(result.blocks.map((b) => [b.origin ?? "text", b.text])).toEqual([["text", BANNER], ["ocr", "We train the network with the Adam optimizer."]]);
    expect(result.needsOcr).toBe(false);
  });

  it("does not look for duplicates on a page whose text layer was garbage", () => {
    const [result] = applyReadings([scanned(1, "garbled", "� junk")], new Map([[1, reading("Batch size is 64")]]), info);
    expect(result.blocks.map((b) => b.text)).toEqual(["Batch size is 64"]);
  });
});
