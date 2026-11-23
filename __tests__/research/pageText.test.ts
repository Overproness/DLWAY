// Correcting one page's text by hand, and describing how a page's text came to be.
import { describe, expect, it } from "vitest";
import { applyPageEdit, EDITED_WARNING, editsFromPage, isUnchanged, MAX_BLOCK_CHARS, pageStatusLines } from "@/lib/research/ingestion/pageText";
import { chunkMethod } from "@/lib/research/extraction/chunks";
import { paperPageSchema } from "@/lib/research/schemas";
import type { PaperDocument, PaperPage } from "@/lib/research/types";

const ocrBlock = (id: string, text: string, y = 0): PaperPage["blocks"][number] => ({ id, text, bbox: [10, y, 300, 12], origin: "ocr", confidence: 71, uncertain: [[0, 2]], lines: [{ start: 0, end: text.length, bbox: [10, y, 300, 12] }] });
const page = (over: Partial<PaperPage> = {}): PaperPage => ({
  page: 3, width: 612, height: 792, rotation: 0,
  blocks: [ocrBlock("p3-o0", "The learning rate is le-3 here", 10), ocrBlock("p3-o1", "Batch size is 64", 40)],
  needsOcr: false, warnings: ["Read by OCR; check numbers and symbols against the page."],
  ocr: { engine: "tesseract.js", engineVersion: "5", languages: ["eng"], dpi: 200, meanConfidence: 71, at: 1 }, ...over,
});

describe("applyPageEdit", () => {
  it("turns a corrected block into a manual block on the same page, in the same place, without the doubt marks", () => {
    const original = page();
    const edited = applyPageEdit(original, [{ id: "p3-o0", text: "The learning rate is 1e-3 here" }, { id: "p3-o1", text: "Batch size is 64" }], 5);
    expect(edited.blocks[0]).toEqual({ id: "p3-m0", text: "The learning rate is 1e-3 here", bbox: [10, 10, 300, 12], origin: "manual" });
    // A block nobody touched is the very same block: evidence addresses it by id and offset.
    expect(edited.blocks[1]).toBe(original.blocks[1]);
    expect(edited.editedAt).toBe(5);
    expect(edited.warnings[0]).toBe(EDITED_WARNING);
    expect(edited.page).toBe(3);
  });

  it("stores a page the schema accepts, and its corrected blocks are supplied-text evidence", () => {
    const edited = applyPageEdit(page(), [{ id: "p3-o0", text: "The learning rate is 1e-3 here" }], 5);
    expect(() => paperPageSchema.parse(edited)).not.toThrow();
    const document = { source: "pdf" } as PaperDocument;
    expect(chunkMethod(document, edited.blocks[0])).toBe("manual");
  });

  it("numbers new manual blocks after the ones the page already has", () => {
    const first = applyPageEdit(page(), [{ id: "p3-o0", text: "Changed once" }], 1);
    const second = applyPageEdit(first, [{ id: "p3-m0", text: "Changed twice" }, { id: null, text: "A paragraph that was added" }], 2);
    expect(second.blocks.map((b) => b.id)).toEqual(["p3-m1", "p3-m2"]);
  });

  it("gives an added paragraph no box, since it was not on the page", () => {
    const edited = applyPageEdit(page(), [{ id: "p3-o0", text: "The learning rate is le-3 here" }, { id: null, text: "Added by hand" }], 1);
    expect(edited.blocks[1]).toMatchObject({ origin: "manual", bbox: [0, 0, 0, 0], text: "Added by hand" });
  });

  it("drops a block that was emptied, and a block that was left out", () => {
    const edited = applyPageEdit(page(), [{ id: "p3-o0", text: "   \n " }], 1);
    expect(edited.blocks).toEqual([]);
  });

  it("follows the order of the edits", () => {
    const original = page();
    const edited = applyPageEdit(original, [{ id: "p3-o1", text: original.blocks[1].text }, { id: "p3-o0", text: original.blocks[0].text }], 1);
    expect(edited.blocks.map((b) => b.id)).toEqual(["p3-o1", "p3-o0"]);
  });

  it("trims what was typed but never touches text that was not edited", () => {
    const original = page({ blocks: [{ id: "p3-b0", text: "Text layer with trailing space ", bbox: [0, 0, 10, 10] }] });
    const same = applyPageEdit(original, [{ id: "p3-b0", text: "Text layer with trailing space " }], 1);
    expect(same.blocks[0]).toBe(original.blocks[0]);
    const typed = applyPageEdit(original, [{ id: "p3-b0", text: "  Typed over  \nsecond line   " }], 1);
    expect(typed.blocks[0].text).toBe("Typed over\nsecond line");
  });

  it("makes a page that was waiting for OCR ready once it has text, and not otherwise", () => {
    const waiting = page({ needsOcr: true, blocks: [], ocr: undefined, scan: { chars: 0, imageCoverage: 1, textQuality: 1, reason: "no-text" } });
    expect(applyPageEdit(waiting, [{ id: null, text: "Typed from the scan" }], 1).needsOcr).toBe(false);
    expect(applyPageEdit(waiting, [{ id: null, text: "  " }], 1).needsOcr).toBe(true);
  });

  it("keeps the page's scan measurements and OCR record", () => {
    const original = page({ scan: { chars: 5, imageCoverage: 0.9, textQuality: 1, reason: "scan" } });
    const edited = applyPageEdit(original, [{ id: "p3-o0", text: "Changed" }], 1);
    expect(edited.scan).toEqual(original.scan);
    expect(edited.ocr).toEqual(original.ocr);
  });

  it("refuses text longer than a block can hold", () => {
    expect(() => applyPageEdit(page(), [{ id: null, text: "x".repeat(MAX_BLOCK_CHARS + 1) }], 1)).toThrow(/limited/);
  });

  it("says when nothing changed", () => {
    const original = page();
    expect(isUnchanged(original, editsFromPage(original))).toBe(true);
    expect(isUnchanged(original, [...editsFromPage(original), { id: null, text: "more" }])).toBe(false);
    expect(isUnchanged(original, editsFromPage(original).map((e) => ({ ...e, text: e.text + "." })))).toBe(false);
  });
});

describe("pageStatusLines", () => {
  const scan = (reason: "no-text" | "scan" | "garbled" | null, over = {}) => ({ chars: 1200, imageCoverage: 0.95, textQuality: 0.2, reason, ...over });

  it("says why a page is flagged, with what was measured", () => {
    expect(pageStatusLines(page({ needsOcr: true, ocr: undefined, scan: scan("garbled") }))).toMatchObject({ tone: "warn", lines: [expect.stringMatching(/garbled.*20%/)] });
    expect(pageStatusLines(page({ needsOcr: true, ocr: undefined, scan: scan("scan", { chars: 90 }) })).lines[0]).toMatch(/scanned image.*95%.*90 characters/);
    expect(pageStatusLines(page({ needsOcr: true, ocr: undefined, scan: scan("no-text", { chars: 0 }) })).lines[0]).toMatch(/no text layer/);
  });

  it("describes an OCR reading by its language, resolution and confidence", () => {
    const status = pageStatusLines(page({ ocr: { engine: "t", engineVersion: "5", languages: ["deu", "eng"], dpi: 199.6, meanConfidence: 87.4, at: 1 } }));
    expect(status).toEqual({ tone: "ok", lines: ["Read by OCR (German + English, 200 dpi, mean confidence 87%)."] });
  });

  it("describes a model's reading, and how its numbers compared", () => {
    const vision = { provider: "anthropic", model: "a-model", at: 1, numbers: 12, differing: 2 };
    expect(pageStatusLines(page({ vision })).lines[0]).toMatch(/a-model.*2 of 12 numbers/);
    expect(pageStatusLines(page({ vision: { ...vision, numbers: 0, differing: 0 } })).lines[0]).toMatch(/No numbers to compare/);
  });

  it("warns about a text layer that was not flagged but looks doubtful, and says nothing about a good one", () => {
    expect(pageStatusLines(page({ ocr: undefined, scan: scan(null, { textQuality: 0.6 }) })).tone).toBe("warn");
    expect(pageStatusLines(page({ ocr: undefined, scan: scan(null, { textQuality: 0.95 }) })).lines).toEqual([]);
    expect(pageStatusLines(page({ ocr: undefined, scan: undefined })).lines).toEqual([]);
  });

  it("adds that a page was corrected by hand", () => {
    expect(pageStatusLines(page({ editedAt: 5 })).lines.at(-1)).toBe("Corrected by hand.");
  });
});
